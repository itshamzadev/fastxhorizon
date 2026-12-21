/**
 * The page to open after signing in or registering. Only paths on this site
 * are accepted; anything that would leave it ("//x", "/\x", full URLs) is ignored.
 */
export function safeReturnTo(search, fallback = '/') {
  const value = new URLSearchParams(search).get('returnTo');
  if (!value || !value.startsWith('/')) return fallback;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch {
    return fallback;
  }
}
