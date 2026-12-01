// Refresh authorization and the signed URL for every print/download action.
export async function fetchGalleryImage(fileId, signal) {
  const response = await fetch(`/api/business/gallery?fileId=${encodeURIComponent(fileId)}`, { signal });
  const payload = await response.json();
  if (!response.ok || !payload.preview?.url) throw new Error('Image unavailable');
  const image = await fetch(payload.preview.url, { signal, credentials: 'omit' });
  if (!image.ok) throw new Error('Image unavailable');
  const blob = await image.blob();
  if (!blob.type.startsWith('image/')) throw new Error('Invalid image');
  return blob;
}

export function downloadGalleryImage(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function printGalleryImage(popup, blob, name, { keepOpen = false, signal } = {}) {
  if (popup.closed) throw new Error('Print window closed');
  const url = URL.createObjectURL(blob);
  const cleanup = () => URL.revokeObjectURL(url);
  try {
    const doc = popup.document;
    doc.title = name;
    const style = doc.createElement('style');
    style.textContent = '@page{margin:10mm}html,body{margin:0;background:white}body{display:flex;justify-content:center}img{display:block;max-width:100%;max-height:95vh;object-fit:contain}';
    doc.head.replaceChildren(style);
    doc.title = name;
    const image = doc.createElement('img');
    image.alt = name;
    image.src = url;
    doc.body.replaceChildren(image);
    await image.decode();
    if (popup.closed) throw new Error('Print window closed');
    if (signal?.aborted) throw new Error('Printing stopped');
    if (keepOpen) {
      await new Promise((resolve, reject) => {
        const finish = error => {
          popup.clearTimeout(timer);
          popup.removeEventListener('afterprint', done);
          popup.removeEventListener('pagehide', stopped);
          signal?.removeEventListener('abort', stopped);
          cleanup();
          if (error) reject(error); else resolve();
        };
        const done = () => finish();
        const stopped = () => finish(new Error('Printing stopped'));
        const timer = popup.setTimeout(() => finish(new Error('Print dialog did not finish')), 10 * 60 * 1000);
        popup.addEventListener('afterprint', done, { once: true });
        popup.addEventListener('pagehide', stopped, { once: true });
        signal?.addEventListener('abort', stopped, { once: true });
        try { popup.focus(); popup.print(); } catch (error) { finish(error); }
      });
      return;
    }
    popup.addEventListener('afterprint', () => { cleanup(); popup.close(); }, { once: true });
    popup.addEventListener('pagehide', cleanup, { once: true });
    popup.setTimeout(cleanup, 10 * 60 * 1000);
    popup.focus();
    popup.print();
  } catch (error) { cleanup(); throw error; }
}
