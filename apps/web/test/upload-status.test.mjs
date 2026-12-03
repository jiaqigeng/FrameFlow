import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadStatus } from '../app/upload-status.ts';

const saved = { videoId: 'video-1', uploadId: 'upload-1', fileName: 'clip.mp4' };
const waiting = { videoId: saved.videoId, fileName: saved.fileName, status: 'awaiting_upload', jobId: null, published: false };

test('restoring an incomplete session offers verification, including sessions saved before the transfer result was recorded', () => {
  for (const video of [null, waiting]) {
    assert.equal(uploadStatus(video, saved).action, 'Verify upload');
    assert.match(uploadStatus(video, { ...saved, storageStatus: 403 }).text, /HTTP 403/);
    for (const storageStatus of [200, 204, 412]) {
      assert.match(uploadStatus(video, { ...saved, storageStatus }).text, /reached storage/);
    }
  }
});

test('server-confirmed queue and expiry states supersede the saved transfer result', () => {
  const rejected = { ...saved, storageStatus: 403 };
  const pending = { ...waiting, status: 'pending', jobId: 'job-1' };
  assert.equal(uploadStatus(pending, rejected).action, 'Retry queueing');
  assert.deepEqual(uploadStatus({ ...pending, published: true }, rejected), {
    text: 'Video received. Indexing job queued.', action: 'Check status',
  });
  assert.equal(uploadStatus({ ...waiting, status: 'expired' }, rejected).action, null);
});
