const load = number => {
  jest.resetModules();
  if (number) process.env.REACT_APP_WHATSAPP_NUMBER = number; else delete process.env.REACT_APP_WHATSAPP_NUMBER;
  return require('../utils/contact');
};
afterAll(() => { delete process.env.REACT_APP_WHATSAPP_NUMBER; });

test('every way of writing a Pakistani number opens the right WhatsApp chat', () => {
  ['0300 1234567', '+92 300 1234567', '00923001234567', '923001234567'].forEach(number => expect(load(number).whatsappLink()).toBe('https://wa.me/923001234567'));
  expect(load('03001234567').whatsappLink('Hi & bye')).toBe('https://wa.me/923001234567?text=Hi%20%26%20bye');
});

test('the store number is used when none is configured', () => {
  expect(load('').whatsappLink()).toBe('https://wa.me/923265680129');
});
