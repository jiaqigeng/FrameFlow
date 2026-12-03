const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const test = require("node:test");
const { CognitoAuthGuard, createCognitoVerifier } = require("../dist/auth.js");

const pool = "us-east-2_TestPool";
const issuer = "https://cognito-idp.us-east-2.amazonaws.com/" + pool;
const client = "frameflow-test-client";
const subject = "88d2c6cf-4050-42b9-80e1-6f96cb33154c";
const keyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const verifier = createCognitoVerifier(pool, client);
verifier.cacheJwks({
  keys: [{ ...keyPair.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" }],
});
const guard = new CognitoAuthGuard(verifier);

function token(overrides = {}, signingKey = keyPair.privateKey) {
  const claims = {
    iss: issuer,
    client_id: client,
    sub: subject,
    token_use: "access",
    exp: Math.floor(Date.now() / 1000) + 60,
    ...overrides,
  };
  const parts = [{ alg: "RS256", kid: "fixture" }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
  return parts + "." + sign("RSA-SHA256", Buffer.from(parts), signingKey).toString("base64url");
}

function requestWith(authorization) {
  const request = { headers: { authorization } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) };
  return { request, context };
}

test("authenticates a signed access token and uses the verified issuer/subject as identity", async () => {
  const { request, context } = requestWith("Bearer " + token({ email: "mutable@example.test" }));
  assert.equal(await guard.canActivate(context), true);
  assert.deepEqual(request.identity, { issuer, subject });
});

test("requires the designated user pool, app client, token use, expiry and subject", async () => {
  for (const claims of [
    { iss: issuer + "Other" },
    { client_id: "different-client" },
    { token_use: "id", aud: client },
    { exp: 1 },
    { exp: undefined },
    { sub: undefined },
    { sub: " " },
  ]) {
    const { request, context } = requestWith("Bearer " + token(claims));
    await assert.rejects(guard.canActivate(context), (error) => error.getStatus() === 401);
    assert.equal(request.identity, undefined);
  }
});

test("rejects missing credentials, malformed authorization and an invalid signature", async () => {
  const differentKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  for (const header of [undefined, "Basic fixture", "Bearer bad.token", "Bearer " + token({}, differentKey)]) {
    const { context } = requestWith(header);
    await assert.rejects(guard.canActivate(context), (error) => error.getStatus() === 401);
  }
});

test("fails closed while Cognito is unconfigured", async () => {
  const { request, context } = requestWith("Bearer example");
  await assert.rejects(new CognitoAuthGuard(null).canActivate(context), (error) => error.getStatus() === 503);
  assert.equal(request.identity, undefined);
});
