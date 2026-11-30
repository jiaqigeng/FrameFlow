import { connection } from 'next/server';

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

export default async function Home() {
  await connection();
  const connected = await apiIsConnected();

  return (
    <main>
      <h1>FrameFlow</h1>
      <section aria-labelledby="status-heading">
        <h2 id="status-heading">Development status</h2>
        <p className={connected ? 'connected' : 'unavailable'}>
          {connected ? 'API connected' : 'API unavailable'}
        </p>
      </section>
    </main>
  );
}
