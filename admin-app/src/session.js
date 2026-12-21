/**
 * Signed-in state and API calls.
 *
 * Access tokens last 15 minutes and stay in memory. The refresh token is kept
 * in encrypted storage and replaced on every use, so the phone stays signed in
 * until the user signs out or the server ends the session. A bad connection
 * never signs anybody out: only a clear refusal by the server does.
 */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network' } = {}) { super(message); this.status = status; this.code = code; }
}
const OFFLINE = 'No connection. Check the internet and try again.';

export function createSession({ http, store, newId, deviceName = 'Android device', onSignedOut = () => {} }) {
  let access = null; // { token, until }
  let refreshing = null;

  async function send(method, path, { body, token } = {}) {
    let response;
    try {
      response = await http({ method, path, body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    } catch {
      throw new ApiError(OFFLINE);
    }
    if (response.status >= 200 && response.status < 300) return response.data;
    const data = response.data && typeof response.data === 'object' ? response.data : {};
    throw new ApiError(data.message || (response.status >= 500 ? 'The server has a problem. Try again shortly.' : 'The request was refused.'), { status: response.status, code: data.code || 'error' });
  }

  async function deviceId() {
    let id = await store.get('deviceId');
    if (!id) { id = newId(); await store.set('deviceId', id); }
    return id;
  }

  async function keep(result) {
    await store.set('refreshToken', result.refreshToken);
    await store.set('user', JSON.stringify(result.user));
    access = { token: result.accessToken, until: Date.now() + (result.expiresIn - 60) * 1000 };
    return result.user;
  }

  async function forget() {
    access = null;
    await store.remove('refreshToken');
    await store.remove('user');
  }

  // One refresh at a time: two at once would use the same single-use token.
  function refresh() {
    refreshing ??= (async () => {
      const refreshToken = await store.get('refreshToken');
      if (!refreshToken) { onSignedOut(); throw new ApiError('Please sign in.', { status: 401, code: 'signed_out' }); }
      try {
        await keep(await send('POST', '/auth/refresh', { body: { refreshToken, deviceId: await deviceId() } }));
      } catch (error) {
        if (error.code === 'refresh_invalid') { await forget(); onSignedOut(); }
        throw error;
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  return {
    /** The user saved on this phone, or null when signed out. Works offline. */
    async restore() {
      const [token, user] = [await store.get('refreshToken'), await store.get('user')];
      return token && user ? JSON.parse(user) : null;
    },
    async signIn({ email, password, code }) {
      const typed = code.replace(/\s/g, '');
      const factor = /^\d{6}$/.test(typed) ? { mfaCode: typed } : { recoveryCode: typed };
      return keep(await send('POST', '/auth/login', { body: { email: email.trim(), password, ...factor, deviceId: await deviceId(), deviceName } }));
    },
    async signOut() {
      const refreshToken = await store.get('refreshToken');
      await send('POST', '/auth/logout', { body: { refreshToken } }); // offline: stay signed in, the session would live on
      await forget();
    },
    async request(method, path, body) {
      if (!access || Date.now() > access.until) await refresh();
      const { token } = access;
      try {
        return await send(method, path, { body, token });
      } catch (error) {
        if (error.status !== 401) throw error;
        if (access?.token === token) access = null;
        if (!access) await refresh();
        return send(method, path, { body, token: access.token });
      }
    },
  };
}
