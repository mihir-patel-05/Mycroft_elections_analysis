#!/usr/bin/env node
/**
 * Names the backend tests that failed as GitHub annotations, which can be read without opening the log.
 *
 *   node .github/scripts/report-failed-tests.mjs <log of npm test>
 *
 * Prints the test's name and file only, never what it wrote or compared. It only reports: the step fails by itself.
 * Reads both of Node's formats: TAP (Node 22, when the output is not a terminal) and spec (later versions).
 */
import { readFileSync } from 'node:fs';

/** GitHub shows 10 errors per step, and the step's own exit code is one of them. */
const MAX = 9;

const lines = readFileSync(process.argv[2], 'utf8').split(/\r?\n/);

/** "not ok 3 - name", then a block of details. A suite that failed only because a test in it did is left out. */
function fromTap() {
  const failed = [];
  for (const [index, line] of lines.entries()) {
    const found = /^(\s*)not ok \d+ - (.*)$/.exec(line);
    if (!found || / # (SKIP|TODO)\b/.test(found[2])) continue;
    const details = {};
    if (lines[index + 1] === `${found[1]}  ---`) {
      for (let next = index + 2; next < lines.length && lines[next] !== `${found[1]}  ...`; next++) {
        const detail = /^\s*(location|failureType): '(.*)'$/.exec(lines[next]);
        if (detail) details[detail[1]] ??= detail[2];
      }
    }
    if (details.failureType !== 'subtestsFailed') failed.push({ name: found[2].replace(/\\([#\\])/g, '$1'), at: details.location, cancelled: details.failureType === 'cancelledByParent' });
  }
  return failed;
}

/** The list at the end: "test at file:line:column", then "✖ name (12ms)". */
function fromSpec() {
  const start = lines.lastIndexOf('✖ failing tests:');
  if (start === -1) return [];
  return lines.slice(start).flatMap((line, index, list) => {
    const at = /^test at (.+)$/.exec(line)?.[1];
    const name = at && /^✖ (.*?)(?: \([\d.]+ms\))?$/.exec(list[index + 1] ?? '')?.[1];
    return name && !/ # (SKIP|TODO)\b/.test(name) ? [{ name, at, cancelled: false }] : [];
  });
}

const all = [...fromTap(), ...fromSpec()];
// A test that never ran because its suite's setup failed is only worth naming when nothing else is.
const ran = all.filter((test) => !test.cancelled);
const failed = ran.length > 0 ? ran : all;

const message = (text) => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const property = (text) => message(text).replaceAll(':', '%3A').replaceAll(',', '%2C');

for (const { name, at } of failed.slice(0, failed.length > MAX ? MAX - 1 : MAX)) {
  // A file that failed as a whole has its path for a name.
  const file = /(?:^|\/)(src\/[^:]+\.test\.ts)/.exec(at ?? name)?.[1];
  console.log(`::error${file ? ` file=${property(`backend/${file}`)}` : ''}::Failed test: ${message(name)}${file && file !== name ? ` (${message(file)})` : ''}`);
}
if (failed.length > MAX) console.log(`::error::${failed.length - MAX + 1} more backend tests failed. The log names them.`);
if (failed.length === 0) console.log('::error::npm test failed without naming a test. See the log.');
