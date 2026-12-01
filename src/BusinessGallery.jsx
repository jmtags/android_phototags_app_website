import React, { useEffect, useRef, useState } from 'react';
import { Folder, Image, RefreshCw, ChevronRight, Printer, Download } from 'lucide-react';
import { fetchGalleryImage, downloadGalleryImage, printGalleryImage } from './gallery-image-actions.mjs';
import './business-gallery.css';
import GalleryAutoPrint from './GalleryAutoPrint';

const timestamp = value => new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'medium'
}).format(new Date(value));
const dayLabel = value => new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', dateStyle: 'medium'
}).format(new Date(`${value}T00:00:00+08:00`));

export default function BusinessGallery({ businessId }) {
  const [device, setDevice] = useState('');
  const [day, setDay] = useState('');
  const [live, setLive] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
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
  const [action, setAction] = useState('');
  const [actionError, setActionError] = useState('');
  const actionController = useRef(null);
  const [newLayouts, setNewLayouts] = useState(0);
  const [refreshError, setRefreshError] = useState('');
  const refreshDirectory = useRef(() => {});

  useEffect(() => {
    setActionError(''); setAction('');
    return () => { actionController.current?.abort(); actionController.current = null; };
  }, [selected]);

  const imageAction = async kind => {
    if (!selected || action) return;
    const popup = kind === 'print' ? window.open('', '_blank', 'popup') : null;
    if (kind === 'print' && !popup) {
      setActionError('Allow pop-ups for PhotoTags to open the print view.');
      return;
    }
    if (popup) { popup.opener = null; popup.document.title = 'Preparing image'; popup.document.body.textContent = 'Preparing image for printing…'; }
    const controller = new AbortController();
    actionController.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    setAction(kind); setActionError('');
    try {
      const blob = await fetchGalleryImage(selected.id, controller.signal);
      if (kind === 'print') await printGalleryImage(popup, blob, selected.name);
      else downloadGalleryImage(blob, selected.name);
    } catch {
      popup?.close();
      if (actionController.current === controller) {
        setActionError('Could not prepare this image. It may have expired. Please try again.');
      }
    } finally {
      window.clearTimeout(timer);
      if (actionController.current === controller) { actionController.current = null; setAction(''); }
    }
  };

  useEffect(() => {
    let active = true;
    let controller;
    let inFlight = false;
    let refreshQueued = false;
    setLoading(true); setError(''); setSelected(null); setPreview(null); setNewLayouts(0);
    setRefreshError('');
    setUpdatedAt(null);
    const params = new URLSearchParams({ deviceId: device, day, sort, page: String(page), ...(live ? { latest: '1' } : {}) });
    const load = async (initial = false) => {
      if (!active) return;
      if (inFlight) { refreshQueued = true; return; }
      inFlight = true;
      controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 20000);
      try {
        const query = new URLSearchParams(params);
        query.set('_refresh', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        const response = await fetch(`/api/business/gallery?${query}`, { signal: controller.signal, cache: 'no-store' });
        const payload = await response.json();
        if (response.status === 401 || response.status === 403) {
          if (active) { setData(null); setSelected(null); setError('Your business session has expired. Log in again to view the gallery.'); }
          return;
        }
        if (!response.ok || !payload.ok) throw new Error();
        if (!active) return;
        setError(''); setRefreshError('');
        setUpdatedAt(Date.now());
        setData(current => ({ ...payload, files: payload.files.map(file => {
          const previous = current?.files.find(item => item.id === file.id);
          // Avoid downloading every original again on each directory poll.
          return previous?.thumbnailUrl && previous.thumbnailRefreshAt > Date.now()
            ? { ...file, thumbnailUrl: previous.thumbnailUrl, thumbnailRefreshAt: previous.thumbnailRefreshAt }
            : { ...file, thumbnailRefreshAt: Math.min(Date.now() + 240000, Date.parse(file.expiresAt) - 30000) };
        }) }));
        if (device && !payload.devices.includes(device)) { setDevice(''); setDay(''); setPage(1); }
        else if (!device && payload.devices.length) setDevice(payload.devices[0]);
      } catch {
        if (active) {
          if (initial) setError('The gallery is unavailable. Try refreshing, or contact support if this continues.');
          else setRefreshError('Could not refresh the gallery. Retrying automatically…');
        }
      } finally {
        window.clearTimeout(timer);
        inFlight = false;
        if (active && initial) setLoading(false);
        if (active && refreshQueued) { refreshQueued = false; load(false); }
      }
    };
    const refresh = () => load(false);
    refreshDirectory.current = refresh;
    load(true);
    const interval = window.setInterval(refresh, 10000);
    const resume = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', refresh);
    return () => {
      active = false; controller?.abort(); window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume); window.removeEventListener('focus', refresh);
      if (refreshDirectory.current === refresh) refreshDirectory.current = () => {};
    };
  }, [device, day, sort, page, revision, live]);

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

  const chooseDevice = value => { setDevice(value); setDay(''); setLive(true); setSort('newest'); setPage(1); setData(null); };
  const viewDay = live ? data?.day : day;
  const showLatest = () => { setLive(true); setDay(''); setSort('newest'); setPage(1); setNewLayouts(0); refreshDirectory.current(); };
  return <section className="business-card business-gallery" aria-label="Photo gallery">
    <div className="gallery-heading">
      <div><h2>Photo gallery</h2><p>Finished layouts from your paired devices. Stored for 7 days from upload. Updates automatically every 10 seconds. All times are Philippine time.</p></div>
      <button className="outline-button" type="button" disabled={loading} onClick={() => setRevision(n => n + 1)}><RefreshCw size={16} /> Refresh</button>
    </div>
    <p className="gallery-note">New uploads require the gallery-enabled Android update and secure device pairing. Older QR uploads cannot be linked to a business account.</p>
    <div className="gallery-devices" aria-label="Devices">
      {(data?.devices || (device ? [device] : [])).map(id => <button type="button" key={id} aria-pressed={device === id} onClick={() => chooseDevice(id)}>{id}</button>)}
    </div>
    <GalleryAutoPrint businessId={businessId} deviceId={device} onArrivals={count => { setNewLayouts(n => n + count); refreshDirectory.current(); }} />
    {newLayouts > 0 && !live ? <button className="gallery-new-layouts" type="button" onClick={showLatest}>View latest layouts ({newLayouts} new)</button> : null}
    {updatedAt ? <p className="gallery-update-status" role="status">{live ? 'Live latest images' : 'Browsing date folders'} · Updated {new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', timeStyle: 'medium' }).format(updatedAt)}</p> : null}
    {refreshError ? <p role="status">{refreshError}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {loading ? <p role="status">Loading gallery…</p> : null}
    {!loading && !error && data ? <>
      {!data.devices.length ? <p>No devices or finished layouts yet. Pair a device to get started.</p> : <>
        <div className="gallery-breadcrumb">
          <button type="button" aria-pressed={live} onClick={showLatest}>Latest images</button>
          <button type="button" onClick={() => { setLive(false); setDay(''); setPage(1); }} disabled={!live && !day}>Date folders</button>
          {viewDay ? <><ChevronRight size={16} /><span>{dayLabel(viewDay)}</span></> : null}
        </div>
        {!viewDay ? <div className="gallery-folders">
          {data.days.length ? data.days.map(folder => <button type="button" key={folder.date} onClick={() => { setLive(false); setDay(folder.date); setPage(1); }}>
            <Folder size={30} /><strong>{dayLabel(folder.date)}</strong><span>{folder.count} {folder.count === 1 ? 'layout' : 'layouts'}</span>
          </button>) : <p>No completed uploads from this device in the last 7 days.</p>}
        </div> : <>
          <div className="gallery-controls"><span>{data.total} {data.total === 1 ? 'layout' : 'layouts'}</span>
            <label>Sort by time <select value={sort} onChange={event => { setLive(false); setDay(viewDay); setSort(event.target.value); setPage(1); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
          </div>
          <div className="gallery-explorer">
            <div>
              <div className="gallery-files" aria-label="Finished layouts">
                {data.files.length ? data.files.map(file => <button type="button" key={file.id} aria-pressed={selected?.id === file.id} onClick={() => setSelected(file)}>
                  <span className="gallery-thumbnail" aria-hidden="true">
                    <Image size={22} />
                    {file.thumbnailUrl ? <img key={file.thumbnailUrl} src={file.thumbnailUrl} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} /> : null}
                  </span><span><strong>{file.name}</strong><small>{timestamp(file.createdAt)}</small></span>
                </button>) : <p>No layouts remain in this folder.</p>}
              </div>
              {data.total > 24 ? <div className="gallery-pagination"><button type="button" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page} of {Math.ceil(data.total / 24)}</span><button type="button" disabled={page * 24 >= data.total} onClick={() => { setLive(false); setDay(viewDay); setPage(n => n + 1); }}>Next</button></div> : null}
            </div>
            <aside className="gallery-preview" aria-label="File preview" aria-live="polite">
              {!selected ? <p>Select a layout to preview it here.</p> : <>
                <strong>{selected.name}</strong>
                <div className="gallery-image-actions">
                  <button type="button" onClick={() => imageAction('print')} disabled={Boolean(action)}><Printer size={16} />{action === 'print' ? 'Preparing…' : 'Print'}</button>
                  <button type="button" onClick={() => imageAction('download')} disabled={Boolean(action)}><Download size={16} />{action === 'download' ? 'Preparing…' : 'Download'}</button>
                </div>
                {actionError ? <p role="alert">{actionError}</p> : null}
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
