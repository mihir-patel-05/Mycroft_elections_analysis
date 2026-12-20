import { Link } from "react-router-dom";
import { isRaceCode, raceLabel } from "@/features/war-room/raceCodes";
import type { PlaceData } from "../api/types";
import { placePath, racePath } from "../paths";
import { Pane } from "../ui/parts";
import { districtIds } from "./finder";
import { stateName } from "./rows";

/** Links to the 2026 race pages that cover this place. */
export function PlaceRaces({ data }: { data: PlaceData }) {
  const { id, kind, state } = data.place;
  const named = data.elections.filter((result) => result.election.year === 2026 && result.raceCode).map((result) => result.raceCode!);
  const senate = isRaceCode(`${state}-SEN`) ? [`${state}-SEN`] : [];
  const house = kind === "state" ? districtIds(state) : kind === "district" ? [id] : [];
  const codes = [...new Set([...senate, ...house, ...named])].filter(isRaceCode);
  return (
    <Pane title="2026 races here">
      <div className="stack">
        {senate.length ? null : <p className="small cmp-note">{stateName(state)} had no Senate race in 2026.</p>}
        {codes.length ? <ul className="cmp-races">{codes.map((code) => <li key={code}><Link className="num" to={racePath(code)}>{raceLabel(code)}</Link></li>)}</ul> : null}
        {kind === "county" ? <p className="small cmp-note">House districts cross county lines. <Link to={placePath(state)}>See every race in {stateName(state)}</Link></p> : null}
        {kind === "district" ? <p className="small cmp-note"><Link to={placePath(state)}>See {stateName(state)}</Link></p> : null}
      </div>
    </Pane>
  );
}
