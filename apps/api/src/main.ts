import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { getPort } from "./config";

async function main() {
  const port = getPort(process.env.PORT);
  const host = process.env.HOST || "127.0.0.1";
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(port, host);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
