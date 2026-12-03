import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import * as oidc from 'openid-client';
import { cookieName, cookieOptions, encodeFlow, exchangeCode, newFlow, readFlow, signInUrl, webOrigin } from '../app/auth/session.ts';

const issuer = 'https://identity.example.test/pool';
const clientId = 'test-client';
const origin = 'http://localhost:3000';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

function mockProvider(flow, nonce = flow.nonce) {
  const config = new oidc.Configuration({
    issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/keys',
  }, clientId, { token_endpoint_auth_method: 'none', id_token_signed_response_alg: 'RS256' }, oidc.None());
  oidc.enableNonRepudiationChecks(config);
  config[oidc.customFetch] = async (url, init) => {
    if (url === issuer + '/keys') {
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }] });
    }
    assert.equal(url, issuer + '/token');
    const form = new URLSearchParams(init.body);
    assert.equal(form.get('code_verifier'), flow.verifier);
    assert.equal(form.get('redirect_uri'), origin + '/auth/callback');
    assert.equal(form.get('client_id'), clientId);
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', kid: 'test' };
    const claims = { iss: issuer, sub: 'tester', aud: clientId, iat: now, exp: now + 900, nonce };
    const message = [header, claims].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
    const idToken = message + '.' + sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64url');
    return Response.json({
      token_type: 'Bearer', access_token: 'verified-access', refresh_token: 'private-refresh',
      expires_in: 900, id_token: idToken,
    });
  };
  return config;
}

test('login URL and code exchange use the original PKCE challenge, state and nonce', async () => {
  const flow = newFlow();
  const config = mockProvider(flow);
  const auth = await signInUrl(config, origin, flow);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('code_challenge'), createHash('sha256').update(flow.verifier).digest('base64url'));
  assert.equal(auth.searchParams.get('state'), flow.state);
  assert.equal(auth.searchParams.get('nonce'), flow.nonce);
  assert.deepEqual(readFlow(encodeFlow(flow)), flow);
  assert.equal(readFlow('not-a-flow'), null);
  const callback = new URL('/auth/callback?code=test-code&state=' + flow.state, origin);
  assert.deepEqual(await exchangeCode(config, callback, flow), { access: 'verified-access', expiresIn: 900 });
});

test('invalid state and a mismatched ID-token nonce both reject the callback', async () => {
  const flow = newFlow();
  const callback = new URL('/auth/callback?code=test-code&state=wrong', origin);
  await assert.rejects(exchangeCode(mockProvider(flow), callback, flow));
  callback.searchParams.set('state', flow.state);
  await assert.rejects(exchangeCode(mockProvider(flow, 'wrong-nonce'), callback, flow));
});

test('web origins and host-only cookies', t => {
  const original = process.env.WEB_ORIGIN;
  t.after(() => { if (original === undefined) delete process.env.WEB_ORIGIN; else process.env.WEB_ORIGIN = original; });
  delete process.env.WEB_ORIGIN;
  assert.equal(webOrigin(new Headers({ host: 'localhost:3000', 'x-forwarded-host': 'untrusted.test' })), origin);
  assert.throws(() => webOrigin(new Headers({ host: 'untrusted.test' })));
  process.env.WEB_ORIGIN = 'https://app.example.test';
  assert.equal(webOrigin(new Headers({ host: 'app.example.test' })), process.env.WEB_ORIGIN);
  assert.throws(() => webOrigin(new Headers({ host: 'localhost:3000' })));
  assert.equal(cookieName(process.env.WEB_ORIGIN, 'access'), '__Host-frameflow-access');
  assert.deepEqual(cookieOptions(process.env.WEB_ORIGIN, 900), {
    secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 900,
  });
});
