'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { beginUpload, completeUpload, videoStatus } from './upload-actions';
import { uploadStatus, type SavedUpload } from './upload-status';
import type { Video } from './video-api';

const progressText = {
  'Verify upload': 'Verifying upload…',
  'Retry queueing': 'Queueing job…',
  'Check status': 'Checking status…',
};

export default function UploadPanel({ ownerId }: { ownerId: string }) {
  const storageKey = 'frameflow:last-upload:' + ownerId;
  const [file, setFile] = useState<File | null>(null);
  const [last, setLast] = useState<SavedUpload | null>(null);
  const [video, setVideo] = useState<Video | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [expired, setExpired] = useState(false);
  const trackedVideo = useRef<string | null>(null);
  const status = last && uploadStatus(video, last);
  const action = status?.action;

  useEffect(() => {
    let active = true;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedUpload;
      if (![saved.videoId, saved.uploadId, saved.fileName].every(value => typeof value === 'string')) return;
      setLast(saved);
      trackedVideo.current = saved.videoId;
      videoStatus(saved.videoId).then(result => {
        if (!active || trackedVideo.current !== saved.videoId) return;
        if (result.ok) setVideo(current => current ?? result.value);
        else { setMessage(result.message); setExpired(result.status === 401); }
      }).catch(() => { if (active && trackedVideo.current === saved.videoId) setMessage('Could not refresh the video status.'); });
    } catch { /* Session storage is optional. */ }
    return () => { active = false; };
  }, [storageKey]);

  function remember(saved: SavedUpload) {
    trackedVideo.current = saved.videoId;
    setLast(saved);
    try { sessionStorage.setItem(storageKey, JSON.stringify(saved)); } catch { /* Optional on reload. */ }
  }

  async function check(saved: SavedUpload, action: keyof typeof progressText) {
    trackedVideo.current = null; // Ignore an older status read started on page load.
    setBusy(progressText[action]);
    setMessage('');
    try {
      const result = action === 'Check status' ? await videoStatus(saved.videoId) : await completeUpload(saved.uploadId);
      if (result.ok) setVideo(result.value);
      else {
        setMessage(result.message);
        setExpired(result.status === 401);
        if (result.status === 410) {
          setVideo({ videoId: saved.videoId, fileName: saved.fileName, status: 'expired', published: false, jobId: null });
        }
      }
    } catch {
      setMessage(`The request was interrupted. Choose ${action} to try again.`);
    } finally { setBusy(''); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy('Starting upload…');
    setMessage('');
    try {
      const result = await beginUpload(file.name, file.size);
      if (!result.ok) { setMessage(result.message); setExpired(result.status === 401); return; }
      const upload = result.value;
      const saved = { videoId: upload.videoId, uploadId: upload.uploadId, fileName: file.name };
      remember(saved);
      setVideo(null);
      setBusy('Uploading video…');
      try {
        const response = await fetch(upload.uploadUrl, {
          method: 'PUT', headers: upload.uploadHeaders, body: file,
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        });
        remember({ ...saved, storageStatus: response.status });
        if (!response.ok && response.status !== 412) return;
      } catch {
        // A lost browser response can follow a successful transfer. Verify the existing session.
      }
      await check(saved, 'Verify upload');
    } catch {
      setMessage('Could not start the upload. Choose Upload video to try again.');
    } finally { setBusy(''); }
  }

  return (
    <section aria-labelledby="upload-title">
      <h2 id="upload-title">Upload a video</h2>
      <form onSubmit={submit} className="upload-form">
        <label htmlFor="video-file">Video file</label>
        <input id="video-file" type="file" accept="video/*" required disabled={Boolean(busy)}
          onChange={event => setFile(event.target.files?.[0] ?? null)} />
        <button disabled={!file || Boolean(busy) || expired}>Upload video</button>
      </form>
      {last && status && (
        <div className="last-upload">
          <h3>{last.fileName}</h3>
          {!busy && !message && <p role="status">{status.text}</p>}
          <div className="actions">
            {action && <button className="secondary" disabled={Boolean(busy) || expired}
              onClick={() => check(last, action)}>{action}</button>}
          </div>
        </div>
      )}
      <div aria-live="polite">{(busy || message) && <p>{busy || message}</p>}</div>
      {expired && <a href="/auth/login">Sign in again</a>}
    </section>
  );
}
