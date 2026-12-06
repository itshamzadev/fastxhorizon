# Production Migration Plan — Catalog Upgrade v35

**Status: NOT executed against production.** Everything below was run and verified locally only.

## What changes

| Area | Change | Reversible |
|---|---|---|
| `categories` | 12 existing documents updated in place (same `_id`; `path`, `parentId`, `ancestors`, `level`, `sortOrder`, `filters`, `description` added; Bridal Sets and Necklace & Bracelet Sets re-parented under Jewellery Sets); 6 created with deterministic `_id`s | yes |
| `products` | 348 updated in place (no insert or delete): title, short/long description, jewellery `description`, tags, SEO, specifications, category fields, `categoryId`, `categoryKeys`, `contentLocks`, `sourceTitle`, `catalogReview` | yes |
| `catalogmigrationlogs` (new) | one original-value record per changed document (366) | kept for audit |
| Indexes | `products.categoryKeys_1`, `products.categoryId_1`, `categories.path_1` (unique, partial), `categories.parentId_1`, `catalogmigrationlogs.migration_kind_ref` (unique) | yes (`--drop-indexes`) |
| Code | backend, storefront and admin (see file list in the final report) | redeploy previous build |

**Not touched:** orders, payment submissions, refunds, users, admins, admin sessions/devices/audit logs, stock levels, prices, images, Stock Manager identities and sync events.

## MongoDB 7.0 compatibility
- The migration uses only `find`, `updateOne` ($set/$unset/$setOnInsert/$push), `insertOne`, `replaceOne`, `deleteOne`, `countDocuments` and `createIndex`.
- The application uses the aggregation stages `$match`, `$unwind`, `$group` and `$sort`, and the operator `$arrayElemAt`.
- The partial index filter is `{ path: { $type: "string" } }`.

All of these are available in MongoDB 5.0+ and so in production's 7.0.45. No 8.x-only features are used, and no feature-compatibility-version change is needed.

Locally the code ran on 8.3.4; a real 7.0 server was not available (Docker not running). **Step 3 below (the dry run against a staging restore of production) is the required 7.0 verification.**

## Pre-requisites
1. Deploy nothing yet. Schedule a low-traffic window; the migration itself takes a few seconds.
2. Put the **Stock Manager sync on hold** during the window. A sync between the plan build and the apply would trigger plan guards, which are reported as conflicts and skipped.
3. Code and data must go together: deploy the new backend **before** or **immediately after** applying the data.
   - The old backend tolerates the new fields; it ignores them, though its Stock Manager sync would blank `subcategory`.
   - The new backend tolerates un-migrated data, using legacy names.

## Procedure

```bash
cd backend
# 0. Environment (never commit these):
export MONGO_URI='mongodb://<prod-host>/fastxhorizon_production'
export CATALOG_UPGRADE_ALLOW_REMOTE=I_UNDERSTAND     # scripts refuse remote hosts otherwise
R=--allow-remote

# 1. Verified backup of production (plus the hosting provider's own snapshot / mongodump)
node scripts/catalog-upgrade/backup.js $R --out=/secure/backups
node scripts/catalog-upgrade/verify-backup.js $R --from=/secure/backups/<dir>      # must print ok: true

# 2. Build the plan FROM PRODUCTION (read-only). It must report 348 planned and no problems.
node scripts/catalog-upgrade/build-plan.js $R --out=scripts/catalog-upgrade/out/plan-v35-prod.json
#    Optional: diff against the local plan; titles, copy and categories should be identical.

# 3. Dry run (no writes), ideally first against a STAGING restore of the backup on MongoDB 7.0
node scripts/catalog-upgrade/migrate.js $R --plan=scripts/catalog-upgrade/out/plan-v35-prod.json --baseline=/secure/backups/<dir>
#    Expect: categories create 6 / update 12; products update 348, conflicts 0; protected collection changes []

# 4. Apply
node scripts/catalog-upgrade/migrate.js $R --plan=scripts/catalog-upgrade/out/plan-v35-prod.json --baseline=/secure/backups/<dir> --apply
#    Expect: productCount 348, baselineProductIdsMissing 0, productsWithoutCategory 0,
#            productsWithInconsistentCategory 0, categoryIntegrityProblems []

# 5. Idempotency check: re-running the apply must report 0 updates
node scripts/catalog-upgrade/migrate.js $R --plan=... --baseline=... --apply

# 6. Deploy backend, then storefront and admin builds. Resume the Stock Manager sync.
```

**Production differs from the local copy?** If production has new or edited products since the restore:
- `build-plan.js` reports unknown products and name drift;
- `migrate.js` skips any product whose name or description no longer matches the plan (as a conflict).

Never force a conflict. Update the curation data instead and rebuild the plan.

## Post-deployment checks
- `GET /api/products/categories` shows Clothing 138, Jewellery 207, Watches 3, with nested children.
- `/shop?categoryPath=clothing/women/suits` and `/shop?category=Bridal%20Sets` both list products.
- A product page shows the linked breadcrumb. An out-of-stock product shows "Request This Product"; submit one test request, then cancel it in the admin.
- Admin → Categories shows the tree. Admin → Product Requests shows stage tabs.
- Order count, payment submission count and user count are unchanged.

## Rollback

**Option A: precise rollback of this migration (recommended).**

```bash
node scripts/catalog-upgrade/rollback.js $R                  # dry run: shows 348 products, 12 categories restored, 6 deleted
node scripts/catalog-upgrade/rollback.js $R --apply --drop-indexes
node scripts/catalog-upgrade/verify-backup.js $R --from=/secure/backups/<dir> --collections=products,categories
```

What it does:
- restores every changed product field from the stored originals and removes the fields the migration added;
- restores the 12 original category documents;
- deletes the 6 created categories (only if nothing references them);
- keeps `catalogmigrationlogs` for audit.

Then redeploy the previous application build.

**Verified locally:** restore backup → apply → apply again → rollback produced a database **byte-identical** to the original backup in all 27 collections.

**Option B: collection restore from the backup.**

```bash
node scripts/catalog-upgrade/restore.js $R --from=/secure/backups/<dir> --collections=products,categories --replace
```

Before replacing, it saves the current contents of those collections into the backup folder (`pre-restore-<time>`), so the restore itself is reversible.

**Caution:** Option B also reverts any legitimate product changes made after the backup, such as stock movements from orders. Prefer Option A once real orders have occurred.

## Risk register

| Risk | Mitigation |
|---|---|
| Stock Manager sync overwrites curated titles or category | Titles locked via `contentLocks`; sync no longer blanks `subcategory`; pre-save hook keeps nested category consistent (integration-tested) |
| Production data drifted from the local copy | Plan guards + conflict reporting; plan is rebuilt from production |
| Rebuilding the plan after an apply re-processes rewritten copy | `build-plan.js` overlays the originals from `catalogmigrationlogs` (proven: identical plan); `migrate.js` only replaces its own previous output |
| Variant-level stock is not decremented by checkout (pre-existing) | Storefront and request endpoint now treat product stock as authoritative; 6 affected products flagged. A real fix belongs in checkout + Stock Manager reconciliation |
| Third-party designer brand names / logo-like designs / supplier watermarks | Flagged for owner review (authorisation, trademark, image replacement); no authenticity claims made |
| Not verified on a real MongoDB 7.0 server | Step 3 staging dry run on 7.0 is mandatory |
