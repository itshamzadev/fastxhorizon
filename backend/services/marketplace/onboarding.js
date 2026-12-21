const Merchant = require('../../models/merchant');
const SellerApplication = require('../../models/sellerApplication');
const SellerDocument = require('../../models/sellerDocument');
const req = require('./requirements');
const protect = require('./protect');
const { getSettings } = require('./settings');

const EDITABLE_STATUSES = new Set(['draft', 'documents_required']);
// While our team checks an application the seller can still add what is
// missing: business, store, documents and bank account.
const OPEN_STATUSES = new Set(['submitted', 'resubmitted', 'under_review']);
const PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir'];

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const emailOk = (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const urlOk = (value) => !value || /^https?:\/\/[^\s<>"]{3,290}$/i.test(value);

class OnboardingError extends Error {
  constructor(fields, message = 'Please correct the highlighted fields.') { super(message); this.fields = fields; this.status = 400; }
}

function address(input = {}, { required = false, prefix = 'address' } = {}, errors = {}) {
  const value = {
    line1: text(input.line1, 200), line2: text(input.line2, 200), city: text(input.city, 80), district: text(input.district, 80),
    province: text(input.province, 80), postalCode: text(input.postalCode, 12), country: text(input.country || 'Pakistan', 60),
  };
  if (required) {
    if (!value.line1) errors[`${prefix}.line1`] = 'Address is required.';
    if (!value.city) errors[`${prefix}.city`] = 'City is required.';
    if (!value.province) errors[`${prefix}.province`] = 'Province is required.';
  }
  if (value.province && value.country === 'Pakistan' && !PROVINCES.includes(value.province)) errors[`${prefix}.province`] = 'Choose a province from the list.';
  if (value.postalCode && !/^\d{5}$/.test(value.postalCode)) errors[`${prefix}.postalCode`] = 'Postal code must be 5 digits.';
  return value;
}

const addressComplete = (value) => Boolean(value && value.line1 && value.city && value.province);

/**
 * Validates one onboarding section and returns the fields to $set.
 * Partial drafts are allowed: `strict` (used on submit) also enforces
 * required fields that a draft may leave empty.
 */
async function validateSection(section, body, application, { strict = false } = {}) {
  const errors = {};
  const set = {};
  const sellerType = application.sellerType;

  if (section === 'seller-type') {
    if (!req.SELLER_TYPES[body.sellerType]) errors.sellerType = 'Choose your business structure.';
    else set.sellerType = body.sellerType;
  } else if (section === 'personal') {
    if (!sellerType) throw new OnboardingError({ sellerType: 'Choose your seller type first.' });
    const legalName = text(body.legalName, 120);
    if (legalName.length < 3) errors.legalName = 'Enter your full legal name as on your CNIC.';
    set['personal.legalName'] = legalName;
    if (body.cnic !== undefined && body.cnic !== '') {
      const cnic = req.normalizeCnic(body.cnic);
      if (!cnic) errors.cnic = 'CNIC must have 13 digits (e.g. 35202-1234567-1).';
      else {
        set['personal.cnicEncrypted'] = protect.encrypt(cnic);
        set['personal.cnicLast4'] = cnic.replace(/-/g, '').slice(-4);
        set['personal.cnicHash'] = protect.lookupHash(cnic.replace(/-/g, ''));
      }
    }
    const mobile = req.normalizePkMobile(body.mobile);
    if (!mobile) errors.mobile = 'Enter a Pakistani mobile number (03XX XXXXXXX).';
    else set['personal.mobile'] = mobile;
    if (body.dateOfBirth) {
      const age = req.ageOn(body.dateOfBirth);
      if (age === null) errors.dateOfBirth = 'Enter a valid date of birth.';
      else if (age < 18) errors.dateOfBirth = 'You must be at least 18 years old to enter a seller agreement.';
      else if (age > 110) errors.dateOfBirth = 'Enter a valid date of birth.';
      else set['personal.dateOfBirth'] = new Date(body.dateOfBirth);
    } else if (!req.isCorporateType(sellerType)) errors.dateOfBirth = 'Date of birth is required.';
    set['personal.address'] = address(body.address, { required: true, prefix: 'address' }, errors);
    if (body.eligibilityConfirmed !== true) errors.eligibilityConfirmed = 'Please confirm that you are legally eligible to enter a seller agreement.';
    set['personal.eligibilityConfirmed'] = body.eligibilityConfirmed === true;
  } else if (section === 'business') {
    if (!sellerType) throw new OnboardingError({ sellerType: 'Choose your seller type first.' });
    const business = req.isBusinessType(sellerType);
    const corporate = req.isCorporateType(sellerType);
    const legalBusinessName = text(body.legalBusinessName, 160);
    if (business && legalBusinessName.length < 2) errors.legalBusinessName = 'Legal business name is required.';
    set['business.legalBusinessName'] = legalBusinessName;
    set['business.category'] = text(body.category, 80);
    if (!set['business.category']) errors.category = 'Choose what you sell.';
    set['business.description'] = text(body.description, 2000);
    if (set['business.description'].length < 20) errors.description = 'Describe your business in at least 20 characters.';
    set['business.address'] = address(body.address, { required: business, prefix: 'businessAddress' }, errors);
    const phone = body.phone ? req.normalizePkMobile(body.phone) || (/^\+?\d[\d -]{6,18}$/.test(String(body.phone)) ? text(body.phone, 20) : null) : '';
    if (phone === null) errors.phone = 'Enter a valid phone number.';
    else set['business.phone'] = phone;
    const email = text(body.email, 160).toLowerCase();
    if (!emailOk(email)) errors.email = 'Enter a valid email address.';
    set['business.email'] = email;
    const website = text(body.website, 300);
    if (!urlOk(website)) errors.website = 'Website must start with http:// or https://';
    set['business.website'] = website;
    const social = (Array.isArray(body.socialLinks) ? body.socialLinks : []).map((link) => text(link, 300)).filter(Boolean).slice(0, 5);
    if (social.some((link) => !urlOk(link))) errors.socialLinks = 'Social links must be full URLs.';
    set['business.socialLinks'] = social;
    const ntn = req.normalizeTaxId(body.ntn);
    if (ntn === null) errors.ntn = 'Enter the NTN or FBR registration number exactly as issued.';
    else if (!ntn && business) errors.ntn = 'An NTN is required for a registered business.';
    else if (!ntn && String(body.salesTaxNumber || '').trim()) errors.ntn = 'Enter your NTN too if you are registered for sales tax.';
    else if (!ntn && body.unregisteredDeclared !== true) errors.unregisteredDeclared = 'Enter your NTN, or confirm that your business is not registered.';
    else {
      set['business.ntn'] = ntn;
      set['business.unregisteredDeclared'] = !ntn;
    }
    const strn = req.normalizeTaxId(body.salesTaxNumber);
    if (strn === null) errors.salesTaxNumber = 'Enter the sales tax registration number exactly as issued.';
    else set['business.salesTaxNumber'] = strn;
    const registrationNumber = text(body.registrationNumber, 40).toUpperCase();
    if (corporate && ['company'].includes(req.SELLER_TYPES[sellerType].group) && !registrationNumber) errors.registrationNumber = 'Company registration number / CUIN is required.';
    set['business.registrationNumber'] = registrationNumber;
    if (body.incorporationDate) {
      const date = new Date(body.incorporationDate);
      if (Number.isNaN(date.getTime()) || date > new Date()) errors.incorporationDate = 'Enter a valid incorporation date.';
      else set['business.incorporationDate'] = date;
    } else if (req.SELLER_TYPES[sellerType].group === 'company') errors.incorporationDate = 'Incorporation date is required.';
  } else if (section === 'store') {
    const name = text(body.name, 80);
    if (name.length < 3) errors.name = 'Store name must have at least 3 characters.';
    else if (req.impersonatesPlatform(name)) errors.name = 'This name is reserved or could be confused with FASTXHORIZON.';
    const slug = req.normalizeSlug(body.slug || name);
    if (!slug) errors.slug = 'Store link may use 3–50 lowercase letters, numbers and dashes.';
    else if (req.RESERVED_SLUGS.has(slug) || req.impersonatesPlatform(slug)) errors.slug = 'This store link is reserved.';
    if (slug && !errors.slug) {
      const [merchant, otherApplication] = await Promise.all([
        Merchant.findOne({ slug, _id: { $ne: application.merchantId || undefined } }).select('_id').lean(),
        SellerApplication.findOne({ 'store.slug': slug, _id: { $ne: application._id } }).select('_id').lean(),
      ]);
      if (merchant || otherApplication) errors.slug = 'This store link is already taken.';
    }
    if (name && !errors.name) {
      const squashed = req.squash(name);
      const sameName = await Merchant.find({ _id: { $ne: application.merchantId || undefined } }).select('name displayName').lean();
      if (sameName.some((m) => req.squash(m.name) === squashed || req.squash(m.displayName) === squashed)) errors.name = 'Another store already uses this name.';
    }
    set['store.name'] = name;
    set['store.slug'] = slug || '';
    set['store.description'] = text(body.description, 2000);
    if (set['store.description'].length < 20) errors.description = 'Describe your store in at least 20 characters.';
    for (const key of ['logo', 'banner']) {
      const value = text(body[key], 500);
      if (value && !/^(https:\/\/|\/media\/)/.test(value)) errors[key] = 'Use an uploaded image.';
      set[`store.${key}`] = value;
    }
    const contactEmail = text(body.contactEmail, 160).toLowerCase();
    if (!contactEmail || !emailOk(contactEmail)) errors.contactEmail = 'A valid store contact email is required.';
    set['store.contactEmail'] = contactEmail;
    const contactPhone = req.normalizePkMobile(body.contactPhone);
    if (!contactPhone) errors.contactPhone = 'A valid store contact mobile number is required.';
    else set['store.contactPhone'] = contactPhone;
    const operating = address(body.operatingAddress, { required: true, prefix: 'operatingAddress' }, errors);
    set['store.operatingAddress'] = operating;
    set['store.returnAddress'] = addressComplete(body.returnAddress) ? address(body.returnAddress, { prefix: 'returnAddress' }, errors) : operating;
    set['store.pickupAddress'] = addressComplete(body.pickupAddress) ? address(body.pickupAddress, { prefix: 'pickupAddress' }, errors) : operating;
  } else {
    throw new OnboardingError({ section: 'Unknown section.' });
  }

  if (Object.keys(errors).length) throw new OnboardingError(errors);
  return set;
}

async function acceptAgreements(application, body, meta) {
  const settings = await getSettings();
  const policies = settings.policies || [];
  const accepted = new Set(Array.isArray(body.accepted) ? body.accepted.map(String) : []);
  const missing = policies.filter((policy) => !accepted.has(policy.key));
  if (missing.length) throw new OnboardingError({ agreements: `Please accept: ${missing.map((p) => p.title).join(', ')}.` });
  return policies.map((policy) => ({ key: policy.key, version: policy.version, acceptedAt: new Date(), ip: meta.ip || '', userAgent: String(meta.userAgent || '').slice(0, 300) }));
}

/** Document checklist with the current upload state of every item. */
async function documentChecklist(application) {
  const settings = await getSettings();
  const checklist = req.checklistFor(application.sellerType, { salesTaxNumber: application.business?.salesTaxNumber, ntn: application.business?.ntn, overrides: settings.documentRequirementOverrides });
  const documents = await SellerDocument.find({ applicationId: application._id, status: { $ne: 'superseded' } }).sort({ createdAt: -1 }).lean();
  return checklist.map((item) => {
    const docs = documents.filter((doc) => doc.docType === item.key);
    const current = docs[0] || null;
    const satisfied = Boolean(current && ['pending', 'approved'].includes(current.status));
    return { ...item, status: current ? current.status : 'missing', satisfied, documentId: current ? String(current._id) : null, reviewNote: current?.reviewNote || '' };
  });
}

/**
 * What is needed to create the account: who the seller is and the accepted
 * agreements. The rest (verificationProblems) can be added afterwards.
 */
async function submissionProblems(application, user) {
  const problems = [];
  const settings = await getSettings();
  if (!application.sellerType) problems.push('Choose your seller type.');
  if (!application.personal?.legalName || !application.personal?.cnicLast4 || !application.personal?.mobile || !application.personal?.eligibilityConfirmed) problems.push('Complete your personal information.');
  const policies = settings.policies || [];
  const acceptedNow = new Set((application.agreements || []).filter((a) => policies.some((p) => p.key === a.key && p.version === a.version)).map((a) => a.key));
  if (policies.some((policy) => !acceptedNow.has(policy.key))) problems.push('Accept the current seller agreements.');
  if (settings.requireVerifiedEmailForSellers !== false && !user?.emailVerifiedAt) problems.push('Verify your email address first.');
  return problems;
}

/**
 * What must still be added before the seller can be verified and list
 * products. The bank account is not here: it is only needed to withdraw.
 */
async function verificationProblems(application) {
  const problems = [];
  const taxStatus = application.business?.ntn || (!req.isBusinessType(application.sellerType) && application.business?.unregisteredDeclared);
  if (!taxStatus || !application.business?.category || !application.business?.description) problems.push('Complete your business information.');
  if (req.isBusinessType(application.sellerType) && !application.business?.legalBusinessName) problems.push('Legal business name is required.');
  if (!application.store?.name || !application.store?.slug || !application.store?.contactEmail) problems.push('Complete your store details.');
  const checklist = await documentChecklist(application);
  const missingDocs = checklist.filter((item) => item.required && !item.satisfied);
  if (missingDocs.length) problems.push(`Upload: ${missingDocs.map((d) => d.label).join(', ')}.`);
  return problems;
}

/**
 * True when this person or business already has a suspended or closed seller
 * account (same CNIC or same NTN). They cannot open another one.
 */
async function isBlockedIdentity(applicationId) {
  const application = await SellerApplication.findById(applicationId).select('+personal.cnicHash business.ntn').lean();
  const same = [];
  if (application?.personal?.cnicHash) same.push({ 'personal.cnicHash': application.personal.cnicHash });
  if (application?.business?.ntn) same.push({ 'business.ntn': application.business.ntn });
  if (!same.length) return false;
  return Boolean(await SellerApplication.exists({ _id: { $ne: application._id }, status: { $in: ['suspended', 'terminated'] }, $or: same }));
}

module.exports = { EDITABLE_STATUSES, OPEN_STATUSES, verificationProblems, isBlockedIdentity, PROVINCES, OnboardingError, validateSection, acceptAgreements, documentChecklist, submissionProblems };
