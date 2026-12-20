import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { districtSelectionPatch, selectedDistricts } from "@/features/election-monitor/selection";
import { useMonitorParams } from "@/features/election-monitor/useMonitorParams";
import { PlaceIntel, type IntelTab, type PlaceChange } from "../map/PlaceIntel";
import { placeName, raceOf } from "../map/places";
import type { MapCamera } from "../map/types";
import { useMapParams } from "../map/useMapParams";
import { useCountyShapes } from "../map/useLayer";
import { WhitehallMap } from "../map/WhitehallMap";
import { placePath, racePath } from "../paths";
import { ScreenHead } from "../ui/parts";

/** The map at full height, with what we know about the selected place beside it. All of it is in the address. */
export default function MapScreen() {
  const map = useMapParams({ layer: "results", geography: "state" });
  const [params, update] = useMonitorParams();
  const [search, setSearch] = useSearchParams();
  const { selected } = map;
  const counties = useCountyShapes(params.counties.length > 0).data?.names;
  const race = selected ? raceOf(selected) : null;
  // A link to a district or county opens on its state. After that, selecting a place never moves the map.
  const [focus] = useState(map.geography === "state" || !selected ? null : params.state);

  const onTab = useCallback((tab: IntelTab) => setSearch((current) => {
    const next = new URLSearchParams(current);
    if (tab === "brief") next.delete("intel");
    else next.set("intel", tab);
    return next;
  }, { replace: true }), [setSearch]);
  const onView = useCallback((view: MapCamera | null) => update({ view }), [update]);
  const onPlaces = useCallback(({ districts, counties: next }: PlaceChange) => update({
    ...(next ? { counties: next } : {}), ...(districts ? { ...districtSelectionPatch(districts, params.district), contest: null } : {}),
  }), [update, params.district]);

  return (
    <>
      <ScreenHead title="Map" lede="Pick a state, district or county to read about it beside the map. Shift-click adds more from the same state."
        actions={selected ? (
          <>
            {race ? <Link className="btn" to={racePath(race)}>Race page</Link> : null}
            {selected === "DC-00" ? null : <Link className="btn solid" to={placePath(selected)}>{placeName(selected, counties)} profile</Link>}
          </>
        ) : null} />
      <div className="map-screen">
        <WhitehallMap {...map} focus={focus} view={params.view} onView={onView} />
        <PlaceIntel state={selected ? params.state : null} districts={selectedDistricts(params)} counties={params.counties} tab={search.get("intel")} onTab={onTab} onPlaces={onPlaces} />
      </div>
    </>
  );
}
