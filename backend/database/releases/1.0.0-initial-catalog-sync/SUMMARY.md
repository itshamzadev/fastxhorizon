# Database release 1.0.0 (INITIAL_CATALOG_SYNC)

Initial catalog synchronization: brings the production catalog in line with the approved local catalog (new products, categories, media, approved inventory adjustments, SKU counter and indexes).

- Release ID: `fxh-db-1.0.0-initial-catalog-sync`
- Created: 2026-12-06T05:27:47.250Z
- Baseline: Production backup 2026-12-04 (FXH_FULL_BACKUP/fastxhorizon.archive.gz) (snapshot 2026-12-04T15:52:42.703Z)
- Checksum (sha256): `3780f2c0035d29d3ce56b16a27c95e5cdc42506c66179954a27de62e0f91b5bf`
- Dependencies: none

## Contents

| Item | Count |
|---|---|
| Local products | 406 |
| Products in production baseline | 377 |
| New products | 29 |
| Existing products with content updates | 0 |
| New variants | 4 |
| Required media / packaged | 29 / 29 (7.0 MB) |
| New categories / category updates | 8 / 0 |
| New brands | Nishat, KAMS Botanics, Elaaf |
| Price changes | 0 |
| Proposed initial inventory adjustments | 284 |
| Inventory differences protected (not applied) | 0 |
| Storefront setting changes | 0 |
| SKU counter raises | 1 |

## Protected collections (never read or written)

`users`, `orders`, `paymentsubmissions`, `paymentconfigurations`, `refunds`, `admins`, `adminsessions`, `admindevices`, `admindevicesessions`, `adminauditlogs`, `adminnotifications`, `adminnotificationoutboxes`, `customermessages`, `newslettersubscribers`, `newslettercampaigns`, `arrangementrequests`, `offlinesales`, `reviews`, `stocksyncevents`, `stockmanagerdevices`, `stockmanageridentities`, `metaevents`, `tiktokevents`, `catalogimports`

## Not included

- Products only in production (never deleted): 0
- Excluded test/demo products: 0
- Products without SKU (cannot be matched): 0
- Category structure differences (not moved): 0
- Other field differences ignored (not on the allowlist): none
- Missing local media: 0

Payment configuration, payment methods and account details are never part of a release.

## Proposed initial inventory adjustments

Applied only where production still has the snapshot value and no orders were placed since; otherwise shown as a conflict for explicit approval in the dashboard.

| SKU | Variant | Changes |
|---|---|---|
| FXH-FXH-AT-0001 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0002 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0003 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0004 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0005 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0006 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0007 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0008 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0009 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0010 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0011 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0012 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0013 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0014 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0015 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0016 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0017 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0018 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0019 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0020 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0021 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0022 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0023 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0024 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0025 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0026 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0027 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0028 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0029 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0030 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0031 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0032 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0033 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0034 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0035 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0036 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0037 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0038 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0039 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0040 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0041 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0042 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0043 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0044 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0045 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0046 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0047 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0048 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0049 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0050 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0051 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0052 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0053 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0054 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0055 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0056 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0057 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0058 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0059 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0060 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0061 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0062 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0063 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0064 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0065 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0066 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0067 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0068 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0069 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0070 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0071 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0072 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0073 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0074 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0075 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0076 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0077 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0078 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0079 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0080 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0081 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0082 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0083 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0084 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0085 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0086 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0087 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0088 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0092 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0093 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0094 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0095 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0096 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0097 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0098 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0099 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0100 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0101 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0102 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0103 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0104 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0105 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0106 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0107 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0108 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0109 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0110 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0111 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0112 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0113 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0114 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0115 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0116 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0117 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0118 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0119 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0120 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0121 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0122 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0123 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0124 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0125 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0126 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0127 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0128 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0129 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0130 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0131 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0132 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0133 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0134 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0135 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0136 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0137 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0138 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0139 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0140 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0141 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0142 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0143 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0144 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0145 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0146 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0147 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0148 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0149 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0150 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0151 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0152 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0153 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0154 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0155 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0156 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0157 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0158 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0159 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0160 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0161 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0162 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0163 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0164 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0165 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0166 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0167 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0168 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0169 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0170 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0171 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0172 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0173 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0174 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0175 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0176 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0177 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0178 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0179 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0180 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0181 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0182 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0183 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0184 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0185 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0186 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0187 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0188 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0189 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0190 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0191 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0192 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0193 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0194 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0195 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0196 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0197 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0198 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0199 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0200 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0201 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0202 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0203 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0204 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0205 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0206 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0207 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0208 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0209 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-AT-0210 |  | availabilityStatus: "AVAILABLE_TO_ORDER" -> "IN_STOCK"; inventoryMode: "SUPPLIER_BASED" -> "AVAILABILITY_BASED" |
| FXH-FXH-BN-0271 |  | availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0275 |  | availabilityStatus: "OUT_OF_STOCK" -> "IN_STOCK" |
| FXH-FXH-BN-0282 |  | stock: 2 -> 0; availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0282 | FXH-FXH-BN-0282-01 | stock: 1 -> 0; availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0282 | FXH-FXH-BN-0282-02 | stock: 1 -> 0; availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0282 | FXH-FXH-BN-0282-03 | stock: 1 -> 0; availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0282 | FXH-FXH-BN-0282-04 | stock: 1 -> 0; availabilityStatus: "IN_STOCK" -> "OUT_OF_STOCK" |
| FXH-FXH-BN-0325 |  | availabilityStatus: "OUT_OF_STOCK" -> "IN_STOCK" |
| FXH-FXH-WC-0001 |  | stock: 50 -> 5 |
| FXH-FXH-WC-0001 | FXH-FXH-WC-0001-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0001 | FXH-FXH-WC-0001-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0001 | FXH-FXH-WC-0001-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0001 | FXH-FXH-WC-0001-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0001 | FXH-FXH-WC-0001-05 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 |  | stock: 60 -> 6 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-05 | stock: 10 -> 1 |
| FXH-FXH-WC-0002 | FXH-FXH-WC-0002-06 | stock: 10 -> 1 |
| FXH-FXH-WC-0003 |  | stock: 40 -> 4 |
| FXH-FXH-WC-0003 | FXH-FXH-WC-0003-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0003 | FXH-FXH-WC-0003-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0003 | FXH-FXH-WC-0003-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0003 | FXH-FXH-WC-0003-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0004 |  | stock: 30 -> 3 |
| FXH-FXH-WC-0004 | FXH-FXH-WC-0004-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0004 | FXH-FXH-WC-0004-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0004 | FXH-FXH-WC-0004-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0005 |  | stock: 20 -> 2 |
| FXH-FXH-WC-0005 | FXH-FXH-WC-0005-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0005 | FXH-FXH-WC-0005-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0006 |  | stock: 20 -> 2 |
| FXH-FXH-WC-0006 | FXH-FXH-WC-0006-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0006 | FXH-FXH-WC-0006-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0007 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0008 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0009 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0010 |  | stock: 50 -> 5 |
| FXH-FXH-WC-0010 | FXH-FXH-WC-0010-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0010 | FXH-FXH-WC-0010-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0010 | FXH-FXH-WC-0010-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0010 | FXH-FXH-WC-0010-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0010 | FXH-FXH-WC-0010-05 | stock: 10 -> 1 |
| FXH-FXH-WC-0011 |  | stock: 20 -> 2 |
| FXH-FXH-WC-0011 | FXH-FXH-WC-0011-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0011 | FXH-FXH-WC-0011-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0012 |  | stock: 50 -> 5 |
| FXH-FXH-WC-0012 | FXH-FXH-WC-0012-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0012 | FXH-FXH-WC-0012-05 | stock: 10 -> 1 |
| FXH-FXH-WC-0012 | FXH-FXH-WC-0012-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0012 | FXH-FXH-WC-0012-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0012 | FXH-FXH-WC-0012-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0013 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0014 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0015 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0016 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0017 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0018 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0019 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0020 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0021 |  | stock: 60 -> 6 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-01 | stock: 10 -> 1 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-02 | stock: 10 -> 1 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-03 | stock: 10 -> 1 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-04 | stock: 10 -> 1 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-05 | stock: 10 -> 1 |
| FXH-FXH-WC-0021 | FXH-FXH-WC-0021-06 | stock: 10 -> 1 |
| FXH-FXH-WC-0022 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0023 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0024 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0025 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0026 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0027 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0028 |  | stock: 10 -> 1 |
| FXH-FXH-WC-0029 |  | stock: 10 -> 1 |
