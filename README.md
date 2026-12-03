# FrameFlow

FrameFlow is building text and image search for video. The goal is to describe a moment or supply a reference image, find a matching segment, and jump to its timestamp.

FrameFlow supports Cognito sign-in and private video uploads. The Next.js app sends video bytes directly to S3. The NestJS API verifies the uploaded version, records the video in PostgreSQL and publishes an indexing job to SQS. Video indexing, search and playback are scheduled for later milestones. [Implementation plan](PLAN.md) · [Progress and verification](docs/progress.md)

The Week 1 development infrastructure is live in Ohio. Terraform manages private PostgreSQL, versioned S3 video storage, the SQS job and dead-letter queues, four private ECR repositories, and Cognito for user sign-in. [Resource identifiers, costs and private database access](infra/terraform/README.md)

## Start the local stack

Use Docker with the Linux engine running and the Compose plugin. Run commands from the repository root. On first setup, copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` to a local development password. PostgreSQL applies it when creating the database volume. Host ports can also be set in that file.

```powershell
Copy-Item .env.example .env
```

```sh
docker compose up --build --wait
docker compose exec -T web node /workspace/scripts/smoke.mjs
```

Open the [local status page](http://127.0.0.1:3000). It should show **API connected**. The [health endpoint](http://127.0.0.1:3001/health) returns `{"status":"ok"}`. Compose runs the database migrations before starting the API. The smoke command checks the API response and the page rendered by the web server.

Use `docker compose down` to stop the stack and retain its database. No AWS credentials or GPU are needed.

### Sign in and upload from this computer

Run the following from the repository root with Docker running, a local `.env`, the deployed Terraform state, and an active `frameflow` AWS CLI session.

```powershell
.\scripts\start-aws-dev.ps1
```

Open [FrameFlow](http://127.0.0.1:3000) and choose **Sign in**. For a new account, choose **Create an account** on the Cognito page, enter your email and password, select **Sign up**, and confirm the code sent to your email. Once signed in, select a video and choose **Upload video**. A completed upload shows **Indexing job queued**. The worker that processes these jobs is a later milestone.

If an upload is interrupted, choose **Verify upload** to check whether S3 received it. If FrameFlow asks you to upload again, select the same file and choose **Upload video**. A queued job confirms that FrameFlow verified the stored video and published its indexing job.

This development mode stores rows in local PostgreSQL and uses the Ohio S3 bucket and SQS queue. The launcher reads the Cognito settings from Terraform. While the API container runs, a local helper refreshes its short-lived storage credentials from the `frameflow` CLI profile. If the AWS CLI requires sign-in again, run `aws login --profile frameflow --region us-east-2` and rerun the launcher to refresh immediately. The plain Compose command above starts the offline stack. The Week 1 acceptance run used private Ohio RDS over a temporary tunnel. [Live results](docs/progress.md#week-1-acceptance-test)

The web app keeps the 15-minute access token in an HttpOnly cookie. Sign in again after it expires. To repeat the browser smoke with a dedicated tester, generate the licensed fixture, supply `FRAMEFLOW_TEST_EMAIL` and `FRAMEFLOW_TEST_PASSWORD` in the test process environment, and set `COGNITO_LOGIN_ORIGIN` from the Terraform `cognito_auth` output and `FRAMEFLOW_BROWSER` to a Chromium-based browser executable. The test uploads the fixture, checks job publication, signs out, and prints the video, upload and S3 version IDs. [Upload fixture and dataset notes](eval/README.md)

```powershell
.\.venv\Scripts\python.exe scripts/generate-fixture.py
node scripts/smoke-upload.mjs
```

### Database migrations

Compose uses the same versioned SQL on new and existing local database volumes. Migration 1 enables pgvector and creates `users`, `videos`, `upload_sessions` and `jobs`. Each upload belongs to its video's owner. A job references the verified S3 object version, and a retry can reuse that job. The migration runner locks competing runs and records the version in `schema_migrations` in the same transaction as the schema change. [Migration runner](db/migrate.sql) · [Upload schema](db/migrations/001_uploads.sql)

With the local stack running, these PowerShell commands replay the migration check and run the database tests. The tests roll back their fixture rows.

```powershell
docker compose run --rm --no-deps -T migrate
Get-Content -Raw tests/db/001_uploads.sql | docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U frameflow -d frameflow
```

For RDS migrations, connect privately with a migration credential and run `psql -X -f db/migrate.sql` from the repository root with the RDS connection settings. The Week 1 acceptance test verified migration 1 and pgvector 0.8.6 on RDS. [Private database access](infra/terraform/README.md)

## Develop the web app and API

With Node.js 24 and npm installed, install dependencies and run the checks from the repository root.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

To include the HTTP upload integration test, set `FRAMEFLOW_TEST_DATABASE=1` and the usual `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` for a local test server before running `npm test`. The test creates and removes its own temporary database under a local role with `CREATEDB`. CI runs this suite against PostgreSQL 17. [Upload API contract](docs/upload-api.openapi.yaml)

Start `npm run dev:api` and `npm run dev:web` in separate terminals. The status page reads the API at `http://127.0.0.1:3001` by default. Set `API_BASE_URL` for the web process if the API listens elsewhere. Run `npm run smoke` in a third terminal. For this host check, export `API_PORT` and `WEB_PORT` if you changed the listening ports. For the Compose setup, use the container smoke command above.

## Test the media-duration reader

The Python library reads video duration from a local file or an S3 object using a supplied client. Its tests generate a tiny video and simulate S3 byte-range reads. Run them from an active Python 3.10+ virtual environment.

```sh
python -m pip install -e .
python -m unittest discover -s tests -v
```
