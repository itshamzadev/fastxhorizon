const { findContact } = require('../utils/contactFilter');

describe('contact details in chat', () => {
  test.each([
    '03001234567', 'mera number 0300-1234567 hai', '0300 1234567', '0 3 0 0 1 2 3 4 5 6 7', '+92 300 1234567', '00923001234567', '3001234567', '(0300) 123.45.67',
    'o3oo l234567', 'zero three double zero one two three four five six seven', 'sifar teen sifar sifar aik do teen char panch che saat',
    '0300 aur phir 1234567', '0a3b0c0d1e2f3g4h5i6j7', '۰۳۰۰۱۲۳۴۵۶۷', '٠٣٠٠ ١٢٣٤٥٦٧', '０３００１２３４５６７', '0300\u200B1234\u200B567', '0300\n1234\n567', '042 35761234', '042-35761234', '35202-1234567-1', '0️⃣3️⃣0️⃣0️⃣1234567',
  ])('phone or ID number is found: %s', (text) => expect(findContact(text)).not.toBe(''));

  test.each([
    'ali@example.com', 'ali @ example . com', 'ali (at) example dot com', 'follow @ali_fabrics', 'ali at gmail',
    'www.mystore.pk', 'https://x.y/abc', 'mystore.com', 'mystore dot com', 'my store [dot] com', 'wa.me/92300', 'WhatsApp karo', 'whats app pe aao', 'Insta par dekho', 'facebook page dekh lo', 'واٹس ایپ کریں',
  ])('email, link or app is found: %s', (text) => expect(findContact(text)).not.toBe(''));

  test.each([
    'Assalam o Alaikum, ye suit available hai?', 'Price 1500, 2500 ya 3000?', '1500 2500 3000 3500 me se konsa', 'Rs. 12,500.00 final?', 'Total 125000 hoga', 'Order FE-482913 kab aye ga', 'SKU FXH-WC-0001',
    'Size 38 40 42 hai?', 'do suit chahiye, teen din me', '2 suit red, 3 blue, 1 black', 'Fabric 2.5 meter, dupatta 2.5 meter, trouser 2.5 meter', 'Delivery 21-12-2026 tak?', '2026-12-21 ya 2026-12-25', 'nahi. me ne abhi order kiya', 'https://fastxhorizon.com/product/6b1bc2f6f0282be7ee4157eb',
    'No, one is enough', 'Kitne din? 3 ya 4? Aur 5 pieces par discount?',
  ])('a normal question passes: %s', (text) => expect(findContact(text)).toBe(''));

  test('a number sent in pieces is found, prices are not', () => {
    expect(findContact('1234567', ['0300'])).toBe('phone');
    expect(findContact('567', ['salam', '0300', '1234'])).toBe('phone');
    expect(findContact('2500', ['1500'])).toBe('');
    expect(findContact('1234567', ['0300', 'ye suit kitne ka hai'])).toBe('');
  });
});
