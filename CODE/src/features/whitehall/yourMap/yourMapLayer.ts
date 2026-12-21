import type { Outcome } from "@/features/simulator/model";
import { stateName } from "../map/places";
import type { ExtraLayer, LayerView, PlaceStyle } from "../map/types";
import { SENATE_SEAT_NOTES, SENATE_SEATS_2028 } from "../seats2028";
import type { SourceNote } from "../api/types";
import type { Brush } from "./brushes";
import { callOf, isDistrict, isNomination, type Mode, UNITS, unitName, unitVotes, type YourMap } from "./picks";

/** The viewer's picks as a layer for the shared map, and the same facts in words for the grid of buttons. Pure. */

export const YOUR_MAP_LAYER = "yours";
export const NOT_FILLED: PlaceStyle = { fill: "paper", pattern: "missing" };
const NO_SEAT: PlaceStyle = { fill: "paper", pattern: "none" };

export const HEADINGS: Record<Mode, string> = {
  dem: "Your 2028 Democratic nomination map",
  rep: "Your 2028 Republican nomination map",
  president: "Your 2028 presidential map",
  senate: "Your 2028 Senate map",
};
const votesText = (votes: number) => `${votes} electoral ${votes === 1 ? "vote" : "votes"}`;

/** The brush a unit is painted with, following its state for a district not called on its own. */
export function brushOf(map: YourMap, mode: Mode, unit: string, brushes: Brush[]): Brush | undefined {
  const pick = mode === "president" ? callOf(map.president as Record<string, Outcome>, unit) : map[mode][unit];
  return brushes.find((brush) => brush.id === pick);
}

/** "Ohio, 17 electoral votes: Jane Doe". Everything the colour says, for a screen reader and a tooltip. */
export function unitWords(map: YourMap, mode: Mode, unit: string, brushes: Brush[]) {
  const brush = brushOf(map, mode, unit, brushes);
  const follows = isDistrict(unit) && brush && !map.president[unit];
  const seat = mode === "senate" ? SENATE_SEATS_2028[unit] : undefined;
  return {
    title: unitName(unit),
    about: mode === "president" ? votesText(unitVotes(unit)) : seat ? `${seat.senator}'s seat, held by a ${seat.holder === "D" ? "Democrat" : "Republican"}` : null,
    pick: brush ? `${brush.label}${follows ? `, following ${stateName(unit.slice(0, 2))}` : ""}` : "not filled in",
  };
}
export const unitLabel = (...args: Parameters<typeof unitWords>) => {
  const { title, about, pick } = unitWords(...args);
  return `${title}${about ? `, ${about}` : ""}: ${pick}`;
};

/**
 * `today` is the day in New York, YYYY-MM-DD: these are the viewer's picks as they stand now. `result` is the source
 * of a past result the map still matches, so an actual result is never shown as a prediction.
 */
export function buildYourLayer(map: YourMap, mode: Mode, brushes: Brush[], today: string, result: SourceNote | null = null): ExtraLayer {
  const units = UNITS[mode].filter((unit) => !isDistrict(unit));
  const styles = new Map<string, PlaceStyle>();
  const tags = new Map<string, string>();
  const used = new Set<string>();
  for (const unit of units) {
    const brush = brushOf(map, mode, unit, brushes);
    styles.set(unit, brush?.style ?? NOT_FILLED);
    if (brush) {
      tags.set(unit, brush.tag);
      used.add(brush.id);
    }
  }
  const view: LayerView = {
    heading: result ? "The actual 2024 result, to start from" : HEADINGS[mode],
    styles,
    fallback: NO_SEAT,
    // A long field would drown the map, so a nomination lists only people who have won a state.
    legend: [
      ...brushes.filter((brush) => !isNomination(mode) || used.has(brush.id)).map((brush) => ({ label: `${brush.label} (${brush.tag})`, style: brush.style })),
      { label: "Not filled in", style: NOT_FILLED },
      ...(mode === "senate" ? [{ label: "No seat up in 2028", style: NO_SEAT }] : []),
    ],
    source: result ?? { name: "Your own picks, kept in this page's link", url: null, asOf: today, note: "a prediction, not a result or a Whitehall forecast" },
    notes: mode === "president" ? ["Maine and Nebraska also give one vote to the winner of each House district. Call those with the buttons under the map."] : [],
    tags,
    describe: (place) => {
      if (!UNITS[mode].includes(place)) return { title: stateName(place), lines: [mode === "senate" ? "No Senate seat up in 2028." : "Not on this map."] };
      const { title, about, pick } = unitWords(map, mode, place, brushes);
      const note = mode === "senate" ? SENATE_SEAT_NOTES[place]?.text : undefined;
      return { title, lines: [...(about ? [`${about[0].toUpperCase()}${about.slice(1)}.`] : []), ...(note ? [note] : []), `${result ? "2024 result" : "Your pick"}: ${pick}.`] };
    },
  };
  return { id: YOUR_MAP_LAYER, label: "Your map", views: { state: view } };
}
