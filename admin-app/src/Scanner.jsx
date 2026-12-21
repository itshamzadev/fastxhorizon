import { useCallback, useEffect, useRef, useState } from 'react';
import { get, picture } from './api.js';
import Sell from './Sell.jsx';
import { money, time, words } from './text.js';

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

/** The part of the video that is shown inside the frame, in video pixels. */
function framed(video, frame) {
  const outer = video.getBoundingClientRect();
  const inner = frame.getBoundingClientRect();
  const { videoWidth, videoHeight } = video;
  const scale = Math.max(outer.width / videoWidth, outer.height / videoHeight); // object-fit: cover
  const width = Math.min(videoWidth, inner.width / scale);
  const height = Math.min(videoHeight, inner.height / scale);
  return {
    x: (videoWidth - width) / 2 + (inner.left + inner.width / 2 - outer.left - outer.width / 2) / scale,
    y: (videoHeight - height) / 2 + (inner.top + inner.height / 2 - outer.top - outer.height / 2) / scale,
    width,
    height,
  };
}

function pixels(source, { x = 0, y = 0, width, height }, limit) {
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** The product behind a number, always fetched fresh from the server. */
function Piece({ number }) {
  const [piece, setPiece] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setError(null);
    get(`/units/${number}`).then((result) => { if (current) setPiece(result.data); }, (problem) => { if (current) setError(problem); });
    return () => { current = false; };
  }, [number, attempt]);
  if (error) {
    const known = error.code.startsWith('unit_') || error.status === 403;
    return (
      <div className="card center" role="alert">
        <p>{error.status === 404 && !known ? 'The server does not know product codes yet. It needs the new backend.' : error.message}</p>
        {!known && <button className="button" onClick={() => setAttempt(attempt + 1)}>Try again</button>}
      </div>
    );
  }
  if (!piece) return <p className="center muted">Loading product…</p>;
  const { product } = piece;
  const stock = product.stock === null ? words(product.availability) : `${product.stock} in stock`;
  return (
    <section className="card">
      {product.images.length > 0 && (
        <div className="photos">{product.images.map((path, index) => <img key={path} src={picture(path)} alt={`${product.name}, photo ${index + 1}`} loading={index ? 'lazy' : 'eager'} />)}</div>
      )}
      {product.images.length > 1 && <p className="muted small center">{product.images.length} photos, swipe to see all</p>}
      <div>
        <h2>{product.sku}</h2>
        <p><b>{product.name}</b></p>
        {(product.brand || product.option) && <p className="muted">{[product.brand, product.option].filter(Boolean).join(' · ')}</p>}
        <p className="amount"><strong>{money(product.price)}</strong>{product.originalPrice && <s>{money(product.originalPrice)}</s>}</p>
        <p><span className={`tag ${product.stock === 0 || product.availability === 'OUT_OF_STOCK' ? 'cancelled' : 'delivered'}`}>{stock}</span></p>
        {piece.sale && (
          <div className="sold" role="status">
            <p><b>SOLD for {money(piece.sale.amount)}</b> · {time(piece.sale.soldAt)}</p>
            <p>Customer: {piece.sale.customer.name || 'not written'}{piece.sale.customer.phone && `, ${piece.sale.customer.phone}`} · {piece.sale.customer.paymentMethod}</p>
            {piece.sale.salesperson && <p>Sold by {piece.sale.salesperson.name}, commission {money(piece.sale.commission)}</p>}
            {piece.sale.notes && <p>{piece.sale.notes}</p>}
          </div>
        )}
        {piece.status !== 'AVAILABLE' && !piece.sale && <p className="error">This piece: {words(piece.status)}</p>}
        {piece.canSell && <Sell piece={piece} onSold={setPiece} />}
        {!product.onWebsite && <p className="error">Not shown on the website</p>}
        <dl>
          {[...product.details, { label: 'Category', value: product.category }, { label: 'Code number', value: piece.number }]
            .filter((row) => row.value).map((row) => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
        </dl>
        {product.description && <p className="description">{product.description}</p>}
      </div>
    </section>
  );
}

function cameraMessage(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission is off. Allow it in Android Settings → Apps → FASTXHORIZON Admin → Permissions.';
  if (error?.name === 'NotFoundError') return 'No camera was found on this device.';
  return 'The camera could not start. Close other apps that use it and try again.';
}

export default function Scanner() {
  const video = useRef(null);
  const frame = useRef(null);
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

  const [typed, setTyped] = useState('');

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
        if (element?.videoWidth && frame.current) {
          const code = await read(pixels(element, framed(element, frame.current), LONG_SIDE));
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
      const code = await read(pixels(bitmap, bitmap, 2200));
      bitmap.close();
      if (code) found(code); else setNotice('No FXH Code was found in this photo. All four rings must be visible.');
    } catch { setNotice('This photo could not be opened.'); } finally { setBusy(false); }
  }

  return (
    <div className="scanner">
      <div className={`camera ${result ? 'done' : ''}`}>
        {running && !error && <><video ref={video} poster="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" muted playsInline /><div className="frame" ref={frame}><i /><i /><i /><i /></div><p className="hint">Only a code inside the box is scanned</p></>}
        {error && <div className="camera-message"><p>{error}</p><button className="button light" onClick={() => setAttempt(attempt + 1)}>Try again</button></div>}
        {result && (
          <div className="found" role="status">
            <p><span className="tick">✓</span> FXH Code <strong>{result.id}</strong></p>
            {result.corrected + result.erasures > 0 && <p className="muted-light">{result.corrected + result.erasures} damaged dots repaired</p>}
            <button className="button gold" onClick={() => setResult(null)}>Scan next</button>
          </div>
        )}
      </div>
      {result && <Piece key={result.id} number={result.id} />}
      <div className="tools">
        {features.torch && running && <button className={`button ${torch ? 'gold' : 'light'}`} onClick={toggleTorch} aria-pressed={torch}>Flash {torch ? 'on' : 'off'}</button>}
        <label className="button light">{busy ? 'Reading…' : 'Choose photo'}<input type="file" accept="image/*" hidden disabled={busy} onChange={choosePhoto} /></label>
      </div>
      {features.zoom && running && <label className="zoom">Zoom<input type="range" min={features.zoom.min} max={features.zoom.max} step="0.1" value={zoom} onChange={changeZoom} /></label>}
      {notice && <p className="notice" role="alert">{notice}</p>}
      {!result && (
        <form className="tools" onSubmit={(event) => { event.preventDefault(); setTyped(''); found({ id: Number(typed), corrected: 0, erasures: 0 }); }}>
          <input inputMode="numeric" pattern="[0-9]{1,10}" required placeholder="Or type the tag number" aria-label="Tag number" value={typed} onChange={(event) => setTyped(event.target.value)} />
          <button className="button">Find</button>
        </form>
      )}
      {recent.length > 0 && <section className="card"><h2>Scanned now</h2><ul className="plain">{recent.map((item) => <li key={item.id}><button className="back" onClick={() => setResult(item)}>{item.id}</button><span>{item.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></li>)}</ul></section>}
    </div>
  );
}
