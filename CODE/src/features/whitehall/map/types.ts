import type { ReactNode } from "react";
import type { Geography, PlaceId, SourceNote } from "../api/types";

/**
 * The one map every Whitehall screen uses (F-17). The component is map/WhitehallMap.tsx; a screen passes these
 * props and never touches MapLibre. The seven layers load their own data. A screen can add one layer of its own
 * (Swing, Certification), and the replay passes the moment it is showing.
 */
export type MapLayerId = "results" | "leader" | "holder" | "flip" | "past" | "census" | "tariff";
export const MAP_LAYER_LABELS: Record<MapLayerId, string> = {
  results: "Results", leader: "Market leader", holder: "Seat holder", flip: "Flip watch", past: "Past results", census: "Census", tariff: "Tariff exposure",
};

/**
 * How a place is drawn, as token names from whitehall.css so both themes work. Pattern carries the state:
 * solid = called or certified, party hatching = leading but not called, "waiting" = polls closed and nothing
 * counted (grey hatching), "open" = polls open, "none" = no race here, "missing" = unknown (dashed outline).
 */
export type FillToken = "dem" | "rep" | "oth" | "d1" | "d2" | "d3" | "r1" | "r2" | "r3" | "zero" | "q1" | "q2" | "q3" | "q4" | "q5" | "g1" | "g2" | "g3" | "g4" | "g5" | "ink" | "paper";
export type FillPattern = "solid" | "hatch" | "waiting" | "open" | "none" | "missing";
export interface PlaceStyle {
  fill: FillToken;
  pattern: FillPattern;
  /** Flip watch: an ink edge means held by under 3 points, a dotted one a redrawn district that is not compared. */
  outline?: "ink" | "dotted";
}

export interface LegendItem {
  label: string;
  style: PlaceStyle;
  /** The other party's swatch, so both sides share one entry. */
  and?: PlaceStyle;
}
export interface PlaceText {
  title: string;
  /** The code on the map's marker: "MI-SEN", "NH-01". The place's own code or name by default. */
  tag?: string;
  /** The same facts as the colour, in words: "Democratic lead, 52.1% to 46.0%, not called". */
  lines: string[];
}

/** One layer's colouring for one geography. */
export interface LayerView {
  heading: string;
  styles: Map<PlaceId, PlaceStyle>;
  /** For places not in `styles`. */
  fallback: PlaceStyle;
  legend: LegendItem[];
  source: SourceNote;
  /** Said beside the map, such as "These shapes are 2024's; ten states have redrawn since." */
  notes?: string[];
  /** Outlines the states that redrew their districts for 2026, and says so. For district layers about 2026. */
  redrawn?: boolean;
  /** A few characters under a state's code, such as a price. */
  tags?: Map<PlaceId, string>;
  describe: (place: PlaceId) => PlaceText;
}

/** A screen's own layer, shown first in the tab strip. A geography it leaves out is disabled, with `unavailable` as the reason. */
export interface ExtraLayer {
  id: string;
  label: string;
  views: Partial<Record<Geography, LayerView>>;
  unavailable?: string;
}

/**
 * The count and prices at one moment, from the replay. Keys are race codes. Results, Market leader and Flip watch
 * read this instead of the live feeds. Times are epoch seconds; `shareCounted` is 0 to 100; `margin` is Democratic
 * minus Republican, in points; a null `leader` with votes counted means a tie; prices are 0 to 1.
 */
export interface MapMoment {
  at: number;
  results: Map<string, { leader: "D" | "R" | "O" | null; called: "D" | "R" | "O" | null; votes: number; shareCounted: number | null; margin: number | null; pollsClosed: boolean; unopposed: boolean; asOf: number | null; /** No one can win this round: the top two advance. */ runoff?: boolean }>;
  prices: Map<string, { d: number | null; r: number | null; hour: number }>;
}

export interface WhitehallMapProps {
  /** "results" or an `extra` layer's id. */
  layer: string;
  onLayer: (layer: string) => void;
  geography: Geography;
  onGeography: (geography: Geography) => void;
  selected: PlaceId | null;
  /** `additive` is true for a Shift-click, for screens that let several places be selected. */
  onSelect: (place: PlaceId | null, additive?: boolean) => void;
  /** Further selected places, ringed like `selected`. */
  alsoSelected?: PlaceId[];
  /** Outlined and tagged whatever is selected: the district a race page is about. */
  mark?: PlaceId | null;
  extra?: ExtraLayer;
  moment?: MapMoment | null;
  /** Layers to offer, in order. All seven by default. */
  layers?: MapLayerId[];
  /** Frames this state, district or county to begin with, and on reset. The lower 48 by default. */
  focus?: PlaceId | null;
  /** Geographies to offer. All three by default. */
  geographies?: Geography[];
  /** Height of the frame on a wide screen, in pixels. 460 by default; 280 on a phone. */
  height?: number;
  /** Shown in the pane's title bar, right of the heading. */
  actions?: ReactNode;
  /** The opening view, instead of `focus`, and where it is kept once someone moves the map. */
  view?: MapCamera | null;
  onView?: (view: MapCamera | null) => void;
  /** The Past results year and the Census measure. The map keeps its own when these are left out. */
  pastYear?: number | null;
  onPastYear?: (year: number) => void;
  censusMetric?: string;
  onCensusMetric?: (metric: string) => void;
}

export interface MapCamera { lat: number; lon: number; zoom: number }
