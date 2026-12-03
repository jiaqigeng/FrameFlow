import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const minimumSigningWindowSeconds = 30;

function storageCredentialsUnavailable() {
  return new ServiceUnavailableException({
    statusCode: 503,
    code: "UPLOAD_STORAGE_CREDENTIALS_UNAVAILABLE",
    message: "Refresh the video storage credentials and try again.",
  });
}

function isStorageCredentialError(error: unknown) {
  return error instanceof Error && ["CredentialsProviderError", "ExpiredToken", "TokenRefreshRequired"].includes(error.name);
}

export interface JobMessage {
  jobId: string;
  uploadId: string;
  videoId: string;
}

export interface UploadCloud {
  signPut(bucket: string, key: string, size: number, expiresIn: number): Promise<string>;
  inspect(bucket: string, key: string): Promise<{ size?: number; version?: string }>;
  publish(message: JobMessage): Promise<void>;
}

export class AwsUploadCloud implements UploadCloud {
  private readonly s3: S3Client;
  private readonly sqs: SQSClient;

  constructor(region: string, private readonly queueUrl?: string) {
    // Browsers send the video body after signing. Do not sign a checksum for an empty body.
    this.s3 = new S3Client({ region, requestChecksumCalculation: "WHEN_REQUIRED" });
    this.sqs = new SQSClient({ region });
  }

  async signPut(bucket: string, key: string, size: number, expiresIn: number) {
    let expiration: Date | undefined;
    try {
      ({ expiration } = await this.s3.config.credentials());
    } catch {
      throw storageCredentialsUnavailable();
    }
    const signingDate = new Date();
    if (expiration) {
      const remainingSeconds = Math.floor((expiration.getTime() - signingDate.getTime()) / 1000);
      if (!Number.isFinite(remainingSeconds) || remainingSeconds < minimumSigningWindowSeconds) {
        throw storageCredentialsUnavailable();
      }
      expiresIn = Math.min(expiresIn, remainingSeconds);
    }
    const put = new PutObjectCommand({ Bucket: bucket, Key: key, ContentLength: size, IfNoneMatch: "*" });
    try {
      return await getSignedUrl(this.s3, put, {
        expiresIn,
        signingDate,
        signableHeaders: new Set(["content-length", "if-none-match"]),
      });
    } catch (error) {
      if (isStorageCredentialError(error)) throw storageCredentialsUnavailable();
      throw new ServiceUnavailableException("An upload URL could not be issued.");
    }
  }

  async inspect(bucket: string, key: string) {
    try {
      const head = await this.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(10_000),
      });
      return { size: head.ContentLength, version: head.VersionId };
    } catch (error) {
      if (isStorageCredentialError(error)) throw storageCredentialsUnavailable();
      // A missing key can return 403 to roles without s3:ListBucket.
      if (error instanceof S3ServiceException && [403, 404].includes(error.$metadata.httpStatusCode ?? 0)) {
        throw new ConflictException("The uploaded object is not available for verification.");
      }
      throw new ServiceUnavailableException("Video storage is temporarily unavailable.");
    }
  }

  async publish(message: JobMessage) {
    if (!this.queueUrl) throw new ServiceUnavailableException("The jobs queue is not configured.");
    await this.sqs.send(new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: JSON.stringify(message) }), {
      abortSignal: AbortSignal.timeout(10_000),
    });
  }

  destroy() {
    this.s3.destroy();
    this.sqs.destroy();
  }
}
