/**
 * What the Python models hand to the rest of Whitehall (specs/022-forecast-models). These shapes are the source:
 * `npm run models:contract` writes them to models/contracts/ as JSON Schema, and Python checks every run against that
 * before it stores it. The words are explained in models/whitehall/common/types.py.
 *
 * Margins are Democratic minus Republican in points of the two-party vote. Null means unknown, never 0 or 50%. A state
 * without numbers is its own case of a union, not a rule in `.refine()`, because JSON Schema can't hold a refinement.
 */
import { z } from 'zod';

export const FORECAST_CONTRACT_VERSION = '1';

const Points = z.number().min(-100).max(100);
const Spread = z.number().min(0).max(100);
const Probability = z.number().min(0).max(1);
const Count = z.number().int().nonnegative();
const Text = z.string().min(1);
const Day = z.iso.date();
/** A state, or a district: "PA", "ME-02", "AK-00". */
const Place = z.string().regex(/^[A-Z]{2}(-\d{2})?$/);
const Office = z.enum(['PRESIDENT', 'SENATE', 'HOUSE']);
/** A 64-bit number as digits: a JavaScript number would round it. */
const Seed = z.string().regex(/^\d{1,19}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** Where a file is: "bucket:models/inputs/<sha256>.json", or "local:..." from a run without a bucket. */
const FileKey = z.string().regex(/^(bucket|local):[\w./-]+$/);

export const RunInfoSchema = z.strictObject({
  id: Text,
  modelKey: Text,
  modelVersion: Text,
  /** The day the run looks from. */
  asOf: Day,
  electionDay: Day,
  seed: Seed,
  nSims: z.number().int().positive(),
  gitCommit: Text,
  inputHash: Sha256,
  /** How new each input is, by its name. Null when that input was missing. */
  inputDates: z.record(z.string(), Day.nullable()),
  /** The run's files, by what they hold: "inputs", "simulations". */
  artifacts: z.record(z.string(), FileKey),
  startedAt: z.iso.datetime(),
});

export const LeanSchema = z.strictObject({
  place: Place,
  lean: Points,
  sd: Spread,
  elections: z.array(z.number().int()),
  method: Text,
  note: z.string().nullable(),
});

const environmentPart = { key: Text, label: Text, asOf: Day.nullable(), source: z.string(), detail: z.record(z.string(), z.union([z.number(), z.string(), z.null()])) };
export const EnvironmentSchema = z.strictObject({
  asOf: Day,
  electionDay: Day,
  margin: Points,
  sd: Spread,
  method: Text,
  parts: z.array(z.union([
    z.strictObject({ ...environmentPart, margin: Points, sd: Spread.nullable(), weight: Probability }),
    // A missing part has no numbers and no say.
    z.strictObject({ ...environmentPart, margin: z.null(), sd: z.null(), weight: z.literal(0) }),
  ])),
});

const pollAverage = {
  office: Office,
  place: z.union([Place, z.literal('US')]),
  asOf: Day,
  polls: Count,
  pollsters: Count,
  newestEndDate: Day.nullable(),
  method: Text,
  /** Who the polls named. Null for a generic ballot. */
  matchup: z.strictObject({ d: Text, r: Text }).nullable(),
};
export const PollAverageSchema = z.discriminatedUnion('status', [
  z.strictObject({ ...pollAverage, status: z.enum(['average', 'too_few']), margin: Points, sd: Spread.nullable() }),
  z.strictObject({ ...pollAverage, status: z.enum(['stale', 'none']), margin: z.null(), sd: z.null() }),
]);

const seat = { office: Office, place: Place, special: z.boolean() };
export const SeatForecastSchema = z.discriminatedUnion('status', [
  z.strictObject({ ...seat, status: z.literal('forecast'), mean: Points, low: Points, high: Points, winProbabilityD: Probability, reason: z.string().nullable() }),
  z.strictObject({ ...seat, status: z.literal('insufficient_data'), mean: z.null(), low: z.null(), high: z.null(), winProbabilityD: z.null(), reason: Text }),
]);

export const OfficeTotalsSchema = z.strictObject({
  office: Office,
  /** More electoral votes or seats than the other party, or level with it. The three add up to 1. */
  winProbabilityD: Probability,
  winProbabilityR: Probability,
  tieProbability: Probability,
  /** The Democrats' electoral votes or seats: every count that came up, and how often. */
  distribution: z.array(z.strictObject({ d: Count, probability: Probability })).min(1),
  /** What only some offices have. A model may add its own; these names keep their shape. */
  extras: z.looseObject({
    /** How often each place was the one that decided it. */
    tippingPoints: z.record(z.string(), Probability).optional(),
    /** The popular vote won and the election lost. */
    popularVoteSplit: z.strictObject({ dWinsVoteOnly: Probability, rWinsVoteOnly: Probability }).optional(),
    /** Who holds the office or the chamber once a tie is settled. */
    control: z.strictObject({ probabilityD: Probability, tieRule: Text }).optional(),
  }),
});

export const NomineeEffectSchema = z.strictObject({
  /** `presidential_candidates.key`. */
  candidateKey: Text,
  party: z.enum(['D', 'R', 'O']),
  /** Positive is better for this person, whatever the party. */
  effect: Points,
  sd: Spread,
  evidence: z.enum(['none', 'thin', 'good']),
  polls: Count,
  pollsters: Count,
  homeState: z.string().regex(/^[A-Z]{2}$/).nullable(),
  homeStateEffect: Points,
  published: z.boolean(),
  method: Text,
});

/** One run, whole. Whether it is published is on its `model_runs` row, because this document never changes. */
export const ForecastRunSchema = z.strictObject({
  contractVersion: z.literal(FORECAST_CONTRACT_VERSION),
  run: RunInfoSchema,
  leans: z.array(LeanSchema),
  environment: EnvironmentSchema.nullable(),
  pollAverages: z.array(PollAverageSchema),
  forecasts: z.array(SeatForecastSchema),
  totals: z.array(OfficeTotalsSchema),
  nomineeEffects: z.array(NomineeEffectSchema),
});
export type ForecastRun = z.infer<typeof ForecastRunSchema>;

/**
 * The list of a run's simulation files. Each file is one gzipped table of 16-bit little-endian integers, a row for each
 * simulation. Row n is the same simulated election in every file, so the offices can be read together.
 */
export const SimulationsManifestSchema = z.strictObject({
  contractVersion: z.literal(FORECAST_CONTRACT_VERSION),
  runId: Text,
  nSims: z.number().int().positive(),
  seed: Seed,
  files: z.array(z.strictObject({
    /** "president.margins", "president.national", "senate.margins", ... */
    name: Text,
    key: FileKey,
    encoding: z.literal('int16-le+gzip'),
    /** The stored number times this is the value: 0.01 for margins in points, 1 for a count. */
    scale: z.number().positive(),
    /** The stored number that means "no value". */
    missing: z.literal(-32768),
    /** What each column is, in order. "US" is the national popular vote. */
    columns: z.array(z.strictObject({ place: z.union([Place, z.literal('US')]), special: z.boolean() })).min(1),
  })).min(1),
});
export type SimulationsManifest = z.infer<typeof SimulationsManifestSchema>;

/** The files `npm run models:contract` writes to models/contracts/. */
export const CONTRACT_FILES = {
  'forecast-run.schema.json': ForecastRunSchema,
  'simulations.schema.json': SimulationsManifestSchema,
} as const;

export function contractFile(name: keyof typeof CONTRACT_FILES): string {
  const schema = z.toJSONSchema(CONTRACT_FILES[name], { target: 'draft-2020-12', io: 'output' });
  return `${JSON.stringify({ $comment: 'Generated by `npm run models:contract` in backend/. Do not edit.', ...schema }, null, 2)}\n`;
}
