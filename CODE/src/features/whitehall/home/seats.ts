import type { FinalStatusContract } from "@/features/election-dashboard/types";
import { HOUSE_CODES, SENATE_CODES, type LiveBoard, type LiveCandidate, type LiveRace } from "@/features/war-room/results/liveResults";
import type { ReplayCall, ReplayContest } from "../api/types";
import { toParty } from "../map/races";
import { marginOf, rank, seatsOf, type ChamberSeats, type RaceMoment, type RaceStatus } from "../replay/engine";

/**
 * The seat count from the results feed, by the replay's rules: each race becomes the replay's picture of a race at
 * its last moment, and `seatsOf` counts them, so the home and the replay's last moment can't disagree.
 */

/** 1.3.0 adds the runoff's certified result. Typed here until the shared contract type carries it. */
type WithRunoff = FinalStatusContract & { runoff?: { sourceUrl: string; results: Array<{ candidateId: string; isWinner: boolean }> } };

/** The runoff's winner, once the state's result is recorded. The source makes no call for a runoff. */
export function runoffWinner(race: LiveRace): LiveCandidate | null {
  const won = (race.finalStatus as WithRunoff | null)?.runoff?.results.find((result) => result.isWinner);
  return won ? race.candidates.find((candidate) => candidate.id === won.candidateId) ?? null : null;
}

/** Who has won the seat: the called winner, or the runoff's. */
export const seatWinner = (race: LiveRace): LiveCandidate | null => race.winner ?? runoffWinner(race);

/** The top two go on to a runoff whose result is not in: nobody has won the seat. */
export const awaitingRunoff = (race: LiveRace) =>
  !seatWinner(race) && (race.finalStatus?.status === "RUNOFF" || race.calls.some((call) => call.kind === "ADVANCED"));

const epoch = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function toCall(race: LiveRace, candidate: LiveCandidate, kind: ReplayCall["kind"]): ReplayCall {
  const call = race.calls.find((item) => item.candidateId === candidate.id);
  return {
    code: race.code, kind, candidateId: candidate.id, party: toParty(candidate.party),
    at: epoch(call?.calledAt ?? race.finalStatus?.lastChangedAt ?? race.updatedAt), sourceTime: call?.calledAtIsSourceTime ?? false,
    calledBy: call?.calledBy ?? "the state's runoff result", retractedAt: null,
  };
}

/** One live race as the replay sees a race: the same statuses, so `seatsOf` counts it the same way. */
export function liveMoment(race: LiveRace): RaceMoment {
  const house = race.office === "US_HOUSE";
  const status = race.finalStatus?.status;
  const votes = race.totalVotes > 0 ? race.candidates.map((candidate) => candidate.votes) : null;
  const contest: ReplayContest = {
    code: race.code, contestId: race.contestId, office: house ? "house" : "senate", state: race.code.slice(0, 2), district: house ? race.code.slice(3) : null,
    kind: status === "UNOPPOSED" ? "unopposed" : status === "RANKED_CHOICE" ? "ranked-choice" : status === "RUNOFF" ? "runoff" : "normal",
    pollsClose: null,
    candidates: race.candidates.map((candidate) => ({ id: candidate.id, name: candidate.name, party: toParty(candidate.party), partyLabel: candidate.partyName ?? candidate.party ?? "No party" })),
    points: [],
    final: { votes: votes ?? [], total: race.totalVotes, certified: race.certified, asOf: epoch(race.updatedAt) },
    gaps: [],
  };
  const winner = seatWinner(race);
  const advanced = race.candidates.filter((candidate) => candidate.call === "ADVANCED").map((candidate) => toCall(race, candidate, "runoff"));
  const { leader, runnerUp, lead } = votes ? rank(votes) : { leader: null, runnerUp: null, lead: null };
  const moment: RaceStatus = winner ? "called"
    : awaitingRunoff(race) ? "runoff"
      : status === "UNOPPOSED" ? "unopposed"
        : !votes ? "waiting"
          : leader === null ? "tied" : "leading";
  return {
    code: race.code, contest, status: moment, votes, total: race.totalVotes, asOf: epoch(race.updatedAt), share: null,
    margin: votes ? marginOf(contest.candidates, votes) : null, leader, runnerUp, lead,
    call: winner ? toCall(race, winner, "winner") : null, advanced, pollsClosed: true, inGap: false,
  };
}

/** Both chambers. A race the feed doesn't list is counted as "not in our record", never as anyone's. */
export function liveSeats(board: LiveBoard): { house: ChamberSeats; senate: ChamberSeats } {
  const moments = (codes: readonly string[]) => codes.flatMap((code) => {
    const race = board.races.get(code);
    return race ? [liveMoment(race)] : [];
  });
  return { house: seatsOf("house", moments(HOUSE_CODES)), senate: seatsOf("senate", moments(SENATE_CODES)) };
}
