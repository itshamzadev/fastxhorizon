/**
 * Price tags for the pieces of sku-stock.txt: 3 x 6 tags of 63.5 x 38.1 mm on A4,
 * 4 mm apart so each one can be cut out on its own.
 *
 *   node fxh-code/scripts/make-tags.mjs
 *
 * Reads the numbers from backend/config/printed-tags.json, writes them into
 * sku-stock.txt and creates fxh-tags-A4.pdf and sku-stock.pdf.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { toSvg } from '../src/index.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const listFile = path.join(root, 'sku-stock.txt');
const edge = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const next = new Map(JSON.parse(readFileSync(path.join(root, 'backend', 'config', 'printed-tags.json'))).map((tag) => [tag.sku, { number: tag.first, end: tag.first + tag.pieces }]));
const escape = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const rupees = (text) => `Rs ${Number(text.slice(3)).toLocaleString('en-US')}`;

const pieces = [];
const lines = readFileSync(listFile, 'utf8').split(/\r?\n/).map((line) => {
  const plain = line.replace(/^(\d{6}|Code No\.|-{9}) {2,5}/, ''); // column of an earlier run
  const row = plain.match(/^(FXH-\S+)\s+(-|Rs \d+)\s+(Rs \d+)/);
  if (row) {
    const tag = next.get(row[1]);
    if (!tag || tag.number >= tag.end) throw new Error(`No free tag number for ${row[1]}.`);
    pieces.push({ number: tag.number, sku: row[1], original: row[2], price: row[3] });
    tag.number += 1;
    return `${pieces.at(-1).number}     ${plain}`;
  }
  if (/^SKU\s/.test(plain)) return `Code No.   ${plain}`;
  if (/^-{5,}\s/.test(plain)) return `---------  ${plain}`;
  return plain;
});
for (const [sku, tag] of next) if (tag.number !== tag.end) throw new Error(`${sku}: the list has fewer pieces than tag numbers.`);

const work = mkdtempSync(path.join(tmpdir(), 'fxh-tags-'));
function pdf(name, html) {
  const page = path.join(work, `${name}.html`);
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>${name}</title>${html}`);
  execFileSync(edge, ['--headless', '--disable-gpu', `--user-data-dir=${path.join(work, 'edge')}`, '--no-pdf-header-footer', `--print-to-pdf=${path.join(root, `${name}.pdf`)}`, pathToFileURL(page).href], { stdio: 'ignore' });
}

const tag = ({ number, sku, original, price }) => `<div class="tag"><b class="sku">${escape(sku)}</b>${toSvg(number, { widthMm: 54 })}<div class="price">${original === '-' ? '' : `<s>${rupees(original)}</s>`}<strong>${rupees(price)}</strong></div><small>${number}</small></div>`;
const sheets = [];
for (let i = 0; i < pieces.length; i += 18) sheets.push(`<div class="sheet">${pieces.slice(i, i + 18).map(tag).join('')}</div>`);
pdf('fxh-tags-A4', `<style>
@page { size: A4; margin: 0 } body { margin: 0; font-family: Arial, sans-serif; color: #000 }
.sheet { box-sizing: border-box; width: 210mm; height: 296.9mm; padding: 24.15mm 5.75mm 0; display: grid; grid-template-columns: repeat(3, 63.5mm); grid-auto-rows: 38.1mm; gap: 4mm; align-content: start; break-after: page }
.sheet:last-child { break-after: auto }
.tag { position: relative; box-sizing: border-box; border: .25mm dashed #777; display: flex; flex-direction: column; align-items: center; justify-content: center }
.tag svg { display: block } .sku { font-size: 8.5pt } .price { display: flex; align-items: baseline; gap: 2.5mm }
.price s { font-size: 9pt } .price strong { font-size: 15pt; line-height: 1 } small { position: absolute; right: 2mm; bottom: 1.2mm; font-size: 6pt }
</style>${sheets.join('')}`);
writeFileSync(listFile, lines.join('\n'));
pdf('sku-stock', `<style>@page { size: A4; margin: 12mm } pre { margin: 0; font: 9pt/1.35 Consolas, monospace }</style><pre>${escape(lines.join('\n'))}</pre>`);
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`${pieces.length} tags on ${sheets.length} pages`);
