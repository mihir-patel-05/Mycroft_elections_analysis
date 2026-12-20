import { memo, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { parseRace, raceLabel, raceTitle } from "@/features/war-room/raceCodes";
import { useReplayRace } from "../api/client";
import type { Epoch, RaceCode, ReplayCandidate, SourceNote } from "../api/types";
import { DASH, dateTimeEt, PARTY_NAMES, percent, points, shareCounted, votes as whole } from "../format";
import { racePath } from "../paths";
import { Chip, Pane, PartyMark, SourceLine } from "../ui/parts";
import { frameNear, type Axis } from "./axis";
import { Chart, ChartTimes } from "./Chart";
import { pricePath, roundUp, scale, stepPath } from "./chartPaths";
import { lastBy, priceAt, rank, type PricePoint, type RaceMoment, type ReplayIndex } from "./engine";
import { leadParty, leadText, noVotes, STATUS } from "./words";

/** Type a race, or pick one from the list the browser offers. */
function RaceBox({ index, onPick, unknown }: { index: ReplayIndex; onPick: (code: RaceCode) => void; unknown: string | null }) {
  const [text, setText] = useState("");
  const [error, setError] = useState(unknown ? `The link names a race we don't have: ${unknown}.` : "");
  const options = useMemo(() => index.night.contests.map(({ code }) => <option key={code} value={raceLabel(code)}>{raceTitle(code)}</option>), [index]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseRace(text);
    if ("error" in parsed) return setError(parsed.error);
    if (!parsed.code) return setError("That state has no Senate race this year. Try a House district, like PA-07.");
    if (!index.byCode.has(parsed.code)) return setError(`${raceLabel(parsed.code)} is not in our record of the night.`);
    setError("");
    setText("");
    onPick(parsed.code);
  };
  return (
    <form className="row rp-racebox" onSubmit={submit}>
      <label className="field">Find a race
        <input list="rp-races" value={text} onChange={(event) => setText(event.target.value)} placeholder="PA-07 or Ohio Senate" autoComplete="off" aria-describedby={error ? "rp-race-error" : undefined} />
      </label>
      <datalist id="rp-races">{options}</datalist>
      <button type="submit" className="btn">Show</button>
      {error ? <p className="small" id="rp-race-error" role="alert">{error}</p> : null}
    </form>
  );
}

const LINE = { D: "rp-lineD", R: "rp-lineR", O: "rp-lineO" };
const candidateName = (candidate: ReplayCandidate) => `${candidate.name} (${candidate.party === "O" ? candidate.partyLabel : PARTY_NAMES[candidate.party]})`;

/**
 * The two candidates the charts follow: the top two in the final count. A Democrat against a Republican is always
 * drawn Democrat first, so the margin chart points the same way for every such race.
 */
function finalists(race: RaceMoment): number[] {
  const { leader, runnerUp } = rank(race.contest.final.votes);
  const order = race.contest.final.votes.map((_, index) => index).sort((a, b) => race.contest.final.votes[b] - race.contest.final.votes[a]);
  const pair = leader === null || runnerUp === null ? order.slice(0, 2) : [leader, runnerUp];
  return pair.sort((a, b) => race.contest.candidates[a].party.localeCompare(race.contest.candidates[b].party) || a - b);
}

/** The series for the charts, worked out once for a race and not again while the moment moves. */
function useCharts(index: ReplayIndex, axis: Axis, race: RaceMoment, stored: number[][] | null, prices: PricePoint[] | undefined) {
  const { contest } = race;
  return useMemo(() => {
    const { frames, end } = index.night;
    // Every stored snapshot once it has loaded; until then, the same counts at the replay's own steps.
    const points = stored ?? contest.points.map(([frame, ...rest]) => [frames[frame], ...rest]);
    const [a, b] = finalists(race);
    const total = (point: number[]) => point.slice(2).reduce((sum, count) => sum + count, 0);
    const counted = points.filter((point) => total(point) > 0);
    const line = (value: (point: number[]) => number, y: (value: number) => number) => stepPath(counted.map((point) => [point[0], value(point)]), contest.gaps, end, axis, y);

    const top = roundUp(Math.max(1, ...counted.map((point) => Math.max(point[a + 2], b === undefined ? 0 : point[b + 2]))));
    const yVotes = scale(0, top, 150);
    const votes = [a, b].filter((candidate) => candidate !== undefined).map((candidate, position) => ({
      key: contest.candidates[candidate].id, path: line((point) => point[candidate + 2], yVotes),
      className: `${LINE[contest.candidates[candidate].party]}${position === 1 && contest.candidates[a].party === contest.candidates[candidate].party ? " rp-second" : ""}`,
    }));

    const gap = (point: number[]) => ((point[a + 2] - point[b + 2]) / total(point)) * 100;
    // The first few votes swing wildly. The scale fits the count from 5% on; anything wilder is held at the edge.
    const settled = b === undefined ? [] : counted.filter((point) => total(point) >= contest.final.total * 0.05).map(gap);
    const edge = roundUp(Math.max(5, ...settled.map(Math.abs)));
    const yGap = scale(-edge, edge, 110);
    const atEdge = b !== undefined && counted.some((point) => Math.abs(gap(point)) > edge);

    const most = Math.max(100, ...counted.map((point) => (total(point) / contest.final.total) * 100));
    const yShare = scale(0, most, 90);
    const yPrice = scale(0, 1, 100, 8);
    const marks = prices ?? [];
    return {
      counted, a, b, gap, total, edge, atEdge,
      votes: { lines: votes, grid: [{ y: yVotes(top), label: whole(top) }, { y: yVotes(top / 2), label: whole(top / 2) }, { y: yVotes(0), label: "0", strong: true }] },
      margin: b === undefined ? null : { lines: [{ key: "margin", path: line(gap, yGap), className: "rp-lineInk" }], y: yGap },
      share: { lines: [{ key: "share", path: line((point) => (total(point) / contest.final.total) * 100, yShare), className: "rp-lineInk" }], grid: [{ y: yShare(100), label: "100%" }, { y: yShare(50), label: "50%" }, { y: yShare(0), label: "0%", strong: true }] },
      price: {
        lines: [{ key: "d", path: pricePath(marks, "d", axis, yPrice), className: "rp-lineD rp-square" }, { key: "r", path: pricePath(marks, "r", axis, yPrice), className: "rp-lineR" }].filter((item) => item.path),
        grid: [{ y: yPrice(1), label: "100¢" }, { y: yPrice(0.5), label: "50¢" }, { y: yPrice(0), label: "0¢", strong: true }],
      },
    };
    // `race` changes with the moment, but its contest does not, and the charts read only that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, axis, contest, stored, prices]);
}

const NO_GAPS: Array<[Epoch, Epoch]> = [];

function RaceDetail({ index, axis, race, at, prices, priceState, onSeek, sources }: {
  index: ReplayIndex; axis: Axis; race: RaceMoment; at: Epoch; prices: PricePoint[] | undefined; priceState: string | null; onSeek: (frame: number) => void; sources: SourceNote[];
}) {
  const { contest } = race;
  const detail = useReplayRace(race.code, index.night.year);
  const answer = detail.data?.data;
  const own = answer?.available ? answer : null;
  const charts = useCharts(index, axis, race, own?.contest.points ?? null, own?.prices ?? prices);
  const { a, b } = charts;
  const { candidates } = contest;
  const calls = useMemo(() => index.log.filter((entry) => entry.call.code === race.code), [index, race.code]);
  const callTimes = useMemo(() => calls.map((entry) => entry.at), [calls]);
  const onPosition = useMemo(() => (position: number) => onSeek(frameNear(axis, index.night.frames, position)), [axis, index, onSeek]);
  const price = priceAt(own?.prices ?? prices, at);
  const status = STATUS[race.status];

  const snapshot = (time: Epoch) => charts.counted[lastBy(charts.counted.length, (position) => charts.counted[position][0], time)] ?? null;
  const read = (say: (point: number[]) => string[]) => (time: Epoch) => {
    const point = snapshot(time);
    return point ? [...say(point), `Count as of ${dateTimeEt(point[1])}`] : ["No votes yet"];
  };
  const side = (party: string, value: number) => (value === 0 ? "Tie" : `${party}+${points(value)}`);
  const different = b !== undefined && candidates[a].party !== candidates[b].party;
  const label = (candidate: number) => (different ? { D: "D", R: "R", O: "Other" }[candidates[candidate].party] : candidates[candidate].name.split(" ").pop()!);
  const gapText = (value: number) => side(label(value > 0 ? a : b!), value);
  const marginGrid = charts.margin ? [
    { y: charts.margin.y(charts.edge), label: `${label(a)}+${charts.edge}` }, { y: charts.margin.y(0), label: "Even", strong: true }, { y: charts.margin.y(-charts.edge), label: `${label(b!)}+${charts.edge}` },
  ] : [];
  const order = candidates.map((_, position) => position).sort((x, y) => (race.votes ? race.votes[y] - race.votes[x] : 0) || x - y);
  const shown = order.slice(0, 6);
  const rest = order.slice(6);
  const restVotes = race.votes ? rest.reduce((total, position) => total + race.votes![position], 0) : null;

  return (
    <div className="split">
      <div className="side stack">
        <div className="row">
          <Chip kind={status.chip}>{status.text}</Chip>
          {race.inGap ? <Chip kind="dot">Gap: last count shown</Chip> : null}
          {contest.kind === "ranked-choice" ? <Chip kind="plain">First choices only</Chip> : null}
          <Chip kind={contest.final.certified ? "outline" : "dot"}>{contest.final.certified ? "Final count certified" : "Final count provisional"}</Chip>
        </div>
        {race.votes ? null : <p className="nodata">{noVotes(race)}</p>}
        <table className="tbl rp-candidates">
          <thead><tr><th>Candidate</th><th className="r">Votes</th><th className="r">Share</th></tr></thead>
          <tbody>
            {shown.map((position) => {
              const candidate = candidates[position];
              const won = race.call?.candidateId === candidate.id;
              const ahead = race.advanced.some((call) => call.candidateId === candidate.id);
              return (
                <tr key={candidate.id}>
                  <td><PartyMark party={candidate.party} /><strong>{candidate.name}</strong><div className="small">{candidate.partyLabel}{won ? " · called the winner" : ahead ? " · goes to the runoff" : ""}</div></td>
                  <td className="r num">{race.votes ? whole(race.votes[position]) : DASH}</td>
                  <td className="r num">{race.votes ? percent((race.votes[position] / race.total) * 100) : DASH}</td>
                </tr>
              );
            })}
            {rest.length ? <tr><td><span className="small">{rest.length} more</span></td><td className="r num">{whole(restVotes)}</td><td className="r num">{restVotes === null ? DASH : percent((restVotes / race.total) * 100)}</td></tr> : null}
          </tbody>
        </table>
        <dl className="kv">
          <dt>Lead</dt><dd className="num"><PartyMark party={leadParty(race)} />{leadText(race)}</dd>
          <dt>Share counted</dt><dd className="num">{shareCounted(race.share)}</dd>
          <dt>Count as of</dt><dd className="num">{dateTimeEt(race.asOf)}</dd>
          <dt>Market price</dt>
          <dd>{price ? <><span className="num">D {price.d === null ? DASH : `${Math.round(price.d * 100)}¢`} · R {price.r === null ? DASH : `${Math.round(price.r * 100)}¢`}</span><div className="small">Kalshi, hourly, {dateTimeEt(price.hour)}</div></> : priceState ?? "No market price at this moment"}</dd>
          {calls.map((entry) => (
            <div key={`${entry.at}${entry.kind}${entry.call.candidateId}`} className="rp-kv">
              <dt>{entry.kind === "withdrawn" ? "Call withdrawn" : entry.kind === "runoff" ? "Called to a runoff" : "Called"}</dt>
              <dd>{entry.at > at ? <span className="small">Later: </span> : null}<span className="num">{dateTimeEt(entry.at)}</span><div className="small">{entry.contest?.candidates.find((item) => item.id === entry.call.candidateId)?.name ?? "Candidate not in our record"}, by {entry.call.calledBy}{entry.kind === "withdrawn" || !entry.call.sourceTime ? "; time we first saw it" : ""}</div></dd>
            </div>
          ))}
        </dl>
        <Link className="btn rp-open" to={`${racePath(race.code)}?at=${at}`}>Open the race page</Link>
      </div>

      <div className="main stack rp-charts">
        {charts.counted.length ? (
          <>
            <div className="row rp-between"><h3 className="eyebrow">Votes counted</h3>
              <span className="legend">{charts.votes.lines.map((line, position) => { const item = candidates[position === 0 ? a : b]; return <span key={line.key}><i className={`rp-swatch ${line.className}`} /><PartyMark party={item.party} />{candidateName(item)}</span>; })}</span>
            </div>
            <Chart axis={axis} at={at} height={150} lines={charts.votes.lines} gaps={contest.gaps} grid={charts.votes.grid} calls={callTimes} onPosition={onPosition}
              readout={read((point) => [a, b].filter((position) => position !== undefined).map((position) => `${candidates[position].name} ${whole(point[position + 2])}`))}
              label={`Votes counted over the night, as stepped lines. At ${dateTimeEt(at)}: ${race.votes ? [a, b].filter((position) => position !== undefined).map((position) => `${candidates[position].name} ${whole(race.votes![position])}`).join(", ") : "no votes"}.`} />
            {charts.margin ? (
              <>
                <h3 className="eyebrow">Margin, in points of all votes</h3>
                <Chart axis={axis} at={at} height={110} lines={charts.margin.lines} gaps={contest.gaps} grid={marginGrid} calls={callTimes} onPosition={onPosition}
                  readout={read((point) => [gapText(charts.gap(point))])} label={`Margin as votes were counted, as a stepped line. At ${dateTimeEt(at)}: ${race.votes ? leadText(race) : "no votes"}.`} />
              </>
            ) : null}
            <h3 className="eyebrow">Share of the final count</h3>
            <Chart axis={axis} at={at} height={90} lines={charts.share.lines} gaps={contest.gaps} grid={charts.share.grid} calls={callTimes} onPosition={onPosition}
              readout={read((point) => [`${shareCounted((charts.total(point) / contest.final.total) * 100)} counted`])} label={`Share of the final count over the night, as a stepped line. At ${dateTimeEt(at)}: ${race.votes ? shareCounted(race.share) : "none"}.`} />
          </>
        ) : <p className="nodata">{contest.kind === "unopposed" ? "Unopposed, and no votes were reported, so there is no count to draw." : "We stored no counts for this race."}</p>}
        <div className="row rp-between"><h3 className="eyebrow">Market price (Kalshi, hourly)</h3>
          <span className="legend"><span><PartyMark party="D" />Democratic price</span><span><PartyMark party="R" />Republican price</span></span>
        </div>
        {charts.price.lines.length ? (
          <Chart axis={axis} at={at} height={100} lines={charts.price.lines} gaps={NO_GAPS} grid={charts.price.grid} calls={callTimes} onPosition={onPosition} dots
            readout={(time) => { const mark = priceAt(own?.prices ?? prices, time); return mark ? [`D ${mark.d === null ? DASH : `${Math.round(mark.d * 100)}¢`} · R ${mark.r === null ? DASH : `${Math.round(mark.r * 100)}¢`}`, `Hour of ${dateTimeEt(mark.hour)}`] : ["No price yet"]; }}
            label={`Kalshi market price, one separate mark for each hour. At ${dateTimeEt(at)}: ${price ? `Democratic ${price.d === null ? "no price" : `${Math.round(price.d * 100)} cents`}, Republican ${price.r === null ? "no price" : `${Math.round(price.r * 100)} cents`}` : "no price"}.`} />
        ) : <p className="nodata">{priceState ?? "Kalshi had no market price for this race."}</p>}
        <ChartTimes axis={axis} frames={index.night.frames} />
        <p className="small">
          Dark is the record up to this moment; pale is the rest. Each step holds until the next stored count. {contest.gaps.length ? `Hatched: no count was stored (${contest.gaps.map(([from, to]) => `${dateTimeEt(from).replace(" ET", "")} to ${dateTimeEt(to)}`).join("; ")}), so nothing is drawn there. ` : ""}
          Dashed line: called. Dotted line: where the steps change from 5 minutes to 1 hour. Prices are separate hourly marks and are not forecasts. Click a chart to go to that time.
          {charts.atEdge ? ` Very early margins beyond ${charts.edge} points are held at the edge.` : ""}
          {contest.kind === "ranked-choice" ? " This race uses ranked choice: these are first choices only, so the winner may differ." : ""}
        </p>
        {detail.isError ? <p className="small" role="alert">Showing counts at the replay's steps. The full record for this race could not be loaded. <button type="button" className="lnk" onClick={() => detail.refetch()}>Try again</button></p> : null}
        <SourceLine sources={detail.data?.meta.sources ?? sources} />
      </div>
    </div>
  );
}

export const RacePane = memo(function RacePane({ index, axis, race, at, prices, priceState, unknown, onPick, onClear, onSeek, sources }: {
  index: ReplayIndex; axis: Axis; race: RaceMoment | null; at: Epoch; prices: PricePoint[] | undefined; priceState: string | null; unknown: string | null;
  onPick: (code: RaceCode) => void; onClear: () => void; onSeek: (frame: number) => void; sources: SourceNote[];
}) {
  return (
    <Pane id="race" className="rp-race" title={race ? `One race: ${raceTitle(race.code)}` : "One race"} actions={race ? <button type="button" className="btn sm" onClick={onClear}>Close this race</button> : null}>
      <RaceBox index={index} onPick={onPick} unknown={unknown} />
      {race
        ? <RaceDetail key={race.code} index={index} axis={axis} race={race} at={at} prices={prices} priceState={priceState} onSeek={onSeek} sources={sources} />
        : <p className="small">Pick a race on the map, in a table or in the box to see its votes, margin, share counted and market price on one time line.</p>}
    </Pane>
  );
});
