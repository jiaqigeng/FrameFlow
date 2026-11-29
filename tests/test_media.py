import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

import av

from frameflow.media import _S3Reader, s3_video_duration, video_duration


class SourceDurationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        output = io.BytesIO()
        with av.open(output, "w", format="mp4") as container:
            track = container.add_stream("mpeg4", rate=2)
            track.width = track.height = 32
            track.pix_fmt = "yuv420p"
            for brightness in (48, 128, 208):
                frame = av.VideoFrame(32, 32, "yuv420p")
                for plane, value in zip(frame.planes, (brightness, 128, 128)):
                    plane.update(bytes([value]) * plane.buffer_size)
                container.mux(track.encode(frame))
            container.mux(track.encode())
        cls.video = output.getvalue()

    def test_same_duration_for_local_and_conditional_s3_range_reads(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "source.mp4"
            path.write_bytes(self.video)
            local_duration = video_duration(path, "mp4")
        self.assertEqual(local_duration, 1.5)

        bucket, key, owner = "example-bucket", "videos/source.mp4", "123456789012"
        etag = '"example-etag"'
        bodies = []

        def get_range(**options):
            byte_range = options.pop("Range")
            self.assertEqual(options, {"Bucket": bucket, "Key": key, "ExpectedBucketOwner": owner,
                                       "IfMatch": etag})
            self.assertRegex(byte_range, r"^bytes=\d+-\d+$")
            start, end = map(int, byte_range.removeprefix("bytes=").split("-"))
            self.assertLessEqual(start, end)
            self.assertLess(end, len(self.video))
            body = io.BytesIO(self.video[start:end + 1])
            bodies.append(body)
            return {"Body": body}

        s3 = Mock()
        s3.get_object.side_effect = get_range
        metadata = {"ContentLength": len(self.video), "ETag": etag}
        self.assertEqual(s3_video_duration(s3, bucket, key, owner, metadata, "mp4"), local_duration)
        self.assertTrue(bodies)
        self.assertTrue(all(body.closed for body in bodies))

    def test_truncated_container_has_no_duration(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "truncated.mp4"
            path.write_bytes(self.video[:16])
            with self.assertRaisesRegex(ValueError, "video container"):
                video_duration(path, "mp4")

    def test_short_s3_read_closes_body_and_reports_incomplete_range(self):
        body = io.BytesIO(self.video[:-1])
        s3 = Mock()
        s3.get_object.return_value = {"Body": body}
        metadata = {"ContentLength": len(self.video)}
        with _S3Reader(s3, "example-bucket", "source.mp4", "123456789012", metadata) as reader:
            with self.assertRaisesRegex(OSError, "Incomplete S3 byte range"):
                reader.readinto(bytearray(len(self.video)))
            self.assertEqual(reader.tell(), 0)
        self.assertTrue(body.closed)
