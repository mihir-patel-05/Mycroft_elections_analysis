import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';

const backend = resolve(import.meta.dirname, '../..');
const importFrom = (address: string) => new Promise<{ code: number; output: string }>((done) => {
  execFile(process.execPath, ['--import', 'tsx', 'src/scripts/import-past-results.ts', '--file', address, '--office', 'president', '--year', '2024'], { cwd: backend }, (error, stdout, stderr) =>
    done({ code: error ? 1 : 0, output: stdout + stderr }));
});

const body = '{"not":"results"}';
const server = createServer((_req, res) => res.end(body));
before(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', done)));
after(() => server.close());

test('an http address is refused before anything is fetched', async () => {
  const { code, output } = await importFrom('http://192.0.2.1/president-2024.json');
  assert.equal(code, 1);
  assert.match(output, /https/);
  assert.doesNotMatch(output, /\n\s+at /);
});

test("a downloaded file's SHA-256 is printed", async () => {
  const { code, output } = await importFrom(`http://127.0.0.1:${(server.address() as AddressInfo).port}/president-2024.json`);
  assert.equal(code, 1, 'the file is not a results file, so nothing is loaded');
  assert.ok(output.includes(createHash('sha256').update(body).digest('hex')), output);
});
