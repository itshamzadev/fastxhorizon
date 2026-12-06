# Production Migration Plan — New Winter Collection

**Status: NOT executed against production.** The import ran and was verified on the local `fastxhorizon_working` database only. Nothing here may be run against the VPS until the owner approves it explicitly.

## What changes in production

| Area | Change | Reversible |
|---|---|---|
| `products` | **29 inserts** (40 colour variants). No existing product is updated or deleted. Identified by `supplierKey` `FXH_WINTER_COLLECTION_2026:*`, SKUs `FXH-FXH-WC-0001` to `0029` (variants `-01`…), `sourceFormat: FXH_WINTER_COLLECTION_2026` | yes (`rollback.js`) |
| `categories` | **1 update:** `filters` on the root `clothing` category gets `{ key: 'collection', label: 'Collection', source: 'specification' }`. No category is created. | yes (`rollback.js` restores the previous filters and `updatedAt`) |
| `catalogimportruns` (new collection) | One ledger document per run: inserted ids, the category change, media files created | kept for audit |
| Media | 59 WebP files in `<MEDIA_STORAGE_ROOT>/products/` (public) and 59 preserved original PNGs in `<MEDIA_STORAGE_ROOT>/originals/` (not served). About 176 MB in total | yes (`rollback.js --remove-media`) |
| Indexes | none | – |
| Code | storefront collection page, nav link, sitemap entry (see "Application code" below) | redeploy previous build |

**Not touched:** orders, payments, refunds, users, admins, sessions, product requests, reviews, prices or stock of existing products, and the Stock Manager mappings.

**Do not** export the local database and restore it over production. Production has its own orders, users and payments. The import inserts the 29 products into production in a controlled way.

Production has never had any Winter Collection product, so it needs **no correction step**: a fresh `--mode=import` from the corrected source files produces the corrected 29 products directly. Locally the same state was reached with `--mode=correct` (see `docs/winter-collection-correction-audit.md`). `--mode=diff` against production after the import must report 29 correct, 0 to update, 0 to insert.

## Dependencies and order

1. **Catalog upgrade v35 must be applied to production first** (`docs/production-migration-plan.md`). The importer resolves `clothing/women/suits` and `clothing/women/suits/unstitched-suits` from the v35 category tree. If those paths are missing it stops with `category_missing` and writes nothing.
2. Deploy the application code (backend, then storefront) in the same window. Old code shows the products without problems; only the `/collections/new-winter-collection` page needs the new storefront build.

## MongoDB 7.0 compatibility

- The importer uses only `find`, `countDocuments`, `insertOne`, `updateOne` ($set/$push/$unset), plus aggregation stages `$project`, `$unwind`, `$match`, `$group` with `$setUnion`, `$map`, `$ifNull` and `$concatArrays`. All are available in MongoDB 7.0.
- The documents use ordinary BSON types (ObjectId, Date, String, Number, arrays, embedded documents).
- No 8.x-only features, no index changes, no feature-compatibility-version change.
- Locally it ran on 8.3.4. **Step 3 (validate against a staging restore of the production backup on 7.0) is the real 7.0 check.**

## Pre-requisites

- Hold the Stock Manager sync during the window. It only touches `FXH_STOCK_MANAGER:*` products, so it cannot overwrite these products, but a quiet window keeps the backup and the live id list identical (the importer requires this).
- Copy to the VPS: the `New Winter Collection` folder (source images + Details.txt, ~165 MB) and the `backend/scripts/winter-collection/` and `backend/scripts/catalog-upgrade/` folders from the deployed revision.
- The scripts refuse non-local MongoDB hosts unless `--allow-remote` **and** `CATALOG_UPGRADE_ALLOW_REMOTE=I_UNDERSTAND` are both set. Prefer running them on the VPS against `127.0.0.1` (or an SSH tunnel), so the guard stays on.

## Procedure

```bash
# All commands run from backend/ on the VPS, inside the backend container or
# with the same environment. MEDIA_STORAGE_ROOT must be the persistent mount:
export MONGO_URI='mongodb://127.0.0.1:27017/<production-db>'
export MEDIA_STORAGE_ROOT=/app/media        # host: /opt/fastxhorizon/persistent-media/media

# 1. Backups: provider snapshot / mongodump, plus the logical backup the importer checks.
#    Also back up the media folder: tar -czf media-before-winter.tgz -C /opt/fastxhorizon/persistent-media media
node scripts/catalog-upgrade/backup.js --out=/opt/fastxhorizon/backups
node scripts/catalog-upgrade/verify-backup.js --from=<backupDir>          # must print "ok": true

# 2. Audit (no database): expect 15 folders, 15 Details.txt with data, 59 images, 59 matched, 0 unreferenced, 15 designs.
node scripts/winter-collection/import.js --mode=audit --source="/path/to/New Winter Collection"

# 3. Validate (read-only): expect plannedProducts 29, plannedVariants 40, toInsert 29,
#    nearDuplicateImages 0, no "blocking" issues, exit code 0.
#    Do this first against a STAGING restore of the production backup on MongoDB 7.0.
node scripts/winter-collection/import.js --mode=validate --source="/path/to/New Winter Collection"

# 4. Import (writes media, inserts 29 products, adds the Collection filter).
node scripts/winter-collection/import.js --mode=import --backup=<backupDir> --source="/path/to/New Winter Collection"

# 5. Verify: originals unchanged byte-for-byte, total = original + 29, unique SKUs/slugs,
#    media present, operational collections identical. Must print "ok": true.
node scripts/winter-collection/import.js --mode=verify --backup=<backupDir>
node scripts/winter-collection/media-manifest.js            # problems: []

# 6. Idempotency: a second import must say "Nothing to import ... No run recorded."
node scripts/winter-collection/import.js --mode=import --backup=<backupDir> --source="/path/to/New Winter Collection"

# 7. Deploy the backend build, then the storefront build. Resume the Stock Manager sync.
```

The importer creates the WebP files itself from the source images (filenames are the SHA-256 of the original, so the result is identical to the local files). If you would rather copy the local files, use `backend/scripts/winter-collection/out/media-manifest.files.txt` (paths relative to `MEDIA_STORAGE_ROOT`):

```bash
rsync -av --files-from=media-manifest.files.txt backend/data/media/ vps:/opt/fastxhorizon/persistent-media/media/
# then check the checksums in media-manifest.json (publicSha256 / originalSha256) on the VPS
```

Existing files are never overwritten (writes use the exclusive `wx` flag), so either route is safe to repeat.

Production `_id`s will differ from local ones: they are generated at insert time. SKUs, slugs and supplier keys are fixed, so links by SKU, and the idempotency check, work in both places.

## Application code to deploy

| File | Change |
|---|---|
| `frontend/src/pages/CollectionPage.jsx` (new) | `/collections/:slug` page, which is the Shop with a fixed collection filter |
| `frontend/src/utils/collections.js` (new) | collection definitions (New Winter Collection → `f_collection`) |
| `frontend/src/pages/Shop.jsx` | optional `collection` prop: collection hero, filter always applied, URL kept clean |
| `frontend/src/App.jsx` | route `/collections/:slug` |
| `frontend/src/components/NavigationBar.jsx` | "Winter Collection" desktop link, "New Winter Collection" mobile menu entry |
| `backend/services/seoSitemap.js` | sitemap entry for `/collections/new-winter-collection` |
| `frontend/src/App.css` | readable selected filter chips |
| `backend/routes/products.js` | facets counts respect active filters (`categoryCounts`); public compare-at price policy |
| `backend/utils/referencePrice.js` (new), `backend/routes/search.js`, `backend/routes/wishlist.js`, `backend/models/product.js` | unverified Winter Collection label prices are not shown as former prices (`compareAtPriceVerified` opt-in) |
| `backend/scripts/winter-collection/*` (new) | importer (audit/dry-run/validate/import/verify/diff/correct), parser, curation, corrections, rollback, media manifest |
| tests | `frontend/src/tests/CollectionPage.test.js`, `backend/__tests__/winterCollectionImport.spec.js` |

Backend changes are limited to the facets counts and the public reference-price policy above; no admin change is needed.

## Post-deployment checks

- `GET /api/products?f_collection=New%20Winter%20Collection&limit=50&page=1` returns `total: 29`.
- `GET /api/products/facets?categoryPath=clothing` includes `collection: New Winter Collection (29)`.
- `/collections/new-winter-collection` shows 29 products. One product page per type renders with a colour selector and "Request This Product": variant (`FXH-FXH-WC-0001`), single (`FXH-FXH-WC-0017`), unstitched (`FXH-FXH-WC-0012`).
- All 59 `/media/products/<sha>.webp` URLs return 200 (the `verify` step checks the files; check one URL through the public domain/CDN as well).
- Admin → Products shows the 29 new SKUs. Admin → Product Requests receives a test request; delete or close it afterwards.

## Rollback

```bash
node scripts/winter-collection/rollback.js                        # dry run: shows products, references, category change
node scripts/winter-collection/rollback.js --apply                # deletes the 29 products, restores the Clothing filters
node scripts/winter-collection/rollback.js --apply --remove-media # also removes media files created by that run
```

- Rollback stops if any order, product request, review, offline sale, inventory transaction or wishlist references an imported product. Customer activity must be reviewed first. Do **not** use `--force` in production. Archiving (`status: 'archived'`) the products in the admin is the safer way to hide them once they have activity.
- Last resort: restore `products` and `categories` from the step-1 backup (`scripts/catalog-upgrade/restore.js --from=<backupDir> --collections=products,categories --replace`). This also reverts any product or category edits made after the backup, so it is only suitable straight after the import.
- Code: redeploy the previous storefront/backend build. The products stay reachable through `/shop` and search.

Rollback was rehearsed locally on a restored copy: import → verify → rerun (no-op) → rollback left `products` and `categories` byte-identical to the backup.

## Risk register

| Risk | Mitigation |
|---|---|
| v35 categories not yet in production | importer stops with `category_missing`, writes nothing |
| Production already has one of these designs | `validate` checks supplierKey, SKU, slug, title, brand + design line/code, and image fingerprints (dHash) against existing media. Any hit is blocking |
| Media not on the persistent mount | `MEDIA_STORAGE_ROOT` must point at the mount. `verify` and `media-manifest.js` fail on missing files |
| All 29 products show "Out of Stock" | intended: no stock was supplied. Stock is set in admin, or through the Stock Manager once quantities are confirmed |
| Unconfirmed details (pieces, trouser, one colour, design codes, whether label prices are genuine reference prices) | listed under `catalogReview.reasons` on each product and in the correction audit |
