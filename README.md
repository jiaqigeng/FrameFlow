# FrameFlow

FrameFlow's first feature uploads a video to S3 and returns the start and end of each visual shot in seconds. It uses TwelveLabs Marengo Embed 3.0 on Amazon Bedrock with dynamic segmentation and a four-second minimum. A conversation filmed from several angles can produce several shots. The longer-term goal is to find moments by describing them in plain words.

## Run segmentation

1. Confirm the project's selected Region in **AWS Settings → View all projects → Overview → Additional Info → Region**. The CLI uses the Region configured for the selected AWS profile. AWS lists in-Region asynchronous Marengo video inference in `us-east-1`, `eu-west-1`, and `ap-northeast-2`. Projects in Ohio (`us-east-2`) cannot run this model in their selected Region. [AWS model availability and lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-twelvelabs-marengo-embed-3-0.html)
2. Have an active AWS session, access to Marengo on Bedrock, and an existing general-purpose S3 bucket owned by your project in that Region. The CLI checks the bucket owner and Region. It needs bucket metadata access, read/write access to the video and job objects, and permission to invoke Marengo and read the job status. [Bedrock asynchronous invocation](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_StartAsyncInvoke.html)
3. Install the CLI with Python 3.10 or later. With a Python virtual environment active, run:

```sh
python -m pip install -e .
```

Upload a local video and save its timestamps. Replace the path and bucket with your own values:

```sh
frameflow segments "path/to/video.mp4" --bucket YOUR_BUCKET --profile frameflow > segments.json
```

For a video already in your project bucket:

```sh
frameflow segments "s3://YOUR_BUCKET/videos/example.mp4" --profile frameflow
```

Progress and the job ARN go to standard error. On success, standard output contains a JSON object with the job ARN, the S3 output URI, and chronological shot boundaries. New submissions also include the source URI. For example, the `segments` field can contain:

```json
[
  {"startSec": 0.0, "endSec": 4.25},
  {"startSec": 4.25, "endSec": 9.1}
]
```

## Resume and stored files

The CLI waits up to an hour by default. Set `--timeout SECONDS` to change the polling window. If you interrupt the command or the wait expires, reuse the printed ARN to retrieve the same job:

```sh
frameflow segments --resume "JOB_ARN" --profile frameflow
```

Each local upload gets its own key under `frameflow/uploads/`. Bedrock writes its raw embeddings and job metadata under `frameflow/results/`. If submission fails after upload, use the printed S3 URI to retry. The uploaded source and Bedrock output stay in your bucket until you remove them or a lifecycle rule expires them. Bedrock inference and S3 usage may incur charges. [Marengo inputs and outputs](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-marengo-3.html)

## Tests

Run the suite from the repository root after installation. Tests exercise the CLI, AWS request shapes, and timestamp parsing using synthetic data and mocked AWS calls.

```sh
python -m unittest discover -s tests -v
```
