# FASTXHORIZON Multi-Vendor Marketplace

Status: built and tested locally on branch `feature/marketplace`, ready for production activation. Not committed, pushed or deployed.
Every marketplace feature flag is **OFF** by default in a new database; a Super Admin switches them on in Admin → Marketplace → Settings (section 2). With the flags off, the storefront and checkout behave as before. In the LOCAL database the flags were switched on for Update #02 (2026-12-16).

## 1. Architecture

| Layer | Where |
|---|---|
| Models | `backend/models/merchant.js`, `sellerApplication.js`, `sellerDocument.js`, `sellerBankAccount.js`, `sellerOrder.js`, `ledgerEntry.js`, `withdrawalRequest.js`, `sellerSupport.js`, `marketplaceSetting.js`, `marketplaceAudit.js`; `product.merchant`, `order.marketplace` fields added |
| Services | `backend/services/marketplace/*` (settings, onboarding, documents, protect, orders, ledger, withdrawals, visibility, publicSellers, audit, notify) |
| Public API | `/api/marketplace` (info, store pages, order shipments, returns) |
| Seller API | `/api/seller` (onboarding + portal; customer JWT, seller ownership checks) |
| Admin API | `/api/admin/marketplace` (admin session + permissions, every write audited) |
| Storefront | `/sell`, `/store/:slug`, `/seller/*`, "Sold by" on cards and product pages, cart grouped by seller |
| Admin | Dashboard → Marketplace (overview, applications, sellers, official store, products, orders, finance, tickets, audit, settings) |

Key rules:

- **Official Store**: one protected merchant (`slug: fastxhorizon`, `kind: official`), 0% commission and no withdrawals. Every existing product is linked to it; none was recreated.
- **Money** is integer paisa. The platform commission is a **fixed 10 %** of the item price on third-party sales (`PLATFORM_COMMISSION_BPS = 1000` in `services/marketplace/settings.js`). It is not an admin setting: a value stored in the database is ignored and the settings API refuses other values. Each sub-order line snapshots the rate, commission and seller net (PKR 1,000 sale → PKR 100 commission → PKR 900 to the seller). The Official Store pays 0 %.
- **Discounts**: the catalog price charged at checkout is the discounted price, so commission is 10 % of what the customer actually paid for the item. There are no coupons or shipping charges in checkout today; if they are added, they must be allocated to lines before the commission snapshot.
- **Refunds, cancellations, returns**: cancelling an unshipped sub-order restores stock once and records no earnings. Earnings (sale, −commission) are posted only on delivery. Refunds reverse commission proportionally (`refundLine`), with idempotency keys so a replay never deducts or reverses twice.
- **Orders**: one customer order is split into seller sub-orders (`FE-xxxx-1`, `-2`, ...), one per merchant.
- **Ledger** is append-only. Corrections are new reversal or adjustment entries. Earnings move from pending to available after the hold (7 days by default, the same as the return time) via an hourly job, which does nothing while `settlementProcessingEnabled` is off.
- **Rules decided on 2026-12-21** (texts: `services/marketplace/policies.js`, version 1.0; `/terms`, `/privacy` and `/shipping-returns` say the same):
  - Returns and exchanges within 7 days of delivery; after that the API answers `return_closed`.
  - Sellers hand over a parcel within 3 days (`dispatchBy`). When late, the seller and the admins get one notice (hourly job, `noticeLateDispatch`).
  - Fake products: customers report on the product page, staff decide under Marketplace → Fake Product Reports. Only confirmed reports count: 3 = warning, 5 = last warning, 7 = account suspended, and its CNIC and NTN cannot be used for a new seller account (`identity_blocked`).
  - Seller account first: personal details and agreements are enough to submit. Business, store and documents can be added later but are needed for approval, and products can be listed only after approval. The bank account is needed only for withdrawals.
- **Customer wallet** (`services/wallet.js`): one document per customer with a balance and its entries; every entry has a unique key, so nothing is added or taken twice. Staff add money under Marketplace → Customer Wallets, or with "To the customer's wallet" on a seller-order refund. Customers use it at checkout for all or part of an order; `order.walletAmount` holds that part and `order.total` is what is left to pay. A cancelled order gives the money back. It cannot be paid out in cash.
- **Store chat** (`services/chat.js`, `/api/chat`): one conversation per customer and store, started from a product or store page. Sellers answer in Seller Centre → Messages, staff answer for the Official Store under Marketplace → Store Chats and can read or close sellers' chats. `utils/contactFilter.js` refuses phone numbers, emails, links and social media (also disguised or sent in pieces); refused texts are not stored, only counted. Text only, no photos. New messages are fetched every 5 seconds.
- **Consistency**: MongoDB runs standalone (no transactions), so the code uses atomic guarded updates, idempotency keys and a per-merchant finance lock. A replica set is recommended before real money flows.
- **Private data**: CNIC, bank account and IBAN are encrypted with AES-256-GCM (`MARKETPLACE_DATA_ENCRYPTION_KEY`). Seller documents live under `SELLER_DOCUMENT_STORAGE_ROOT`, outside every public path, and are streamed only to the owning seller or an authorised admin. Revealing a CNIC or bank number is audited.

## 2. Feature flags

Admin → Marketplace → Settings (super admin only, with confirmation):

| Flag | Opens |
|---|---|
| `marketplaceEnabled` | Store pages, seller portal, "Become a Seller" links |
| `sellerRegistrationEnabled` | New seller applications |
| `sellerProductPublishingEnabled` | Sellers submitting products for approval |
| `marketplaceCheckoutEnabled` | Seller products in cart and checkout |
| `sellerWithdrawalsEnabled` | Withdrawal requests |
| `settlementProcessingEnabled` | Hourly release of held earnings |
| `thirdPartyPaymentCollectionEnabled` | Reserved; keep off until a provider and legal review exist |

`MARKETPLACE_FORCE_DISABLED=true` in the environment forces all flags off regardless of the database.

Suggested opening order: set encryption key and storage volume → `marketplaceEnabled` → `sellerRegistrationEnabled` → review real applications → `sellerProductPublishingEnabled` → `marketplaceCheckoutEnabled` → `settlementProcessingEnabled` → `sellerWithdrawalsEnabled`.

## 3. Environment

See `backend/.env.example` and `deploy/coolify/backend.env.example`.

- `MARKETPLACE_DATA_ENCRYPTION_KEY`: mandatory in production. Losing it makes stored CNIC and bank numbers unreadable, so back it up outside the server.
- `SELLER_DOCUMENT_STORAGE_ROOT`: mount a persistent, non-public volume (for example `/app/data/private/seller-documents`) and include it in backups.
- `SELLER_DOCUMENT_MAX_BYTES`: defaults to 8 MiB.
- CORS: `https://seller.fastxhorizon.com` is in the default allowed origins. The seller portal itself is served at `/seller` on the main storefront, so the subdomain is only needed if you later point it at the storefront build.

## 4. Database migration (Official Store)

Additive and idempotent. It creates the official merchant and the settings document (flags off, draft policies), then links products that have no merchant. It compares counts, stock, image references and an order-totals checksum before and after.

```bash
# 1. Backup first
mongodump --uri="<uri>" --archive=<file>.archive.gz --gzip
# 2. Dry run
node scripts/marketplace/migrate-official-store.js --uri=<uri>
# 3. Apply
node scripts/marketplace/migrate-official-store.js --apply --uri=<uri>
```

Non-local URIs are refused unless `--allow-remote` is added. Production is run by the owner, not automated.

Reports are written to `backend/data/private/marketplace-migration/<timestamp>-<db>/` (`report.json`, `rollback.json`, before/after snapshots).

Rollback:

```bash
node scripts/marketplace/migrate-official-store.js --rollback=<report dir> --uri=<uri>
# add --remove-merchant to also delete the official merchant if this run created it
```

The local `fastxhorizon_production` was migrated on 2026-12-11: 406/406 products linked, no problems, all checks equal before and after. Backup: `backend/data/private/backups/fastxhorizon_production-before-marketplace-apply-20261211-143109.archive.gz`.

## 5. Tests

| Suite | Command | Result (2026-12-11) |
|---|---|---|
| Marketplace integration | `MARKETPLACE_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_marketplace_test npx jest marketplace.integration` (backend) | 25/25 |
| Backend all | `npx jest` (backend) | 253 passed, 56 skipped; `stockManagerSync` image test times out in sharp, as it did before this work |
| Storefront | `npx jest` (frontend) | 89/89 |
| Admin | `npx tsc --noEmit -p tsconfig.app.json`, `npx vitest run` (admin) | clean, 39/39 |

A browser pass (Edge, 390px and desktop) on a throwaway database clone covered onboarding, approval, store page, product page, a mixed-seller COD checkout and 12 admin pages: 43/43 checks, no console errors.

## 6. Pending before going live

- **Agreements**: nine texts, version 1.0. On the first start after the update, unchanged `DRAFT` texts are replaced once and a 14-day hold becomes 7 days; texts edited by an admin are kept. No lawyer has reviewed them (`legallyReviewed: false`).
- **Tax**: no tax rules are configured. Rates are not invented; add them in Settings after professional advice.
- **Payment collection for sellers** (`thirdPartyPaymentCollectionEnabled`): FASTXHORIZON collects COD and bank/wallet payments for seller items and pays sellers through withdrawals. Switch it on only after the legal review of this arrangement. Manual methods (UBL, JazzCash, Easypaisa) show in production only after an admin verifies them.
- **Notifications**: in-app only. Email is off until SMTP is configured; there is no SMS and no mobile OTP.
- **MongoDB replica set**: recommended so finance writes can use transactions.

## 7. Known limitations

- Sellers cannot edit variants in the portal; they request changes via Support.
- No automatic payout integration: admins mark withdrawals paid with a bank reference.
- Seller reviews use the existing product reviews; there is no separate seller-rating moderation queue.
