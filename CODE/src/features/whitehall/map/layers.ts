import { censusMetricOption, formatCensusValue, quantileBreaks, type CensusMapData } from "@/features/election-monitor/censusMap";
import { stateFipsToPostal } from "@/features/election-monitor/map/fips";
import { isRedistricted } from "@/features/election-monitor/map/redistricting";
import { describeHolder, type SeatHolder } from "@/features/election-monitor/oddsMap";
import { datasetFor, decisiveRace, personName, presidentResult, raceResult, type AreaResult, type HouseYear, type PastMeta, type PresidentYear } from "@/features/election-monitor/pastResults";
import { HOUSE_DISTRICT_CODES, SENATE_RACE_CODES } from "@/features/simulator/midterms/races2026";
import { exposureBand, ordinal, type TariffExposure } from "@/features/war-room/costOfLiving/costOfLiving";
import type { Geography, Party, PlaceId, RaceCode, SourceNote } from "../api/types";
import { dateTimeEt, PARTY_NAMES, PARTY_PLURALS, percent, points, price } from "../format";
import { raceOf } from "./places";
import { toParty, type PriceReading, type RaceReading } from "./races";
import type { FillToken, LayerView, LegendItem, MapLayerId, PlaceStyle, PlaceText } from "./types";

/**
 * Each layer's rules, as plain functions from data to a colour and words for every place. The map only paints what
 * these return. Solid means settled; hatching only ever means not counted, not called or not stored; a tie never
 * takes a party's colour.
 */

type Name = (place: PlaceId) => string;
type RaceGeography = Exclude<Geography, "county">;

const FULL: Record<Party, FillToken> = { D: "dem", R: "rep", O: "oth" };
const STEPS: Record<Party, [FillToken, FillToken, FillToken]> = { D: ["d1", "d2", "d3"], R: ["r1", "r2", "r3"], O: ["oth", "oth", "oth"] };

const solid = (fill: FillToken): PlaceStyle => ({ fill, pattern: "solid" });
const hatched = (fill: FillToken): PlaceStyle => ({ fill, pattern: "hatch" });
export const WAITING: PlaceStyle = { fill: "zero", pattern: "waiting" };
export const OPEN: PlaceStyle = { fill: "paper", pattern: "open" };
export const NO_RACE: PlaceStyle = { fill: "paper", pattern: "none" };
export const MISSING: PlaceStyle = { fill: "paper", pattern: "missing" };
const DOTTED: PlaceStyle = { fill: "paper", pattern: "none", outline: "dotted" };

/** Under this many points, Flip watch calls a held seat close. */
export const CLOSE_POINTS = 3;

/* ---------------------------------- which layer can colour what ---------------------------------- */

/** Why a layer can't show a geography, or null when it can. */
export function layerGap(layer: MapLayerId, geography: Geography): string | null {
  if (layer === "tariff") return geography === "state" ? null : "Tariff exposure is scored by state: pick States.";
  if (geography !== "county" || layer === "past" || layer === "census") return null;
  return "Counties have no 2026 race of their own: pick States or Districts.";
}

/* ---------------------------------- shared words ---------------------------------- */

const office = (geography: RaceGeography) => (geography === "state" ? "Senate" : "House");
const NO_SENATE = "No Senate race in 2026";
const noRace = (place: PlaceId) => (place.startsWith("DC") ? "D.C. has no vote in Congress, so no seat is counted here" : NO_SENATE);

/** Every place with a 2026 race, with that race's code. */
export const racePlaces = (geography: RaceGeography): Array<[PlaceId, RaceCode]> =>
  geography === "state" ? SENATE_RACE_CODES.map((state) => [state, `${state}-SEN`]) : HOUSE_DISTRICT_CODES.map((code) => [code, code]);

const count = (styles: Map<PlaceId, PlaceStyle>, test: (style: PlaceStyle) => boolean) => [...styles.values()].filter(test).length;
const item = (label: string, style: PlaceStyle, and?: PlaceStyle): LegendItem => (and ? { label, style, and } : { label, style });
/** A legend entry for a state that should be rare, with how many places are in it. Left out when there are none. */
const ifAny = (label: string, style: PlaceStyle, found: number): LegendItem[] => (found > 0 ? [item(`${label} (${found})`, style)] : []);
const samePattern = (pattern: PlaceStyle["pattern"]) => (style: PlaceStyle) => style.pattern === pattern;
const is = (a: PlaceStyle) => (b: PlaceStyle) => a.fill === b.fill && a.pattern === b.pattern && a.outline === b.outline;

/** "Democratic win by 5.3 points, called". The same words for every party. */
export function raceLine(reading: RaceReading): string {
  switch (reading.stage) {
    case "called":
      if (reading.note === "unopposed") return `${PARTY_NAMES[reading.party!]} win, unopposed`;
      return `${PARTY_NAMES[reading.party!]} win${reading.lead === null ? "" : ` by ${points(reading.lead)} points`}, called`;
    case "leading":
      if (reading.note === "runoff") return "Runoff: no winner in the first round, and the top two advance";
      return `${PARTY_NAMES[reading.party!]} lead${reading.lead === null ? "" : ` of ${points(reading.lead)} points`}, not called`;
    case "tied": return "Tied, not called";
    case "waiting": return "Polls closed, no votes counted yet";
    case "open": return "Polls still open";
    case "missing": return "The source has no result for this race";
  }
}

export function resultStyle(reading: RaceReading): PlaceStyle {
  switch (reading.stage) {
    case "called": return solid(FULL[reading.party!]);
    // A runoff has no leader to colour: the first round only chose who is in it.
    case "leading": return hatched(reading.note === "runoff" ? "ink" : FULL[reading.party!]);
    case "tied": return hatched("ink");
    case "waiting": return WAITING;
    case "open": return OPEN;
    case "missing": return MISSING;
  }
}

/* ---------------------------------- Results ---------------------------------- */

export interface RaceLayerInput {
  geography: RaceGeography;
  readings: ReadonlyMap<RaceCode, RaceReading>;
  source: SourceNote;
  name: Name;
  /** Epoch seconds when a moment of the replay is shown. */
  moment?: number | null;
}
const NO_READING: RaceReading = { stage: "missing", party: null, runnerUp: null, lead: null, lines: [] };
const when = (moment: number | null | undefined, live: string) => (moment ? `at ${dateTimeEt(moment)}` : live);

/** The states every layer about the count can be in, and how many places are in each. */
function countLegend(styles: Map<PlaceId, PlaceStyle>, undecided: { tied: number; runoff: number }): LegendItem[] {
  return [
    ...ifAny("Tied", hatched("ink"), undecided.tied),
    ...ifAny("Runoff", hatched("ink"), undecided.runoff),
    ...ifAny("Polls closed, no votes yet", WAITING, count(styles, samePattern("waiting"))),
    ...ifAny("Polls open", OPEN, count(styles, samePattern("open"))),
    ...ifAny("No result from the source", MISSING, count(styles, samePattern("missing"))),
  ];
}

export function resultsView({ geography, readings, source, name, moment }: RaceLayerInput): LayerView {
  const styles = new Map<PlaceId, PlaceStyle>();
  const undecided = { tied: 0, runoff: 0 };
  for (const [place, code] of racePlaces(geography)) {
    const reading = readings.get(code) ?? NO_READING;
    styles.set(place, resultStyle(reading));
    if (reading.stage === "tied") undecided.tied++;
    else if (reading.stage === "leading" && reading.note === "runoff") undecided.runoff++;
  }
  return {
    heading: `${office(geography)} results ${when(moment, "for 2026")}: called or leading`,
    styles,
    fallback: NO_RACE,
    legend: [
      item("Called", solid("dem"), solid("rep")),
      item("Leading, not called", hatched("dem"), hatched("rep")),
      ...ifAny("Independent or other, called", solid("oth"), count(styles, is(solid("oth")))),
      ...ifAny("Independent or other, leading", hatched("oth"), count(styles, is(hatched("oth")))),
      ...countLegend(styles, undecided),
      ...(geography === "state" ? [item(NO_SENATE, NO_RACE)] : []),
    ],
    source,
    redrawn: geography === "district",
    describe: (place) => describeRace(place, name, (code) => {
      const reading = readings.get(code) ?? NO_READING;
      return [raceLine(reading), ...reading.lines];
    }),
  };
}

function describeRace(place: PlaceId, name: Name, lines: (code: RaceCode) => string[]): PlaceText {
  const code = raceOf(place);
  if (!code) return { title: name(place), lines: [noRace(place)] };
  return { title: code.endsWith("-SEN") ? `${name(place)} Senate` : name(place), ...(code.endsWith("-SEN") ? { tag: code } : {}), lines: lines(code) };
}

/* ---------------------------------- Market leader ---------------------------------- */

export const PRICE_STEPS = [0.75, 0.9];
const step = (value: number, breaks: readonly number[]) => breaks.filter((limit) => value >= limit).length;

export function priceStyle(reading: PriceReading | undefined): PlaceStyle {
  if (!reading || (!reading.party && !reading.tied)) return MISSING;
  return reading.party ? solid(STEPS[reading.party][step(reading.price, PRICE_STEPS)]) : solid("zero");
}

export function leaderView({ geography, prices, source, name, moment, asOf, note }: {
  geography: RaceGeography; prices: ReadonlyMap<RaceCode, PriceReading>; source: SourceNote; name: Name; moment?: number | null;
  /** Said in the heading when the prices are stored ones: "before the first polls closed". */
  asOf?: string;
  note?: string;
}): LayerView {
  const styles = new Map<PlaceId, PlaceStyle>();
  const tags = new Map<PlaceId, string>();
  for (const [place, code] of racePlaces(geography)) {
    const reading = prices.get(code);
    styles.set(place, priceStyle(reading));
    if (reading) tags.set(place, price(reading.price));
  }
  return {
    heading: `${office(geography)} market price leader ${when(moment, asOf ?? "now")}. Prices, not forecasts`,
    styles,
    fallback: NO_RACE,
    legend: [
      item("90¢ or more", solid("d3"), solid("r3")),
      item("75 to 90¢", solid("d2"), solid("r2")),
      item("Under 75¢", solid("d1"), solid("r1")),
      ...ifAny("Independent or other", solid("oth"), count(styles, is(solid("oth")))),
      ...ifAny("Same price", solid("zero"), count(styles, is(solid("zero")))),
      ...ifAny("No market, or no price", MISSING, count(styles, samePattern("missing"))),
      ...(geography === "state" ? [item(NO_SENATE, NO_RACE)] : []),
    ],
    source,
    ...(note ? { notes: [note] } : {}),
    redrawn: geography === "district",
    ...(geography === "state" ? { tags } : {}),
    describe: (place) => describeRace(place, name, (code) => {
      const reading = prices.get(code);
      if (!reading) return ["No market, or no price"];
      const leader = reading.party ? `Market price favors ${reading.party === "O" ? "another candidate" : PARTY_PLURALS[reading.party]} at ${price(reading.price)}`
        : reading.tied ? `The top two prices are the same, ${price(reading.price)}` : "One side's price alone does not name a leader";
      return [leader, reading.line, ...(reading.at === null ? [] : [`Kalshi, ${dateTimeEt(reading.at)}`])];
    }),
  };
}

/* ---------------------------------- Seat holder ---------------------------------- */

/** An open or vacant seat takes the party's pale step. */
export const holderStyle = (holder: SeatHolder | undefined): PlaceStyle =>
  !holder ? MISSING : solid(holder.retiring || holder.vacant ? STEPS[toParty(holder.party)][0] : FULL[toParty(holder.party)]);

/** `holders` is keyed by place: "PA" for the Senate seat on the 2026 ballot, "PA-07" for the House. */
export function holderView({ geography, holders, source, name }: { geography: RaceGeography; holders: ReadonlyMap<PlaceId, SeatHolder>; source: SourceNote; name: Name }): LayerView {
  const styles = new Map<PlaceId, PlaceStyle>(racePlaces(geography).map(([place]) => [place, holderStyle(holders.get(place))]));
  return {
    heading: `Who held the ${geography === "state" ? "Senate seats on the ballot" : "House seats"} before Nov 3`,
    styles,
    fallback: NO_RACE,
    legend: [
      item(geography === "state" ? "Held, senator running" : "Held", solid("dem"), solid("rep")),
      item(geography === "state" ? "Open seat: senator not running" : "Vacant, by the party that last held it", solid("d1"), solid("r1")),
      ...ifAny("Independent", solid("oth"), count(styles, is(solid("oth")))),
      ...ifAny("Holder not known", MISSING, count(styles, samePattern("missing"))),
      ...(geography === "state" ? [item(NO_SENATE, NO_RACE)] : []),
    ],
    source,
    describe: (place) => describeRace(place, name, () => {
      const holder = holders.get(place);
      return [holder ? describeHolder(holder) : "Holder not known"];
    }),
  };
}

/* ---------------------------------- Flip watch ---------------------------------- */

export type FlipState = "flipped" | "flipping" | "held" | "holding" | "not-compared" | "unknown-holder" | "undecided";
/** What the result so far means for the seat. */
export function flipState(place: PlaceId, reading: RaceReading, holder: SeatHolder | undefined): FlipState {
  if (place.includes("-") && isRedistricted(place.slice(0, 2))) return "not-compared";
  if (!holder) return "unknown-holder";
  if (!reading.party || reading.note === "runoff") return "undecided";
  if (reading.party === toParty(holder.party)) return reading.stage === "called" ? "held" : "holding";
  return reading.stage === "called" ? "flipped" : "flipping";
}

/** Held, with the other party within three points. A lead over someone of the same party is not a close call. */
const isClose = (reading: RaceReading) => reading.lead !== null && reading.lead < CLOSE_POINTS && reading.runnerUp !== reading.party;

export function flipStyle(state: FlipState, reading: RaceReading): PlaceStyle {
  switch (state) {
    case "not-compared": return DOTTED;
    case "unknown-holder": return MISSING;
    case "undecided": return resultStyle(reading);
    case "flipped": return solid(FULL[reading.party!]);
    case "flipping": return hatched(FULL[reading.party!]);
    default: return { ...(state === "held" ? solid("zero") : hatched("q4")), ...(isClose(reading) ? { outline: "ink" as const } : {}) };
  }
}

export function flipView({ geography, readings, source, name, moment, holders }: RaceLayerInput & { holders: ReadonlyMap<PlaceId, SeatHolder> }): LayerView {
  const styles = new Map<PlaceId, PlaceStyle>();
  const undecided = { tied: 0, runoff: 0 };
  const counts: Record<FlipState, number> = { flipped: 0, flipping: 0, held: 0, holding: 0, "not-compared": 0, "unknown-holder": 0, undecided: 0 };
  for (const [place, code] of racePlaces(geography)) {
    const reading = readings.get(code) ?? NO_READING;
    const state = flipState(place, reading, holders.get(place));
    counts[state]++;
    if (state === "undecided") {
      if (reading.stage === "tied") undecided.tied++;
      else if (reading.note === "runoff") undecided.runoff++;
    }
    styles.set(place, flipStyle(state, reading));
  }
  const unknown = counts["unknown-holder"];
  return {
    heading: `${office(geography)} flip watch ${when(moment, "for 2026")}: the result against who held the seat`,
    styles,
    fallback: NO_RACE,
    legend: [
      item(`Flipped, called (${counts.flipped})`, solid("dem"), solid("rep")),
      item(`Other party leads, not called (${counts.flipping})`, hatched("dem"), hatched("rep")),
      item(`Held (${counts.held})`, solid("zero")),
      ...ifAny("Holder's party leads, not called", hatched("q4"), counts.holding),
      ...ifAny(`Of those, by under ${CLOSE_POINTS} points`, { ...solid("zero"), outline: "ink" }, count(styles, (style) => style.outline === "ink")),
      ...ifAny("Redrawn district, not compared", DOTTED, counts["not-compared"]),
      ...ifAny("Independent or other", solid("oth"), count(styles, (style) => style.fill === "oth")),
      ...ifAny("Holder not known", MISSING, unknown),
      ...countLegend(styles, undecided).filter((entry) => !(unknown > 0 && entry.style.pattern === "missing")),
      ...(geography === "state" ? [item(NO_SENATE, NO_RACE)] : []),
    ],
    source,
    redrawn: geography === "district",
    describe: (place) => describeRace(place, name, (code) => {
      const reading = readings.get(code) ?? NO_READING;
      const holder = holders.get(place);
      const state = flipState(place, reading, holder);
      const party = reading.party ? PARTY_NAMES[reading.party] : "";
      const verdict: Record<FlipState, string> = {
        flipped: `Flipped: ${party} win in a seat the other party held`,
        flipping: `${party} lead in a seat the other party held, not called`,
        held: "Held by the same party",
        holding: "The holder's party leads, not called",
        "not-compared": "The state drew new districts for 2026, so this seat is not compared",
        "unknown-holder": "Holder not known, so not compared",
        undecided: raceLine(reading),
      };
      return [verdict[state], ...(holder && state !== "not-compared" ? [describeHolder(holder)] : []), ...(state === "undecided" ? [] : [raceLine(reading)]), ...reading.lines.slice(0, 1)];
    }),
  };
}

/* ---------------------------------- Past results ---------------------------------- */

const MARGIN_STEPS = [5, 15];

export function pastStyle(result: AreaResult): PlaceStyle {
  if (result.status === "unopposed") return WAITING;
  if (result.status !== "ok") return MISSING;
  return result.margin === 0 ? solid("zero") : solid(STEPS[toParty(result.winner!.party)][step(result.margin!, MARGIN_STEPS)]);
}

export function pastView({ geography, data, meta, name, stateOf }: {
  geography: Geography; data: PresidentYear | HouseYear; meta: PastMeta; name: Name; stateOf: (place: PlaceId) => string | null;
}): LayerView {
  const { year } = data;
  const results = new Map<PlaceId, AreaResult>(
    data.office === "house"
      ? HOUSE_DISTRICT_CODES.map((code) => [code, raceResult(decisiveRace(data.districts[code]))])
      : geography === "county"
        ? Object.entries(data.counties ?? {}).map(([fips, votes]) => [fips, presidentResult(votes, data.candidates)])
        : Object.entries(data.states).map(([code, entry]) => [code, presidentResult(entry.votes, data.candidates)]),
  );
  const styles = new Map([...results].map(([place, result]) => [place, pastStyle(result)] as const));
  const office = datasetFor(meta.offices[data.office], year);
  const what = data.office === "house" ? `${year} House result by district` : `${year} presidential result by ${geography}`;
  return {
    heading: what,
    styles,
    fallback: MISSING,
    legend: [
      item("Won by under 5 points", solid("d1"), solid("r1")),
      item("5 to 15", solid("d2"), solid("r2")),
      item("15 or more", solid("d3"), solid("r3")),
      ...ifAny("Independent or other", solid("oth"), count(styles, is(solid("oth")))),
      ...ifAny("Tied", solid("zero"), count(styles, is(solid("zero")))),
      ...ifAny("Won unopposed, no vote count", WAITING, count(styles, samePattern("waiting"))),
      ...(geography === "state" ? [] : [item("Not reported", MISSING)]),
    ],
    source: { name: `MIT Election Data and Science Lab, ${office.dataset}`, url: office.doi, asOf: "generatedAt" in office ? office.generatedAt : meta.generatedAt, note: "past results, not 2026" },
    describe: (place) => {
      const result = results.get(place);
      const title = name(place);
      if (place.startsWith("DC-")) return { title, lines: ["D.C. has no vote in Congress, so no seat is counted here"] };
      if (!result || result.status === "not_reported" || result.status === "no_race") {
        const note = geography === "county" ? meta.countyNotes[stateOf(place) ?? ""] : null;
        return { title, lines: [`No ${year} result for this ${geography}`, ...(note ? [note] : [])] };
      }
      const { winner, runnerUp, margin } = result;
      if (result.status === "unopposed") return { title, lines: [`${year}: ${personName(winner!.name)} (${winner!.party}) won unopposed`, "No vote count reported"] };
      const note = data.office === "president" && geography === "state" ? meta.stateNotes?.[`president|${year}|${place}`] : null;
      const side = (person: { name: string; party: string; pct: number | null }) => `${personName(person.name)} (${person.party}) ${percent(person.pct)}`;
      return {
        title,
        lines: [
          margin === 0 ? `${year}: tied` : `${year}: ${PARTY_NAMES[toParty(winner!.party)]} win by ${points(margin!)} points`,
          (result.tied ?? [winner!, ...(runnerUp ? [runnerUp] : [])]).map(side).join(", "),
          ...(result.race?.stage === "RUNOFF" ? ["Decided in a runoff"] : []),
          ...(note ? [note] : []),
        ],
      };
    },
  };
}

/* ---------------------------------- Census ---------------------------------- */

const POSTAL = new Set(Object.values(stateFipsToPostal));
const SCALE: FillToken[] = ["q1", "q2", "q3", "q4", "q5"];

export function censusView({ geography, data, name }: { geography: Geography; data: CensusMapData; name: Name }): LayerView {
  const { kind, key } = data.metric;
  const label = censusMetricOption(key).label;
  // Puerto Rico has figures but no shape here, so it must not stretch the scale.
  const onMap = (place: PlaceId) => (geography === "county" ? place.slice(0, 2) in stateFipsToPostal : POSTAL.has(place.slice(0, 2)));
  const known = Object.entries(data.values).filter((entry): entry is [string, number] => entry[1] !== null && onMap(entry[0]));
  const breaks = quantileBreaks(known.map(([, value]) => value), SCALE.length);
  const show = (value: number) => formatCensusValue(kind, value, true);
  const values = known.map(([, value]) => value);
  const edges = values.length ? [values.reduce((a, b) => Math.min(a, b)), ...breaks, values.reduce((a, b) => Math.max(a, b))] : [];
  return {
    heading: `${label} by ${geography}`,
    styles: new Map(known.map(([place, value]) => [place, solid(SCALE[step(value, breaks)])])),
    fallback: MISSING,
    legend: [
      ...edges.slice(0, -1).map((low, index) => item(`${show(low)} to ${show(edges[index + 1])}`, solid(SCALE[index]))),
      ...(geography === "county" ? [item("No figure", MISSING)] : []),
    ],
    source: { name: `U.S. Census Bureau, ${data.source.dataset}`, url: "https://www.census.gov/programs-surveys/acs", asOf: data.source.fetchedAt, note: "about the same number of places in each shade" },
    describe: (place) => {
      const value = data.values[place];
      if (value === null || value === undefined) return { title: name(place), lines: [`${label}: no figure`] };
      return {
        title: name(place),
        lines: [
          `${label}: ${formatCensusValue(kind, value)}`,
          ...(data.lowReliability.includes(place) ? ["A small sample, so the true figure could be well above or below this"] : []),
          ...(data.nation === null ? [] : [`United States: ${formatCensusValue(kind, data.nation)}`]),
        ],
      };
    },
  };
}

/* ---------------------------------- Tariff exposure ---------------------------------- */

/** Exposure in green, so it can't be read as a party's colour or as gray "no data". */
const GREENS: FillToken[] = ["g1", "g2", "g3", "g4", "g5"];

export function tariffView({ data, name }: { data: TariffExposure; name: Name }): LayerView {
  const scores = new Map(data.states.map((state) => [state.state, state]));
  const scored = data.states.filter((state) => state.score !== null).length;
  const styles = new Map(data.states.map((state) => [state.state, state.score === null ? MISSING : solid(GREENS[exposureBand(state.score)])]));
  // The diesel period ends with the newest week in the score.
  const newest = Object.values(data.periods).flatMap((period) => period?.match(/\d{4}-\d{2}-\d{2}/g) ?? []).sort().at(-1) ?? null;
  return {
    heading: "Tariff exposure score by state",
    styles,
    fallback: MISSING,
    legend: [...GREENS.map((fill, index) => item(`${index * 20} to ${index * 20 + 20}`, solid(fill))), ...ifAny("Not scored", MISSING, count(styles, samePattern("missing")))],
    source: {
      name: "Census Bureau (imports), BEA (GDP), BLS via FRED (manufacturing jobs), EIA (diesel)", url: null,
      asOf: newest,
      note: `${newest ? "its newest figure; " : ""}how much a state relies on trade and freight, not what tariffs have cost it`,
    },
    describe: (place) => {
      const state = scores.get(place);
      if (!state || state.score === null) return { title: name(place), lines: ["Not scored"] };
      return {
        title: name(place),
        lines: [
          `Exposure score ${Math.round(state.score)} of 100${state.rank === null ? "" : `, ranked ${ordinal(state.rank)} of ${scored}, most exposed first`}`,
          ...data.method.parts.flatMap((part) => {
            const value = state.parts[part.key];
            return value ? [`${part.label}: ${value.value.toFixed(1)}${part.unit.startsWith("%") ? "" : " "}${part.unit}`] : [];
          }),
        ],
      };
    },
  };
}
