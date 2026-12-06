# Grand Year-End Sale 2026 — Testing Record

**Date:** 2026-11-22 · **Environment:** localhost only (storefront :3000, admin :5173, API :5000, MongoDB `fastxhorizon_working`). Admin API end-to-end ran on the scratch database `fastxhorizon_wc_rehearsal` (API :5055).

## Safety checkpoint (taken before any change)

- Database backup (verified identical): `E:\FXH GIT RECOVERY\fxh-backups\fastxhorizon_working-2026-11-22T05-27-34-541Z`
- In the same folder:
  - `source-checkpoint.tar`: 132 modified or untracked source files at the start;
  - `checkpoint-files.txt`: their list;
  - `git-head.txt`: commit `7fe44f4`.
- Baseline before the work: backend 108 passed / 0 failed; frontend 65/65 (serial); admin 31/31; storefront and admin builds passing.

## Automated tests

| Suite | Result |
|---|---|
| Backend (`jest --runInBand`) | **121 passed**, 5 skipped, 0 failed. New: `seasonalCampaign.spec.js`, 13 tests: Karachi↔UTC conversion; off / unpublished / scheduled / live / expired; validation (percentage claims, markup, unsafe links, bad colours, unknown categories/products); public endpoint serves the published copy only, inactive outside the window, `no-store`; private preview needs a valid token (`noindex`); admin routes need a session (401) and `settings.manage` (403) |
| Storefront (`jest --runInBand`) | **70/70.** New: `SaleTheme.test.js`, 5 tests: OFF shows the normal home and announcement; ON shows hero, CTAs, announcement, winter section and theme variables, with no %/savings text; four-way switching without reload; private preview; normal fallback when the API fails |
| Admin (`vitest`) | **35/35.** New: `seasonal-campaigns.test.tsx`, 4 tests: create from template; switching ON needs confirmation; draft save with SKUs (publish disabled while unsaved); server field errors displayed |
| Storefront build | Passes. Only warning: existing duplicate `variantId` key in `Checkout.jsx` |
| Admin build (`tsc -b && vite build`) and ESLint on the new feature | Pass |

In the default *parallel* frontend run, `Login` and `Shop › paginates` occasionally exceed the 5 s Jest timeout under CPU load. This was already the case before; they pass serially.

## Browser end-to-end (Chromium, real localhost pages): 65/65 passed

The campaign state was switched with the local campaign tool between steps. Browser writes to the API were blocked.

- **Initial state:** campaign exists as a draft, OFF and unpublished. No sale class; normal hero.
- **Publish + switch ON (no rebuild, just reload):**
  - sale theme applied;
  - title, tagline and both CTAs (correct destinations) shown;
  - campaign announcement bar;
  - categories, New Winter Collection and featured-products sections present;
  - best sellers hidden (no verified orders);
  - existing home sections still follow.
- **Campaign content has no percentage, savings or urgency claims.** Existing non-winter products in the normal home sections keep their own pre-existing Stock Manager compare-at badges. The theme doesn't change them.
- **Pages under the theme:** shop, collection, search, category, cart and checkout all render. Checkout redirected to login because the test browser was not signed in, so the checkout page *itself* was not seen styled.
- **Product page:** an out-of-stock winter product still can't be added to the cart ("Request This Product" shown), with no "% OFF".
- **Keyboard and contrast:**
  - the main CTA is reachable with Tab and shows a 3 px focus outline;
  - contrast ≥ 4.5:1 (announcement 13.93, section label 5.44, section title 16.94, benefit text 16.94, promotion text 8.22).
- **No horizontal overflow** at 320×640, 360×780, 390×844, 430×932, 280×653 (folded), 884×1104 (unfolded), 768×1024, 1366×900 and 2560×1300, on both the home and collection pages.
- **Reduced motion:** sale transitions are 0 s.
- **Switching:** 4 OFF→ON cycles correct. An already-open tab picked up OFF when it became visible again, without a reload.
- **Scheduling (PKT):**
  - future start → scheduled, normal theme;
  - end in the past → ended, normal theme;
  - **expiry while the page was open → the theme switched off at the end time**;
  - schedule restored to 31 Dec 2026 23:59.
- **Private preview:**
  - the link shows the draft with the preview notice and stays in preview while navigating;
  - another visitor sees the normal theme, and the public API stays inactive;
  - an invalid token → 404;
  - "Exit preview" returns to the public theme.
- **After all switching:** the OFF header and hero are **pixel-identical** to the original (0 differing bytes). Final state: draft, OFF, unpublished.

Screenshots were reviewed for home (desktop and 6 phone/tablet sizes), shop, product page and cart. Two issues were found and fixed:
1. The Shop page title was unreadable on the navy band (an `!important` conflict). Fixed.
2. The empty desktop hero now shows three real winter products; "YEAR-END" no longer splits across lines.

## Admin API end-to-end (real backend + MongoDB, scratch DB): 19/19 passed

1. 401 without a session.
2. Admin lists campaigns.
3. Template created (draft, OFF).
4. Draft saved with a featured category and two SKUs.
5. "Up to 50% OFF" rejected with a field message.
6. ON without publishing → still the normal theme.
7. Publish → storefront live with the admin's content (featured winter products show no compare-at price).
8. Editing the draft doesn't change the live site until published.
9. The preview shows the unpublished draft.
10. Publishing updates the storefront.
11. Hero upload → WebP served from `/media/products`.
12. A non-image upload is rejected (415).
13. Future start → scheduled.
14. End in the past → ended.
15. End before start is rejected.
16. Schedule restored → live.
17. Switch OFF → normal immediately.
18. All 12 changes audit-logged.
19. The temporary admin session was deleted afterwards.

## Data integrity

- `winter-collection verify`: 348 original products byte-identical; 29 winter products and 40 variants intact; 377 total; no duplicate SKUs or slugs; media present. Orders, users, payments, refunds, admins, requests, reviews, offline sales and inventory transactions unchanged.
- Every collection that existed before this work is **byte-identical** to the pre-work checkpoint. The only database addition is the new `seasonalcampaigns` collection, with one document: Grand Year-End Sale 2026 (draft, OFF, unpublished).

## Hero image (added after the first review)

The draft hero uses the licensed editorial photo `luxury-textile.jpg` (desktop and mobile crops).

- **Contrast:** measured against the actual pixels behind the hidden text (95th-percentile brightness). Label 6.5–10.8:1, title 9.4–12.1:1, tagline 8.5–10.1:1, hero text 9.9–14.3:1 at 1366, 2560, 390 and 320 px.
- **Adjustments made to reach that:**
  - a darker mobile overlay;
  - a solid light-gold tagline and lighter label over photos;
  - the full 1800 px image on screens of 1700 px and wider.
- **After the change:** the browser end-to-end check still passed 65/65, and the admin flow 18/18 (with a real upload through the shared `campaignMedia` helper).

## Not verified

- The admin **page in a real browser while logged in.** No admin credentials were used. The page is covered by component tests, typecheck and build, and its API by the end-to-end run above.
- The **checkout page while signed in** under the sale theme (the sale CSS only changes borders and accents there).
- Real devices and Safari/Firefox. Only Chromium device emulation was used.
