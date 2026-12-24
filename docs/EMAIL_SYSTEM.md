# FASTXHORIZON email system

Admin → **System Management → Email Management** (Super Admin only).
Code: `backend/services/email/`, `backend/routes/emailAdmin.js`, `admin/src/features/email/`.

Nothing is emailed until a Super Admin **activates** email in Settings & Security.
Until then, only admin test messages can be sent.

---

## 1. How it works

```
business write (order, payment, refund, signup …)
   └─ events.js  ── enqueueEmail() ──► EmailJob (MongoDB outbox, idempotent)
                                          │
                     worker (every 5 s, lease 3 min, priority 1–6)
                                          │
                          transport: google_relay | smtp_auth | oauth2 | capture | disabled
```

- **Business flows never wait for email.** The record is saved first; the email
  job is queued afterwards. If enqueueing fails, a reconciler re-emits order,
  payment-decision and refund events from the last 48 hours every 5 minutes
  (idempotency keys make this harmless).
- **Idempotency.** Every email has a unique key (e.g. `order:<id>:placed`). The same
  event can never create two emails.
- **Activation cutoff.** On activation the cutoff is set to *now*. Events before
  the cutoff are never emailed, so there is no flood of historical orders.
  Re-activating after an emergency stop resets the cutoff again.
- **Environment safety.** Each job stores its origin (`NODE_ENV:database`). Jobs
  created by another environment or database (for example a restored production
  copy on a laptop) are cancelled and never sent. Outside production, real SMTP
  only delivers to `EMAIL_DEV_ALLOWED_RECIPIENTS`. Locally the default transport is
  `capture`: emails are written as `.eml` files to `backend/data/email-capture/`
  (git-ignored).
- **Secrets.** Verification codes, reset links, order links and unsubscribe links
  are encrypted (AES-256-GCM, `EMAIL_PAYLOAD_KEY`) while queued and deleted after
  sending. The admin UI never shows them. SMTP credentials exist only as server
  environment variables.

### Honest statuses

| Status | Meaning |
| --- | --- |
| Queued / Scheduled | Waiting to be sent |
| Sending | Leased by the worker |
| **Accepted by mail server** | Google accepted it. **Not proof of inbox delivery.** |
| Retry scheduled | 4xx or connection problem before the message: retried after 1, 5, 15, 60, 180, 360 min |
| **Outcome unknown** | The connection broke after the message was sent. Never retried automatically (it may have arrived). An admin may retry after confirming the duplicate risk with password + authenticator code |
| Failed | 5xx or retries used up |
| Bounced | A permanent “user unknown” at RCPT time; the address is suppressed for all email |
| Suppressed | Recipient unsubscribed, bounced, suppressed, or not allowed in this environment |
| Cancelled | Admin, campaign cancel, expiry or a safety rule |

The system does not read the mailbox, so later bounces (sent back as
“Mail Delivery Subsystem” messages) are **not** detected automatically. They land in
the sender address’s inbox (see §4 routing).

Records are kept for 180 days by default (Settings & Security → retention).

---

## 2. Senders and the communication policy

| Identity | Address | Use |
| --- | --- | --- |
| General (manual) | info@fastxhorizon.com | The **only** address for manual replies. Reply-To of every customer email |
| Orders | orders@ | Order placed, availability, processing, packed, dispatched, tracking, delivered, failed delivery, cancelled, returned |
| Payments | payments@ | Proof received, verified, rejected, refunds |
| Accounts | accounts@ | Invoices and credit notes (PDF) |
| Security | security@ | Email verification, password reset, password/email changed |
| Marketing | marketing@ | Newsletter confirmation and approved campaigns |
| Notifications | notifications@ | Internal alerts and scheduled reports (staff only) |
| General system | no-reply@ | Welcome email |

- The sender comes from the template, never from the caller. Manual email (support
  replies) is locked to info@; any attempt to send manually from another identity is
  refused in code.
- All customer email has `Reply-To: info@fastxhorizon.com`.
- Automated emails carry `Auto-Submitted: auto-generated`. Marketing emails carry
  `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058)
  and an unsubscribe link in the footer.

---

## 3. What is emailed

**Customers**: welcome, email verification (link + 6-digit code), password reset
(single-use, 30 minutes), password changed, email changed (old and new address),
order placed (payment proof acknowledged), supplier availability confirmed /
unavailable, processing, packed, ready for dispatch, dispatched (courier and tracking
only when staff entered them), tracking updated, out for delivery and delivered
(only when staff recorded them), delivery failed, cancelled, returned, payment proof
received, payment verified, payment rejected (with the staff reason), refund
initiated, refund completed (only when a refund reference is recorded), invoice PDF
(cash on delivery: at order placement; manual payment: after verification), credit
note PDF on refund, support acknowledgement, support replies from info@.

**Staff (notifications@)**: new order, high-value order (threshold in Internal
Notifications), payment proof submitted, payment rejected, refund requested, return
recorded, availability issue, low / out-of-stock (with cooldown and grouping), new
support message, database release / rollback / backup finished or failed, email
delivery failures, repeated failed admin confirmations. Critical items also appear
in the admin bell and, optionally, an HTTPS webhook.

**Reports (Asia/Karachi)**: daily at 21:00, weekly on Sunday at 21:00, monthly on the
1st (previous month). Each is off until enabled in Scheduled Reports. Figures:
orders, verified/awaiting payment, delivered, cancelled, new customers, gross sales,
payments collected, refunds, net collected, pending verification, best sellers,
low stock. **Profit is never shown** (cost data is not recorded). Each period is
queued once per recipient, even after a restart.

**Not implemented (no reliable data)**: restock alerts (no consent capture),
abandoned cart (the cart is stored only in the browser), suspicious-login detection,
inbox synchronisation of customer replies, “updated invoice” (orders cannot be
edited), separate payment-discrepancy email (covered by the rejection reason).

---

## 4. Google Workspace setup (manual, by the domain admin)

1. **Addresses.** Create orders@, payments@, accounts@, security@, marketing@,
   notifications@ and no-reply@ as **Groups** (or aliases) so that bounces and
   auto-replies sent to them reach a person. Suggested routing:
   - orders@, payments@, accounts@ → operations staff
   - security@, notifications@, no-reply@ → technical owner
   - marketing@ → marketing owner
   info@ remains a real mailbox (manual replies are read there).
2. **SMTP relay** — Admin console → Apps → Google Workspace → Gmail → Routing →
   **SMTP relay service** → Add:
   - Allowed senders: *Only addresses in my domains*
   - Authentication: *Only accept mail from the specified IP addresses* → the
     server’s public outbound IP (from Coolify/VPS). Optionally also *Require SMTP
     Authentication*, then set `SMTP_USER` / `SMTP_PASS` (an app password of a
     dedicated account).
   - *Require TLS encryption*: **on**
3. Alternative transports: `smtp_auth` (smtp.gmail.com with an app password; Gmail
   then limits sending and rewrites From to that account’s aliases) or `oauth2`
   (service credentials). The relay is recommended.
4. **Do not** send more than Google’s relay limits; the built-in rate limits
   (30/min, 1500/day, 200 marketing/hour) are deliberately below them.

## 5. DNS (checked 06 Dec 2026, read-only — nothing was changed)

| Record | Found | Action |
| --- | --- | --- |
| MX | Google (aspmx.l.google.com + alternates) | OK |
| SPF | `v=spf1 include:spf.efwd.registrar-servers.com include:_spf.google.com ~all` | Google is included. The `efwd.registrar-servers.com` include belongs to registrar email forwarding; remove it only if forwarding is no longer used. Keep `~all` until DMARC reports are clean, then consider `-all`. |
| DKIM | `google._domainkey` present (2048-bit) | Confirm in Admin console → Gmail → Authenticate email that signing is **started**. No keys were generated here. |
| DMARC | `v=DMARC1; p=none; rua=mailto:info@fastxhorizon.com; pct=100` | Monitor reports for 2–4 weeks after activation, then move to `p=quarantine; pct=25` → `pct=100` → `p=reject`. |

DNS changes are made only by the domain owner at the registrar.

---

## 6. Coolify environment

Copy the keys from `deploy/coolify/backend.env.example` into the backend resource
(secrets for `SMTP_PASS`, `EMAIL_OAUTH_*`, `EMAIL_PAYLOAD_KEY`, `EMAIL_LINK_SECRET`):

- `EMAIL_TRANSPORT=google_relay`, `SMTP_HOST=smtp-relay.gmail.com`, `SMTP_PORT=587`,
  `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=true` (STARTTLS is mandatory; certificates
  are always validated, TLS ≥ 1.2)
- `EMAIL_ENABLED=true` only when ready to test; activation is still a separate step
- `EMAIL_PAYLOAD_KEY` = `openssl rand -hex 32`
- `PUBLIC_SITE_URL`, `PUBLIC_API_URL`, `ADMIN_PANEL_URL` (https)
- `EMAIL_WORKER_ENABLED=false` on any extra replica (one sender process)
- The storefront must serve `/email/fastxhorizon-logo-email.png` (included in
  `frontend/public/email/`).

## 7. Activation procedure

1. Deploy with `EMAIL_ENABLED=false`. Email Management shows “not active”.
2. Set the transport variables, `EMAIL_ENABLED=true`, redeploy.
3. SMTP Configuration → **Test connection** (must pass).
4. Sender Identities → **Send test** from each of the 8 identities to a company
   inbox → open *Show original* → SPF, DKIM (d=fastxhorizon.com) and DMARC = PASS →
   **Confirm**.
5. Internal Notifications → set management recipients (password required).
6. Email Automations → review; Scheduled Reports → enable the ones wanted.
7. Settings & Security → checklist all green → **Activate** (password + authenticator
   + type ACTIVATE). Cutoff = that moment.
8. Place one real test order with a staff email address and follow it through.

**Emergency stop**: Settings & Security → Emergency stop (no password needed, a
reason is required; optionally cancel everything still waiting). Re-activation sets
a new cutoff, so nothing that happened while stopped is sent later.

**Rollback of the feature**: set `EMAIL_TRANSPORT=disabled` (or `EMAIL_ENABLED=false`)
and redeploy. Queued jobs stay in the database and are not sent.

## 8. Security

- Super Admin only (`EMAIL_ADMIN_EMAILS` can narrow it further).
- State changes require the `X-FXH-Email-Action` header and an allowed Origin
  (CSRF), and are rate limited.
- Password + authenticator code is required to: activate, approve a campaign,
  switch off an essential (security) automation, change internal recipients, change
  rate limits/retention, retry an email whose outcome is unknown, lift a suppression.
  Three failed confirmations raise a security alert.
- Every change is in the admin audit log (Settings & Security → Audit trail).
- Unsubscribes and complaints can only be undone by the person re-subscribing
  (double opt-in), never by an admin.
- Lists mask recipient addresses; one-time codes and links are never displayed.
- Password reset was changed from an unauthenticated email-only reset to a
  single-use emailed token; changing the password revokes existing customer sessions.

## 9. Tests

- `cd backend && npx jest emailSystem` — sender policy, templates, escaping, header
  injection, sealing, signed links, SMTP classification, schedules, CSV, invoices.
- `EMAIL_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_email_test npx jest emailQueue`
  — full queue + admin API against an isolated database with a fake transport.
- `cd backend && npm test -- sellerEmail.spec` — seller templates, seller sender identity, seller gate.
- `SELLER_EMAIL_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_selleremail_test npm test -- sellerEmail.integration`
  — seller activation, authorization, cutoff, idempotency, recipient isolation, retries, emergency stop.

## 10. Seller emails (marketplace sellers)

Seller email is a separate, independently switched part of the same system
(same queue, worker, transport, templates, audit log, rate limits and retries).
Everything is **off by default**.

- **Sender**: `EMAIL_SELLERS_FROM` (planned: `sellers@fastxhorizon.com`), display
  name `EMAIL_SELLERS_FROM_NAME` (default "FASTXHORIZON Sellers"), Reply-To
  `info@`. It is not one of the eight identities and never appears in the global
  activation checklist, so configuring it cannot interrupt existing email.
  Optional, only if explicitly set: `EMAIL_SELLERS_FALLBACK_IDENTITY` =
  `general` | `notifications` | `system` sends seller email from that existing
  identity until sellers@ exists. Without either variable seller email has no
  sender and cannot be activated.
- **Verification**: on a real transport the exact seller address must be
  test-delivered and confirmed (Email Management → Seller Emails → Send sender
  test → Confirm delivery). If the address changes, a new confirmation is needed.
  A fallback counts as verified when that identity was already confirmed.
- **Activation**: Email Management → Seller Emails → Activate seller emails
  (password + authenticator, type `ACTIVATE SELLER EMAILS`). Needs the global
  system active. Sets a separate seller cutoff to "now": seller events before it
  are never emailed (no backfill). "Stop seller emails" (no password) stops only
  seller email and can cancel waiting seller emails.
- **Per-event switches**: 33 events in five groups (account & store, products,
  orders, money & withdrawals, support), each off by default. Previews, subject/
  intro customisation (Templates tab) and test sends with sample data to
  authorised company addresses.
- **Recipients**: always the current account email of the user who owns the
  store (or the applicant) — never the store's public contact email, never a
  customer. The worker re-checks ownership and the address right before sending
  and cancels (never redirects) if either changed.
- **Data**: no customer names, phones or addresses; bank data only masked; bank
  references shown as the last four characters; support replies are not copied
  into email (the seller reads them in the dashboard).
- **Events and triggers** (queued only after the business write succeeded; one
  idempotency key per real event):

  | Event | Trigger |
  |---|---|
  | application received | seller submits / resubmits the application |
  | under review / documents required / approved / rejected | admin application decision |
  | documents required | admin rejects a document or asks for a replacement; payout bank account rejected |
  | verification completed | admin verifies the payout bank account |
  | store activated | Super Admin opens a store directly; pending store set active |
  | store suspended (restricted/closed) / reactivated | admin store status change |
  | product submitted | seller submits a product for review |
  | product approved / rejected / revision required / published | admin product decision (incl. revision approve/reject) |
  | new order | COD sub-order created, or paid sub-order confirmed after payment verification |
  | order cancelled / fulfilment / delivery / return | admin or system sub-order status change (a seller's own changes are not emailed) |
  | order return | customer return request; admin return decision |
  | commission | refund recorded on a sub-order line (commission reversed) |
  | settlement pending | earnings recorded after delivery (sales, commission, net, hold date) |
  | settlement released | hold period over, earnings moved to available |
  | withdrawal requested / approved / rejected / completed / failed | seller request; admin withdrawal actions (failed includes "bank payment returned") |
  | ticket received / replied / resolved / reopened | seller creates a ticket; admin reply (resolved/closed); seller reply on a resolved ticket |
  | agreement updated | Super Admin saves a marketplace policy with a new version (one email per store and version) |
  | security alert | a new payout bank account is submitted for the store |

- **Schema**: additive only, no migration — `EmailSettings.seller*` fields
  (default off), `EmailSettings.senderVerification.*.address`, `EmailJob.category`
  value `seller`, `EmailJob.related.sellerUserId/merchantId`.
