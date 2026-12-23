#!/usr/bin/env node
/**
 * Fails when a change to a package's dependencies brings in a high or critical advisory that the
 * base branch does not already have.
 *
 *   node .github/scripts/check-new-vulnerabilities.mjs <package directory> [<base commit>]
 *
 * A plain `npm audit` gate fails every pull request the day an advisory is published against a
 * package already on the branch, whatever the pull request changes. This compares the two
 * lockfiles instead, so the pull request that adds or upgrades a dependency answers only for what
 * it adds. Advisories already on the base branch are listed, and the weekly audit
 * (security-audit.yml) keeps reporting them.
 *
 * Moderate advisories never fail it. They are listed as a warning, so they do not build up unseen.
 *
 * Without a base commit (a push, a manual run) it lists what it finds and passes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [dir, base] = process.argv.slice(2);
if (!dir) {
  console.error('usage: check-new-vulnerabilities.mjs <package directory> [<base commit>]');
  process.exit(2);
}
const SERIOUS = new Set(['high', 'critical']);
const REPORTED = new Set([...SERIOUS, 'moderate']);

/** Moderate, high and critical advisories for the lockfile in `cwd`, keyed by advisory and package. */
function audit(cwd) {
  const run = spawnSync('npm', ['audit', '--json', '--package-lock-only'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let report;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    throw new Error(`npm audit printed no report in ${cwd}:\n${run.stderr || run.stdout}`);
  }
  if (report.error) throw new Error(`npm audit could not run in ${cwd}: ${report.error.summary ?? report.error.code}`);

  const found = new Map();
  for (const [name, entry] of Object.entries(report.vulnerabilities ?? {})) {
    for (const via of entry.via) {
      // A string names another vulnerable package this one depends on; the advisory is listed under that one.
      if (typeof via === 'string' || !REPORTED.has(via.severity)) continue;
      found.set(`${via.source}:${name}`, { name, severity: via.severity, title: via.title, url: via.url, range: via.range });
    }
  }
  return found;
}

const describe = (advisory) => `${advisory.severity.toUpperCase()}  ${advisory.name} ${advisory.range}: ${advisory.title} (${advisory.url})`;

const found = audit(dir);
const current = new Map([...found].filter(([, advisory]) => SERIOUS.has(advisory.severity)));
const moderate = [...found.values()].filter((advisory) => advisory.severity === 'moderate');
if (moderate.length > 0) {
  // Shown on the pull request when run by GitHub Actions.
  console.log(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}${dir}: ${moderate.length} moderate ${moderate.length === 1 ? 'advisory' : 'advisories'}, which this check does not fail on: ${moderate.map((advisory) => `${advisory.name} (${advisory.url})`).join(', ')}`);
}

let onBase = new Map();
let compared = false;

if (base) {
  const show = (file) => {
    try {
      return execFileSync('git', ['show', `${base}:${dir}/${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const manifest = show('package.json');
  const lock = show('package-lock.json');
  // A package that is new in this pull request has nothing to compare with: all of its advisories are new.
  if (manifest && lock) {
    const scratch = mkdtempSync(join(tmpdir(), 'audit-base-'));
    try {
      writeFileSync(join(scratch, 'package.json'), manifest);
      writeFileSync(join(scratch, 'package-lock.json'), lock);
      onBase = audit(scratch);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  compared = true;
}

const added = [...current].filter(([key]) => !onBase.has(key)).map(([, advisory]) => advisory);
const existing = [...current].filter(([key]) => onBase.has(key)).map(([, advisory]) => advisory);

if (existing.length > 0) {
  console.log(`${dir}: ${existing.length} high or critical advisories were already on the base branch:`);
  for (const advisory of existing) console.log(`  ${describe(advisory)}`);
}

if (!compared) {
  if (added.length > 0) {
    console.log(`${dir}: ${added.length} high or critical advisories (no base commit to compare with, so this does not fail):`);
    for (const advisory of added) console.log(`  ${describe(advisory)}`);
  } else {
    console.log(`${dir}: no high or critical advisories.`);
  }
  process.exit(0);
}

if (added.length > 0) {
  console.error(`${dir}: this change adds ${added.length} high or critical advisories:`);
  for (const advisory of added) console.error(`  ${describe(advisory)}`);
  console.error('Use a version without the advisory, or explain in the pull request why it cannot be reached.');
  process.exit(1);
}
console.log(`${dir}: no new high or critical advisories.`);
