'use server';

import { apiRequest, type ApiResult, type Upload, type Video } from './video-api';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export async function beginUpload(fileName: string, sizeBytes: number): Promise<ApiResult<Upload>> {
  if (typeof fileName !== 'string' || !fileName.trim() || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, status: 400, message: 'Choose a nonempty video file.' };
  }
  return apiRequest('/uploads', 'POST', { fileName, sizeBytes });
}

export async function completeUpload(id: string): Promise<ApiResult<Video>> {
  if (typeof id !== 'string' || !uuid.test(id)) return { ok: false, status: 400, message: 'Invalid upload identifier.' };
  return apiRequest('/uploads/' + id + '/complete', 'POST');
}

export async function videoStatus(id: string): Promise<ApiResult<Video>> {
  if (typeof id !== 'string' || !uuid.test(id)) return { ok: false, status: 400, message: 'Invalid video identifier.' };
  return apiRequest('/videos/' + id);
}
