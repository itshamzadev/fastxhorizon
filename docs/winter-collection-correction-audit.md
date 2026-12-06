# New Winter Collection — Correction Audit (Phase A)

**Date:** 2026-11-22 · **Database:** local `fastxhorizon_working` only · **Status: Phase B APPLIED locally** after owner approval ("approve – separate"). Results are in [section 11](#11-phase-b-results-applied-2026-11-22). Production is untouched; nothing was deployed or pushed.

## 1. Current state, verified before the audit

| | Count |
|---|---|
| Products in database | 368 |
| Winter Collection products (supplierKey `FXH_WINTER_COLLECTION_2026:*`) | 20 |
| Winter Collection colour variants | 34 |
| Original (non-winter) products | 348, byte-identical to the 2026-11-22 03:14 pre-import backup |
| Product requests referencing winter products | 0 |
| Orders | 4 (none reference winter products) |

### Backup taken for this task (verified)

`E:\FXH GIT RECOVERY\fxh-backups\fastxhorizon_working-2026-11-22T03-59-53-749Z`

- Full logical backup of all 28 collections. `verify-backup` reports `ok: true` (every collection is byte-identical to the live DB).
- `product-ids.json`: all 368 product ids.
- `winter-products-before.ejson`: the 20 winter products exactly as they are now.
- `winter-media.tar`: the 90 winter media files (45 public WebP and 45 original PNG).
- `winter-source-snapshot.tar` and `details-sha256.txt`: the corrected source folder exactly as audited.

## 2. Source files re-read

The audit was rebuilt from the files on disk. The previous parse results, manifest and curation were used only for comparison.

| | |
|---|---|
| Folders scanned | 15 |
| Details.txt files processed | 15 (all UTF-8, CRLF). None empty now (previously 2 were empty) |
| Images found | 59 PNG |
| Images matched to a Details.txt | **59** (previously 45) |
| Unreferenced or missing images | 0 |
| Image files changed since the import | 0. All 45 imported images are byte-identical (SHA-256), and the 14 others were never imported |

### What changed in the source files

A line-by-line comparison with the text used for the first import shows **5 files changed and 10 unchanged.**

| Folder | Before (first import) | Now (corrected) |
|---|---|---|
| `IS Dhanak` | Details.txt **empty**. Its 3 images were described by `MariaB/Details.txt` | Describes its own 3 images: I.S **Rimal**, Rs 6,500 / 19,900, 3 colours. The data matches what was imported, except one wording change and no "Season" line |
| `MariaB` | Described the **IS Dhanak (Rimal)** images. Its own 6 images had **no data** and were skipped | Describes its own 6 images: **Maria.B. D-107**, Crystals from Pearls, **Rs 6,500 / 35,990**, 6 colours. **New product** |
| `MariaB 4` | D-114, with Olive listed twice | Same D-114 data, duplicate Olive removed. **No change to the product** |
| `Ranjni 2` | Details.txt **empty**. Its 5 images were described by `RJNI/Details.txt` | Describes its own 5 images: Ranjhni **Dhanak Jacquard**, Rs 5,400 / 9,900. Same specs, new colour order, stitching worded "Ready to Stitch Shirt", no "Season" line |
| `RJNI` | Described the **Ranjni 2 (Jacquard)** images. Its own 8 images had **no data** and were skipped | Describes its own 8 images: Ranjhni **Dhanak Embroidered Collection**, **Rs 6,700 / 13,060**, 8 colours. **New products** |
| other 10 folders | — | unchanged, word for word |

So the two misplaced files have been fixed, both empty files are filled in, and the 14 images that had no details now have them.

## 3. What was wrong in the database

The previous import used the misplaced files, but those files carried the right data for the images they named, so **no existing product had a wrong title, brand, price, colour, image or category.** Re-checking all 20 against the corrected files:

| Classification | Count | Products |
|---|---|---|
| **Correct**: no change | **18** | all except the two below |
| **Incorrect**: update in place | **2** | FXH-FXH-WC-0004 Rimal, FXH-FXH-WC-0012 Dhanak Jacquard (details below) |
| **Missing**: insert | **9** | D-107 (1 product, 6 colours) + RJNI (8 products) |
| **Duplicate** | 0 | — |
| **Ambiguous** | 0 in the data. 1 grouping decision for RJNI (section 6) | — |

For all 18 correct products the title, brand, prices, description, specifications, tags, colour variants, colour→image mapping, gallery and category match the corrected files exactly.

### FXH-FXH-WC-0004 · Imrozia Serene Rimal Embroidered Dhanak 3-Piece Suit · `_id 6b025fd499d7b5481d2054e0`

| Field | Existing | Corrected |
|---|---|---|
| Description bullet | "Neckline Handwork Embroidered Patch" | "Neckline Handwork **Emb** Patch" (wording in the corrected file) |
| Specification "Season: Winter" | present | **removed**: the corrected file has no Season line |
| Title, brand, prices, colours, images, category | — | unchanged |

### FXH-FXH-WC-0012 · Ranjhni Dhanak Jacquard Embroidered 3-Piece Unstitched Suit · `_id 6b025fd499d7b5481d2054f6`

| Field | Existing | Corrected |
|---|---|---|
| Colour order | Black & Gold, Crimson, Emerald, Black, Brown | **Crimson, Brown, Black & Gold, Black, Emerald** (file order) |
| Main image | `FastXHorizon Black-Gold Embroidery Collection.png` | **`Crimson Embroidered Salwar Kameez Ad.png`** (first listed) |
| Short/long description | "…5 colours: Black & Gold, Crimson, Emerald, Black, Brown." | same sentence in the new order |
| Specification "Season: Winter" | present | **removed**: no Season line in the corrected file |
| `sourceTitle` (internal) | supplied names in the old order | supplied names in the new order |
| Title, brand, prices, category (Unstitched Suits), stitching | — | unchanged |
| Colour → image → variant SKU | — | **unchanged for every colour.** Only the order changes. Variant `_id`s and SKUs are kept (Crimson stays `-02`, and so on) |

## 4. Missing products (proposed inserts)

All are `active`, PKR, with stock 0 (out of stock, "Request This Product" enabled), tagged and specified as **New Winter Collection**. No conflicts:

- no SKU, slug, title or supplier-key collision;
- no same brand + design code (D-107 is distinct from D-105, D-114 and D-602);
- no image fingerprint match (exact or near) against the 377 existing product images.

| SKU | Title | Brand | Price | Original | Colours → image | Category |
|---|---|---|---|---|---|---|
| FXH-FXH-WC-0021 | Maria.B. Crystals from Pearls D-107 Embroidered Dhanak Suit | Maria.B. | 6,500 | 35,990 | Burgundy → `Burgundy Embroidered Suit Showcase.png`; Champagne → `Elegant Champagne Embroidered Ensemble.png`; Rose → `Elegant Rose Embroidered Ensemble.png`; Emerald → `Emerald Embroidered Elegance.png`; Teal → `FastXHorizon Teal Embroidery Collection.png`; Purple → `Purple Embroidered Elegance Catalog.png` | Suits |
| FXH-FXH-WC-0022 | Ranjhni Embroidered Dhanak 3-Piece Suit – Black | Ranjhni | 6,700 | 13,060 | `RJNI/Embroidered Black Kurta Yacht Editorial.png` | Suits |
| FXH-FXH-WC-0023 | … – Ivory | Ranjhni | 6,700 | 13,060 | `RJNI/FastXHorizon Ivory Embroidered Ensemble.png` | Suits |
| FXH-FXH-WC-0024 | … – Pastel Pink | Ranjhni | 6,700 | 13,060 | `RJNI/FastXHorizon Pastel Pink Embroidered Suit.png` | Suits |
| FXH-FXH-WC-0025 | … – Teal | Ranjhni | 6,700 | 13,060 | `RJNI/FastXHorizon Teal Embroidery Collection.png` | Suits |
| FXH-FXH-WC-0026 | … – Maroon | Ranjhni | 6,700 | 13,060 | `RJNI/Maroon Embroidery by the Sea.png` | Suits |
| FXH-FXH-WC-0027 | … – Mint Green | Ranjhni | 6,700 | 13,060 | `RJNI/Mint Green Embroidered Suit Showcase.png` | Suits |
| FXH-FXH-WC-0028 | … – Olive | Ranjhni | 6,700 | 13,060 | `RJNI/Olive Embroidery at Sunset.png` | Suits |
| FXH-FXH-WC-0029 | … – Rust | Ranjhni | 6,700 | 13,060 | `RJNI/Rust Embroidered Three-Piece Suit Ad.png` | Suits |

- **D-107 is one product with 6 colours.** The file says "All six products belong to the same D-107 design" and "Use one parent product with six color variants". Its pieces are "Not confirmed", so the title says "Suit", not "3-Piece".
- **RJNI is proposed as 8 separate products** (see the decision in section 6). The file gives "Number of Pieces: 3", "Season: Winter", and fabric Dhanak for shirt, shawl and trouser.
- The title "Ranjhni Embroidered Dhanak 3-Piece Suit" is close to the existing "Ranjhni **Handwork** Embroidered Dhanak 3-Piece Suit", but they are different collections, prices (6,700 vs 6,500) and images.

## 5. Proposed totals after Phase B

| | Now | After (RJNI as 8 products, default) | After (RJNI as 1 product, 8 colours) |
|---|---|---|---|
| Winter Collection products | 20 | **29** | 22 |
| Winter Collection colour variants | 34 | **40** | 48 |
| Total products | 368 | **377** (348 + 29) | 370 |
| Products updated in place | — | 2 | 2 |
| New media files | — | 28 (14 WebP + 14 originals, ~41 MB) | same |
| Category changes | — | none (the Collection filter already exists) | none |

## 6. Decisions and confirmations needed

**Needed before Phase B:**

1. **RJNI grouping.** The file says "Colors vary between the products", "Minor embroidery differences should be preserved" and "Do not claim every embroidery design is identical unless verified". Visually the eight images share the layout with small embroidery differences.
   - **Default: 8 separate products.** This follows the file's caution, like the Ranjhni Handwork set.
   - Alternative: 1 product with 8 colours (`WINTER_RJNI_MODE=variants`).

**Can be confirmed later. The default leaves things as they are or does not invent anything:**

2. **"Advertise % OFF only if it is a genuine reference price."** The corrected D-107, D-114, Jacquard and RJNI files add this note. All winter products currently show the label price struck through with a % OFF badge (same as before).
   - Default: **keep** the compare-at prices.
   - If the label prices are not genuine previous selling prices, I can remove the compare-at price on those products (or all) so no discount is shown.
3. **Jacquard stitching.** The file now says "Ready to Stitch Shirt" (previously "Unstitched / Ready to Stitch Shirt"). Ready-to-stitch means unstitched fabric, so the product stays in **Unstitched Suits** with "Stitching: Unstitched". Please confirm.
4. **RJNI "Panels Stitched Ready Shirt".** It's unclear whether the shirt is stitched, so no stitching value or Unstitched category is set; these go under Suits.
5. **Season removed** for Rimal and Jacquard, because their corrected files no longer say "Season: Winter". They remain in the New Winter Collection.
6. **Still unconfirmed in the source files** (flagged on each product as before):
   - stock quantities for all products;
   - number of pieces and trouser for D-105, D-107, D-114 and D-602;
   - Mushq second colour ("Black" from the filename and photo);
   - design code 366-RST applies to Ranjhni Handwork Rust only.
7. **Visual notes. Text kept; no change proposed:**
   - Lumina "Rose Red" photographs as magenta/fuchsia.
   - Zehraab "Burgundy" photographs as red.
   - Every image matches its filename's colour, and no gallery mixes designs.
8. **IS Dhanak filenames are written without ".png", and one is truncated** ("…Fashion Sho..."). Each resolves to exactly one file, so this is not a blocker. Correcting the text at the source would remove the warning.

## 7. Image verification

- All 59 images were inspected visually (contact sheets per folder). Each image shows one design in the colour its filename names. No mixed designs, and no image is assigned to the wrong product or colour.
- Existing products keep their media URLs (content-addressed `/media/products/<sha256>.webp`). All 45 still resolve and match their originals by SHA-256.
- The 14 new images get new files the same way. They are never overwritten, and identical files are never duplicated.
- No image is a duplicate of any existing catalogue image (perceptual hash, distance ≤ 6).

## 8. Importer changes (in `backend/scripts/winter-collection/`)

| Change | Why |
|---|---|
| `parse-details.js` accepts image entries without an extension and truncated ones (`…`); reads `**Note:**` lines | corrected IS Dhanak file format |
| `import.js` resolves listed names exactly, then by adding the extension, then by a *unique* prefix for truncated names, and reports each resolution | the same |
| `curation.js` updated: every folder now describes its own images; D-107 and RJNI sources added (SKUs from `0021`) | corrected files |
| New `--mode=diff` (read-only) and `--mode=correct` (apply) in `corrections.js` | in-place correction |
| `correct` updates only importer-managed fields. It keeps `_id`, SKU, slug, createdAt, status and stock. It matches variants by colour so variant `_id`/SKU/stock (which orders and requests reference) are kept. It never deletes a removed colour (reports it as ambiguous instead). It uses an optimistic `updatedAt` guard and records before-values in the run ledger | identity preservation and reversibility |
| `rollback.js` reverses correction runs (restores each field's previous value, deletes inserted products, optional media removal) | reversibility |
| `verify` checks that non-winter products are byte-identical, and that winter products keep identity, stock and variant ids | post-apply checks |
| Same-design duplicate check now uses the design code when there is one (several Maria.B. codes share "Crystals from Pearls") | avoids a false block on D-107 |
| `import` and `correct` exit with "nothing to do" when everything matches | idempotent re-runs |
| Unit tests: 11 (parser, filename handling, variant identity, removed-colour detection) | — |

## 9. Dry-run and rehearsal evidence

- **Dry run on the working DB** (`out/correction-diff-2026-11-22T04-07-57-349Z.json`): 18 correct, 2 to update, 9 to insert, 0 blocking issues, schema validation passed. Nothing was written.
- **Full rehearsal on the scratch DB `fastxhorizon_wc_rehearsal`**, a copy of the current working products/categories:
  - `correct` → 2 updated, 9 inserted, 368 → 377.
  - Jacquard variant `_id`s and SKUs are identical before and after.
  - `verify`: 348 originals byte-identical; winter identity OK; 348 + 29 = 377; no duplicate SKUs or slugs; all media present.
  - Second `correct`: "Nothing to correct". `import` rerun: "Nothing to import".
  - `rollback --apply --remove-media` restored products and categories **byte-identical** to the backup.
- **The working DB was verified unchanged** after all of this (`verify-backup` ok, 368 products).

## 10. Phase B: what will run after approval

```bash
cd backend
node scripts/catalog-upgrade/backup.js && node scripts/catalog-upgrade/verify-backup.js --from=<newBackup>
node scripts/winter-collection/import.js --mode=diff                       # re-confirm the plan
node scripts/winter-collection/import.js --mode=correct --backup=<newBackup>
node scripts/winter-collection/import.js --mode=verify  --backup=<newBackup>
node scripts/winter-collection/media-manifest.js                            # regenerate the VPS media manifest (59 images)
# then: storefront/admin/API checks, backend + frontend tests, builds, report update
# undo: node scripts/winter-collection/rollback.js --apply --remove-media
```

For the "one product with 8 colours" option, prefix the commands with `WINTER_RJNI_MODE=variants`.

## 11. Phase B results (applied 2026-11-22)

Owner decision: **RJNI as 8 separate products.** Defaults kept for the other confirmations: compare-at prices kept, Jacquard stays Unstitched, RJNI has no stitching label, Season removed where the corrected file has none.

| Step | Result |
|---|---|
| Pre-apply backup | `E:\FXH GIT RECOVERY\fxh-backups\fastxhorizon_working-2026-11-22T04-18-34-938Z` (verified identical to the live DB) |
| Diff re-confirmed before apply | 18 correct, 2 to update, 9 to insert, 0 blocking. Same as the Phase A dry run |
| Apply (`--mode=correct`) | run `6b026d335c5d4ca551a31bc2`: **2 updated in place, 9 inserted, 0 failed** |
| Product count | **368 → 377** = 348 originals + 29 Winter Collection ✅ |
| Winter colour variants | **40** (34 + 6 for D-107) |
| Original 348 products | byte-identical to the backup ✅ |
| Existing winter products | `_id`, SKU, slug, stock, createdAt and every variant `_id`/SKU/stock preserved ✅ |
| Orders, users, admins, payments, refunds, requests, reviews, offline sales, inventory transactions | identical to the backup ✅ |
| Duplicate SKUs / slugs | none ✅ |
| Idempotency | a second `correct` reports "Nothing to correct"; `import` reports "Nothing to import" ✅ |
| Colour → image mapping | all **59** colour/image pairs trace (by SHA-256) to the right source file and colour; no product mixes folders; each main image is in its gallery ✅ |
| Image URLs | 59/59 return HTTP 200 ✅ |
| Media manifest | regenerated: 29 products, 59 images, 118 files (WebP + originals), 175.6 MB, problems: none |

### Storefront / API checks (localhost:5000)

- `/api/products`: total **377**. Collection filter `f_collection=New Winter Collection`: **29**. Collection facet: New Winter Collection (29). Brand facet Ranjhni: 13.
- Search: "D-107" → D-107 suit. "ranjhni embroidered" → 13 Ranjhni products, the 8 new ones first. "pastel pink" → the RJNI Pastel Pink suit.
- Jacquard product page: colours Crimson, Brown, Black & Gold, Black, Emerald with their original variant SKUs (-02, -05, -01, -04, -03). Main image is Crimson. No Season spec.
- D-107 product page: Rs 6,500 / 35,990, 6 colours, Out of Stock, breadcrumb Clothing › Women › Suits. Related products: D-602, D-105, D-114 and other Maria.B.
- "Request This Product", tested on a scratch copy so no test requests were written to the working DB: D-107 Champagne → 201, snapshot "Color: Champagne", SKU `FXH-FXH-WC-0021-02`. RJNI Pastel Pink → 201. Jacquard Crimson (a corrected product) → 201, snapshot SKU `FXH-FXH-WC-0012-02`, unchanged.

### Tests and builds

| Check | Result |
|---|---|
| Backend tests (`jest --runInBand`) | **101 passed, 5 skipped, 0 failed** (includes 11 winter-collection tests) |
| Frontend tests | 60/61. The only failure is the known flaky `Login.test.js`, which passes 5/5 alone. Its files are untouched |
| Frontend production build | ✅ (one warning: existing duplicate `variantId` key in `Checkout.jsx`, not related) |
| Admin tests / build | ✅ 31/31, build succeeded |

### Still open for manual review (flagged on the products, nothing invented)

- Stock quantities for all 29 products (all out of stock with "Request This Product").
- Number of pieces and trouser for D-105, D-107, D-114 and D-602.
- Whether the label prices are genuine reference prices (the files advise showing % OFF only if they are). Compare-at prices are currently kept.
- RJNI "Panels Stitched Ready Shirt": stitched or unstitched?
- Mushq second colour (Black, from the filename and photo). Design code 366-RST is confirmed for Ranjhni Handwork Rust only.
- IS Dhanak/Details.txt: two filenames lack ".png" and one is truncated (resolved uniquely; fixing the text would remove the warning).

**Undo (local):** `cd backend && node scripts/winter-collection/rollback.js --apply --remove-media` reverts the 2 corrections to their recorded values, removes the 9 inserted products and their 28 media files. Alternatively restore from the backup above.
