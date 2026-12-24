/**
 * Seller email automation: templates, seller sender identity and the seller
 * gate. Pure unit tests (no database, nothing sent).
 */
const ENV_KEYS = ['EMAIL_SELLERS_FROM', 'EMAIL_SELLERS_FALLBACK_IDENTITY', 'EMAIL_SELLERS_FROM_NAME', 'EMAIL_TRANSPORT', 'EMAIL_ENABLED', 'NODE_ENV'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

const { AUTOMATIONS, SELLER_AUTOMATIONS } = require('../services/email/automations');
const { TEMPLATES, getTemplate } = require('../services/email/templates/catalog');
const { render } = require('../services/email/templateRenderer');
const { identities, sellerIdentity, getIdentity, resolveSender, IDENTITIES } = require('../services/email/senderRegistry');
const { sellerSenderStatus, sellerBlockReason, sellerSendingAllowed } = require('../services/email/sellerGate');

function reset() {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
  delete process.env.EMAIL_SELLERS_FROM;
  delete process.env.EMAIL_SELLERS_FALLBACK_IDENTITY;
  process.env.EMAIL_TRANSPORT = 'capture';
}

const settingsWith = (extra = {}) => ({
  active: true, sellerActive: true, sellerActivationCutoffAt: new Date('2026-12-01T00:00:00Z'),
  senderVerification: new Map(), automations: new Map(), ...extra,
});

beforeEach(reset);
afterAll(() => {
  for (const key of ENV_KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});

describe('seller templates', () => {
  const sellerTemplates = TEMPLATES.filter((template) => template.category === 'seller');

  test('every seller event has exactly one seller template, and every seller event defaults to OFF', () => {
    expect(SELLER_AUTOMATIONS.length).toBeGreaterThanOrEqual(30);
    for (const automation of SELLER_AUTOMATIONS) {
      expect(automation.defaultEnabled).toBe(false);
      const matches = sellerTemplates.filter((template) => template.eventKey === automation.key);
      expect(matches).toHaveLength(1);
    }
    expect(sellerTemplates).toHaveLength(SELLER_AUTOMATIONS.length);
  });

  test('the required lifecycle, product, order, money, support, agreement and security events exist', () => {
    const keys = new Set(SELLER_AUTOMATIONS.map((item) => item.key));
    for (const key of [
      'seller.application_received', 'seller.application_under_review', 'seller.documents_required', 'seller.application_approved', 'seller.application_rejected',
      'seller.verification_completed', 'seller.store_activated', 'seller.store_suspended', 'seller.store_reactivated',
      'seller.product_submitted', 'seller.product_approved', 'seller.product_rejected', 'seller.product_revision_required', 'seller.product_published',
      'seller.order_new', 'seller.order_cancelled', 'seller.order_return', 'seller.order_fulfilment', 'seller.order_delivery',
      'seller.commission', 'seller.settlement_pending', 'seller.settlement_released',
      'seller.withdrawal_requested', 'seller.withdrawal_approved', 'seller.withdrawal_rejected', 'seller.withdrawal_completed', 'seller.withdrawal_failed',
      'seller.ticket_received', 'seller.ticket_replied', 'seller.ticket_resolved', 'seller.ticket_reopened',
      'seller.agreement_updated', 'seller.security_alert',
    ]) expect(keys.has(key)).toBe(true);
  });

  test('existing (non-seller) automations keep their defaults', () => {
    const others = AUTOMATIONS.filter((item) => !item.seller);
    expect(others.length).toBeGreaterThan(40);
    expect(others.every((item) => item.defaultEnabled === true)).toBe(true);
  });

  test.each(sellerTemplates.map((template) => [template.id]))('%s renders its sample: seller sender, Reply-To, dashboard link, no gaps', (id) => {
    const template = getTemplate(id);
    expect(template).toMatchObject({ category: 'seller', sender: 'sellers', replyTo: true, footerKind: 'transactional' });
    expect(template.manual).toBeFalsy();
    expect(template.sensitiveVars).toEqual([]);
    const rendered = render(id, template.sample(), { footer: { senderAddress: 'sellers@fastxhorizon.com' } });
    expect(rendered.subject.length).toBeGreaterThan(5);
    expect(rendered.subject).not.toMatch(/[\r\n]|undefined|null/);
    expect(rendered.html).toContain('https://fastxhorizon.com/seller');
    expect(rendered.html).not.toMatch(/undefined|\[object Object\]/);
    expect(rendered.text).toContain('https://fastxhorizon.com/seller');
    expect(rendered.text).toContain('sellers@fastxhorizon.com');
    expect(rendered.text).toMatch(/never asks for your password/);
  });

  test('values are escaped: seller or admin text can never inject markup', () => {
    const template = getTemplate('seller.product_rejected');
    const rendered = render(template.id, { ...template.sample(), productName: '<img src=x onerror=alert(1)>', reason: '<script>alert(1)</script>' });
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).toContain('&lt;script&gt;');
  });

  test('a test send is clearly marked and the subject is prefixed', () => {
    const template = getTemplate('seller.order_new');
    const rendered = render(template.id, { ...template.sample(), isTestSend: true });
    expect(rendered.subject.startsWith('[Test] ')).toBe(true);
    expect(rendered.text).toContain('No seller received it');
  });

  test('required variables are enforced', () => {
    expect(() => render('seller.order_new', { sellerName: 'A', dashboardUrl: 'https://fastxhorizon.com/seller' })).toThrow(/orderNumber/);
  });

  test('templates carry no customer contact fields in their samples', () => {
    for (const template of sellerTemplates) {
      const keys = Object.keys(template.sample());
      expect(keys.filter((key) => /customer|phone|address|email/i.test(key) && key !== 'accountMasked')).toEqual([]);
    }
  });
});

describe('seller sender identity', () => {
  test('without configuration the seller sender is not usable and the eight identities are unchanged', () => {
    const seller = sellerIdentity();
    expect(seller.configured).toBe(false);
    expect(seller.problems.join(' ')).toMatch(/EMAIL_SELLERS_FROM/);
    expect(() => resolveSender('sellers')).toThrow(/misconfigured/);
    expect(identities().map((item) => item.key)).toEqual(IDENTITIES.map((item) => item.key));
    expect(identities()).toHaveLength(8);
    expect(identities().some((item) => item.key === 'sellers')).toBe(false);
  });

  test('a dedicated EMAIL_SELLERS_FROM on the company domain is used', () => {
    process.env.EMAIL_SELLERS_FROM = 'Sellers@FastXhorizon.com';
    const identity = resolveSender('sellers');
    expect(identity).toMatchObject({ address: 'sellers@fastxhorizon.com', source: 'dedicated', name: 'FASTXHORIZON Sellers', manualAllowed: false });
  });

  test('a foreign domain or an invalid address is refused', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@gmail.com';
    expect(sellerIdentity().configured).toBe(false);
    process.env.EMAIL_SELLERS_FROM = 'not-an-address';
    expect(sellerIdentity().configured).toBe(false);
  });

  test('seller email can never be sent manually', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    expect(() => resolveSender('sellers', { manual: true })).toThrow(/automated sender/);
  });

  test('an explicit fallback may only point to an existing allowed identity', () => {
    process.env.EMAIL_SELLERS_FALLBACK_IDENTITY = 'notifications';
    expect(getIdentity('sellers')).toMatchObject({ address: 'notifications@fastxhorizon.com', source: 'fallback', fallbackKey: 'notifications' });
    process.env.EMAIL_SELLERS_FALLBACK_IDENTITY = 'marketing';
    expect(sellerIdentity().configured).toBe(false);
    process.env.EMAIL_SELLERS_FALLBACK_IDENTITY = 'nope';
    expect(sellerIdentity().configured).toBe(false);
  });

  test('the dedicated address wins over a fallback', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    process.env.EMAIL_SELLERS_FALLBACK_IDENTITY = 'general';
    expect(sellerIdentity()).toMatchObject({ source: 'dedicated', address: 'sellers@fastxhorizon.com' });
  });
});

describe('seller gate', () => {
  test('capture mode: a configured sender is ready without a delivery test', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    expect(sellerSenderStatus(settingsWith())).toMatchObject({ ready: true, verified: false, requiresVerification: false });
  });

  test('real transport: the exact configured address must be confirmed', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    process.env.EMAIL_TRANSPORT = 'google_relay';
    expect(sellerSenderStatus(settingsWith()).ready).toBe(false);
    const confirmed = settingsWith({ senderVerification: new Map([['sellers', { confirmedAt: new Date(), address: 'sellers@fastxhorizon.com' }]]) });
    expect(sellerSenderStatus(confirmed)).toMatchObject({ ready: true, verified: true });
    // The address changed after the test: no longer verified.
    process.env.EMAIL_SELLERS_FROM = 'partners@fastxhorizon.com';
    expect(sellerSenderStatus(confirmed).ready).toBe(false);
  });

  test('real transport: a fallback counts as verified only when its identity was confirmed', () => {
    process.env.EMAIL_SELLERS_FALLBACK_IDENTITY = 'notifications';
    process.env.EMAIL_TRANSPORT = 'google_relay';
    expect(sellerSenderStatus(settingsWith()).ready).toBe(false);
    expect(sellerSenderStatus(settingsWith({ senderVerification: new Map([['notifications', { confirmedAt: new Date() }]]) })).ready).toBe(true);
  });

  test('block reasons: global switch, seller switch, cutoff and sender', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    const after = new Date('2026-12-10T00:00:00Z');
    expect(sellerBlockReason(settingsWith({ active: false }), after)).toBe('email_system_inactive');
    expect(sellerBlockReason(settingsWith({ sellerActive: false }), after)).toBe('seller_email_inactive');
    expect(sellerBlockReason(settingsWith({ sellerActivationCutoffAt: null }), after)).toBe('seller_email_inactive');
    expect(sellerBlockReason(settingsWith(), new Date('2026-11-30T23:59:59Z'))).toBe('before_seller_activation');
    expect(sellerBlockReason(settingsWith(), after)).toBeNull();
    delete process.env.EMAIL_SELLERS_FROM;
    expect(sellerBlockReason(settingsWith(), after)).toBe('seller_sender_not_ready');
  });

  test('the worker only sends seller email while both switches are on and the sender is ready', () => {
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    expect(sellerSendingAllowed(settingsWith())).toBe(true);
    expect(sellerSendingAllowed(settingsWith({ sellerActive: false }))).toBe(false);
    expect(sellerSendingAllowed(settingsWith({ active: false }))).toBe(false);
    delete process.env.EMAIL_SELLERS_FROM;
    expect(sellerSendingAllowed(settingsWith())).toBe(false);
  });
});

describe('seller event rules (no lookups needed)', () => {
  const sellerEvents = require('../services/email/sellerEvents');

  test('sellers are not emailed about order changes they made themselves; official-store orders never', async () => {
    const sub = { _id: 'x', merchantId: 'm', merchantKind: 'third_party', subOrderNumber: 'FE-1-2', history: [] };
    await expect(sellerEvents.orderStatusChanged(sub, 'shipped', { type: 'seller' })).resolves.toEqual({ status: 'skipped', reason: 'not_emailed' });
    await expect(sellerEvents.orderStatusChanged({ ...sub, merchantKind: 'official' }, 'cancelled', { type: 'admin' })).resolves.toEqual({ status: 'skipped', reason: 'not_emailed' });
  });

  test('a new order is only announced once the seller can act on it', async () => {
    await expect(sellerEvents.newOrder({ merchantKind: 'third_party', status: 'pending_payment' })).resolves.toEqual({ status: 'skipped', reason: 'not_ready' });
    await expect(sellerEvents.newOrder({ merchantKind: 'official', status: 'confirmed' })).resolves.toEqual({ status: 'skipped', reason: 'not_ready' });
  });

  test('actions without a seller email do nothing', async () => {
    await expect(sellerEvents.productDecided({ _id: 'p', name: 'P' }, { approvalStatus: 'suspended' }, 'suspend')).resolves.toEqual({ status: 'skipped', reason: 'no_email_for_action' });
    await expect(sellerEvents.applicationDecided({ _id: 'a' }, 'unknown')).resolves.toEqual({ status: 'skipped', reason: 'no_email_for_action' });
    await expect(sellerEvents.withdrawalStatusChanged({ status: 'under_review' })).resolves.toEqual({ status: 'skipped', reason: 'no_email_for_status' });
  });
});
