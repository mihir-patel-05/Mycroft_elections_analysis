#!/usr/bin/env node
/**
 * Checks a built web app (CODE or admin-dashboard) before it can ship.
 *
 *   node .github/scripts/check-web-bundle.mjs <app directory>
 *
 * Everything in `dist` is public: Vite inlines every VITE_* value into the scripts it writes. So
 * (PLAN.md section 7, "No secrets in frontend bundles"):
 *
 *   1. `src` reads no VITE_* variable whose name says it holds a secret.
 *   2. No file in `dist` contains something shaped like a credential.
 *   3. `dist/index.html` exists and every script and stylesheet it names is in `dist`.
 *
 * It also prints the largest files, gzipped, to the job summary.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const app = resolve(process.argv[2] ?? '.');
const dist = join(app, 'dist');
const problems = [];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

// 1. Variable names. A public key (a map style, a publishable key) is fine; these words are not.
const SECRET_NAME = /SECRET|PASSWORD|PRIVATE|TOKEN|CREDENTIAL|DATABASE_URL/;
const variables = new Set();
for (const file of walk(join(app, 'src'))) {
  if (!/\.(ts|tsx|js|jsx|mjs)$/.test(file)) continue;
  for (const match of readFileSync(file, 'utf8').matchAll(/import\.meta\.env\??\.(VITE_[A-Z0-9_]+)/g)) variables.add(match[1]);
}
for (const name of [...variables].filter((name) => SECRET_NAME.test(name)).sort()) {
  problems.push(`src reads ${name}: every VITE_* value is published in the bundle, so a secret cannot be one`);
}

// 2. Credential shapes. Each pattern is specific enough not to match ordinary minified code.
const CREDENTIALS = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['a database URL with a password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:/"'`]+:[^\s@/"'`]+@/],
  ['an Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['an AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/],
  ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['an Apify token', /\bapify_api_[A-Za-z0-9]{20,}/],
  ['a signed JSON Web Token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];

if (!existsSync(join(dist, 'index.html'))) {
  problems.push(`${basename(app)}/dist/index.html does not exist: build the app first`);
} else {
  const sizes = [];
  for (const file of walk(dist)) {
    const name = relative(dist, file);
    const bytes = readFileSync(file);
    if (/\.(js|css|html|json|svg|txt|map|webmanifest)$/.test(file)) {
      const text = bytes.toString('utf8');
      for (const [what, pattern] of CREDENTIALS) {
        const found = text.match(pattern);
        // Print where it is, never the value.
        if (found) problems.push(`dist/${name} contains ${what} (at character ${found.index})`);
      }
    }
    if (/\.(js|css)$/.test(file)) sizes.push({ name, raw: bytes.length, gzip: gzipSync(bytes).length });
  }

  // 3. The page's own scripts and styles.
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const local = [...html.matchAll(/<(script|link)\b[^>]*>/g)]
    .filter(([tag, element]) => element === 'script' || /\brel="(?:stylesheet|modulepreload)"/.test(tag))
    .map(([tag]) => tag.match(/\b(?:src|href)="(\/[^"#?]+)"/)?.[1])
    .filter(Boolean);
  for (const path of local) {
    if (!existsSync(join(dist, path))) problems.push(`dist/index.html names ${path}, which is not in dist`);
  }
  if (!local.some((path) => path.endsWith('.js'))) problems.push('dist/index.html loads no script');
  if (!/<div id="root">/.test(html)) problems.push('dist/index.html has no <div id="root"> for the app to mount on');

  sizes.sort((a, b) => b.gzip - a.gzip);
  const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
  const total = sizes.reduce((sum, file) => sum + file.gzip, 0);
  const table = [
    `### ${basename(app)} bundle: ${kb(total)} gzipped (scripts and styles)`,
    '',
    '| File | Size | Gzipped |',
    '|---|---:|---:|',
    ...sizes.slice(0, 8).map((file) => `| \`${file.name}\` | ${kb(file.raw)} | ${kb(file.gzip)} |`),
    '',
  ].join('\n');
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
}

if (problems.length > 0) {
  console.error('Bundle checks failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`Bundle checks passed: ${variables.size} VITE_* variables read, none named like a secret; no credential found in dist.`);
