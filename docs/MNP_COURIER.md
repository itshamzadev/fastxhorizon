# M&P Express Logistics courier integration

This document covers the M&P courier integration and is written for FASTXHORIZON developers and operators. It is based on the M&P COD API document, version 2025022404, and on the M&P Customer Portal Manual.

## Where the code lives

| Area | Files |
| --- | --- |
| M&P HTTP client | `backend/services/courier/mnp/client.js`, `mnp/config.js` |
| Business logic | `backend/services/courier/{settings,cities,booking,tracking,finance,label,statuses}.js` |
| Models (new collections) | `Shipment`, `CourierSetting`, `CourierCity`, `CourierPayment` |
| Order model | adds the optional `shippingCity` field. Existing orders are not rewritten. |
| Admin API | `backend/routes/courierAdmin.js` → `/api/admin/courier` |
| Public API | `backend/routes/courierPublic.js` → `/api/track` (`/cn/:cn`, `POST /order`, `/cities`, `/mine`) |
| Admin UI | `admin/src/features/courier/` (sidebar section "Courier Management") and the "M&P courier" card on the order page |
| Storefront | `/track-order` (`TrackShipment.jsx`), My orders on the account page, the courier block on `/orders/track`, and the optional City field at checkout |
| Tests | `backend/__tests__/courier.spec.js`, `backend/__tests__/courier.integration.spec.js`, `admin/tests/courier.test.tsx`, `frontend/src/tests/TrackShipment.test.js` |

## Activation checklist

Booking stays off until every step below is done.

There are two independent server switches:

| Switch | Controls | Needs credentials |
| --- | --- | --- |
| `MNP_TRACKING_ENABLED` | Public, read-only `CNTracking` (Track Order page, My orders, tracking sync of hand-attached CNs) | No |
| `MNP_ENABLED` | The merchant API: connection test, cities, booking, bulk booking, bulk tracking, void, reports, COD payments, shipper advices | Yes |

While a switch is not `true`, no request of that kind leaves the server. Pages that need it say so instead of showing an error. Recommended now: `MNP_TRACKING_ENABLED=true`, `MNP_ENABLED=false`.

1. Set the `MNP_*` variables listed in `backend/.env.example` on the server. Set `MNP_ENABLED=true`.
2. Restart the backend.
3. In Admin → Courier Management → Courier Settings, click **Test connection**. The test calls `GetAccounts` and must find `MNP_ACCOUNT_NO`.
4. Click **Sync cities**. This calls `Get_Cities` and `Get_Cities_All`.
5. A Super Admin switches on **M&P booking enabled**.
6. First real test: book one low-value COD order to a known address, check the CN in the M&P portal, then use **Refresh tracking** on the shipment. Compare M&P's status wording with the "Mapped to" column; any text shown as "not recognised" needs a rule in `backend/services/courier/statuses.js`.
7. Before any live order, confirm with M&P: the service names for `MNP_SERVICES`, whether `CNTracking` takes `id` as a path or a query parameter, and how zero-COD (prepaid) consignments are handled.

Prepaid (non-COD) booking has its own switch, which is off by default. Turn it on only after M&P has confirmed how this account handles consignments with zero COD.

## Booking rules

- Only an admin action creates a booking. Orders are never booked automatically.
- An order can be booked only when all of these hold:
  - It is not a marketplace order and not cancelled.
  - Its availability is `CONFIRMED`.
  - Its payment is not refunded or failed.
  - For prepaid orders, the payment is verified and the prepaid switch is on.
- `custRefNo` is always the order number. The `orderReferenceId` that M&P returns is saved as the consignment number (CN).
- An order can have only one active shipment. This is enforced by a unique index on `Shipment.activeOrderKey`.
- Booking calls are never retried.
  - If M&P times out or returns a 5xx error, the shipment is set to **unknown**.
  - The admin then clicks **Check with M&P**, which calls `CN_Detail_Customer_Order_No` with the order number.
  - The order can be released for a new booking only after that check finds no consignment.
- Bulk booking sends chunks of up to 50 orders and matches the results to orders by `orderRefNum`. One order failing does not affect the others.
- A consignment can be voided only while its status is "Shipment booked". The order, its stock and any refund are not changed.

## Hand-attached consignments (booked in the M&P portal)

Orders booked outside this system (M&P portal or an M&P branch) can be linked on the order page: **M&P courier → Attach existing M&P number**.

- No booking request is sent to M&P; this works while `MNP_ENABLED=false`.
- The CN must be 6–30 letters or digits, must not already belong to another order, and the order must not already have an active shipment.
- The order gets the courier and tracking number, and the customer can track the CN on `/track-order`. Only CNs stored as FASTXHORIZON shipments are trackable.
- Status and events come only from M&P tracking. When `MNP_TRACKING_ENABLED=true` the CN is checked once right away and then synced like other shipments.
- **Remove from order** unlinks a hand-attached CN (for example a typing mistake). It does not cancel the parcel at M&P; do that in the portal. "Cancel consignment at M&P" (void) is not offered for hand-attached CNs.

## Tracking

- Transport: with the merchant API on (`MNP_ENABLED` + credentials) a run uses `Bulk_Consignment_Tracking_New`; otherwise, with `MNP_TRACKING_ENABLED=true`, it asks public `CNTracking` one consignment at a time (at most 300 per run, paced).
- The scheduler checks once a minute whether a sync is due. The interval is `MNP_SYNC_INTERVAL_MINUTES`, or the value set in the admin settings.
- Bulk runs send at most 200 CNs per request.
- A lock in the database ensures only one sync runs at a time.
- Delivered, returned and cancelled shipments are no longer synced. One exception: delivered COD parcels that are still waiting for a payment record are synced for up to 45 days.
- Each event is stored once, using a SHA-1 key built from its time, status, location and narration.
- M&P status text is mapped to an internal status. Text that is not recognised is stored unchanged and does not change the shipment's status.
- When enabled, milestones are copied to the order's timeline, and the existing email events are queued once for each milestone. The milestones are: handed over or in transit, out for delivery, delivered, failed or rescheduled, and returned.
- The public tracking page asks M&P's public `CNTracking` endpoint (only when `MNP_TRACKING_ENABLED=true`) for fresh data when the stored data is older than 10 minutes. The time of the last check is stored on the shipment, so the 10-minute cache holds across server instances. If that call fails, the page shows the last known data.
- Public tracking rate limits (per IP) are shared by all server instances through MongoDB counters.

## COD

A parcel counts as **settled** only when M&P tracking reports a `PaymentID` with `AmountPaid > 0` for its CN. Delivery alone never marks a parcel as settled.

The Payment Report is fetched in windows of 31 days. Its rows are stored as M&P returns them, and they are linked to shipments through the PaymentID. The QSR report is fetched when needed and compared with our shipments.

## Known limitations of the M&P documentation

- The document shows only one tracking status literally ("Booked"). The other status mappings come from the Customer Portal Manual wording, so they need to be checked against real tracking data.
- `CNTracking` marks `id` as a path parameter in the example. The client calls `/CNTracking/4` first and falls back to `?id=4` if that path does not exist.
- The bulk booking example has no `AccountNo`, `subAccountId` or `ReturnLocation` fields, so none are sent.
- The service names (`MNP_SERVICES`) are "to be shared by M&P". The defaults are `Overnight,Second Day`.
- The API has no label endpoint and no reverse-pickup endpoint.
  - The PDF this system produces is a FASTXHORIZON packing label, clearly marked as not an official M&P label.
  - Official airway bills and reverse pickups are handled in the M&P portal.
- `GetInitData`, `GetAdvices` and `SaveAdvice` are not used.
