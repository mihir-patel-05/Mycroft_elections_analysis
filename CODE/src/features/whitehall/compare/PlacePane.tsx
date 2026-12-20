import { Fragment } from "react";
import { Link } from "react-router-dom";
import { NotThere, usePlace } from "../api/client";
import type { CompareData, CompareRow, PlaceId } from "../api/types";
import { margin, votes } from "../format";
import { placePath } from "../paths";
import { Chip, Pane, ReadState, SourceLine } from "../ui/parts";
import { FACTS, factText } from "./facts";
import { PlaceResults } from "./PlaceResults";
import { SwingText } from "./parts";
import { changeText, LEFT_OUT, stateName, votesChange } from "./rows";
import { compareSources, mergeSources } from "./sources";

/** The selected place: its swing here, and every election we hold for it. */
export function PlacePane({ place, data, row, onClose }: { place: PlaceId | null; data: CompareData | undefined; row: CompareRow | undefined; onClose: () => void }) {
  const history = usePlace(place);
  if (!place) return <Pane title="Selected place"><p className="prose">Select a place on the map or in the table to see its numbers and every election there.</p></Pane>;
  const name = row?.name ?? history.data?.data.place.name ?? place;
  const state = row?.state ?? history.data?.data.place.state;
  const profile = data ? `${placePath(place)}?from=${encodeURIComponent(data.from.id)}&to=${encodeURIComponent(data.to.id)}` : placePath(place);
  const change = row ? changeText(votesChange(row)) : null;
  return (
    <Pane title="Selected place" actions={<button type="button" className="lnk" onClick={onClose}>Clear</button>}>
      <div className="stack">
        <h3 className="cmp-name">{name}{data?.geography === "county" && state ? `, ${stateName(state)}` : ""}</h3>
        {data && !row ? <p className="nodata">This place isn’t in this comparison.</p> : null}
        {data && row ? (
          <>
            {row.status === "compared" && row.swing !== null ? (
              <p className="cmp-swing"><SwingText value={row.swing} long /> {row.provisional ? <Chip kind="dot">Provisional</Chip> : null}</p>
            ) : (
              <p className="nodata"><b>No swing.</b> {LEFT_OUT[row.status as keyof typeof LEFT_OUT].why.replace(/^./, (letter) => letter.toUpperCase())}.</p>
            )}
            <dl className="kv">
              <dt>{data.from.label}</dt><dd className="num">{margin(row.marginFrom)}</dd>
              <dt>{data.to.label}</dt><dd className="num">{margin(row.marginTo)}</dd>
              <dt>Votes cast, {data.to.year}</dt><dd className="num">{votes(row.to?.total)}</dd>
              {change ? <><dt>Change in votes</dt><dd className="num">{change}</dd></> : null}
              {FACTS.map((fact) => <Fragment key={fact.key}><dt>{fact.label}</dt><dd className="num">{factText(fact.key, row.facts?.[fact.key])}</dd></Fragment>)}
            </dl>
          </>
        ) : null}
        <h4 className="eyebrow">Every election here</h4>
        <ReadState loading={history.isPending} error={history.error instanceof NotThere ? null : history.error} what="this place’s elections" retry={() => void history.refetch()} />
        {history.error instanceof NotThere ? <p className="nodata">We hold no other results for this place.</p> : null}
        {history.data ? (
          <>
            <PlaceResults data={history.data.data} elections={data ? [data.from.id, data.to.id] : []} />
            <Link to={profile}>Open the full profile</Link>
            </>
        ) : null}
        <SourceLine sources={mergeSources([...(data && row ? compareSources(data, true) : []), ...(history.data?.meta.sources ?? [])])} />
      </div>
    </Pane>
  );
}
