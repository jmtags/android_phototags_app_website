import React, { useEffect, useRef, useState } from 'react';

export default function GalleryDevices({ businessId, devices, device, onChoose }) {
  const [labels, setLabels] = useState({});
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(0);
  const saveController = useRef(null);
  const labelFor = id => Object.hasOwn(labels, id) ? labels[id] : '';
  useEffect(() => {
    const controller = new AbortController();
    setReady(false); setLabels({}); setMessage('');
    const timer = setTimeout(() => controller.abort(), 15000);
    (async () => {
      try {
        const response = await fetch('/api/business/device-labels', { signal: controller.signal, cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw new Error();
        if (!controller.signal.aborted) { setLabels(payload.labels); setReady(true); }
      } catch {
        setMessage('Device labels are unavailable. You can still browse by device ID.');
      } finally { clearTimeout(timer); }
    })();
    return () => { controller.abort(); clearTimeout(timer); saveController.current?.abort(); };
  }, [businessId, retry]);

  const save = async event => {
    event.preventDefault();
    if (busy || !editing) return;
    const controller = new AbortController();
    saveController.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/business/device-labels', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: editing.deviceId, label: editing.draft }), signal: controller.signal
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error();
      setLabels(payload.labels); setEditing(null); setMessage('Device label saved.');
    } catch { setMessage('Could not save the device label. Please try again.'); }
    finally { clearTimeout(timer); setBusy(false); }
  };
  return <>
    <div className="gallery-devices" aria-label="Devices">
      {devices.map(id => <button type="button" key={id} aria-pressed={device === id}
        onClick={() => { setEditing(null); onChoose(id); }} disabled={busy}>
        <strong>{labelFor(id) || id}</strong>{labelFor(id) ? <small>Device ID: {id}</small> : null}
      </button>)}
    </div>
    {device && ready && !editing ? <button type="button" className="gallery-label-button"
      onClick={() => { setMessage(''); setEditing({ deviceId: device, draft: labelFor(device) }); }}>
      {labelFor(device) ? 'Edit device label' : 'Add device label'}
    </button> : null}
    {editing ? <form className="gallery-label-editor" onSubmit={save}>
      <label htmlFor="gallery-device-label">Device label <small>Device ID: {editing.deviceId}</small></label>
      <input id="gallery-device-label" autoFocus maxLength={80} value={editing.draft} disabled={busy}
        placeholder="e.g. Main Booth" onChange={event => setEditing({ ...editing, draft: event.target.value })} />
      <small>Visible to your business account. Leave blank to use the device ID.</small>
      <div><button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save label'}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button></div>
    </form> : null}
    {message ? <p className="gallery-label-message" role="status">{message} {!ready ? <button type="button" onClick={() => setRetry(n => n + 1)}>Retry labels</button> : null}</p> : null}
  </>;
}
