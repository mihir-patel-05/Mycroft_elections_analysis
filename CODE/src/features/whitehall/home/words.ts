import { PARTY_PLURALS, votes as whole } from "../format";
import type { ChamberSeats } from "../replay/engine";
import type { CountStatus } from "./status";

/** The home's sentences. The same words for either party; a tie favours no one. */

const seatsOf = (seats: ChamberSeats, party: "D" | "R") => seats.called[party] + seats.notUp[party];
export const uncalled = (seats: ChamberSeats) => seats.seats - seats.called.D - seats.called.R - seats.called.O - seats.notUp.D - seats.notUp.R;

/** "Republicans 220, Democrats 213": the larger first; level, Democrats then Republicans by name. */
function sides(seats: ChamberSeats): string {
  const d = seatsOf(seats, "D");
  const r = seatsOf(seats, "R");
  if (d === r) return `Democrats and Republicans ${whole(d)} each`;
  const [first, second] = d > r ? (["D", "R"] as const) : (["R", "D"] as const);
  return `${PARTY_PLURALS[first]} ${whole(seatsOf(seats, first))}, ${PARTY_PLURALS[second]} ${whole(seatsOf(seats, second))}`;
}

/** One chamber in a clause: "in the House, Democrats 221, Republicans 211, 3 without a call". */
export function chamberClause(name: string, seats: ChamberSeats): string {
  const open = uncalled(seats);
  const others = seats.called.O ? `, ${whole(seats.called.O)} ${seats.called.O === 1 ? "other" : "others"}` : "";
  return `In the ${name}, ${sides(seats)}${others}${open ? `, ${whole(open)} without a call` : ""}.`;
}

/**
 * Whether a party holds a majority on called seats (and seats not up). The Senate's 50–50 is the vice president's
 * to break, and says so; it is not given to a party here.
 */
export function controlLine(name: string, seats: ChamberSeats, tieBreaker: string | null): string {
  for (const party of ["D", "R"] as const) {
    if (seatsOf(seats, party) >= seats.majority) return `${PARTY_PLURALS[party]} have a majority of the ${name}'s called seats.`;
  }
  const half = seats.seats / 2;
  if (tieBreaker && seatsOf(seats, "D") === half && seatsOf(seats, "R") === half) return `The ${name} is split 50–50; ${tieBreaker} breaks ties.`;
  return `No party has a majority of the ${name}'s called seats yet.`;
}

/** "0 of 470 races certified, 463 unchanged since their last count, 2 in a runoff." Groups with no races are left out. */
export function statusSentence(status: CountStatus): string {
  const { counts, total } = status;
  const parts: Array<[number, string]> = [
    [counts.stable, "unchanged since their last count"], [counts.counting, "still counting"], [counts.disputed, "in a recount or contested"],
    [counts.runoff, "in a runoff"], [counts.unopposed, "unopposed"], [counts.missing, "not reported"],
  ];
  const rest = parts.filter(([count]) => count > 0).map(([count, text]) => `${whole(count)} ${text}`);
  return `${whole(counts.certified)} of ${whole(total)} races certified${rest.length ? `, ${rest.join(", ")}` : ""}.`;
}
