import * as oidc from 'openid-client';

export function signInSettings() {
  const issuer = process.env.COGNITO_ISSUER;
  const clientId = process.env.COGNITO_CLIENT_ID;
  const loginOrigin = process.env.COGNITO_LOGIN_ORIGIN;
  if (!issuer || !clientId || !loginOrigin) return null;
  return { issuer, clientId, loginOrigin };
}

// In Docker the internal request URL can use the container hostname. Only
// accept loopback Host headers locally or the explicitly configured public host.
export function webOrigin(headers: Pick<Headers, 'get'>) {
  const host = headers.get('host') ?? '';
  const configured = process.env.WEB_ORIGIN;
  if (configured) {
    const url = new URL(configured);
    if (host === url.host && url.protocol === 'https:') return url.origin;
  }
  if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) {
    const origin = new URL('http://' + host).origin;
    if (!configured || new URL(configured).origin === origin) return origin;
  }
  throw new Error('Unrecognized web origin');
}

export function cookieName(origin: string, type: 'flow' | 'access') {
  return (origin.startsWith('https://') ? '__Host-' : '') + 'frameflow-' + type;
}

export function cookieOptions(origin: string, maxAge: number) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https://'), path: '/', maxAge };
}

export function newFlow() {
  return { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
}

export function encodeFlow(flow: ReturnType<typeof newFlow>) {
  return Buffer.from(JSON.stringify(flow)).toString('base64url');
}

export function readFlow(value?: string): ReturnType<typeof newFlow> | null {
  if (!value || value.length > 1024) return null;
  try {
    const flow = JSON.parse(Buffer.from(value, 'base64url').toString());
    return [flow.state, flow.nonce, flow.verifier].every(field =>
      typeof field === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(field)
    ) ? flow : null;
  } catch {
    return null;
  }
}

export async function signInUrl(config: oidc.Configuration, origin: string, flow: ReturnType<typeof newFlow>) {
  return oidc.buildAuthorizationUrl(config, {
    redirect_uri: origin + '/auth/callback', scope: 'openid email', response_type: 'code',
    code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
    state: flow.state, nonce: flow.nonce,
  });
}

export async function exchangeCode(config: oidc.Configuration, callback: URL, flow: ReturnType<typeof newFlow>) {
  const tokens = await oidc.authorizationCodeGrant(config, callback, {
    pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true,
  });
  if (tokens.token_type.toLowerCase() !== 'bearer' || !tokens.expires_in || tokens.expires_in <= 0) {
    throw new Error('Invalid token response');
  }
  return { access: tokens.access_token, expiresIn: tokens.expires_in };
}

let discovery: Promise<oidc.Configuration> | undefined;
export function cognito() {
  const settings = signInSettings();
  if (!settings) throw new Error('Sign-in is unavailable');
  discovery ??= oidc.discovery(new URL(settings.issuer), settings.clientId, {
    token_endpoint_auth_method: 'none',
    id_token_signed_response_alg: 'RS256',
  }, oidc.None(), { execute: [oidc.enableNonRepudiationChecks], timeout: 10 })
    .catch(error => { discovery = undefined; throw error; });
  return discovery;
}
