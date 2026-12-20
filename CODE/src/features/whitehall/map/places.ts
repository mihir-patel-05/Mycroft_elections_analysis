import type { MapLayer } from "@/features/election-monitor/types";
import { districtName, isHouseDistrict, isSenateRace } from "@/features/simulator/midterms/races2026";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import type { Geography, PlaceId, RaceCode } from "../api/types";
import { placeKind } from "../paths";

/** Names and codes for the places on the map. */

/** The address and the shape files say "states" where Whitehall's API says "state". */
export const GEOGRAPHY_LAYERS: Record<Geography, MapLayer> = { state: "states", district: "districts", county: "counties" };
export const GEOGRAPHY_LABELS: Record<Geography, string> = { state: "States", district: "Districts", county: "Counties" };

export const stateName = (code: string) => (code === "DC" ? "District of Columbia" : STATE_NAMES[code] ?? code);

/** "Pennsylvania", "Pennsylvania District 7", "Alaska at-large district". Counties need their shape file's names. */
export function placeName(place: PlaceId, counties?: ReadonlyMap<string, CountyName> | null): string {
  if (placeKind(place) === "district") {
    const [state, number] = place.split("-");
    return number === "00" ? `${stateName(state)} at-large district` : `${stateName(state)} District ${Number(number)}`;
  }
  if (placeKind(place) === "county") {
    const county = counties?.get(place);
    return county ? `${county.name}, ${county.state}` : `County ${place}`;
  }
  return stateName(place);
}
export interface CountyName { name: string; state: string }

/** The state a place is in, or null for a county whose name is not loaded. */
export const placeState = (place: PlaceId, counties?: ReadonlyMap<string, CountyName> | null) =>
  placeKind(place) === "county" ? counties?.get(place)?.state ?? null : place.slice(0, 2);

/** The 2026 race a place elects: its Senate race, its House seat, or null. */
export function raceOf(place: PlaceId): RaceCode | null {
  const kind = placeKind(place);
  if (kind === "state") return isSenateRace(place) ? `${place}-SEN` : null;
  return kind === "district" && isHouseDistrict(place) ? place : null;
}

/** The map marker's text: "NH-01", "AK-AL", "PA", "Bucks County". */
export function placeTag(place: PlaceId, counties?: ReadonlyMap<string, CountyName> | null): string {
  if (place.endsWith("-00")) return districtName(place);
  return placeKind(place) === "county" ? counties?.get(place)?.name ?? place : place;
}
