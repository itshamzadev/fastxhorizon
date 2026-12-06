'use strict';
/**
 * Build the catalog upgrade v35 plan (READ-ONLY against the database).
 *
 *   node scripts/catalog-upgrade/build-plan.js [--out=scripts/catalog-upgrade/out/plan-v35.json]
 *
 * Combines the current catalog, the image-inspection evidence and the curated
 * decisions into an explicit, reviewable JSON plan. The plan is applied by
 * migrate.js. New category ids are derived from their path, so building the
 * plan against production yields the same ids as locally.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ObjectId } = require('mongoose').mongo;
const { arg, connect } = require('./lib');
const { taxonomy } = require('./data/taxonomy');
const curation = require('./data/curation');
const inspection = require('./data/image-inspection.json');

const PLAN_VERSION = 'catalog-v35';
const deterministicId = (key) => new ObjectId(crypto.createHash('sha1').update(`${PLAN_VERSION}:${key}`).digest('hex').slice(0, 24));
const clean = (value) => String(value || '').replace(/\r\n/g, '\n').trim();
const titleCase = (value) => String(value || '').toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (m, p, c) => p + c.toUpperCase());

// Sentences that must never be copied into customer-facing copy: internal
// notes, unverifiable material/quality claims, generic marketing filler.
const BLOCKED_SENTENCE = /(^add (?:a|an|some)\b|^bring (?:a|an)\b|^make a\b|^show your|^less is more|^classic meets|symbol of|to your wrist|touch to your|supplier|claim|preserve|source information|is descriptive|genuine|\bpure\b|alloy|plated|free gift|gift box|durable|lightweight|comfortable|hypoallergenic|tarnish|perfect for|ideal for|suitable for|must-have|timeless|effortless|adds? (a touch of )?(elegance|sparkle|charm)|any outfit|every occasion|everyday use|daily wear)/i;

function sentences(text) {
  return clean(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

const fixArticles = (s) => s
  .replace(/\b(A|a)n ([^aeiouAEIOU\W])/g, '$1 $2')
  .replace(/\b(A|a) ([aeiouAEIOU])(?!ni|se|su)/g, '$1n $2')
  .replace(/\b(A|a)n (uni|use|usu)/gi, '$1 $2');
const HAS_VERB = /\b(features?|featuring|combines?|includes?|including|resembles?|is|are|has|have|sits|frames?|pairs?|pairing|forms?|decorate[sd]?|adorned|covered|set with|made|reflects?|creates?|arranged|spaced|with)\b/i;
// Strip generic marketing adjectives / lead-in clauses from reused sentences.
function deFluff(sentence) {
  // "Rich, regal and stunning, this X features…" -> "This X features…" (only comma-led lead-ins)
  let s = sentence.replace(/^(?:[\w'-]+(?:,|\s+and)?\s+){1,8}?(?:[\w'-]+),\s+(this|these)\s+/i, (m, w) => `${w.charAt(0).toUpperCase()}${w.slice(1).toLowerCase()} `);
  // Trailing styling clauses: ", creating a bold look for everyday outfits."
  s = s.replace(/,?\s*(?:creating|designed to|adding|giving|making it|symboli[sz]ing|for a (?:subtle|modern|classic|statement)|for an everyday|for everyday)[^.]*(?=\.)/i, '');
  s = s.replace(/\b(?:beautifully|elegantly|carefully) designed\s+/gi, '');
  s = s.replace(/\s+and an elegant design\b/gi, '').replace(/\s+beautifully\b/gi, '').replace(/\bchic\s+/gi, '');
  // Old product names inside reused sentences no longer match the new title.
  s = s.replace(/^This (?:[A-Z0-9][\w&'.-]*\s+|&\s+)+?Watch\b/, 'This watch');
  s = s.replace(/^This (?:[A-Z0-9][\w&'.-]*\s+|&\s+)+?(Bracelet|Necklace|Ring|Bangle|Set)\b/, (m, type) => `This ${type.toLowerCase()}`);
  s = s.replace(/^These (?:[A-Z0-9][\w&'.-]*\s+|&\s+)+?(Earrings|Bangles)\b/, (m, type) => `These ${type.toLowerCase()}`);
  s = s.replace(/\b(elegant|charming|stunning|gorgeous|beautiful|lovely|luxurious|graceful|delicate and feminine|feminine|sophisticated|stylish|romantic)\s+(?!design\b)/gi, '');
  s = fixArticles(s.replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim());
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (/^(This|These)\b/.test(s) && !HAS_VERB.test(s.replace(/^(This|These)\s+/, ''))) return '';
  return s;
}

function cleanSourceOverview(product) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const kept = sentences(product.longDescription || product.description)
    .filter((s) => !BLOCKED_SENTENCE.test(s))
    .filter((s) => norm(s) !== norm(product.name) && norm(s) !== norm(`${product.name}.`))
    .map(deFluff)
    .filter((s) => s.length >= 25 && !/^an? accessory\.?$/i.test(s));
  return kept.join(' ');
}

// "Gold-Tone Emerald Green Flower & Bow Vine Bracelet" ->
// "A gold-tone emerald green flower & bow vine bracelet"
function titleToPhrase(title) {
  const base = title.split(' – ')[0].replace(/\s*\((?:set of \d+|pair|\d-piece)\)/i, '');
  const words = base.split(' ').map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()));
  const phrase = words.join(' ');
  // Plural products ("… earrings", "… bangles", "… necklaces") take no article.
  if (/(earrings|bangles|necklaces|chains)$/i.test(base) || /\((?:set of \d+|pair)\)/i.test(title)) return phrase.charAt(0).toUpperCase() + phrase.slice(1);
  return fixArticles(`A ${phrase}`);
}

function finishOf(title) {
  const m = /^(?:Adjustable |Women's |XIMILI Women's )?(Rose Gold-Tone|Gold-Tone|Silver-Tone)/.exec(title) || /(Rose Gold-Tone|Gold-Tone|Silver-Tone)/.exec(title);
  return m ? m[1] : '';
}

function setPiecesFromTitle(title) {
  const tail = title.includes('–') ? title.split('–').slice(1).join('–') : title;
  const pieces = [];
  const add = (label, re) => { if (re.test(tail) || re.test(title)) pieces.push(label); };
  add('Necklace / choker', /necklace|choker|mala/i);
  add('Earrings', /earrings|jhumka|chandbali|chandelier/i);
  add('Bracelet', /bracelet/i);
  add('Ring', /\bring\b/i);
  add('Maang tikka', /maang tikka/i);
  add('Jhoomar', /jhoomar/i);
  return pieces;
}

function jewelleryContent(product, title, leafName, leafPath) {
  const finish = finishOf(title);
  const isSet = /sets?$/.test(leafPath) || /set/i.test(leafName);
  const sourceOverview = cleanSourceOverview(product);
  const design = title.replace(/^(Adjustable |Women's |XIMILI Women's )/, '').replace(/^(Rose Gold-Tone|Gold-Tone|Silver-Tone)\s+/, '').split(' – ')[0];
  const text = `${title} ${product.name} ${product.description || ''}`;
  const stoneText = /zircon/i.test(text) ? 'zircon-style decorative stones' : (/crystal|\bcz\b|stone/i.test(title) ? 'crystal-style decorative stones' : '');
  const synthesized = `${titleToPhrase(title)}${stoneText && !/stone|crystal/i.test(design) ? `, set with ${stoneText}` : ''}.`;
  const overview = sourceOverview || synthesized;
  const features = [];
  if (finish) features.push(`Finish: ${finish.toLowerCase()}`);
  features.push(`Design: ${design}`);
  if (/zircon/i.test(text)) features.push('Stones: zircon-style decorative stones');
  else if (/crystal|\bcz\b|stone|kundan/i.test(text)) features.push('Stones: crystal-style decorative stones');
  if (/pearl/i.test(title)) features.push('Pearl-style accents');
  if (/open[- ]?cuff|open ring|\bopen\b/i.test(title) && /ring/i.test(leafPath)) features.push('Open band design');
  if (/adjustable/i.test(text)) features.push('Adjustable fit');
  if (leafPath.endsWith('stud-earrings')) features.push('Style: stud earrings');
  if (leafPath.endsWith('hoop-earrings')) features.push('Style: hoop earrings');
  if (leafPath.endsWith('drop-earrings')) features.push('Style: drop / dangle earrings');
  const included = isSet ? setPiecesFromTitle(title) : [];
  const watch = leafPath.startsWith('watches');
  const lines = [overview, '', 'Key features', ...features.map((f) => `• ${f}`)];
  if (watch) lines.push(...['• Strap: gold-tone link bracelet', /quartz/i.test(text) ? '• Movement: quartz (as marked on the dial)' : null].filter(Boolean));
  if (included.length) lines.push('', "What's included", ...included.map((p) => `• ${p}`));
  lines.push('', 'Good to know');
  if (!watch) lines.push('• Fashion (artificial) jewellery. Stones are decorative and are not precious gemstones.', '• Exact metal composition is not specified.');
  if (watch && /boxes not included/i.test(JSON.stringify(product.__inspection || {}))) lines.push('• Packaging box is not included.');
  lines.push('• Shades may look slightly different from the photos depending on lighting and screen settings.');
  const short = (sourceOverview ? sentences(sourceOverview)[0] : synthesized).slice(0, 300);
  return { longDescription: lines.join('\n').slice(0, 5000), shortDescription: short, finish };
}

function clothingContent(product, group, colour, brandName, unstitched, multiColour) {
  const pieces = group.pieces;
  const kind = `${group.fabricTitle.toLowerCase()} ${pieces ? `${pieces}-piece ` : ''}${unstitched ? 'unstitched ' : ''}suit`;
  const colourText = multiColour ? `available in ${multiColour} colours (see options)` : `in ${colour.toLowerCase()}`;
  const overview = `${brandName ? `${brandName} ` : ''}${kind} ${colourText}${group.withTitle ? `, with ${group.withTitle.toLowerCase()}` : ''}.`;
  const lines = [overview.charAt(0).toUpperCase() + overview.slice(1), '', "What's included", ...group.includes.map((i) => `• ${i}`), '', 'Fabric', `• ${group.fabric}`, '', 'Good to know'];
  if (unstitched) lines.push('• Unstitched: the fabric is supplied uncut. Tailoring is not included.');
  if (!pieces) lines.push('• Items included are as listed above.');
  lines.push(multiColour ? '• Select your colour from the available options.' : '• Colour as pictured. Shades may vary slightly with lighting and screen settings.');
  return { longDescription: lines.join('\n'), shortDescription: overview.charAt(0).toUpperCase() + overview.slice(1) };
}

async function main() {
  const { client, db, target } = await connect();
  try {
    // Content must always be derived from the ORIGINAL (pre-migration) values,
    // otherwise rebuilding the plan after an apply would re-process already
    // rewritten copy. migrate.js stores the originals once in
    // catalogmigrationlogs; overlay them when present (no-op before the first apply).
    const logs = await db.collection('catalogmigrationlogs').find({ migration: PLAN_VERSION, kind: 'product', rolledBackAt: { $exists: false } }).toArray().catch(() => []);
    const originals = new Map(logs.map((entry) => [String(entry.refId), entry]));
    const products = (await db.collection('products').find({}).toArray()).map((doc) => {
      const entry = originals.get(String(doc._id));
      if (!entry) return doc;
      const original = { ...doc };
      for (const [key, value] of Object.entries(entry.before || {})) {
        if (key === 'updatedAt') continue;
        if (key.includes('.')) { const [a, b] = key.split('.'); original[a] = { ...(original[a] || {}), [b]: value }; } else original[key] = value;
      }
      for (const key of entry.absentBefore || []) if (!key.includes('.')) delete original[key];
      return original;
    });
    if (originals.size) console.error(`Using original pre-migration values for ${originals.size} products from catalogmigrationlogs.`);
    const categories = await db.collection('categories').find({}).toArray();
    const byId = new Map(products.map((p) => [String(p._id), p]));
    const inspectionByIdx = new Map(inspection.products.map((row) => [row.sheetIndex, row]));
    const problems = [];

    // ---------- categories ----------
    const catPlan = [];
    const pathToId = new Map();
    for (const node of taxonomy) {
      const legacy = node.legacy ? categories.find((c) => c.slug === node.legacy.slug && (c.parentSlug || null) === node.legacy.parentSlug) : null;
      const already = categories.find((c) => c.path === node.path);
      const existing = legacy || already;
      if (node.legacy && !existing) problems.push(`Legacy category ${node.legacy.slug} not found`);
      const id = existing ? existing._id : deterministicId(`category:${node.path}`);
      pathToId.set(node.path, id);
      catPlan.push({ path: node.path, op: existing ? 'update' : 'create', _id: String(id), name: existing ? existing.name : node.name, slug: node.path.split('/').pop(), description: node.description, sortOrder: node.sortOrder, filters: node.filters, before: existing ? { name: existing.name, slug: existing.slug, parentSlug: existing.parentSlug || null, path: existing.path || null } : null });
    }
    const leafInfo = (leafPath) => {
      const parts = leafPath.split('/');
      const chain = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
      const nodes = chain.map((p) => catPlan.find((c) => c.path === p));
      if (nodes.some((n) => !n)) throw new Error(`Unknown category path ${leafPath}`);
      return { categoryId: String(pathToId.get(leafPath)), category: nodes[0].name, subcategory: nodes[1] ? nodes[1].name : '', categoryPath: nodes.map((n) => n.name), categoryKeys: chain, leafName: nodes[nodes.length - 1].name };
    };

    // ---------- products ----------
    const productPlan = [];
    const earringLeaf = new Map(Object.entries(curation.earringTypes).flatMap(([slug, list]) => list.map((idx) => [idx, `jewellery/earrings/${slug}`])));
    for (const row of inspection.products) {
      const product = byId.get(row.productId);
      if (!product) { problems.push(`Product ${row.productId} (#${row.sheetIndex}) not found`); continue; }
      if (clean(product.name) !== clean(row.name) && clean(product.sourceTitle) !== clean(row.name)) { problems.push(`#${row.sheetIndex} name drift: "${product.name}" != "${row.name}"`); continue; }
      const reasons = [];
      const originalName = product.sourceTitle || product.name;
      let title; let leafPath; let content; const specs = (product.specifications || []).map((s) => ({ ...s }));
      const setSpec = (key, label, value, order) => {
        if (!value) return;
        const i = specs.findIndex((s) => s.key === key);
        const spec = { key, label, value, type: 'text', unit: '', public: true, order };
        if (i >= 0) specs[i] = { ...specs[i], label, value }; else specs.push(spec);
      };

      if (product.category === 'Clothing') {
        const desc = clean(product.description);
        const groups = curation.clothingGroups.filter((g) => desc.startsWith(g.match));
        if (groups.length !== 1) { problems.push(`#${row.sheetIndex} clothing group match count ${groups.length}`); continue; }
        const group = groups[0];
        const multiColour = (product.variants || []).filter((v) => v.enabled !== false).length > 1 ? (product.variants || []).length : 0;
        const colour = multiColour ? '' : row.colour;
        const mismatch = curation.clothingImageMismatch.includes(row.sheetIndex);
        const unstitched = group.unstitched === true && !mismatch;
        const brandName = curation.brandDisplay[product.brand] ?? product.brand ?? '';
        leafPath = unstitched ? 'clothing/women/suits/unstitched-suits' : 'clothing/women/suits';
        const piecesLabel = group.pieces ? `${group.pieces}-Piece ` : '';
        title = `${brandName ? `${brandName} ` : ''}${group.fabricTitle} ${piecesLabel}${unstitched ? 'Unstitched ' : ''}Suit${group.withTitle ? ` with ${group.withTitle}` : ''} – ${multiColour ? `${multiColour} Colours` : colour}`;
        content = clothingContent(product, group, colour || '', brandName, unstitched, multiColour);
        setSpec('fabric', 'Fabric', group.fabric, 0);
        if (group.pieces) setSpec('pieces', 'Pieces', `${group.pieces}-Piece`, 1);
        if (unstitched) setSpec('stitching', 'Stitching', 'Unstitched', 2);
        if (!multiColour && colour) setSpec('colour', 'Colour', colour, 3);
        if (mismatch) reasons.push('Image shows a stitched long dress, but the supplier description lists unstitched shirt + trouser fabric. Confirm the correct photo or listing, then assign Unstitched Suits if appropriate.');
        if (group.unstitched === null) reasons.push('Supplier text does not state whether this suit is stitched or unstitched. Confirm, then move it to "Unstitched Suits" if applicable.');
        if (!group.pieces) reasons.push('Piece count (trouser included or not) is not stated by the supplier.');
        if (product.brand === 'RIMJHIN') reasons.push('Brand value "RIMJHIN" looks like a typo; the product image is branded "RIMJHIM". Correct it in the Stock Manager.');
        if (product.brand === 'PASHMINA') reasons.push('Brand value "PASHMINA" is the collection name ("Pashmina Wool"); images are branded FASTXHORIZON Apparel. Correct the brand in the Stock Manager.');
      } else {
        title = curation.jewelleryTitles[row.sheetIndex];
        if (!title) { problems.push(`#${row.sheetIndex} has no curated title`); continue; }
        if (product.category === 'Watches') leafPath = 'watches/women-s-watches';
        else if (product.subcategory === 'Earrings') leafPath = earringLeaf.get(row.sheetIndex);
        else if (product.subcategory === 'Bridal Sets') leafPath = 'jewellery/jewellery-sets/bridal-sets';
        else if (product.subcategory === 'Necklace & Bracelet Sets') leafPath = 'jewellery/jewellery-sets/necklace-bracelet-sets';
        else leafPath = taxonomy.find((node) => node.path.split('/').length === 2 && node.path.startsWith('jewellery/') && node.name === product.subcategory)?.path;
        if (!leafPath) { problems.push(`#${row.sheetIndex} no leaf for ${product.subcategory}`); continue; }
        const info = leafInfo(leafPath);
        product.__inspection = row;
        content = jewelleryContent(product, title, info.leafName, leafPath);
        if (content.finish) setSpec('finish', 'Finish', content.finish, 0);
        if (row.verdict && row.verdict.startsWith('FLAG')) reasons.push(`Image inspection: ${row.verdict.replace('FLAG-', '').toLowerCase()} – ${row.note}`);
        if (row.verdict === 'OK-CHECK' || row.verdict === 'OK-SIMILAR') reasons.push(`Image inspection: ${row.note}`);
        if (curation.titleImageConflicts.includes(row.sheetIndex)) reasons.push('Photo and title describe different designs; title kept close to the supplier title. Confirm which is correct.');
      }

      // Generic data-quality checks.
      const variants = product.variants || [];
      if (variants.length && variants.every((v) => Number(v.price) !== Number(product.price))) reasons.push(`Listing price Rs ${product.price} differs from every variant price (${[...new Set(variants.map((v) => v.price))].join(', ')}). Customers see the listing price first.`);
      if (product.compareAtPrice != null && Number(product.compareAtPrice) <= Number(product.price)) reasons.push(`Compare-at price (${product.compareAtPrice}) is not higher than the selling price (${product.price}); no discount will be shown.`);
      if (variants.some((v) => v.compareAtPrice === 0)) reasons.push('A variant has compare-at price 0.');
      const variantStock = variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
      if (product.inventoryMode === 'NUMERIC' && variants.length && variantStock !== Number(product.stock)) reasons.push(`Product stock (${product.stock}) does not match the total variant stock (${variantStock}). Checkout uses the product stock, so the storefront treats this item as ${Number(product.stock) > 0 ? 'in stock' : 'out of stock'}. Reconcile the stock in the Stock Manager.`);
      if (product.inventoryMode === 'NUMERIC' && ((product.stock > 0 && product.availabilityStatus === 'OUT_OF_STOCK') || (product.stock <= 0 && product.availabilityStatus === 'IN_STOCK'))) reasons.push(`Stock (${product.stock}) contradicts availability status (${product.availabilityStatus}). The storefront uses the stock number.`);

      const info = leafInfo(leafPath);
      const tags = [...new Set([...(product.tags || []), ...info.categoryPath, product.brand, content.finish, ...specs.filter((s) => ['fabric', 'colour', 'pieces', 'stitching'].includes(s.key)).map((s) => s.value), 'women']
        .filter(Boolean).map((t) => String(t).toLowerCase().trim()).filter(Boolean))].slice(0, 20);
      const set = {
        name: title,
        shortDescription: content.shortDescription.slice(0, 300),
        longDescription: content.longDescription.slice(0, 5000),
        tags,
        'seo.title': `${title} | FASTXHORIZON`.length <= 160 ? `${title} | FASTXHORIZON` : title.slice(0, 160),
        'seo.description': content.shortDescription.slice(0, 320),
        specifications: specs,
        category: info.category,
        subcategory: info.subcategory,
        categoryPath: info.categoryPath,
        categoryId: info.categoryId,
        categoryKeys: info.categoryKeys,
        catalogReview: { status: reasons.length ? 'needs_review' : 'ok', reasons },
      };
      // Jewellery `description` held leaked internal notes; replace it with
      // clean customer copy. Clothing `description` is the Stock Manager's
      // supplier text and is left untouched (it is re-synced from there).
      if (product.category !== 'Clothing') set.description = content.shortDescription.slice(0, 5000);
      const stockManaged = /^FXH_STOCK_MANAGER/.test(String(product.supplierKey || '')) || /STOCK_MANAGER/.test(String(product.sourceFormat || ''));
      if (stockManaged) set.contentLocks = ['name'];
      if (!product.sourceTitle) set.sourceTitle = originalName;
      productPlan.push({ _id: row.productId, sheetIndex: row.sheetIndex, stockManaged, guard: { name: originalName, description: product.description }, before: { name: product.name, category: product.category, subcategory: product.subcategory || '', categoryPath: product.categoryPath || [] }, set });
    }

    // Make duplicate titles unique with a short design reference.
    const counts = new Map();
    productPlan.forEach((p) => counts.set(p.set.name, (counts.get(p.set.name) || 0) + 1));
    for (const p of productPlan) {
      if (counts.get(p.set.name) > 1) {
        const sku = String(byId.get(p._id).sku || p._id.slice(-6)).split('-').pop();
        p.set.name = `${p.set.name} (Design ${sku})`;
        p.set['seo.title'] = `${p.set.name} | FASTXHORIZON`.slice(0, 160);
      }
    }
    const finalDupes = productPlan.length - new Set(productPlan.map((p) => p.set.name)).size;
    if (finalDupes) problems.push(`${finalDupes} duplicate titles remain`);
    if (productPlan.length !== products.length) problems.push(`Plan covers ${productPlan.length} of ${products.length} products`);

    const plan = {
      version: PLAN_VERSION,
      generatedAt: new Date().toISOString(),
      source: target.display,
      counts: { products: products.length, planned: productPlan.length, categoriesBefore: categories.length, categoriesAfter: catPlan.length, needsReview: productPlan.filter((p) => p.set.catalogReview.status === 'needs_review').length },
      problems,
      categories: catPlan,
      products: productPlan,
    };
    const out = path.resolve(String(arg('out', path.join(__dirname, 'out', 'plan-v35.json'))));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(plan, null, 1));
    console.log(JSON.stringify({ out, ...plan.counts, problems }, null, 2));
    if (problems.length) process.exitCode = 2;
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
