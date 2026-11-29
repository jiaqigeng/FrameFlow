import io
import json
import unittest
from unittest.mock import Mock

from frameflow.marengo import wait_for_result


REGION = "us-east-1"
OWNER = "123456789012"
JOB_ID = "abcd1234efgh"
ARN = f"arn:aws:bedrock:{REGION}:{OWNER}:async-invoke/{JOB_ID}"
OUTPUT_PREFIX = "s3://frameflow-test/runs/one"


class MarengoTests(unittest.TestCase):
    def test_polls_and_reads_only_this_jobs_output_under_prefix(self):
        for reported_uri in (OUTPUT_PREFIX, f"{OUTPUT_PREFIX}/{JOB_ID}/"):
            with self.subTest(reported_uri=reported_uri):
                runtime = Mock()
                runtime.get_async_invoke.side_effect = [
                    {"status": "InProgress"},
                    {"status": "Completed", "outputDataConfig": {"s3OutputDataConfig": {
                        "s3Uri": reported_uri, "bucketOwner": OWNER,
                    }}},
                ]
                payload = {"data": [{"embeddingScope": "clip", "startSec": 0, "endSec": 4}]}
                body = io.BytesIO(json.dumps(payload).encode())
                s3 = Mock()
                s3.get_object.return_value = {"Body": body}
                uri, result = wait_for_result(runtime, s3, ARN, poll_seconds=0)
                self.assertEqual(runtime.get_async_invoke.call_count, 2)
                runtime.get_async_invoke.assert_called_with(invocationArn=ARN)
                s3.get_object.assert_called_once_with(
                    Bucket="frameflow-test", Key=f"runs/one/{JOB_ID}/output.json",
                    ExpectedBucketOwner=OWNER,
                )
                self.assertEqual(uri, f"{OUTPUT_PREFIX}/{JOB_ID}/output.json")
                self.assertEqual(result, payload)
                self.assertTrue(body.closed)

    def test_failed_job_surfaces_reason_without_reading_output(self):
        runtime, s3 = Mock(), Mock()
        runtime.get_async_invoke.return_value = {
            "status": "Failed", "failureMessage": "Unsupported video codec",
        }
        with self.assertRaisesRegex(RuntimeError, "Unsupported video codec"):
            wait_for_result(runtime, s3, ARN)
        s3.get_object.assert_not_called()

    def test_timeout_preserves_job_and_does_not_read_output(self):
        runtime, s3 = Mock(), Mock()
        runtime.get_async_invoke.return_value = {"status": "InProgress"}
        with self.assertRaisesRegex(TimeoutError, JOB_ID):
            wait_for_result(runtime, s3, ARN, timeout_seconds=0)
        runtime.get_async_invoke.assert_called_once_with(invocationArn=ARN)
        runtime.start_async_invoke.assert_not_called()
        s3.get_object.assert_not_called()

    def test_invalid_output_closes_stream(self):
        runtime, s3 = Mock(), Mock()
        runtime.get_async_invoke.return_value = {
            "status": "Completed",
            "outputDataConfig": {"s3OutputDataConfig": {"s3Uri": OUTPUT_PREFIX}},
        }
        body = io.BytesIO(b"broken json")
        s3.get_object.return_value = {"Body": body}
        with self.assertRaises(json.JSONDecodeError):
            wait_for_result(runtime, s3, ARN)
        self.assertTrue(body.closed)
