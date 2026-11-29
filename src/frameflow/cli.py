"""Estimate visual scene boundaries in a video using Amazon Nova Lite."""

import argparse
import json
from pathlib import Path, PurePosixPath
import re
import sys
from uuid import uuid4

import boto3
from boto3.exceptions import S3UploadFailedError
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .ingest import extract_segments
from .marengo import wait_for_result
from .media import s3_video_duration, video_duration
from .nova import MODEL_ID, estimate_segments


# Direct regional inference for the Nova Lite v1 base model.
NOVA_REGIONS = {
    "us-east-1", "us-east-2", "us-west-2", "us-gov-west-1", "eu-north-1",
    "eu-west-2", "ap-northeast-1", "ap-southeast-2", "me-central-1",
}
MAX_S3_BYTES = 1_000_000_000
# 18 MB expands to 24 MB in base64, leaving room for the prompt in a 25 MB request.
MAX_INLINE_BYTES = 18_000_000
VIDEO_TYPES = {
    ".mp4": ("mp4", "video/mp4"),
    ".mov": ("mov", "video/quicktime"),
    ".mkv": ("mkv", "video/x-matroska"),
    ".webm": ("webm", "video/webm"),
    ".flv": ("flv", "video/x-flv"),
    ".mpeg": ("mpeg", "video/mpeg"),
    ".mpg": ("mpg", "video/mpeg"),
    ".wmv": ("wmv", "video/x-ms-wmv"),
    ".3gp": ("three_gp", "video/3gpp"),
}


def project_s3(session):
    region = session.region_name
    s3 = session.client("s3", region_name=region)

    def require_selected_region(request, region_name, **kwargs):
        # Botocore can change the signing Region on an automatic bucket redirect.
        signing_region = request.context.get("signing", {}).get("region") or region_name
        if signing_region != region:
            raise ValueError(f"The bucket is outside the project's selected Region ({region}).")

    s3.meta.events.register("before-sign.s3", require_selected_region)
    return s3


def check_video_size(size):
    if size <= 0 or size > MAX_S3_BYTES:
        raise ValueError("Supply a nonempty video up to 1 GB for Nova Lite.")


def s3_video_format(key, content_type):
    mime = content_type.partition(";")[0].strip().lower()
    if mime == "video/matroska":
        mime = "video/x-matroska"
    video_type = VIDEO_TYPES.get(PurePosixPath(key).suffix.lower())
    if video_type:
        video_format, expected = video_type
        if mime != expected:
            raise ValueError(f"The S3 video's Content-Type must be {expected}; found {content_type!r}.")
        return video_format
    # S3 keys need not include a file extension.
    for video_format, expected in VIDEO_TYPES.values():
        if mime == expected:
            return video_format
    raise ValueError(f"Unsupported S3 video Content-Type {content_type!r}.")


def prepare_video(session, video, bucket):
    """Return the Converse source, its format, and measured source metadata."""
    path = None
    if video.startswith("s3://"):
        source_bucket, separator, key = video[5:].partition("/")
        if not source_bucket or not separator or not key or key.endswith("/"):
            raise ValueError("Supply an S3 URI for a video object.")
        if bucket and bucket != source_bucket:
            raise ValueError("The --bucket value must match the S3 source bucket.")
        bucket = source_bucket
    else:
        path = Path(video)
        if not path.is_file():
            raise ValueError(f"Expected a video file at {path}.")
        size = path.stat().st_size
        check_video_size(size)
        suffix = path.suffix.lower()
        if suffix not in VIDEO_TYPES:
            raise ValueError(f"Unsupported video extension {suffix!r}. Use {', '.join(VIDEO_TYPES)}.")
        video_format, mime = VIDEO_TYPES[suffix]
        if not bucket and size > MAX_INLINE_BYTES:
            raise ValueError("Use --bucket for a video larger than the 18 MB inline limit.")
        duration = video_duration(path, video_format)
        if not bucket:
            with path.open("rb") as stream:
                data = stream.read(MAX_INLINE_BYTES + 1)
            if len(data) != size:
                raise ValueError("The local video changed while reading. Retry with a complete file.")
            return {"bytes": data}, video_format, {"sourcePath": str(path), "durationSec": duration}
        key = f"frameflow/uploads/{uuid4().hex}/source{suffix}"

    s3 = project_s3(session)
    owner = session.client("sts", region_name=session.region_name).get_caller_identity()["Account"]
    bucket_info = s3.head_bucket(Bucket=bucket, ExpectedBucketOwner=owner)
    bucket_region = bucket_info.get("BucketRegion") or bucket_info.get(
        "ResponseMetadata", {}
    ).get("HTTPHeaders", {}).get("x-amz-bucket-region")
    if bucket_region != session.region_name:
        raise ValueError(f"Expected bucket {bucket} in {session.region_name}, got {bucket_region!r}.")

    source_uri = f"s3://{bucket}/{key}"
    if path is None:
        metadata = s3.head_object(Bucket=bucket, Key=key, ExpectedBucketOwner=owner)
        check_video_size(metadata["ContentLength"])
        video_format = s3_video_format(key, metadata.get("ContentType", ""))
        duration = s3_video_duration(s3, bucket, key, owner, metadata, video_format)
    else:
        s3.upload_file(str(path), bucket, key, ExtraArgs={"ContentType": mime, "ExpectedBucketOwner": owner})
        print(f"Uploaded {source_uri}", file=sys.stderr, flush=True)
    source = {"s3Location": {"uri": source_uri, "bucketOwner": owner}}
    return source, video_format, {"sourceUri": source_uri, "durationSec": duration}


def run_segments(args):
    session = boto3.Session(profile_name=args.profile)
    region = session.region_name
    if not region:
        raise ValueError("Configure your AWS profile with the project's selected Region.")
    if args.resume:
        if not re.fullmatch(rf"arn:aws:bedrock:{re.escape(region)}:[0-9]{{12}}:async-invoke/[a-z0-9]{{12}}", args.resume):
            raise ValueError(f"Supply a Bedrock async invocation ARN from {region}.")
        runtime = session.client("bedrock-runtime", region_name=region)
        uri, payload = wait_for_result(runtime, project_s3(session), args.resume, timeout_seconds=args.timeout)
        return {"invocationArn": args.resume, "outputUri": uri, "segments": extract_segments(payload)}
    if region not in NOVA_REGIONS:
        raise ValueError(f"Nova Lite v1 has no in-Region video endpoint in {region}.")
    source, video_format, report = prepare_video(session, args.video, args.bucket)
    runtime = session.client(
        "bedrock-runtime", region_name=region,
        config=Config(read_timeout=args.timeout, retries={"total_max_attempts": 1}),
    )
    report.update(modelId=MODEL_ID, segments=estimate_segments(
        runtime, source, video_format, duration_seconds=report["durationSec"],
    ))
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(prog="frameflow", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    segments = commands.add_parser("segments", help="Estimate visual scene times as JSON.")
    source = segments.add_mutually_exclusive_group(required=True)
    source.add_argument("video", nargs="?", help="Local video path or s3://bucket/key.")
    source.add_argument("--resume", metavar="JOB_ARN", help="Retrieve a previous Marengo job.")
    segments.add_argument("--bucket", help="Upload the local video to this project-owned S3 bucket.")
    segments.add_argument("--profile", help="AWS CLI profile (defaults to the SDK's profile).")
    segments.add_argument("--timeout", type=int, default=3600, metavar="SECONDS",
                          help="Nova read timeout or legacy job polling timeout (default: 3600).")
    args = parser.parse_args(argv)
    if args.timeout < 0 or (not args.resume and args.timeout == 0):
        parser.error("--timeout must be positive for a video and nonnegative for --resume.")
    if args.resume and args.bucket:
        parser.error("--bucket only applies when submitting a video.")
    try:
        result = run_segments(args)
    except (BotoCoreError, ClientError, S3UploadFailedError, OSError, RuntimeError, ValueError) as exc:
        print(f"frameflow: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr)
        return 130
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
