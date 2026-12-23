import { useMemo } from "react";
import { useCompare, useElections } from "../api/client";
import type { CompareData, CompareRow, Geography } from "../api/types";
import { WhitehallMap } from "../map/WhitehallMap";
import { NoData, ReadState, ScreenHead } from "../ui/parts";
import { CompareControls } from "../compare/CompareControls";
import { CompareSummary } from "../compare/CompareSummary";
import { CompareTable } from "../compare/CompareTable";
import { HowCalculated } from "../compare/HowCalculated";
import { bestGeography, defaultComparison, GEOGRAPHY_LABELS, geographyChoices, pairProblem } from "../compare/pairs";
import { useCompareParams } from "../compare/params";
import { TestDataChip } from "../compare/parts";
import { PlacePane } from "../compare/PlacePane";
import { filterPlaces, searchRows, sortRows, summarise } from "../compare/rows";
import { SwingScatter } from "../compare/SwingScatter";
import { buildSwingLayer, loadingLayer } from "../compare/swingLayer";
import "../compare/compare.css";

const NO_ROWS: CompareRow[] = [];

/** F-11: any two elections, for every state, House district or county. */
export default function CompareScreen() {
  const [params, setParams] = useCompareParams();
  const elections = useElections();
  const held = elections.data?.data.elections;

  // An address without elections opens on the default pair. An election we don't hold is said so, not replaced.
  const opening = useMemo(() => (held ? defaultComparison(held) : null), [held]);
  const fromId = params.from ?? opening?.from ?? "", toId = params.to ?? opening?.to ?? "";
  const from = held?.find((election) => election.id === fromId), to = held?.find((election) => election.id === toId);
  const choices = useMemo(() => (from && to ? geographyChoices(from, to) : []), [from, to]);
  const usual: Geography | null = fromId === opening?.from && toId === opening?.to ? opening.geo : from && to ? bestGeography(from, to) : null;
  const geo = params.geo ?? usual;
  const choice = choices.find((item) => item.geography === geo);
  const problem = from && to ? pairProblem(from, to) : null;
  const ready = Boolean(from && to && !problem && choice?.available);

  const comparison = useCompare(ready ? fromId : null, ready ? toId : null, geo ?? "county");
  const data: CompareData | undefined = ready ? comparison.data?.data : undefined;
  const rows = data?.rows ?? NO_ROWS;

  const places = useMemo(() => filterPlaces(rows, params.state, params.ranges), [rows, params.state, params.ranges]);
  const summary = useMemo(() => summarise(places.rows), [places]);
  const found = useMemo(() => searchRows(places.rows, params.text, params.toward), [places, params.text, params.toward]);
  const sorted = useMemo(() => sortRows(found, params.sort), [found, params.sort]);
  const layer = useMemo(
    () => (data ? buildSwingLayer(data, places.rows, choices) : from && to ? loadingLayer(from, to, choices) : undefined),
    [data, places, choices, from, to],
  );
  const filtered = Boolean(params.state) || Object.keys(params.ranges).length > 0;
  const others = choices.filter((item) => item.available && item.geography !== geo);
  // Cut short: an address can hold any text, and this is our page saying it.
  const unknown = [from ? null : fromId, to ? null : toId].flatMap((id) => (id ? [id.slice(0, 20)] : []));

  return (
    <div className="cmp">
      <ScreenHead title="Compare elections" lede="Pick any two elections and see how far each place moved between them." actions={<TestDataChip meta={comparison.data?.meta} />} />
      <ReadState loading={elections.isPending} error={elections.error} what="the list of elections" retry={() => void elections.refetch()} />
      {held && !opening && !params.from && !params.to ? <NoData>We don’t hold two elections that can be compared yet.</NoData> : null}
      {held && (opening || from || to) ? (
        <>
          <CompareControls elections={held} from={fromId} to={toId} geo={geo} choices={choices} problem={problem} params={params} setParams={setParams}
            hasFacts={!data || rows.some((row) => row.facts)} />
          {unknown.length ? <NoData>We don’t hold {unknown.join(" or ")}. Pick two elections from the lists above.</NoData> : null}
          {from && to && !problem && !choice?.available ? (
            <div className="nodata row">
              <span>{choice?.reason ?? "These two elections have no kind of place in common, so they can’t be compared."}</span>
              {others.map((item) => (
                <button key={item.geography} type="button" className="btn sm" onClick={() => setParams({ geo: item.geography, place: null }, true)}>Compare by {GEOGRAPHY_LABELS[item.geography].toLowerCase().replace("house", "House")}</button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {ready && geo ? (
        <>
          <ReadState loading={comparison.isPending} error={comparison.error} what="this comparison" retry={() => void comparison.refetch()} />
          {data ? <CompareSummary data={data} summary={summary} unknown={places.unknown} filtered={filtered} /> : null}
          {data && rows.length > 0 && summary.total > 0 && summary.compared === 0 ? (
            <div className="nodata row">
              <span>None of these places can be compared, for the reasons above.</span>
              {others.filter((item) => item.geography === "county").map((item) => (
                <button key={item.geography} type="button" className="btn sm" onClick={() => setParams({ geo: item.geography, place: null }, true)}>Compare these two by county</button>
              ))}
            </div>
          ) : null}
          {comparison.error ? null : (
            <div className="split">
              <div className="main">
                <WhitehallMap layer={params.layer} onLayer={(next) => setParams({ layer: next })} geography={geo}
                  onGeography={(next) => setParams({ geo: next, place: null }, true)} selected={params.place} onSelect={(place) => setParams({ place })}
                  extra={layer} focus={params.state} />
              </div>
              <div className="side">
                <PlacePane place={params.place} data={data} row={rows.find((row) => row.place === params.place)} onClose={() => setParams({ place: null })} />
              </div>
            </div>
          )}
          {data ? (
            <>
              <CompareTable data={data} rows={sorted} total={rows.length} params={params} setParams={setParams} />
              <SwingScatter data={data} rows={places.rows} params={params} setParams={setParams} />
              <HowCalculated formula={data.formula} />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
