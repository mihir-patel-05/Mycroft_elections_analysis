/** Hosts on this machine, where a stub server has no certificate. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True for an https (or wss) address, or a plain one on this machine. Keys and results never travel unencrypted. */
export function isSecureProviderUrl(value: string | URL, protocol: 'https' | 'wss' = 'https'): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === `${protocol}:` || (url.protocol === (protocol === 'https' ? 'http:' : 'ws:') && LOOPBACK.has(url.hostname));
}
