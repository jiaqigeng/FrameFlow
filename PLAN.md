# FrameFlow — Implementation Plan

**Project window:** November 30, 2026 – February 28, 2027  
**Target releases:** v0.1 by January 1; v0.5 by January 31; v1.0 by February 28, 2027  
**Approach:** Cloud-first, local-friendly. Build incrementally, validate continuously, and deploy to AWS early.  
**Status:** Planned, not implemented. Assumed development capacity: approximately 15–20 hours/week; reduce optional scope before moving release dates.

This plan supersedes the original six-week schedule in the November 29 revised proposal. The proposal remains the reference for product direction and experiment design. This file defines the implementation order and release gates.

## 1. Project objective

Build a multimodal video retrieval system that lets a user upload videos, search their contents using natural language or an image, and jump to the relevant timestamped segment. Add speech-aware retrieval, quantitative ML evaluation, GPU inference optimization, and reliable cloud infrastructure after the initial release.

FrameFlow is a portfolio project for ML Systems, AI Infrastructure, Search/Retrieval, and Backend Engineering roles. Its differentiators must be measured retrieval quality, throughput, latency, cost, and failure recovery—not the number of technologies used.

### Release requirements

| Release | Deadline | Required outcome |
|---|---|---|
| v0.1 — Cloud MVP | Jan 1, 2027 | Working AWS-hosted upload, indexing, text/image search, timestamp playback, and a small baseline evaluation. GPU may be started manually for demos. |
| v0.5 — ML Systems | Jan 31, 2027 | Speech retrieval, hybrid search, reproducible model comparison, embedding tradeoffs, and an evaluation report. |
| v1.0 — Final release | Feb 28, 2027 | Measured GPU optimization, robust job processing, versioned indexes, observability, load tests, reproducible deployment, and documented results. |

The v1.0 target is a production-oriented portfolio system, not a claim of enterprise production readiness or a contractual SLA.

## 2. Instructions for Codex

1. Inspect the existing repository, Git status, dependencies, configuration, tests, and documentation before changing anything. Preserve existing working functionality and adapt this plan to the actual repository rather than blindly recreating it.
2. Treat this as the master roadmap, not an instruction to implement all 13 weeks in one session. Work on the current approved milestone only. Break each week into small independently testable tasks.
3. Before implementation, describe the task, proposed files/modules, dependencies, risks, and acceptance tests. Prefer simple designs that satisfy the requirements. Record material deviations in a short architecture decision record (ADR).
4. Make focused changes. Add tests and documentation alongside code. Run the relevant lint, type checks, tests, build, and smoke checks. Never claim a test passed unless it actually ran successfully.
5. Do not invent benchmark results, AWS prices, model support, service availability, or deployment success. Pin compatible dependencies and model revisions after verifying them against official documentation and actual runtime tests.
6. Never hard-code credentials, expose private services publicly for convenience, or commit secrets, downloaded model weights, private media, or large benchmark datasets. Do not delete existing data or resources without explicit approval.
7. Do not provision, modify, or destroy live AWS resources, start billable GPU instances, or run costly workloads without explicit user approval for that operation. Generate Terraform plans and explain expected resources, cost drivers, and security implications first. Approval of this roadmap is not approval to spend money.
8. Keep `docs/progress.md` current: completed tasks, actual verification evidence, outstanding tasks, blockers, and next recommended task. Use `docs/adr/` for decisions and `docs/experiments/` for results. Do not mark acceptance criteria complete when they remain unverified.
9. At the end of each task, report changes, exact commands to reproduce them, test results, unresolved issues, cloud changes/cost implications, and the next small task. Stop before starting a new milestone unless instructed to continue.

## 3. Architecture and stack

Use a modular monorepo. Keep product logic separate from ML inference and experiment code. Avoid unnecessary microservices, Kubernetes, Kafka, Redis, and a dedicated vector database in the initial scope.

| Component | Technology |
|---|---|
| Web application | Next.js, TypeScript, hls.js |
| Product API | NestJS, TypeScript |
| Video-processing worker | Python, FFmpeg, SQS consumer |
| GPU inference | Python, FastAPI, PyTorch; vLLM pooling runner after compatibility validation |
| Initial embedding model | Qwen3-VL-Embedding-2B |
| Comparison models | WeMM-Embedding-2B, SigLIP 2 (frame-aggregated baseline) |
| Speech recognition | faster-whisper, large-v3-turbo (January) |
| Database | PostgreSQL 17, pgvector 0.8-compatible extension on RDS; confirm available versions in target region |
| Object storage and queues | Amazon S3, SQS + DLQ |
| Container registry and runtime | ECR; ECS Fargate for web/API/CPU workers; EC2 GPU for inference, optionally managed by ECS on EC2 later |
| Delivery | CloudFront, ALB, HTTPS; private S3 media with signed access |
| Infrastructure / CI | Terraform, GitHub Actions, AWS IAM roles/OIDC |
| Observability | CloudWatch initially; OpenTelemetry, Prometheus, Grafana, DCGM later |
| Evaluation / load tests | Python evaluation harness, k6 |

Do not use VideoPrism. Defer fine-tuning, 8B models, clip-to-video search, advanced segmentation, and binary quantization unless the core milestones are on track.

### Proposed repository layout

Adapt this layout if the repository already has a sensible structure.

```text
frameflow/
  apps/
    web/                 # Next.js
    api/                 # NestJS
  services/
    video-worker/        # video processing, indexing jobs
    inference/           # model adapters and embedding API
  packages/
    contracts/           # shared schemas / API contracts
  db/                    # migrations and fixtures
  infra/
    terraform/           # AWS resources and environment config
  eval/                  # datasets, benchmarks, metrics, reports
  tests/                 # integration and end-to-end tests
  docs/
    adr/
    experiments/
    progress.md
  docker-compose.yml
  .env.example
  README.md
  AGENTS.md              # short, repo-wide coding instructions
  PLAN.md                # this roadmap
```

### Core data flows

**Indexing:** Browser requests upload session from API → browser uploads directly to private S3 with presigned URL(s) → API verifies completed upload and creates a job → SQS → video worker probes, transcodes, samples frames, and creates timestamped segments → inference service embeds each segment → worker upserts vectors and metadata in PostgreSQL → video becomes searchable.

**Search:** Browser submits text or image query → API validates query and visibility → inference service generates a query vector using the same embedding set as indexed segments → pgvector retrieval with permission filtering → API returns ranked video IDs, segment start/end timestamps, scores, and authorized playback information → browser seeks to the selected segment.

**January extension:** ASR creates timestamped transcript chunks → transcript vector and full-text retrieval → reciprocal rank fusion (RRF) with visual retrieval → optional reranking → merge/refine timestamped results.

### Data and interface invariants

- Core entities: users/ownership, videos, upload sessions, segments, jobs/stages, embedding sets, segment embeddings. Add transcript chunks and transactional outbox tables as needed.
- Video and segment identifiers are stable; timestamps use integer milliseconds, with `start_ms < end_ms`. Store the model ID, revision, dimensions, preprocessing version and precision for each embedding set.
- Use idempotent writes and uniqueness constraints for stage outputs and segment embeddings. Keep incompatible embedding sets in separate physical indexes; never compare query vectors against embeddings from a different model or preprocessing version.
- Use Amazon Cognito as the sole sign-in provider for FrameFlow users. The API verifies the Cognito access token and scopes S3 keys, media, search results, playback and status to the authenticated owner. Require authentication for every upload. [Sign-in decision](docs/adr/0002-cognito-user-identity.md)
- Start with fixed 10-second segments with 2-second overlap. Make frame count and segment settings configurable. Use uniform frame sampling when comparing different frame counts, respecting available source frames.
- Define explicit API contracts for creating/completing uploads, listing videos, retrieving indexing status, text/image search, and authorized playback. Publish OpenAPI documentation for the product and inference APIs.
- For MVP, a job must be recoverable if message publication fails after a database commit; use a reconciliation mechanism until the full transactional outbox is introduced. A stage is not complete until its durable outputs are verified.

### AWS operating rules

- Default region: `us-east-1`, subject to confirmation of GPU quota and availability. Use tagged dev resources and a reproducible Terraform configuration from Week 1.
- Use least-privilege IAM, blocked public S3 access, encryption, restricted security groups, and private RDS/GPU endpoints. Use SSM port forwarding or a deployed API for development access; do not make RDS publicly accessible. Document the VPC egress strategy, including any NAT, endpoints, or temporary access needed to download models and pull images.
- Start with a manually controlled EC2 GPU instance (candidate: `g6.xlarge`, NVIDIA L4). Request quota immediately. Validate capacity and model memory requirements before committing to it. Use Spot for interruptible batch experiments where practical; use On-Demand for predictable demos. Do not add automatic scaling until the core pipeline is measured.
- Keep the GPU off when idle. Stop/start operations are separate from workload correctness; live semantic search will be unavailable when its embedding service is off. The MVP may require manual warmup; return a clear unavailable status rather than silently failing. Evaluate automatic startup in February.
- Configure budget alerts and resource tags early. Suggested alert thresholds: $50/$150/$300, subject to owner approval. Alerts are not spending caps. Review estimated and actual costs, including disks, RDS, ALB, networking, logs, and data transfer, not just GPU hours. Keep a teardown checklist and preserve any required data safely.

## 4. Weekly implementation roadmap

### Phase 1 — December: AWS-hosted functional product

#### Week 1 | Nov 30 – Dec 6 — Project foundation and AWS

- Inspect or initialize the monorepo, app/service skeletons, Docker Compose, configuration validation, tests, and CI skeleton.
- Set up AWS CLI access and Terraform modules for IAM, VPC, S3, SQS/DLQ, ECR and RDS. Prepare budget alerts and request GPU quota. Provision only after approval; prioritize a small working dev environment over full network complexity.
- Add database migrations and core video/upload/job records; confirm pgvector is available.
- Implement upload initiation/completion, direct presigned S3 upload, ownership and object verification, and video status retrieval.
- Acquire a small licensed test video corpus and check availability of planned evaluation datasets.

**Acceptance gate:** A test video uploaded through the API is stored in real S3 and has a valid corresponding RDS record. Infrastructure is reproducible and the upload path has automated integration tests. If AWS access or quota is blocked, document it and keep local tests moving; do not mark the cloud gate complete.

#### Week 2 | Dec 7 – Dec 13 — GPU inference service

- Build a GPU Docker image; publish it to ECR and run on an approved EC2 GPU instance. Validate NVIDIA runtime and model weights access.
- Implement the model adapter and FastAPI endpoints for text, image and video-frame embeddings. Pin model and preprocessing revisions; validate dimensions, normalization and deterministic input formatting.
- Verify vLLM pooling-runner compatibility with the selected model. Use a tested Transformers/PyTorch implementation as fallback if needed; do not block the MVP on serving optimization.
- Add input size limits, timeout handling, health/readiness checks, smoke tests, and basic logs. Record warm/cold latency, peak VRAM and throughput baselines.
- Establish private connectivity to inference and a documented start/stop procedure.

**Acceptance gate:** Real text, image and video-segment inputs produce valid vectors on AWS GPU. A small positive/negative similarity test passes, and measured baseline results are saved with hardware/model configuration.

#### Week 3 | Dec 14 – Dec 20 — Video indexing pipeline

- Implement SQS job consumption, state transitions, FFmpeg probing, 480p/720p HLS renditions, thumbnails, and fixed-window segmentation. If two renditions delay the release, one is enough for MVP.
- Sample frames, invoke inference, store vectors and segment metadata in pgvector, and save media artifacts to private S3.
- Implement bounded retries, deterministic output keys, idempotent upserts, visibility handling for long jobs, and basic reconciliation for unfinished jobs.
- Add progress/status endpoints, invalid-media handling, and end-to-end indexing tests.

**Acceptance gate:** A newly uploaded video automatically reaches `indexed` with playable media, valid timestamps, and stored vectors. Reprocessing it does not duplicate segments.

#### Week 4 | Dec 21 – Dec 27 — Search, UI and cloud deployment

- Implement text and image search using the active embedding set; create the HNSW index and enforce ownership filters.
- Build upload, library/status, search results, and HLS playback pages. Clicking a result seeks to its segment start time.
- Deploy web/API/CPU worker containers to ECS Fargate using ECR. Integrate the private GPU service, RDS, S3 and SQS.
- Configure HTTPS, ALB, CloudFront and authorized media delivery. If CDN integration risks the milestone, use secure direct S3 playback temporarily and document the follow-up.
- Run an AWS end-to-end smoke test with a real video and cross-user access checks.

**Acceptance gate:** An authenticated user can upload, index, search by text/image, and play a matching timestamp through the AWS-hosted web application.

#### Week 5 | Dec 28 – Jan 3 — Release v0.1 (by Jan 1)

- Freeze new features. Fix integration issues; prepare a small demo corpus and curated text/image queries.
- Build the initial evaluation harness: labeled queries, Recall@K, latency, reproducible run configuration and machine-readable results.
- Document deployment, GPU warmup, costs, limitations, architecture, and one-command local development startup (with documented prerequisites).
- Record a 2–3 minute demo and create the v0.1 release by January 1. January 2–3 are buffer days, not new scope.

**Acceptance gate:** The cloud demo works end to end and a small, honest baseline evaluation is reproducible. Missing features are explicitly recorded.

### Phase 2 — January: ML retrieval and evaluation

#### Week 6 | Jan 4 – Jan 10 — ASR and hybrid search

- Add faster-whisper transcription and timestamp-aligned transcript chunks.
- Implement transcript embeddings, PostgreSQL full-text search, and RRF of visual, transcript-vector and keyword results. Map transcript hits to video segments.
- Add a speech-focused labeled evaluation set (start small; target about 100 queries if feasible). Compare visual-only vs hybrid retrieval.

**Acceptance gate:** Speech-only queries can retrieve relevant moments; the evaluation report shows measured gains or limitations of each retrieval path.

#### Week 7 | Jan 11 – Jan 17 — Model benchmark

- Add WeMM-Embedding-2B and a SigLIP 2 frame-aggregation baseline through a common adapter interface. Validate actual model availability and input support.
- Run Qwen, WeMM and SigLIP on the same available MSR-VTT test protocol, using documented and appropriate model-specific preprocessing. Verify dataset splits and licenses before publishing.
- Measure Recall@1/5/10, MRR/nDCG where applicable, embedding latency, throughput, memory and cost. Select the default model based on observed quality/cost tradeoffs.

**Acceptance gate:** A reproducible comparison report exists for the three target models, or for clearly documented substitutes if availability blocks one. No fabricated values or unsupported comparisons to paper scores.

#### Week 8 | Jan 18 – Jan 24 — Embedding efficiency

- For models supporting Matryoshka truncation, test supported 256/512/1024/2048-dimensional variants. Keep normalization consistent.
- Compare `halfvec` precision and dimensionality separately where possible; respect pgvector index limits. Measure index size, memory, ANN recall versus exact search and latency.
- Evaluate uniform 4/8/16/32-frame sampling where the video/model permits it. Log actual frame counts. Avoid conflating frame count with segment duration.
- Record accuracy-versus-cost curves and choose default settings.

**Acceptance gate:** Documented experiments justify the chosen embedding dimension, storage format and sampling strategy using actual results.

#### Week 9 | Jan 25 – Jan 31 — Moment evaluation and v0.5

- Add temporal evaluation on an available Charades-STA or QVHighlights subset; measure moment retrieval at IoU thresholds. Establish fixed-segment baseline.
- If capacity permits, implement Qwen3-VL-Reranker-2B and compare no rerank vs top-20/top-50. Keep it only if measured gains justify the latency.
- Consolidate experiment scripts, configurations, result files and charts. Include confidence intervals where sample size supports meaningful estimation.
- Publish v0.5 and update the system design based on results.

**Acceptance gate:** Model, hybrid, embedding and temporal experiments are reproducible and documented; reranking is optional if core work runs late.

### Phase 3 — February: Infrastructure, performance and final release

#### Week 10 | Feb 1 – Feb 7 — GPU performance and cost

- Compare naive PyTorch inference against batched inference/vLLM where supported, using equivalent inputs, hardware and workload.
- Tune batch size and visual-token limits; profile CPU decode vs NVDEC, and NVENC only where it improves the relevant workload.
- Add DCGM GPU metrics and measure utilization, peak VRAM, segments/sec, video-hours/GPU-hour and cost/indexed video-hour. Report warm and cold paths separately.

**Acceptance gate:** A before/after performance report explains observed bottlenecks, improvements and remaining limitations; no required speedup is assumed.

#### Week 11 | Feb 8 – Feb 14 — Distributed job reliability

- Add transactional outbox + relay, stage leases with fencing or equivalent stale-writer protection, visibility heartbeats, retry policy, DLQ inspection/redrive, and reconciliation.
- Separate retryable and permanent failures. Ensure duplicate delivery and concurrent retries cannot publish conflicting outputs.
- Add scripted fault-injection tests: worker termination, duplicate messages, GPU worker interruption, simulated S3 failure and database connection interruption. Avoid destructive live database tests without approval.

**Acceptance gate:** Recoverable jobs eventually complete under tested failures with no missing/duplicate segment records. Permanent failures reach a clear terminal state. Publish actual run counts and recovery latency.

#### Week 12 | Feb 15 – Feb 21 — Reindexing, scaling and observability

- Implement versioned embedding indexes, backfill, catch-up for newly uploaded videos, validated active-set cutover and rollback. Keep query and index model versions consistent during cutover.
- Integrate OpenTelemetry traces across API/queue/worker/inference, structured logs, Prometheus/Grafana dashboards and GPU metrics. Track queue age, indexing errors, throughput and search latency.
- Evaluate queue-based GPU worker scaling (ECS on EC2 or another justified approach). Treat online query availability separately; measure cold-start behavior and document the chosen warm/scale-to-zero policy.
- Use k6 and exact-search ground truth to test latency/ANN recall with ownership filters and concurrent ingest. Start with small corpora, scale toward 1M synthetic/padded vectors if resources permit, and clearly separate synthetic scale tests from real media.

**Acceptance gate:** Index cutover/rollback, telemetry and load-test results are demonstrated. Autoscaling and million-vector testing are stretch if time/cost makes them impractical; report any unverified behavior.

#### Week 13 | Feb 22 – Feb 28 — Final release

- Freeze features; fix regressions, run complete supported test suites, check deployment reproducibility and security/cost settings.
- Finalize README, architecture diagram, data flow, API docs, benchmark commands, results tables, limitations, and deployment/teardown instructions.
- Publish a technical write-up with real findings (including negative results) and a final demo showing video search, speech retrieval, and worker recovery.
- Draft résumé bullets using verified model, throughput, cost, scale and reliability measurements only. Never present synthetic-vector scale as real indexed videos.
- Release v1.0 and stop or tear down unnecessary AWS resources after explicit approval.

**Acceptance gate:** Repository and documentation are shareable, the demo is repeatable, benchmark evidence is retained, and every claimed result can be traced to a recorded run.

## 5. Engineering quality and measurement

Each completed milestone must have relevant automated tests, reproducible commands, and a documented manual/cloud smoke test when applicable. Use unit tests for segmentation, state transitions, fusion and validation; integration tests for the database, S3/queue contracts and model adapters; end-to-end tests for upload → index → search → playback.

Record model revision, input settings, dataset split, hardware, software versions, corpus size, sample size, concurrency, warmup, raw results, and pricing assumptions for benchmarks. Store compact JSON/CSV results and scripts; do not commit large raw media. Compare equivalent conditions and report uncertainty and failures.

Initial proposal hypotheses (not promises or achieved results):

- ANN Recall@10 >= 0.95 relative to exact search at P95 <= 50 ms for a 1M-vector test, with ownership filtering and concurrent ingestion; measure ANN/database time separately from end-to-end request time.
- Warm end-to-end P95 <= 300 ms without reranking and <= 1.5 s with top-20 reranking, under a documented workload. Report P50/P95/P99, QPS, error rates and cold starts.
- Aim for 2x GPU indexing throughput and lower cost versus the naive baseline; actual results may differ. Report total indexing cost including CPU and GPU compute and distinguish allocated infrastructure/transfer costs.
- Test zero lost/duplicate segments in recoverable fault runs; target up to 100 runs if practical. Measure actual recovery time and failed requests during reindex cutover.

Do not tune on the final test set. Use a development subset for tuning and hold out an evaluation set where feasible. Document missing datasets, exclusions, and any protocol changes.

## 6. Priorities and scope control

Protect the following: AWS integration from Week 1, a functional cloud demo by Jan 1, text/image video search, reproducible evaluation, speech-aware retrieval, GPU profiling, basic fault recovery, and a strong final write-up.

If schedule or cost becomes a problem, defer in this order: clip queries and 8B/extra models (already deferred); advanced segmentation/binary quantization; second HLS rendition and extra UI polish; reranking/top-50; automated GPU scale-to-zero; million-vector stress tests and additional dashboards. Do not sacrifice the core evaluation, reliable indexing, or final documentation to add tools. Surface material changes to milestone requirements for approval.

## 7. First Codex session

Execute **Week 1, Task 1 only**: inspect the repository, identify existing components and gaps, create or refine the project structure and local-development configuration, and establish the progress/decision log. Include a minimal smoke test and explain how to run it. Outline remaining Week 1 tasks in dependency order, including required AWS prerequisites and approvals. Do not start paid AWS resources or begin Week 2 in this session.
