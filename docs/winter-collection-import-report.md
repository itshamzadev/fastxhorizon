# New Winter Collection — Import Report

**Date:** 2026-11-22 · **Target:** local `mongodb://127.0.0.1:27017/fastxhorizon_working` only · **Production:** not touched, nothing deployed or pushed.

> **Update, later on 2026-11-22: the source files were corrected and the collection was re-synchronised.** See [`winter-collection-correction-audit.md`](winter-collection-correction-audit.md).
>
> **Current state: 377 products = 348 originals + 29 Winter Collection products (40 colour variants); all 59 images imported.**
>
> - The two misplaced Details.txt files and the two empty ones were fixed at the source.
> - Rimal and Dhanak Jacquard were corrected in place.
> - Maria.B. D-107 (FXH-FXH-WC-0021, 6 colours) and 8 Ranjhni Dhanak Embroidered products (FXH-FXH-WC-0022 to 0029) were added. These come from the 14 images that this report lists as "not imported".
>
> The sections below describe the first import (20 products) and remain accurate for those 20.

## Summary

| | |
|---|---|
| Original product count | **348** |
| Products imported | **20** |
| Colour variants created | **34** (on 8 products; 12 products are single-colour) |
| Final product count | **368** = 348 + 20 ✅ |
| Original products unchanged | 348 / 348, byte-for-byte against the pre-import backup ✅ |
| Orders, users, payments, refunds, admins, requests, reviews | identical to the backup ✅ |
| Images imported | 45 of 59 (14 have no product data and were **not** imported) |
| Duplicate SKUs / slugs | none ✅ |
| Broken image URLs | none (45/45 return HTTP 200) ✅ |

**Pre-import backup** (verified identical to the live database before import): `E:\FXH GIT RECOVERY\fxh-backups\fastxhorizon_working-2026-11-22T03-14-00-297Z`. It holds 28 collections, 1,237 documents and `product-ids.json` with the 348 original ids.

## Folders scanned

The collection folder on disk is `New Winter Collection`. All 15 subfolders were scanned recursively. Each has a `Details.txt`; all are UTF-8 with CRLF line endings.

| Folder | Images | Details.txt | Describes | Result |
|---|---|---|---|---|
| Akbar Aslam | 6 | ✓ | Akbar Aslam **Marais** | 1 product, 6 colours |
| Akbar Aslam Bhanak | 5 | ✓ | Akbar Aslam **Lumina** | 1 product, 5 colours |
| Hussain | 4 | ✓ | Hussain Rehar **Naari** | 1 product, 4 colours |
| IS Dhanak | 3 | **empty** | (its images are described by `MariaB/Details.txt`) | 1 product, 3 colours |
| IS2 | 2 | ✓ | Imrozia Serene **Zehraab** | 1 product, 2 colours |
| IS3 | 2 | ✓ | Imrozia Serene **Nayab** | 1 product, 2 colours |
| MUSHAK | 2 | ✓ | Mushq **Garden** | 2 separate products |
| Maria B 3 | 1 | ✓ | Maria.B. **D-105** | 1 product |
| MariaB | 6 | ✓ but describes **IS Dhanak** images | I.S **Rimal** | **6 images skipped**, no data |
| MariaB 4 | 5 | ✓ | Maria.B. **D-114** | 1 product, 5 colours |
| MariaB2 | 2 | ✓ | Maria.B. **D-602** | 1 product, 2 colours |
| RJNI | 8 | ✓ but describes **Ranjni 2** images | Ranjhni **Dhanak Jacquard** | **8 images skipped**, no data |
| Ranjni | 4 | ✓ | Ranjhni **Dhanak with Handwork** | 4 separate products |
| Ranjni 2 | 5 | **empty** | (its images are described by `RJNI/Details.txt`) | 1 product, 5 colours |
| Zarah ShahJahan | 4 | ✓ | Zara Shahjahan **Zimal** | 4 separate products |

- Details.txt files: 15 found, 13 with product data, 2 empty (`IS Dhanak`, `Ranjni 2`).
- Images discovered: 59 (all PNG, about 1,100 × 1,430 px). Matched to a Details.txt: 45. Unreferenced: 14. Listed but missing: 0.

### Two Details.txt files are in the wrong folder

- `MariaB/Details.txt` lists three filenames that exist **only** in `IS Dhanak`.
- `RJNI/Details.txt` lists five filenames that exist **only** in `Ranjni 2`.

Every listed filename matched exactly and only in that other folder. Visual inspection agreed: the Ranjni 2 images all show the jacquard shawl the RJNI text describes, and the IS Dhanak images show the Rimal design. These two groups were imported from the relocated details. The importer re-checks this mapping on every run and stops if it no longer holds.

### Images not imported (14), awaiting product details

These folders' own images have **no** product name, brand, price or description anywhere in the collection. They were not imported, and nothing was invented for them.

- `MariaB/`: Burgundy Embroidered Suit Showcase, Elegant Champagne Embroidered Ensemble, Elegant Rose Embroidered Ensemble, Emerald Embroidered Elegance, FastXHorizon Teal Embroidery Collection, Purple Embroidered Elegance Catalog. Visually, one embroidered design in six colours.
- `RJNI/`: Embroidered Black Kurta Yacht Editorial, FastXHorizon Ivory Embroidered Ensemble, FastXHorizon Pastel Pink Embroidered Suit, FastXHorizon Teal Embroidery Collection, Maroon Embroidery by the Sea, Mint Green Embroidered Suit Showcase, Olive Embroidery at Sunset, Rust Embroidered Three-Piece Suit Ad. Visually, one embroidered design in eight colours.

**To import them:** add a correct `Details.txt` for each folder (brand, collection, prices, description). Also put proper details into the empty `IS Dhanak` and `Ranjni 2` files, or move the relocated ones. Then add a curation entry and re-run the importer. Existing products will be skipped.

## Products imported

All 20 are `status: active`, `PKR`, under **Clothing › Women › Suits** or **Suits › Unstitched Suits**. Each has the specification `Collection: New Winter Collection` and the tag `new winter collection`.

| SKU | Title | Brand | Price (Rs.) | Original (Rs.) | Colours | Category |
|---|---|---|---|---|---|---|
| FXH-FXH-WC-0001 | Akbar Aslam Lumina Embroidered Dhanak 3-Piece Suit | Akbar Aslam | 6,500 | 23,950 | Black, Dusty Rose, Olive Green, Rose Red, Teal | Suits |
| FXH-FXH-WC-0002 | Akbar Aslam Marais Embroidered Dhanak 3-Piece Suit with Kashmir Shawl | Akbar Aslam | 6,500 | 23,998 | Burgundy, Teal, Dusty Rose, Olive, Mint, Crimson | Suits |
| FXH-FXH-WC-0003 | Hussain Rehar Naari Embroidered Dhanak 3-Piece Suit | Hussain Rehar | 5,400 | 21,900 | Black & Pink, Maroon, Emerald, Purple | Suits |
| FXH-FXH-WC-0004 | Imrozia Serene Rimal Embroidered Dhanak 3-Piece Suit | Imrozia Serene | 6,500 | 19,900 | Black, Green & Gold, Teal & Gold | Suits |
| FXH-FXH-WC-0005 | Imrozia Serene Zehraab Embroidered Dhanak 3-Piece Suit | Imrozia Serene | 6,500 | 26,500 | Olive, Burgundy | Suits |
| FXH-FXH-WC-0006 | Imrozia Serene Nayab Embroidered Dhanak 3-Piece Suit | Imrozia Serene | 6,500 | 23,900 | Rust, Magenta | Suits |
| FXH-FXH-WC-0007 | Mushq Garden Embroidered Dhanak 3-Piece Suit – Maroon | Mushq | 6,500 | 17,470 | Maroon | Suits |
| FXH-FXH-WC-0008 | Mushq Garden Embroidered Dhanak 3-Piece Suit – Black | Mushq | 6,500 | 17,470 | Black | Suits |
| FXH-FXH-WC-0009 | Maria.B. Crystals from Pearls D-105 Embroidered Dhanak Suit – Red | Maria.B. | 6,500 | 17,990 | Red | Suits |
| FXH-FXH-WC-0010 | Maria.B. D-114 Embroidered Dhanak Suit | Maria.B. | 6,500 | 21,380 | Burgundy, Mauve, Olive, Icy Blue, Lavender | Suits |
| FXH-FXH-WC-0011 | Maria.B. Crystals from Pearls D-602 Embroidered Dhanak Suit | Maria.B. | 6,500 | 36,990 | Red, Mauve | Suits |
| FXH-FXH-WC-0012 | Ranjhni Dhanak Jacquard Embroidered 3-Piece Unstitched Suit | Ranjhni | 5,400 | 9,900 | Black & Gold, Crimson, Emerald, Black, Brown | Unstitched Suits |
| FXH-FXH-WC-0013 | Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Teal | Ranjhni | 6,500 | 12,490 | Teal | Suits |
| FXH-FXH-WC-0014 | Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Olive | Ranjhni | 6,500 | 12,490 | Olive | Suits |
| FXH-FXH-WC-0015 | Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Plum | Ranjhni | 6,500 | 12,490 | Plum | Suits |
| FXH-FXH-WC-0016 | Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Rust | Ranjhni | 6,500 | 12,490 | Rust | Suits |
| FXH-FXH-WC-0017 | Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Black | Zara Shahjahan | 6,500 | 22,900 | Black | Suits |
| FXH-FXH-WC-0018 | Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Ivory | Zara Shahjahan | 6,500 | 22,900 | Ivory | Suits |
| FXH-FXH-WC-0019 | Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Maroon | Zara Shahjahan | 6,500 | 22,900 | Maroon | Suits |
| FXH-FXH-WC-0020 | Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Mauve | Zara Shahjahan | 6,500 | 22,900 | Mauve | Suits |

Variant SKUs are the product SKU plus `-01`, `-02` … in the order the colours appear in Details.txt.

### How products were grouped

Grouping followed the note in each Details.txt, not the folder:

- **Colour variants of one product** (the text says "same design, only colour different"): Lumina, Marais, Naari, Rimal, Zehraab, Nayab, D-114, D-602, Dhanak Jacquard. Each colour is a variant (`options.color`) with its own SKU and image, so the product page shows that colour's image when it is selected.
- **Separate products**: Mushq Garden and Zara Shahjahan Zimal ("different designs … make separate product"). Also Ranjhni Handwork: its text says to confirm design codes "before treating them as identical variants", and the colours differ visually.
- **Single product**: Maria.B. D-105.
- MariaB 4 lists the Olive image twice ("Previously Listed"). It was kept once, giving 5 colours.

### Field mapping

- **Price** = the selling/discounted price; **compare-at price** = the original/label price, exactly as supplied. The storefront shows the discount badge from these two.
- **Brand**: as written in Details.txt, with two normalisations. "I.S (Imrozia / Serene)" and "I.S" became **Imrozia Serene**, the brand used in the supplied product names. "Maria.B." uses the catalogue's existing value **MARIA.B.** (shown as "Maria.B."), so there is one brand filter value, not two.
- **Description**: the supplied shirt, dupatta/shawl and trouser bullet points, fabric details, care instructions where given, and "Good to know" notes. Nothing beyond the text was added.
- **Specifications** (only when stated): Fabric, Pieces (`3-Piece` only when "Number of Pieces: 3"), Stitching (`Unstitched` only for Ranjhni Jacquard, the only one that says so), Colour (single-colour products), Collection, Designer Collection, Design Code, Shirt / Dupatta / Trouser fabric, Season.
- **Sizes**: none supplied, so none were added. **Material**: only the stated fabrics.
- **Images**: main image is the first listed image. The gallery has all colour images, and each variant has its own image.
- **Stock**: no quantities were supplied, so every product and variant is `stock 0 / OUT_OF_STOCK` (see below).
- Provenance: `supplierKey FXH_WINTER_COLLECTION_2026:<key>`, `sourceFormat FXH_WINTER_COLLECTION_2026`, `sourceTitle` = the supplied product names.

## Missing or ambiguous data (flagged, not invented)

Each product carries these as internal `catalogReview.reasons` (status `needs_review`; never shown publicly):

| Item | What's open | What was done |
|---|---|---|
| All 20 | **No stock quantities** in any file | Out of stock; "Request This Product" is shown. Set stock in admin once confirmed |
| Maria.B. D-105, D-114, D-602 | Number of pieces "Not confirmed"; trouser "Not specified" | Titles say "Suit", not "3-Piece Suit". No pieces spec. The page says pieces are unconfirmed |
| Mushq Garden – Black | Details.txt: "Second Color: Not specified in filename" | The filename says *Black* and the image shows a black suit with purple embroidery, so *Black* is used and flagged |
| Ranjhni Handwork Teal / Olive / Plum | Design code 366-RST is confirmed only for Rust | Code shown only on the Rust product |
| All except Ranjhni Jacquard | Stitched / unstitched not stated | Placed in **Suits**, not Unstitched Suits, following the convention for the existing 54 such products |
| Shop listing colour filter | One colour value per product | The Colour facet covers single-colour products. Multi-colour products are found by colour tags and search and picked on the product page (same as the existing multi-colour products) |

## Duplicate and conflict checks

Every planned product was checked against the 348 existing products. There were **0 conflicts**, so nothing needed review and nothing existing was replaced.

- SKU (product and variant), slug, `supplierKey`, normalised title: no matches.
- Same brand + same designer collection or design code: no matches. The only existing Maria.B. product is "Dhanak Suit with Printed Dupatta – Black", a different design.
- Image fingerprints: exact SHA-256 and perceptual dHash (distance ≤ 6) against all 377 existing product images, and between the new images. No matches.
- Within the collection: no duplicate images; one duplicate filename entry (MariaB 4 Olive), resolved as above.
- Idempotency: re-running the import reports "Nothing to import … No run recorded" and changes nothing (tested).

## Category changes

- **No categories created.** The collection fits the existing v35 tree: `Clothing › Women › Suits` (19 products) and `Clothing › Women › Suits › Unstitched Suits` (1). Breadcrumbs and subtree counts work (Clothing: 138 → 158).
- **One category updated:** the `Clothing` root category's storefront `filters` gained **Collection** (source: specification `collection`). This lets shoppers filter any clothing listing to "New Winter Collection (20)". The previous value is recorded in the run ledger and restored by rollback.

## Image storage

This follows the existing Stock Manager media convention (content-addressed, collision-safe, deduplicated):

| | Path | Served? |
|---|---|---|
| Public (WebP, quality 84, full resolution) | `backend/data/media/products/<sha256>.webp` → `/media/products/<sha256>.webp` | yes |
| Preserved original (PNG, unchanged bytes) | `backend/data/media/originals/<sha256>.png` | no |
| Responsive sizes | generated on demand by `/media/variants/<file>?w=…` | yes |

- 45 public files and 45 originals, about 134 MB. Filenames are the SHA-256 of the original, so re-imports and identical images never create duplicates. Files are never overwritten.
- No product references a Windows path or placeholder. All 45 URLs return 200, and responsive variants (240/480/960 px) were checked.
- `MEDIA_STORAGE_ROOT` decides the root (production: `/app/media` on the persistent mount). The database stores only the `/media/products/...` URL. **A MongoDB export does not include these files.**
- VPS media manifest: `backend/scripts/winter-collection/out/media-manifest.json` (per file: URL, paths, sizes, SHA-256 of public and original files, SKUs using it). `media-manifest.files.txt` is a plain path list for `rsync --files-from`.

## Storefront integration (verified on localhost)

| Area | Result |
|---|---|
| Product listing (`/shop`) | 368 products; new products listed |
| Collection page | **`/collections/new-winter-collection`** (new). Shop view with the collection hero and the filter always applied; 20 products. Nav: "Winter Collection" (desktop), "New Winter Collection" (mobile menu). Added to the sitemap |
| Category pages | `clothing/women/suits` 158 incl. 20 new; unstitched subcategory includes the Jacquard set |
| Filters | Collection (20), Brand (e.g. Zara Shahjahan 4, Mushq 2, Imrozia Serene 3), Fabric Dhanak, Pieces, Stitching |
| Search | "lumina", "zara shahjahan", "D-114", "ranjhni jacquard" find the right products; "winter collection" returns 20 |
| Product detail | price, compare-at, % OFF badge, colour selector with per-colour image, breadcrumb, specifications, "Out of Stock" |
| Related products | new and existing Maria.B. products recommend each other; other new brands recommend similar dhanak suits |
| Admin products / inventory | all 20 documents pass the Product model validation used by admin and are newest in the admin list. Stock is editable there as usual |
| Responsive layout | uses the existing Shop and product page layouts unchanged; no new layout code. Not visually checked in a browser in this session |

### Out of stock and "Request This Product"

The existing request system is used; no new system was built. The products are `NUMERIC` with stock 0, so the product page shows "Request This Product" instead of Add to Cart. For multi-colour products this appears once a colour is selected, so the request records that colour. Tested against a scratch copy of the database (not the working DB):

- Variant request (D-114, Mauve) → 201. Stored with `variantId`, label "Color: Mauve", SKU `FXH-FXH-WC-0010-02` and the Mauve image.
- Single-product request (Zimal Black, qty 2) → 201.
- In-stock existing product → 409 "This product is in stock" (unchanged behaviour).
- Requests appear in the existing admin Product Requests queue (`/api/admin/product-requests`, auth-protected).

## Build and test results

| Check | Result |
|---|---|
| Backend tests (`jest --runInBand`) | **97 passed, 5 skipped, 0 failed** (102), including the new `winterCollectionImport.spec.js` (7 tests) |
| Frontend tests | **60 passed, 1 failed** (61). The failure is `Login.test.js` "on success stores token and redirects", the known flaky test: it passes 5/5 alone and its files were not changed. New `CollectionPage.test.js` (3 tests) passes. NavigationBar snapshot updated for the new link only |
| Frontend production build (`craco build`) | ✅ succeeded |
| Admin tests (vitest) | ✅ 31/31 |
| Admin build (`tsc -b && vite build`) | ✅ succeeded (no admin code changed) |
| Import `verify` | ✅ `ok: true` (originals unchanged, 348 + 20 = 368, unique SKUs/slugs, media present, operational collections identical) |
| Rollback rehearsal | ✅ on a restored copy: import → verify → no-op rerun → rollback left `products` and `categories` byte-identical to the backup |

When the backend suite ran in parallel with the two builds, 10 suites timed out on their first test. All 10 passed when rerun serially, and so did the full serial run above.

## Import tool

`backend/scripts/winter-collection/` (native MongoDB driver, no Mongoose hooks, refuses non-local hosts by default):

| File | Purpose |
|---|---|
| `import.js --mode=audit` | parse folders, Details.txt and images; no database |
| `import.js --mode=dry-run` | + read-only DB checks and exact planned documents (`--show-docs`) |
| `import.js --mode=validate` | + schema validation; exit 1 on any blocking issue |
| `import.js --mode=import --backup=<dir>` | requires a fresh backup matching the live ids. Writes media, inserts new products only, records the run in `catalogimportruns`. Safe to retry |
| `import.js --mode=verify --backup=<dir>` | post-import checks against the backup |
| `rollback.js [--apply] [--remove-media]` | removes only the run's products (refuses if orders, requests, reviews or wishlists reference them) and restores the category filter |
| `media-manifest.js` | VPS media manifest with checksums |
| `parse-details.js`, `curation.js` | parser, and the reviewed grouping, brand and title decisions with evidence |

Reports from every run are in `backend/scripts/winter-collection/out/`. The import run is `import-2026-11-22T03-21-54-180Z.json` (run id `6b025fe699d7b5481d20553a`).

**Local rollback:** `node scripts/winter-collection/rollback.js --apply --remove-media` from `backend/`. The full restore alternative uses the backup above.

## Code changes

New: `frontend/src/pages/CollectionPage.jsx`, `frontend/src/utils/collections.js`, `frontend/src/tests/CollectionPage.test.js`, `backend/scripts/winter-collection/*`, `backend/__tests__/winterCollectionImport.spec.js`, this report, and `docs/winter-collection-production-migration.md`.
Modified: `frontend/src/pages/Shop.jsx` (optional collection mode), `frontend/src/App.jsx` (route), `frontend/src/components/NavigationBar.jsx` (links), `frontend/src/tests/snapshots/__snapshots__/NavigationBar.snapshot.test.js.snap`, `backend/services/seoSitemap.js`.
Nothing committed, pushed or deployed.

## Remaining deployment requirements

See **`docs/winter-collection-production-migration.md`**. In short:

1. Owner approval. Production (MongoDB 7.0.45) is untouched.
2. Apply catalog upgrade v35 to production first; the import depends on its category tree.
3. Back up production (snapshot, `backup.js`, media folder). Run `validate` against a 7.0 staging restore, then `import`, `verify`, and the idempotency rerun on the VPS with `MEDIA_STORAGE_ROOT` on the persistent mount.
4. Deploy the backend, then the storefront build.
5. Business follow-ups: confirm stock quantities; confirm pieces/trouser for the three Maria.B. designs; supply Details.txt for the 14 skipped images (MariaB and RJNI folders); fix the two empty and two misplaced Details.txt files at the source.

Local scratch database created for testing: `fastxhorizon_wc_rehearsal`. You can drop it whenever you like; it was left in place because this task forbade dropping databases. Rehearsal media is in the session scratchpad, outside the repo.
