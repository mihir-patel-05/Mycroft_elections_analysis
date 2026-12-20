import type { Epoch, Milestone, Party } from "../api/types";
import { DASH, dateTimeEt, margin as dOrR, points, price, sideOf, timeEt, votes as whole } from "../format";
import type { ChipKind } from "../ui/parts";
import type { ChamberSeats, PriceMark, RaceMoment } from "./engine";

/** How the replay says things. The wording is the same for both parties, and every missing number says why. */

/** "64%". Never rounds a count that is not finished up to 100%, or a first trickle down to 0%. */
export function share(percent: number | null): string {
  if (percent === null) return DASH;
  if (percent > 0 && percent < 1) return "<1%";
  if (percent > 99 && percent < 100) return ">99%";
  return `${percent > 100 ? Number(percent.toFixed(1)) : Math.floor(percent)}%`;
}

export const STATUS: Record<RaceMoment["status"], { text: string; chip: ChipKind }> = {
  open: { text: "Polls open", chip: "dash" },
  waiting: { text: "No votes yet", chip: "hatch" },
  leading: { text: "Not called", chip: "hatch" },
  tied: { text: "Tied, not called", chip: "hatch" },
  called: { text: "Called", chip: "solid" },
  runoff: { text: "To a runoff", chip: "solid" },
  unopposed: { text: "Unopposed", chip: "outline" },
};

/** Why a race has no votes to show. */
export function noVotes(race: RaceMoment): string {
  const { pollsClose, kind } = race.contest;
  if (kind === "unopposed") return "Unopposed. No votes are reported at this moment.";
  if (race.status === "open") return `Polls are open until ${timeEt(pollsClose!)}.`;
  if (pollsClose === null) return "No votes yet. When the polls closed is not known.";
  return `The polls closed at ${timeEt(pollsClose)}. No votes are counted yet.`;
}

const LETTER: Record<Party, string> = { D: "D", R: "R", O: "Other" };
/**
 * The gap between the top two. "D+4.2" only when it compares two different parties: a race between two Democrats
 * reads "+4.2, both Democratic", because D+4.2 would say something else.
 */
export function leadText(race: RaceMoment): string {
  if (race.lead === null) return race.contest.kind === "unopposed" ? "Unopposed" : DASH;
  if (race.leader === null) return "Tie";
  const { candidates } = race.contest;
  const [first, second] = [candidates[race.leader].party, candidates[race.runnerUp!].party];
  if (first === second && first !== "O") return `+${points(race.lead)}, both ${first === "D" ? "Dem." : "Rep."}`;
  return `${LETTER[first]}+${points(race.lead)}`;
}
export const leadParty = (race: RaceMoment): Party | null => (race.leader === null ? null : race.contest.candidates[race.leader].party);

/** "D 62¢ · R 39¢". A side with no price is left as a dash, not worked out from the other. */
export const priceText = (mark: PriceMark | null) => (mark ? `D ${price(mark.d)} · R ${price(mark.r)}` : "No price");

/** "2 h 35 min", "40 min", "6 days". */
export function elapsed(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${Math.floor(minutes / 1440)} days`;
}

/** When a share of the count was reached, and how long after the polls closed. A gap gives a range, never a guess. */
export function milestone(value: Milestone, pollsClose: Epoch | null): { when: string; after: string } {
  if (!value) return { when: "Not reached", after: "" };
  if ("from" in value) {
    const [from, to] = [dateTimeEt(value.from).replace(" ET", ""), dateTimeEt(value.to)];
    const day = from.slice(0, from.indexOf(",") + 1);
    return { when: `${from} to ${to.startsWith(day) ? to.slice(day.length + 1) : to}`, after: "In a gap in the record" };
  }
  if (pollsClose === null) return { when: dateTimeEt(value.at), after: "Closing time not known" };
  return { when: dateTimeEt(value.at), after: value.at < pollsClose ? "Before the last polls closed" : `${elapsed(value.at - pollsClose)} after close` };
}

/** "D+4.2", with the party for its mark. Used for places, where the votes are already Democratic against Republican. */
export const sideMargin = (value: number | null) => ({ party: sideOf(value), text: dOrR(value) });

/** Every part of the seat bar in one sentence, for a screen reader. Parts that are zero are left out. */
export function seatSentence(name: string, seats: ChamberSeats): string {
  const parts: Array<[number, string]> = [
    [seats.called.D, "called for Democrats"], [seats.called.R, "called for Republicans"], [seats.called.O, "called for others"],
    [seats.notUp.D, "held by Democrats and not up"], [seats.notUp.R, "held by Republicans and not up"],
    [seats.leading.D, "with a Democrat ahead, not called"], [seats.leading.R, "with a Republican ahead, not called"], [seats.leading.O, "with another candidate ahead, not called"],
    ...restOf(seats),
  ];
  return `${name}, ${seats.seats} seats. ${parts.filter(([count]) => count > 0).map(([count, text]) => `${whole(count)} ${text}`).join("; ")}.`;
}

/** The seats that count for nobody, and why. */
export function restOf(seats: ChamberSeats): Array<[number, string]> {
  return ([
    [seats.open, "with polls open"], [seats.waiting, "with no votes yet"], [seats.tied, "tied"], [seats.runoff, "going to a runoff"],
    [seats.unopposed, "unopposed and not called"], [seats.missing, "not in our record"],
  ] as Array<[number, string]>).filter(([count]) => count > 0);
}
