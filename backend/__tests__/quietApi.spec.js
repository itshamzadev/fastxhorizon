const express = require('express');
const request = require('supertest');
const { localOnly, noIndex, sendNotFound, errorHandler, isLocalProbe } = require('../middleware/quietApi');

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', localOnly((req, res) => res.json({ status: 'ok' })));
  app.use(noIndex);
  app.get('/api/thing', (req, res) => res.json({ ok: true }));
  app.get('/api/boom', () => { throw new Error('secret stack detail'); });
  app.post('/api/json', express.json(), (req, res) => res.json(req.body));
  app.use(sendNotFound);
  app.use(errorHandler);
  return app;
}

describe('quiet API surface', () => {
  const app = buildApp();

  test('root is a bare 404 with no framework fingerprint', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(404);
    expect(res.text).toContain('<center><h1>404 Not Found</h1></center>');
    expect(res.text).toContain('<hr><center>nginx</center>');
    expect(res.headers.server).toBe('nginx');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.text).not.toMatch(/Cannot GET|Express/i);
  });

  test('api-docs is not served', async () => {
    const res = await request(app).get('/api-docs');
    expect(res.status).toBe(404);
    expect(res.text).toContain('404 Not Found');
  });

  test('unknown /api path looks the same as any other missing page', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.text).toContain('<hr><center>nginx</center>');
  });

  test('real API routes still work and carry noindex', async () => {
    const res = await request(app).get('/api/thing');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  test('errors hide their message and stack', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get('/api/boom');
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Something went wrong' });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|stack/);
  });

  test('malformed JSON returns a plain 400 without parser details', async () => {
    const res = await request(app).post('/api/json').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Bad Request' });
  });

  test('health answers a loopback probe', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  test('health is hidden from proxied (public) requests', async () => {
    const res = await request(app).get('/health').set('X-Forwarded-For', '203.0.113.9');
    expect(res.status).toBe(404);
    expect(res.text).toContain('404 Not Found');
  });

  test('isLocalProbe rejects non-loopback sockets', () => {
    expect(isLocalProbe({ socket: { remoteAddress: '10.0.1.5' }, headers: {} })).toBe(false);
    expect(isLocalProbe({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: {} })).toBe(true);
  });
});
