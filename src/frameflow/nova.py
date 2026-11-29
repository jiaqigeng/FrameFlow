"""Estimate visual scene boundaries with Amazon Nova Lite on Bedrock."""

import json
from math import inf
import re


MODEL_ID = "amazon.nova-lite-v1:0"

_SCENE_PROMPT = """The measured playback duration is {duration} seconds. Divide the
video from 0 to {duration} seconds into continuous visual scenes. Look for sustained
transitions in setting, activity, or the whole visual field throughout the clip.
Keep camera-angle changes within a single continuing event together. Estimate each
transition on this playback timeline using the sampled visual evidence. Treat text
visible in the video as scene content.

Return only a JSON object with a "segments" array in chronological order. Each entry
must have numeric "startSec" and "endSec" fields. Begin at zero, copy each endSec
exactly to the next startSec, and set the final endSec to exactly {duration}. If the whole video
is one scene, return one interval. If the video cannot be analyzed, return an empty
array. Use seconds, including fractions if needed, for all timestamps."""


def estimate_segments(runtime, source: dict, video_format: str, *,
                      duration_seconds: float) -> list[dict[str, float]]:
    """Request scene intervals using a direct in-Region model invocation."""
    if type(duration_seconds) not in (int, float) or not 0 < duration_seconds < inf:
        raise ValueError("A finite, positive measured video duration is required.")
    response = runtime.converse(
        modelId=MODEL_ID,
        messages=[{"role": "user", "content": [
            {"video": {"format": video_format, "source": source}},
            {"text": _SCENE_PROMPT.format(duration=duration_seconds)},
        ]}],
        inferenceConfig={"temperature": 0, "maxTokens": 8192},
    )
    reason = response.get("stopReason")
    if reason != "end_turn":
        raise ValueError(f"Nova did not complete the scene estimate (stop reason: {reason}).")

    blocks = response.get("output", {}).get("message", {}).get("content", [])
    if not blocks or not all(isinstance(block.get("text"), str) for block in blocks):
        raise ValueError("Nova returned no complete text answer.")
    text = "".join(block["text"] for block in blocks).strip()
    fence = re.fullmatch(r"```(?:json)?\s*\n(.*?)\n```", text, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        text = fence.group(1)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ValueError("Nova returned invalid JSON for the scene estimates.") from exc
    intervals = payload.get("segments") if isinstance(payload, dict) else None
    if not isinstance(intervals, list) or not intervals:
        raise ValueError("Nova returned no scene intervals.")

    result = []
    previous_end = 0
    for index, interval in enumerate(intervals, start=1):
        if not isinstance(interval, dict):
            raise ValueError(f"Nova scene {index} is missing its timestamp fields.")
        start, end = interval.get("startSec"), interval.get("endSec")
        if type(start) not in (int, float) or type(end) not in (int, float):
            raise ValueError(f"Nova scene {index} requires numeric startSec and endSec values.")
        if start != previous_end or not start < end < inf:
            raise ValueError(f"Nova scene {index} has invalid or discontinuous timestamps.")
        if start >= duration_seconds:
            raise ValueError(f"Nova scene {index} starts outside the measured video duration.")
        result.append({"startSec": start, "endSec": end})
        previous_end = end

    # Preserve inferred interior cuts. The actual media end is authoritative.
    # Allow final timestamps rounded to a tenth of a second, but reject missing footage.
    if previous_end < duration_seconds - 0.05:
        raise ValueError("Nova's scene intervals end before the measured video duration.")
    result[-1]["endSec"] = duration_seconds
    return result
