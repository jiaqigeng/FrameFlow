# Week 1 upload fixture

Run the generator from the repository root using the project’s Python environment.

```powershell
.\.venv\Scripts\python.exe scripts/generate-fixture.py
```

The script writes `artifacts/week1/fixture.mp4` and prints its SHA-256 digest. FrameFlow generated every frame of this original animation from pixel values. The generator and the resulting clip are covered by the repository’s MIT license. [Generator](../scripts/generate-fixture.py) · [License](../LICENSE)

| Media | Verified result |
| --- | --- |
| Format | Silent H.264 MP4, 160 × 96 pixels, 60 frames at 10 fps, 6 seconds |
| Visible event | A white square pauses on the left, crosses the dark background from seconds 1 to 5, then rests on the right |
| Reference encoding | PyAV 19.0.2 on Windows, libavcodec 63.1.102, single encoder thread |
| Reference file | 3,717 bytes, SHA-256 `f9baf5815fb547cf8aaaa7575d723c96ba91958c8fca82439b7fd2a3858387cc` |

The reference environment produced identical bytes on two runs. Other codec builds may produce a different digest. Use the size and digest printed by the generator for that upload.

## Evaluation dataset availability

Checked November 29, 2026. The checks covered publisher pages, release metadata, and archive headers. Benchmark media downloads and retrieval experiments are scheduled for later milestones.

| Dataset | Availability and use |
| --- | --- |
| MSR-VTT | Microsoft documents the original clips and a later caption revision. The historical challenge link did not yield a usable release during this check. An authorized media source, its reuse terms, and the exact retrieval test split still need confirmation. [Microsoft Research publication](https://www.microsoft.com/en-us/research/publication/msr-vtt-a-large-video-description-dataset-for-bridging-video-and-language/) · [Caption revision](https://www.microsoft.com/en-us/research/publication/msr-vtt-large-video-description-dataset-bridging-video-language-supplementary-material/) |
| Charades-STA | The TALL authors link their train and test temporal annotations. AI2’s 480p Charades media archive responded to a header request (16.34 GB). The `Charades/license.txt` in AI2’s annotation archive permits defined research and evaluation uses, restricts third-party distribution and public release, and directs commercial users to contact AI2. The TALL release page does not identify a separate reuse license for the STA annotations. [TALL annotations](https://github.com/jiyanggao/TALL#charades-sta-anno-download) · [AI2 annotation archive and license](https://ai2-public-datasets.s3.us-west-2.amazonaws.com/charades/Charades.zip) · [AI2 video archive](https://ai2-public-datasets.s3.us-west-2.amazonaws.com/charades/Charades_v1_480.zip) |
| QVHighlights | The authors publish train, validation and test query files. The validation label file and the linked raw-video archive (143.73 GB) responded. Test labels are withheld, so validation supports local scoring. The data release carries CC BY-NC-SA 4.0. The clips originate on YouTube, and public playback also depends on the source media rights. [Dataset documentation](https://github.com/jayleicn/moment_detr/blob/main/data/README.md) · [Data license](https://github.com/jayleicn/moment_detr/blob/main/data/LICENSE) |
