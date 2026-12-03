import { Body, Controller, Get, HttpCode, Logger, Module, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { Pool } from "pg";
import { AuthenticatedUser, CognitoAuthGuard, CognitoIdentity, cognitoVerifierProvider } from "./auth";
import { AwsUploadCloud } from "./upload-cloud";
import { UploadService } from "./uploads";

@Controller()
class HealthController {
  @Get("health")
  health() {
    return { status: "ok" };
  }
}

@Controller()
@UseGuards(CognitoAuthGuard)
class UploadController {
  constructor(private readonly uploads: UploadService) {}

  @Get("me")
  me(@AuthenticatedUser() identity: CognitoIdentity) {
    return this.uploads.me(identity);
  }

  @Post("uploads")
  initiate(@AuthenticatedUser() identity: CognitoIdentity, @Body() body: unknown) {
    return this.uploads.initiate(identity, body);
  }

  @Post("uploads/:uploadId/complete")
  @HttpCode(200)
  complete(@AuthenticatedUser() identity: CognitoIdentity, @Param("uploadId", ParseUUIDPipe) uploadId: string) {
    return this.uploads.complete(identity, uploadId);
  }

  @Get("videos/:videoId")
  status(@AuthenticatedUser() identity: CognitoIdentity, @Param("videoId", ParseUUIDPipe) videoId: string) {
    return this.uploads.status(identity, videoId);
  }
}

@Module({
  controllers: [HealthController, UploadController],
  providers: [
    cognitoVerifierProvider,
    CognitoAuthGuard,
    {
      provide: UploadService,
      useFactory: () => {
        const servername = process.env.PGTLS_SERVERNAME;
        const pool = new Pool({
          connectionString: process.env.DATABASE_URL,
          connectionTimeoutMillis: 5_000,
          ssl: servername ? { rejectUnauthorized: true, servername } : undefined,
        });
        pool.on("error", () => Logger.warn("An idle PostgreSQL connection closed.", "Database"));
        const cloud = new AwsUploadCloud(process.env.AWS_REGION || "us-east-2", process.env.JOBS_QUEUE_URL);
        return new UploadService(pool, cloud, process.env.MEDIA_BUCKET, Boolean(process.env.JOBS_QUEUE_URL), () => cloud.destroy());
      },
    },
  ],
})
export class AppModule {}
