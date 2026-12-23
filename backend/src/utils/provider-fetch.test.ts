import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import axios from 'axios';
import { providerAxiosLimits, providerFetch, ProviderRefusedError } from './provider-fetch.js';
import { isSecureProviderUrl } from './provider-url.js';

async function withServer(listener: RequestListener, run: (base: string) => Promise<void>) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test('only https, or http on this machine, is a provider address', async () => {
  for (const url of ['https://api.example.gov/v1', 'http://localhost:9/x', 'http://127.0.0.1:9', 'http://[::1]:9']) assert.ok(isSecureProviderUrl(url), url);
  for (const url of ['http://api.example.gov', 'http://localhost.example.gov', 'ftp://example.gov', 'file:///etc/hosts', 'nonsense', '']) assert.ok(!isSecureProviderUrl(url), url);
  assert.ok(isSecureProviderUrl('wss://ws.example.com', 'wss'));
  assert.ok(isSecureProviderUrl('ws://localhost:1', 'wss'));
  assert.ok(!isSecureProviderUrl('ws://ws.example.com', 'wss'));
  assert.ok(!isSecureProviderUrl('https://ws.example.com', 'wss'));

  let calls = 0;
  const fetchImpl = (async () => { calls++; return new Response('{}'); }) as unknown as typeof fetch;
  await assert.rejects(providerFetch('http://api.example.gov/?key=made-up', { base: 'http://api.example.gov', fetchImpl }), (error: Error) =>
    error instanceof ProviderRefusedError && !error.message.includes('made-up'));
  assert.equal(calls, 0);
});

test('the base address decides the host and the folder, whatever the rest of the address says', async () => {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => { asked.push(url); return new Response('{}'); }) as unknown as typeof fetch;
  for (const base of ['https://api.example.gov/v2', 'https://api.example.gov/v2/']) {
    const ask = (address: string) => providerFetch(address, { base, fetchImpl });
    for (const address of [
      'https://other.example/v2/x', 'https://api.example.gov.other.example/v2/x', 'https://api.example.gov@other.example/v2/x', 'https://api.example.gov:8443/v2/x',
      'http://127.0.0.1/v2/x', 'https://api.example.gov/v2/../admin', 'https://api.example.gov/v2/%2e%2e/admin', 'https://api.example.gov/v20/x', 'https://api.example.gov/',
      'https://api.example.gov/v2/a|b?key=made-up',
    ]) await assert.rejects(ask(address), (error: Error) => error instanceof ProviderRefusedError && !error.message.includes('made-up'), address);
    assert.deepEqual(asked, [], 'nothing was asked');

    // Everything under the base is sent exactly as it was written.
    for (const address of ['https://api.example.gov/v2', 'https://api.example.gov/v2/race/1', "https://api.example.gov/v2/a%2Fb/:id/PET.X_1.W?q=1%20Main%20St&for=us:1,2&u=https://other.example/"]) {
      await ask(address);
      assert.equal(asked.pop(), address);
    }
  }
  await assert.rejects(providerFetch('https://api.example.gov/x', { base: 'http://api.example.gov', fetchImpl }), ProviderRefusedError);
});

test('a body past the cap is refused, whether or not its length was announced', async () => {
  let sent = 0;
  await withServer((request, response) => {
    if (request.url === '/ok') return void response.setHeader('etag', '"a"').end('{"ok":true}');
    if (request.url === '/empty') return void response.writeHead(204).end();
    if (request.url === '/announced') return void response.writeHead(200, { 'Content-Length': 5_000_000 }).write('x');
    // No length, and it never ends by itself.
    const timer = setInterval(() => { sent++; response.write('x'.repeat(50_000)); }, 1);
    response.on('close', () => clearInterval(timer));
  }, async (base) => {
    const ok = await providerFetch(`${base}/ok`, { base, maxBytes: 100 });
    assert.equal(ok.headers.get('etag'), '"a"');
    assert.deepEqual(await ok.json(), { ok: true });
    assert.equal((await providerFetch(`${base}/empty`, { base })).status, 204);
    await assert.rejects(providerFetch(`${base}/announced`, { base, maxBytes: 1_000_000 }), /sent more than 1 MB/);
    await assert.rejects(providerFetch(`${base}/endless`, { base, maxBytes: 1_000_000 }), ProviderRefusedError);
    assert.ok(sent < 200, `stopped after ${sent} chunks`);
  });
});

test('redirects are followed on the same host only, and never forever', async () => {
  const reached: string[] = [];
  await withServer((_request, response) => { reached.push('other host'); response.end('{}'); }, async (other) => {
    await withServer((request, response) => {
      if (request.url === '/here') return void response.end('{"moved":true}');
      const to = request.url === '/same' ? '/here' : request.url === '/loop' ? '/loop' : `${other}/?copied=1`;
      response.writeHead(302, { Location: to }).end();
    }, async (base) => {
      assert.deepEqual(await (await providerFetch(`${base}/same`, { base })).json(), { moved: true });
      await assert.rejects(providerFetch(`${base}/away`, { base }), /redirected to an address we do not follow/);
      await assert.rejects(providerFetch(`${base}/loop`, { base }), /redirected more than 3 times/);

      const client = axios.create({ baseURL: base, ...providerAxiosLimits(base) });
      assert.deepEqual((await client.get('/same')).data, { moved: true });
      await assert.rejects(client.get('/away'), /redirected to an address we do not follow/);
      assert.deepEqual(reached, []);
    });
  });
  const downgrade = (async () => new Response(null, { status: 301, headers: { location: 'http://api.example.gov/x' } })) as unknown as typeof fetch;
  await assert.rejects(providerFetch('https://api.example.gov/x', { base: 'https://api.example.gov', fetchImpl: downgrade, redirects: 'https' }), ProviderRefusedError);
});
