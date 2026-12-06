# Catalog Audit — 348 Products (Catalog Upgrade v35)

**Date:** 21 November 2026 · **Database:** local `fastxhorizon_working` (restored from production `fastxhorizon_production`, MongoDB 7.0.45 → local 8.3.4)

## Summary

| Measure | Result |
|---|---|
| Products before / after | **348 / 348** (all 348 original `_id`s present, none added or removed) |
| Categories before / after | 12 / 18 (12 preserved with the same `_id`, 6 added) |
| Products reviewed | 348 (every record, every field listed below) |
| Product images inspected visually | **353 of 353** (348 primary images + 5 extra gallery images) |
| Products improved (title, copy, category, tags, SEO, specifications) | **348** |
| Titles changed | 342 (6 kept unchanged or near-unchanged because the photo contradicts them) |
| Category assignment changed (deeper or regrouped) | 184 |
| Products flagged for manual review | **96** (stored on each product as `catalogReview`, shown in the admin panel) |
| Duplicate titles | 131 products in 14 identical-title groups → **0** |
| Internal notes / "the supplier describes…" text visible to customers | 5 products → **0** |
| Unverifiable claims in titles/copy ("Gold-Plated", "Free Gift Box", "genuine", "pure", "durable alloy") | removed |

Orders (4), payment submissions (4), customers (1), administrators (1) and all audit records were not modified.

## How the audit was done

1. **Automated field audit** of every product: name, description, short/long description, category/subcategory/path, SKU, slug, brand, price, compare-at price, stock, inventory mode and availability, images, variants and options, specifications, attributes, tags, SEO and shipping fields.
2. **Visual inspection** of every product image. Images were rendered into labelled contact sheets (12 products per sheet, 380 px tiles) and each was viewed; the two multi-image products had their 7 gallery images viewed separately. Observations are stored per product ID in `backend/scripts/catalog-upgrade/data/image-inspection.json`.
3. **Cross-check** of each image against the title, description, category and attributes.

**Limits of the image inspection:** colours, finish (gold/silver/rose-gold tone), motifs, visible pieces and printed text were read from the photo. Materials, metal composition, fabric weight, dimensions and authenticity **cannot** be determined from a photo and were not inferred. Tile size was sufficient for colour, motif and image text; fine detail (e.g. small dial text) was not relied on.

## Catalog composition

| Segment | Products | Source | Notes |
|---|---|---|---|
| Clothing — women's suits | 138 | Stock Manager (`FXH_STOCK_MANAGER_V3/V4`, BinNoor Fab) | 20 brands; fabrics Dhanak, Khaddar, Karandi, Shamray, Wool |
| Jewellery | 207 | ARTO Mall imports | Rings 52, Bracelets 45, Earrings 39, Jewellery Sets 38, Necklaces 18, Bangles 8, Bridal Sets 6, Necklace & Bracelet Sets 1 |
| Watches | 3 | ARTO Mall | Women's bracelet watches |

## Findings

### Titles and copy
- **Duplicate titles:** 45 products were all called "Rupas Khaddar", 20 "BinNoor Fab SHAMRAY", 10 each "PASHMINA WOOL", "Almirah by AU Khaddar", "ORIENT's by AU DHANAK", and so on. Each is a different design. They now carry fabric, piece count and the **colour verified from the photo**, plus a design reference where colours collide (e.g. "Rupas Digital Print Khaddar 2-Piece Unstitched Suit – Royal Blue (Design 0255)").
- **Thin descriptions:** 138 clothing products had no short description. 58 jewellery descriptions only repeated the title.
- **Keyword stuffing and filler:** e.g. "Golden Black Blossom Flower Vine Bracelet – Statement Black Zircon Flower Bracelet for Women". "Elegant" opened about 40 titles. "Jewelry" and "Jewellery" were mixed.
- **Leaked internal text (customer-visible):** "Preserve the supplier finishing claim only to the extent supported by actual source information.", "The red appearance is descriptive and does not claim genuine rubies.", and three "The supplier describes…" sentences. All removed.
- **Unverifiable claims:** "Gold-Plated" changed to "Gold-Tone"; "with Free Gift Box" removed; "genuine", "pure", "durable alloy", "lightweight" and "comfortable" sentences dropped.
- **Supplier abbreviations / typos** (DHANAL, DTED, DUPPATTA, EMB, BAZU, PALLO) are written out in the new copy. The Stock Manager's own description field is left untouched (see "Ownership" below).

### Categories
- 138 clothing products sat directly in "Clothing" with an empty subcategory (shown as a blank chip on the Shop page).
- The hierarchy supported only two levels.
- Earrings (39) mixed studs, hoops and drops in one list.

### Data quality flags (not changed — flagged for a decision)
| Issue | Products |
|---|---|
| Listing price differs from every variant price (e.g. listing Rs 5,000, variants Rs 5,500) | 36 |
| Supplier text does not state stitched/unstitched | 34 |
| Rupas photos show a stitched long dress but the description lists unstitched fabric lengths | 20 |
| Piece count (trouser included?) not stated | 17 |
| Brand value "PASHMINA" is the collection name (images say FASTXHORIZON Apparel) | 10 |
| **Product stock 0 but variant stock 1** (sold online; the checkout decrements only product stock) | 6 |
| Brand typo "RIMJHIN" (images say RIMJHIM) | 5 |
| Supplier watermark in the photo (ARTOMALL.COM, "Arto" box, AURELIA DESIGN, XUPING) | 6 |
| Photo and title describe different designs | 6 |
| Possible trademark/logo issue (interlocking double-C / "CD" logos) | 4 |
| Photo shows extra or fewer pieces than the title | 4 |
| Identical photo on two listings (likely duplicate) | 2 |
| Very similar designs, possible duplicate listing | 3 |
| Compare-at price not higher than the selling price | 2 |
| Stock contradicts availability status | 2 |

The full per-product list is visible in **Admin → Products → product → "Catalog review"**, and can be queried with `{ "catalogReview.status": "needs_review" }`.

### Ownership of fields (important for future edits)
The 138 clothing products are owned by the **Stock Manager**, which overwrites `name`, `description`, `brand` and `category` on every sync. To keep the curated titles:
- the curated title is protected with `contentLocks: ["name"]`;
- the latest Stock Manager title is still recorded in `sourceTitle`;
- improved copy lives in `shortDescription` / `longDescription`, which the Stock Manager does not touch.

Brand typos and prices must be corrected **in the Stock Manager**, not on the website.

## Artefacts
- Evidence: `backend/scripts/catalog-upgrade/data/image-inspection.json`
- Curated decisions: `backend/scripts/catalog-upgrade/data/curation.js`, `data/taxonomy.js`
- Reviewable plan (every product's before/after): `backend/scripts/catalog-upgrade/out/plan-v35.json`
