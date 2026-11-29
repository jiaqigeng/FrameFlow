"""Measure the source playback duration before asking Nova to estimate scenes."""

from contextlib import closing
import io
from pathlib import Path

import av


_DEMUXERS = {
    "mp4": "mov", "mov": "mov", "three_gp": "mov", "mkv": "matroska",
    "webm": "matroska", "flv": "flv", "mpeg": "mpeg", "mpg": "mpeg", "wmv": "asf",
}


def _duration(stream, video_format):
    try:
        # Use only the supplied byte stream, including for untrusted video metadata.
        with av.open(stream, format=_DEMUXERS[video_format],
                     options={"protocol_whitelist": "", "enable_drefs": "0"}) as media:
            if not media.streams.video:
                raise ValueError("The input has no video stream.")
            if media.duration is not None and media.duration > 0:
                return media.duration / av.time_base
            track = media.streams.video[0]
            if track.duration is not None and track.duration > 0 and track.time_base:
                return float(track.duration * track.time_base)
    except av.error.FFmpegError as exc:
        raise ValueError("Could not read the video container. Check the file and its format.") from exc
    raise ValueError("The video has no readable duration. Export it with duration metadata and retry.")


def video_duration(path: Path, video_format: str) -> float:
    with path.open("rb") as stream:
        return _duration(stream, video_format)


class _S3Reader(io.RawIOBase):
    """Seekable S3 object for reading container headers and tail indexes."""

    def __init__(self, client, bucket, key, owner, metadata):
        super().__init__()
        self.client = client
        self.request = {"Bucket": bucket, "Key": key, "ExpectedBucketOwner": owner}
        if metadata.get("ETag"):
            self.request["IfMatch"] = metadata["ETag"]
        self.size = metadata["ContentLength"]
        self.position = 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        base = {io.SEEK_SET: 0, io.SEEK_CUR: self.position, io.SEEK_END: self.size}
        if whence not in base or base[whence] + offset < 0:
            raise OSError("Invalid video seek position.")
        self.position = base[whence] + offset
        return self.position

    def readinto(self, buffer):
        count = min(len(buffer), self.size - self.position)
        if count <= 0:
            return 0
        end = self.position + count - 1
        response = self.client.get_object(**self.request, Range=f"bytes={self.position}-{end}")
        with closing(response["Body"]) as body:
            data = body.read()
        if len(data) != count:
            raise OSError("Incomplete S3 byte range while reading the source video.")
        buffer[:count] = data
        self.position += count
        return count


def s3_video_duration(client, bucket, key, owner, metadata, video_format) -> float:
    reader = _S3Reader(client, bucket, key, owner, metadata)
    with io.BufferedReader(reader, buffer_size=512 * 1024) as stream:
        return _duration(stream, video_format)
