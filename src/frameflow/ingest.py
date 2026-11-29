"""Read source-video time ranges from Marengo clip embeddings."""

from math import inf


def _timestamp(record: dict, field: str, index: int) -> float:
    value = record.get(field)
    if type(value) not in (int, float) or not 0 <= value < inf:
        raise ValueError(f"Marengo record {index} requires a finite, nonnegative {field}.")
    return value


def extract_segments(payload: object) -> list[dict[str, float]]:
    """Return each distinct clip interval once, in source-video order."""
    records = payload.get("data") if isinstance(payload, dict) else payload
    if isinstance(records, dict):
        records = [records]
    if not isinstance(records, list):
        raise ValueError("Expected Marengo output containing embedding records.")

    intervals = set()
    for index, record in enumerate(records):
        if not isinstance(record, dict):
            raise ValueError(f"Marengo record {index} must be an object.")
        scope = record.get("embeddingScope")
        if scope == "asset" or scope == ["asset"]:
            continue
        if scope != "clip" and scope != ["clip"]:
            raise ValueError(f"Marengo record {index} has an invalid or missing embeddingScope.")
        start = _timestamp(record, "startSec", index)
        end = _timestamp(record, "endSec", index)
        if end <= start:
            raise ValueError(f"Marengo record {index} must have endSec greater than startSec.")
        intervals.add((start, end))

    if not intervals:
        raise ValueError("Marengo returned no clip segments.")
    return [{"startSec": start, "endSec": end} for start, end in sorted(intervals)]
