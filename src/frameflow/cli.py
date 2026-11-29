"""Upload a video and print timestamped shots from TwelveLabs Marengo."""

import argparse
import json
from pathlib import Path
import re
import sys
from uuid import uuid4

import boto3
from boto3.exceptions import S3UploadFailedError
from botocore.exceptions import BotoCoreError, ClientError

from .ingest import extract_segments
from .marengo import start_job, wait_for_result


# In-Region StartAsyncInvoke availability in the AWS Marengo 3.0 model card.
VIDEO_REGIONS = {"us-east-1", "eu-west-1", "ap-northeast-2"}


def submit_video(session, s3, runtime, video, bucket):
    """Upload a local file or reuse the source object in a project-owned bucket."""
    path = None
    if video.startswith("s3://"):
        source_bucket, separator, key = video[5:].partition("/")
        if not source_bucket or not separator or not key or key.endswith("/"):
            raise ValueError("Supply an S3 URI for a video object.")
        if bucket and bucket != source_bucket:
            raise ValueError("Use the source bucket for both the input and results.")
        bucket = source_bucket
    else:
        if not bucket:
            raise ValueError("Supply --bucket with a local video.")
        path = Path(video)
        if not path.is_file():
            raise ValueError(f"Expected a nonempty video file at {path}.")
        size = path.stat().st_size
        if size == 0:
            raise ValueError(f"Expected a nonempty video file at {path}.")
        if size > 6 * 1024**3:
            raise ValueError("Marengo accepts videos of up to 6 GB.")
        suffix = path.suffix if re.fullmatch(r"\.[a-zA-Z0-9]+", path.suffix) else ""
        key = f"frameflow/uploads/{uuid4().hex}/source{suffix.lower()}"

    owner = session.client("sts", region_name=session.region_name).get_caller_identity()["Account"]
    bucket_info = s3.head_bucket(Bucket=bucket, ExpectedBucketOwner=owner)
    bucket_region = bucket_info.get("BucketRegion") or bucket_info.get(
        "ResponseMetadata", {}
    ).get("HTTPHeaders", {}).get("x-amz-bucket-region")
    if bucket_region != session.region_name:
        raise ValueError(f"Expected bucket {bucket} in {session.region_name}, got {bucket_region!r}.")

    source_uri = f"s3://{bucket}/{key}"
    if path is not None:
        s3.upload_file(str(path), bucket, key, ExtraArgs={"ExpectedBucketOwner": owner})
        print(f"Uploaded {source_uri}", file=sys.stderr, flush=True)
    arn = start_job(runtime, source_uri, f"s3://{bucket}/frameflow/results", bucket_owner=owner)
    print(f"Bedrock job: {arn}", file=sys.stderr, flush=True)
    return source_uri, arn


def run_segments(args):
    session = boto3.Session(profile_name=args.profile)
    region = session.region_name
    if not region:
        raise ValueError("Configure your AWS profile with the project's selected Region.")
    if region not in VIDEO_REGIONS:
        raise ValueError(
            f"Marengo 3.0 has no in-Region video endpoint in {region}. "
            "Confirm the project's selected Region in AWS Settings."
        )
    if args.resume and not re.fullmatch(
        rf"arn:aws:bedrock:{re.escape(region)}:[0-9]{{12}}:async-invoke/[a-z0-9]{{12}}", args.resume
    ):
        raise ValueError(f"Supply a Bedrock async invocation ARN from {region}.")
    s3 = session.client("s3", region_name=region)
    # Botocore stores the redirect signing Region on the request before retrying.
    def require_selected_region(request, region_name, **kwargs):
        signing_region = request.context.get("signing", {}).get("region") or region_name
        if signing_region != region:
            raise ValueError(f"The bucket is outside the project's selected Region ({region}).")

    s3.meta.events.register("before-sign.s3", require_selected_region)
    runtime = session.client("bedrock-runtime", region_name=region)
    result = {}
    arn = args.resume
    if not arn:
        result["sourceUri"], arn = submit_video(session, s3, runtime, args.video, args.bucket)
    output_uri, payload = wait_for_result(runtime, s3, arn, timeout_seconds=args.timeout)
    result.update(invocationArn=arn, outputUri=output_uri, segments=extract_segments(payload))
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(prog="frameflow", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    segments = commands.add_parser("segments", help="Get visual shot boundaries as JSON.")
    source = segments.add_mutually_exclusive_group(required=True)
    source.add_argument("video", nargs="?", help="Local video path or s3://bucket/key.")
    source.add_argument("--resume", metavar="JOB_ARN", help="Read results from an existing job.")
    segments.add_argument("--bucket", help="Existing S3 bucket for the upload and job output.")
    segments.add_argument("--profile", help="AWS CLI profile (defaults to the SDK's profile).")
    segments.add_argument("--timeout", type=int, default=3600, metavar="SECONDS",
                          help="Maximum polling time (default: 3600 seconds).")
    args = parser.parse_args(argv)
    if args.timeout < 0:
        parser.error("--timeout must be nonnegative.")
    if args.resume and args.bucket:
        parser.error("--bucket only applies when submitting a video.")
    try:
        result = run_segments(args)
    except (BotoCoreError, ClientError, S3UploadFailedError, OSError, RuntimeError, ValueError) as exc:
        print(f"frameflow: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Interrupted. If a job ARN was printed, use --resume to retrieve it.", file=sys.stderr)
        return 130
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
