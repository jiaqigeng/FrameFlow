"""Generate the original FrameFlow upload-test video under the repository's MIT license."""

import hashlib
from io import BytesIO
from pathlib import Path

import av


def make_clip() -> bytes:
    width, height = 160, 96
    output = BytesIO()
    with av.open(output, "w", format="mp4") as container:
        track = container.add_stream("libx264", rate=10)
        track.width, track.height = width, height
        track.pix_fmt = "yuv420p"
        track.codec_context.thread_count = 1

        for index in range(60):
            # Hold at the left for a second, move over four seconds, then hold at the right.
            x = 8 + 3 * min(max(index - 10, 0), 40)
            frame = av.VideoFrame(width, height, "yuv420p")
            luma, chroma_u, chroma_v = frame.planes
            pixels = bytearray([32]) * luma.buffer_size
            for y in range(36, 60):
                start = y * luma.line_size + x
                pixels[start:start + 24] = bytes([224]) * 24
            luma.update(pixels)
            for plane in (chroma_u, chroma_v):
                plane.update(bytes([128]) * plane.buffer_size)
            frame.pts = index
            container.mux(track.encode(frame))
        container.mux(track.encode())
    return output.getvalue()


if __name__ == "__main__":
    path = Path(__file__).resolve().parents[1] / "artifacts" / "week1" / "fixture.mp4"
    data = make_clip()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    print(f"{path} ({len(data)} bytes, SHA-256 {hashlib.sha256(data).hexdigest()})")
