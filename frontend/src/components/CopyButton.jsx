import React, { useState } from 'react';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DoneRoundedIcon from '@mui/icons-material/DoneRounded';

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* fall back below */ }
  const area = document.createElement('textarea');
  area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
  document.body.appendChild(area); area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  document.body.removeChild(area);
  return ok;
}

export function CopyButton({ value, label, title }) {
  const [state, setState] = useState('idle');
  const onCopy = async () => {
    const ok = await copyText(String(value));
    setState(ok ? 'copied' : 'failed');
    window.setTimeout(() => setState('idle'), 1800);
  };
  return (
    <button type="button" className={`fx-copy${state === 'copied' ? ' is-copied' : ''}`} onClick={onCopy} title={title} aria-label={`Copy ${label}`} data-testid={`copy-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
      {state === 'copied' ? <DoneRoundedIcon aria-hidden="true" /> : <ContentCopyRoundedIcon aria-hidden="true" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}</span>
    </button>
  );
}
