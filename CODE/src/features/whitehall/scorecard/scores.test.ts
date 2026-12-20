import { describe, expect, it } from "vitest";
import { mockScorecard } from "./fixture";
import { asOfText, brierText, calibrationDots, cents, errorText, favoured, finalMargin, markLevel, matches, oneRaceMoves, outcomeOf, shareText, signalOf, signalValue, sortRaces, sourceTime, ticksFrom, unexplained, type Race } from "./scores";

const card = markLevel(mockScorecard());
const all = { office: null, state: null, result: null, text: "" } as const;
const count = (filters: Partial<Parameters<typeof matches>[1]>) => card.races.filter((race) => matches(race, { ...all, ...filters })).length;

describe("the fixture", () => {
  it("has all 470 races and scores that add up", () => {
    expect(card.races).toHaveLength(470);
    expect(card.signals.map(unexplained)).toEqual([0, 0]);
    expect(card.signals.map((signal) => signal.provisional + signal.certified)).toEqual(card.signals.map((signal) => signal.scored));
  });
});

describe("wording", () => {
  it("is the same for both parties", () => {
    expect(signalValue("market price", 0.81, "R")).toBe("81¢");
    expect(favoured("market price", 0.81, "D")).toBe("Democratic, 81¢");
    expect(favoured("market price", 0.81, "R")).toBe("Republican, 81¢");
    expect(favoured("poll average", 5.4, "D")).toBe("Democratic, D+5.4");
    expect(favoured("poll average", 5.4, "R")).toBe("Republican, R+5.4");
  });
  it("gives an independent's lead its own words", () => expect(signalValue("poll average", 2.1, "O")).toBe("Other +2.1"));
  it("gives a tie to neither party", () => {
    expect(signalValue("poll average", 0, null)).toBe("Tie");
    expect(signalValue("market price", 0.5, null)).toBe("50¢");
  });
  it("reads a day as that day, not as the evening before", () => {
    expect(asOfText("2026-11-02")).toBe("Nov 2, 2026");
    expect(sourceTime({ name: "x", url: null, asOf: "2026-11-02" })).toBe("newest poll ended Nov 2, 2026");
    expect(sourceTime({ name: "x", url: null, asOf: "2026-11-03T23:00:00Z" })).toBe("as of Nov 3, 6:00 PM ET");
    expect(sourceTime({ name: "x", url: null, asOf: null })).toBe("time not known");
  });
  it("gives each error its unit", () => {
    expect(errorText("market price", 0.6561)).toBe("0.656");
    expect(errorText("poll average", 6.3)).toBe("6.3 pts");
  });
  it("never rounds a price to certain, or an error to none", () => {
    expect([cents(0.996), cents(0.994), cents(0.004), cents(0.5)]).toEqual([">99¢", "99¢", "<1¢", "50¢"]);
    expect([brierText(0.0001), brierText(0), brierText(0.071)]).toEqual(["<0.001", "0.000", "0.071"]);
  });
  it("does not pass the two-party margin off as an independent's", () => {
    expect(finalMargin({ winner: "R", margin: -2.2 })).toBe("R+2.2");
    expect(finalMargin({ winner: "O", margin: -2.2 })).toBe("R+2.2 between the two parties");
    expect(finalMargin({ winner: "D", margin: null })).toBe("No margin");
  });
  it("has no percentage of nothing", () => {
    expect(shareText({ right: 0, of: 0 })).toBe("–");
    expect(shareText({ right: 0, of: 4 })).toBe("0.0%");
    expect(oneRaceMoves(0)).toBeNull();
    expect(oneRaceMoves(50)).toBe(2);
  });
});

describe("filters", () => {
  it("keeps every race with no filter", () => expect(count({})).toBe(470));
  it("splits by office", () => expect([count({ office: "senate" }), count({ office: "house" })]).toEqual([35, 435]));
  it("splits each signal into right, wrong, level and not scored", () => {
    for (const { id, scored, calledRight } of card.signals) {
      const level = id === "kalshi-price" ? 1 : 0;
      expect(count({ result: `${id}:right` })).toBe(calledRight.right);
      expect(count({ result: `${id}:level` })).toBe(level);
      expect(count({ result: `${id}:wrong` })).toBe(scored - calledRight.right - level);
      expect(count({ result: `${id}:none` })).toBe(470 - scored);
    }
  });
  it("splits by certification", () => expect(count({ result: "certified" }) + count({ result: "provisional" })).toBe(470));
  it("finds a race by state name, code or winner", () => {
    expect(count({ text: "new hampshire" })).toBe(3);
    expect(count({ text: " ak-al " })).toBe(1);
    expect(count({ text: "candidate pa-07" })).toBe(1);
    expect(count({ text: "nobody" })).toBe(0);
  });
});

describe("sorting", () => {
  const codes = (races: Race[]) => races.map((race) => race.code);
  it("starts in alphabetical order", () => expect(codes(sortRaces(card.races, { key: "race", descending: false }))).toEqual([...codes(card.races)].sort()));
  it.each([false, true])("keeps races with no value at the end (descending %s)", (descending) => {
    const sorted = sortRaces(card.races, { key: "poll-average.error", descending });
    const scored = card.signals[1].scored;
    expect(sorted.slice(0, scored).every((race) => signalOf(race, "poll-average"))).toBe(true);
    expect(sorted.slice(scored).some((race) => signalOf(race, "poll-average"))).toBe(false);
  });
  it("puts the closest races first, whoever won them", () => {
    const sorted = sortRaces(card.races, { key: "margin", descending: false }).filter((race) => race.margin !== null);
    expect(sorted.every((race, index) => index === 0 || Math.abs(race.margin!) >= Math.abs(sorted[index - 1].margin!))).toBe(true);
    expect(new Set(sorted.slice(0, 20).map((race) => race.winner)).size).toBeGreaterThan(1);
  });
});

describe("calibration", () => {
  const bin = (from: number, meanPrice: number, wonShare: number, races: number) => ({ from, to: from + 0.1, meanPrice, wonShare, races });
  it("puts a perfect match on the line", () => {
    const { lowPrice, lowShare, dots } = calibrationDots([bin(0.7, 0.75, 0.75, 40)]);
    expect([lowPrice, lowShare]).toEqual([0.5, 0.5]);
    expect(dots[0].x).toBeCloseTo(0.5);
    expect(dots[0].y).toBeCloseTo(dots[0].match);
  });
  it("makes room for a band that won less often, and for a favourite under 50¢", () => {
    const { lowPrice, lowShare, dots } = calibrationDots([bin(0.45, 0.47, 0, 1), bin(0.5, 0.52, 0.6, 5)]);
    expect([lowPrice, lowShare]).toEqual([0.4, 0]);
    expect(dots.every((dot) => [dot.x, dot.y, dot.match].every((value) => value >= 0 && value <= 1))).toBe(true);
    expect(ticksFrom(0.4)[0]).toBe(0.4);
  });
  it("gives the count that won, and flags small bands", () => {
    expect(calibrationDots([bin(0.6, 0.65, 12 / 19, 19)]).dots[0]).toMatchObject({ won: 12, few: true });
    expect(calibrationDots([bin(0.6, 0.65, 0.6, 20)]).dots[0].few).toBe(false);
  });
});

describe("level signals", () => {
  const said = (code: string) => outcomeOf(signalOf(card.races.find((race) => race.code === code)!, "kalshi-price"));
  it("are told apart from an independent who was favoured and lost", () => {
    const answer = mockScorecard();
    const races = answer.races.map((race) => (race.code === "SD-SEN" ? { ...race, signals: [{ signal: "kalshi-price" as const, value: 0.5, favours: "O" as const, asOf: answer.cutoff, right: false, error: 0.25 }] } : race));
    const misses = [...answer.misses, { code: "SD-SEN", signal: "kalshi-price" as const, value: 0.5, favoured: "O" as const, winner: "R" as const, margin: null }];
    const marked = markLevel({ ...answer, races, misses });
    const favours = (code: string) => marked.races.find((race) => race.code === code)!.signals[0].favours;
    expect([favours("SD-SEN"), favours("OH-09")]).toEqual(["O", null]);
  });
  it("have their own outcome", () => expect(said("OH-09")).toBe("level"));
});
