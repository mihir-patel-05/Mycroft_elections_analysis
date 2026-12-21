/** What the presidential field's routes accept and answer. The shapes are in docs/plans/phase-2c-contracts.md. */
import { z } from 'zod';
import { newYorkDay } from '../../services/signal-archive/archive.js';
import { STATE_NAMES } from '../history/places.js';
import { slugOf } from './names.js';

/** The only presidential election we keep a field for. */
export const FIELD_CYCLE = 2028;

export const PartySchema = z.enum(['D', 'R', 'O']);
export const StatusSchema = z.enum(['DECLARED', 'EXPLORATORY', 'WITHDRAWN', 'DECLINED', 'NOMINEE']);
export type FieldParty = z.infer<typeof PartySchema>;
export type AdminStatus = z.infer<typeof StatusSchema>;

/* ------------------------------------ GET /api/v1/field/2028 ------------------------------------ */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const FieldCandidateSchema = z.object({
  key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  name: z.string().min(1),
  party: PartySchema,
  status: z.enum(['nominee', 'declared', 'exploratory', 'withdrawn', 'polled']),
  statusDate: day.nullable(),
  homeState: z.string().length(2).nullable(),
  sourceUrl: z.string().url().nullable(),
}).strict();
export const FieldDataSchema = z.object({
  cycle: z.literal(FIELD_CYCLE),
  candidates: z.array(FieldCandidateSchema),
  polledFrom: z.object({ D: z.number().int().nullable(), R: z.number().int().nullable() }).strict(),
}).strict();
export type FieldCandidate = z.infer<typeof FieldCandidateSchema>;
export type FieldData = z.infer<typeof FieldDataSchema>;

/* --------------------------------- /api/admin/presidential-field --------------------------------- */

/** Empty form fields mean "not given". */
const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

const name = z.string().trim().max(100, 'Use 100 characters or fewer')
  .transform((value) => value.replace(/\s+/g, ' '))
  .refine((value) => slugOf(value) !== '', 'Give a name')
  .refine((value) => !value.replace(/,\s*(jr|sr|ii|iii|iv)\.?$/i, '').includes(','), 'Write the first name first, such as Jane Doe');

const link = z.string().trim().max(1000, 'Use 1,000 characters or fewer').refine((value) => {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password;
  } catch {
    return false;
  }
}, 'Give a full web link, starting with https://');

/** A real day, not a typo such as the year 0202, and not after today in New York. */
const statusDate = z.string().trim().superRefine((value, context) => {
  const problem = (message: string) => context.addIssue({ code: z.ZodIssueCode.custom, message });
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) problem('Give a real date, as YYYY-MM-DD');
  else if (value < '2000-01-01') problem('Check the year');
  else if (value > newYorkDay(new Date())) problem('The date cannot be in the future');
});

const homeState = z.string().trim().toUpperCase().refine((value) => Object.hasOwn(STATE_NAMES, value), 'Give a two-letter state, such as PA');
const fecCandidateId = z.string().trim().toUpperCase().regex(/^P\d{8}$/, 'A presidential FEC ID is P and eight digits');
const notes = z.string().trim().max(1000, 'Use 1,000 characters or fewer');
const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(blankToNull, schema.nullable()).optional();

const fields = {
  name,
  party: PartySchema,
  status: StatusSchema,
  statusDate: optional(statusDate),
  homeState: optional(homeState),
  sourceUrl: link,
  fecCandidateId: optional(fecCandidateId),
  notes: optional(notes),
};

export const createBody = z.object({ ...fields, cycle: z.literal(FIELD_CYCLE).default(FIELD_CYCLE) }).strict();
export const updateBody = z.object(fields).partial().strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change');
export const cycleQuery = z.object({
  cycle: z.coerce.number().refine((value) => value === FIELD_CYCLE, `Only ${FIELD_CYCLE} is kept`).default(FIELD_CYCLE),
});
export type CreateInput = z.infer<typeof createBody>;
export type UpdateInput = z.infer<typeof updateBody>;

export interface AdminCandidate {
  id: string;
  cycle: number;
  key: string;
  name: string;
  party: FieldParty;
  status: AdminStatus;
  statusDate: string | null;
  homeState: string | null;
  sourceUrl: string;
  fecCandidateId: string | null;
  notes: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}
