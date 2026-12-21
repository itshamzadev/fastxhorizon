/**
 * Finds contact details (phone numbers, emails, links, social apps) in a chat
 * message, also when they are disguised: other digits, spaces, words
 * ("zero three double zero"), letters between the digits, or split over
 * several messages. It is strict on purpose, but no filter catches everything;
 * staff can read and block a chat.
 */
const WORDS = {
  zero: '0', sifar: '0', sifr: '0', zeero: '0', one: '1', aik: '1', ek: '1', two: '2', do: '2', three: '3', teen: '3', tin: '3', four: '4', char: '4', chaar: '4',
  five: '5', panch: '5', paanch: '5', six: '6', che: '6', chay: '6', chhe: '6', cheh: '6', seven: '7', saat: '7', sat: '7', eight: '8', aath: '8', ath: '8', nine: '9', nau: '9', no: '9',
  'صفر': '0', 'زیرو': '0', 'ایک': '1', 'دو': '2', 'تین': '3', 'چار': '4', 'پانچ': '5', 'چھ': '6', 'چھے': '6', 'سات': '7', 'آٹھ': '8', 'نو': '9',
};
const APPS = /\b(whats?\s*app|watt?s\s*app|wats\s*ap+|whatsap|wtsapp|insta(gram)?|face\s*book|fb|telegram|snap\s*chat|tik\s*tok|messenger|skype|viber|g\s?mail|hot\s?mail|yahoo|outlook|icloud)\b|(?:و[اٹ]+[سص]\s*ایپ|واٹس|انسٹا|فیس\s*بک|ٹیلی\s*گرام|ٹک\s*ٹاک|جی\s*میل)/i;
const LINK = /https?:\/\/|\bwww\s*\.|\b(wa|t|fb|m)\.me\b|\b[a-z0-9-]{2,}(?:\s*[([]?\s*dot\s*[)\]]?\s*|\s?\.\s?)(com|net|org|pk|info|xyz|biz)\b/i;
const EMAIL = /[^\s@]+\s*@\s*[^\s@]+|(^|\s)@\s*[\w.]{3,}|\b\w+\s*[([]\s*at\s*[)\]]\s*\w+/i;
const OWN_LINK = /(?:https?:\/\/)?(?:www\.)?fastxhorizon\.com(?:\/[^\s]*)?/gi;
const LONG_ID = /[a-f0-9]{24}/gi;

/** One form for look-alike characters: full-width, Arabic and Urdu digits, hidden characters. */
const plain = (text) => String(text || '').normalize('NFKC')
  .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g, '')
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0))
  .toLowerCase();

/** Digit groups in a row; any real word between them starts a new row. */
function digitRows(text) {
  const rows = [[]];
  let repeat = 1;
  for (const token of text.match(/[\p{L}\p{M}\p{N}]+/gu) || []) {
    let digits = null;
    if (/^\d+$/.test(token)) digits = token;
    // "o3oo", "03l2": letters that stand for digits.
    else if (/\d/.test(token) && /^[\doil]+$/.test(token)) digits = token.replace(/o/g, '0').replace(/[il]/g, '1');
    else if (/^o{1,2}$/.test(token)) digits = token.replace(/o/g, '0');
    else if (Object.hasOwn(WORDS, token)) digits = WORDS[token];
    if (digits !== null) { rows[rows.length - 1].push(digits.length === 1 ? digits.repeat(repeat) : digits); repeat = 1; } else if (['double', 'dabal', 'ڈبل'].includes(token)) repeat = 2;
    else if (['triple', 'tripal', 'ٹرپل'].includes(token)) repeat = 3;
    else { repeat = 1; if (rows[rows.length - 1].length) rows.push([]); }
  }
  return rows.filter((row) => row.length);
}

const MOBILE = /(?:0092|92|0)3\d{9}/;
const isNumber = (digits) => MOBILE.test(digits) || /^3\d{9}$/.test(digits) || /^(?:0|92)\d{8,11}$/.test(digits);

function hasPhone(text) {
  // 9 or more digits written together (also with dashes) are never a price or a size.
  if (/\d(?:[-.()/]?\d){8,}/.test(text.replace(/(\d)\.(?=\d{2}(?!\d))/g, '$1 '))) return true;
  const rows = digitRows(text);
  if (rows.some((row) => isNumber(row.join('')))) return true;
  // Letters or words put between the digits: 0a3b0c0...
  const all = text.replace(/\D/g, '');
  return MOBILE.test(all) && all.length <= 14 || /^3\d{9}$/.test(all);
}

/** Digits of a message that is mostly a number; '' for normal sentences. */
function numberPart(text) {
  const value = plain(text);
  const digits = digitRows(value).flat().join('');
  const words = (value.match(/\p{L}{2,}/gu) || []).filter((word) => !Object.hasOwn(WORDS, word)).length;
  return digits && words <= 2 ? digits : '';
}

/**
 * @param {string} body the new message
 * @param {string[]} earlier the same person's last messages, oldest first
 * @returns {string} '' when clean, otherwise phone | email | link | app
 */
function findContact(body, earlier = []) {
  const text = plain(body).replace(OWN_LINK, ' ').replace(LONG_ID, ' ');
  if (EMAIL.test(text)) return 'email';
  if (LINK.test(text)) return 'link';
  if (APPS.test(text)) return 'app';
  if (hasPhone(text)) return 'phone';
  // A number sent in pieces: 0300 / 1234 / 567.
  let joined = numberPart(body);
  if (joined) {
    for (const message of [...earlier].reverse()) {
      const part = numberPart(message);
      if (!part) break;
      joined = part + joined;
      if (isNumber(joined)) return 'phone';
    }
  }
  return '';
}

module.exports = { findContact };
