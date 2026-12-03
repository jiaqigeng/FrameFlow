import { cookies, headers } from 'next/headers';
import { cookieName, webOrigin } from './auth/session';

export type Video = {
  videoId: string;
  fileName: string;
  status: 'awaiting_upload' | 'expired' | 'pending' | 'running' | 'succeeded' | 'failed';
  jobId: string | null;
  published: boolean;
};

export type Upload = {
  uploadId: string;
  videoId: string;
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
  expiresAt: string;
};

export type ApiResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export async function apiRequest<T>(path: string, method = 'GET', body?: object): Promise<ApiResult<T>> {
  let token: string | undefined;
  let origin: string;
  try {
    origin = webOrigin(await headers());
    token = (await cookies()).get(cookieName(origin, 'access'))?.value;
  } catch {
    return { ok: false, status: 400, message: 'Open FrameFlow at its configured web address.' };
  }
  if (!token) return { ok: false, status: 401, message: 'Sign in to continue.' };

  try {
    const response = await fetch(new URL(path, process.env.API_BASE_URL ?? 'http://127.0.0.1:3001'), {
      method, headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return { ok: true, value: await response.json() as T };
    if (response.status === 503 && (await response.json().catch(() => null))?.code === 'UPLOAD_STORAGE_CREDENTIALS_UNAVAILABLE') {
      const loopback = ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
      const message = loopback
        ? 'Video storage needs a fresh AWS session. Try again in a moment. If this persists, renew the frameflow AWS CLI session on the computer running the API.'
        : 'Video storage is temporarily unavailable. Try uploading again in a moment.';
      return { ok: false, status: 503, message };
    }
    const messages: Record<number, string> = {
      400: 'Check the file name and size, then try again.',
      401: 'Your session has expired. Sign in again to continue.',
      403: 'This action is unavailable for your account.',
      404: 'The upload or video could not be found.',
      409: 'FrameFlow could not verify the file in storage. Select the file and choose Upload video to try again.',
      410: 'This upload session has expired. Start a new upload.',
      413: 'This video exceeds the upload limit.',
      422: 'The uploaded file could not be verified. Start a new upload.',
    };
    return { ok: false, status: response.status, message: messages[response.status] ?? 'The API could not finish this request. Try again.' };
  } catch {
    return { ok: false, status: 503, message: 'The API is unavailable. Please try again.' };
  }
}
