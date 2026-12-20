import { useEffect, useId, useState } from "react";
import { HOUSE_APPORTIONMENT } from "@/features/simulator/midterms/races2026";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import type { Geography, PlaceId } from "../api/types";
import { placeKind } from "../paths";
import { GEOGRAPHY_LABELS, placeState, stateName, type CountyName } from "./places";

const STATES = [...Object.keys(STATE_NAMES), "DC"].sort((a, b) => stateName(a).localeCompare(stateName(b)));

/** Every district of a state, or every county once the county names are loaded. */
function placesIn(state: string, geography: Geography, counties: ReadonlyMap<string, CountyName> | undefined): Array<[PlaceId, string]> {
  if (geography === "district") {
    const seats = HOUSE_APPORTIONMENT[state] ?? 0;
    return seats === 1 ? [[`${state}-00`, "At-large"]] : Array.from({ length: seats }, (_, i) => [`${state}-${String(i + 1).padStart(2, "0")}`, `District ${i + 1}`]);
  }
  return [...(counties ?? [])].filter(([, county]) => county.state === state).map(([fips, county]): [string, string] => [fips, county.name]).sort((a, b) => a[1].localeCompare(b[1]));
}

/** The way to select a place without a mouse: a state, then its district or county. */
export function PlacePicker({ geography, selected, onSelect, counties }: {
  geography: Geography;
  selected: PlaceId | null;
  onSelect: (place: PlaceId | null) => void;
  counties: ReadonlyMap<string, CountyName> | undefined;
}) {
  const id = useId();
  const selectedState = selected ? placeState(selected, counties) : null;
  const [state, setState] = useState(selectedState);
  useEffect(() => { if (selectedState) setState(selectedState); }, [selectedState]);
  const places = state && geography !== "state" ? placesIn(state, geography, counties) : [];
  const one = geography === "district" ? "district" : "county";
  return (
    <div className="mp-pick">
      <label className="field" htmlFor={`${id}-state`}>
        State
        <select id={`${id}-state`} className="sel" value={state ?? ""} onChange={(event) => {
          const next = event.target.value || null;
          setState(next);
          if (geography === "state") onSelect(next);
        }}>
          <option value="">{geography === "state" ? "Pick a state" : `Pick a state, then a ${one}`}</option>
          {STATES.map((code) => <option key={code} value={code}>{stateName(code)}</option>)}
        </select>
      </label>
      {geography !== "state" ? (
        <label className="field" htmlFor={`${id}-place`}>
          {GEOGRAPHY_LABELS[geography] === "Districts" ? "District" : "County"}
          <select id={`${id}-place`} className="sel" disabled={places.length === 0} value={selected && placeKind(selected) === geography ? selected : ""} onChange={(event) => onSelect(event.target.value || null)}>
            <option value="">{!state ? "Pick a state first" : places.length === 0 ? "None listed" : `Pick a ${one}`}</option>
            {places.map(([place, label]) => <option key={place} value={place}>{label}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  );
}
