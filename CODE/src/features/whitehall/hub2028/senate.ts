import type { Side } from "@/features/simulator/model";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import type { SenateSeat2028 } from "../seats2028";

export interface SeatRow extends SenateSeat2028 { code: string; state: string }

/** One party's seats, by state name. */
export const seatsHeldBy = (seats: Record<string, SenateSeat2028>, holder: Side): SeatRow[] =>
  Object.entries(seats).filter(([, seat]) => seat.holder === holder)
    .map(([code, seat]) => ({ ...seat, code, state: STATE_NAMES[code.slice(0, 2)] ?? code }))
    .sort((a, b) => a.state.localeCompare(b.state));
