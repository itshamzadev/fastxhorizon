'use strict';
/**
 * Parser for the supplier "Details.txt" files in the New Winter Collection.
 *
 * The files are UTF-8 Markdown-like documents with numbered "## N. Title"
 * sections. Section numbers differ between files, so sections are recognised
 * by their title. Nothing is invented: a field missing from the text is
 * returned as null / empty and reported by the importer.
 */
const fs = require('fs');

const stripBom = text => text.replace(/^﻿/, '');
const clean = value => String(value || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

function readDetails(file) {
  const buffer = fs.readFileSync(file);
  if (!buffer.length) return { empty: true, encoding: 'empty', text: '' };
  let encoding = 'utf8';
  let text;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) { encoding = 'utf16le'; text = buffer.slice(2).toString('utf16le'); }
  else text = stripBom(buffer.toString('utf8'));
  if (encoding === 'utf8' && text.includes('�')) encoding = 'utf8-with-replacement-chars';
  return { empty: !text.trim(), encoding, text };
}

function splitSections(text) {
  const lines = text.split(/\r?\n/);
  const header = [];
  const sections = [];
  let current = null;
  for (const line of lines) {
    const heading = /^##\s+(?:\d+\.\s*)?(.+?)\s*$/.exec(line);
    if (heading) { current = { title: heading[1].trim(), lines: [] }; sections.push(current); continue; }
    if (/^#\s/.test(line)) continue;
    (current ? current.lines : header).push(line);
  }
  return { header, sections };
}

const findSection = (sections, pattern) => sections.find(section => pattern.test(section.title));

// "**Brand:** Akbar Aslam  " / "Brand: Akbar Aslam" -> ['Brand', 'Akbar Aslam']
function keyValue(line) {
  const match = /^\s*(?:[-*]\s+)?\**([^:*]{2,60}?)\**:\**\s*(.*)$/.exec(line);
  if (!match) return null;
  const value = clean(match[2]);
  return value ? [clean(match[1]), value] : null;
}

const listItems = lines => lines
  .map(line => /^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line))
  .filter(Boolean)
  .map(match => clean(match[1]));

const parsePkr = value => {
  const match = /(?:PKR|Rs\.?)\s*([\d,]+)/i.exec(String(value || ''));
  return match ? Number(match[1].replace(/,/g, '')) : null;
};

function parseDetails(text) {
  const { header, sections } = splitSections(text);
  const facts = {};
  const allKeyValues = [];
  for (const line of header) { const kv = keyValue(line); if (kv) facts[kv[0].toLowerCase()] = kv[1]; }
  for (const section of sections) for (const line of section.lines) { const kv = keyValue(line); if (kv) allKeyValues.push({ section: section.title, key: kv[0], value: kv[1] }); }
  const kvLookup = (pattern, sectionPattern) => {
    const hit = allKeyValues.find(item => pattern.test(item.key) && (!sectionPattern || sectionPattern.test(item.section)));
    return hit ? hit.value : null;
  };

  // Images: numbered list items or bare lines that end with an image extension.
  const imageSection = findSection(sections, /image filename/i);
  const imageEntries = [];
  const imageNotes = [];
  if (imageSection) {
    for (const raw of imageSection.lines) {
      const line = raw.trim();
      if (!line) continue;
      const match = /^(?:\d+\.\s+|[-*]\s+)?(.+?\.(?:png|jpe?g|webp))\s*(\(.*\))?\s*$/i.exec(line);
      // Numbered entries without an extension ("1. Teal and Gold Embroidered
      // Elegance") or cut short ("2. Green & Gold ... Sho...") are kept as
      // references; the importer resolves them against the actual files.
      const bare = !match && /^\d+\.\s+(?!\*)(.+?)\s*(\(.*\))?\s*$/.exec(line);
      if (match) imageEntries.push({ filename: match[1].trim(), annotation: match[2] ? match[2].replace(/[()]/g, '').trim() : '' });
      else if (bare) {
        const text = bare[1].trim();
        const truncated = /(\.\.\.|…)$/.test(text);
        imageEntries.push({ filename: text.replace(/(\.\.\.|…)$/, '').trim(), annotation: bare[2] ? bare[2].replace(/[()]/g, '').trim() : '', incomplete: truncated ? 'truncated' : 'no_extension' });
      } else imageNotes.push(clean(line));
    }
  }
  const seen = new Set();
  const images = [];
  const duplicateImageEntries = [];
  for (const entry of imageEntries) {
    const k = entry.filename.toLowerCase();
    if (seen.has(k)) { duplicateImageEntries.push(entry); continue; }
    seen.add(k); images.push(entry.filename);
  }
  const incompleteImageEntries = imageEntries.filter(entry => entry.incomplete);

  const nameSection = findSection(sections, /product name/i);
  let names = nameSection ? listItems(nameSection.lines) : [];
  if (nameSection && !names.length) names = nameSection.lines.map(clean).filter(Boolean);

  const pricingSection = findSection(sections, /pricing/i);
  const pricingKv = pricingSection ? pricingSection.lines.map(keyValue).filter(Boolean) : [];
  const priceOf = pattern => { const hit = pricingKv.find(([key]) => pattern.test(key)); return hit ? parsePkr(hit[1]) : null; };
  const pricing = {
    originalPrice: priceOf(/original/i),
    sellingPrice: priceOf(/selling|discounted|sale/i),
    youSave: priceOf(/save/i),
    discountText: (pricingKv.find(([key]) => /discount/i.test(key) && !/price/i.test(key)) || [])[1] || null,
  };

  // Description: "**Shirt:**" sub-headings followed by bullet lists.
  const descSection = findSection(sections, /product description/i);
  const description = [];
  if (descSection) {
    let part = null;
    for (const raw of descSection.lines) {
      const sub = /^\s*\*\*(.+?):\*\*\s*$/.exec(raw);
      if (sub) { part = { part: clean(sub[1]), items: [] }; description.push(part); continue; }
      const item = /^\s*[-*]\s+(.+)$/.exec(raw);
      if (item && part) part.items.push(clean(item[1]));
    }
  }

  const fabricSection = findSection(sections, /fabric details/i);
  const fabricDetails = fabricSection ? listItems(fabricSection.lines).map(item => { const [part, ...rest] = item.split(':'); return { part: clean(part), fabric: clean(rest.join(':')) }; }) : [];

  const careSection = findSection(sections, /care instruction/i);
  const care = careSection ? listItems(careSection.lines) : [];
  const disclaimerSection = findSection(sections, /disclaimer/i);
  const disclaimer = disclaimerSection ? disclaimerSection.lines.map(clean).filter(Boolean).join(' ') : '';

  const variantSection = findSection(sections, /variants/i);
  const variants = variantSection ? listItems(variantSection.lines) : [];

  const categorySection = findSection(sections, /e-commerce categor/i);
  const categories = {};
  if (categorySection) for (const line of categorySection.lines) { const kv = keyValue(line); if (kv) categories[kv[0].toLowerCase()] = kv[1]; }

  const notes = [];
  for (const section of [{ lines: header }, ...sections]) for (const line of section.lines) { const m = /^\s*\**Note:\**\s*(.+)$/i.exec(line); if (m) notes.push(clean(m[1])); }
  const extraNotesSection = findSection(sections, /additional product notes|product management/i);
  const managementNotes = sections.filter(section => /additional product notes|product management/i.test(section.title)).flatMap(section => listItems(section.lines));

  const displaySection = findSection(sections, /website display/i);
  const display = {};
  if (displaySection) for (const line of displaySection.lines) { const kv = keyValue(line); if (kv) display[kv[0].toLowerCase()] = kv[1]; }

  return {
    brand: facts.brand || null,
    line: facts.line || null,
    collection: facts['collection / design'] || facts['collection / series'] || facts.collection || null,
    designCode: facts['design code'] || facts['design code (reference)'] || categories['design code'] || categories['reference design code'] || null,
    fabric: facts.fabric || null,
    productType: facts['product type'] || null,
    colour: facts.color || facts.colour || null,
    images,
    imageNotes,
    duplicateImageEntries,
    incompleteImageEntries,
    names,
    pricing,
    description,
    fabricDetails,
    care,
    disclaimer,
    variants,
    categories,
    display,
    pieces: display['number of pieces'] || null,
    season: display.season || null,
    condition: display['product condition'] || null,
    stitching: display.stitching || null,
    notes,
    managementNotes,
    hasExtraNotes: Boolean(extraNotesSection),
    kvLookup,
  };
}

module.exports = { readDetails, parseDetails, parsePkr };
