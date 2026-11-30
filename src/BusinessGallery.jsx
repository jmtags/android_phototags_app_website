import React, { useEffect, useState } from 'react';
import { Folder, Image, RefreshCw, ChevronRight } from 'lucide-react';
import './business-gallery.css';

const timestamp = value => new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'medium'
}).format(new Date(value));
const dayLabel = value => new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', dateStyle: 'medium'
}).format(new Date(`${value}T00:00:00+08:00`));

export default function BusinessGallery() {
  const [device, setDevice] = useState('');
  const [day, setDay] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewRevision, setPreviewRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true); setError(''); setSelected(null); setPreview(null);
    const timer = window.setTimeout(() => controller.abort(), 20000);
    const params = new URLSearchParams({ deviceId: device, day, sort, page: String(page) });
    (async () => {
      try {
        const response = await fetch(`/api/business/gallery?${params}`, { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw new Error();
        if (!active) return;
        setData(payload);
        if (device && !payload.devices.includes(device)) { setDevice(''); setDay(''); setPage(1); }
        else if (!device && payload.devices.length) setDevice(payload.devices[0]);
      } catch {
        if (active) setError('The gallery is unavailable. Try refreshing, or contact support if this continues.');
      } finally {
        window.clearTimeout(timer);
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [device, day, sort, page, revision]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setPreview(null); setPreviewError('');
    if (!selected) return () => controller.abort();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    (async () => {
      try {
        const response = await fetch(`/api/business/gallery?fileId=${encodeURIComponent(selected.id)}`, { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok || !payload.preview) throw new Error();
        if (active) setPreview(payload.preview);
      } catch { if (active) setPreviewError('This preview is unavailable or has expired.'); }
      finally { window.clearTimeout(timer); }
    })();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [selected, previewRevision]);

  const chooseDevice = value => { setDevice(value); setDay(''); setPage(1); setData(null); };
  return <section className="business-card business-gallery" aria-label="Photo gallery">
    <div className="gallery-heading">
      <div><h2>Photo gallery</h2><p>Finished layouts from your paired devices. Stored for 7 days from upload. All times are Philippine time.</p></div>
      <button className="outline-button" type="button" disabled={loading} onClick={() => setRevision(n => n + 1)}><RefreshCw size={16} /> Refresh</button>
    </div>
    <p className="gallery-note">New uploads require the gallery-enabled Android update and secure device pairing. Older QR uploads cannot be linked to a business account.</p>
    <div className="gallery-devices" aria-label="Devices">
      {(data?.devices || (device ? [device] : [])).map(id => <button type="button" key={id} aria-pressed={device === id} onClick={() => chooseDevice(id)}>{id}</button>)}
    </div>
    {error ? <p role="alert">{error}</p> : null}
    {loading ? <p role="status">Loading gallery…</p> : null}
    {!loading && !error && data ? <>
      {!data.devices.length ? <p>No devices or finished layouts yet. Pair a device to get started.</p> : <>
        <div className="gallery-breadcrumb">
          <button type="button" onClick={() => { setDay(''); setPage(1); }} disabled={!day}>Date folders</button>
          {day ? <><ChevronRight size={16} /><span>{dayLabel(day)}</span></> : null}
        </div>
        {!day ? <div className="gallery-folders">
          {data.days.length ? data.days.map(folder => <button type="button" key={folder.date} onClick={() => { setDay(folder.date); setPage(1); }}>
            <Folder size={30} /><strong>{dayLabel(folder.date)}</strong><span>{folder.count} {folder.count === 1 ? 'layout' : 'layouts'}</span>
          </button>) : <p>No completed uploads from this device in the last 7 days.</p>}
        </div> : <>
          <div className="gallery-controls"><span>{data.total} {data.total === 1 ? 'layout' : 'layouts'}</span>
            <label>Sort by time <select value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
          </div>
          <div className="gallery-explorer">
            <div>
              <div className="gallery-files" aria-label="Finished layouts">
                {data.files.length ? data.files.map(file => <button type="button" key={file.id} aria-pressed={selected?.id === file.id} onClick={() => setSelected(file)}>
                  <Image size={22} /><span><strong>{file.name}</strong><small>{timestamp(file.createdAt)}</small></span>
                </button>) : <p>No layouts remain in this folder.</p>}
              </div>
              {data.total > 24 ? <div className="gallery-pagination"><button type="button" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page} of {Math.ceil(data.total / 24)}</span><button type="button" disabled={page * 24 >= data.total} onClick={() => setPage(n => n + 1)}>Next</button></div> : null}
            </div>
            <aside className="gallery-preview" aria-label="File preview" aria-live="polite">
              {!selected ? <p>Select a layout to preview it here.</p> : <>
                <strong>{selected.name}</strong>
                {previewError ? <><p>{previewError}</p><button type="button" onClick={() => setPreviewRevision(n => n + 1)}>Reload preview</button></> : preview ? <>
                  <img src={preview.url} alt={`Finished layout ${selected.name}`} onError={() => setPreviewError('The preview link has expired. Reload to view it again.')} />
                  <a href={preview.url} target="_blank" rel="noreferrer">Open full image</a>
                </> : <p>Loading preview…</p>}
                <small>Uploaded {timestamp(selected.createdAt)}</small><small>Available until {timestamp(selected.expiresAt)}</small>
              </>}
            </aside>
          </div>
        </>}
      </>}
    </> : null}
  </section>;
}
