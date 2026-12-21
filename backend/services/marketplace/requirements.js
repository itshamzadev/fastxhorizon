/**
 * Seller types and their document checklists. These are platform defaults,
 * not legal advice: they are configurable (MarketplaceSetting
 * .documentRequirementOverrides) and must be confirmed by a qualified
 * Pakistani compliance reviewer before seller registration goes live.
 *
 * Individuals and local sellers are NEVER asked for corporate documents.
 */

const SELLER_TYPES = {
  individual: { label: 'Individual seller', group: 'individual', badge: 'verified_seller', description: 'You sell in your own name, without a registered business.' },
  local_shopkeeper: { label: 'Local shopkeeper', group: 'individual', badge: 'verified_seller', description: 'You run a physical shop in your own name.' },
  home_business: { label: 'Home-based business', group: 'individual', badge: 'verified_seller', description: 'You make or sell products from home.' },
  sole_proprietorship: { label: 'Sole proprietorship', group: 'sole_proprietorship', badge: 'verified_business', description: 'A business owned by one person and registered with FBR in the proprietor\'s name.' },
  partnership: { label: 'Registered partnership or AOP', group: 'partnership', badge: 'verified_business', description: 'A partnership firm or association of persons.' },
  private_limited: { label: 'Private limited company', group: 'company', badge: 'verified_business', description: 'A company incorporated with SECP.' },
  single_member_company: { label: 'Single member company', group: 'company', badge: 'verified_business', description: 'A single member private company incorporated with SECP.' },
  other_registered: { label: 'Other legally registered business', group: 'other', badge: 'verified_business', description: 'Any other legally registered business structure.' },
};

// required: true | false | 'if_sales_tax' / 'if_ntn' (needed when that number was given)
// | 'if_bank' (goes with the bank account, which is only needed to withdraw)
const CONDITIONS = { if_sales_tax: 'if registered for sales tax', if_ntn: 'if you have an NTN', if_bank: 'when you add your bank account' };
const DOCS = {
  cnic_front: 'CNIC (front)',
  cnic_back: 'CNIC (back)',
  applicant_photo: 'Photo of you holding your CNIC',
  fbr_registration: 'FBR registration evidence (NTN / Active Taxpayer status)',
  sales_tax_registration: 'Sales tax registration certificate',
  bank_ownership: 'Bank account proof (cheque, statement or app screenshot showing the account title and IBAN)',
  address_evidence: 'Address proof (electricity bill or rent agreement)',
  shop_photo: 'Photo of your shop with its signboard',
  business_registration: 'Business registration evidence',
  incorporation_certificate: 'Certificate of Incorporation',
  company_ntn_certificate: 'Company NTN registration certificate',
  representative_cnic_front: 'Authorised representative CNIC (front)',
  representative_cnic_back: 'Authorised representative CNIC (back)',
  authorization_letter: 'Authorisation letter or board resolution',
  registered_office_evidence: 'Registered office address evidence',
  partnership_deed: 'Partnership deed',
  registration_certificate: 'Registration certificate',
  additional: 'Additional document requested by FASTXHORIZON',
};

const CHECKLISTS = {
  individual: [
    ['cnic_front', true], ['cnic_back', true], ['applicant_photo', false], ['fbr_registration', 'if_ntn'],
    ['sales_tax_registration', 'if_sales_tax'], ['bank_ownership', 'if_bank'], ['address_evidence', true], ['shop_photo', false],
  ],
  // A shop can be checked in person, so the photos are required.
  local_shopkeeper: [
    ['cnic_front', true], ['cnic_back', true], ['applicant_photo', true], ['shop_photo', true], ['address_evidence', true],
    ['bank_ownership', 'if_bank'], ['fbr_registration', 'if_ntn'], ['sales_tax_registration', 'if_sales_tax'],
  ],
  sole_proprietorship: [
    ['cnic_front', true], ['cnic_back', true], ['fbr_registration', true], ['business_registration', false],
    ['bank_ownership', 'if_bank'], ['sales_tax_registration', 'if_sales_tax'],
  ],
  company: [
    ['incorporation_certificate', true], ['company_ntn_certificate', true], ['sales_tax_registration', 'if_sales_tax'],
    ['representative_cnic_front', true], ['representative_cnic_back', true], ['authorization_letter', true],
    ['bank_ownership', 'if_bank'], ['registered_office_evidence', true],
  ],
  partnership: [
    ['partnership_deed', true], ['registration_certificate', false], ['fbr_registration', true],
    ['representative_cnic_front', true], ['representative_cnic_back', true], ['authorization_letter', true],
    ['bank_ownership', 'if_bank'], ['sales_tax_registration', 'if_sales_tax'],
  ],
  other: [
    ['registration_certificate', true], ['fbr_registration', true], ['representative_cnic_front', true],
    ['representative_cnic_back', true], ['authorization_letter', true], ['bank_ownership', 'if_bank'],
    ['sales_tax_registration', 'if_sales_tax'],
  ],
};

function checklistFor(sellerType, { salesTaxNumber = '', ntn = '', overrides = {} } = {}) {
  const info = SELLER_TYPES[sellerType];
  if (!info) return [];
  const base = CHECKLISTS[sellerType] || CHECKLISTS[info.group] || [];
  const override = overrides && typeof overrides === 'object' ? overrides[sellerType] : null;
  const rows = base.map(([key, required]) => {
    let effective = required;
    if (override && Object.prototype.hasOwnProperty.call(override, key)) effective = override[key];
    if (effective === 'if_sales_tax') effective = Boolean(String(salesTaxNumber || '').trim());
    else if (effective === 'if_ntn') effective = Boolean(String(ntn || '').trim());
    return { key, label: DOCS[key], required: effective === true, conditional: Boolean(CONDITIONS[required]), condition: CONDITIONS[required] || '' };
  });
  rows.push({ key: 'additional', label: DOCS.additional, required: false, conditional: false, condition: '' });
  return rows;
}

const isBusinessType = (sellerType) => ['sole_proprietorship', 'partnership', 'company', 'other'].includes(SELLER_TYPES[sellerType]?.group);
const isCorporateType = (sellerType) => ['company', 'partnership', 'other'].includes(SELLER_TYPES[sellerType]?.group);

// ---------------------------------------------------------------- validators
// Format checks only: a valid format does not prove identity or registration.

function normalizeCnic(value) {
  const digits = String(value || '').replace(/[\s-]/g, '');
  return /^\d{13}$/.test(digits) ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}` : null;
}

function normalizePkMobile(value) {
  const compact = String(value || '').replace(/[\s()-]/g, '');
  const match = /^(?:\+92|0092|92|0)(3\d{9})$/.exec(compact);
  return match ? `+92${match[1]}` : null;
}

function normalizeIban(value) {
  const compact = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^PK\d{2}[A-Z]{4}[0-9A-Z]{16}$/.test(compact)) return null;
  // ISO 13616 mod-97 check.
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1 ? compact : null;
}

// NTN formats differ (individual CNIC-based, 7+1 digit company NTN, ...):
// accept a permissive alphanumeric identifier instead of one universal rule.
function normalizeTaxId(value) {
  const text = String(value || '').trim().toUpperCase();
  if (!text) return '';
  return /^[0-9A-Z][0-9A-Z-]{5,19}$/.test(text) ? text : null;
}

const RESERVED_SLUGS = new Set(['fastxhorizon', 'fxh', 'official', 'admin', 'administrator', 'support', 'help', 'seller', 'sellers', 'store', 'stores', 'shop', 'api', 'www', 'mail', 'controlpanel', 'account', 'checkout', 'cart', 'login', 'register']);
const PROTECTED_NAME_FRAGMENTS = ['fastxhorizon', 'fastx horizon', 'fast x horizon', 'fxh official', 'official store'];

function normalizeSlug(value) {
  const slug = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/.test(slug) ? slug : null;
}

const squash = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** True when a store name or slug could pass for FASTXHORIZON or a reserved name. */
function impersonatesPlatform(nameOrSlug) {
  const text = String(nameOrSlug || '').toLowerCase();
  const squashed = squash(text).replace(/0/g, 'o').replace(/1/g, 'i');
  if (RESERVED_SLUGS.has(squash(text))) return true;
  if (squashed.includes('fastxhorizon') || squashed.includes('fastxhorizen') || squashed.includes('fasthorizon')) return true;
  return PROTECTED_NAME_FRAGMENTS.some((fragment) => text.includes(fragment));
}

function ageOn(date, now = new Date()) {
  const dob = new Date(date);
  if (Number.isNaN(dob.getTime())) return null;
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age -= 1;
  return age;
}

module.exports = {
  SELLER_TYPES, DOCS, checklistFor, isBusinessType, isCorporateType,
  normalizeCnic, normalizePkMobile, normalizeIban, normalizeTaxId, normalizeSlug,
  impersonatesPlatform, squash, ageOn, RESERVED_SLUGS,
};
