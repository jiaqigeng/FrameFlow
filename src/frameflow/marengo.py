"""Submit and read Marengo video segmentation jobs on Amazon Bedrock."""

import json
import time
from contextlib import closing


MODEL_ID = "twelvelabs.marengo-embed-3-0-v1:0"


def start_job(runtime, source_uri: str, output_uri: str, *, bucket_owner: str) -> str:
    """Request timestamped visual embeddings for shots in the entire video."""
    response = runtime.start_async_invoke(
        modelId=MODEL_ID,
        modelInput={
            "inputType": "video",
            "video": {
                "mediaSource": {
                    "s3Location": {"uri": source_uri, "bucketOwner": bucket_owner},
                },
                "segmentation": {"method": "dynamic", "dynamic": {"minDurationSec": 4}},
                "embeddingScope": ["clip"],
                "embeddingOption": ["visual"],
            },
        },
        outputDataConfig={
            "s3OutputDataConfig": {"s3Uri": output_uri, "bucketOwner": bucket_owner},
        },
    )
    return response["invocationArn"]


def wait_for_result(
    runtime, s3, arn: str, *, timeout_seconds: float = 3600, poll_seconds: float = 5
) -> tuple[str, object]:
    """Wait for an existing invocation and read its output.json from S3."""
    deadline = time.monotonic() + timeout_seconds
    while True:
        job = runtime.get_async_invoke(invocationArn=arn)
        status = job["status"]
        if status == "Completed":
            break
        if status == "Failed":
            reason = job.get("failureMessage") or "No failure details returned"
            raise RuntimeError(f"Bedrock job {arn} failed: {reason}")
        if status != "InProgress":
            raise RuntimeError(f"Unexpected Bedrock status {status!r} for {arn}")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError(f"Bedrock job {arn} is still running")
        time.sleep(min(poll_seconds, remaining))

    output = job["outputDataConfig"]["s3OutputDataConfig"]
    output_uri = output["s3Uri"]
    scheme, separator, location = output_uri.partition("://")
    bucket, _, prefix = location.partition("/")
    if scheme != "s3" or not separator or not bucket:
        raise ValueError(f"Invalid Bedrock output S3 URI: {output_uri}")
    prefix = prefix.rstrip("/")
    invocation_id = arn.rsplit("/", 1)[-1]
    # Read only this invocation's object, even when jobs share an output prefix.
    if prefix.rsplit("/", 1)[-1] != invocation_id:
        prefix = f"{prefix}/{invocation_id}" if prefix else invocation_id
    key = f"{prefix}/output.json"
    options = {}
    if output.get("bucketOwner"):
        options["ExpectedBucketOwner"] = output["bucketOwner"]
    obj = s3.get_object(Bucket=bucket, Key=key, **options)
    with closing(obj["Body"]) as body:
        payload = json.load(body)
    return f"s3://{bucket}/{key}", payload
