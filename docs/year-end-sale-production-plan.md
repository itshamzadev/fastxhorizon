# Grand Year-End Sale 2026 — Production Plan

**Status: NOT deployed.** Nothing may be deployed, pushed or switched on in production without the owner's explicit approval.

## What production needs

| Item | Change |
|---|---|
| Backend code | the files listed in `year-end-sale-theme.md` (model, service, public and admin routes, `index.js` mount) |
| Storefront build | new campaign provider, sale components and `sale-theme.css`; changes to `App.jsx`, `HomePremium.jsx` and `AnnouncementBar.jsx` |
| Admin build | Storefront → Seasonal Campaigns page and navigation |
| Database | **one new collection** `seasonalcampaigns` (unique index on `slug`, created automatically by the backend). No existing collection or document changes |
| Media | the two hero crops (`0827090c…e24d9.webp` desktop, `2cc0d4ac…68e72.webp` mobile, plus originals) **or** re-upload them in the production admin from `frontend/public/editorial/luxury-textile.jpg` (crop details in `frontend/public/editorial/ASSET_MANIFEST.md`). Uploads go to `MEDIA_STORAGE_ROOT/products` (+ `originals`) on the persistent mount, like product images |
| Config | admin: optional `VITE_STOREFRONT_URL=https://www.fastxhorizon.com` so "Preview draft" opens the live storefront (defaults to `http://localhost:3000`) |

**MongoDB 7.0 compatibility:** only basic CRUD (`find`, `findOne`, `insert`, `save`, `updateMany`, `countDocuments`) and an aggregation with `$match`, `$unwind`, `$group`, `$sort`, `$limit` (for best sellers). There are no 8.x features and no index changes beyond the unique `slug` index.

**Independent of the catalogue migrations.** The theme works with or without the Winter Collection in production. Its Winter Collection section and showcase simply stay empty until those 29 products exist.

## Deployment order (after approval)

1. Back up production (provider snapshot + `scripts/catalog-upgrade/backup.js`) and the media folder.
2. Deploy the **backend**, then check:
   - `GET /api/storefront/campaign` → `{"active": false, …}` with `Cache-Control: no-store`;
   - `GET /api/admin/storefront/campaigns` without a session → 401.
3. Deploy the **storefront** build. Check that the site looks exactly as before (theme OFF).
4. Deploy the **admin** build. Open Storefront → Seasonal Campaigns and click **Create Grand Year-End Sale 2026** (draft, OFF). Do not copy the local campaign document; create it in production through the admin.
5. Upload the hero images, set the featured categories and products, and review the copy.
6. Use **Preview draft** on desktop and phone. Check the home, shop, a winter product, cart and checkout while signed in.
7. When the owner approves: set the schedule, **Publish**, **Switch ON**.
8. Check the live site in a private window, then **Switch OFF** if anything looks wrong.

## Rollback

| Situation | Action |
|---|---|
| Anything wrong with the live theme | Admin → **Switch OFF**. The normal theme returns on the next page load; no deploy needed |
| Content wrong | Switch OFF or Unpublish, fix the draft, preview, publish again |
| Code problem | Redeploy the previous backend, storefront and admin builds. The `seasonalcampaigns` collection is ignored by old code and can stay |
| Remove the feature completely | Redeploy the previous builds; optionally drop `seasonalcampaigns` (owner decision; nothing else references it) |

## Caching

- The campaign API sends `Cache-Control: no-store`. A CDN or proxy in front of `/api` must not cache `/api/storefront/campaign`, or switching would be delayed.
- The storefront HTML/JS build is unchanged by switching, so no CDN purge is needed to turn the theme on or off.

## Owner decisions before going live

- Final dates (prefilled end: 31 Dec 2026 23:59 PKT; start empty).
- Hero images: the licensed fabric photo is set on the local draft; keep it or replace it with campaign photography.
- Featured categories and products. The local draft has Suits, Jewellery and Watches plus six SKUs as a suggestion; production starts from the template.
- Whether to show the countdown.
- Whether any **real** product discounts will be configured. The theme itself advertises none.
