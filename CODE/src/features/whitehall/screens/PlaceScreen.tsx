import { useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { NotThere, usePlace } from "../api/client";
import type { Geography, PlaceId } from "../api/types";
import { PlaceIntel } from "../map/PlaceIntel";
import { WhitehallMap } from "../map/WhitehallMap";
import { PATHS, placeKind, placePath } from "../paths";
import { NoData, Pane, ReadState, ScreenHead, SourceLine } from "../ui/parts";
import { FACTS, factText } from "../compare/facts";
import { KIND_LABELS, placeIdFrom } from "../compare/finder";
import { defaultPair } from "../compare/history";
import { TestDataChip } from "../compare/parts";
import { PlaceCompare } from "../compare/PlaceCompare";
import { PlaceFinder } from "../compare/PlaceFinder";
import { PlaceHistory } from "../compare/PlaceHistory";
import { PlaceRaces } from "../compare/PlaceRaces";
import { stateName } from "../compare/rows";
import { mergeSources } from "../compare/sources";
import "../compare/compare.css";

/** Place profiles (F-11): one state, House district or county. Without an id, a finder. */
export default function PlaceScreen() {
  const { id: typed } = useParams();
  const id = typed ? placeIdFrom(typed) : null;
  if (id) return <Profile id={id} />;
  return (
    <div className="cmp">
      <ScreenHead title="Places" lede="Every state, House district and county, with its result in every election we hold." />
      {typed ? <NoData>“{typed.slice(0, 20)}” isn’t a place we know. Use a state (PA), a House district (PA-07) or a five-digit county code (42017), or search below.</NoData> : null}
      <PlaceFinder />
    </div>
  );
}

function Profile({ id }: { id: PlaceId }) {
  const place = usePlace(id);
  const navigate = useNavigate();
  const { search } = useLocation();
  const [query, setQuery] = useSearchParams();
  const [layer, setLayer] = useState("past");
  // Null follows the place on screen, until someone looks at another kind of place on the map.
  const [geography, setGeography] = useState<Geography | null>(null);

  if (place.error instanceof NotThere) {
    return (
      <div className="cmp">
        <ScreenHead title="Places" />
        <NoData>We hold nothing for “{id}”. It may be a code that was never used, or one that changed. Search for the place by name.</NoData>
        <PlaceFinder />
      </div>
    );
  }

  const data = place.data?.data;
  const kind = placeKind(id)!;
  const name = data ? (kind === "county" ? `${data.place.name}, ${stateName(data.place.state)}` : data.place.name) : id;
  const opening = data ? defaultPair(data) : null;
  const from = query.get("from"), to = query.get("to");
  const picked = [from ?? opening?.from.election.id, to ?? opening?.to.election.id].filter((value): value is string => Boolean(value));
  // The read lists every source it used. One is behind the facts and the rest are behind the results.
  const census = data?.factsSource ?? null;
  const sources = mergeSources(place.data?.meta.sources ?? []).filter((source) => source.name !== census?.name);
  return (
    <div className="cmp">
      <ScreenHead title={name} lede={kind === "state" ? "State" : `${KIND_LABELS[kind]} ${id}`}
        actions={<><TestDataChip meta={place.data?.meta} /><Link to={PATHS.places}>Find another place</Link></>} />
      <ReadState loading={place.isPending} error={place.error} what="this place" retry={() => void place.refetch()} />
      <div className="split">
        <div className="main">
          <WhitehallMap layer={layer} onLayer={setLayer} geography={geography ?? kind} onGeography={setGeography} selected={id} focus={id}
            onSelect={(next) => {
              if (!next || next === id) return;
              setGeography(null);
              navigate(`${placePath(next)}${search}`);
            }} />
        </div>
        {data ? (
          <div className="side">
            <Pane title="People">
              {data.facts ? (
                <dl className="kv">
                  {FACTS.map((fact) => <div key={fact.key} className="cmp-fact"><dt>{fact.label}</dt><dd className="num">{factText(fact.key, data.facts![fact.key])}</dd></div>)}
                </dl>
              ) : <NoData>We have no Census figures for this place.</NoData>}
              {!data.facts ? null : census ? <SourceLine sources={[census]} /> : <p className="src">The source of these figures wasn’t given.</p>}
            </Pane>
            <PlaceRaces data={data} />
          </div>
        ) : null}
      </div>
      {data ? (
        <>
          <PlaceCompare data={data} from={from} to={to}
            onChange={(pair) => setQuery((current) => { const next = new URLSearchParams(current); next.set("from", pair.from); next.set("to", pair.to); return next; }, { replace: true, preventScrollReset: true })} />
          <PlaceHistory data={data} sources={sources} elections={picked} />
          <PlaceIntel state={data.place.state} districts={kind === "district" ? [id.slice(3)] : undefined} counties={kind === "county" ? [id] : undefined}
            tab={query.get("intel")} onTab={(tab) => setQuery((current) => {
              const next = new URLSearchParams(current);
              if (tab === "brief") next.delete("intel");
              else next.set("intel", tab);
              return next;
            }, { replace: true, preventScrollReset: true })} />
        </>
      ) : null}
    </div>
  );
}
