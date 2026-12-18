# Database release 1.2.0 (INCREMENTAL_UPDATE)

Custom mug and catalog updates

- Release ID: `fxh-db-1.2.0-catalog-update`
- Created: 2026-12-18T08:14:16.813Z
- Baseline: local restore fxh_prod_baseline_20261204 (snapshot 2026-12-04T15:52:42.703Z)
- Checksum (sha256): `3324dc55569dd14055584879fa1b1e6c22cef5586e5033f78800b7cf30829d00`
- Dependencies: fxh-db-1.1.0-catalog-update

## Contents

| Item | Count |
|---|---|
| Local products | 407 |
| Products in production baseline | 377 |
| New products | 30 |
| Existing products with content updates | 38 |
| New variants | 4 |
| Required media / packaged | 33 / 33 (7.3 MB) |
| New categories / category updates | 10 / 0 |
| New brands | Nishat, KAMS Botanics, Elaaf, FASTXHORIZON |
| Price changes | 71 |
| Proposed initial inventory adjustments | 0 |
| Inventory differences protected (not applied) | 298 |
| Storefront setting changes | 0 |
| SKU counter raises | 1 |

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
