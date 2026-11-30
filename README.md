# FrameFlow

FrameFlow is building text and image search for video. The goal is to describe a moment or supply a reference image, find a matching segment, and jump to its timestamp.

The current local stack has a Next.js status page, a NestJS health endpoint, and PostgreSQL 17 with pgvector. The first cloud release targets January 1, 2027 and adds authenticated upload, indexing, search, playback, and a baseline evaluation. [Implementation plan](PLAN.md) · [Progress and verification](docs/progress.md)

## Start the local stack

Use Docker with the Linux engine running and the Compose plugin. Run commands from the repository root. On first setup, copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` to a local development password. PostgreSQL applies it when creating the database volume. Host ports can also be set in that file.

```powershell
Copy-Item .env.example .env
```

```sh
docker compose up --build --wait
docker compose exec -T web node /workspace/scripts/smoke.mjs
```

Open the [local status page](http://127.0.0.1:3000). It should show **API connected**. The [health endpoint](http://127.0.0.1:3001/health) returns `{"status":"ok"}`. Compose waits for the database to accept a pgvector query. The smoke command checks the API response and the page rendered by the web server.

Use `docker compose down` to stop the stack and retain its database. No AWS credentials or GPU are needed.

## Develop the web app and API

With Node.js 24 and npm installed, install dependencies and run the checks from the repository root.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Start `npm run dev:api` and `npm run dev:web` in separate terminals. The status page reads the API at `http://127.0.0.1:3001` by default. Set `API_BASE_URL` for the web process if the API listens elsewhere. Run `npm run smoke` in a third terminal. For this host check, export `API_PORT` and `WEB_PORT` if you changed the listening ports. For the Compose setup, use the container smoke command above.

## Test the media-duration reader

The Python library reads video duration from a local file or an S3 object using a supplied client. Its tests generate a tiny video and simulate S3 byte-range reads. Run them from an active Python 3.10+ virtual environment.

```sh
python -m pip install -e .
python -m unittest discover -s tests -v
```
