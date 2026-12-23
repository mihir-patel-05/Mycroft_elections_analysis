/**
 * `fetch` for outside data providers. It refuses an address that is not https (plain http is for this machine only),
 * follows redirects only within the same host, and stops reading a body past a size cap, because many of these jobs
 * run inside the one API process. The answer comes back fully read, so `text()`, `json()` and `arrayBuffer()` on it
 * cannot stall or grow.
 */
import type { InternalAxiosRequestConfig } from 'axios';
import { isSecureProviderUrl } from './provider-url.js';

const MB = 1024 * 1024;

/**
 * Well above anything the providers send. The largest ordinary answers are estimates from their shape: a page of
 * 100 FEC lines or 500 VoteHub polls is about 1 MB, all counties for 49 Census columns about 2 MB, the legislators
 * list about 1 MB, and a page of Kalshi events with their markets a few MB.
 */
export const PROVIDER_MAX_BYTES = 25 * MB;
/** The House aggregate, 435 races with every candidate, is a few MB at most. */
export const CIVICAPI_MAX_BYTES = 50 * MB;

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Statuses that `Response` does not allow a body on. */
const NO_BODY = new Set([204, 205, 304]);

/** The address, a redirect or the size of an answer was refused. Asking again would end the same way. */
export class ProviderRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderRefusedError';
  }
}

export interface ProviderFetchInit extends RequestInit {
  maxBytes?: number;
  /** `https` lets an operator's download move to another https host. Everything else stays on the first host. */
  redirects?: 'same-host' | 'https';
  /** Tests pass a fake. */
  fetchImpl?: typeof fetch;
}

// Messages name the host only: the rest of an address can hold an API key.
function nextHop(from: URL, location: string, redirects: 'same-host' | 'https'): URL {
  const to = URL.canParse(location, from.href) ? new URL(location, from) : null;
  if (!to || !isSecureProviderUrl(to) || (redirects === 'same-host' && to.host !== from.host)) {
    throw new ProviderRefusedError(`${from.host} redirected to an address we do not follow${to ? ` (${to.protocol}//${to.host})` : ''}`);
  }
  return to;
}

async function readCapped(response: Response, host: string, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new ProviderRefusedError(`${host} sent more than ${Math.round(maxBytes / MB * 10) / 10} MB; not read`);
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
}

export async function providerFetch(address: string | URL, init: ProviderFetchInit = {}): Promise<Response> {
  const { maxBytes = PROVIDER_MAX_BYTES, redirects = 'same-host', fetchImpl = fetch, ...request } = init;
  if (!isSecureProviderUrl(address)) throw new ProviderRefusedError('A provider address must start with https://');
  let url = new URL(address);
  for (let hops = 0; ; hops++) {
    const response = await fetchImpl(hops === 0 ? address : url.href, { ...request, redirect: 'manual' });
    const location = REDIRECTS.has(response.status) ? response.headers.get('location') : null;
    if (location) {
      await response.body?.cancel().catch(() => {});
      if (hops >= MAX_REDIRECTS) throw new ProviderRefusedError(`${url.host} redirected more than ${MAX_REDIRECTS} times`);
      url = nextHop(url, location, redirects);
      continue;
    }
    const body = await readCapped(response, url.host, maxBytes);
    return new Response(NO_BODY.has(response.status) ? null : new Uint8Array(body), {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  }
}

/** The same limits for an axios client whose requests all go to `baseUrl`. */
export function providerAxiosLimits(baseUrl: string): Pick<InternalAxiosRequestConfig, 'maxContentLength' | 'maxRedirects' | 'beforeRedirect'> {
  return {
    maxContentLength: PROVIDER_MAX_BYTES,
    maxRedirects: MAX_REDIRECTS,
    beforeRedirect: (options) => {
      nextHop(new URL(baseUrl), String(options.href), 'same-host');
    },
  };
}
