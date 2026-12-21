import type { Side } from "@/features/simulator/model";

export interface SenateSeat2028 {
  /** The party holding the seat now. An independent counts with the party they caucus with. */
  holder: Side;
  senator: string;
  /** Set only when the senator has said they are not running, with where that was reported. */
  retiring?: { source: string };
  /** A special election for the rest of a term. */
  special?: boolean;
}

/** The Senate seats on the November 2028 ballot, by state code (specs/018-your-map fills this in). */
export const SENATE_SEATS_2028: Record<string, SenateSeat2028> = {};
