import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { LiveRace } from "@/features/war-room/results/liveResults";
import { useCompare, useElections, useReplayRace } from "../api/client";
import type { PlaceId, RaceCode } from "../api/types";
import { margin, votes } from "../format";
import { comparePath, placePath } from "../paths";
import { WhitehallMap } from "../map/WhitehallMap";
import { NoData, Pane, ReadState } from "../ui/parts";
import { DifferentOffices, SwingText } from "../compare/parts";
import { geographyChoices } from "../compare/pairs";
import { SWING_LAYER } from "../compare/params";
import { LEFT_OUT, type LeftOutStatus } from "../compare/rows";
import { buildSwingLayer, loadingLayer } from "../compare/swingLayer";
import { countSwing, raceCounties, swingPair, whyNoSwing } from "./swing";
import { aboutRace } from "./useRace";

const COUNTY: Array<"county"> = ["county"];

/** How each county of the race moved from 2024 to 2026, on the shared map and in a table, or why it can't be shown. */
export function RaceSwing({ code, race }: { code: RaceCode; race: LiveRace | undefined }) {
  const { house, state } = aboutRace(code);
  const pair = swingPair(house);
  const elections = useElections();
  const held = elections.data?.data.elections;
  const from = held?.find((item) => item.id === pair.from);
  const to = held?.find((item) => item.id === pair.to);
  const choices = useMemo(() => (from && to ? geographyChoices(from, to) : []), [from, to]);
  const night = useReplayRace(code);
  const counties = night.data?.data.available ? night.data.data.counties : night.error ? null : undefined;
  const why = whyNoSwing(race, counties ?? null);
  const ready = Boolean(from && to && !why && choices.find((choice) => choice.geography === "county")?.available);
  const comparison = useCompare(ready ? pair.from : null, ready ? pair.to : null, "county", state);
  const data = comparison.data?.data;
  const rows = useMemo(() => (data && counties !== undefined ? raceCounties(data.rows, counties, house) : []), [data, counties, house]);
  const layer = useMemo(() => (data ? buildSwingLayer(data, data.rows, choices) : from && to ? loadingLayer(from, to, choices) : undefined), [data, choices, from, to]);
  const [selected, setSelected] = useState<PlaceId | null>(null);
  const [tab, setTab] = useState(SWING_LAYER);
  const count = countSwing(rows);
  const toLabel = house ? "2026 House" : "2026 Senate";

  return (
    <Pane id="swing" title="Swing by county" actions={data?.differentOffices ? <DifferentOffices /> : null}>
      <div className="stack">
        <ReadState loading={elections.isPending} error={elections.error} what="the elections we hold" retry={() => void elections.refetch()} />
        {why ? <NoData>{why}</NoData> : null}
        {held && (!from || !to) ? <NoData>We don’t hold {!from ? "2024 President" : toLabel} results by county, so there is no swing to show.</NoData> : null}
        {ready ? <ReadState loading={comparison.isPending} error={comparison.error} what="the swing by county" retry={() => void comparison.refetch()} /> : null}
        {night.isError && ready ? <p className="small">This race’s own county votes could not be loaded, so {house ? "its counties can’t be picked out of the state’s" : "its vote in each county isn’t shown"}.</p> : null}
        {ready && !comparison.error ? (
          <>
            <p className="prose">
              {data ? `From 2024 President to ${toLabel}, ${count.toward.D} of ${rows.length} ${house ? "counties in this district" : "counties"} moved toward Democrats and ${count.toward.R} toward Republicans${count.toward.none ? `; ${count.toward.none} did not move` : ""}${count.left ? `; ${count.left} can’t be compared` : ""}. Different offices: part of the change is about the candidates.` : "Loading the swing…"}
            </p>
            <WhitehallMap layer={tab} onLayer={setTab} geography="county" onGeography={() => undefined} geographies={COUNTY} layers={[]} extra={layer}
              selected={selected} onSelect={setSelected} mark={house ? code : state} focus={house ? code : state} height={400} />
            {data && rows.length ? (
              <div className="tbl-box rc-scroll">
                <table className="tbl rc-wide-tbl">
                  <caption className="wh-sr">Swing by county, 2024 President to {toLabel}</caption>
                  <thead><tr><th scope="col">County</th><th scope="col">Swing</th><th scope="col" className="r">2024 President</th><th scope="col" className="r">{toLabel}</th><th scope="col" className="r">Votes in this race</th><th scope="col">Note</th></tr></thead>
                  <tbody>
                    {rows.map(({ row, own, shared }) => (
                      <tr key={row.place} className={row.place === selected ? "sel" : undefined}>
                        <th scope="row"><button type="button" className="lnk" onClick={() => setSelected(row.place)}>{row.name}</button></th>
                        <td className="num">{row.status === "compared" && row.swing !== null ? <SwingText value={row.swing} /> : LEFT_OUT[row.status as LeftOutStatus].label}</td>
                        <td className="r num">{margin(row.marginFrom)}</td>
                        <td className="r num">{margin(row.marginTo)}</td>
                        <td className="r num">{votes(own)}</td>
                        <td className="small">
                          {[row.status === "compared" ? null : `No swing: ${LEFT_OUT[row.status as LeftOutStatus].why}.`, shared ? "Split with another district: the county’s whole House vote." : null, row.provisional ? "Provisional." : null].filter(Boolean).join(" ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {/* The map above carries the source line for both elections; the table reads the same rows. */}
            {data ? <p className="small">Margin is Democratic minus Republican share of all votes; swing is the 2026 margin minus the 2024 margin.</p> : null}
            <p className="row">
              {selected ? <Link className="btn sm" to={placePath(selected)}>Open the county’s profile</Link> : null}
              <Link className="btn sm" to={comparePath({ from: pair.from, to: pair.to, geo: "county", state })}>Compare with other elections</Link>
            </p>
          </>
        ) : null}
      </div>
    </Pane>
  );
}
