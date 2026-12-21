# Database release 1.4.0 (INCREMENTAL_UPDATE)

New SKUs, 2 new Orient suits, new prices, hand-counted suit and skincare stock, online suits without a stock limit

- Release ID: `fxh-db-1.4.0-catalog-update`
- Created: 2026-12-21T14:40:28.560Z
- Baseline: Live catalog 2026-12-21 (public API over releases 1.0.0-1.3.0) (snapshot 2026-12-21T14:39:34.810Z)
- Checksum (sha256): `40c686fc2b353714dc801c07142bb32c5bca8492440c20d153345e09d6738e1b`
- Dependencies: fxh-db-1.3.0-sold-out-update

## Contents

| Item | Count |
|---|---|
| Local products | 409 |
| Products in production baseline | 407 |
| New products | 2 |
| Existing products with content updates | 91 |
| New variants | 2 |
| Required media / packaged | 2 / 2 (0.6 MB) |
| New categories / category updates | 0 / 0 |
| New brands | 0 |
| Price changes | 111 |
| Proposed initial inventory adjustments | 0 |
| Inventory differences protected (not applied) | 207 |
| Storefront setting changes | 0 |
| SKU counter raises | 1 |
| Marked sold out (products + variants) | 116 |
| Stock count corrections (products + variants) | 87 |
| SKU renames | 196 |

## Protected collections (never read or written)

`users`, `orders`, `paymentsubmissions`, `paymentconfigurations`, `refunds`, `admins`, `adminsessions`, `admindevices`, `admindevicesessions`, `adminauditlogs`, `adminnotifications`, `adminnotificationoutboxes`, `customermessages`, `newslettersubscribers`, `newslettercampaigns`, `arrangementrequests`, `offlinesales`, `reviews`, `stocksyncevents`, `stockmanagerdevices`, `stockmanageridentities`, `metaevents`, `tiktokevents`, `catalogimports`

## Not included

- Products only in production (never deleted): 0
- Excluded test/demo products: 0
- Products without SKU (cannot be matched): 0
- Category structure differences (not moved): 0
- Other field differences ignored (not on the allowlist): merchantId ×407, sku ×196, draftSellingPrice ×58, slug ×5
- Missing local media: 0

Payment configuration, payment methods and account details are never part of a release.

## Marked sold out

Numeric stock is set to 0 and availability to OUT_OF_STOCK in production. Stock is never raised.

| SKU | Product | Variants |
|---|---|---|
| FXH-FXH-BN-0217 | no | FXH-FXH-BN-0217 |
| FXH-FXH-BN-0218 | no | FXH-FXH-BN-0218 |
| FXH-FXH-BN-0228 | no | FXH-FXH-BN-0228 |
| FXH-FXH-BN-0231 | yes | FXH-FXH-BN-0231 |
| FXH-FXH-BN-0232 | yes | FXH-FXH-BN-0232 |
| FXH-FXH-BN-0233 | yes | FXH-FXH-BN-0233 |
| FXH-FXH-BN-0234 | yes | FXH-FXH-BN-0234 |
| FXH-FXH-BN-0235 | yes | FXH-FXH-BN-0235 |
| FXH-FXH-BN-0236 | yes | FXH-FXH-BN-0236 |
| FXH-FXH-BN-0237 | yes | FXH-FXH-BN-0237 |
| FXH-FXH-BN-0238 | yes | FXH-FXH-BN-0238 |
| FXH-FXH-BN-0239 | yes | FXH-FXH-BN-0239 |
| FXH-FXH-BN-0240 | yes | FXH-FXH-BN-0240 |
| FXH-FXH-BN-0241 | yes | FXH-FXH-BN-0241 |
| FXH-FXH-BN-0242 | yes | FXH-FXH-BN-0242 |
| FXH-FXH-BN-0243 | yes | FXH-FXH-BN-0243 |
| FXH-FXH-BN-0244 | yes | FXH-FXH-BN-0244 |
| FXH-FXH-BN-0245 | yes | FXH-FXH-BN-0245 |
| FXH-FXH-BN-0246 | yes | FXH-FXH-BN-0246 |
| FXH-FXH-BN-0247 | yes | FXH-FXH-BN-0247 |
| FXH-FXH-BN-0248 | yes | FXH-FXH-BN-0248 |
| FXH-FXH-BN-0249 | yes | FXH-FXH-BN-0249 |
| FXH-FXH-BN-0250 | yes | FXH-FXH-BN-0250 |
| FXH-FXH-BN-0251 | yes | FXH-FXH-BN-0251 |
| FXH-FXH-BN-0252 | yes | FXH-FXH-BN-0252 |
| FXH-FXH-BN-0253 | no | FXH-FXH-BN-0253 |
| FXH-FXH-BN-0254 | yes | FXH-FXH-BN-0254 |
| FXH-FXH-BN-0255 | yes | FXH-FXH-BN-0255 |
| FXH-FXH-BN-0256 | yes | FXH-FXH-BN-0256 |
| FXH-FXH-BN-0257 | yes | FXH-FXH-BN-0257 |
| FXH-FXH-BN-0258 | yes | FXH-FXH-BN-0258 |
| FXH-FXH-BN-0259 | yes | FXH-FXH-BN-0259 |
| FXH-FXH-BN-0260 | yes | FXH-FXH-BN-0260 |
| FXH-FXH-BN-0261 | yes | FXH-FXH-BN-0261 |
| FXH-FXH-BN-0262 | yes | FXH-FXH-BN-0262 |
| FXH-FXH-BN-0263 | yes | FXH-FXH-BN-0263 |
| FXH-FXH-BN-0264 | yes | FXH-FXH-BN-0264 |
| FXH-FXH-BN-0265 | yes | FXH-FXH-BN-0265 |
| FXH-FXH-BN-0266 | yes | FXH-FXH-BN-0266 |
| FXH-FXH-BN-0267 | yes | FXH-FXH-BN-0267 |
| FXH-FXH-BN-0268 | yes | FXH-FXH-BN-0268 |
| FXH-FXH-BN-0269 | yes | FXH-FXH-BN-0269 |
| FXH-FXH-BN-0270 | yes | FXH-FXH-BN-0270 |
| FXH-FXH-BN-0271 | no | FXH-FXH-BN-0271 |
| FXH-FXH-BN-0272 | yes | FXH-FXH-BN-0272 |
| FXH-FXH-BN-0273 | yes | FXH-FXH-BN-0273 |
| FXH-FXH-BN-0274 | yes | FXH-FXH-BN-0274 |
| FXH-FXH-BN-0275 | yes | FXH-FXH-BN-0275 |
| FXH-FXH-BN-0280 | no | FXH-FXH-BN-0280 |
| FXH-FXH-BN-0282 | no | FXH-FXH-BN-0282-02 |
| FXH-FXH-BN-0289 | yes | FXH-FXH-BN-0289 |
| FXH-FXH-BN-0290 | no | FXH-FXH-BN-0290 |
| FXH-FXH-BN-0294 | no | FXH-FXH-BN-0294 |
| FXH-FXH-BN-0295 | yes | FXH-FXH-BN-0295 |
| FXH-FXH-BN-0298 | yes | FXH-FXH-BN-0298 |
| FXH-FXH-BN-0301 | yes | FXH-FXH-BN-0301 |
| FXH-FXH-BN-0302 | yes | FXH-FXH-BN-0302 |
| FXH-FXH-BN-0306 | no | FXH-FXH-BN-0306 |
| FXH-FXH-BN-0309 | yes | FXH-FXH-BN-0309 |
| FXH-FXH-BN-0314 | yes | FXH-FXH-BN-0314 |
| FXH-FXH-BN-0326 | no | FXH-FXH-BN-0326 |
| FXH-FXH-BN-0331 | no | FXH-FXH-BN-0331 |
| FXH-FXH-BN-0335 | no | FXH-FXH-BN-0335 |
| FXH-FXH-BN-0337 | yes | FXH-FXH-BN-0337 |
| FXH-FXH-EL-0363 | yes | - |

## Stock count

Applied where production still has the old value and nothing was sold since; otherwise the item needs approval.

| SKU | Changes |
|---|---|
| FXH-FXH-BN-0213 | stock: 0 -> 1; availabilityStatus: "OUT_OF_STOCK" -> "IN_STOCK" |
| FXH-FXH-BN-0282 | stock: 2 -> 1 |
| FXH-FXH-BN-0310 | stock: 2 -> 1 |
| FXH-FXH-BN-0311 | stock: 1 -> 2 |
| FXH-FXH-BN-0311 | stock: 1 -> 2 |
| FXH-FXH-BN-0320 | stock: 1 -> 2 |
| FXH-FXH-BN-0320 | stock: 1 -> 2 |
| FXH-FXH-BN-0322 | stock: 1 -> 2 |
| FXH-FXH-BN-0322 | stock: 1 -> 2 |
| FXH-FXH-BN-0325 | availabilityStatus: "OUT_OF_STOCK" -> "IN_STOCK" |
| FXH-FXH-BN-0327 | stock: 0 -> 1; availabilityStatus: "OUT_OF_STOCK" -> "IN_STOCK" |
| FXH-FXH-WC-0001 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0001-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0001-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0001-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0001-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0001-05 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-05 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0002-06 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0003 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0003-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0003-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0003-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0003-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0004 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0004-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0004-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0004-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0005 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0005-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0005-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0006 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0006-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0006-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0007 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0008 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0009 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0010-05 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0011 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0011-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0011-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012-05 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0012-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0013 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0014 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0015 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0016 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0017 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0018 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0019 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0020 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-01 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-02 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-03 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-04 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-05 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0021-06 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0022 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0023 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0024 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0025 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0026 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0027 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0028 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-WC-0029 | availabilityStatus: "IN_STOCK" -> "AVAILABLE_TO_ORDER"; inventoryMode: "NUMERIC" -> "SUPPLIER_BASED" |
| FXH-FXH-KB-0349 | stock: 10 -> 6 |
| FXH-FXH-KB-0350 | stock: 10 -> 6 |
| FXH-FXH-KB-0351 | stock: 10 -> 6 |
| FXH-FXH-KB-0352 | stock: 10 -> 6 |
| FXH-FXH-KB-0353 | stock: 10 -> 5 |
| FXH-FXH-KB-0354 | stock: 10 -> 5 |
| FXH-FXH-KB-0355 | stock: 10 -> 5 |

## SKU renames

| Old SKU | New SKU | Variants |
|---|---|---|
| FXH-FXH-BN-0211 | FXH-FXH-BN-SH-0211 | 1 |
| FXH-FXH-BN-0212 | FXH-FXH-BN-SH-0212 | 1 |
| FXH-FXH-BN-0213 | FXH-FXH-BN-SH-0213 | 1 |
| FXH-FXH-BN-0214 | FXH-FXH-BN-SH-0214 | 1 |
| FXH-FXH-BN-0215 | FXH-FXH-BN-SH-0215 | 1 |
| FXH-FXH-BN-0216 | FXH-FXH-BN-SH-0216 | 1 |
| FXH-FXH-BN-0217 | FXH-FXH-BN-SH-0217 | 1 |
| FXH-FXH-BN-0218 | FXH-FXH-BN-SH-0218 | 1 |
| FXH-FXH-BN-0219 | FXH-FXH-BN-SH-0219 | 1 |
| FXH-FXH-BN-0220 | FXH-FXH-BN-SH-0220 | 1 |
| FXH-FXH-BN-0221 | FXH-FXH-BN-SH-0221 | 1 |
| FXH-FXH-BN-0222 | FXH-FXH-BN-SH-0222 | 1 |
| FXH-FXH-BN-0223 | FXH-FXH-BN-SH-0223 | 1 |
| FXH-FXH-BN-0224 | FXH-FXH-BN-SH-0224 | 1 |
| FXH-FXH-BN-0225 | FXH-FXH-BN-SH-0225 | 1 |
| FXH-FXH-BN-0226 | FXH-FXH-BN-SH-0226 | 1 |
| FXH-FXH-BN-0227 | FXH-FXH-BN-SH-0227 | 1 |
| FXH-FXH-BN-0228 | FXH-FXH-BN-SH-0228 | 1 |
| FXH-FXH-BN-0229 | FXH-FXH-BN-SH-0229 | 1 |
| FXH-FXH-BN-0230 | FXH-FXH-BN-SH-0230 | 1 |
| FXH-FXH-BN-0231 | FXH-FXH-RP-KD-0231 | 1 |
| FXH-FXH-BN-0232 | FXH-FXH-RP-KD-0232 | 1 |
| FXH-FXH-BN-0233 | FXH-FXH-RP-KD-0233 | 1 |
| FXH-FXH-BN-0234 | FXH-FXH-RP-KD-0234 | 1 |
| FXH-FXH-BN-0235 | FXH-FXH-RP-KD-0235 | 1 |
| FXH-FXH-BN-0236 | FXH-FXH-RP-KD-0236 | 1 |
| FXH-FXH-BN-0237 | FXH-FXH-RP-KD-0237 | 1 |
| FXH-FXH-BN-0238 | FXH-FXH-RP-KD-0238 | 1 |
| FXH-FXH-BN-0239 | FXH-FXH-RP-KD-0239 | 1 |
| FXH-FXH-BN-0240 | FXH-FXH-RP-KD-0240 | 1 |
| FXH-FXH-BN-0241 | FXH-FXH-RP-KD-0241 | 1 |
| FXH-FXH-BN-0242 | FXH-FXH-RP-KD-0242 | 1 |
| FXH-FXH-BN-0243 | FXH-FXH-RP-KD-0243 | 1 |
| FXH-FXH-BN-0244 | FXH-FXH-RP-KD-0244 | 1 |
| FXH-FXH-BN-0245 | FXH-FXH-RP-KD-0245 | 1 |
| FXH-FXH-BN-0246 | FXH-FXH-RP-KD-0246 | 1 |
| FXH-FXH-BN-0247 | FXH-FXH-RP-KD-0247 | 1 |
| FXH-FXH-BN-0248 | FXH-FXH-RP-KD-0248 | 1 |
| FXH-FXH-BN-0249 | FXH-FXH-RP-KD-0249 | 1 |
| FXH-FXH-BN-0250 | FXH-FXH-RP-KD-0250 | 1 |
| FXH-FXH-BN-0251 | FXH-FXH-RP-KD-0251 | 1 |
| FXH-FXH-BN-0252 | FXH-FXH-RP-KD-0252 | 1 |
| FXH-FXH-BN-0253 | FXH-FXH-RP-KD-0253 | 1 |
| FXH-FXH-BN-0254 | FXH-FXH-RP-KD-0254 | 1 |
| FXH-FXH-BN-0255 | FXH-FXH-RP-KD-0255 | 1 |
| FXH-FXH-BN-0256 | FXH-FXH-RP-KD-0256 | 1 |
| FXH-FXH-BN-0257 | FXH-FXH-RP-KD-0257 | 1 |
| FXH-FXH-BN-0258 | FXH-FXH-RP-KD-0258 | 1 |
| FXH-FXH-BN-0259 | FXH-FXH-RP-KD-0259 | 1 |
| FXH-FXH-BN-0260 | FXH-FXH-RP-KD-0260 | 1 |
| FXH-FXH-BN-0261 | FXH-FXH-RP-KD-0261 | 1 |
| FXH-FXH-BN-0262 | FXH-FXH-RP-KD-0262 | 1 |
| FXH-FXH-BN-0263 | FXH-FXH-RP-KD-0263 | 1 |
| FXH-FXH-BN-0264 | FXH-FXH-RP-KD-0264 | 1 |
| FXH-FXH-BN-0265 | FXH-FXH-RP-KD-0265 | 1 |
| FXH-FXH-BN-0266 | FXH-FXH-RP-KD-0266 | 1 |
| FXH-FXH-BN-0267 | FXH-FXH-RP-KD-0267 | 1 |
| FXH-FXH-BN-0268 | FXH-FXH-RP-KD-0268 | 1 |
| FXH-FXH-BN-0269 | FXH-FXH-RP-KD-0269 | 1 |
| FXH-FXH-BN-0270 | FXH-FXH-RP-KD-0270 | 1 |
| FXH-FXH-BN-0271 | FXH-FXH-RP-KD-0271 | 1 |
| FXH-FXH-BN-0272 | FXH-FXH-RP-KD-0272 | 1 |
| FXH-FXH-BN-0273 | FXH-FXH-RP-KD-0273 | 1 |
| FXH-FXH-BN-0274 | FXH-FXH-RP-KD-0274 | 1 |
| FXH-FXH-BN-0275 | FXH-FXH-RP-KD-0275 | 1 |
| FXH-FXH-BN-0276 | FXH-FXH-HE-DK-0276 | 1 |
| FXH-FXH-BN-0277 | FXH-FXH-HE-DK-0277 | 1 |
| FXH-FXH-BN-0278 | FXH-FXH-HE-DK-0278 | 1 |
| FXH-FXH-BN-0279 | FXH-FXH-HE-DK-0279 | 1 |
| FXH-FXH-BN-0280 | FXH-FXH-HE-DK-0280 | 1 |
| FXH-FXH-BN-0281 | FXH-FXH-HE-DK-0281 | 1 |
| FXH-FXH-BN-0282 | FXH-FXH-GA-DK-0282 | 4 |
| FXH-FXH-BN-0283 | FXH-FXH-RJ-DK-0283 | 1 |
| FXH-FXH-BN-0284 | FXH-FXH-RJ-DK-0284 | 1 |
| FXH-FXH-BN-0285 | FXH-FXH-RJ-DK-0285 | 1 |
| FXH-FXH-BN-0286 | FXH-FXH-RJ-DK-0286 | 1 |
| FXH-FXH-BN-0287 | FXH-FXH-RJ-DK-0287 | 1 |
| FXH-FXH-BN-0288 | FXH-FXH-AM-DK-0288 | 3 |
| FXH-FXH-BN-0289 | FXH-FXH-TW-DK-0289 | 1 |
| FXH-FXH-BN-0290 | FXH-FXH-TW-DK-0290 | 1 |
| FXH-FXH-BN-0291 | FXH-FXH-MB-DK-0291 | 1 |
| FXH-FXH-BN-0292 | FXH-FXH-BT-DK-0292 | 1 |
| FXH-FXH-BN-0293 | FXH-FXH-AJ-DK-0293 | 1 |
| FXH-FXH-BN-0294 | FXH-FXH-BZ-DK-0294 | 1 |
| FXH-FXH-BN-0295 | FXH-FXH-BZ-DK-0295 | 1 |
| FXH-FXH-BN-0296 | FXH-FXH-SG-DK-0296 | 1 |
| FXH-FXH-BN-0297 | FXH-FXH-SG-DK-0297 | 1 |
| FXH-FXH-BN-0298 | FXH-FXH-SG-DK-0298 | 1 |
| FXH-FXH-BN-0299 | FXH-FXH-SG-DK-0299 | 1 |
| FXH-FXH-BN-0300 | FXH-FXH-PK-DK-0300 | 1 |
| FXH-FXH-BN-0301 | FXH-FXH-ET-DK-0301 | 1 |
| FXH-FXH-BN-0302 | FXH-FXH-MK-DK-0302 | 1 |
| FXH-FXH-BN-0303 | FXH-FXH-MK-DK-0303 | 1 |
| FXH-FXH-BN-0304 | FXH-FXH-CA-DK-0304 | 1 |
| FXH-FXH-BN-0305 | FXH-FXH-CA-DK-0305 | 1 |
| FXH-FXH-BN-0306 | FXH-FXH-CA-DK-0306 | 1 |
| FXH-FXH-BN-0307 | FXH-FXH-CN-KR-0307 | 1 |
| FXH-FXH-BN-0308 | FXH-FXH-CN-KR-0308 | 1 |
| FXH-FXH-BN-0309 | FXH-FXH-CN-KR-0309 | 1 |
| FXH-FXH-BN-0310 | FXH-FXH-OE-KR-0310 | 1 |
| FXH-FXH-BN-0311 | FXH-FXH-OE-KR-0311 | 1 |
| FXH-FXH-BN-0312 | FXH-FXH-OE-KR-0312 | 1 |
| FXH-FXH-BN-0313 | FXH-FXH-OE-KR-0313 | 1 |
| FXH-FXH-BN-0314 | FXH-FXH-OE-KR-0314 | 1 |
| FXH-FXH-BN-0315 | FXH-FXH-OE-KR-0315 | 1 |
| FXH-FXH-BN-0316 | FXH-FXH-OE-KR-0316 | 1 |
| FXH-FXH-BN-0317 | FXH-FXH-OE-KR-0317 | 1 |
| FXH-FXH-BN-0318 | FXH-FXH-OE-KR-0318 | 1 |
| FXH-FXH-BN-0319 | FXH-FXH-OE-DK-0319 | 1 |
| FXH-FXH-BN-0320 | FXH-FXH-OE-DK-0320 | 1 |
| FXH-FXH-BN-0321 | FXH-FXH-OE-DK-0321 | 1 |
| FXH-FXH-BN-0322 | FXH-FXH-OE-DK-0322 | 1 |
| FXH-FXH-BN-0323 | FXH-FXH-OE-DK-0323 | 1 |
| FXH-FXH-BN-0324 | FXH-FXH-OE-DK-0324 | 1 |
| FXH-FXH-BN-0325 | FXH-FXH-OE-DK-0325 | 1 |
| FXH-FXH-BN-0326 | FXH-FXH-OE-DK-0326 | 1 |
| FXH-FXH-BN-0327 | FXH-FXH-OE-DK-0327 | 1 |
| FXH-FXH-BN-0328 | FXH-FXH-OE-DK-0328 | 1 |
| FXH-FXH-BN-0329 | FXH-FXH-AL-KD-0329 | 1 |
| FXH-FXH-BN-0330 | FXH-FXH-AL-KD-0330 | 1 |
| FXH-FXH-BN-0331 | FXH-FXH-AL-KD-0331 | 1 |
| FXH-FXH-BN-0332 | FXH-FXH-AL-KD-0332 | 1 |
| FXH-FXH-BN-0333 | FXH-FXH-AL-KD-0333 | 1 |
| FXH-FXH-BN-0334 | FXH-FXH-AL-KD-0334 | 1 |
| FXH-FXH-BN-0335 | FXH-FXH-AL-KD-0335 | 1 |
| FXH-FXH-BN-0336 | FXH-FXH-AL-KD-0336 | 1 |
| FXH-FXH-BN-0337 | FXH-FXH-AL-KD-0337 | 1 |
| FXH-FXH-BN-0338 | FXH-FXH-AL-KD-0338 | 1 |
| FXH-FXH-BN-0339 | FXH-FXH-PA-WL-0339 | 1 |
| FXH-FXH-BN-0340 | FXH-FXH-PA-WL-0340 | 1 |
| FXH-FXH-BN-0341 | FXH-FXH-PA-WL-0341 | 1 |
| FXH-FXH-BN-0342 | FXH-FXH-PA-WL-0342 | 1 |
| FXH-FXH-BN-0343 | FXH-FXH-PA-WL-0343 | 1 |
| FXH-FXH-BN-0344 | FXH-FXH-PA-WL-0344 | 1 |
| FXH-FXH-BN-0345 | FXH-FXH-PA-WL-0345 | 1 |
| FXH-FXH-BN-0346 | FXH-FXH-PA-WL-0346 | 1 |
| FXH-FXH-BN-0347 | FXH-FXH-PA-WL-0347 | 1 |
| FXH-FXH-BN-0348 | FXH-FXH-PA-WL-0348 | 1 |
| FXH-FXH-WC-0001 | FXH-FXH-AA-DK-0001 | 5 |
| FXH-FXH-WC-0002 | FXH-FXH-AA-DK-0002 | 6 |
| FXH-FXH-WC-0003 | FXH-FXH-HR-DK-0003 | 4 |
| FXH-FXH-WC-0004 | FXH-FXH-IM-DK-0004 | 3 |
| FXH-FXH-WC-0005 | FXH-FXH-IM-DK-0005 | 2 |
| FXH-FXH-WC-0006 | FXH-FXH-IM-DK-0006 | 2 |
| FXH-FXH-WC-0007 | FXH-FXH-MQ-DK-0007 | 0 |
| FXH-FXH-WC-0008 | FXH-FXH-MQ-DK-0008 | 0 |
| FXH-FXH-WC-0009 | FXH-FXH-MB-DK-0009 | 0 |
| FXH-FXH-WC-0010 | FXH-FXH-MB-DK-0010 | 5 |
| FXH-FXH-WC-0011 | FXH-FXH-MB-DK-0011 | 2 |
| FXH-FXH-WC-0012 | FXH-FXH-RN-DK-0012 | 5 |
| FXH-FXH-WC-0013 | FXH-FXH-RN-DK-0013 | 0 |
| FXH-FXH-WC-0014 | FXH-FXH-RN-DK-0014 | 0 |
| FXH-FXH-WC-0015 | FXH-FXH-RN-DK-0015 | 0 |
| FXH-FXH-WC-0016 | FXH-FXH-RN-DK-0016 | 0 |
| FXH-FXH-WC-0017 | FXH-FXH-ZS-DK-0017 | 0 |
| FXH-FXH-WC-0018 | FXH-FXH-ZS-DK-0018 | 0 |
| FXH-FXH-WC-0019 | FXH-FXH-ZS-DK-0019 | 0 |
| FXH-FXH-WC-0020 | FXH-FXH-ZS-DK-0020 | 0 |
| FXH-FXH-WC-0021 | FXH-FXH-MB-DK-0021 | 6 |
| FXH-FXH-WC-0022 | FXH-FXH-RN-DK-0022 | 0 |
| FXH-FXH-WC-0023 | FXH-FXH-RN-DK-0023 | 0 |
| FXH-FXH-WC-0024 | FXH-FXH-RN-DK-0024 | 0 |
| FXH-FXH-WC-0025 | FXH-FXH-RN-DK-0025 | 0 |
| FXH-FXH-WC-0026 | FXH-FXH-RN-DK-0026 | 0 |
| FXH-FXH-WC-0027 | FXH-FXH-RN-DK-0027 | 0 |
| FXH-FXH-WC-0028 | FXH-FXH-RN-DK-0028 | 0 |
| FXH-FXH-WC-0029 | FXH-FXH-RN-DK-0029 | 0 |
| FXH-NSH-DH-0001 | FXH-FXH-NS-DK-0001 | 0 |
| FXH-NSH-DH-0002 | FXH-FXH-NS-DK-0002 | 0 |
| FXH-NSH-DH-0003 | FXH-FXH-NS-DK-0003 | 0 |
| FXH-NSH-DH-0004 | FXH-FXH-NS-DK-0004 | 0 |
| FXH-NSH-DH-0005 | FXH-FXH-NS-DK-0005 | 0 |
| FXH-NSH-DH-0006 | FXH-FXH-NS-DK-0006 | 0 |
| FXH-NSH-DH-0007 | FXH-FXH-NS-DK-0007 | 0 |
| FXH-NSH-DH-0008 | FXH-FXH-NS-DK-0008 | 0 |
| FXH-NSH-DH-0009 | FXH-FXH-NS-DK-0009 | 0 |
| FXH-FXH-KB-0349 | FXH-FXH-KB-AS-0349 | 0 |
| FXH-FXH-KB-0350 | FXH-FXH-KB-GT-0350 | 0 |
| FXH-FXH-KB-0351 | FXH-FXH-KB-GS-0351 | 0 |
| FXH-FXH-KB-0352 | FXH-FXH-KB-VD-0352 | 0 |
| FXH-FXH-KB-0353 | FXH-FXH-KB-HS-0353 | 0 |
| FXH-FXH-KB-0354 | FXH-FXH-KB-SM-0354 | 0 |
| FXH-FXH-KB-0355 | FXH-FXH-KB-AT-0355 | 0 |
| FXH-FXH-EL-0356 | FXH-FXH-EL-DK-0356 | 0 |
| FXH-FXH-EL-0357 | FXH-FXH-EL-DK-0357 | 0 |
| FXH-FXH-EL-0358 | FXH-FXH-EL-DK-0358 | 0 |
| FXH-FXH-EL-0359 | FXH-FXH-EL-DK-0359 | 0 |
| FXH-FXH-EL-0360 | FXH-FXH-EL-DK-0360 | 0 |
| FXH-FXH-EL-0361 | FXH-FXH-EL-DK-0361 | 0 |
| FXH-FXH-EL-0362 | FXH-FXH-EL-DK-0362 | 0 |
| FXH-FXH-EL-0363 | FXH-FXH-EL-DK-0363 | 0 |
| FXH-FXH-EL-0364 | FXH-FXH-EL-DK-0364 | 0 |
| FXH-FXH-BN-0365 | FXH-FXH-OE-DK-0365 | 1 |
| FXH-FXH-BN-0366 | FXH-FXH-OE-DK-0366 | 1 |
| FXH-FXH-BN-0367 | FXH-FXH-OE-DK-0367 | 1 |
| FXH-FXH-BN-0368 | FXH-FXH-OE-DK-0368 | 1 |
