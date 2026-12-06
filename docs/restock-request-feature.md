# "Request This Product" — Out-of-Stock Requests

FASTXHORIZON already had an arrange-on-request system (`ArrangementRequest`, 50% advance workflow; see `PRODUCT_REQUESTS.md`). It was **extended**, not duplicated.

## Customer experience
- **In stock:** the selected product or variant shows the normal **Add to Cart**.
- **Out of stock:**
  - Add to Cart is disabled;
  - a **"Request This Product"** button appears with the message *"Out of stock? Request this product and we'll check availability for you."*;
  - the button opens a modal form.
- **Form fields:**
  - product name and product ID (pre-filled, read-only);
  - selected size/colour option (when applicable);
  - name, contact number, email (optional), quantity (1–20) and notes (optional, up to 500 characters).
- **Signed-in customers:** name and email are pre-filled from the verified account (`/api/auth/me`). The request is linked to the account and appears under "My product requests".
- **After submitting:** the customer gets a request number and a private tracking link. The text states that availability is not guaranteed, that no payment is taken, and that a 50% advance is required only if the product can be arranged.
- **Duplicate submission** (same phone, product and option while a request is still open, within 7 days): "You already have an open request". No new record is created and no tracking link is revealed.
- **Old links:** `/arrange/:id` still works and uses the same form.
- **Checkout:** unavailable quantities cannot be checked out. The checkout performs an atomic product-stock check, and the request endpoint refuses in-stock items (409).

## Lifecycle
Stages are layered over the existing detailed statuses (the 50% advance path is unchanged):

| Stage | Statuses |
|---|---|
| Pending | PENDING_REVIEW |
| Reviewing | CHECKING_AVAILABILITY |
| Sourcing | SOURCING, ADVANCE_VERIFIED, ORDERED_FROM_SUPPLIER |
| Available | AVAILABLE_AWAITING_ADVANCE, AVAILABLE_CONFIRMED, ADVANCE_PENDING, ADVANCE_SUBMITTED, PRODUCT_ARRIVED, READY_FOR_DELIVERY, READY_TO_DISPATCH, SHIPPED |
| Fulfilled | DELIVERED, COMPLETED |
| Rejected | REJECTED, NOT_AVAILABLE, UNAVAILABLE |
| Cancelled | CANCELLED, REFUND_PENDING, REFUNDED |

New transitions:
- Pending/Reviewing → Sourcing;
- Sourcing → Available (only before an advance is verified);
- Available → Fulfilled (when the restocked item was bought through the normal store checkout; a note such as the store order number is required).

Closed requests cannot be reopened.

## Admin (Admin → Product Requests)
- Stage tabs with counts, plus search by request number, customer or phone.
- A detail dialog shows:
  - linked product (with link), selected option, SKU and quantity;
  - customer contact details and account/guest flag;
  - stage, status and totals.
- Status changes show only the permitted next steps. A confirmed unit price is required for "Available" (the 50% advance is computed server-side).
- Existing payment verify/reject actions are preserved.
- **Internal notes** are visible to staff only, never on customer endpoints.
- A combined **history** timeline shows status changes and notes.
- **Duplicate-processing protection:**
  - every change sends `expectedStatus`; a stale screen gets "Reload before changing it";
  - optimistic concurrency on the document means that of two simultaneous changes, exactly one succeeds.
- Every admin action is written to the admin audit log.
- **Access:** requires an admin session with the `manage_inventory` permission (unauthenticated → 401, without permission → 403).

## Notifications
- **Admins:** each new request creates an in-app admin notification through the existing notification outbox (and the existing Firebase push, if it is enabled in that environment).
- **Customers:** **no automatic messages are sent.** No customer messaging service (SMS/WhatsApp/email) is configured and tested in this project. Customers follow progress through their private tracking link or account page.

## Security
- **Public rate limits:** 5 submissions per IP per 10 minutes, and 3 per phone number per hour.
- **Validation** on the client and the server:
  - name 2–120 characters with letters;
  - phone 10–15 digits;
  - optional valid email;
  - integer quantity 1–20;
  - notes up to 500 characters.
- **Sanitisation:** control characters and angle brackets are stripped. Text is always rendered as text, never as HTML.
- **No public exposure of contact details:** tracking requires the private token, and the duplicate response never returns a token.
- **No automatic order, payment or reservation** is created.

## API changes
- `POST /api/arrangements`:
  - optional customer token;
  - `city`/`address` are now optional;
  - `source` is accepted;
  - response includes `stage`;
  - duplicate response is `200 { duplicate: true }`;
  - field errors return `{ field }`.
- `GET /api/arrangements/:requestNumber` and `/mine` now include `stage`.
- `GET /api/admin/product-requests?stage=PENDING` returns `meta.stages` counts; items include `stage` and `allowedNextStatuses`.
- `PATCH /api/admin/product-requests/:id/workflow` accepts `expectedStatus` (409 `stale_request`).
- `POST /api/admin/product-requests/:id/notes` is new.

**Model (backward compatible):** `dedupeKey`, `source`, `internalNotes`, `productSnapshot.sku/options`, optimistic concurrency; `customer.city/address` are no longer required.

## Bugs fixed in the existing feature
- Requests from signed-in customers were never linked to the account (the route never read the token), so "My product requests" was always empty.
- The variant label read `variant.color/size/name`, which don't exist on variants. It now uses the variant options.

## Tests
- **API end-to-end** (isolated database): 27 checks, including validation, duplicates, rate limit, tracking access, 401/403, stage filter, concurrent updates, notes privacy, transitions and audit logging. 26 passed automatically; the notification check needed a short delay and was confirmed in the database (delivered to every admin).
- **Browser:** the request submitted from the product page; the admin requests list, detail and notes worked.
- **Unit:** stage mapping, transitions and model rules (backend); form validation, submission, duplicate handling, server field errors and prefill (storefront).
