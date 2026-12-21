import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { createSession } from './session.js';

const native = Capacitor.isNativePlatform();
// VITE_API_URL is for test builds only.
const SERVER = native ? import.meta.env.VITE_API_URL || 'https://api.fastxhorizon.com' : '';
const BASE = `${SERVER}/api/mobile`;
/** Full address of a picture the server names by its path. */
export const picture = (path) => (path?.startsWith('/') ? SERVER + path : path);

// Android: values encrypted with a key held by the Android Keystore.
const SecureStore = registerPlugin('SecureStore');
const store = native ? {
  get: async (key) => (await SecureStore.get({ key })).value ?? null,
  set: (key, value) => SecureStore.set({ key, value }),
  remove: (key) => SecureStore.remove({ key }),
} : { // browser, development only
  get: async (key) => localStorage.getItem(key),
  set: async (key, value) => localStorage.setItem(key, value),
  remove: async (key) => localStorage.removeItem(key),
};

const http = ({ method, path, body, headers }) => CapacitorHttp.request({
  url: BASE + path, method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, data: body, connectTimeout: 15000, readTimeout: 25000,
});

let signedOut = () => {};
export const onSignedOut = (listener) => { signedOut = listener; };
export const session = createSession({ http, store, newId: () => crypto.randomUUID(), onSignedOut: () => signedOut() });
export const get = (path) => session.request('GET', path);
export const post = (path, body) => session.request('POST', path, body);
