/**
 * What an admin's certification entry stores beside each snapshot it publishes (#153): the metadata of that
 * snapshot's `raw_artifacts` row. It is written once and never changed, so "what did certification change?" is
 * answered by the snapshot itself. Written by certification-entry.ts, read by read-model.ts.
 */
import { z } from 'zod';

export const CertificationRecordSchema = z.object({
  kind: z.literal('certification'),
  entryId: z.string(),
  race: z.string(),
  /** Where the numbers came from: our locked count, confirmed by an editor, or the state's own totals. */
  countsFrom: z.enum(['AS_COUNTED', 'STATE']),
  /** The snapshot this one replaced, which an undo goes back to. */
  replacedSnapshotId: z.string(),
  /** The last count from the results feed, with race-level votes by candidacy. */
  lastUnofficial: z.object({ snapshotId: z.string(), asOf: z.string(), totalVotes: z.number().int(), votes: z.record(z.string(), z.number().int()) }),
});
export type CertificationRecord = z.infer<typeof CertificationRecordSchema>;

/** The record behind a snapshot, or null when it came from the results feed. */
export function certificationRecord(metadata: unknown): CertificationRecord | null {
  const parsed = CertificationRecordSchema.safeParse(metadata);
  return parsed.success ? parsed.data : null;
}
