/**
 * FASTXHORIZON email design system.
 *
 * Templates describe a message as a list of blocks; this module renders the
 * same blocks to email-safe HTML (tables + inline CSS, no scripts, works in
 * Gmail, Outlook, Apple Mail and mobile clients) and to a readable plain-text
 * alternative. Every dynamic value is escaped here, so templates cannot
 * inject markup. Status is always written as text, never shown by colour only.
 */
const { siteUrl, logoUrl } = require('../config');

const BRAND = {
  ink: '#1A1714', text: '#2B2723', muted: '#6B645C', subtle: '#958D83', line: '#ECE6DD', canvas: '#F8F5F0',
  sand: '#F1EBE2', accent: '#A07A45', accentText: '#7D5E35', accentSoft: '#F5EEE3', white: '#FFFFFF',
};

const TONES = {
  success: { fg: '#2F6B4F', bg: '#EAF3ED', border: '#BFD9C9', icon: '✓' },
  pending: { fg: '#7D5E35', bg: '#F5EEE3', border: '#E3D3BB', icon: '◷' },
  info: { fg: '#2F4F6B', bg: '#EAF0F6', border: '#C3D3E3', icon: 'i' },
  warning: { fg: '#8A5A00', bg: '#FBF1DE', border: '#EBD3A2', icon: '!' },
  danger: { fg: '#A3361F', bg: '#F8E9E5', border: '#E8C2B8', icon: '✕' },
  neutral: { fg: '#4A443E', bg: '#F1EBE2', border: '#D9D0C3', icon: '•' },
};

const COMPANY = {
  legalName: 'FASTXHORIZON (PRIVATE) LIMITED',
  brand: 'FASTXHORIZON',
  website: 'https://fastxhorizon.com',
  websiteLabel: 'fastxhorizon.com',
  contact: 'info@fastxhorizon.com',
};

const FONT = "Arial, 'Helvetica Neue', Helvetica, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/** Only http(s) URLs are rendered as links; anything else is dropped. */
function safeUrl(value) {
  const text = String(value || '').trim();
  if (!/^https?:\/\/[^\s<>"']+$/i.test(text)) return '';
  return text;
}

function money(amount, currency = 'PKR') {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '';
  return `${currency} ${value.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
}

const multiline = (text) => escapeHtml(text).replace(/\r?\n/g, '<br>');

/* ------------------------------ HTML blocks ------------------------------ */

function htmlBlock(block) {
  switch (block.type) {
    case 'heading':
      return `<tr><td style="padding:4px 0 12px;font-family:${SERIF};font-size:26px;line-height:1.25;color:${BRAND.ink};font-weight:normal">${escapeHtml(block.text)}</td></tr>`;
    case 'paragraph':
      return `<tr><td style="padding:0 0 14px;font-family:${FONT};font-size:15px;line-height:1.65;color:${BRAND.text}">${multiline(block.text)}</td></tr>`;
    case 'small':
      return `<tr><td style="padding:0 0 12px;font-family:${FONT};font-size:13px;line-height:1.6;color:${BRAND.muted}">${multiline(block.text)}</td></tr>`;
    case 'status': {
      const tone = TONES[block.tone] || TONES.neutral;
      return `<tr><td style="padding:0 0 18px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${tone.bg};border:1px solid ${tone.border};border-radius:999px;padding:6px 14px;font-family:${FONT};font-size:13px;font-weight:bold;color:${tone.fg};letter-spacing:.02em"><span aria-hidden="true">${tone.icon}&nbsp;</span>${escapeHtml(block.label)}</td></tr></table></td></tr>`;
    }
    case 'button':
    case 'buttons': {
      const items = (block.type === 'button' ? [block] : block.items).filter((item) => safeUrl(item.url));
      if (!items.length) return '';
      const cells = items.map((item, index) => {
        const primary = index === 0 && !item.secondary;
        const bg = primary ? BRAND.ink : BRAND.white;
        const fg = primary ? BRAND.white : BRAND.ink;
        return `<td style="padding:0 10px 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${bg}" style="background:${bg};border:1px solid ${BRAND.ink};border-radius:999px"><a href="${escapeHtml(safeUrl(item.url))}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:14px;font-weight:bold;color:${fg};text-decoration:none;border-radius:999px">${escapeHtml(item.label)}</a></td></tr></table></td>`;
      }).join('');
      return `<tr><td style="padding:6px 0 14px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table></td></tr>`;
    }
    case 'details': {
      const rows = (block.rows || []).filter(([, value]) => value !== undefined && value !== null && String(value) !== '');
      if (!rows.length) return '';
      const body = rows.map(([label, value]) => `<tr><td style="padding:7px 12px 7px 0;font-family:${FONT};font-size:13px;color:${BRAND.muted};vertical-align:top;width:42%">${escapeHtml(label)}</td><td style="padding:7px 0;font-family:${FONT};font-size:14px;color:${BRAND.ink};vertical-align:top;font-weight:bold">${multiline(value)}</td></tr>`).join('');
      return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${BRAND.line};border-bottom:1px solid ${BRAND.line}">${body}</table></td></tr>`;
    }
    case 'items': {
      const rows = (block.items || []).map((item) => {
        const img = safeUrl(item.imageUrl);
        const imageCell = img ? `<td width="64" style="padding:10px 12px 10px 0;vertical-align:top"><img src="${escapeHtml(img)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid ${BRAND.line}"></td>` : '';
        const meta = [item.variant, item.sku ? `SKU ${item.sku}` : ''].filter(Boolean).join(' · ');
        return `<tr>${imageCell}<td style="padding:10px 8px 10px 0;vertical-align:top;font-family:${FONT}"><div style="font-size:14px;color:${BRAND.ink};font-weight:bold;line-height:1.4">${escapeHtml(item.name)}</div>${meta ? `<div style="font-size:12px;color:${BRAND.muted};padding-top:2px">${escapeHtml(meta)}</div>` : ''}<div style="font-size:12px;color:${BRAND.muted};padding-top:2px">Qty ${escapeHtml(item.quantity)} × ${escapeHtml(money(item.unitPrice, block.currency))}</div></td><td align="right" style="padding:10px 0;vertical-align:top;font-family:${FONT};font-size:14px;color:${BRAND.ink};white-space:nowrap">${escapeHtml(money(item.lineTotal ?? item.unitPrice * item.quantity, block.currency))}</td></tr>`;
      }).join(`<tr><td colspan="3" style="border-top:1px solid ${BRAND.line};font-size:0;line-height:0">&nbsp;</td></tr>`);
      return `<tr><td style="padding:0 0 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr>`;
    }
    case 'totals': {
      const body = (block.rows || []).map(([label, value, strong]) => `<tr><td style="padding:5px 0;font-family:${FONT};font-size:${strong ? 15 : 13}px;color:${strong ? BRAND.ink : BRAND.muted};${strong ? 'font-weight:bold;' : ''}">${escapeHtml(label)}</td><td align="right" style="padding:5px 0;font-family:${FONT};font-size:${strong ? 16 : 14}px;color:${BRAND.ink};${strong ? 'font-weight:bold;' : ''}white-space:nowrap">${escapeHtml(value)}</td></tr>`).join('');
      return `<tr><td style="padding:4px 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ${BRAND.ink}">${body}</table></td></tr>`;
    }
    case 'notice': {
      const tone = TONES[block.tone] || TONES.info;
      return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${tone.bg};border-left:4px solid ${tone.fg};padding:12px 14px;font-family:${FONT};font-size:14px;line-height:1.55;color:${BRAND.text}">${block.title ? `<strong style="color:${tone.fg}">${escapeHtml(block.title)}</strong><br>` : ''}${multiline(block.text)}</td></tr></table></td></tr>`;
    }
    case 'code':
      return `<tr><td style="padding:4px 0 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${BRAND.accentSoft};border:1px dashed ${BRAND.accent};border-radius:8px;padding:14px 22px;font-family:'Courier New',Courier,monospace;font-size:28px;letter-spacing:8px;font-weight:bold;color:${BRAND.ink}">${escapeHtml(block.code)}</td></tr></table>${block.caption ? `<div style="font-family:${FONT};font-size:12px;color:${BRAND.muted};padding-top:8px">${escapeHtml(block.caption)}</div>` : ''}</td></tr>`;
    case 'divider':
      return `<tr><td style="padding:6px 0 18px"><div style="border-top:1px solid ${BRAND.line};font-size:0;line-height:0">&nbsp;</div></td></tr>`;
    case 'products': {
      const cards = (block.items || []).slice(0, 6).map((item) => {
        const img = safeUrl(item.imageUrl);
        const url = safeUrl(item.url);
        const image = img ? `<img src="${escapeHtml(img)}" width="250" alt="${escapeHtml(item.name)}" style="display:block;width:100%;max-width:250px;height:auto;border-radius:6px;border:1px solid ${BRAND.line}">` : '';
        const name = url ? `<a href="${escapeHtml(url)}" style="color:${BRAND.ink};text-decoration:none">${escapeHtml(item.name)}</a>` : escapeHtml(item.name);
        return `<td class="fx-col" width="50%" style="padding:0 8px 16px;vertical-align:top;font-family:${FONT}">${url && image ? `<a href="${escapeHtml(url)}">${image}</a>` : image}<div style="font-size:14px;font-weight:bold;padding-top:8px;line-height:1.35">${name}</div>${item.price ? `<div style="font-size:13px;color:${BRAND.accentText};padding-top:3px">${escapeHtml(money(item.price, item.currency || 'PKR'))}</div>` : ''}</td>`;
      });
      const rows = [];
      for (let i = 0; i < cards.length; i += 2) rows.push(`<tr>${cards[i]}${cards[i + 1] || '<td class="fx-col" width="50%"></td>'}</tr>`);
      return `<tr><td style="padding:0 0 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -8px">${rows.join('')}</table></td></tr>`;
    }
    case 'metrics': {
      const cells = (block.items || []).map(([label, value, hint]) => `<td class="fx-col" width="${Math.floor(100 / Math.min(3, block.items.length))}%" style="padding:0 6px 12px;vertical-align:top"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${BRAND.canvas};border:1px solid ${BRAND.line};border-radius:8px;padding:12px;font-family:${FONT}"><div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${BRAND.muted}">${escapeHtml(label)}</div><div style="font-size:20px;font-weight:bold;color:${BRAND.ink};padding-top:4px">${escapeHtml(value)}</div>${hint ? `<div style="font-size:11px;color:${BRAND.muted};padding-top:2px">${escapeHtml(hint)}</div>` : ''}</td></tr></table></td>`);
      const rows = [];
      for (let i = 0; i < cells.length; i += 3) rows.push(`<tr>${cells.slice(i, i + 3).join('')}</tr>`);
      return `<tr><td style="padding:0 0 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -6px">${rows.join('')}</table></td></tr>`;
    }
    case 'table': {
      if (!(block.rows || []).length) return block.empty ? htmlBlock({ type: 'small', text: block.empty }) : '';
      const head = block.columns.map((col, index) => `<th align="${index ? 'right' : 'left'}" style="padding:6px 4px;font-family:${FONT};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${BRAND.muted};border-bottom:1px solid ${BRAND.line}">${escapeHtml(col)}</th>`).join('');
      const body = block.rows.map((row) => `<tr>${row.map((cell, index) => `<td align="${index ? 'right' : 'left'}" style="padding:7px 4px;font-family:${FONT};font-size:13px;color:${BRAND.ink};border-bottom:1px solid ${BRAND.line}">${escapeHtml(cell)}</td>`).join('')}</tr>`).join('');
      return `<tr><td style="padding:0 0 16px">${block.title ? `<div style="font-family:${FONT};font-size:14px;font-weight:bold;color:${BRAND.ink};padding-bottom:6px">${escapeHtml(block.title)}</div>` : ''}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${head}</tr>${body}</table></td></tr>`;
    }
    default:
      return '';
  }
}

/* ------------------------------ Text blocks ------------------------------ */

function textBlock(block) {
  switch (block.type) {
    case 'heading': return `${String(block.text).toUpperCase()}\n`;
    case 'paragraph':
    case 'small': return `${block.text}\n`;
    case 'status': return `Status: ${block.label}\n`;
    case 'button': return safeUrl(block.url) ? `${block.label}: ${safeUrl(block.url)}\n` : '';
    case 'buttons': return block.items.filter((item) => safeUrl(item.url)).map((item) => `${item.label}: ${safeUrl(item.url)}`).join('\n') + '\n';
    case 'details': return (block.rows || []).filter(([, value]) => value !== undefined && value !== null && String(value) !== '').map(([label, value]) => `${label}: ${value}`).join('\n') + '\n';
    case 'items': return (block.items || []).map((item) => `- ${item.name}${item.variant ? ` (${item.variant})` : ''}${item.sku ? ` [SKU ${item.sku}]` : ''} × ${item.quantity} — ${money(item.lineTotal ?? item.unitPrice * item.quantity, block.currency)}`).join('\n') + '\n';
    case 'totals': return (block.rows || []).map(([label, value]) => `${label}: ${value}`).join('\n') + '\n';
    case 'notice': return `${block.title ? `${block.title}: ` : ''}${block.text}\n`;
    case 'code': return `${block.caption ? `${block.caption}\n` : ''}Code: ${block.code}\n`;
    case 'divider': return '----------------------------------------\n';
    case 'products': return (block.items || []).map((item) => `- ${item.name}${item.price ? ` — ${money(item.price, item.currency || 'PKR')}` : ''}${safeUrl(item.url) ? `\n  ${safeUrl(item.url)}` : ''}`).join('\n') + '\n';
    case 'metrics': return (block.items || []).map(([label, value, hint]) => `${label}: ${value}${hint ? ` (${hint})` : ''}`).join('\n') + '\n';
    case 'table': return `${block.title ? `${block.title}\n` : ''}${(block.rows || []).length ? [block.columns.join(' | '), ...block.rows.map((row) => row.join(' | '))].join('\n') : (block.empty || '')}\n`;
    default: return '';
  }
}

/**
 * Full HTML document. `footer` controls the policy lines:
 *   kind 'transactional' | 'marketing' | 'internal'
 */
function renderHtml({ subject, preheader, blocks, footer = {} }) {
  const content = blocks.map(htmlBlock).join('');
  const site = siteUrl();
  const replyLine = footer.kind === 'internal'
    ? 'Internal notification for authorised FASTXHORIZON management. Do not forward outside the company.'
    : `Questions? Reply to this email or write to <a href="mailto:${COMPANY.contact}" style="color:${BRAND.accentText}">${COMPANY.contact}</a>.`;
  const automated = footer.senderAddress && footer.kind !== 'manual' ? `<br>This message was sent automatically from ${escapeHtml(footer.senderAddress)}.` : '';
  const marketing = footer.kind === 'marketing' && safeUrl(footer.unsubscribeUrl)
    ? `<br><br>You receive this because you subscribed to FASTXHORIZON updates. <a href="${escapeHtml(safeUrl(footer.unsubscribeUrl))}" style="color:${BRAND.muted};text-decoration:underline">Unsubscribe</a> at any time — no login needed.`
    : '';
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  table{border-collapse:collapse}
  img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}
  a{color:${BRAND.accentText}}
  @media only screen and (max-width:620px){
    .fx-container{width:100% !important}
    .fx-pad{padding-left:20px !important;padding-right:20px !important}
    .fx-col{display:block !important;width:100% !important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${BRAND.canvas}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader || '')}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.canvas}" style="background:${BRAND.canvas}">
<tr><td align="center" style="padding:28px 12px">
<table role="presentation" class="fx-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">
<tr><td align="center" style="padding:4px 0 22px"><a href="${escapeHtml(site)}" target="_blank" rel="noopener" style="text-decoration:none"><img src="${escapeHtml(logoUrl())}" width="120" height="120" alt="FASTXHORIZON" style="display:block;width:120px;height:120px;font-family:${SERIF};font-size:22px;letter-spacing:4px;color:${BRAND.ink}"></a></td></tr>
<tr><td bgcolor="${BRAND.white}" class="fx-pad" style="background:${BRAND.white};border:1px solid ${BRAND.line};border-radius:12px;padding:34px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${content}</table>
</td></tr>
<tr><td class="fx-pad" style="padding:22px 24px 8px;font-family:${FONT};font-size:12px;line-height:1.6;color:${BRAND.muted};text-align:center">
${replyLine}${automated}${marketing}
<br><br><strong style="color:${BRAND.ink}">${COMPANY.legalName}</strong><br>
<a href="${COMPANY.website}" style="color:${BRAND.muted}">${COMPANY.websiteLabel}</a> · <a href="mailto:${COMPANY.contact}" style="color:${BRAND.muted}">${COMPANY.contact}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function renderText({ blocks, footer = {} }) {
  const body = blocks.map(textBlock).filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const lines = ['', '—'];
  if (footer.kind === 'internal') lines.push('Internal notification for authorised FASTXHORIZON management.');
  else lines.push(`Questions? Reply to this email or write to ${COMPANY.contact}.`);
  if (footer.senderAddress && footer.kind !== 'manual') lines.push(`This message was sent automatically from ${footer.senderAddress}.`);
  if (footer.kind === 'marketing' && safeUrl(footer.unsubscribeUrl)) lines.push(`Unsubscribe (no login needed): ${safeUrl(footer.unsubscribeUrl)}`);
  lines.push('', COMPANY.legalName, `${COMPANY.website} · ${COMPANY.contact}`);
  return `${body}\n${lines.join('\n')}\n`;
}

module.exports = { BRAND, TONES, COMPANY, escapeHtml, safeUrl, money, renderHtml, renderText, htmlBlock, textBlock };
