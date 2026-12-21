import { useCallback, useEffect, useRef, useState } from 'react';

const LONG_SIDE = 1280;

/** Reads pictures one at a time in a worker, so the camera view stays smooth. */
function useReader() {
  const worker = useRef(null);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    worker.current = new Worker(new URL('./scan.worker.js', import.meta.url), { type: 'module' });
    return () => worker.current.terminate();
  }, []);
  return useCallback((image) => {
    const job = queue.current.then(() => new Promise((resolve, reject) => {
      const w = worker.current;
      w.onmessage = (event) => resolve(event.data);
      w.onerror = () => reject(new Error('The picture could not be read.'));
      w.postMessage({ data: image.data.buffer, width: image.width, height: image.height }, [image.data.buffer]);
    }));
    queue.current = job.catch(() => {});
    return job;
  }, []);
}

function pixels(source, width, height, limit) {
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function cameraMessage(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission is off. Allow it in Android Settings → Apps → FASTXHORIZON Admin → Permissions.';
  if (error?.name === 'NotFoundError') return 'No camera was found on this device.';
  return 'The camera could not start. Close other apps that use it and try again.';
}

export default function Scanner() {
  const video = useRef(null);
  const track = useRef(null);
  const read = useReader();
  const [visible, setVisible] = useState(!document.hidden);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [features, setFeatures] = useState({});
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [result, setResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [busy, setBusy] = useState(false);

  const found = useCallback((code) => {
    navigator.vibrate?.(60);
    setNotice('');
    setResult(code);
    setRecent((list) => [{ ...code, at: new Date() }, ...list.filter((item) => item.id !== code.id)].slice(0, 20));
  }, []);

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  // The camera runs only while this screen is visible and waiting for a code.
  const running = visible && !result;
  useEffect(() => {
    if (!running) return undefined;
    let stopped = false;
    let stream;
    let timer;
    let last = null;
    const loop = async () => {
      const element = video.current;
      if (stopped) return;
      try {
        if (element?.videoWidth) {
          const code = await read(pixels(element, element.videoWidth, element.videoHeight, LONG_SIDE));
          if (stopped) return;
          // Two pictures must agree before a live scan counts.
          if (code && code.id === last) { found(code); return; }
          last = code?.id ?? null;
        }
      } catch { /* a single unreadable frame */ }
      if (!stopped) timer = setTimeout(loop, 60);
    };
    (async () => {
      setError('');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        [track.current] = stream.getVideoTracks();
        const can = track.current.getCapabilities?.() || {};
        if (can.focusMode?.includes('continuous')) track.current.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        setFeatures({ torch: Boolean(can.torch), zoom: can.zoom?.max > 1 ? { min: Math.max(1, can.zoom.min), max: Math.min(5, can.zoom.max) } : null });
        setTorch(false);
        setZoom(1);
        video.current.srcObject = stream;
        await video.current.play();
        loop();
      } catch (problem) { if (!stopped) setError(cameraMessage(problem)); }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); track.current = null; };
  }, [running, attempt, read, found]);

  const set = (constraint) => track.current?.applyConstraints({ advanced: [constraint] });
  const toggleTorch = async () => { try { await set({ torch: !torch }); setTorch(!torch); } catch { setNotice('The flash is not available.'); } };
  const changeZoom = (event) => { const value = Number(event.target.value); setZoom(value); set({ zoom: value })?.catch(() => {}); };

  async function choosePhoto(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setNotice('');
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const code = await read(pixels(bitmap, bitmap.width, bitmap.height, 2200));
      bitmap.close();
      if (code) found(code); else setNotice('No FXH Code was found in this photo. All four rings must be visible.');
    } catch { setNotice('This photo could not be opened.'); } finally { setBusy(false); }
  }

  return (
    <div className="scanner">
      <div className="camera">
        {running && !error && <><video ref={video} poster="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" muted playsInline /><div className="frame"><i /><i /><i /><i /></div><p className="hint">Hold the code inside the frame</p></>}
        {error && <div className="camera-message"><p>{error}</p><button className="button light" onClick={() => setAttempt(attempt + 1)}>Try again</button></div>}
        {result && (
          <div className="found" role="status">
            <span className="tick">✓</span>
            <small>FXH Code number</small>
            <strong>{result.id}</strong>
            <p>{result.corrected + result.erasures === 0 ? 'Read without errors' : `Read correctly, ${result.corrected + result.erasures} damaged dots repaired`} · level L{result.level}</p>
            <p className="muted-light">Test version: this number is not linked to a product yet.</p>
            <button className="button gold" onClick={() => setResult(null)}>Scan next</button>
          </div>
        )}
      </div>
      <div className="tools">
        {features.torch && running && <button className={`button ${torch ? 'gold' : 'light'}`} onClick={toggleTorch} aria-pressed={torch}>Flash {torch ? 'on' : 'off'}</button>}
        <label className="button light">{busy ? 'Reading…' : 'Choose photo'}<input type="file" accept="image/*" hidden disabled={busy} onChange={choosePhoto} /></label>
      </div>
      {features.zoom && running && <label className="zoom">Zoom<input type="range" min={features.zoom.min} max={features.zoom.max} step="0.1" value={zoom} onChange={changeZoom} /></label>}
      {notice && <p className="notice" role="alert">{notice}</p>}
      {recent.length > 0 && <section className="card"><h2>Scanned now</h2><ul className="plain">{recent.map((item) => <li key={item.id}><b>{item.id}</b><span>{item.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></li>)}</ul></section>}
    </div>
  );
}
