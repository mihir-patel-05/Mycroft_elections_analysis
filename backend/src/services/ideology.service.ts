/**
 * Ideology scoring service (issue #33) — GovTrack-based methodology.
 *
 * Populates the `IdeologyScore` table for incumbent candidates using the
 * ideology + leadership scores GovTrack derives from congressional
 * cosponsorship networks. This is the data layer behind the "Ideology Score"
 * spectrum and (future) voting-record scorecard on candidate profiles.
 *
 * Pipeline:
 *   1. Fetch the unitedstates/congress-legislators crosswalk to map our
 *      FEC candidate IDs -> GovTrack person IDs. (Our candidates are keyed by
 *      FEC ID; GovTrack's analysis is keyed by GovTrack person ID.)
 *   2. Fetch GovTrack's per-Congress sponsorship-analysis files (House + Senate)
 *      which contain ideology + leadership scores per GovTrack person ID.
 *   3. Join the two and upsert one IdeologyScore row per matched candidate.
 *
 * Network note: GovTrack (www.govtrack.us) and the raw congress-legislators
 * host must be reachable from wherever this runs. Both are configurable via
 * env (IDEOLOGY_GOVTRACK_BASE_URL, IDEOLOGY_LEGISLATORS_URL).
 */

import { parse as parseCsv } from 'csv-parse/sync';
import { parse as parseYaml } from 'yaml';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { providerFetch } from '../utils/provider-fetch.js';

/**
 * Map of FEC candidate ID -> GovTrack person ID, built from the
 * congress-legislators crosswalk. A single legislator can have several FEC IDs
 * (e.g. a House member who later ran for Senate), so we index every FEC ID.
 */
export type FecToGovtrackMap = Map<string, number>;

/** Shape of a single legislator entry in legislators-current.yaml (subset). */
interface LegislatorEntry {
  id?: {
    govtrack?: number;
    fec?: string[];
    bioguide?: string;
  };
}

/**
 * Fewer rows than these means a cut-off or changed file, and the run stops before it writes. Congress has 435 House
 * and 100 Senate seats; GovTrack leaves out members with too little cosponsorship to score.
 */
const MIN_LEGISLATORS = 400;
const MIN_SCORES = { house: 300, senate: 70 };
/** A run that moves many stored scores (at least 10, and over a fifth of them) by 25 points of 100 is refused: a month of new cosponsors should not. */
const BIG_MOVE = 25;
const MAX_MOVED_SHARE = 0.2;
const MAX_MOVED_FEW = 10;

async function fetchText(url: string, base: string): Promise<string> {
  const response = await providerFetch(url, { base, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} returned ${response.status}`);
  return response.text();
}

/**
 * Fetch and parse the congress-legislators crosswalk, returning a lookup from
 * FEC candidate ID to GovTrack person ID.
 */
export async function fetchFecToGovtrackCrosswalk(): Promise<FecToGovtrackMap> {
  const url = env.IDEOLOGY_LEGISLATORS_URL;
  // The host only: an address from the settings can hold a login or a key. The same below.
  console.log(`🔗 Fetching FEC↔GovTrack crosswalk from ${new URL(url).host}`);

  return parseCrosswalk(await fetchText(url, url));
}

/** The crosswalk file as a map. Throws when it holds too few members to be the whole list. */
export function parseCrosswalk(text: string): FecToGovtrackMap {
  const legislators = parseYaml(text) as LegislatorEntry[];
  if (!Array.isArray(legislators)) {
    throw new Error('Unexpected congress-legislators format: expected a list');
  }

  const map: FecToGovtrackMap = new Map();
  let members = 0;
  for (const leg of legislators) {
    const govtrackId = leg?.id?.govtrack;
    const fecIds = leg?.id?.fec;
    if (!Number.isInteger(govtrackId) || !Array.isArray(fecIds)) continue;
    members++;
    for (const fecId of fecIds) {
      if (fecId) map.set(fecId, govtrackId!);
    }
  }
  if (members < MIN_LEGISLATORS) {
    throw new Error(`The congress-legislators list has ${members} members with FEC and GovTrack IDs, fewer than ${MIN_LEGISLATORS}; nothing written`);
  }

  console.log(
    `🔗 Crosswalk built: ${map.size} FEC IDs across ${legislators.length} legislators`
  );
  return map;
}

/**
 * One GovTrack member's sponsorship-analysis scores.
 * - ideology: 0 = most liberal/left, 1 = most conservative/right.
 * - leadership: GovTrack's leadership score (higher = more central/influential
 *   sponsor); unbounded-ish, not a percentage.
 */
export interface GovtrackScore {
  govtrackId: number;
  ideology?: number;
  leadership?: number;
}

/** Map of GovTrack person ID -> ideology/leadership scores. */
export type GovtrackScoreMap = Map<number, GovtrackScore>;

const CHAMBER_FILES: Record<'house' | 'senate', string> = {
  house: 'sponsorshipanalysis_h.txt',
  senate: 'sponsorshipanalysis_s.txt',
};

function toFiniteNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Fetch and parse one GovTrack sponsorship-analysis file (House or Senate) for
 * a given Congress. The file is CSV with a header row; we key columns by
 * normalized (lowercased/trimmed) header name so we're resilient to column
 * ordering: we need `id`, `ideology`, and `leadership`.
 */
async function fetchGovtrackChamber(
  congress: number,
  chamber: 'house' | 'senate'
): Promise<GovtrackScore[]> {
  const url = `${env.IDEOLOGY_GOVTRACK_BASE_URL}/${congress}/${CHAMBER_FILES[chamber]}`;
  console.log(`📥 Fetching GovTrack ${chamber} ideology analysis for Congress ${congress} from ${new URL(url).host}`);

  return parseGovtrackScores(await fetchText(url, env.IDEOLOGY_GOVTRACK_BASE_URL), congress, chamber);
}

/** One chamber's file as scores. A score outside 0 to 1 is left out; too few rows stop the run. */
export function parseGovtrackScores(text: string, congress: number, chamber: 'house' | 'senate'): GovtrackScore[] {
  const rows = parseCsv(text, {
    columns: (header: string[]) => header.map((h) => h.trim().toLowerCase()),
    skip_empty_lines: true,
    trim: true,
  }) as Record<string, string>[];

  const scores: GovtrackScore[] = [];
  let outOfRange = 0;
  for (const row of rows) {
    const govtrackId = toFiniteNumber(row.id);
    if (govtrackId == null) continue;
    const ideology = toFiniteNumber(row.ideology);
    const inRange = ideology === undefined || (ideology >= 0 && ideology <= 1);
    if (!inRange) outOfRange++;
    scores.push({
      govtrackId,
      ideology: inRange ? ideology : undefined,
      leadership: toFiniteNumber(row.leadership),
    });
  }

  if (outOfRange > 0) console.warn(`⚠️  GovTrack ${chamber}: left out ${outOfRange} ideology score(s) outside 0 to 1`);
  const usable = scores.filter((score) => score.ideology !== undefined).length;
  if (usable < MIN_SCORES[chamber]) {
    throw new Error(
      `GovTrack ${chamber} analysis for Congress ${congress} has ${usable} usable rows, fewer than ${MIN_SCORES[chamber]}; nothing written. ` +
        `The file format may have changed (expected CSV with id/ideology/leadership columns).`
    );
  }

  console.log(`📊 GovTrack ${chamber}: parsed ${scores.length} member scores`);
  return scores;
}

/**
 * Fetch both chambers' GovTrack sponsorship-analysis for a Congress and return
 * a single Map keyed by GovTrack person ID.
 */
export async function fetchGovtrackAnalysis(
  congress: number
): Promise<GovtrackScoreMap> {
  const [house, senate] = await Promise.all([
    fetchGovtrackChamber(congress, 'house'),
    fetchGovtrackChamber(congress, 'senate'),
  ]);

  const map: GovtrackScoreMap = new Map();
  for (const score of [...house, ...senate]) {
    map.set(score.govtrackId, score);
  }

  console.log(`📊 GovTrack analysis: ${map.size} members for Congress ${congress}`);
  return map;
}

export interface IdeologySyncStats {
  congress: number;
  candidatesTotal: number;
  matchedCrosswalk: number;
  scored: number;
  skippedNoCrosswalk: number;
  skippedNoScore: number;
  durationMs: number;
}

/**
 * Convert GovTrack's raw 0..1 ideology score to the 0..100 scale the frontend
 * spectrum expects (0 = most progressive/left, 100 = most conservative/right),
 * rounded to two decimals. Storing on the 0..100 scale keeps every existing UI
 * consumer correct without per-component conversion.
 */
function toStoredIdeology(ideology: number): number {
  return Math.round(ideology * 100 * 100) / 100;
}

/** Throws when a run would move many stored scores a long way at once: the sign of a wrong file or mapping. */
export function checkScoreMoves(stored: ReadonlyMap<string, number>, next: ReadonlyMap<string, number>): void {
  const both = [...next].filter(([candidateId]) => stored.has(candidateId));
  const moved = both.filter(([candidateId, score]) => Math.abs(score - stored.get(candidateId)!) >= BIG_MOVE).length;
  if (moved >= MAX_MOVED_FEW && moved > both.length * MAX_MOVED_SHARE) {
    throw new Error(
      `${moved} of ${both.length} stored ideology scores would move by ${BIG_MOVE} points or more; nothing written. ` +
        'Check the GovTrack and congress-legislators files, or delete this Congress\'s rows to accept the new ones.',
    );
  }
}

/**
 * Sync GovTrack ideology + leadership scores into the IdeologyScore table.
 *
 * Only candidates whose FEC ID appears in the (current-members) crosswalk and
 * who have a GovTrack score get a row — i.e. sitting members with a voting
 * record — which is exactly the set the PRD says should show an ideology score.
 */
export async function syncIdeologyScores(
  congress: number = env.IDEOLOGY_CONGRESS
): Promise<IdeologySyncStats> {
  const startedAt = Date.now();
  console.log(`\n🧭 Starting ideology sync for Congress ${congress}\n`);

  const [crosswalk, scoreMap] = await Promise.all([
    fetchFecToGovtrackCrosswalk(),
    fetchGovtrackAnalysis(congress),
  ]);

  const candidates = await prisma.candidate.findMany({
    select: { candidateId: true, name: true },
  });

  const stats: IdeologySyncStats = {
    congress,
    candidatesTotal: candidates.length,
    matchedCrosswalk: 0,
    scored: 0,
    skippedNoCrosswalk: 0,
    skippedNoScore: 0,
    durationMs: 0,
  };

  const planned = new Map<string, { ideologyScore: number; leadershipScore: number | null }>();
  for (const candidate of candidates) {
    const govtrackId = crosswalk.get(candidate.candidateId);
    if (govtrackId == null) {
      stats.skippedNoCrosswalk++;
      continue;
    }
    stats.matchedCrosswalk++;

    const score = scoreMap.get(govtrackId);
    if (!score || score.ideology == null) {
      stats.skippedNoScore++;
      continue;
    }

    planned.set(candidate.candidateId, { ideologyScore: toStoredIdeology(score.ideology), leadershipScore: score.leadership ?? null });
  }

  const stored = await prisma.ideologyScore.findMany({
    where: { congressSession: congress, ideologyScore: { not: null } },
    select: { candidateId: true, ideologyScore: true },
  });
  checkScoreMoves(
    new Map(stored.map((row) => [row.candidateId, row.ideologyScore!])),
    new Map([...planned].map(([candidateId, row]) => [candidateId, row.ideologyScore])),
  );

  for (const [candidateId, { ideologyScore, leadershipScore }] of planned) {
    await prisma.ideologyScore.upsert({
      where: {
        candidateId_congressSession: {
          candidateId,
          congressSession: congress,
        },
      },
      update: { ideologyScore, leadershipScore, calculatedAt: new Date() },
      create: {
        candidateId,
        congressSession: congress,
        ideologyScore,
        leadershipScore,
      },
    });
    stats.scored++;
  }

  stats.durationMs = Date.now() - startedAt;

  console.log(
    `\n🧭 Ideology sync complete for Congress ${congress}:\n` +
      `   candidates: ${stats.candidatesTotal}\n` +
      `   matched in crosswalk: ${stats.matchedCrosswalk}\n` +
      `   scored (upserted): ${stats.scored}\n` +
      `   skipped (no crosswalk / not a sitting member): ${stats.skippedNoCrosswalk}\n` +
      `   skipped (in crosswalk but no GovTrack score): ${stats.skippedNoScore}\n` +
      `   took ${(stats.durationMs / 1000).toFixed(1)}s\n`
  );

  return stats;
}
