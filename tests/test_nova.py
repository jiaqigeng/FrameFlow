import json
import unittest
from unittest.mock import Mock

import boto3
from botocore.stub import ANY, Stubber

from frameflow.nova import estimate_segments


def completed(text, stop_reason="end_turn"):
    return {
        "output": {"message": {"role": "assistant", "content": [{"text": text}]}},
        "stopReason": stop_reason,
        "usage": {"inputTokens": 100, "outputTokens": 24, "totalTokens": 124},
        "metrics": {"latencyMs": 100},
    }


class NovaSegmentsTests(unittest.TestCase):
    def test_direct_converse_request_for_inline_and_s3_video(self):
        runtime = boto3.client("bedrock-runtime", region_name="us-east-2",
                               aws_access_key_id="test", aws_secret_access_key="test")
        self.addCleanup(runtime.close)
        segments = [{"startSec": 0, "endSec": 3.5}, {"startSec": 3.5, "endSec": 9}]
        sources = [{"bytes": b"test media"},
                   {"s3Location": {"uri": "s3://example-bucket/video.mp4",
                                   "bucketOwner": "123456789012"}}]
        for source in sources:
            with self.subTest(source=source), Stubber(runtime) as stub:
                expected = {
                    "modelId": "amazon.nova-lite-v1:0",
                    "messages": [{"role": "user", "content": [
                        {"video": {"format": "mp4", "source": source}}, {"text": ANY},
                    ]}],
                    "inferenceConfig": {"temperature": 0, "maxTokens": ANY},
                }
                stub.add_response("converse", completed(json.dumps({"segments": segments})), expected)
                self.assertEqual(estimate_segments(runtime, source, "mp4", duration_seconds=9), segments)
                stub.assert_no_pending_responses()

    def test_single_complete_markdown_fence(self):
        runtime = Mock()
        runtime.converse.return_value = completed(
            '```json\n{"segments":[{"startSec":0,"endSec":3}]}\n```'
        )
        self.assertEqual(estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=3),
                         [{"startSec": 0, "endSec": 3}])

    def test_incomplete_and_filtered_responses_fail_even_if_the_body_looks_valid(self):
        runtime = Mock()
        for reason in ("max_tokens", "content_filtered", "guardrail_intervened"):
            with self.subTest(reason=reason):
                runtime.converse.return_value = completed(
                    '{"segments":[{"startSec":0,"endSec":2}]}', reason
                )
                with self.assertRaisesRegex(ValueError, reason):
                    estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=2)

    def test_rejects_invalid_output_without_inventing_segments(self):
        runtime = Mock()
        cases = [
            "Unable to analyze video", '{"segments":', '{"segments":[]}', "null",
            '{"segments":[{"startSec":0,"endSec":2},{"startSec":1,"endSec":3}]}',
            '{"segments":[{"startSec":0,"endSec":1},{"startSec":2,"endSec":3}]}',
            '{"segments":[{"startSec":-1,"endSec":2}]}',
            '{"segments":[{"startSec":0,"endSec":0}]}',
            '{"segments":[{"startSec":0,"endSec":false}]}',
            '{"segments":[{"startSec":0,"endSec":"2"}]}',
            '{"segments":[{"startSec":0,"endSec":1e400}]}',
        ]
        for case in cases:
            with self.subTest(case=case):
                runtime.converse.return_value = completed(case)
                with self.assertRaises(ValueError):
                    estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=3)

    def test_model_overrun_is_capped_at_the_measured_playback_end(self):
        runtime = Mock()
        runtime.converse.return_value = completed(json.dumps({"segments": [
            {"startSec": 0, "endSec": 3.2}, {"startSec": 3.2, "endSec": 7.8},
            {"startSec": 7.8, "endSec": 10},
        ]}))
        result = estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=8)
        self.assertEqual(result, [
            {"startSec": 0, "endSec": 3.2}, {"startSec": 3.2, "endSec": 7.8},
            {"startSec": 7.8, "endSec": 8},
        ])
        prompt = runtime.converse.call_args.kwargs["messages"][0]["content"][1]["text"]
        self.assertIn("measured playback duration is 8 seconds", prompt)

    def test_small_rounding_error_in_single_short_scene_uses_measured_end(self):
        runtime = Mock()
        runtime.converse.return_value = completed('{"segments":[{"startSec":0,"endSec":0.7}]}')
        self.assertEqual(estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=0.73),
                         [{"startSec": 0, "endSec": 0.73}])

    def test_uncovered_tail_or_cuts_outside_video_raise(self):
        runtime = Mock()
        invalid = [
            [{"startSec": 0, "endSec": 6}],
            [{"startSec": 0, "endSec": 8}, {"startSec": 8, "endSec": 9}],
            [{"startSec": 0, "endSec": 9}, {"startSec": 9, "endSec": 10}],
        ]
        for segments in invalid:
            with self.subTest(segments=segments), self.assertRaisesRegex(ValueError, "duration"):
                runtime.converse.return_value = completed(json.dumps({"segments": segments}))
                estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=8)

    def test_invalid_measured_duration_rejected_before_invocation(self):
        runtime = Mock()
        for duration in (0, -1, None, False, "8", float("inf"), float("nan")):
            with self.subTest(duration=duration), self.assertRaisesRegex(ValueError, "duration"):
                estimate_segments(runtime, {"bytes": b"v"}, "mp4", duration_seconds=duration)
        runtime.converse.assert_not_called()
