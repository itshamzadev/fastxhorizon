# Grand Year-End Sale 2026 — Seasonal Theme

**Status (2026-11-22): implemented locally, OFF.** The campaign exists as an unpublished draft that is switched off, so the public site shows the normal FastXHorizon theme. Nothing is deployed or pushed.

## What it is

An admin-managed **seasonal campaign system** with one campaign prepared: **GRAND YEAR-END SALE 2026 — "The Final Deals of 2026"**.

- **Sale OFF** (default): the normal website, unchanged. In normal mode none of the sale styles match and no sale components render. The normal header and hero were verified pixel-identical after repeated switching.
- **Sale ON:** a coordinated navy / champagne-gold / ivory theme, a campaign announcement bar, a seasonal homepage and themed shop, product, cart, footer and checkout styling. Shopping, accounts, cart and checkout work exactly as before.

Switching is instant and needs no rebuild or redeploy: the storefront asks the server on every page load (and when a tab becomes visible again, and every 5 minutes).

## How activation is decided

The **server** decides, using its own clock, on every request to `GET /api/storefront/campaign` (sent with `Cache-Control: no-store`):

```
live = switched ON  AND  published  AND  (no start OR now ≥ start)  AND  (no end OR now < end)
```

| Admin state | Customers see |
|---|---|
| Switch OFF | normal theme |
| Switch ON, nothing published | normal theme |
| ON + published, before the start | normal theme ("Scheduled") |
| ON + published, between start and end | **sale theme** ("Live") |
| ON + published, after the end | normal theme automatically ("Ended") |

- Times are entered and shown in **Asia/Karachi (PKT)** and stored as UTC instants. Expiry needs no scheduled job: the first request after the end time is already normal. An open page also switches back at the end time, using the server's clock.
- Only one campaign can be switched on at a time.
- If the campaign check fails (network error), the storefront falls back to the normal theme.

## Draft → preview → publish

- Admins edit a **draft**. Customers only ever see the **published** copy.
- **Preview draft** creates a private link (`/?campaignPreview=<token>`). It is valid for 24 hours, the server stores only its SHA-256 hash, and the API marks it `noindex`. It works even while the campaign is OFF or unpublished, shows a "Preview — customers cannot see this" banner, and has an Exit button. Other visitors are not affected.
- **Publish** re-validates the draft and copies it to the published content.

## Honesty rules built in

- **The theme never changes prices, stock or what can be bought.** Out-of-stock products stay unpurchasable with "Request This Product".
- **Campaign text cannot contain percentage or discount claims:** the server rejects text such as "50%" or "% off". Links must be site paths or https URLs, and text is plain (no markup).
- **Best sellers** are computed only from **payment-verified** orders and appear only when at least 4 such products exist. Today there are none, so the section stays hidden.
- **Countdown** appears only if enabled, and counts to the real configured end time.
- The Winter Collection's unverified label prices stay hidden (policy from 2026-11-22), including inside campaign sections.

## Seasonal homepage (when live)

1. Announcement bar with the campaign text, static (no marquee).
2. Hero: title, tagline, text, main CTA **Shop Winter Collection** (→ `/collections/new-winter-collection`), second CTA **Browse all products** (→ `/shop`), and the optional countdown. The draft's hero image is the site's licensed editorial photo of embroidered, sequined fabrics (`frontend/public/editorial/luxury-textile.jpg`, Pexels, Markus Winkler): a wide desktop crop and a portrait mobile crop. Text contrast over the photo was measured at 6.5:1 or better from 320 px to 2560 px. If the image is removed, the desktop hero shows three real New Winter Collection products instead.
3. Seasonal featured categories (admin-selected; real counts and images).
4. New Winter Collection (8 products from the collection).
5. Featured products (admin-selected by SKU).
6. Selected promotions (admin text cards).
7. Best sellers (verified data only).
8. Trust and shopping benefits.
9. The existing homepage sections follow, unchanged.

Every section can be switched off individually in the admin.

## Pages styled while live

Announcement bar, header and navigation, homepage, product cards, shop, search, category and collection pages, product detail pages, cart, checkout (visual only: borders and accents) and footer.

The normal stylesheet is not edited. All sale rules live in `frontend/src/styles/sale-theme.css` and are scoped under `.fxh-sale`, which is set on `<html>` only while live or previewing. The admin can change the five theme colours, which are applied as CSS variables.

## Accessibility and responsiveness (verified)

- No horizontal overflow at 280 (folded phone), 320, 360, 390, 430, 768, 884 (unfolded), 1366 and 2560 px wide.
- Contrast is at least 4.5:1 for all sale text checked (announcement 13.9:1, section labels 5.4:1, titles 16.9:1).
- Visible keyboard focus (3 px gold outline).
- `prefers-reduced-motion` disables the sale transitions.
- The hero title keeps its exact text as the accessible name.
- Images use responsive WebP variants; no new fonts or frameworks.

## Code changes

| Area | Files |
|---|---|
| Model | `backend/models/seasonalCampaign.js` (new collection `seasonalcampaigns`) |
| Rules | `backend/services/seasonalCampaign.js` (state, PKT time, validation, preview token, Year-End 2026 template) |
| Public API | `backend/routes/storefront.js` (`GET /api/storefront/campaign`), `backend/routes/products.js` (exports the existing product serializer) |
| Admin API | `backend/routes/campaignsAdmin.js` (new), mounted in `backend/index.js` at `/api/admin/storefront/campaigns` |
| Local tool | `backend/scripts/seasonal-campaign/campaign-cli.js` (incl. `set-hero`) |
| Image storage | `backend/services/campaignMedia.js` (shared by the admin upload and the CLI) |
| Storefront | `frontend/src/context/CampaignContext.jsx`, `frontend/src/components/sale/SaleHome.jsx`, `frontend/src/components/sale/CampaignPreviewBanner.jsx`, `frontend/src/styles/sale-theme.css` (all new); `frontend/src/App.jsx`, `frontend/src/pages/HomePremium.jsx`, `frontend/src/components/AnnouncementBar.jsx` |
| Admin | `admin/src/features/campaigns/campaigns.service.ts`, `admin/src/features/campaigns/pages/SeasonalCampaignsPage.tsx` (new); `admin/src/config/navigation.ts`, `admin/src/app/router/index.tsx`, `admin/src/styles/pages.css`, `admin/vite.config.ts` (dev proxy for `/media`) |
| Tests | `backend/__tests__/seasonalCampaign.spec.js`, `frontend/src/tests/SaleTheme.test.js`, `admin/tests/seasonal-campaigns.test.tsx` |

See also: [admin guide](year-end-sale-admin-guide.md) · [testing](year-end-sale-testing.md) · [production plan](year-end-sale-production-plan.md).
