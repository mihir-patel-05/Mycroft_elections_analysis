/**
 * The shapes of /api/v1/replay/:year… and /api/v1/scorecard/:year, the same as in
 * CODE/src/features/whitehall/api/types.ts. Tests check every answer against them.
 *
 * Votes are counts. Margins are Democratic minus Republican, in points of all votes. Null means unknown, never 0.
 */
import { z } from 'zod';

const Party = z.enum(['D', 'R', 'O']);
const Office = z.enum(['senate', 'house']);
const RaceCode = z.string().regex(/^[A-Z]{2}-(SEN|\d{2})$/);
/** Seconds since 1970, UTC. */
const Epoch = z.number().int().positive();
const Count = z.number().int().min(0);
const Price = z.number().min(0).max(1);
const Share = z.number().min(0).max(1);
const Gap = z.tuple([Epoch, Epoch]).refine(([from, to]) => to > from, 'a gap ends after it starts');

const available = <Shape extends z.ZodRawShape>(shape: Shape) => z.discriminatedUnion('available', [
  z.strictObject({ available: z.literal(true), ...shape }),
  z.strictObject({ available: z.literal(false), reason: z.string().min(1) }),
]);

const SourceNote = z.strictObject({ name: z.string().min(1), url: z.string().nullable(), asOf: z.string().nullable(), note: z.string().optional() });

const ReplayContestSchema = z.strictObject({
  code: RaceCode,
  contestId: z.string().min(1),
  office: Office,
  state: z.string().length(2),
  district: z.string().nullable(),
  kind: z.enum(['normal', 'unopposed', 'ranked-choice', 'runoff']),
  pollsClose: Epoch.nullable(),
  candidates: z.array(z.strictObject({ id: z.string().min(1), name: z.string().min(1), party: Party, partyLabel: z.string().min(1) })).min(1),
  points: z.array(z.array(Count)),
  final: z.strictObject({ votes: z.array(Count), total: Count, certified: z.boolean(), asOf: Epoch }),
  gaps: z.array(Gap),
}).superRefine((contest, ctx) => {
  const width = contest.candidates.length + 2;
  if (contest.points.some((point) => point.length !== width)) ctx.addIssue({ code: 'custom', message: `${contest.code}: a point has the wrong number of votes` });
  if (contest.final.votes.length !== contest.candidates.length) ctx.addIssue({ code: 'custom', message: `${contest.code}: final votes and candidates differ` });
  if (contest.final.votes.reduce((sum, votes) => sum + votes, 0) !== contest.final.total) ctx.addIssue({ code: 'custom', message: `${contest.code}: final votes do not add up to the total` });
});

const ReplayCallSchema = z.strictObject({
  code: RaceCode, kind: z.enum(['winner', 'runoff']), candidateId: z.string().min(1), party: Party, at: Epoch, sourceTime: z.boolean(), calledBy: z.string().min(1), retractedAt: Epoch.nullable(),
});

const ascending = (values: number[]) => values.every((value, index) => index === 0 || value > values[index - 1]);

export const ReplayDataSchema = available({
  year: z.number().int(),
  start: Epoch, firstClose: Epoch, lastCall: Epoch, end: Epoch,
  frames: z.array(Epoch).min(1).refine(ascending, 'frames are in order'),
  contests: z.array(ReplayContestSchema),
  calls: z.array(ReplayCallSchema),
});

const PricePoint = z.tuple([Epoch, Price.nullable(), Price.nullable()]);

export const ReplayPricesDataSchema = available({
  venue: z.literal('Kalshi'),
  priceType: z.string().min(1),
  contests: z.array(z.strictObject({ code: RaceCode, points: z.array(PricePoint).min(1) })),
});

export const ReplayRaceDataSchema = available({
  contest: ReplayContestSchema,
  calls: z.array(ReplayCallSchema),
  prices: z.array(PricePoint),
  counties: z.array(z.strictObject({
    fips: z.string().regex(/^\d{5}$/), name: z.string().min(1), points: z.array(z.array(Count)),
    final: z.strictObject({ votes: z.array(Count), total: Count }), gaps: z.array(Gap),
  })),
});

const Milestone = z.union([z.strictObject({ at: Epoch }), z.strictObject({ from: Epoch, to: Epoch })]).nullable();

export const CountDataSchema = available({
  office: Office,
  state: z.string().length(2).nullable(),
  rows: z.array(z.strictObject({
    place: z.string().regex(/^([A-Z]{2}|\d{5})$/), name: z.string().min(1), state: z.string().length(2), finalTotal: Count, certified: z.boolean(),
    pollsClose: Epoch.nullable(), p50: Milestone, p90: Milestone, p99: Milestone,
    marginAt10: z.number().nullable(), finalMargin: z.number().nullable(), shift: z.number().nullable(),
    wentDown: z.boolean(), gaps: z.array(Gap), points: z.array(z.tuple([Epoch, Count, Count, Count])),
  })),
});

const SignalId = z.enum(['kalshi-price', 'poll-average']);
const CalledRight = z.strictObject({ right: Count, of: Count });

export const ScorecardDataSchema = available({
  year: z.number().int(),
  cutoff: z.iso.datetime(),
  signals: z.array(z.strictObject({
    id: SignalId, label: z.string().min(1), type: z.enum(['market price', 'poll average']), scored: Count, of: Count,
    notScored: z.array(z.strictObject({ reason: z.string().min(1), count: z.number().int().positive(), codes: z.array(RaceCode) }).refine((row) => row.codes.length === row.count, 'the count is the number of codes')),
    brier: z.number().min(0).max(1).nullable(), calledRight: CalledRight, averageError: z.number().min(0).nullable(),
    provisional: Count, certified: Count, source: SourceNote,
  })).superRefine((signals, ctx) => {
    for (const signal of signals) {
      const left = signal.notScored.reduce((sum, row) => sum + row.count, 0);
      if (signal.scored + left !== signal.of) ctx.addIssue({ code: 'custom', message: `${signal.id}: scored and not scored do not add up to ${signal.of}` });
      if (signal.provisional + signal.certified !== signal.scored) ctx.addIssue({ code: 'custom', message: `${signal.id}: provisional and certified do not add up to the races scored` });
    }
  }),
  sameRaces: z.strictObject({ races: Count, signals: z.array(z.strictObject({ id: SignalId, brier: z.number().nullable(), calledRight: CalledRight, averageError: z.number().nullable() })) }),
  misses: z.array(z.strictObject({ code: RaceCode, signal: SignalId, value: z.number(), favoured: Party, winner: Party, margin: z.number().nullable() })),
  calibration: z.array(z.strictObject({
    signal: SignalId, bins: z.array(z.strictObject({ from: Share, to: Share, races: z.number().int().positive(), meanPrice: Share, wonShare: Share })),
  })),
  races: z.array(z.strictObject({
    code: RaceCode, state: z.string().length(2), office: Office, winner: Party.nullable(), winnerName: z.string().nullable(), margin: z.number().nullable(), certified: z.boolean(),
    signals: z.array(z.strictObject({ signal: SignalId, value: z.number().min(0), favours: Party.nullable(), asOf: z.string().min(1), right: z.boolean(), error: z.number().min(0) })),
  })),
});

const meta = z.strictObject({
  contractVersion: z.string(), generatedAt: z.iso.datetime(), sources: z.array(SourceNote), limitations: z.array(z.string().min(1)), isMockData: z.boolean(),
});
/** A whole answer: the data and where it came from. */
export const answerSchema = <T extends z.ZodType>(data: T) => z.strictObject({ data, meta });

export type PartyCode = z.infer<typeof Party>;
export type OfficeCode = z.infer<typeof Office>;
export type GapRange = [number, number];
export type ReplayContest = z.infer<typeof ReplayContestSchema>;
export type ReplayCall = z.infer<typeof ReplayCallSchema>;
export type ReplayData = z.infer<typeof ReplayDataSchema>;
export type ReplayPricesData = z.infer<typeof ReplayPricesDataSchema>;
export type ReplayRaceData = z.infer<typeof ReplayRaceDataSchema>;
export type MilestoneValue = z.infer<typeof Milestone>;
export type CountData = z.infer<typeof CountDataSchema>;
export type CountRow = Extract<CountData, { available: true }>['rows'][number];
export type ScorecardData = z.infer<typeof ScorecardDataSchema>;
type Scorecard = Extract<ScorecardData, { available: true }>;
export type SignalScore = Scorecard['signals'][number];
export type RaceScore = Scorecard['races'][number];
export type RaceSignal = RaceScore['signals'][number];
export type SignalCode = z.infer<typeof SignalId>;
export type PricePointValue = z.infer<typeof PricePoint>;
