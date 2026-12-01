#!/usr/bin/env node
/**
 * Fails when a backend test file is not run by `npm test`.
 *
 *   node .github/scripts/check-backend-test-list.mjs
 *
 * `backend/package.json` names every test file in its `test:results` script (Node 20's test runner
 * takes no glob). A new `*.test.ts` that is not added to that list is never run, locally or in CI,
 * and nothing says so. This also fails for a listed file that no longer exists.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend');
const { scripts } = JSON.parse(readFileSync(join(backend, 'package.json'), 'utf8'));

/** Test files named by a script, following `npm run <other script>`. */
function listedBy(name, seen = new Set()) {
  if (seen.has(name) || !scripts[name]) return [];
  seen.add(name);
  const words = scripts[name].split(/\s+/);
  const files = words.filter((word) => word.endsWith('.test.ts'));
  for (const [index, word] of words.entries()) {
    if (word === 'run' && words[index - 1] === 'npm') files.push(...listedBy(words[index + 1], seen));
  }
  return files;
}

function* testFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* testFiles(path);
    else if (entry.name.endsWith('.test.ts')) yield relative(backend, path).split('\\').join('/');
  }
}

const listed = new Set(listedBy('test'));
const onDisk = new Set(testFiles(join(backend, 'src')));
const notRun = [...onDisk].filter((file) => !listed.has(file)).sort();
const missing = [...listed].filter((file) => !onDisk.has(file)).sort();

if (notRun.length > 0) {
  console.error('These test files are not run by `npm test`. Add them to "test:results" in backend/package.json:');
  for (const file of notRun) console.error(`  ${file}`);
}
if (missing.length > 0) {
  console.error('"test:results" in backend/package.json names files that do not exist:');
  for (const file of missing) console.error(`  ${file}`);
}
if (notRun.length > 0 || missing.length > 0) process.exit(1);
console.log(`npm test runs all ${onDisk.size} backend test files.`);
