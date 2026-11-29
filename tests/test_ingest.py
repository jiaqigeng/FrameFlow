import json
import unittest
from pathlib import Path

from frameflow.ingest import extract_segments


class ExtractSegmentsTests(unittest.TestCase):
    def test_returns_sorted_distinct_clips_and_skips_asset_embedding(self):
        path = Path(__file__).parent / "fixtures" / "marengo_response.json"
        result = extract_segments(json.loads(path.read_text(encoding="utf-8")))
        self.assertEqual(result, [
            {"startSec": 0, "endSec": 4.25},
            {"startSec": 4.25, "endSec": 8},
        ])

    def test_single_clip_and_list_forms(self):
        clip = {"embeddingScope": "clip", "startSec": 0.0, "endSec": 3.125}
        for payload in ({"data": clip}, [clip]):
            with self.subTest(payload=payload):
                self.assertEqual(extract_segments(payload), [{"startSec": 0.0, "endSec": 3.125}])

    def test_distinct_overlapping_clips_keep_their_original_boundaries(self):
        clips = [{"embeddingScope": "clip", "startSec": 2, "endSec": 5},
                 {"embeddingScope": "clip", "startSec": 0, "endSec": 4}]
        self.assertEqual(extract_segments(clips),
                         [{"startSec": 0, "endSec": 4}, {"startSec": 2, "endSec": 5}])

    def test_malformed_or_empty_results_raise(self):
        for payload in ({}, {"data": "error"}, {"data": [None]}, [],
                        [{"embeddingScope": "asset"}], [{"startSec": 0, "endSec": 3}]):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                extract_segments(payload)

    def test_invalid_timestamps_raise(self):
        for start, end in ((None, 2), (0, "2"), (False, 2), (-1, 2), (2, 2), (3, 2),
                           (float("nan"), 2), (0, float("inf"))):
            with self.subTest(start=start, end=end), self.assertRaises(ValueError):
                extract_segments([{"embeddingScope": "clip", "startSec": start, "endSec": end}])
