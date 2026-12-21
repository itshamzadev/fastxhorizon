import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/session.js';

/** A small server with the rules of the live backend: one use per refresh token. */
function setup() {
  const saved = new Map();
  const server = { valid: null, count: 0, refreshes: 0, offline: false, status: null, rejected: new Set() };
  const issue = () => {
    server.count += 1;
    server.valid = `r${server.count}`;
    return { status: 200, data: { accessToken: `a${server.count}`, refreshToken: server.valid, expiresIn: 900, user: { name: 'Admin' } } };
  };
  const http = async ({ path, body, headers }) => {
    await new Promise((resolve) => { setTimeout(resolve, 2); });
    if (server.offline) throw new Error('offline');
    if (server.status) return { status: server.status, data: '' };
    if (path === '/auth/login') return issue();
    if (path === '/auth/logout') return { status: 204, data: '' };
    if (path === '/auth/refresh') {
      server.refreshes += 1;
      return body.refreshToken === server.valid ? issue() : { status: 401, data: { code: 'refresh_invalid' } };
    }
    const token = headers.Authorization?.slice(7);
    return !token || server.rejected.has(token) ? { status: 401, data: { code: 'mobile_unauthorized' } } : { status: 200, data: { token } };
  };
  const store = { get: async (k) => saved.get(k) ?? null, set: async (k, v) => { saved.set(k, v); }, remove: async (k) => { saved.delete(k); } };
  let signedOut = 0;
  const open = () => createSession({ http, store, newId: () => 'device-0001', onSignedOut: () => { signedOut += 1; } });
  return { server, saved, open, signedOut: () => signedOut };
}
const details = { email: ' a@b.c ', password: 'password', code: '123 456' };

test('signed in once, still signed in after the app is closed and opened', async () => {
  const { open } = setup();
  await open().signIn(details);
  for (let i = 0; i < 5; i += 1) {
    const app = open();
    assert.deepEqual(await app.restore(), { name: 'Admin' });
    assert.ok((await app.request('GET', '/orders')).token);
  }
});

test('many requests at once refresh the token once', async () => {
  const { open, server, signedOut } = setup();
  await open().signIn(details);
  const app = open();
  await Promise.all(Array.from({ length: 8 }, () => app.request('GET', '/orders')));
  assert.equal(server.refreshes, 1);
  server.rejected.add('a2');
  await Promise.all(Array.from({ length: 8 }, () => app.request('GET', '/orders')));
  assert.equal(server.refreshes, 2);
  assert.equal(signedOut(), 0);
});

test('no internet or a server problem never signs out', async () => {
  const { open, server, signedOut } = setup();
  await open().signIn(details);
  const app = open();
  server.offline = true;
  await assert.rejects(app.request('GET', '/orders'), { code: 'network' });
  await assert.rejects(app.signOut(), { code: 'network' });
  server.offline = false;
  server.status = 502;
  await assert.rejects(app.request('GET', '/orders'), { status: 502 });
  server.status = null;
  assert.ok(await app.restore());
  assert.ok((await app.request('GET', '/orders')).token);
  assert.equal(signedOut(), 0);
});

test('signed out when the server ended the session, or by the user', async () => {
  const { open, server, saved, signedOut } = setup();
  await open().signIn(details);
  server.valid = 'revoked';
  const app = open();
  await assert.rejects(app.request('GET', '/orders'), { code: 'refresh_invalid' });
  assert.equal(signedOut(), 1);
  assert.equal(await app.restore(), null);
  await app.signIn(details);
  await app.signOut();
  assert.deepEqual([...saved.keys()], ['deviceId']);
});
