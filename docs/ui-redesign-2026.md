# Storefront UI redesign 2026 (local only)

Status: implemented on localhost. Not deployed and not pushed.

## Direction
- Modern premium fashion: ink #161616, bronze accent #8B6A3E, warm canvas #F7F4EF.
- Fonts: Cormorant headings with sans-serif body text; square buttons.
- Applies to all customer pages: home, shop/collection/search, PDP, cart/checkout (visual only), auth, wishlist, info/policy pages and 404.
- The Year-End Sale is a seasonal layer. `html.fxh-sale` re-maps the `--fx-*` tokens, so the same layout switches to the sale palette when a campaign is live.

## Files
- New: `frontend/src/styles/design-system.css` (tokens, header, drawer, footer, cards, home sections, shop layout, legacy page restyles).
- Rewritten: `NavigationBar.jsx`, `Footer.jsx`, `ProductCard.jsx`, `pages/HomePremium.jsx`.
- Edited:
  - `App.jsx` (MUI theme and CSS import order);
  - `Shop.jsx` (layout wrappers);
  - `ProductDetails.jsx`, `SearchResults.jsx`, `RequestProductDialog.jsx`, `AnnouncementBar.jsx` (hex colours replaced with tokens);
  - `styles/sale-theme.css` (sale token layer).
- Tests: the NavigationBar, Footer and Home snapshots were updated; `SaleTheme.test.js` now uses `home-hero`.
- No backend, database, pricing, cart, checkout-logic or payment changes.

## Verification
- Frontend Jest: 70/70 (run with `--runInBand`).
- `npm run build`: OK. The only warning is the existing duplicate `variantId` in `Checkout.jsx`.
- Screenshots: 60 shots (15 pages × desktop/mobile × normal/sale). No horizontal overflow and no page errors.
- Sale-theme checks: 65/65.

## Rollback
The checkpoint `fxh-backups/ui-redesign-checkpoint-2026-11-22/frontend-src-before.tar` restores `frontend/src` as it was before the redesign. `git-head.txt` records the HEAD at that point.
