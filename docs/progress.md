# FrameFlow progress

## November 29, 2026 · Week 1, Task 1

The local foundation and the Week 1 cloud acceptance test passed. A signed-in browser uploaded a video whose S3 version matched its RDS record and indexing job. [Week 1 acceptance test](#week-1-acceptance-test) · [Release gates and dates](../PLAN.md)

| Area | Current state |
| --- | --- |
| Product apps | Next.js handles Cognito sign-in, direct uploads, status and sign-out. NestJS verifies ownership, object size and version, and publishes indexing jobs. |
| Local database | Compose applies migration 1 for users, videos, upload sessions and jobs. The local schema and pgvector are verified. |
| Video processing | A tested Python library probes local and S3 video duration. The indexing worker, segment storage and search remain scheduled work. Local media stays outside Git and the Docker build. |
| Infrastructure and ML | Private RDS, S3, SQS, ECR and Cognito are live in Ohio. Sign-in and upload are verified. The indexing worker and GPU inference are later milestones. |
| CI | The [hosted Week 1 workflow](https://github.com/jiaqigeng/FrameFlow/actions/runs/47039995075) passed the type checks, PostgreSQL integration and migration tests, web tests, Compose build and smoke check, and Python tests. |

[Local setup and commands](../README.md) · [Decision on service boundaries and the selected Region](adr/0001-local-foundation.md)

### Verification

| Check | Observed result |
| --- | --- |
| Windows workspace after cleanup, Node 24.14.1 / npm 11.11.0 | `npm ci --no-audit --no-fund`, `npm run typecheck`, `npm test`, and `npm run build` passed. Both API tests passed. The new `.next` route manifest contains the status page and framework error routes. |
| Native HTTP | The compiled API returned HTTP 200 and `{"status":"ok"}`. The production web page displayed “API unavailable” with the API stopped, then “API connected” with the API running. |
| Compose on Docker Desktop's Linux engine | `docker compose --env-file .env.example config --quiet` passed. Both app images built using `npm ci` on Node 24.22.3. The database, API and web containers reached healthy. The web-to-API smoke passed inside the web container and through the host's loopback ports. |
| Database | PostgreSQL 17.12 loaded pgvector 0.8.7. A SQL query returned Euclidean distance 5 between vectors `[1,2]` and `[4,6]`. |
| AWS prerequisites | The `frameflow` profile authenticated to the new paid project. Regional API checks in Ohio (`us-east-2`) listed RDS PostgreSQL 17.12 and `g6.xlarge`. The November 29 request for 4 On-Demand G/VT vCPUs was pending when checked. The GPU is first needed in Week 2. |
| Python 3.13.9 | After retiring the CLI, Rekognition helper, empty search fixtures and orphaned MediaConvert test, `python -m pip check` passed and `python -m unittest discover -s tests -v` passed all three media-duration tests. The reader also measured a local MP4 at 127.478 seconds. |

To repeat the Compose check after setting up `.env`, run these commands from the repository root. The recorded run used a separate Compose project, a fresh volume, and alternate loopback ports.

```sh
docker compose up --build --wait
docker compose exec -T web node /workspace/scripts/smoke.mjs
docker compose exec -T db psql -U frameflow -d frameflow -c "SELECT extversion, '[1,2]'::vector <-> '[4,6]'::vector AS distance FROM pg_extension WHERE extname='vector'"
docker compose down
```

## November 29, 2026 · Week 1 Terraform preview

The owner confirmed the selected Region and billing review. The base plan uses `frameflow` in `us-east-2`, with the expected project ID supplied in an ignored local file. The project profile listed zero AWS Budgets. The plan leaves the optional alert unset until its amount and recipient are supplied locally or the owner confirms an externally managed alert. The AWS Settings spend limit is outside Terraform.

| Verification | Result |
| --- | --- |
| Terraform 1.17.2, AWS provider 6.74.0 | Provider initialization, recursive format check, and validation passed. Both mock-provider plan tests passed. |
| Saved base plan | **32 to add, 0 to change, 0 to destroy.** The saved plan contained only create actions for managed resources. |
| Optional tunnel preview | The separate 42-resource preview included a temporary Session Manager host. The host is disabled in the deployed configuration. |

[Plan commands, cost assumptions, and teardown](../infra/terraform/README.md)

## November 29, 2026 · Ohio development resources deployed

Terraform applied the approved base plan using the `frameflow` profile in `us-east-2`. It added 32 resources, changed zero and destroyed zero. A fresh `terraform plan -detailed-exitcode` returned `0` after comparing local state with AWS. The deployment used local state in `infra/terraform/terraform.tfstate`.

| Service | Verified in AWS |
| --- | --- |
| RDS | `frameflow-dev-db` reported `available` on PostgreSQL 17.12 with encryption, deletion protection and seven-day backup retention. Its only inbound rule allows TCP 5432 from the FrameFlow client security group. |
| S3 | The video bucket has versioning, AES256 encryption, all four public access blocks and a bucket policy that AWS reports as private. Use `terraform output -raw media_bucket_name` in the Terraform directory for the bucket name. |
| SQS | `frameflow-dev-jobs` and `frameflow-dev-jobs-dlq` have managed encryption. The jobs queue routes messages to the dead-letter queue after five unsuccessful receives. |
| ECR | The `frameflow-dev/api`, `frameflow-dev/web`, `frameflow-dev/video-worker` and `frameflow-dev/inference` private repositories have immutable tags and AES256 encryption. |

## November 29, 2026 · First local database migration

Migration 1 ran on the existing local PostgreSQL volume. The ledger contained one applied version, all four application tables existed, and pgvector 0.8.7 returned distance 5 for the test vectors. Real database tests rolled back their fixtures after verifying ownership, the generated source key, completion metadata, version matching, job deduplication, and pending publication. The web-to-API smoke check also passed. The private RDS schema and end-to-end upload still await verification. [Reproduce the migration and checks](../README.md#database-migrations)

A repeat run preserved the original migration timestamp. On a fresh PostgreSQL 17.12 database, two concurrent runners applied the version exactly once. A separate test introduced a pre-existing `videos` table. The migration reported the name collision, rolled back its changes and preserved the original row.

## November 29, 2026 · Cognito sign-in infrastructure deployed

The approved Ohio Terraform plan added four Cognito resources for the invite-only `frameflow-dev-users` pool. The live app client uses the authorization code grant, enables refresh token rotation and revocation, and registers both local callbacks. The managed login domain reported active. A fresh S256 PKCE authorization request reached the hosted sign-in page with HTTP 200, and the discovery document's issuer matched the Terraform output. All three Terraform mock tests passed and a fresh live plan reported zero changes. User sign-in through the app awaits callback handling, an invited tester and API token verification. [Sign-in configuration and cost](../infra/terraform/README.md#inspect-application-sign-in)

## Week 1 acceptance test

**Passed November 29, 2026 at 9:04 p.m. Eastern in Ohio.** A fresh browser signed in as an administrator-created Cognito tester, returned through FrameFlow's PKCE callback and uploaded the original six-second video. The browser received an S3 version ID, displayed the queued job status, refreshed that status and signed out. The API returned HTTP 401 for `GET /me` without a token. [Repeat the browser check](../README.md#sign-in-and-upload-from-this-computer) · [Fixture and evaluation dataset sources](../eval/README.md)

| Evidence | Recorded value |
| --- | --- |
| RDS | Migration 1 committed over a certificate-verified private connection. pgvector 0.8.6 returned distance 5 for the test vectors. The API used a separate database login restricted to its application tables. |
| Video and upload | Video `cd146e50-8f5f-47a9-b2d0-93a31bbcd063`, upload `c6a7abe0-39c7-452f-8765-c3f9dfe76b83`. |
| S3 and PostgreSQL | S3 version `mQK343PHUwGl2TB45dVR8071.oWW9Wu2` matched the version recorded in the upload and job rows. Downloading that exact version returned 3,717 bytes with SHA-256 `f9baf5815fb547cf8aaaa7575d723c96ba91958c8fca82439b7fd2a3858387cc`, identical to the fixture. |
| SQS | The API published indexing job `316b0aae-286c-4207-8e52-bbd41e8f7ceb` to `frameflow-dev-jobs`. The RDS job remained pending with its publication timestamp set. |
| Automated checks | All eight API and three web tests passed, including the HTTP lifecycle with a fresh PostgreSQL database, signed tokens, two owners, missing/wrong objects, concurrent completion and queue recovery. Production builds, type checks, three Python tests and the Compose web-to-API smoke passed. |
| Cleanup and cost | The disposable tester and database login were removed, the SSM session closed, and Terraform removed all ten temporary relay resources. A subsequent plan reported zero changes. The agreed baseline services, test object, database records and queued job were retained. Actual per-run billing is unverified. [Cost assumptions](../infra/terraform/README.md#estimated-running-cost) |

The separate 4-vCPU Ohio On-Demand G/VT quota request was still open (`CASE_OPENED`, applied quota 0) at the end of the test. The project profile also listed zero AWS Budgets. The owner previously confirmed reviewing the spend limit in AWS Settings. The next roadmap task is the Week 2 inference service. [Week 2 plan](../PLAN.md#week-2--dec-7--dec-13--gpu-inference-service)

## December 2, 2026 · Self-service sign-up

Terraform updated the existing Ohio Cognito user pool to allow self-registration with email confirmation codes. From the local FrameFlow sign-in route, the hosted **Create an account** link opened the **Sign up** form with email, password and confirmation fields. The browser check stopped before submission. All three Terraform tests passed and the post-deployment plan reported zero changes.

## December 2, 2026 · Local video upload recovery

The local API signed a video upload with an expired AWS development session. PostgreSQL recorded the attempt and S3 returned 404 for its object. The development launcher now refreshes temporary credentials in the API container while the host CLI login is active. The API checks the credential lifetime before issuing a URL. The web page can verify interrupted transfers, report storage errors and prompt for another upload.

All nine API tests and five web tests passed, including PostgreSQL rollback when signing fails. Five browser scenarios against simulated services covered recovery and queue confirmation. The rebuilt stack passed its health check. In Ohio, the existing test video's key passed the browser CORS preflight. S3 authenticated the signed, create-only PUT, returned the expected 412, and retained the recorded object version.

## December 2, 2026 · Week 1 checklist review

The cloud upload acceptance test passed. A subsequent user upload also completed against local PostgreSQL, and S3 confirmed its 6,112,832-byte object. Ohio Service Quotas now shows **4 applied On-Demand G/VT vCPUs** and the request is closed. GPU inference is scheduled for Week 2.

The dataset availability review is recorded in [the evaluation notes](../eval/README.md). Those notes document one licensed test clip. Additional licensed clips still need to be documented to complete the planned test collection. The budget alert is prepared in Terraform, and AWS Budgets listed zero budgets for the FrameFlow project at this review.

On December 3, both the `apps` and `python` jobs passed on GitHub for commit `08cf063`. [GitHub Actions run](https://github.com/jiaqigeng/FrameFlow/actions/runs/47039995075)
