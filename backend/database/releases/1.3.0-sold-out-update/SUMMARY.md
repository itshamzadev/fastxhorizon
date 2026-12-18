# Database release 1.3.0 (INCREMENTAL_UPDATE)

Mark sold-out suits as sold out in production

- Release ID: `fxh-db-1.3.0-sold-out-update`
- Created: 2026-12-18T13:52:48.402Z
- Baseline: local restore fxh_prod_baseline_20261204 (snapshot 2026-12-04T15:52:42.703Z)
- Checksum (sha256): `dd696d32e75646e783160693a2c992f345112ee11a6b4edfc95f0264ff000257`
- Dependencies: fxh-db-1.2.0-catalog-update

## Contents

| Item | Count |
|---|---|
| Local products | 407 |
| Products in production baseline | 377 |
| New products | 0 |
| Existing products with content updates | 0 |
| New variants | 0 |
| Required media / packaged | 0 / 0 (0.0 MB) |
| New categories / category updates | 0 / 0 |
| New brands | 0 |
| Price changes | 0 |
| Proposed initial inventory adjustments | 0 |
| Inventory differences protected (not applied) | 298 |
| Storefront setting changes | 0 |
| SKU counter raises | 0 |
| Marked sold out (products + variants) | 13 |

## Protected collections (never read or written)

`users`, `orders`, `paymentsubmissions`, `paymentconfigurations`, `refunds`, `admins`, `adminsessions`, `admindevices`, `admindevicesessions`, `adminauditlogs`, `adminnotifications`, `adminnotificationoutboxes`, `customermessages`, `newslettersubscribers`, `newslettercampaigns`, `arrangementrequests`, `offlinesales`, `reviews`, `stocksyncevents`, `stockmanagerdevices`, `stockmanageridentities`, `metaevents`, `tiktokevents`, `catalogimports`

## Not included

- Products only in production (never deleted): 0
- Excluded test/demo products: 0
- Products without SKU (cannot be matched): 0
- Category structure differences (not moved): 0
- Other field differences ignored (not on the allowlist): merchantId ×377, draftSellingPrice ×3, status ×1
- Missing local media: 0

Payment configuration, payment methods and account details are never part of a release.

## Marked sold out

Numeric stock is set to 0 and availability to OUT_OF_STOCK in production. Stock is never raised.

| SKU | Product | Variants |
|---|---|---|
| FXH-FXH-EL-0364 | yes | - |
| FXH-FXH-BN-0365 | yes | FXH-FXH-BN-0365 |
| FXH-FXH-BN-0317 | yes | FXH-FXH-BN-0317 |
| FXH-FXH-BN-0227 | yes | FXH-FXH-BN-0227 |
| FXH-FXH-BN-0281 | yes | FXH-FXH-BN-0281 |
| FXH-FXH-BN-0222 | yes | FXH-FXH-BN-0222 |
| FXH-FXH-BN-0282 | no | FXH-FXH-BN-0282-01, FXH-FXH-BN-0282-03 |
