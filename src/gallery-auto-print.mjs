import { fetchGalleryImage, printGalleryImage } from './gallery-image-actions.mjs';

const pause = (milliseconds, signal) => new Promise(resolve => {
  const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, milliseconds);
  signal.addEventListener('abort', done, { once: true });
  if (signal.aborted) done();
});

// A fresh server cursor skips existing layouts. The cursor and seen IDs are
// private to this armed session; ambiguous/failed print requests are not retried.
export async function runGalleryAutoPrint({ deviceId, popup, signal, onStatus, onArrivals,
  pollMs = 10000, fetchImage = fetchGalleryImage, printImage = printGalleryImage, request = fetch }) {
  let cursor;
  const seen = new Set();
  let requests = 0;
  while (!signal.aborted) {
    if (popup.closed) throw new Error('Print window closed. Turn Auto print on again to resume.');
    const params = new URLSearchParams({ watch: '1', deviceId, ...(cursor || {}) });
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 30000);
    let payload;
    try {
      const response = await request(`/api/business/gallery?${params}`, { signal: timeout.signal });
      payload = await response.json();
      if (!response.ok || !payload.ok || !payload.cursor) throw new Error('Auto print could not check for new layouts. Check the gallery setup and connection, then enable it again.');
    } finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
    if (signal.aborted) return;
    const initializing = !cursor;
    cursor = payload.cursor;
    const incoming = [];
    if (!initializing) for (const file of payload.files || []) {
      if (!seen.has(file.id)) { seen.add(file.id); incoming.push(file); }
    }
    if (incoming.length) onArrivals(incoming.length);
    for (const file of incoming) {
      if (signal.aborted) return;
      onStatus(`Preparing ${file.name} for printing…`);
      const job = new AbortController();
      const stopJob = () => job.abort();
      signal.addEventListener('abort', stopJob, { once: true });
      const jobTimer = setTimeout(stopJob, 30000);
      let blob;
      try { blob = await fetchImage(file.id, job.signal); }
      finally { clearTimeout(jobTimer); signal.removeEventListener('abort', stopJob); }
      if (signal.aborted) return;
      onStatus(`Print dialog: ${file.name}. Complete or cancel it to continue.`);
      await printImage(popup, blob, file.name, { keepOpen: true, signal });
      requests += 1;
    }
    onStatus(`Watching for new layouts. ${requests} print ${requests === 1 ? 'request' : 'requests'} handled this session.`);
    // Drain a full page before waiting, so a burst does not skip layouts.
    if (!incoming.length || (payload.files || []).length < 24) await pause(pollMs, signal);
  }
}
