# FrameFlow progress

## November 29, 2026 · Week 1, Task 1

The local foundation is verified. The Week 1 cloud gate remains open. It requires an authenticated upload through the product API, the object in real S3, and a matching RDS record. [Release gates and dates](../PLAN.md)

| Area | Current state |
| --- | --- |
| Product apps | The Next.js page checks the NestJS API. `GET /health` reports API liveness. npm workspaces share a package lock. |
| Local database | Compose initializes PostgreSQL with the vector extension on a fresh named volume. The first application migration is pending. |
| Video processing | A tested Python library probes local and S3 video duration. The indexing worker, segment storage and search remain scheduled work. Local media stays outside Git and the Docker build. |
| Infrastructure and ML | Terraform, product authentication, upload sessions, jobs, indexing, inference, retrieval and evaluation are pending. No AWS resources were provisioned or modified. |
| CI | A GitHub Actions workflow runs type checks, API tests, a Compose build and smoke, and full Python test discovery. Local checks are recorded below. A hosted CI run is pending. |

[Local setup and commands](../README.md) · [Decision on service boundaries and the selected Region](adr/0001-local-foundation.md)

### Verification

| Check | Observed result |
| --- | --- |
| Windows workspace after cleanup, Node 24.14.1 / npm 11.11.0 | `npm ci --no-audit --no-fund`, `npm run typecheck`, `npm test`, and `npm run build` passed. Both API tests passed. The new `.next` route manifest contains the status page and framework error routes. |
| Native HTTP | The compiled API returned HTTP 200 and `{"status":"ok"}`. The production web page displayed “API unavailable” with the API stopped, then “API connected” with the API running. |
| Compose on Docker Desktop's Linux engine | `docker compose --env-file .env.example config --quiet` passed. Both app images built using `npm ci` on Node 24.22.3. The database, API and web containers reached healthy. The web-to-API smoke passed inside the web container and through the host's loopback ports. |
| Database | PostgreSQL 17.12 loaded pgvector 0.8.7. A SQL query returned Euclidean distance 5 between vectors `[1,2]` and `[4,6]`. |
| Python 3.13.9 | After retiring the CLI, Rekognition helper, empty search fixtures and orphaned MediaConvert test, `python -m pip check` passed and `python -m unittest discover -s tests -v` passed all three media-duration tests. The reader also measured a local MP4 at 127.478 seconds. |

To repeat the Compose check after setting up `.env`, run these commands from the repository root. The recorded run used a separate Compose project, a fresh volume, and alternate loopback ports.

```sh
docker compose up --build --wait
docker compose exec -T web node /workspace/scripts/smoke.mjs
docker compose exec -T db psql -U frameflow -d frameflow -c "SELECT extversion, '[1,2]'::vector <-> '[4,6]'::vector AS distance FROM pg_extension WHERE extname='vector'"
docker compose down
```

### Remaining Week 1 work in dependency order

1. **Confirm AWS prerequisites.** Confirm the selected Region in AWS Settings → View all projects → Overview → Additional Info → Region. Check the CLI profile and project identity, paid-plan status, and spend limit in AWS Settings → Billing. Check RDS PostgreSQL 17 / pgvector support and GPU availability and quota for that Region. A quota increase needs approval before submission.
2. **Prepare the development infrastructure plan.** Define Terraform for the VPC, private database and egress, service roles, private S3 bucket, SQS/DLQ, ECR, tags and owner-approved budget alerts. Review the plan, cost drivers, access controls and teardown steps before requesting approval to provision.
3. **Introduce the first application migration.** Add ownership, video, upload-session and job records with lifecycle constraints. Verify clean initialization and repeatable migrations against local PostgreSQL. This work can proceed locally while cloud approval is pending.
4. **Build the authenticated upload path.** Implement owner-scoped initiation, direct upload, object verification, idempotent completion, job creation and video status. Add integration cases for missing or mismatched objects, duplicate completion, cross-owner access and queue publication failure.
5. **Run the Week 1 gate.** Prepare a small licensed fixture and document its provenance. Check evaluation dataset availability and licenses. Once the approved development resources exist, exercise an upload through the API and record the resulting S3 object and RDS record. Record actual costs and the decision to keep or remove the development resources.
