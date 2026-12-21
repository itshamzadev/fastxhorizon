# Database Update & Release Manager

Admin → **System Management → Database & Updates** (`/dashboard/system/database`).

This system moves approved catalog changes (products, variants, categories, brands, media, selected storefront settings, the SKU counter and indexes) from the local catalog into production **without ever overwriting live stock that production has changed on its own**. It replaces hand-run migration scripts with versioned, checksummed release packages that ship with the code and are applied from the admin panel.

## 1. Architecture

```
local DB ──┐
           ├─ db:release ─► backend/database/releases/<version>-<slug>/   (committed to Git)
baseline ──┘                 release.json · media/ · SUMMARY.md
(restored prod snapshot)     + backend/database/manifests/<releaseId>.manifest.json

 GitHub ─► Coolify build ─► container has the release package
                                │
 Admin panel ─► preview ─► confirm (password + MFA + version) ─► background job
                                │
     lock → validate → dry run → backup → verify backup → media → categories
     → brands → products → variants → settings → inventory → verify → complete
```

| Module (`backend/database/`) | Responsibility |
|---|---|
| `constants.js` | Release types, writable vs protected collections, field allowlists, job steps |
| `canonical.js` | EJSON (de)serialisation, canonical JSON, release checksum |
| `validationService.js` | Format, checksum, media SHA-256, duplicate SKUs/slugs, private-field and allowlist checks |
| `planner.js` | Pure three-way merge: baseline vs release vs live production → operations, conflicts, skips |
| `inventoryProtectionService.js` | The single decision point for stock/availability fields |
| `stateLoader.js` | Loads live production state the planner needs (incl. orders since the snapshot) |
| `migrationRunner.js` | Apply/resume, compare-and-set writes, durable journal, verification |
| `rollbackManager.js` | Reverts the last applied release from its journal |
| `backupManager.js` / `backupJobs.js` | Verified, checksummed backups with retention |
| `lockManager.js` | Single execution lock with TTL + heartbeat |
| `recovery.js` | Marks jobs interrupted by a crash or restart |
| `statusService.js` | Overview for the dashboard |
| `releaseGenerator.js`, `cli/*` | Local release generation, validation and preview |

Models: `DatabaseRelease` (history, one record per release, unique), `DatabaseJob` (persistent progress), `DatabaseJournal` (one entry per write, unique per release+operation), `DatabaseBackup`, `DatabaseLock`.

API: `/api/admin/system/database/*` (`routes/databaseAdmin.js`).

## 2. Release types

| Type | Purpose | Inventory |
|---|---|---|
| `INITIAL_CATALOG_SYNC` | One-time alignment of production with the approved local catalog. Only one may ever be applied. | Proposed changes apply **only** where production still holds the snapshot value **and** no order has been placed for that item since the snapshot. Anything else is a conflict the admin must approve explicitly (proposed value = current + local delta, never below 0). Always a conflict, even when production is unchanged: items in an **open order** of any age (placed, not delivered/cancelled: their stock is a live reservation), and every **inventoryMode** change (it changes what customers are told). An availability change that depends on a mode change follows that mode change and cannot be approved on its own. |
| `INCREMENTAL_UPDATE` | Every later update: new products, content and price changes, new categories/brands/media. | **Never** raises or copies `stock`, `availabilityStatus`, `inventoryMode` or `allowArrangeOnRequest` on existing products or variants. Enforced in the backend; not configurable. The exceptions are the explicit **sold-out list** and **stock count** (below). |

New products and new variants receive their opening stock from the release (recorded as an inventory transaction).

**Sold-out list** (`operations.soldOut`, incremental only). Items marked sold out locally can be carried to production: for each listed product and variant with numeric inventory, production stock is set to **0** and availability to `OUT_OF_STOCK` (compare-and-set, recorded as an inventory transaction "Marked sold out"). Stock is never raised, so units sold in production are never restored; items already at 0 are in sync; supplier-based items and SKUs missing in production are skipped. Generate one with `--sold-out=SKU1,SKU2` (only items whose local numeric stock is 0 are listed) and, for a release with nothing else in it, `--sold-out-only`.

**Stock count** (`operations.stockCounts`, incremental only). The result of a physical count, for the SKUs named with `--stock-count=SKU1,SKU2`. Applied only where production still holds the value the release was generated from and nothing was ordered since. Otherwise the whole item (product or variant) is one conflict that needs approval; the approved stock keeps every unit sold. Items counted at 0 go to the sold-out list. Moving an item to supplier-based (no stock limit) always applies.

**SKU renames** (`operations.skuRenames`, incremental only, `--rename-skus`). Products are matched by document id; the other parts of the release use the old SKU. Renames of a product and its variants are one atomic write and run last. A new SKU that another product already uses is skipped. Orders keep the SKU they were placed with. Rollback restores the old SKUs.

## 3. Safety guarantees

- **Protected collections are never read for writing or written**: users, orders, payment submissions/configurations, refunds, admins and sessions, audit logs, messages, newsletter, reviews, stock-sync data, analytics events. Payment methods and account details are never part of a release; no wallet or unverified method is ever enabled.
- **Nothing is deleted.** Products only in production stay. Rollback archives/disables what a release created.
- **Compare-and-set writes**: each field is written only if production still has the value the plan saw. If a checkout or admin edit changed it meanwhile, that operation is skipped and reported as a runtime conflict.
- **Backup first**: an update cannot start unless a fresh backup was written, read back and checksum-verified. Backup failure = zero writes.
- **Idempotent and resumable**: every write is journalled (`pending → applied`). A replay of an applied release is refused; an interrupted release resumes and skips already-applied operations. Transactions are used automatically when MongoDB runs as a replica set.
- **One job at a time**: a database lock (90 s TTL, 15 s heartbeat) plus a unique release record prevents concurrent or duplicate execution.
- **Order**: a release can only apply after its dependencies, and not after a newer release.
- **Integrity**: the release checksum and every media file hash are verified before anything is written. Products whose image is missing are created as drafts, never published without an image. Existing media files are never overwritten.

## 4. Generating a release (local machine only)

Prerequisites: local MongoDB with the approved catalog (`fastxhorizon_production`) and a restored production snapshot as the baseline. The CLI refuses any non-local MongoDB URI.

```powershell
cd backend
# 1. Restore the newest production backup as the baseline (refuses to overwrite an existing DB)
npm run db:baseline:restore -- --file=E:/path/to/fastxhorizon.archive.gz --db=fxh_prod_baseline_YYYYMMDD

# 2a. First time only
npm run db:release:initial -- --baseline-db=fxh_prod_baseline_YYYYMMDD --production-media=E:/path/to/backup/media/products --version=1.0.0 "--baseline-label=Production backup YYYY-MM-DD"
# 2b. Every later update
npm run db:release -- --baseline-db=fxh_prod_baseline_YYYYMMDD --production-media=E:/path/to/backup/media/products --version=1.1.0 "--description=Winter additions"
#    add --dry-run to print the summary without writing; --exclude-skus=SKU1,SKU2 to leave items out
# 2c. Carry local sold-outs to production (stock -> 0 only)
npm run db:release -- --baseline-db=fxh_prod_baseline_YYYYMMDD --version=1.3.0 "--description=Sold out" --sold-out=SKU1,SKU2 --sold-out-only

# 3. Validate and preview against the baseline (read-only)
npm run db:validate -- --release=fxh-db-1.1.0-<slug> --verbose
npm run db:preview  -- --release=fxh-db-1.1.0-<slug> --target-db=fxh_prod_baseline_YYYYMMDD --media-root=E:/path/to/backup/media
```

Release folders are immutable: the generator refuses to overwrite an existing version. Read `SUMMARY.md` before committing.

The newer the baseline snapshot, the fewer conflicts: stock sold in production after the snapshot shows up as a conflict in an initial sync.

## 5. Deploying and applying

1. Commit the release folder and manifest; push to `main`. Coolify builds the backend image, which contains `backend/database/releases/`.
2. Open Admin → System Management → Database & Updates. The overview shows the running version, last release, stock-protection status, backup storage health and any running job.
3. **Create backup** (optional, the update makes its own) and **Preview** the release. The preview lists new products, updates, inventory changes, conflicts, skipped and protected items, and media, and shows *Existing Production Stock Protected*.
4. Approve any conflicts you accept (initial sync only). Conflicts are grouped by reason with **Approve group** / **Clear**; press **Recalculate preview with approvals** to see the result. Then **Apply**. Confirm with your password, authenticator code and the release version.
5. The job runs on the server; the page can be closed and reopened. Progress, results and history are persisted.

## 6. Coolify prerequisites

| Item | Value |
|---|---|
| Persistent volume for backups | Mount at `/app/backups` |
| `BACKUP_STORAGE_ROOT` | `/app/backups` (required in production: without it backups, and therefore updates, are refused) |
| Persistent volume for media | Existing `/app/media` mount; `MEDIA_STORAGE_ROOT=/app/media` |
| `BACKUP_RETENTION_COUNT` | Default 15, minimum 3. The backup belonging to the latest applied release is never pruned |
| `DATABASE_UPDATE_ADMIN_EMAILS` | Optional comma-separated allowlist of super admins |
| `DB_BACKUP_ALLOW_EPHEMERAL` | Keep `false`. `true` only for a deliberate one-off test |
| `DB_RELEASES_DIR` | Optional override of the release folder |
| `ADMIN_TOTP_ENCRYPTION_KEY` | Already required for admin MFA |

The backend checks that the backup folder sits on a different filesystem from the container root; on ephemeral storage it refuses to back up in production.

## 7. Authorization and security

- Super Admin only (plus optional email allowlist); every denial is audited.
- Every state-changing call needs the `X-FXH-Database-Action: 1` header and an allowed `Origin` (CSRF), and is rate limited (30 per 15 min).
- Apply, resume, backup, download and rollback require the admin password again, plus the TOTP code when MFA is enrolled (6 attempts per 15 min; the dialog then shows "Too many confirmation attempts"). Verifying a backup is read-only and needs no re-confirmation.
- Backup download uses a single-use token valid for 5 minutes.
- Every action is written to the admin audit log.
- Release packages contain no customer data, credentials, cost/profit fields, supplier sources or payment details; the validator rejects a package that does.

## 8. Backups and recovery

Format: gzip JSON lines (`*.fxhbak.gz`) plus a `*.manifest.json` sidecar with per-collection counts and SHA-256. Written in pure Node (no `mongodump` in the container), then re-read and verified before it counts.

Restore one (catastrophic recovery, outside the admin panel, maintenance window):

```powershell
# take the site offline first; restore into a NEW database, check it, then switch MONGO_URI
# 1. verify the file (also available as "Verify" in the admin panel)
# 2. restore into an empty database (inserts only, never drops):
node -e "const {MongoClient}=require('mongodb');const b=require('./database/backupManager');(async()=>{const c=await MongoClient.connect(process.env.RESTORE_URI);await b.restoreBackupFile(process.argv[1],c.db(process.argv[2]));await c.close();console.log('restored')})()" /app/backups/<file>.fxhbak.gz <new-db-name>
```

A server crash or restart during a job: on start-up (and on every status request) stale jobs are marked *interrupted*. An interrupted release shows **Resume**; resuming re-validates, takes a new backup and continues from the journal.

## 9. Rollback

Available for the **most recent** applied release only. It takes a pre-rollback backup, then reverts journal entries newest-first, each with compare-and-set:

| Change | Rollback |
|---|---|
| Field updates (content, price, settings) | Previous value restored |
| Stock changes | Previous value restored with an inventory transaction |
| Created product / variant / category | Archived / disabled / inactive (never deleted) |
| Media files, SKU counter, indexes | Kept (harmless, and other data may depend on them) |

If production changed a field after the release, that field is left alone and the rollback ends as `rollback_partial` with the list.

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Backup storage is not ready" | `BACKUP_STORAGE_ROOT` unset, not writable, not persistent, or low on disk |
| Release not listed | Folder missing from the image or invalid; run `npm run db:validate` locally |
| "Checksum mismatch" | release.json was edited after generation; regenerate a new version |
| Apply refused: "another job is running" | Wait, or after a crash reload the page (recovery releases stale locks after ~3 min) |
| Many inventory conflicts | Baseline snapshot is old; take a fresh production backup and regenerate (new version) |
| Product created as draft | Its image was missing or did not match; fix media and ship it in a later release |

## 11. Limitations

- A standalone MongoDB has no multi-document transactions; safety then relies on the journal and compare-and-set (each single write is atomic).
- Rollback is not a point-in-time restore: it reverts this system's own writes only. Full restore uses a backup.
- Media files are not removed on rollback.
- Admin MFA is enforced at re-confirmation only for accounts that have enrolled TOTP. Enrol MFA on every super admin before using this in production.

## 12. Tests

```powershell
cd backend
npx jest __tests__/dbReleasePlanner.spec.js
$env:DB_RELEASE_TEST_MONGO_URI='mongodb://127.0.0.1:27017/fastxhorizon_dbrelease_test'; npx jest __tests__/dbReleaseEngine.integration.spec.js --runInBand
```

The planner suite includes a randomised proof (400 rounds) that incremental releases never write inventory fields. The integration suite covers authorization/CSRF/MFA, initial sync then incremental, replay refusal, approved stock conflicts, a checkout racing an update, concurrent starts, crash recovery and resume, backup failure, backup corruption, missing media, tampered checksums and rollback.
