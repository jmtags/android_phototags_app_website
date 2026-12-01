import React, { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { runGalleryAutoPrint } from './gallery-auto-print.mjs';

export default function GalleryAutoPrint({ businessId, deviceId, onArrivals }) {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('Off. Only new layouts from the selected device will be printed.');
  const session = useRef(null);
  const arrivals = useRef(onArrivals);
  arrivals.current = onArrivals;
  const stop = () => {
    session.current?.controller.abort();
    session.current?.popup.close();
    session.current = null;
    setEnabled(false);
    setMessage('Off. Queued jobs stopped. An open print dialog must be canceled in that dialog.');
  };
  useEffect(() => {
    setEnabled(false);
    setMessage('Off. Only new layouts from the selected device will be printed.');
    return () => { session.current?.controller.abort(); session.current?.popup.close(); session.current = null; };
  }, [businessId, deviceId]);

  const start = () => {
    if (session.current || !deviceId || !businessId) return;
    if (!navigator.locks) { setMessage('Auto print is unavailable in this browser. Use the manual Print button.'); return; }
    const popup = window.open('', '_blank', 'popup');
    if (!popup) { setMessage('Allow pop-ups for PhotoTags, then turn Auto print on again.'); return; }
    popup.opener = null;
    popup.document.title = 'PhotoTags Auto print';
    popup.document.body.textContent = 'PhotoTags Auto print is watching for new layouts. Keep this window open. Use Auto print Off in the gallery to stop.';
    const current = { popup, controller: new AbortController() };
    session.current = current;
    setEnabled(true); setMessage('Connecting. Existing layouts will be skipped.');
    navigator.locks.request(`phototags-gallery-auto-print:${businessId}:${deviceId}`, { ifAvailable: true }, async lock => {
      if (current.controller.signal.aborted) return;
      if (!lock) throw new Error('Auto print is already active for this device in another tab.');
      await runGalleryAutoPrint({ deviceId, popup, signal: current.controller.signal,
        onStatus: text => { if (session.current === current) setMessage(text); },
        onArrivals: count => arrivals.current(count) });
    }).catch(error => {
      if (session.current === current && !current.controller.signal.aborted) setMessage(`${error.message || 'Auto print stopped.'} No failed job was automatically retried. Use Print for any missed layout.`);
    }).finally(() => {
      popup.close();
      if (session.current === current) { session.current = null; setEnabled(false); }
    });
  };
  return <section className="gallery-auto-print" aria-label="Auto print settings">
    <div className="gallery-auto-print-heading"><strong><Printer size={18} /> Auto print new layouts</strong>
      <button type="button" role="switch" aria-checked={enabled} aria-label="Auto print new layouts" disabled={!deviceId} onClick={enabled ? stop : start}>{enabled ? 'On — turn off' : 'Off — turn on'}</button>
    </div>
    <p>For this gallery session and selected device only. Keep the print window open. Your browser normally shows a print dialog for each image; silent printing requires a configured kiosk/browser setup.</p>
    <details className="gallery-silent-setup">
      <summary>Windows / Mac Chrome: print without clicking Print</summary>
      <p>Download the launcher for the computer connected to your printer:</p>
      <ul><li><a href="/downloads/PhotoTags-Silent-Print.cmd" download>Windows — Chrome launcher</a>: download and double-click the .cmd file.</li>
        <li><a href="/downloads/PhotoTags-Silent-Print.command" download>Mac — Chrome launcher</a>: download, open Terminal and run <code>bash "$HOME/Downloads/PhotoTags-Silent-Print.command"</code>.</li></ul>
      <ol><li>Choose <strong>1 — printer setup</strong>. Log in, open a layout and use Print once to select your physical printer, paper size and copies.</li>
        <li>Close all PhotoTags Print Browser windows. Run the launcher again and choose <strong>2 — silent printing</strong>.</li>
        <li>Log in if needed, select the device and turn Auto print on. Keep its print window open.</li></ol>
      <p>These steps are the same on Windows and Mac. Always use the launcher for silent printing. A regular Chrome window will still ask you to click Print. Your ordinary Chrome profile is separate. The website cannot detect whether Chrome was launched in silent mode.</p>
    </details>
    <p role="status">{message}</p>
  </section>;
}
