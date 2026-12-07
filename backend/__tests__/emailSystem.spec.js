/**
 * Email system unit tests (no database): sender policy, templates and
 * escaping, header safety, sealing, link signatures, SMTP error
 * classification, report scheduling, CSV safety and invoice labels.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-secret';

const { identities, resolveSender, manualSender, replyToAddress, SenderPolicyError } = require('../services/email/senderRegistry');
const { TEMPLATES, getTemplate } = require('../services/email/templates/catalog');
const { render, validateOverride, headerSafe } = require('../services/email/templateRenderer');
const { seal, unseal, linkSignature, validLinkSignature } = require('../services/email/secureVars');
const { classifySendError, backoffDelay } = require('../services/email/queue/worker');
const { isDue, periodFor, zonedParts } = require('../services/email/reports');
const { csvCell } = require('../services/email/attachments');
const { paymentStatusFor, maskReference } = require('../services/email/invoices');
const { AUTOMATIONS, isAutomationEnabled } = require('../services/email/automations');

describe('sender policy', () => {
  test('eight identities, all on fastxhorizon.com, only info@ is manual', () => {
    const list = identities();
    expect(list).toHaveLength(8);
    list.forEach((identity) => expect(identity.address).toMatch(/@fastxhorizon\.com$/));
    expect(list.filter((identity) => identity.manualAllowed).map((identity) => identity.address)).toEqual(['info@fastxhorizon.com']);
    expect(list.map((identity) => identity.address)).toEqual(expect.arrayContaining(['orders@fastxhorizon.com', 'payments@fastxhorizon.com', 'accounts@fastxhorizon.com', 'security@fastxhorizon.com', 'marketing@fastxhorizon.com', 'notifications@fastxhorizon.com', 'no-reply@fastxhorizon.com']));
  });

  test('automated identities cannot be used for manual email', () => {
    ['orders', 'payments', 'accounts', 'security', 'marketing', 'notifications', 'system'].forEach((key) => {
      expect(() => resolveSender(key, { manual: true })).toThrow(SenderPolicyError);
    });
    expect(manualSender().address).toBe('info@fastxhorizon.com');
    expect(resolveSender('general', { manual: true }).address).toBe('info@fastxhorizon.com');
  });

  test('replies always go to info@', () => {
    expect(replyToAddress()).toBe('info@fastxhorizon.com');
  });

  test('every customer-facing template sets Reply-To and uses its fixed sender', () => {
    TEMPLATES.filter((template) => !['internal', 'report'].includes(template.category)).forEach((template) => {
      expect(template.replyTo).toBe(true);
    });
    expect(getTemplate('support.reply').sender).toBe('general');
    expect(getTemplate('support.reply').manual).toBe(true);
    TEMPLATES.filter((template) => template.manual).forEach((template) => expect(template.sender).toBe('general'));
    expect(getTemplate('account.password_reset').sender).toBe('security');
    expect(getTemplate('order.placed').sender).toBe('orders');
    expect(getTemplate('billing.invoice').sender).toBe('accounts');
    expect(getTemplate('marketing.campaign').sender).toBe('marketing');
  });
});

describe('templates', () => {
  test.each(TEMPLATES.map((template) => [template.id]))('%s renders its sample with HTML and plain text', (id) => {
    const template = getTemplate(id);
    const sample = template.sample();
    const footer = template.category === 'marketing' ? { unsubscribeUrl: 'https://fastxhorizon.com/newsletter/unsubscribe?id=1' } : {};
    const rendered = render(id, { ...sample, ...footer }, { footer });
    expect(rendered.subject.length).toBeGreaterThan(3);
    expect(rendered.html).toMatch(/^<!DOCTYPE html>/i);
    expect(rendered.text.length).toBeGreaterThan(20);
    expect(rendered.html).not.toMatch(/undefined|\[object Object\]|NaN/);
    expect(rendered.text).not.toMatch(/undefined|\[object Object\]|NaN/);
    expect(template.version).toBeGreaterThanOrEqual(1);
  });

  test('customer data is escaped in HTML', () => {
    const sample = getTemplate('order.placed').sample();
    const rendered = render('order.placed', { ...sample, customerName: '<script>alert(1)</script>', items: [{ ...sample.items[0], name: '<img src=x onerror=alert(1)>' }] });
    expect(rendered.html).not.toContain('<script>alert(1)</script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).toContain('&lt;script&gt;');
  });

  test('subjects cannot carry header injection', () => {
    expect(headerSafe('Hello\r\nBcc: victim@example.com')).toBe('Hello Bcc: victim@example.com');
    expect(headerSafe(`A${String.fromCharCode(0x2028)}B`)).toBe('A B');
    const sample = getTemplate('support.reply').sample();
    const rendered = render('support.reply', { ...sample, subjectLine: 'Re: x\r\nBcc: a@b.c' });
    expect(rendered.subject).not.toMatch(/[\r\n]/);
  });

  test('javascript: links are never rendered', () => {
    const sample = getTemplate('order.placed').sample();
    const rendered = render('order.placed', { ...sample, viewUrl: 'javascript:alert(1)' });
    expect(rendered.html).not.toContain('javascript:');
  });

  test('marketing emails carry an unsubscribe link in HTML and text', () => {
    const sample = getTemplate('marketing.campaign').sample();
    const unsubscribeUrl = 'https://api.fastxhorizon.com/api/newsletter/unsubscribe?id=1&sig=2';
    const rendered = render('marketing.campaign', { ...sample, unsubscribeUrl }, { footer: { unsubscribeUrl } });
    expect(rendered.html).toContain('Unsubscribe');
    expect(rendered.text).toContain('Unsubscribe');
  });

  test('admin customisation is plain text with whitelisted placeholders', () => {
    const template = getTemplate('order.placed');
    expect(validateOverride(template, { subject: 'Thanks {{orderNumber}}', intro: '' })).toEqual([]);
    expect(validateOverride(template, { subject: '<b>Hi</b>', intro: '' }).join(' ')).toMatch(/plain text/);
    expect(validateOverride(template, { subject: 'Hi {{password}}', intro: '' }).join(' ')).toMatch(/Unknown placeholder/);
  });

  test('invoice template does not claim to be a tax invoice', () => {
    const sample = getTemplate('billing.invoice').sample();
    const rendered = render('billing.invoice', sample);
    expect(rendered.text).not.toMatch(/FBR|STRN/i);
    expect(rendered.text).toContain('It is not a sales tax invoice.');
  });
});

describe('sealed variables and signed links', () => {
  test('seal/unseal round trip; tampering is detected', () => {
    const sealed = seal({ code: '123456', resetUrl: 'https://fastxhorizon.com/reset?token=abc' });
    expect(sealed).not.toContain('123456');
    expect(unseal(sealed)).toEqual({ code: '123456', resetUrl: 'https://fastxhorizon.com/reset?token=abc' });
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => unseal(parts.join('.'))).toThrow();
  });

  test('order links are purpose- and id-bound', () => {
    const sig = linkSignature('order-view', '64b000000000000000000001');
    expect(sig).toMatch(/^[a-f0-9]{40}$/);
    expect(validLinkSignature('order-view', '64b000000000000000000001', sig)).toBe(true);
    expect(validLinkSignature('order-view', '64b000000000000000000002', sig)).toBe(false);
    expect(validLinkSignature('other', '64b000000000000000000001', sig)).toBe(false);
    expect(validLinkSignature('order-view', '64b000000000000000000001', 'short')).toBe(false);
  });
});

describe('SMTP outcome classification', () => {
  test('5xx is permanent; RCPT 5.1.1 is a hard bounce', () => {
    expect(classifySendError({ responseCode: 550, command: 'RCPT TO', response: '550 5.1.1 The email account does not exist' })).toEqual({ kind: 'permanent', hardBounce: true });
    expect(classifySendError({ responseCode: 552, command: 'DATA', response: '552 5.3.4 Message too big' })).toEqual({ kind: 'permanent', hardBounce: false });
  });

  test('4xx is retried', () => {
    expect(classifySendError({ responseCode: 421, command: 'CONN', response: '421 4.7.0 Try again later' }).kind).toBe('retry');
    expect(classifySendError({ responseCode: 451, command: 'DATA' }).kind).toBe('retry');
  });

  test('connection failures before the message are retried', () => {
    expect(classifySendError({ code: 'ECONNREFUSED', command: 'CONN' }).kind).toBe('retry');
    expect(classifySendError({ code: 'EAUTH', command: 'AUTH PLAIN' }).kind).toBe('retry');
  });

  test('a lost connection after the message was sent is uncertain (never auto-retried)', () => {
    expect(classifySendError({ code: 'ECONNRESET', command: 'DATA' }).kind).toBe('uncertain');
    expect(classifySendError(new Error('socket hang up')).kind).toBe('uncertain');
  });

  test('backoff grows with attempts (with jitter)', () => {
    const first = backoffDelay(1);
    const later = backoffDelay(4);
    expect(first).toBeGreaterThanOrEqual(48_000);
    expect(first).toBeLessThanOrEqual(72_000);
    expect(later).toBeGreaterThan(first * 10);
  });
});

describe('report schedules (Asia/Karachi)', () => {
  // 2026-12-06 is a Sunday. 21:00 PKT = 16:00 UTC.
  const at = (iso) => new Date(iso);

  test('daily report is due after 21:00 Karachi time, not before', () => {
    expect(isDue('daily', { enabled: true, hour: 21, minute: 0 }, at('2026-12-06T15:59:00Z'))).toBe(false);
    expect(isDue('daily', { enabled: true, hour: 21, minute: 0 }, at('2026-12-06T16:00:00Z'))).toBe(true);
    expect(isDue('daily', { enabled: false, hour: 21, minute: 0 }, at('2026-12-06T16:30:00Z'))).toBe(false);
  });

  test('weekly report only on the configured weekday (Sunday)', () => {
    expect(isDue('weekly', { enabled: true, hour: 21, minute: 0, weekday: 0 }, at('2026-12-06T16:05:00Z'))).toBe(true);
    expect(isDue('weekly', { enabled: true, hour: 21, minute: 0, weekday: 0 }, at('2026-12-07T16:05:00Z'))).toBe(false);
  });

  test('monthly report covers the previous calendar month', () => {
    const now = at('2027-01-01T04:30:00Z'); // 09:30 PKT on 1 Jan
    expect(isDue('monthly', { enabled: true, hour: 9, minute: 0, dayOfMonth: 1 }, now)).toBe(true);
    const period = periodFor('monthly', now);
    expect(period.key).toBe('2026-12');
    expect(period.start.toISOString()).toBe('2026-11-30T19:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });

  test('the period key is stable within a day, so restarts never duplicate', () => {
    expect(periodFor('daily', at('2026-12-06T16:00:00Z')).key).toBe(periodFor('daily', at('2026-12-06T18:59:00Z')).key);
    expect(zonedParts(at('2026-12-06T19:30:00Z')).day).toBe(7);
  });
});

describe('CSV, invoices and automations', () => {
  test('CSV cells cannot start a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+92300')).toBe("'+92300");
    expect(csvCell('plain')).toBe('plain');
  });

  test('invoice payment labels never claim payment before verification', () => {
    expect(paymentStatusFor({ paymentMethod: 'manual', paymentStatus: 'pending' })).toBe('AWAITING PAYMENT VERIFICATION');
    expect(paymentStatusFor({ paymentMethod: 'cod', paymentStatus: 'pending' })).toBe('PAYABLE ON DELIVERY');
    expect(paymentStatusFor({ paymentMethod: 'manual', paymentStatus: 'verified' })).toBe('PAID');
    expect(paymentStatusFor({ paymentMethod: 'manual', paymentStatus: 'refunded' })).toBe('REFUNDED');
    expect(maskReference('TXN1234567890')).toBe('••••7890');
  });

  test('automations default on; stored overrides win; unknown keys are off', () => {
    expect(AUTOMATIONS.filter((item) => item.essential).map((item) => item.key)).toEqual(expect.arrayContaining(['account.password_reset', 'account.email_verification']));
    expect(isAutomationEnabled({ automations: new Map() }, 'order.placed')).toBe(true);
    expect(isAutomationEnabled({ automations: new Map([['order:placed', false]]) }, 'order.placed')).toBe(false);
    expect(isAutomationEnabled({ automations: new Map() }, 'not.real')).toBe(false);
  });
});
