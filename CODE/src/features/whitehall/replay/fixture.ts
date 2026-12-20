import { POLL_CLOSINGS } from "@/features/war-room/night/pollClosings";
import { HOUSE_DISTRICT_CODES, SENATE_RACE_CODES } from "@/features/simulator/midterms/races2026";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import type { CountData, CountRow, Epoch, Milestone, Party, ReplayCall, ReplayCandidate, ReplayContest, ReplayRaceData, V1Meta } from "../api/types";
import type { ReplayNight, ReplayPrices } from "./engine";

/**
 * MOCK. An invented election night for tests: 470 races with made-up candidates and made-up counts, the same every
 * time for one seed. Only tests import it. It includes one of each awkward case (see ODD below).
 */
export const HOUR = 3600;
/** Nov 3, 2026 at an hour Eastern; 24 is midnight into Nov 4. */
export const et = (hour: number, minute = 0): Epoch => Date.UTC(2026, 10, 3, hour + 5, minute) / 1000;

/** The races that carry an awkward case. */
export const ODD = {
  unopposed: ["FL-10", "FL-20", "AL-07", "MA-04", "TX-13"],
  ranked: ["AK-SEN", "AK-00", "ME-SEN", "ME-01", "ME-02"],
  /** Two candidates of one party. */
  sameParty: ["CA-12", "CA-34", "WA-09"],
  /** An independent in second place. */
  independent: "NE-SEN",
  /** Called for two candidates. */
  runoff: "GA-SEN",
  /** Called, withdrawn, then called for the other candidate. */
  withdrawn: "PA-07",
  /** Called as the polls closed, before any votes. */
  early: "WV-SEN",
  /** Tied at one snapshot. */
  tied: "IA-01",
  /** The count goes down once. */
  corrected: "NV-03",
  /** Our time, not the source's. */
  ourTime: "OH-01",
  /** No calling time or closing time known, and never called. */
  uncalled: "NY-17",
} as const;

const GIVEN = ["Avery", "Blake", "Casey", "Drew", "Ellis", "Finley", "Gray", "Harper", "Indigo", "Jules", "Kendall", "Logan", "Morgan", "Noel", "Parker", "Quinn", "Reese", "Sage", "Tatum", "Wren"];
const FAMILY = ["Alder", "Birch", "Cedar", "Dogwood", "Elmsley", "Fernhill", "Gorse", "Hazelton", "Ivey", "Juniper", "Larch", "Maplewood", "Oakes", "Pinero", "Rowan", "Sorrel", "Thorne", "Willows", "Yarrow", "Zinnia"];

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Five-minute frames until 6 AM, hourly until the last call. */
function buildFrames() {
  const frames: Epoch[] = [];
  for (let at = et(17, 30); at <= et(30); at += 300) frames.push(at);
  for (let at = et(31); at <= et(17 * 24); at += HOUR) frames.push(at);
  return frames;
}

/** The feed failed for everyone for 15 minutes, and for one race in five for 45 minutes after midnight. */
export const FEED_GAP: [Epoch, Epoch] = [et(23, 15), et(23, 30)];
export const PART_GAP: [Epoch, Epoch] = [et(25, 15), et(26)];

const SLOW = new Set(["CA", "AZ", "NV", "WA", "OR", "AK", "UT"]);
const PARTY_LABEL: Record<Party, string> = { D: "Democratic", R: "Republican", O: "Independent" };

export interface FixtureNight { night: ReplayNight; prices: ReplayPrices }

export function buildNight(seed = 2026): FixtureNight {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const frames = buildFrames();
  const calls: ReplayCall[] = [];
  const prices: ReplayPrices["contests"] = [];

  const contests = [...SENATE_RACE_CODES.map((state) => `${state}-SEN`), ...HOUSE_DISTRICT_CODES].map((code, number): ReplayContest => {
    const state = code.slice(0, 2);
    const senate = code.endsWith("-SEN");
    const closing = POLL_CLOSINGS.find((item) => item.state === state)!;
    const close = (closing.last ?? closing.close) / 1000;
    const firstClose = closing.close / 1000;
    const unopposed = (ODD.unopposed as readonly string[]).includes(code);
    const parties: Party[] = unopposed ? [pick(["D", "R"] as const)]
      : (ODD.sameParty as readonly string[]).includes(code) ? ["D", "D"]
        : code === ODD.independent ? ["R", "O"]
          : next() < 0.4 ? ["D", "R", "O"] : ["D", "R"];
    const candidates = parties.map((party, index): ReplayCandidate => ({
      id: `mock-${code}-${index}`, name: `${pick(GIVEN)} ${pick(FAMILY)}`, party, partyLabel: PARTY_LABEL[party],
    }));
    const finalTotal = Math.round(senate ? 400_000 + next() * 6_000_000 : 180_000 + next() * 220_000);
    // Half the races are lopsided, the rest within 20 points.
    const finalMargin = (next() < 0.5 ? 20 + next() * 40 : next() * 20) * (next() < 0.5 ? -1 : 1);
    const drift = (next() - 0.5) * 14;
    const others = parties.length > 2 ? 2 + next() * 4 : 0;
    const votesAt = (share: number) => {
      const total = Math.round(finalTotal * share);
      if (unopposed) return [total];
      const gap = finalMargin + drift * (1 - share) ** 1.5;
      const first = Math.round(total * ((100 - others + gap) / 200));
      const third = parties.length > 2 ? Math.round((total * others) / 100) : 0;
      return parties.length > 2 ? [first, total - first - third, third] : [first, total - first];
    };

    const gaps: Array<[Epoch, Epoch]> = [FEED_GAP, ...(number % 5 === 0 ? [PART_GAP] : [])].filter(([from]) => from > close);
    const slow = SLOW.has(state);
    const pace = (slow ? 4 : 1.2) + next() * (slow ? 4 : 2);
    const nightShare = slow ? 0.72 + next() * 0.15 : 0.95 + next() * 0.04;
    const points: number[][] = [];
    const startAt = firstClose + 600 + next() * 2400;
    let last = -1;
    frames.forEach((at, frame) => {
      if (at < startAt || last === finalTotal || gaps.some(([from, to]) => at > from && at < to)) return;
      // Not every race changes in every frame.
      if (points.length && next() > (at <= et(30) ? 0.45 : 0.06) && frame !== frames.length - 1) return;
      const hours = (at - startAt) / HOUR + 0.05;
      const share = at <= et(30) ? nightShare * (1 - Math.exp(-hours / pace)) : Math.min(1, nightShare + ((1 - nightShare) * (at - et(30))) / (et(17 * 24 - 24) - et(30)));
      const votes = votesAt(share);
      const total = votes.reduce((a, b) => a + b, 0);
      if (total <= last) return;
      last = total;
      points.push([frame, at - Math.floor(next() * 240), ...votes]);
    });
    if (code === ODD.tied) {
      const half = Math.round((points[10][2] + points[10][3]) / 2);
      points[10] = [points[10][0], points[10][1], half, half, ...points[10].slice(4)];
    }
    if (code === ODD.corrected) points[20] = [points[20][0], points[20][1], ...points[19].slice(2).map((count) => Math.round(count * 0.97))];

    const finalVotes = votesAt(1);
    const contestCode = code;
    if (code !== ODD.uncalled) {
      const winner = finalVotes.indexOf(Math.max(...finalVotes));
      const close20 = Math.abs(finalMargin) < 4;
      const at = code === ODD.early ? close + 60 : Math.round(close20 ? et(30) + next() * 8 * 24 * HOUR : close + 300 + next() * 5 * HOUR);
      const call = (index: number, time: Epoch, retractedAt: Epoch | null = null): ReplayCall => ({
        code: contestCode, kind: code === ODD.runoff ? "runoff" : "winner", candidateId: candidates[index].id, party: parties[index], at: time, sourceTime: code !== ODD.ourTime,
        calledBy: "civicAPI decision desk", retractedAt,
      });
      if (code === ODD.runoff) calls.push(call(0, et(26)), call(1, et(26, 20)));
      else if (code === ODD.withdrawn) calls.push(call(1 - winner, et(22, 10), et(23)), call(winner, et(28)));
      else calls.push(call(winner, at));
    }
    if (!unopposed && next() < 0.8) {
      const called = calls.find((item) => item.code === code)?.at ?? et(40);
      const favourite = parties[finalVotes.indexOf(Math.max(...finalVotes))];
      const hourly: Array<[Epoch, number | null, number | null]> = [];
      for (let at = et(17); at <= et(60); at += HOUR) {
        const sure = at >= called ? 0.98 : Math.min(0.95, 0.5 + Math.abs(finalMargin) / 60 + next() * 0.08);
        const d = favourite === "D" ? sure : 1 - sure;
        hourly.push([at, parties.includes("D") ? Math.round(d * 100) / 100 : null, parties.includes("R") ? Math.round((1.01 - d) * 100) / 100 : null]);
      }
      prices.push({ code, points: hourly });
    }
    return {
      code, contestId: `mock-contest-${code}`, office: senate ? "senate" : "house", state, district: senate ? null : code.slice(3),
      kind: unopposed ? "unopposed" : (ODD.ranked as readonly string[]).includes(code) ? "ranked-choice" : code === ODD.runoff ? "runoff" : "normal",
      pollsClose: code === ODD.uncalled ? null : close, candidates, points, gaps,
      final: { votes: finalVotes, total: finalVotes.reduce((a, b) => a + b, 0), certified: ["DE", "VT", "FL", "GA", "IA", "VA", "PA"].includes(state), asOf: et(20 * 24) },
    };
  });
  calls.sort((a, b) => a.at - b.at);
  return {
    night: { available: true, year: 2026, start: frames[0], firstClose: et(18), lastCall: calls[calls.length - 1].at, end: frames[frames.length - 1], frames, contests, calls },
    prices: { available: true, venue: "Kalshi", priceType: "last trade", contests: prices },
  };
}

/** What the API answers for one race: the same snapshots by their own times, and six invented counties. */
export function buildRace({ night, prices }: FixtureNight, code: string): ReplayRaceData {
  const contest = night.contests.find((item) => item.code === code);
  if (!contest) return { available: false, reason: "No such race." };
  const own = contest.points.map(([, asOf, ...votes]) => [asOf, asOf, ...votes]);
  const weights = [0.34, 0.24, 0.16, 0.12, 0.09, 0.05];
  const split = (votes: number[], weight: number) => votes.map((count) => Math.round(count * weight));
  return {
    available: true, contest: { ...contest, points: own }, calls: night.calls.filter((call) => call.code === code),
    prices: prices.contests.find((item) => item.code === code)?.points ?? [],
    counties: contest.office === "house" && contest.district === "00" ? [] : weights.map((weight, index) => {
      const votes = split(contest.final.votes, weight);
      return {
        fips: `99${String(index * 2 + 1).padStart(3, "0")}`, name: `Mock County ${index + 1}`, gaps: contest.gaps,
        points: own.filter((_, at) => at >= index).map(([time, asOf, ...counts]) => [time, asOf, ...split(counts, weight)]),
        final: { votes, total: votes.reduce((a, b) => a + b, 0) },
      };
    }),
  };
}

/** What the API answers for the count: one row per state, or per invented county of one state. */
export function buildCount({ night }: FixtureNight, office: "senate" | "house", state: string | null): CountData {
  const contests = night.contests.filter((item) => item.office === office && (!state || item.state === state));
  const states = [...new Set(contests.map((item) => item.state))].sort();
  const row = (place: string, name: string, group: ReplayContest[], weight = 1, late = 0): CountRow => {
    const finalTotal = Math.round(group.reduce((total, item) => total + item.final.total, 0) * weight);
    const gaps = group[0].gaps;
    const times = [...new Set(group.flatMap((item) => item.points.map(([frame]) => frame)))].sort((a, b) => a - b).slice(late);
    const points = times.map((frame): [Epoch, number, number, number] => {
      let total = 0, d = 0, r = 0;
      for (const item of group) {
        const point = [...item.points].reverse().find(([at]) => at <= frame);
        if (!point) continue;
        item.candidates.forEach(({ party }, index) => {
          total += point[index + 2];
          if (party === "D") d += point[index + 2];
          if (party === "R") r += point[index + 2];
        });
      }
      return [night.frames[frame], Math.round(total * weight), Math.round(d * weight), Math.round(r * weight)];
    });
    const margin = ([, total, d, r]: number[]) => ((d - r) / total) * 100;
    const reach = (share: number): Milestone => {
      const index = points.findIndex(([, total]) => total / finalTotal >= share);
      if (index < 0) return null;
      const at = points[index][0];
      const gap = gaps.find(([from, to]) => from >= (points[index - 1]?.[0] ?? 0) && to <= at);
      return gap ? { from: points[index - 1][0], to: at } : { at };
    };
    const atTen = points.find(([, total]) => total / finalTotal >= 0.1);
    const marginAt10 = atTen ? margin(atTen) : null;
    const finalMargin = margin(points[points.length - 1]);
    return {
      place, name, state: group[0].state, finalTotal, certified: group.every((item) => item.final.certified), pollsClose: group[0].pollsClose,
      p50: reach(0.5), p90: reach(0.9), p99: reach(0.99), marginAt10, finalMargin, shift: marginAt10 === null ? null : finalMargin - marginAt10,
      wentDown: points.some(([, total], index) => index > 0 && total < points[index - 1][1]), gaps, points,
    };
  };
  const rows = state
    ? contests.length ? [0.4, 0.3, 0.2, 0.1].map((weight, index) => row(`99${String(index * 2 + 1).padStart(3, "0")}`, `Mock County ${index + 1}`, contests, weight, index)) : []
    : states.map((code) => row(code, STATE_NAMES[code], contests.filter((item) => item.state === code)));
  return { available: true, office, state, rows };
}

export const mockMeta: V1Meta = {
  contractVersion: "1.2.0", generatedAt: "2026-12-20T12:00:00.000Z", limitations: [], isMockData: true,
  sources: [{ name: "Mock results feed", url: null, asOf: "2026-11-20T05:00:00.000Z", note: "invented for tests" }],
};
