import type { SourceNote } from "../api/types";
import { stateName } from "../map/places";
import type { ExtraLayer, LayerView, PlaceStyle } from "../map/types";
import type { StateCertification, StateStanding } from "./certification";

/** The Certification layer for the shared map: one colour per state, by state only. Pure. */

export const CERT_LAYER = "certification";

const STYLE: Record<StateStanding, PlaceStyle> = {
  certified: { fill: "ink", pattern: "solid" },
  awaiting: { fill: "paper", pattern: "none", outline: "ink" },
  open: { fill: "zero", pattern: "waiting" },
};
const LABEL: Record<StateStanding, string> = {
  certified: "Every federal race certified",
  awaiting: "Counting finished, not certified yet",
  open: "A race not settled",
};
const dayOf = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

function describe(row: StateCertification | undefined, place: string) {
  if (!row) return { title: stateName(place), lines: ["No federal race here in 2026."] };
  const lines = [`${row.certified} of ${row.races} federal ${row.races === 1 ? "race" : "races"} certified.`];
  if (row.open.length) lines.push(`Not settled: ${row.open.join(", ")}.`);
  lines.push(row.deadline ? `Deadline to certify: ${dayOf(row.deadline.date)}.` : "Deadline to certify: not recorded.");
  return { title: stateName(row.state), lines };
}

export function buildCertLayer(states: StateCertification[], source: SourceNote): ExtraLayer {
  const rows = new Map(states.map((row) => [row.state, row]));
  const present = new Set(states.map((row) => row.standing));
  const recorded = states.some((row) => row.certified > 0);
  const view: LayerView = {
    heading: recorded ? "Certification by state" : "Certification by state: no certifications recorded yet",
    styles: new Map(states.map((row) => [row.state, STYLE[row.standing]])),
    fallback: { fill: "paper", pattern: "none" },
    legend: (["certified", "awaiting", "open"] as StateStanding[]).filter((standing) => present.has(standing)).map((standing) => ({ label: LABEL[standing], style: STYLE[standing] })),
    source,
    describe: (place) => describe(rows.get(place), place),
  };
  return { id: CERT_LAYER, label: "Certification", views: { state: view }, unavailable: "Certification is recorded by state, so this layer has states only." };
}
