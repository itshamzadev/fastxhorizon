# Database release 1.1.0 (INCREMENTAL_UPDATE)

Price corrections: storefront card price aligned with checkout price for 35 products (BN-0276 to BN-0309, BN-0346 to BN-0348) and BN-0282; typo prices fixed for BN-0228, BN-0260 and BN-0278.

- Release ID: `fxh-db-1.1.0-catalog-update`
- Created: 2026-12-07T15:49:39.338Z
- Baseline: local restore fxh_prod_baseline_20261204 (snapshot 2026-12-04T15:52:42.703Z)
- Checksum (sha256): `ce3793869160c61842b99f1106f3f453b3f1994b8ccfec80a34361d4e2dc0d82`
- Dependencies: fxh-db-1.0.0-initial-catalog-sync

## Contents

| Item | Count |
|---|---|
| Local products | 406 |
| Products in production baseline | 377 |
| New products | 29 |
| Existing products with content updates | 38 |
| New variants | 4 |
| Required media / packaged | 29 / 29 (7.0 MB) |
| New categories / category updates | 8 / 0 |
| New brands | Nishat, KAMS Botanics, Elaaf |
| Price changes | 71 |
| Proposed initial inventory adjustments | 0 |
| Inventory differences protected (not applied) | 294 |
| Storefront setting changes | 0 |
| SKU counter raises | 1 |

## Protected collections (never read or written)

`users`, `orders`, `paymentsubmissions`, `paymentconfigurations`, `refunds`, `admins`, `adminsessions`, `admindevices`, `admindevicesessions`, `adminauditlogs`, `adminnotifications`, `adminnotificationoutboxes`, `customermessages`, `newslettersubscribers`, `newslettercampaigns`, `arrangementrequests`, `offlinesales`, `reviews`, `stocksyncevents`, `stockmanagerdevices`, `stockmanageridentities`, `metaevents`, `tiktokevents`, `catalogimports`

## Not included

- Products only in production (never deleted): 0
- Excluded test/demo products: 0
- Products without SKU (cannot be matched): 0
- Category structure differences (not moved): 0
- Other field differences ignored (not on the allowlist): draftSellingPrice ×3, status ×1
- Missing local media: 0

Payment configuration, payment methods and account details are never part of a release.
