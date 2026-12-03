import type { Video } from './video-api';

export type SavedUpload = {
  videoId: string;
  uploadId: string;
  fileName: string;
  storageStatus?: number;
};

export function uploadStatus(video: Video | null, saved: SavedUpload) {
  switch (video?.status) {
    case undefined:
    case 'awaiting_upload': {
      const status = saved.storageStatus;
      let text = 'Choose Verify upload to check whether the video reached storage.';
      if (status !== undefined) {
        if ((status >= 200 && status < 300) || status === 412) {
          text = 'The video reached storage. Choose Verify upload to finish.';
        } else {
          text = `Storage returned HTTP ${status} during upload. Choose Verify upload to check for the file before uploading again.`;
        }
      }
      return { text, action: 'Verify upload' } as const;
    }
    case 'expired':
      return { text: 'Upload session expired. Choose a file to start again.', action: null } as const;
    case 'pending':
      return video.published
        ? { text: 'Video received. Indexing job queued.', action: 'Check status' } as const
        : { text: 'Video received. Waiting to queue the indexing job.', action: 'Retry queueing' } as const;
    case 'running':
      return { text: 'Indexing in progress.', action: 'Check status' } as const;
    case 'succeeded':
      return { text: 'Indexing complete.', action: 'Check status' } as const;
    case 'failed':
      return { text: 'Indexing failed.', action: 'Check status' } as const;
  }
}
