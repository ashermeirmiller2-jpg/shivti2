import { apiUrl } from './api';

// Let Content-Disposition supply the filename and format. A blob would
// buffer an entire shiur on phones before the browser could start saving.
export function triggerDownload(recordingId: string) {
  if (typeof document === 'undefined') return;
  const id = recordingId.replace(/^\/api\/recordings\//, '');
  const anchor = document.createElement('a');
  anchor.href = apiUrl('/api/recordings/' + encodeURIComponent(id) + '/download');
  anchor.download = '';
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }
}
