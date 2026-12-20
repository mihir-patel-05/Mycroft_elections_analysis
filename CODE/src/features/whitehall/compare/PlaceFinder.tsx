import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { loadCounties } from "@/features/election-monitor/map/geo";
import { votes } from "../format";
import { placePath } from "../paths";
import { Pane } from "../ui/parts";
import { findPlaces, KIND_LABELS, type PlaceEntry, STATE_CODES, STATES_AND_DISTRICTS } from "./finder";
import { stateName } from "./rows";

const MOST = 40;

/** Every county's name, from the shapes the map uses. Null while loading; `failed` when they can't be read. */
function useCounties() {
  const [counties, setCounties] = useState<PlaceEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadCounties().then(
      ({ features }) => live && setCounties(features.map(({ properties: { fips, name, state } }) => ({ id: fips, kind: "county" as const, name, state })).sort((a, b) => a.name.localeCompare(b.name))),
      () => live && setFailed(true),
    );
    return () => { live = false; };
  }, []);
  return { counties, failed };
}

/** /places: search every state, House district and county, or pick a state from the list. */
export function PlaceFinder() {
  const [text, setText] = useState("");
  const { counties, failed } = useCounties();
  const found = useMemo(() => findPlaces([...STATES_AND_DISTRICTS, ...(counties ?? [])], text), [counties, text]);
  const typed = text.trim() !== "";
  return (
    <>
      <Pane title="Find a place">
        <label className="field cmp-find">
          State, House district or county
          <input type="search" value={text} placeholder="Bucks County, PA-07 or Ohio" onChange={(event) => setText(event.target.value)} />
        </label>
        <p className="small cmp-note" role="status">
          {typed ? (found.length > MOST ? `Showing ${MOST} of ${votes(found.length)} matches. Type more to narrow them.` : `${found.length === 0 ? "No" : found.length} ${found.length === 1 ? "match" : "matches"}.`) : ""}
          {failed ? " County names could not be loaded, so only states and districts are listed." : typed && !counties ? " Still loading county names." : ""}
        </p>
        {found.length ? (
          <ul className="cmp-found">
            {found.slice(0, MOST).map((entry) => (
              <li key={entry.id}>
                <Link to={placePath(entry.id)}>{entry.kind === "county" ? `${entry.name}, ${stateName(entry.state)}` : entry.name}</Link>
                <span className="small">{KIND_LABELS[entry.kind]}{entry.kind === "state" ? "" : ` · ${entry.id}`}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Pane>
      <Pane title="States">
        <ul className="cmp-states">
          {STATE_CODES.map((code) => <li key={code}><Link to={placePath(code)}>{stateName(code)}</Link></li>)}
        </ul>
      </Pane>
    </>
  );
}
