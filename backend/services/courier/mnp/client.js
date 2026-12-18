/**
 * Thin HTTP client for the documented M&P COD API (API_Documentation.pdf,
 * version 2025022404). Endpoint paths, HTTP methods and parameter names are
 * copied exactly from the document, including its capitalisation quirks
 * (UserName vs username, isSucces, Accountno ...).
 *
 * Rules:
 * - Write calls (booking, bulk booking, void, shipper advice) are NEVER
 *   retried automatically: a timed-out booking may still have been created,
 *   so the caller reconciles instead (CN_Detail_Customer_Order_No).
 * - Read calls retry a little on timeouts, network errors and 5xx.
 * - Outbound calls are paced (simple rate limit) and time out.
 * - Error messages are redacted: credentials never reach logs or responses.
 */
const axios = require('axios');
const { readConfig, redact, credentialsConfigured } = require('./config');

let http = axios.create();
/** Tests inject a fake transport here. */
function setHttp(instance) { http = instance || axios.create(); }

const MIN_GAP_MS = 250;
let nextSlot = 0;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function pace() {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > now) await sleep(slot - now);
}
function resetPacing() { nextSlot = 0; }

class MnpError extends Error {
  /**
   * kind: config | timeout | network | http | rejected | invalid_response
   * "timeout" and "network" on a write mean: the outcome is UNKNOWN.
   */
  constructor(kind, message, { status = null, details = null } = {}) {
    super(message);
    this.name = 'MnpError';
    this.kind = kind;
    this.status = status;
    this.details = details;
  }

  get outcomeUnknown() { return this.kind === 'timeout' || this.kind === 'network' || (this.kind === 'http' && this.status >= 500); }
}

function truthy(value) { return value === true || String(value).trim().toLowerCase() === 'true'; }
/** Most M&P responses wrap one object in an array. */
function unwrap(data) { return Array.isArray(data) ? (data[0] ?? null) : data; }
function successOf(body) { return truthy(body?.isSuccess ?? body?.isSucces ?? body?.status); }

/**
 * Two independent server switches decide whether a request may leave:
 * - scope "tracking" (public CNTracking only): MNP_TRACKING_ENABLED=true.
 * - scope "merchant" (everything that uses the merchant account): MNP_ENABLED=true
 *   and credentials. While a switch is off, no request of that kind is sent.
 */
function requireAccess(config, scope = 'merchant') {
  if (scope === 'tracking') {
    if (!config.trackingEnabled) throw new MnpError('config', 'M&P public tracking is switched off on the server (MNP_TRACKING_ENABLED is not true). No request was sent to M&P.');
    return;
  }
  if (!config.envEnabled) throw new MnpError('config', 'M&P is switched off on the server (MNP_ENABLED is not true). No request was sent to M&P.');
  if (!credentialsConfigured(config)) throw new MnpError('config', 'M&P credentials are not configured on the server (MNP_USERNAME, MNP_PASSWORD, MNP_ACCOUNT_NO).');
}

function toMnpError(error, config, label) {
  if (error instanceof MnpError) return error;
  const code = error?.code || '';
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout/i.test(error?.message || '')) {
    return new MnpError('timeout', `M&P did not answer in time (${label}).`);
  }
  if (error?.response) {
    const status = error.response.status;
    const body = error.response.data;
    const remote = typeof body === 'string' ? body.slice(0, 200) : (body?.message || body?.Message || body?.msg || '');
    return new MnpError('http', redact(`M&P returned HTTP ${status} for ${label}${remote ? `: ${remote}` : ''}`, config), { status });
  }
  return new MnpError('network', redact(`Could not reach M&P (${label}): ${error?.message || 'network error'}`, config));
}

async function call({ method, url, params, data, label, retries = 0, scope = 'merchant' }) {
  const config = readConfig();
  requireAccess(config, scope);
  let attempt = 0;
  for (;;) {
    try {
      await pace();
      const response = await http.request({ method, url, params, data, timeout: config.timeoutMs, headers: { Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json' } : {}) }, validateStatus: (status) => status >= 200 && status < 300 });
      let body = response.data;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { throw new MnpError('invalid_response', `M&P sent an unreadable response for ${label}.`); }
      }
      return body;
    } catch (raw) {
      const error = toMnpError(raw, config, label);
      const retryable = error.kind === 'timeout' || error.kind === 'network' || (error.kind === 'http' && error.status >= 500);
      if (!retryable || attempt >= retries) throw error;
      attempt += 1;
      await sleep(500 * (2 ** (attempt - 1)));
    }
  }
}

const api = (path) => `${readConfig().apiBaseUrl}/${path}`;
const creds = () => { const c = readConfig(); return { username: c.username, password: c.password }; };

/* ------------------------------- Accounts -------------------------------- */

/** 7.2 GET UserManagement/GetAccounts — used as the connection test. */
async function getAccounts() {
  const body = await call({ method: 'GET', url: api('UserManagement/GetAccounts'), params: creds(), label: 'GetAccounts', retries: 1 });
  const data = unwrap(body);
  if (!successOf(data)) throw new MnpError('rejected', `M&P rejected the credentials: ${data?.message || 'no message'}`);
  return (data.locationList || []).map((item) => ({ accountNo: String(item.AccountNo || ''), isCod: truthy(item.IsCod) }));
}

/** 7.1 GET UserManagement/GetSubAccounts */
async function getSubAccounts() {
  const body = await call({ method: 'GET', url: api('UserManagement/GetSubAccounts'), params: { ...creds(), accountNo: readConfig().accountNo }, label: 'GetSubAccounts', retries: 1 });
  const data = unwrap(body);
  if (!successOf(data)) throw new MnpError('rejected', `M&P did not return sub-accounts: ${data?.message || 'no message'}`);
  return (data.locationList || []).map((item) => ({ subAccountId: String(item.subAccountId ?? ''), shipperName: item.shipperName || '', shipperAddress: item.shipperAddress || '' }));
}

/** 3.1 GET Locations/Get_locations */
async function getLocations() {
  const body = await call({ method: 'GET', url: api('Locations/Get_locations'), params: { ...creds(), AccountNo: readConfig().accountNo }, label: 'Get_locations', retries: 1 });
  const data = unwrap(body);
  if (!successOf(data)) throw new MnpError('rejected', `M&P did not return locations: ${data?.message || 'no message'}`);
  return (data.locationList || []).map((item) => ({ locationId: String(item.locationID ?? ''), name: item.locationName || '', address: item.locationAddress || '' }));
}

/* -------------------------------- Cities --------------------------------- */

function cityList(body) {
  const data = unwrap(body);
  const list = Array.isArray(data?.City) ? data.City : [];
  return [...new Set(list.map((name) => String(name || '').replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

/** 2.1 GET Branches/Get_Cities — cities for booking (origin side). */
async function getCities() {
  return cityList(await call({ method: 'GET', url: api('Branches/Get_Cities'), params: { ...creds(), AccountNo: readConfig().accountNo }, label: 'Get_Cities', retries: 1 }));
}

/** 2.2 GET Branches/Get_Cities_All — cities for delivery (destination). */
async function getCitiesAll() {
  return cityList(await call({ method: 'GET', url: api('Branches/Get_Cities_All'), params: { ...creds(), AccountNo: readConfig().accountNo }, label: 'Get_Cities_All', retries: 1 }));
}

/* ------------------------------- Booking --------------------------------- */

/**
 * 1.1 POST Booking/InsertBookingData. `input` holds the consignment fields;
 * account values are added from the server environment. Never retried.
 * Returns { consignmentNumber, message }.
 */
async function insertBooking(input) {
  const config = readConfig();
  const payload = {
    username: config.username,
    password: config.password,
    consigneeName: input.consigneeName,
    consigneeAddress: input.consigneeAddress,
    consigneeMobNo: input.consigneeMobNo,
    consigneeEmail: input.consigneeEmail || '',
    destinationCityName: input.destinationCityName,
    pieces: input.pieces,
    weight: input.weight,
    codAmount: input.codAmount,
    custRefNo: input.custRefNo,
    productDetails: input.productDetails || '',
    fragile: input.fragile ? 'YES' : 'NO',
    service: input.service,
    remarks: input.remarks || '',
    insuranceValue: String(input.insuranceValue || 0),
    locationID: config.locationId,
    AccountNo: config.accountNo,
    ...(config.insertType ? { InsertType: Number(config.insertType) } : {}),
    ReturnLocation: config.returnLocation,
    subAccountId: Number(config.subAccountId),
  };
  const body = await call({ method: 'POST', url: api('Booking/InsertBookingData'), data: payload, label: 'InsertBookingData', retries: 0 });
  const data = unwrap(body);
  const cn = String(data?.orderReferenceId || '').trim();
  if (!successOf(data) || !/^[0-9A-Za-z]{6,30}$/.test(cn)) {
    throw new MnpError('rejected', `M&P did not accept the booking: ${data?.message || 'no message'}`, { details: { message: data?.message || '' } });
  }
  return { consignmentNumber: cn, message: data.message || '' };
}

/**
 * 1.3 POST Booking/InsertBulkBookingData. The document lists only
 * locationID and InsertType at the top level (no AccountNo, subAccountId or
 * ReturnLocation), so exactly those are sent. Never retried.
 * Returns [{ custRefNo, success, consignmentNumber, message }].
 */
async function insertBulkBooking(list) {
  const config = readConfig();
  const payload = {
    username: config.username,
    password: config.password,
    locationID: config.locationId,
    ...(config.insertType ? { InsertType: Number(config.insertType) } : {}),
    BulkConsignmentList: list.map((input, index) => ({
      id: index + 1,
      consigneeName: input.consigneeName,
      consigneeAddress: input.consigneeAddress,
      consigneeMobNo: input.consigneeMobNo,
      consigneeEmail: input.consigneeEmail || '',
      destinationCityName: input.destinationCityName,
      pieces: input.pieces,
      weight: input.weight,
      codAmount: input.codAmount,
      custRefNo: input.custRefNo,
      productDetails: input.productDetails || '',
      fragile: input.fragile ? 'YES' : 'NO',
      service: input.service,
      remarks: input.remarks || '',
      insuranceValue: String(input.insuranceValue || 0),
    })),
  };
  const body = await call({ method: 'POST', url: api('Booking/InsertBulkBookingData'), data: payload, label: 'InsertBulkBookingData', retries: 0 });
  const data = unwrap(body);
  const rows = Array.isArray(data?.orderReferenceIdList) ? data.orderReferenceIdList : null;
  if (!rows) throw new MnpError(successOf(data) ? 'invalid_response' : 'rejected', `M&P did not accept the bulk booking: ${data?.message || 'no message'}`);
  return rows.map((row) => {
    const success = truthy(row?.success);
    const message = String(row?.message || '').trim();
    return { custRefNo: String(row?.orderRefNum || '').trim(), success, consignmentNumber: success && /^[0-9A-Za-z]{6,30}$/.test(message) ? message : '', message };
  });
}

/** 1.2 POST Booking/VoidConsignment. Never retried. Returns [{ consignmentNumber, success, message }]. */
async function voidConsignments(consignmentNumbers) {
  const config = readConfig();
  const body = await call({ method: 'POST', url: api('Booking/VoidConsignment'), data: { Username: config.username, password: config.password, locationID: config.locationId, consignmentNumberList: consignmentNumbers }, label: 'VoidConsignment', retries: 0 });
  const data = unwrap(body);
  const rows = Array.isArray(data?.orderReferenceIdList) ? data.orderReferenceIdList : [];
  if (!rows.length) throw new MnpError('rejected', `M&P did not void the consignment: ${data?.message || 'no message'}`);
  return rows.map((row) => ({ consignmentNumber: String(row?.consignmentNumber || ''), success: truthy(row?.success), message: String(row?.message || '') }));
}

/* ------------------------------- Tracking -------------------------------- */

function trackingRecord(item) {
  if (!item || !item.ConsignmentNumber) return null;
  const events = (Array.isArray(item.CNTrackingDetail) ? item.CNTrackingDetail : []).map((event) => ({
    time: String(event?.TransactionTime || ''),
    status: String(event?.TrackingStatus || '').trim(),
    location: String(event?.Location || '').trim(),
    narration: String(event?.TrackingNarration || '').trim(),
    tagId: String(event?.TrackingTagID || ''),
  })).filter((event) => event.status || event.narration);
  return {
    consignmentNumber: String(item.ConsignmentNumber),
    orderId: String(item.OrderId || ''),
    originCity: String(item.OriginCity || '').trim(),
    destinationCity: String(item.DestinationCity || '').trim(),
    bookingDate: String(item.BookingDate || ''),
    codAmount: item.CODAmount === null || item.CODAmount === undefined || item.CODAmount === '' ? null : Number(item.CODAmount),
    weight: item.Weight === null || item.Weight === undefined || item.Weight === '' ? null : Number(item.Weight),
    pieces: item.Pieces === null || item.Pieces === undefined || item.Pieces === '' ? null : Number(item.Pieces),
    serviceType: String(item.ServiceType || ''),
    payment: {
      paymentId: item.PaymentID ? String(item.PaymentID) : '',
      instrumentNumber: item.InstrumentNumber ? String(item.InstrumentNumber) : '',
      paymentDate: item.PaymentDate ? String(item.PaymentDate) : '',
      amountPaid: item.AmountPaid === null || item.AmountPaid === undefined || item.AmountPaid === '' ? null : Number(item.AmountPaid),
    },
    events,
  };
}

/**
 * 6.1 GET CNTracking (tracking.mulphilog.com.pk). The document's example
 * marks `id` as a PATH parameter ("ID always be 4"), so /CNTracking/4 is
 * tried first; if that route does not exist, the query form ?id=4 is used.
 */
async function trackSingle(consignmentNumber) {
  const config = readConfig();
  const base = config.trackingApiUrl;
  const params = { consignment: consignmentNumber };
  let body;
  try {
    body = await call({ method: 'GET', url: `${base}/${encodeURIComponent(config.trackingId)}`, params, label: 'CNTracking', retries: 1, scope: 'tracking' });
  } catch (error) {
    if (!(error instanceof MnpError) || error.kind !== 'http' || ![404, 405].includes(error.status)) throw error;
    body = await call({ method: 'GET', url: base, params: { ...params, id: config.trackingId }, label: 'CNTracking', retries: 1, scope: 'tracking' });
  }
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) return null;
  return trackingRecord(unwrap(data.tracking_Details));
}

/** 6.2 POST Tracking/Bulk_Consignment_Tracking_New — at most 200 per call. */
async function trackBulk(consignmentNumbers) {
  if (consignmentNumbers.length > 200) throw new MnpError('config', 'Bulk tracking accepts at most 200 consignments per request.');
  const config = readConfig();
  const body = await call({ method: 'POST', url: api('Tracking/Bulk_Consignment_Tracking_New'), data: { Username: config.username, Password: config.password, AccountNo: config.accountNo, Consignments: consignmentNumbers }, label: 'Bulk_Consignment_Tracking_New', retries: 2 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) {
    if (/invalid|not\s*found/i.test(String(data?.message || ''))) return [];
    throw new MnpError('rejected', `M&P bulk tracking failed: ${data?.message || 'no message'}`);
  }
  return (Array.isArray(data.tracking_Details) ? data.tracking_Details : []).map(trackingRecord).filter(Boolean);
}

/* -------------------------------- Reports -------------------------------- */

/** 4.3 POST Reports/CN_Detail_Customer_Order_No — finds bookings by our order number (used to reconcile timeouts). */
async function cnDetailByOrderRef(customerOrderRef) {
  const config = readConfig();
  const body = await call({ method: 'POST', url: api('Reports/CN_Detail_Customer_Order_No'), data: { UserName: config.username, Password: config.password, CustomerOrderRef: customerOrderRef, AccountNumber: config.accountNo }, label: 'CN_Detail_Customer_Order_No', retries: 2 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) return [];
  return (Array.isArray(data.Details) ? data.Details : []).map((row) => ({
    consignmentNumber: String(row?.consignmentNumber || ''),
    customerOrderNo: String(row?.CustomerOrderNo || ''),
    destinationCity: String(row?.DestinationCity || ''),
    codAmount: Number(row?.CODAmount || 0),
    weight: Number(row?.weight || 0),
    pieces: Number(row?.pieces || 0),
    serviceType: String(row?.ServiceType || ''),
  })).filter((row) => row.consignmentNumber);
}

/** 4.2 POST Reports/Payment_Report — at most 31 days. */
async function paymentReport(dateFrom, dateTo) {
  const config = readConfig();
  const body = await call({ method: 'POST', url: api('Reports/Payment_Report'), data: { UserName: config.username, Password: config.password, dateFrom, dateTo, locationID: config.locationId }, label: 'Payment_Report', retries: 2 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) {
    if (/no\s*record|not\s*found/i.test(String(data?.message || ''))) return { header: {}, rows: [] };
    throw new MnpError('rejected', `M&P payment report failed: ${data?.message || 'no message'}`);
  }
  return {
    header: { zoneName: data.ZoneName || '', branchName: data.BranchName || '', accountNo: data.AccountNo || '', accountName: data.AcccountName || data.AccountName || '', bankName: data.BankName || '' },
    rows: (Array.isArray(data.Details) ? data.Details : []).map((row) => ({
      serialNo: Number(row?.serial_no || 0),
      paymentId: String(row?.PaymentID || ''),
      paidOn: row?.PaidOn || null,
      rrAmount: Number(row?.RRAmount || 0),
      invoiceAmount: Number(row?.InvoiceAmount || 0),
      netPayable: Number(row?.NetPayable || 0),
      instrumentMode: String(row?.InstrumentMode || ''),
      instrumentNumber: String(row?.InstrumentNumber || ''),
    })).filter((row) => row.paymentId),
  };
}

/** 4.1 POST Reports/QSR_Report — month-wise consignment report. */
async function qsrReport(monthNumber, year) {
  const config = readConfig();
  const body = await call({ method: 'POST', url: api('Reports/QSR_Report'), data: { UserName: config.username, Password: config.password, MonthNumber: monthNumber, year, locationID: config.locationId }, label: 'QSR_Report', retries: 2 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) {
    if (/no\s*record|not\s*found/i.test(String(data?.message || ''))) return [];
    throw new MnpError('rejected', `M&P QSR report failed: ${data?.message || 'no message'}`);
  }
  return (Array.isArray(data.Details) ? data.Details : []).map((row) => ({
    consignmentNumber: String(row?.consignmentNumber || ''),
    bookingDate: String(row?.BookingDate || ''),
    destination: String(row?.DESTINATION || ''),
    service: String(row?.SERVICE || ''),
    weight: Number(row?.WEIGHT || 0),
    receivedBy: String(row?.receivedBy || ''),
    deliveryDate: String(row?.deliveryDate || ''),
    codAmount: Number(row?.CODAmount || 0),
    paymentMode: String(row?.PaymentMode || ''),
    rrStatus: String(row?.RRStatus || ''),
    chequeNo: row?.CHEQUENO ? String(row.CHEQUENO) : '',
  })).filter((row) => row.consignmentNumber);
}

/** 4.5 GET Reports/GetProofOfDelivery */
async function proofOfDelivery(consignmentNumber) {
  const body = await call({ method: 'GET', url: api('Reports/GetProofOfDelivery'), params: { ...creds(), consignmentNumber }, label: 'GetProofOfDelivery', retries: 1 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess) || !data?.proofOfDeliveryList) return null;
  const pod = data.proofOfDeliveryList;
  const httpsOnly = (value) => (/^https:\/\//i.test(String(value || '')) ? String(value) : '');
  return {
    lastAttemptDate: String(pod.LastAttemptDate || ''),
    currentLocation: String(pod.CurrentLocation || ''),
    deliveryStatus: String(pod.DeliveryStatus || ''),
    deliveryReason: String(pod.DeliveryReason || ''),
    receivedBy: String(pod.ReceivedBy || '').trim(),
    relation: String(pod.Relation || ''),
    deliveryAttempts: Number(pod.DeliveryAttempts || 0),
    signatureImage: httpsOnly(pod.SignatureImage),
    supportingImage: httpsOnly(pod.SupportingImage),
  };
}

/* ---------------------------- Shipper advice ----------------------------- */

/** 5.1 GET ShipperAdvice/GetShipperAdvices — open (0) or closed (1) advices. */
async function getShipperAdvices({ closed = false, consignmentNumber = '', startDate = '', endDate = '' } = {}) {
  const params = { ...creds(), Accountno: readConfig().accountNo, reportcheckbox: closed ? '1' : '0' };
  if (consignmentNumber) params.cn = consignmentNumber;
  if (startDate) params.StartDate = startDate;
  if (endDate) params.EndDate = endDate;
  const body = await call({ method: 'GET', url: api('ShipperAdvice/GetShipperAdvices'), params, label: 'GetShipperAdvices', retries: 1 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) {
    if (/no\s*record|not\s*found/i.test(String(data?.message || ''))) return [];
    throw new MnpError('rejected', `M&P shipper advice list failed: ${data?.message || 'no message'}`);
  }
  return (Array.isArray(data.Details) ? data.Details : []).map((row) => ({
    consignmentNumber: String(row?.CONSIGNMENTNUMBER || ''),
    bookingDate: String(row?.BOOKINGDATE || ''),
    ticketNo: String(row?.TICKETNO || ''),
    ticketDate: String(row?.TICKETDATE || ''),
    createdOn: row?.CREATEDON || null,
    destinationBranch: String(row?.DESTINATIONBRANCH || ''),
    pendingReason: String(row?.PENDINGREASON || ''),
    standardNote: String(row?.STANDARDNOTE || ''),
    callStatus: String(row?.CALLSTATUS || ''),
    kpi: String(row?.KPI || ''),
    additionalRemarks: String(row?.ADDITIONALREMARKS || ''),
    orderRefNo: String(row?.OrderRefNo || ''),
    comment: String(row?.Comment || ''),
  })).filter((row) => row.consignmentNumber);
}

const ADVICE_OPTIONS = { hold: 1, return: 2, reattempt: 3 };
const REATTEMPT_OPTIONS = { same_address: 1, new_address: 2, hold_in_office: 3, reason_fake: 4 };

/** 5.2 GET ShipperAdvice/CloseShipperAdvice. Never retried. */
async function closeShipperAdvice({ consignmentNumber, advice, reattempt = '', remarks = '', consigneeAddress = '', consigneePhone = '' }) {
  const adviceoption = ADVICE_OPTIONS[advice];
  if (!adviceoption) throw new MnpError('config', 'Unknown shipper advice option.');
  const params = { ...creds(), accountno: readConfig().accountNo, consignment: consignmentNumber, adviceoption };
  if (advice === 'reattempt') {
    if (!REATTEMPT_OPTIONS[reattempt]) throw new MnpError('config', 'Choose how the re-attempt should be made.');
    params.reattempt = REATTEMPT_OPTIONS[reattempt];
  }
  if (remarks) params.remarks = remarks;
  if (consigneeAddress) params.consigneeaddress = consigneeAddress;
  if (consigneePhone) params.consigneeno = consigneePhone;
  const body = await call({ method: 'GET', url: api('ShipperAdvice/CloseShipperAdvice'), params, label: 'CloseShipperAdvice', retries: 0 });
  const data = unwrap(body);
  if (!truthy(data?.isSuccess)) throw new MnpError('rejected', `M&P did not accept the advice: ${data?.message || 'no message'}`);
  return { message: data.message || 'Success' };
}

/** 5.6 GET ShipperAdvice/TicketDetails */
async function ticketDetails(consignmentNumber) {
  const body = await call({ method: 'GET', url: api('ShipperAdvice/TicketDetails'), params: { cn: consignmentNumber }, label: 'TicketDetails', retries: 1 });
  const data = unwrap(body);
  if (Number(data?.sts) !== 0) return [];
  return (Array.isArray(data.data) ? data.data : []).map((row) => ({
    ticketNo: String(row?.TicketNo || ''),
    status: row?.Status ? String(row.Status) : '',
    reason: String(row?.Reason || ''),
    callStatus: String(row?.CallStatus || ''),
    callTime: String(row?.CallTime || ''),
    callTrack: String(row?.CallTrack || ''),
    comments: String(row?.Comments || ''),
  }));
}

module.exports = {
  MnpError, setHttp, resetPacing, truthy,
  getAccounts, getSubAccounts, getLocations, getCities, getCitiesAll,
  insertBooking, insertBulkBooking, voidConsignments,
  trackSingle, trackBulk,
  cnDetailByOrderRef, paymentReport, qsrReport, proofOfDelivery,
  getShipperAdvices, closeShipperAdvice, ticketDetails,
  ADVICE_OPTIONS, REATTEMPT_OPTIONS,
};
