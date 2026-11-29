# FrameFlow

FrameFlow's segmentation command sends a video to Amazon Nova Lite v1 on Bedrock and returns estimated visual scene boundaries in seconds. A conversation filmed from multiple angles can form one scene. Nova samples video frames, so brief events and exact cuts may fall between samples. The longer-term goal is to find moments by describing them in plain words. [Nova video understanding](https://docs.aws.amazon.com/nova/latest/userguide/modalities-video.html)

## Run in Ohio

Use an active AWS profile for your project with permission to invoke `amazon.nova-lite-v1:0`. The CLI calls the base model in the profile's selected Region. US East (Ohio), `us-east-2`, supports this model directly. In AWS Settings you can find the selected Region under **Projects → Overview → Additional info**. [Nova Lite Region availability](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-lite.html)

With Python 3.10 or later and a virtual environment active, install from the repository root:

```sh
python -m pip install -e .
```

For a local video up to 18 MB, send it directly to Bedrock and save the result. This path requires no S3 bucket:

```sh
frameflow segments "path/to/video.mp4" --profile frameflow > segments.json
```

For files up to 1 GB, supply a project-owned S3 bucket in the same Region. You can also reuse a video already in that bucket. The CLI sets the video MIME type on upload and checks the content type of existing objects:

```sh
frameflow segments "path/to/video.mp4" --bucket YOUR_BUCKET --profile frameflow
frameflow segments "s3://YOUR_BUCKET/videos/example.mp4" --profile frameflow
```

Each upload gets a unique key under `frameflow/uploads/`. The CLI prints its S3 URI to standard error, so you can reuse the object if inference fails. Uploads stay in the bucket until you remove them or a lifecycle rule expires them. Inference uses Bedrock capacity and S3 storage may incur charges.

FrameFlow measures playback duration from the source video before inference. For existing S3 objects it reads container metadata with authenticated byte-range requests. The JSON result includes the source location, model ID, measured `durationSec`, and estimated scene intervals. In a live test, an eight-second video cut from a potted plant to a sailboat at 4.0 seconds. Nova estimated the transition at 3.2 seconds and FrameFlow anchored the last endpoint to the measured duration:

```json
[
  {"startSec": 0, "endSec": 3.2},
  {"startSec": 3.2, "endSec": 8}
]
```

To retrieve results for a **previously submitted Marengo job**, use its original profile, Region, and job ARN:

```sh
frameflow segments --resume "JOB_ARN" --profile ORIGINAL_PROFILE
```

## Tests

Run from the repository root after installation. The tests use synthetic data and mocked AWS responses.

```sh
python -m unittest discover -s tests -v
```
