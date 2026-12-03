import { basename } from 'node:path';
import { chromium } from 'playwright-core';

// Run with an invited tester through the public UI. The caller owns the test
// identity and fixture, and verifies the returned IDs against S3 and PostgreSQL.
export async function runUploadSmoke({ webOrigin, loginOrigin, email, password, fixturePath, executablePath }) {
  const app = new URL(webOrigin).origin;
  const login = new URL(loginOrigin);
  if (login.protocol !== 'https:' || !login.hostname.endsWith('.amazoncognito.com')) {
    throw new Error('An HTTPS Cognito managed-login origin is required.');
  }
  if (!email || !password || !fixturePath) throw new Error('Missing tester credentials or fixture.');
  const fileName = basename(fixturePath);
  let browser;
  let stage = 'starting the browser';
  try {
    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    function checkLoginOrigin() {
      if (new URL(page.url()).origin !== login.origin) throw new Error('Unexpected sign-in origin.');
    }

    stage = 'opening the Cognito sign-in page';
    await page.goto(app);
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(url => url.origin === login.origin);

    stage = 'entering the tester identity at Cognito';
    const username = page.locator('input[name="username"]:visible, input[autocomplete="username"]:visible, input[type="email"]:visible').first();
    const secret = page.locator('input[type="password"]:visible').first();
    await username.waitFor();
    checkLoginOrigin();
    await username.fill(email);
    if (!(await secret.isVisible())) {
      checkLoginOrigin();
      await username.press('Enter');
    }
    await secret.waitFor();
    checkLoginOrigin();
    await secret.fill(password);
    checkLoginOrigin();
    await secret.press('Enter');

    stage = 'returning to FrameFlow and loading the authenticated upload form';
    await page.waitForURL(url => url.origin === app && url.pathname === '/', { timeout: 45000 });
    await page.getByLabel('Video file').setInputFiles(fixturePath);

    stage = 'uploading the fixture to S3';
    const [put] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT'
        && new URL(response.url()).hostname.endsWith('.amazonaws.com'), { timeout: 60000 }),
      page.getByRole('button', { name: 'Upload video', exact: true }).click(),
    ]);
    if (!put.ok()) {
      stage = 'uploading the fixture to S3 (HTTP ' + put.status() + ')';
      throw new Error('PUT failed.');
    }
    const objectVersionId = await put.headerValue('x-amz-version-id');
    if (!objectVersionId || objectVersionId === 'null') throw new Error('No S3 object version.');

    stage = 'verifying that FrameFlow published the indexing job';
    await page.getByText('Video received. Indexing job queued.', { exact: true }).waitFor({ timeout: 45000 });
    await page.getByRole('button', { name: 'Check status' }).click();
    await page.getByRole('button', { name: 'Check status' }).waitFor();
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Check status')?.disabled);
    await page.getByText('Video received. Indexing job queued.', { exact: true }).waitFor();
    const ids = await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(name => name.startsWith('frameflow:last-upload:'));
      return key ? JSON.parse(sessionStorage.getItem(key)) : null;
    });
    if (!ids?.videoId || !ids?.uploadId || ids.fileName !== fileName) throw new Error('Upload identifiers unavailable.');

    stage = 'signing out of the app and Cognito';
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor();
    if (new URL(page.url()).origin !== app) throw new Error('Unexpected logout destination.');
    if ((await context.cookies(app)).some(cookie => cookie.name.endsWith('frameflow-access'))) {
      throw new Error('Session cookie persisted after logout.');
    }
    return { videoId: ids.videoId, uploadId: ids.uploadId, objectVersionId, fileName };
  } catch {
    // Playwright diagnostics can include a filled password or a presigned URL.
    throw new Error('Browser upload smoke failed while ' + stage + '.');
  } finally {
    await browser?.close();
  }
}

if (import.meta.main) {
  const result = await runUploadSmoke({
    webOrigin: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3000',
    loginOrigin: process.env.COGNITO_LOGIN_ORIGIN,
    email: process.env.FRAMEFLOW_TEST_EMAIL,
    password: process.env.FRAMEFLOW_TEST_PASSWORD,
    fixturePath: process.env.FRAMEFLOW_FIXTURE ?? 'artifacts/week1/fixture.mp4',
    executablePath: process.env.FRAMEFLOW_BROWSER,
  });
  console.log(JSON.stringify(result));
}
