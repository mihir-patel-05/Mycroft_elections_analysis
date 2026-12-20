/**
 * What /elections, /compare and /places/:id answer. The same shapes as CODE/src/features/whitehall/api/types.ts; the tests
 * parse real answers with these, so an extra or missing field fails.
 */
import { z } from 'zod';

export const OfficeSchema = z.enum(['president', 'senate', 'house']);
export const GeographySchema = z.enum(['state', 'district', 'county']);
export const ElectionIdSchema = z.string().regex(/^\d{4}-(president|senate|house)$/);
const PlaceIdSchema = z.string().regex(/^([A-Z]{2}|[A-Z]{2}-\d{2}|\d{5})$/);
const StateSchema = z.string().regex(/^[A-Z]{2}$/);
const Votes = z.number().int().nonnegative();
const Points = z.number().min(-100).max(100);

export const SourceNoteSchema = z.strictObject({
  name: z.string().min(1),
  url: z.string().nullable(),
  asOf: z.iso.datetime().nullable(),
  note: z.string().optional(),
});

export const ElectionInfoSchema = z.strictObject({
  id: ElectionIdSchema,
  year: z.number().int(),
  office: OfficeSchema,
  label: z.string().min(1),
  geographies: z.array(GeographySchema).min(1),
  status: z.enum(['final', 'provisional']),
  source: SourceNoteSchema,
  lines: z.string().optional(),
  hasReplay: z.boolean(),
  hasScorecard: z.boolean(),
  note: z.string().optional(),
});

/** Four whole numbers that add up. */
export const TallySchema = z.strictObject({ d: Votes, r: Votes, o: Votes, total: Votes })
  .refine(({ d, r, o, total }) => d + r + o === total, 'd + r + o must equal total');

export const PlaceFactsSchema = z.strictObject({
  population: Votes.nullable(),
  density: z.number().nonnegative().nullable(),
  medianIncome: z.number().nonnegative().nullable(),
  bachelors: z.number().min(0).max(100).nullable(),
});

export const CompareStatusSchema = z.enum(['compared', 'boundaries-changed', 'redrawn', 'unopposed', 'no-contest', 'no-result']);

export const CompareRowSchema = z.strictObject({
  place: PlaceIdSchema,
  name: z.string().min(1),
  state: StateSchema,
  from: TallySchema.nullable(),
  to: TallySchema.nullable(),
  marginFrom: Points.nullable(),
  marginTo: Points.nullable(),
  swing: z.number().min(-200).max(200).nullable(),
  status: CompareStatusSchema,
  provisional: z.boolean(),
  facts: PlaceFactsSchema.nullable(),
}).refine((row) => (row.swing !== null) === (row.status === 'compared'), 'a swing is given exactly when the place is compared');

export const ElectionsDataSchema = z.strictObject({ elections: z.array(ElectionInfoSchema) });

export const CompareDataSchema = z.strictObject({
  from: ElectionInfoSchema,
  to: ElectionInfoSchema,
  geography: GeographySchema,
  differentOffices: z.boolean(),
  formula: z.string().min(1),
  rows: z.array(CompareRowSchema),
  counts: z.record(CompareStatusSchema, Votes),
  factsSource: SourceNoteSchema.nullable(),
});

export const PlaceElectionSchema = z.strictObject({
  election: ElectionInfoSchema,
  raceCode: z.string().regex(/^[A-Z]{2}-(SEN|\d{2})$/).nullable(),
  special: z.boolean(),
  stage: z.enum(['general', 'runoff']),
  tally: TallySchema.nullable(),
  margin: Points.nullable(),
  candidates: z.array(z.strictObject({
    name: z.string().min(1),
    party: z.enum(['D', 'R', 'O']),
    partyLabel: z.string().min(1),
    votes: Votes.nullable(),
    pct: z.number().min(0).max(100).nullable(),
    writeIn: z.boolean().optional(),
  })),
  status: z.enum(['ok', 'unopposed', 'no-result']),
  provisional: z.boolean(),
  /** House by district: held on lines that have changed since. */
  earlierLines: z.boolean(),
  note: z.string().optional(),
});

export const PlaceDataSchema = z.strictObject({
  place: z.strictObject({ id: PlaceIdSchema, kind: GeographySchema, name: z.string().min(1), state: StateSchema }),
  elections: z.array(PlaceElectionSchema),
  facts: PlaceFactsSchema.nullable(),
  factsSource: SourceNoteSchema.nullable(),
});

export const envelopeSchema = <T extends z.ZodType>(data: T) => z.strictObject({
  data,
  meta: z.strictObject({
    contractVersion: z.string(),
    generatedAt: z.iso.datetime(),
    sources: z.array(SourceNoteSchema),
    limitations: z.array(z.string()),
    isMockData: z.boolean(),
  }),
});

export type ElectionInfo = z.infer<typeof ElectionInfoSchema>;
export type CompareRow = z.infer<typeof CompareRowSchema>;
export type CompareData = z.infer<typeof CompareDataSchema>;
export type ElectionsData = z.infer<typeof ElectionsDataSchema>;
export type PlaceFacts = z.infer<typeof PlaceFactsSchema>;
export type PlaceElection = z.infer<typeof PlaceElectionSchema>;
export type PlaceData = z.infer<typeof PlaceDataSchema>;
