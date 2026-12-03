const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID, sign } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { Pool } = require("pg");
const { ConflictException, ServiceUnavailableException } = require("@nestjs/common");
const { AwsUploadCloud } = require("../dist/upload-cloud.js");
const { UploadService } = require("../dist/uploads.js");
const { AppModule } = require("../dist/app.module.js");
const { createCognitoVerifier, cognitoVerifierProvider } = require("../dist/auth.js");

test("the presigned PUT binds the key, file length and create-only header", async (t) => {
  const names = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_PROFILE", "AWS_SESSION_TOKEN", "AWS_CREDENTIAL_EXPIRATION", "AWS_ENDPOINT_URL", "AWS_ENDPOINT_URL_S3"];
  const saved = names.map((name) => process.env[name]);
  t.after(() => names.forEach((name, index) => {
    if (saved[index] === undefined) delete process.env[name];
    else process.env[name] = saved[index];
  }));
  for (const name of names) delete process.env[name];
  process.env.AWS_ACCESS_KEY_ID = "offline-test-key";
  process.env.AWS_SECRET_ACCESS_KEY = "offline-test-secret";
  const cloud = new AwsUploadCloud("us-east-2");
  t.after(() => cloud.destroy());
  const url = new URL(await cloud.signPut("test-frameflow-bucket", "owners/a/uploads/b/source", 30, 120));
  assert.equal(url.pathname, "/owners/a/uploads/b/source");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "120");
  const signed = url.searchParams.get("X-Amz-SignedHeaders").split(";");
  assert.ok(signed.includes("content-length") && signed.includes("if-none-match"));
  assert.ok(![...url.searchParams.keys()].some((key) => key.startsWith("x-amz-checksum-")));
});

test("presigning respects credential expiration and reports when the provider needs renewal", async (t) => {
  const cloud = new AwsUploadCloud("us-east-2");
  t.after(() => cloud.destroy());
  let expiration = new Date(Date.now() + 120_000);
  const credentialProvider = async () => {
    if (!expiration) throw new Error("test provider unavailable");
    return { accessKeyId: "offline-test-key", secretAccessKey: "offline-test-secret", sessionToken: "test", expiration };
  };
  t.mock.getter(cloud.s3.config, "credentials", () => credentialProvider);
  const sign = () => cloud.signPut("test-frameflow-bucket", "source", 30, 900);
  const url = new URL(await sign());
  const lifetime = Number(url.searchParams.get("X-Amz-Expires"));
  assert.ok(lifetime >= 30 && lifetime <= 120);
  for (const unusableExpiration of [new Date(Date.now() + 10_000), new Date(0), new Date(NaN), undefined]) {
    expiration = unusableExpiration;
    await assert.rejects(sign, (error) =>
      error.getStatus() === 503 && error.getResponse().code === "UPLOAD_STORAGE_CREDENTIALS_UNAVAILABLE");
  }
});

// The caller supplies a PostgreSQL test server with CREATE DATABASE permission.
// Each run uses a fresh database, including for the background publisher scan.
test("authenticated upload lifecycle against PostgreSQL", {
  skip: !process.env.TEST_DATABASE_URL && process.env.FRAMEFLOW_TEST_DATABASE !== "1",
}, async (t) => {
  const { Test } = require("@nestjs/testing");
  const database = "frameflow_api_test_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  let pool;
  let app;
  let created = false;
  t.after(async () => {
    try {
      if (app) await app.close();
      else if (pool) await pool.end();
      if (created) await admin.query(`DROP DATABASE "${database}"`);
    } finally {
      await admin.end();
    }
  });
  await admin.query(`CREATE DATABASE "${database}"`);
  created = true;
  const url = process.env.TEST_DATABASE_URL && new URL(process.env.TEST_DATABASE_URL);
  if (url) url.pathname = "/" + database;
  pool = new Pool(url ? { connectionString: url.toString() } : { database });
  const migration = await readFile(path.join(__dirname, "../../../db/migrations/001_uploads.sql"), "utf8");
  await pool.query(migration);

  const objects = new Map();
  const puts = [];
  const messages = [];
  let queueAvailable = false;
  const cloud = {
    async signPut(bucket, key) {
      puts.push({ bucket, key });
      return "https://signed.example.test/" + key;
    },
    async inspect(bucket, key) {
      const object = objects.get(bucket + "/" + key);
      if (!object) throw new ConflictException("Object missing");
      return object;
    },
    async publish(message) {
      if (!queueAvailable) throw new Error("Queue unavailable");
      messages.push(message);
    },
  };
  const service = new UploadService(pool, cloud, "test-media", false);
  const userPool = "us-east-2_TestPool";
  const client = "frameflow-integration-test";
  const issuer = "https://cognito-idp.us-east-2.amazonaws.com/" + userPool;
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const verifier = createCognitoVerifier(userPool, client);
  verifier.cacheJwks({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" }] });
  function token(subject) {
    const claims = { iss: issuer, sub: subject, client_id: client, token_use: "access", exp: Math.floor(Date.now() / 1000) + 600 };
    const payload = [{ alg: "RS256", kid: "local" }, claims].map((p) => Buffer.from(JSON.stringify(p)).toString("base64url")).join(".");
    return payload + "." + sign("RSA-SHA256", Buffer.from(payload), keys.privateKey).toString("base64url");
  }
  const owner = token(randomUUID());
  const stranger = token(randomUUID());
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(cognitoVerifierProvider.provide).useValue(verifier)
    .overrideProvider(UploadService).useValue(service)
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  async function request(method, route, bearer, body) {
    const headers = {};
    if (bearer) headers.authorization = "Bearer " + bearer;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(origin + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }

  assert.equal((await request("GET", "/me")).status, 401);
  const me = await request("GET", "/me", owner);
  assert.equal(me.status, 200);
  assert.equal((await request("GET", "/me", owner)).data.id, me.data.id);
  assert.equal((await request("POST", "/uploads", owner, { fileName: "video.mp4", sizeBytes: 0 })).status, 400);
  const signingFailure = t.mock.method(cloud, "signPut", async () => { throw new ServiceUnavailableException(); });
  assert.equal((await request("POST", "/uploads", owner, { fileName: "retry.mp4", sizeBytes: 42 })).status, 503);
  assert.equal((await pool.query("SELECT id FROM videos")).rowCount, 0);
  assert.equal((await pool.query("SELECT id FROM upload_sessions")).rowCount, 0);
  signingFailure.mock.restore();
  const start = await request("POST", "/uploads", owner, { fileName: "video.mp4", sizeBytes: 42, ownerId: "untrusted" });
  assert.equal(start.status, 201);
  const { videoId, uploadId, uploadHeaders } = start.data;
  assert.deepEqual(uploadHeaders, { "If-None-Match": "*" });
  assert.deepEqual(puts, [{ bucket: "test-media", key: `owners/${me.data.id}/uploads/${uploadId}/source` }]);
  const statusRoute = "/videos/" + videoId;
  const completeRoute = "/uploads/" + uploadId + "/complete";
  assert.equal((await request("GET", statusRoute, owner)).data.status, "awaiting_upload");
  assert.equal((await request("GET", statusRoute, stranger)).status, 404);
  assert.equal((await request("POST", completeRoute, stranger)).status, 404);
  assert.equal((await request("POST", completeRoute, owner)).status, 409);
  const source = "test-media/" + puts[0].key;
  objects.set(source, { size: 39, version: "v1" });
  assert.equal((await request("POST", completeRoute, owner)).status, 409);
  objects.set(source, { size: 42, version: "null" });
  assert.equal((await request("POST", completeRoute, owner)).status, 409);
  assert.equal((await pool.query("SELECT id FROM jobs")).rowCount, 0);
  objects.set(source, { size: 42, version: "v2" });
  const complete = await Promise.all([request("POST", completeRoute, owner), request("POST", completeRoute, owner)]);
  const jobId = complete[0].data.jobId;
  for (const result of complete) {
    assert.equal(result.status, 200);
    assert.equal(result.data.jobId, jobId);
    assert.equal(result.data.status, "pending");
    assert.equal(result.data.published, false);
  }
  assert.deepEqual((await pool.query("SELECT id, source_version_id FROM jobs")).rows, [{ id: jobId, source_version_id: "v2" }]);
  queueAvailable = true;
  await Promise.all([service.retryUnpublished(), service.retryUnpublished()]);
  assert.deepEqual(messages, [{ jobId, uploadId, videoId }]);
  objects.set(source, { size: 42, version: "v3" });
  assert.equal((await request("POST", completeRoute, owner)).data.published, true);
  assert.equal(messages.length, 1);
  assert.equal((await pool.query("SELECT object_version_id FROM upload_sessions WHERE id = $1", [uploadId])).rows[0].object_version_id, "v2");

  const expired = await request("POST", "/uploads", owner, { fileName: "old.mp4", sizeBytes: 1 });
  await pool.query("UPDATE upload_sessions SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1", [expired.data.uploadId]);
  assert.equal((await request("POST", "/uploads/" + expired.data.uploadId + "/complete", owner)).status, 410);
  assert.equal((await request("GET", "/videos/" + expired.data.videoId, owner)).data.status, "expired");
});
