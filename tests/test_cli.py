import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

import boto3
from botocore.awsrequest import AWSResponse

from frameflow.cli import MAX_INLINE_BYTES, MAX_S3_BYTES, main


REGION = "us-east-2"
OWNER = "123456789012"
BUCKET = "frameflow-unit-tests"
ARN = f"arn:aws:bedrock:us-east-1:{OWNER}:async-invoke/job123456789"


class SegmentsCLITests(unittest.TestCase):
    def setUp(self):
        self.session = Mock(region_name=REGION)
        self.s3 = Mock()
        self.runtime = Mock()
        self.sts = Mock()
        clients = {"s3": self.s3, "bedrock-runtime": self.runtime, "sts": self.sts}
        self.session.client.side_effect = lambda name, region_name, **options: clients[name]
        self.sts.get_caller_identity.return_value = {"Account": OWNER}
        self.s3.head_bucket.return_value = {"BucketRegion": REGION}
        self.s3.head_object.return_value = {"ContentType": "video/mp4", "ContentLength": 15}
        self.runtime.converse.return_value = {
            "stopReason": "end_turn",
            "output": {"message": {"content": [{"text": json.dumps({"segments": [
                {"startSec": 0, "endSec": 4.25}, {"startSec": 4.25, "endSec": 8},
            ]})}]}},
        }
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

    @patch("frameflow.cli.video_duration", return_value=8.0)
    def test_uploads_and_returns_chronological_segments(self, duration):
        uploaded = {}

        def upload_file(path, bucket, key, *, ExtraArgs):
            self.assertEqual(bucket, BUCKET)
            self.assertEqual(ExtraArgs, {"ContentType": "video/mp4", "ExpectedBucketOwner": OWNER})
            self.assertNotIn(key, uploaded)
            duration.assert_called_with(Path(path), "mp4")
            uploaded[key] = Path(path).read_bytes()

        self.s3.upload_file.side_effect = upload_file
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "same name.MP4"
            for data in (b"first local file", b"second local file"):
                path.write_bytes(data)
                status, stdout, stderr = self.invoke(str(path), "--bucket", BUCKET)
                self.assertEqual(status, 0, stderr)
                report = json.loads(stdout)
                self.assertEqual(report["durationSec"], 8.0)
                source = report["sourceUri"]
                key = source.removeprefix(f"s3://{BUCKET}/")
                self.assertRegex(key, r"^frameflow/uploads/[^/]+/source\.mp4$")
                self.assertEqual(uploaded[key], data)
                self.assertEqual(report["modelId"], "amazon.nova-lite-v1:0")
                self.assertNotIn("invocationArn", report)
                self.assertEqual(report["segments"], [
                    {"startSec": 0, "endSec": 4.25}, {"startSec": 4.25, "endSec": 8},
                ])
                self.assertIn(source, stderr)
                self.assertEqual(self.request_video(), {
                    "format": "mp4", "source": {"s3Location": {"uri": source, "bucketOwner": OWNER}},
                })
        self.s3.head_bucket.assert_called_with(Bucket=BUCKET, ExpectedBucketOwner=OWNER)
        self.assertEqual(len(uploaded), 2)

    def request_video(self):
        request = self.runtime.converse.call_args.kwargs
        self.assertEqual(request["modelId"], "amazon.nova-lite-v1:0")
        return next(block["video"] for block in request["messages"][0]["content"] if "video" in block)

    @patch("frameflow.cli.video_duration", return_value=8.0)
    def test_small_local_file_can_be_sent_directly_to_bedrock_in_ohio(self, duration):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tiny.3GP"
            path.write_bytes(b"video")
            status, output, stderr = self.invoke(str(path))
        self.assertEqual(status, 0, stderr)
        self.assertEqual(json.loads(output)["sourcePath"], str(path))
        self.assertEqual(json.loads(output)["durationSec"], 8.0)
        duration.assert_called_once_with(path, "three_gp")
        self.assertEqual(self.request_video(), {"format": "three_gp", "source": {"bytes": b"video"}})
        self.s3.upload_file.assert_not_called()
        self.sts.get_caller_identity.assert_not_called()
        call = self.session.client.call_args
        self.assertEqual(call.args, ("bedrock-runtime",))
        self.assertEqual(call.kwargs["region_name"], "us-east-2")

    def test_invalid_local_file_stops_before_bedrock(self):
        with tempfile.TemporaryDirectory() as directory:
            for name, size, message in [
                ("empty.mp4", 0, "nonempty"),
                ("bad.txt", 1, "extension"),
                ("large.mp4", MAX_INLINE_BYTES + 1, "--bucket"),
            ]:
                with self.subTest(name=name):
                    path = Path(directory) / name
                    with path.open("wb") as stream:
                        stream.truncate(size)
                    status, output, stderr = self.invoke(str(path))
                    self.assertEqual(status, 1)
                    self.assertEqual(output, "")
                    self.assertIn(message, stderr)
        self.runtime.converse.assert_not_called()

    @patch("frameflow.cli.s3_video_duration", return_value=8.0)
    def test_s3_source_can_be_processed_without_reupload(self, duration):
        uri = f"s3://{BUCKET}/outside/frameflow/example.mp4"
        status, output, stderr = self.invoke(uri)
        self.assertEqual(status, 0, stderr)
        self.assertEqual(json.loads(output)["sourceUri"], uri)
        self.s3.upload_file.assert_not_called()
        self.s3.head_object.assert_called_once_with(
            Bucket=BUCKET, Key="outside/frameflow/example.mp4", ExpectedBucketOwner=OWNER,
        )
        duration.assert_called_once_with(self.s3, BUCKET, "outside/frameflow/example.mp4", OWNER,
                                         self.s3.head_object.return_value, "mp4")
        self.assertEqual(json.loads(output)["durationSec"], 8.0)
        self.runtime.converse.assert_called_once()

    def test_s3_metadata_validates_format_and_size(self):
        for mime, size, error in [
            ("application/octet-stream", 12, "Content-Type"),
            ("video/webm", 12, "Content-Type"),
            ("video/mp4", MAX_S3_BYTES + 1, "up to 1 GB"),
            ("video/mp4", 0, "nonempty"),
        ]:
            with self.subTest(mime=mime, size=size):
                self.s3.head_object.return_value = {"ContentType": mime, "ContentLength": size}
                status, output, stderr = self.invoke(f"s3://{BUCKET}/video.mp4")
                self.assertEqual(status, 1)
                self.assertEqual(output, "")
                self.assertIn(error, stderr)
        self.runtime.converse.assert_not_called()

    @patch("frameflow.cli.s3_video_duration", return_value=8.0)
    def test_s3_video_without_extension_uses_metadata(self, duration):
        self.s3.head_object.return_value = {"ContentType": "video/webm", "ContentLength": 5}
        status, _, stderr = self.invoke(f"s3://{BUCKET}/opaque-object-key")
        self.assertEqual(status, 0, stderr)
        self.assertEqual(self.request_video()["format"], "webm")
        duration.assert_called_once_with(self.s3, BUCKET, "opaque-object-key", OWNER,
                                         self.s3.head_object.return_value, "webm")

    def test_resume_reads_result_without_uploading_or_submitting_again(self):
        self.session.region_name = "us-east-1"
        status, output, stderr = self.invoke("--resume", ARN)
        self.assertEqual(status, 0, stderr)
        result = json.loads(output)
        self.assertEqual(result["invocationArn"], ARN)
        self.assertEqual(result["outputUri"], f"s3://{BUCKET}/frameflow/results/job123456789/output.json")
        self.assertEqual(len(result["segments"]), 2)
        self.s3.upload_file.assert_not_called()
        self.runtime.converse.assert_not_called()
        self.runtime.start_async_invoke.assert_not_called()
        self.runtime.get_async_invoke.assert_called_once_with(invocationArn=ARN)

    @patch("frameflow.cli.video_duration", return_value=8.0)
    def test_rejects_bucket_in_another_region_before_upload(self, duration):
        self.s3.head_bucket.return_value = {"BucketRegion": "us-east-1"}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input.mp4"
            path.write_bytes(b"sample")
            status, output, stderr = self.invoke(str(path), "--bucket", BUCKET)
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("us-east-1", stderr)
        self.s3.upload_file.assert_not_called()
        self.runtime.converse.assert_not_called()

    def test_s3_signing_hook_rejects_a_cross_region_redirect(self):
        s3 = boto3.client(
            "s3", region_name=REGION, aws_access_key_id="test", aws_secret_access_key="test",
        )
        self.addCleanup(s3.close)
        clients = {"s3": s3, "bedrock-runtime": self.runtime, "sts": self.sts}
        self.session.client.side_effect = lambda name, region_name, **options: clients[name]
        signed_requests = []

        def send(request):
            signed_requests.append(request)
            raw = Mock()
            raw.stream.return_value = ()
            status_code = 301 if len(signed_requests) == 1 else 200
            return AWSResponse(request.url, status_code, {"x-amz-bucket-region": "us-east-1"}, raw)

        with patch.object(s3._endpoint.http_session, "send", side_effect=send):
            status, output, stderr = self.invoke(f"s3://{BUCKET}/input.mp4")
        self.assertEqual(len(signed_requests), 1)
        self.assertIn(b"/us-east-2/s3/aws4_request", signed_requests[0].headers["Authorization"])
        self.assertIn("s3.us-east-2.amazonaws.com", signed_requests[0].url)
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("selected Region", stderr)
        self.runtime.converse.assert_not_called()

    def test_rejects_unsupported_configured_region_before_aws_calls(self):
        self.session.region_name = "us-west-1"
        status, output, stderr = self.invoke(f"s3://{BUCKET}/input.mp4")
        self.assertEqual(status, 1)
        self.assertEqual(output, "")
        self.assertIn("us-west-1", stderr)
        self.session.client.assert_not_called()
