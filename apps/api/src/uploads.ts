import {
  BadRequestException, ConflictException, GoneException, Logger, NotFoundException,
  OnModuleDestroy, OnModuleInit, ServiceUnavailableException,
} from "@nestjs/common";
import { Pool, PoolClient } from "pg";
import type { CognitoIdentity } from "./auth";
import type { JobMessage, UploadCloud } from "./upload-cloud";

const maxUploadBytes = 5 * 1024 ** 3; // S3 single PUT limit
const uploadLifetimeSeconds = 15 * 60;

function uploadDetails(body: unknown) {
  if (!body || typeof body !== "object") throw new BadRequestException("Expected fileName and sizeBytes.");
  const { fileName, sizeBytes } = body as Record<string, unknown>;
  if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 255 || /[\u0000-\u001f\u007f]/u.test(fileName)) {
    throw new BadRequestException("Supply a file name of up to 255 characters.");
  }
  if (typeof sizeBytes !== "number" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxUploadBytes) {
    throw new BadRequestException("Supply a positive file size of at most 5 GiB.");
  }
  return { fileName: fileName.trim(), sizeBytes };
}

async function transaction<T>(pool: Pool, operation: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

async function ensureOwner(db: PoolClient, identity: CognitoIdentity): Promise<string> {
  const params = [identity.issuer, identity.subject];
  await db.query(
    "INSERT INTO users (auth_issuer, auth_subject) VALUES ($1, $2) ON CONFLICT (auth_issuer, auth_subject) DO NOTHING",
    params,
  );
  const result = await db.query<{ id: string }>(
    "SELECT id FROM users WHERE auth_issuer = $1 AND auth_subject = $2",
    params,
  );
  return result.rows[0].id;
}

interface SessionRow {
  id: string;
  video_id: string;
  bucket_name: string;
  object_key: string;
  expected_size_bytes: string;
  completed_at: Date | null;
  expired: boolean;
}

interface VideoStatus {
  videoId: string;
  fileName: string;
  status: "awaiting_upload" | "expired" | "pending" | "running" | "succeeded" | "failed";
  jobId: string | null;
  published: boolean;
}

export class UploadService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(UploadService.name);
  private timer?: NodeJS.Timeout;
  private recovery?: Promise<void>;

  constructor(
    private readonly pool: Pool,
    private readonly cloud: UploadCloud,
    private readonly bucket: string | undefined,
    private readonly reconcile: boolean,
    private readonly closeCloud?: () => void,
  ) {}

  onModuleInit() {
    if (!this.reconcile) return;
    this.timer = setInterval(() => {
      if (!this.recovery) {
        this.recovery = this.retryUnpublished()
          .catch(() => this.log.warn("Could not check pending indexing jobs."))
          .finally(() => { this.recovery = undefined; });
      }
    }, 30_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.recovery;
    await this.pool.end();
    this.closeCloud?.();
  }

  async me(identity: CognitoIdentity) {
    return { id: await transaction(this.pool, (db) => ensureOwner(db, identity)) };
  }

  async initiate(identity: CognitoIdentity, body: unknown) {
    const { fileName, sizeBytes } = uploadDetails(body);
    const bucket = this.bucket;
    if (!bucket) throw new ServiceUnavailableException("Video storage is not configured.");
    return transaction(this.pool, async (db) => {
      const ownerId = await ensureOwner(db, identity);
      const video = await db.query<{ id: string }>(
        "INSERT INTO videos (owner_id, file_name) VALUES ($1, $2) RETURNING id",
        [ownerId, fileName],
      );
      const videoId = video.rows[0].id;
      const session = await db.query<{ id: string; object_key: string; expires_at: Date }>(
        `INSERT INTO upload_sessions (owner_id, video_id, bucket_name, expected_size_bytes, expires_at)
         VALUES ($1, $2, $3, $4, now() + $5 * interval '1 second')
         RETURNING id, object_key, expires_at`,
        [ownerId, videoId, bucket, sizeBytes, uploadLifetimeSeconds],
      );
      const { id, object_key, expires_at } = session.rows[0];
      const uploadUrl = await this.cloud.signPut(bucket, object_key, sizeBytes, uploadLifetimeSeconds);
      return { videoId, uploadId: id, uploadUrl, uploadHeaders: { "If-None-Match": "*" }, expiresAt: expires_at };
    });
  }

  async complete(identity: CognitoIdentity, uploadId: string) {
    const result = await transaction(this.pool, async (db) => {
      const owned = await db.query<SessionRow>(
        `SELECT s.*, s.expires_at <= clock_timestamp() AS expired
         FROM upload_sessions s JOIN users u ON u.id = s.owner_id
         WHERE s.id = $1 AND u.auth_issuer = $2 AND u.auth_subject = $3
         FOR UPDATE OF s`,
        [uploadId, identity.issuer, identity.subject],
      );
      const session = owned.rows[0];
      if (!session) throw new NotFoundException("Upload not found.");
      if (session.completed_at) {
        const job = await db.query<{ id: string }>("SELECT id FROM jobs WHERE upload_session_id = $1", [uploadId]);
        return { videoId: session.video_id, jobId: job.rows[0].id };
      }
      if (session.expired) throw new GoneException("This upload session has expired.");
      const { size, version } = await this.cloud.inspect(session.bucket_name, session.object_key);
      if (size !== Number(session.expected_size_bytes)) {
        throw new ConflictException("The stored file size does not match the upload session.");
      }
      if (!version?.trim() || version.trim() === "null") {
        throw new ConflictException("The source object must have an S3 version ID.");
      }
      await db.query(
        `UPDATE upload_sessions SET completed_at = clock_timestamp(), object_version_id = $2,
         verified_size_bytes = $3 WHERE id = $1`, [uploadId, version, size],
      );
      const job = await db.query<{ id: string }>(
        "INSERT INTO jobs (upload_session_id, source_version_id) VALUES ($1, $2) RETURNING id", [uploadId, version],
      );
      return { videoId: session.video_id, jobId: job.rows[0].id };
    });
    await this.tryPublish(result.jobId);
    return this.status(identity, result.videoId);
  }

  async status(identity: CognitoIdentity, videoId: string): Promise<VideoStatus> {
    const result = await this.pool.query<VideoStatus>(
      `SELECT v.id AS "videoId", v.file_name AS "fileName", j.id AS "jobId",
              j.published_at IS NOT NULL AS published,
              COALESCE(j.status, CASE WHEN s.expires_at <= now() THEN 'expired' ELSE 'awaiting_upload' END) AS status
       FROM videos v JOIN users u ON u.id = v.owner_id
       JOIN upload_sessions s ON s.video_id = v.id LEFT JOIN jobs j ON j.upload_session_id = s.id
       WHERE v.id = $1 AND u.auth_issuer = $2 AND u.auth_subject = $3`,
      [videoId, identity.issuer, identity.subject],
    );
    if (!result.rows[0]) throw new NotFoundException("Video not found.");
    return result.rows[0];
  }

  async retryUnpublished() {
    const pending = await this.pool.query<{ id: string }>(
      "SELECT id FROM jobs WHERE published_at IS NULL AND status = 'pending' ORDER BY created_at, id LIMIT 25",
    );
    for (const { id } of pending.rows) await this.tryPublish(id);
  }

  private async tryPublish(jobId: string) {
    try {
      await transaction(this.pool, async (db) => {
        const result = await db.query<JobMessage>(
          `SELECT j.id AS "jobId", s.id AS "uploadId", s.video_id AS "videoId"
           FROM jobs j JOIN upload_sessions s ON s.id = j.upload_session_id
           WHERE j.id = $1 AND j.published_at IS NULL AND j.status = 'pending'
           FOR UPDATE OF j SKIP LOCKED`, [jobId],
        );
        if (!result.rows[0]) return;
        await this.cloud.publish(result.rows[0]);
        await db.query("UPDATE jobs SET published_at = clock_timestamp() WHERE id = $1", [jobId]);
      });
    } catch {
      // A timeout can follow delivery. Every retry carries the same durable job ID.
      this.log.warn(`Job ${jobId} publication is pending and will be retried.`);
    }
  }
}
