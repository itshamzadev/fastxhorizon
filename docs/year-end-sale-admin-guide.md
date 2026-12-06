# Seasonal Campaigns — Admin Guide

**Where:** Admin panel → **Storefront → Seasonal Campaigns** (`/dashboard/storefront/campaigns`).
**Who:** Super Admins, or admins with the `settings.manage` permission. Everyone else gets "Administrator permission required". Every change is recorded in the admin audit log.

The campaign **never changes product prices or stock**. Real discounts belong in product pricing.

## The status card

| Badge | Meaning |
|---|---|
| **Off** | Customers see the normal website. |
| **On — not published** | Switched on, but nothing is published, so customers still see the normal website. |
| **Scheduled** | On and published; the sale theme starts automatically at the start time. |
| **Live** | Customers see the sale theme now. |
| **Ended** | The end time has passed, so the normal website is back automatically. |

Buttons:
- **Switch ON / Switch OFF:** the owner switch. Turning it on asks for confirmation. Switching OFF restores the normal theme on customers' next page load; open tabs follow within moments of becoming active.
- **Publish draft:** makes the saved draft live (it is checked again first). It's disabled while there are unsaved edits.
- **Unpublish:** removes the published content (the customer view becomes normal).
- **Preview draft:** opens a private preview in a new tab (see below).

## Going live — step by step

1. **Edit the draft** (title, texts, buttons, images, colours, sections, featured items), then **Save draft**.
2. **Preview draft.** Check the homepage and a few pages on desktop and phone. The orange bar says customers cannot see the preview. Use **Exit preview** when done.
3. **Set the schedule** (Pakistan time), then **Save schedule**.
   - Empty start: live as soon as it is published and switched on.
   - End: the theme turns itself off at that moment. Prefilled: **31 Dec 2026, 23:59 PKT**.
4. **Publish draft.**
5. **Switch ON** and confirm. The badge shows Live (or Scheduled if the start is in the future).
6. Open the storefront and refresh to see it.

**To stop the sale at any time:** Switch OFF. Nothing else is needed.

## Editing content

| Field | Notes |
|---|---|
| Title / tagline / hero text | Plain text (no `<` `>`). **Percentages and discount claims are rejected** (e.g. "50%", "% off"). |
| Announcement bar text | Replaces the normal announcement bar while live. Leave empty for no bar. |
| Main / second button | A label plus a destination: a site path such as `/collections/new-winter-collection`, `/shop`, `/shop?categoryPath=jewellery`, or an `https://` link. |
| Hero images | **Upload** PNG, JPEG or WebP (up to 5 MB, at least 600 px wide; stored as optimised WebP), or paste an `https://` image link. Desktop should be wide (about 2400×1000); mobile is optional and portrait (about 1080×1350). Without an image, the desktop hero shows three New Winter Collection products. |
| Hero image description | Alt text for screen readers. |
| Theme colours | Five colours. **Reset to Year-End palette** restores navy #111827, gold #D6A54D, ivory #FFF9EF, white #FFFFFF, charcoal #20232A. Keep text readable against its background. |
| Homepage sections | Turn each section on or off. *Best sellers* appears only when there are at least 4 products with payment-verified orders. |
| Countdown | Shows days, hours and minutes until the end time. Only shown if an end time is set. |
| Featured categories | Tick up to 6. Each shows its real product count and a product image. |
| Featured products | SKUs, one per line, up to 12 (e.g. `FXH-FXH-WC-0001`). Only active products are accepted. |
| Promotions | Up to 4 text cards with an optional button. Describe offers only if they really exist in product pricing. |
| Benefits | Up to 6 short statements. Keep them true (e.g. secure checkout, delivery across Pakistan, Request This Product, customer support). |

Validation problems appear next to the field when you save.

## Private preview

- Valid for **24 hours**. Creating a new preview replaces the previous link.
- Works whether the campaign is on or off, published or not.
- The link opens in the browser tab it is used in and stays in preview while you browse that tab. Other people, and your other tabs, see the public site.
- Search engines are told not to index preview responses.

## Good practice

- Upload a hero image made for the campaign. Avoid text baked into the image, since it can't be read on small screens or by screen readers.
- Do not advertise percentages unless real, validated discounts are configured on the products.
- Switch OFF and Unpublish when the season ends if you also want to clear the published content. The end time already turns the theme off automatically.

## Local helper (developers only)

`backend/scripts/seasonal-campaign/campaign-cli.js` applies the same rules to the **local** database and refuses non-local databases: `status`, `create-template`, `publish`, `unpublish`, `enable`, `disable`, `schedule --start= --end=` (PKT), `preview`, `set-featured --categories= --products=`, `reset-to-initial`.
