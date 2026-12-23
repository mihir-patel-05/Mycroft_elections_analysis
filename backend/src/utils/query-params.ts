import { z } from 'zod';

/** `?name=` with nothing after it counts as not given. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional());

/** Short text for a filter. A repeated or nested parameter (`?state[not]=PA`) arrives as an array or object and is refused. */
const text = (name: string, max: number) =>
  z.string(`Give ${name} once, as text`).max(max, `${name} is too long`).refine((value) => !value.includes('\0'), `Invalid ${name}`);

const wholeNumber = (name: string, max: number) =>
  z.string(`Give ${name} once`).regex(/^\d{1,9}$/, `${name} must be a whole number`).transform(Number)
    .refine((value) => value >= 1 && value <= max, `${name} must be from 1 to ${max}`);

const CYCLE_MESSAGE = 'cycle must be an even year from 1976 to 2100';

/** A two-year federal election cycle, named by its even year. */
export const cycleNumber = z.number().int().refine((cycle) => cycle >= 1976 && cycle <= 2100 && cycle % 2 === 0, CYCLE_MESSAGE);
export const cycleText = z.string(CYCLE_MESSAGE).regex(/^\d{4}$/, CYCLE_MESSAGE).transform(Number).pipe(cycleNumber);
export const stateText = z.string('Give state once, as text').regex(/^[A-Za-z]{2}$/, 'state must be a 2-letter code').transform((value) => value.toUpperCase());

const cycle = optional(cycleText);
// The page limit is past the end of every list here; without one, a huge page asks Postgres to skip that many rows.
// perPage has a limit of its own (normalizePagination), which lowers a large value instead of refusing it.
const paging = { page: optional(wholeNumber('page', 10_000)), perPage: optional(wholeNumber('perPage', 999_999_999)) };

export const cycleQuery = z.object({ cycle });
export const pagedCycleQuery = z.object({ cycle, ...paging });

export const candidatesQuery = z.object({
  search: optional(text('search', 1000).transform((value) => value.trim().slice(0, 80))),
  state: optional(stateText),
  office: optional(text('office', 20)),
  party: optional(text('party', 80)),
  cycle,
  ...paging,
  includeFunds: z.unknown().optional().transform((value) => value === 'true'),
  hasFinancialData: z.unknown().optional().transform((value) => value === 'true'),
});

export const electionsQuery = z.object({
  state: optional(stateText),
  district: optional(text('district', 10)),
  officeType: optional(text('officeType', 20)),
  electionType: optional(text('electionType', 20)),
  cycle,
  ...paging,
});

/** The first thing wrong with a query, for the 400 answer. */
export const queryProblem = (error: z.ZodError) => error.issues[0]?.message ?? 'Invalid query';
