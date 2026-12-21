import type { FieldData, V1Meta } from "../api/types";
import { asOfEt } from "../format";

/** Where the field came from, and what may be missing from it. */
export function FieldSource({ data, meta }: { data: FieldData; meta: V1Meta }) {
  const { D, R } = data.polledFrom;
  return (
    <>
      {D === null || R === null ? <p className="small h28-gap">Polls could not be read for {D === null && R === null ? "either party" : D === null ? "Democrats" : "Republicans"}, so people who are polled but not declared may be missing.</p> : null}
      <p className="src h28-gap">
        <b>Source</b>Kept by Whitehall editors, each entry linked to its announcement or filing; read <span className="num">{asOfEt(meta.generatedAt)}</span>.
        Listed by last name.{D !== null && R !== null ? <> "Polled, not declared" means named in at least half of the recent national primary polls (<span className="num">{D}</span> Democratic, <span className="num">{R}</span> Republican).</> : null}
      </p>
    </>
  );
}
