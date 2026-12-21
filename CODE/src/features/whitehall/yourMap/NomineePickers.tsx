import type { Side } from "@/features/simulator/model";
import type { FieldCandidate } from "../api/types";
import { PARTY_NAMES } from "../format";
import { candidatesOf, nomineeName } from "./brushes";
import type { YourMap } from "./picks";

/** One nominee for each party. "Not decided" is always there. */
export function NomineePickers({ map, field, onNominee }: { map: YourMap; field: FieldCandidate[] | null; onNominee: (side: Side, key: string | null) => void }) {
  return (
    <div className="ym-nominees">
      {(["D", "R"] as const).map((side) => {
        const key = map.nominees[side];
        const people = candidatesOf(field ?? [], side);
        return (
          <label key={side} className="field">
            {PARTY_NAMES[side]} nominee
            <select className="sel" value={key ?? ""} onChange={(event) => onNominee(side, event.target.value || null)}>
              <option value="">Not decided</option>
              {people.map((person) => <option key={person.key} value={person.key}>{person.name}{person.status === "polled" ? " (polled, not declared)" : person.status === "withdrawn" ? " (withdrew)" : ""}</option>)}
              {key && !people.some((person) => person.key === key) ? <option value={key}>{nomineeName(field, map, side)}</option> : null}
            </select>
          </label>
        );
      })}
    </div>
  );
}
