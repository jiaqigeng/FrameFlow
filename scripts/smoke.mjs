import assert from 'node:assert/strict';

// Compose supplies the API service address. Hosts can override either port.
const api = process.env.API_BASE_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;
const web = `http://127.0.0.1:${process.env.WEB_PORT ?? 3000}`;

async function get(base, path) {
  const url = new URL(path, base);
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200, `GET ${url} returned ${response.status}`);
  return response;
}

const health = await get(api, '/health');
assert.equal((await health.json()).status, 'ok', 'Expected a healthy product API');
const page = await get(web, '/');
assert.match(await page.text(), /API connected/, 'Web app could not reach the product API');
console.log('OK: API health and web-to-API connection');
