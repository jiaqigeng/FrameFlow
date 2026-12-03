import { connection } from 'next/server';
import { signInSettings } from './auth/session';
import { apiRequest } from './video-api';
import UploadPanel from './upload-panel';

async function apiIsConnected(): Promise<boolean> {
  try {
    const url = new URL('/health', process.env.API_BASE_URL ?? 'http://127.0.0.1:3001');
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    return response.ok && (await response.json())?.status === 'ok';
  } catch {
    return false;
  }
}

export default async function Home({ searchParams }: { searchParams: Promise<{ authError?: string }> }) {
  await connection();
  const authEnabled = Boolean(signInSettings());
  const [connected, user, params] = await Promise.all([
    apiIsConnected(), authEnabled ? apiRequest<{ id: string }>('/me') : null, searchParams,
  ]);
  const authErrors: Record<string, string> = {
    unavailable: 'Cognito sign-in is temporarily unavailable.',
    session: 'Your sign-in request expired. Please start again.',
    callback: 'Sign-in could not be completed. Please try again.',
  };
  const error = typeof params.authError === 'string' && Object.hasOwn(authErrors, params.authError)
    ? authErrors[params.authError] : null;

  return (
    <main>
      <header>
        <h1>FrameFlow</h1>
        {authEnabled && user && (user.ok || user.status !== 401) && (
          <form action="/auth/logout" method="post"><button className="secondary">Sign out</button></form>
        )}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {user?.ok ? <UploadPanel key={user.value.id} ownerId={user.value.id} /> : (
        <section aria-labelledby="upload-heading">
          <h2 id="upload-heading">Upload a video</h2>
          {authEnabled ? <>
            <p>{user && user.status !== 401 ? user.message : 'Sign in to upload a video and track its indexing status.'}</p>
            <a className="primary" href="/auth/login">Sign in</a>
          </> : <p>Configure Cognito to enable sign-in and video uploads.</p>}
        </section>
      )}
      <footer>
        <p className={'connection ' + (connected ? 'connected' : 'unavailable')}>
          {connected ? 'API connected' : 'API unavailable'}
        </p>
      </footer>
    </main>
  );
}
