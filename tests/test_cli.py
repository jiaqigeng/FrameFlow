import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

import boto3
from botocore.awsrequest import AWSResponse
from botocore.config import Config

from frameflow.cli import main


REGION = "us-east-1"
OWNER = "123456789012"
BUCKET = "frameflow-unit-tests"
ARN = f"arn:aws:bedrock:{REGION}:{OWNER}:async-invoke/job123456789"


class SegmentsCLITests(unittest.TestCase):
    def setUp(self):
        self.session = Mock(region_name=REGION)
        self.s3 = Mock()
        self.runtime = Mock()
        self.sts = Mock()
        clients = {"s3": self.s3, "bedrock-runtime": self.runtime, "sts": self.sts}
        self.session.client.side_effect = lambda name, region_name: clients[name]
        self.sts.get_caller_identity.return_value = {"Account": OWNER}
        self.s3.head_bucket.return_value = {"BucketRegion": REGION}
        self.runtime.start_async_invoke.return_value = {"invocationArn": ARN}
        self.runtime.get_async_invoke.return_value = {
            "status": "Completed",
            "outputDataConfig": {"s3OutputDataConfig": {
                "s3Uri": f"s3://{BUCKET}/frameflow/results", "bucketOwner": OWNER,
            }},
        }
        fixture = (Path(__file__).parent / "fixtures" / "marengo_response.json").read_bytes()
        self.s3.get_object.side_effect = lambda **kwargs: {"Body": io.BytesIO(fixture)}

    def invoke(self, *args):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch("frameflow.cli.boto3.Session", return_value=self.session):
            with redirect_stdout(stdout), redirect_stderr(stderr):
                status = main(["segments", *args])
        return status, stdout.getvalue(), stderr.getvalue()

    def test_uploads_and_returns_chronological_segments(self):
        uploaded = {}

        def upload_file(path, bucket, key, *, ExtraArgs):
            self.assertEqual(bucket, BUCKET)
            self.assertEqual(ExtraArgs, {"ExpectedBucketOwner": OWNER})
            self.assertNotIn(key, uploaded)
            uploaded[key] = Path(path).read_bytes()

        self.s3.upload_file.side_effect = upload_file
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "same name.MP4"
            for data in (b"first local file", b"second local file"):
                path.write_bytes(data)
                status, stdout, stderr = self.invoke(str(path), "--bucket", BUCKET)
                self.assertEqual(status, 0, stderr)
                report = json.loads(stdout)
                source = report["sourceUri"]
                key = source.removeprefix(f"s3://{BUCKET}/")
                self.assertRegex(key, r"^frameflow/uploads/[^/]+/source\.mp4$")
                self.assertEqual(uploaded[key], data)
                self.assertEqual(report["invocationArn"], ARN)
                self.assertEqual(report["segments"], [
                    {"startSec": 0, "endSec": 4.25}, {"startSec": 4.25, "endSec": 8},
                ])
                self.assertIn(ARN, stderr)
                request = self.runtime.start_async_invoke.call_args.kwargs["modelInput"]
                self.assertEqual(request["video"]["mediaSource"]["s3Location"],
                                 {"uri": source, "bucketOwner": OWNER})
        self.s3.head_bucket.assert_called_with(Bucket=BUCKET, ExpectedBucketOwner=OWNER)
        self.assertEqual(len(uploaded), 2)

    def test_s3_source_can_be_processed_without_reupload(self):
        uri = f"s3://{BUCKET}/outside/frameflow/example.mp4"
        status, output, stderr = self.invoke(uri)
        self.assertEqual(status, 0, stderr)
        self.assertEqual(json.loads(output)["sourceUri"], uri)
        self.s3.upload_file.assert_not_called()
        self.runtime.start_async_invoke.assert_called_once()

    def test_resume_reads_result_without_uploading_or_submitting_again(self):
        status, output, stderr = self.invoke("--resume", ARN)
        self.assertEqual(status, 0, stderr)
        result = json.loads(output)
        self.assertEqual(result["invocationArn"], ARN)
        self.assertEqual(result["outputUri"], f"s3://{BUCKET}/frameflow/results/job123456789/output.json")
        self.assertEqual(len(result["segments"]), 2)
        self.s3.upload_file.assert_not_called()
        self.runtime.start_async_invoke.assert_not_called()
        self.runtime.get_async_invoke.assert_called_once_with(invocationArn=ARN)

    def test_rejects_bucket_in_another_region_before_upload(self):
        self.s3.head_bucket.return_value = {"BucketRegion": "us-east-2"}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input.mp4"
            path.write_bytes(b"sample")
            status, output, stderr = self.invoke(str(path), "--bucket", BUCKET)
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("us-east-2", stderr)
        self.s3.upload_file.assert_not_called()
        self.runtime.start_async_invoke.assert_not_called()

    def test_s3_signing_hook_rejects_a_cross_region_redirect(self):
        s3 = boto3.client(
            "s3", region_name=REGION, aws_access_key_id="test", aws_secret_access_key="test",
            config=Config(s3={"us_east_1_regional_endpoint": "regional"}),
        )
        self.addCleanup(s3.close)
        clients = {"s3": s3, "bedrock-runtime": self.runtime, "sts": self.sts}
        self.session.client.side_effect = lambda name, region_name: clients[name]
        signed_requests = []

        def send(request):
            signed_requests.append(request)
            raw = Mock()
            raw.stream.return_value = ()
            status_code = 301 if len(signed_requests) == 1 else 200
            return AWSResponse(request.url, status_code, {"x-amz-bucket-region": "us-east-2"}, raw)

        with patch.object(s3._endpoint.http_session, "send", side_effect=send):
            status, output, stderr = self.invoke(f"s3://{BUCKET}/input.mp4")
        self.assertEqual(len(signed_requests), 1)
        self.assertIn(b"/us-east-1/s3/aws4_request", signed_requests[0].headers["Authorization"])
        self.assertIn("s3.us-east-1.amazonaws.com", signed_requests[0].url)
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("selected Region", stderr)
        self.runtime.start_async_invoke.assert_not_called()

    def test_rejects_unsupported_configured_region_before_aws_calls(self):
        self.session.region_name = "us-east-2"
        status, output, stderr = self.invoke(f"s3://{BUCKET}/input.mp4")
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("us-east-2", stderr)
        self.session.client.assert_not_called()
