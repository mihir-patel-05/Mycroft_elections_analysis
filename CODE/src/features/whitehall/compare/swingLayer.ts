import type { CompareData, CompareRow, ElectionInfo, Geography, SourceNote } from "../api/types";
import { margin, swing } from "../format";
import type { ExtraLayer, FillToken, LayerView, LegendItem, PlaceStyle } from "../map/types";
import { type GeographyChoice, placesText } from "./pairs";
import { SWING_LAYER } from "./params";
import { directionOf, LEFT_OUT, LEFT_OUT_ORDER, type LeftOutStatus, settled } from "./rows";

/** The Swing layer (F-11) for the shared map. Pure: the map draws what this returns. */

/** Points either way. Under the first is "under 1 point"; the steps are the same for both parties. */
const STEPS = [1, 3, 6] as const;
const SIDES = [{ prefix: "d", party: "Democrats" }, { prefix: "r", party: "Republicans" }] as const;

export function swingFill(value: number): FillToken {
  const size = Math.abs(value);
  if (size < STEPS[0]) return "zero";
  const step = size < STEPS[1] ? 1 : size < STEPS[2] ? 2 : 3;
  return `${value > 0 ? "d" : "r"}${step}` as FillToken;
}

/** Patterns, so "can't be compared" never looks like "no change". */
const LEFT_OUT_STYLE: Record<LeftOutStatus, PlaceStyle> = {
  redrawn: { fill: "ink", pattern: "hatch" },
  "boundaries-changed": { fill: "ink", pattern: "hatch" },
  unopposed: { fill: "zero", pattern: "waiting" },
  "no-contest": { fill: "paper", pattern: "none" },
  "no-result": { fill: "paper", pattern: "missing" },
};
const PLAIN: PlaceStyle = { fill: "paper", pattern: "none" };

export const placeStyle = (row: CompareRow): PlaceStyle =>
  row.status === "compared" && row.swing !== null ? { fill: swingFill(row.swing), pattern: "solid" } : LEFT_OUT_STYLE[row.status as LeftOutStatus];

const stepLabel = (step: number) => (step === STEPS.length ? `${STEPS[step - 1]} or more` : `${STEPS[step - 1]} to ${STEPS[step]}`);
/** One ordered scale, from the largest move one way to the largest move the other. */
const SCALE: LegendItem[] = [
  ...[3, 2, 1].map((step) => ({ label: `${stepLabel(step)} toward Republicans`, style: { fill: `r${step}` as FillToken, pattern: "solid" as const } })),
  { label: "Under 1 point either way", style: { fill: "zero", pattern: "solid" } },
  ...[1, 2, 3].map((step) => ({ label: `${stepLabel(step)} toward Democrats`, style: { fill: `d${step}` as FillToken, pattern: "solid" as const } })),
];

/** The scale, then each reason that occurs. Reasons drawn the same way share one entry. */
function legend(rows: CompareRow[], outside: boolean): LegendItem[] {
  const present = new Set(rows.map((row) => row.status));
  const extra: LegendItem[] = [];
  const add = (label: string, style: PlaceStyle) => {
    const same = extra.find((item) => item.style.fill === style.fill && item.style.pattern === style.pattern);
    if (same) same.label += ` or ${label.toLowerCase()}`;
    else extra.push({ label, style });
  };
  for (const status of LEFT_OUT_ORDER) if (present.has(status)) add(LEFT_OUT[status].label, LEFT_OUT_STYLE[status]);
  if (outside) add("Outside your filters", PLAIN);
  return [...SCALE, ...extra];
}

/** The map takes one source, so two different ones are named together, with the older of their two times. */
export function bothSources(from: ElectionInfo, to: ElectionInfo): SourceNote {
  if (from.source.name === to.source.name && from.source.asOf === to.source.asOf) return to.source;
  const times = [from.source.asOf, to.source.asOf].filter((time): time is string => time !== null).sort();
  return { name: `${from.source.name} (${from.label}); ${to.source.name} (${to.label})`, url: null, asOf: times[0] ?? null };
}

function describeRow(data: CompareData, row: CompareRow, inside: boolean) {
  const title = data.geography === "county" ? `${row.name}, ${row.state}` : row.name;
  const margins = `${data.from.label}: ${margin(row.marginFrom)}. ${data.to.label}: ${margin(row.marginTo)}.`;
  const lines = directionOf(row) === "none"
    ? [`No swing: ${LEFT_OUT[row.status as LeftOutStatus].why}.`, ...(row.marginFrom !== null || row.marginTo !== null ? [margins] : [])]
    : [swing(settled(row.swing!)), margins, ...(row.provisional ? ["Provisional: not certified yet."] : [])];
  return { title, lines: inside ? lines : [...lines, "Outside your filters."] };
}

function swingView(data: CompareData, shown: CompareRow[]): LayerView {
  const all = new Map(data.rows.map((row) => [row.place, row]));
  const inside = new Set(shown.map((row) => row.place));
  const notes: string[] = [];
  if (data.differentOffices) notes.push("Different offices: part of the change is about the candidates.");
  if (shown.length < data.rows.length) notes.push(`Showing ${shown.length.toLocaleString("en-US")} of ${placesText(data.geography, data.rows.length)}.`);
  return {
    heading: `Swing, ${data.from.label} to ${data.to.label}`,
    styles: new Map(shown.map((row) => [row.place, placeStyle(row)])),
    fallback: PLAIN,
    legend: legend(shown, shown.length < data.rows.length),
    source: bothSources(data.from, data.to),
    notes,
    describe: (place) => {
      const row = all.get(place);
      return row ? describeRow(data, row, inside.has(place)) : { title: place, lines: ["Not in this comparison."] };
    },
  };
}

/** Stands in while a comparison loads, so the map stays up and its switches stay enabled. */
export function loadingLayer(from: ElectionInfo, to: ElectionInfo, choices: GeographyChoice[]): ExtraLayer {
  const loading: LayerView = {
    heading: `Swing, ${from.label} to ${to.label}`, styles: new Map(), fallback: { fill: "paper", pattern: "missing" },
    legend: [{ label: "Loading", style: { fill: "paper", pattern: "missing" } }], source: bothSources(from, to),
    describe: (place) => ({ title: place, lines: ["Loading this comparison."] }),
  };
  const views = Object.fromEntries(choices.filter((choice) => choice.available).map((choice) => [choice.geography, loading]));
  const reasons = choices.flatMap((choice) => choice.reason ?? []);
  return { id: SWING_LAYER, label: "Swing", views, ...(reasons.length ? { unavailable: reasons.join(" ") } : {}) };
}

/** `shown` is the rows that pass the filters; the rest of the map is left plain. */
export function buildSwingLayer(data: CompareData, shown: CompareRow[], choices: GeographyChoice[]): ExtraLayer {
  const layer = loadingLayer(data.from, data.to, choices);
  return { ...layer, views: { ...layer.views, [data.geography]: swingView(data, shown) } };
}
