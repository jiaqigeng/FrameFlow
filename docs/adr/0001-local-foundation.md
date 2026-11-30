# ADR 0001 · Local foundation and video processing

Accepted November 29, 2026 for Week 1, Task 1.

The initial foundation included a Python prototype for previewing six-second clip ranges. The roadmap assigns upload sessions to the authenticated product API and segmentation to a separate indexing worker.

Use npm workspaces for the Next.js app in `apps/web` and the NestJS API in `apps/api`. Docker Compose runs both alongside PostgreSQL 17 with pgvector so developers can verify the first service connection locally. The status endpoint reports API liveness. Compose verifies the database independently by executing a vector query.

The November 29 cleanup retired the preview CLI and its standalone upload path. Keep the tested media-duration reader in `src/frameflow/media.py` for probing source videos. The planned indexing worker will own the configurable 10-second windows, 2-second overlap, and integer millisecond timestamps. Introduce `services/video-worker` and `services/inference` when their first executable stages are implemented. The planned inference backend starts with Qwen3-VL-Embedding-2B, pending runtime validation.

The roadmap names `us-east-1` provisionally. The project's assigned Region governs regional resources. Confirm it in AWS Settings before preparing a Terraform plan. The local stack has no Region dependency.
