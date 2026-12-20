import { memo, useEffect, useMemo, useRef, useState } from "react";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { useCount } from "../api/client";
import type { CountRow, Epoch, Milestone } from "../api/types";
import { DASH, dateTimeEt, margin, shareCounted, swing, timeEt, votes as whole } from "../format";
import { Chip, NoData, Pane, PartyMark, ReadState, SourceLine } from "../ui/parts";
import type { ReplayAddress } from "./address";
import { frameNear, type Axis } from "./axis";
import { Chart, ChartTimes } from "./Chart";
import { roundUp, scale, stepPath } from "./chartPaths";
import { countAt, sortCount, summarise, type CountLine, type CountMoment, type CountSort } from "./count";
import { SortHeader } from "./SortHeader";
import { elapsed, milestone, sideMargin } from "./words";

type Choice = ReplayAddress["count"];

/** Starts loading when the pane is near the screen, so the top of the page never waits for it. */
function useNear() {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !ref.current) return;
    const watch = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: "600px" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [near]);
  return [ref, near] as const;
}

const short = (text: string) => text.replace(/ ET$/, "");

function MilestoneCell({ value, pollsClose, passed }: { value: Milestone; pollsClose: Epoch | null; passed: boolean }) {
  const { when, after } = milestone(value, pollsClose);
  const [from, to] = short(when).split(" to ");
  return (
    <td className="rp-ms">
      <span className="num">{value ? <span className={`ms ${passed ? "on" : ""}`} aria-hidden="true" /> : null}{from}{to ? <><br />to {to}</> : null}</span>
      {value ? <span className="wh-sr">{passed ? ", reached by this moment" : ", later than this moment"}</span> : null}
      {after ? <div className="small">{after}</div> : null}
    </td>
  );
}

const milestoneEnd = (value: Milestone) => (!value ? Infinity : "at" in value ? value.at : value.to);

/** Only redrawn when this place's count, state or milestones change. */
const Row = memo(function Row({ row, share: counted, marginNow, open, stale, asOf, p50, p90, p99, selected, onSelect }: {
  row: CountRow; selected: boolean; onSelect: (place: string) => void; p50: boolean; p90: boolean; p99: boolean; marginNow: number | null;
} & Pick<CountMoment, "share" | "open" | "stale" | "asOf">) {
  const now = sideMargin(marginNow);
  const final = sideMargin(row.finalMargin);
  const shift = sideMargin(row.shift);
  return (
    <tr className={selected ? "sel" : ""}>
      <td>
        <button type="button" className="lnk" aria-pressed={selected} onClick={() => onSelect(row.place)}>{row.name}</button>
        <div className="small">{row.certified ? "Certified" : <Chip kind="dot">Provisional</Chip>}</div>
        {row.wentDown ? <div className="small">The count went down at least once</div> : null}
      </td>
      <td>
        {counted === null
          ? <Chip kind={open ? "dash" : "hatch"}>{open ? "Polls open" : "No votes yet"}</Chip>
          : <>
              <div className="rp-bar-cell"><span className="rp-sharebar hatch-bg" aria-hidden="true"><span style={{ width: `${Math.min(100, counted)}%` }} /></span><strong className="num">{shareCounted(counted)}</strong></div>
              <div className="small num">{short(dateTimeEt(asOf))}{stale ? <> <Chip kind="dot">Gap</Chip></> : null}</div>
            </>}
      </td>
      <MilestoneCell value={row.p50} pollsClose={row.pollsClose} passed={p50} />
      <MilestoneCell value={row.p90} pollsClose={row.pollsClose} passed={p90} />
      <MilestoneCell value={row.p99} pollsClose={row.pollsClose} passed={p99} />
      <td className="r num">{now.party ? <PartyMark party={now.party} /> : null}{now.text}</td>
      <td className="r num">{final.party ? <PartyMark party={final.party} /> : null}{final.text}</td>
      <td className="r rp-shift">{shift.party ? <PartyMark party={shift.party} /> : null}{swing(row.shift)}</td>
    </tr>
  );
});

function SelectedPlace({ line, axis, frames, at, onSeek }: { line: CountLine; axis: Axis; frames: Epoch[]; at: Epoch; onSeek: (frame: number) => void }) {
  const { row, now } = line;
  const end = frames[frames.length - 1];
  const charts = useMemo(() => {
    const counted = row.points.filter(([, count]) => count > 0);
    const most = Math.max(100, ...counted.map(([, count]) => (count / row.finalTotal) * 100));
    const yShare = scale(0, most, 120);
    const gap = ([, count, d, r]: CountRow["points"][number]) => ((d - r) / count) * 100;
    const edge = roundUp(Math.max(5, ...counted.filter(([, count]) => count >= row.finalTotal * 0.05).map((point) => Math.abs(gap(point)))));
    const yGap = scale(-edge, edge, 100);
    return {
      edge, atEdge: counted.some((point) => Math.abs(gap(point)) > edge),
      share: [{ key: "share", className: "rp-lineInk", path: stepPath(counted.map((point) => [point[0], (point[1] / row.finalTotal) * 100]), row.gaps, end, axis, yShare) }],
      shareGrid: [90, 50, 0].map((value) => ({ y: yShare(value), label: `${value}%`, strong: value === 0 })),
      margin: [{ key: "margin", className: "rp-lineInk", path: stepPath(counted.map((point) => [point[0], gap(point)]), row.gaps, end, axis, yGap) }],
      marginGrid: [{ y: yGap(edge), label: `D+${edge}` }, { y: yGap(0), label: "Even", strong: true }, { y: yGap(-edge), label: `R+${edge}` }],
    };
  }, [row, axis, end]);
  const onPosition = useMemo(() => (position: number) => onSeek(frameNear(axis, frames, position)), [axis, frames, onSeek]);
  const read = (say: (moment: CountMoment) => string) => (time: Epoch) => {
    const then = countAt(row, time);
    return then.votes === null ? ["No votes yet"] : [say(then), `Count as of ${dateTimeEt(then.asOf)}`];
  };
  return (
    <aside className="side stack" aria-label={`Selected place: ${row.name}`}>
      <div><p className="eyebrow">Selected place</p><h3 className="h2">{row.name}</h3></div>
      <div className="row rp-between"><span className="eyebrow">Share of the final count</span><strong className="num">{shareCounted(now.share)}</strong></div>
      <Chart axis={axis} at={at} height={120} lines={charts.share} gaps={row.gaps} grid={charts.shareGrid} onPosition={onPosition} readout={read((then) => `${shareCounted(then.share)} counted`)}
        label={`Share of the final count in ${row.name}, as a stepped line. ${now.share === null ? "No votes yet" : shareCounted(now.share)} at ${dateTimeEt(at)}.`} />
      <div className="row rp-between"><span className="eyebrow">Margin as the count came in</span><strong className="num">{margin(now.margin)}</strong></div>
      <Chart axis={axis} at={at} height={100} lines={charts.margin} gaps={row.gaps} grid={charts.marginGrid} onPosition={onPosition} readout={read((then) => margin(then.margin))}
        label={`Margin in ${row.name} as the count came in, as a stepped line. ${margin(row.marginAt10)} with 10% counted, ${margin(row.finalMargin)} at the end.`} />
      <ChartTimes axis={axis} frames={frames} narrow />
      <dl className="kv">
        <dt>Last polls closed</dt><dd className="num">{row.pollsClose === null ? "Not known" : dateTimeEt(row.pollsClose)}</dd>
        <dt>Votes at this moment</dt><dd className="num">{now.votes === null ? "None yet" : whole(now.votes)}</dd>
        <dt>Final count</dt><dd><span className="num">{whole(row.finalTotal)}</span>, {row.certified ? "certified by the state" : "not certified yet, so every share here is provisional"}</dd>
        <dt>Margin with 10% counted</dt><dd className="num">{margin(row.marginAt10)}</dd>
        <dt>Final margin</dt><dd className="num">{margin(row.finalMargin)}</dd>
        <dt>Shift, 10% to final</dt><dd>{swing(row.shift)}</dd>
      </dl>
      <p className="small">
        Dark is the record up to this moment; pale is the rest. A shift says which way the margin moved as more votes were counted. It claims no cause.
        {row.gaps.length ? " Hatched: no count was stored, so nothing is drawn there, and a share passed inside it is given as a range." : ""}
        {row.wentDown ? " The count went down at least once, as it does when a place corrects it. It is shown as it was stored." : ""}
        {charts.atEdge ? ` Very early margins beyond ${charts.edge} points are held at the edge.` : ""}
      </p>
    </aside>
  );
}

interface CountProps {
  choice: Choice; year: number; axis: Axis; frames: Epoch[]; at: Epoch; onSeek: (frame: number) => void;
  /** The place to open on until one is picked: the state of the race being looked at. */
  first: string | null;
}

function Count({ choice, year, axis, frames, at, onSeek, first }: CountProps) {
  const read = useCount(choice.office, choice.state, year);
  const [sort, setSort] = useState<{ key: CountSort; direction: 1 | -1 }>({ key: "name", direction: 1 });
  const [place, setPlace] = useState<string | null>(null);
  const answer = read.data?.data;
  const rows = answer?.available ? answer.rows : null;
  const lines = useMemo(() => rows?.map((row): CountLine => ({ row, now: countAt(row, at) })) ?? [], [rows, at]);
  const sorted = useMemo(() => sortCount(lines, sort.key, sort.direction), [lines, sort]);
  const total = useMemo(() => summarise(lines), [lines]);

  if (!answer) return <ReadState loading={read.isPending} error={read.error} what="how the count came in" retry={() => read.refetch()} />;
  if (answer.available === false) return <NoData>{answer.reason}</NoData>;
  const places = choice.state ? "counties" : "states";
  if (!lines.length) return <NoData>We stored no {choice.office === "senate" ? "Senate" : "House"} count by county for {STATE_NAMES[choice.state!] ?? choice.state}.</NoData>;
  const selected = lines.find((line) => line.row.place === place) ?? lines.find((line) => line.row.place === first) ?? lines[0];
  const header = (key: CountSort, label: string, right = false) => (
    <SortHeader label={label} right={right} sorted={sort.key === key ? sort.direction : 0} onSort={() => setSort((now) => ({ key, direction: now.key === key ? (now.direction === 1 ? -1 : 1) : key === "share" ? -1 : 1 }))} />
  );
  return (
    <>
      <div className="cols-3 rp-summary">
        <div><div className="eyebrow">Counted, all {places} below</div><div className="mid">{shareCounted(total.share)}</div><div className="small">of the final count</div></div>
        <div><div className="eyebrow">Past 50%, 90%, 99%</div><div className="mid">{total.past.p50} · {total.past.p90} · {total.past.p99}</div><div className="small">of <span className="num">{lines.length}</span> {places}</div></div>
        <div><div className="eyebrow">Middle time to 90%</div><div className="mid">{total.medianTo90 === null ? DASH : total.medianTo90 < 0 ? "Before close" : elapsed(total.medianTo90)}</div><div className="small">after polls closed{total.timed < lines.length ? <>, for the <span className="num">{total.timed}</span> {places} with a known time</> : ""}</div></div>
      </div>
      <div className="split">
        <div className="main">
          <div className="tbl-box rp-counttable" tabIndex={0} role="region" aria-label="How the count came in">
            <table className="tbl">
              <thead><tr>
                {header("name", choice.state ? "County" : "State")}{header("share", "Counted")}{header("p50", "To 50%")}{header("p90", "To 90%")}{header("p99", "To 99%")}
                {header("now", "Margin now", true)}{header("final", "Final margin", true)}{header("shift", "Shift, 10% to final", true)}
              </tr></thead>
              <tbody>
                {sorted.map(({ row, now }) => (
                  <Row key={row.place} row={row} share={now.share} open={now.open} stale={now.stale} asOf={now.asOf} marginNow={now.margin}
                    p50={milestoneEnd(row.p50) <= at} p90={milestoneEnd(row.p90) <= at} p99={milestoneEnd(row.p99) <= at} selected={row === selected.row} onSelect={setPlace} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="legend rp-legend">
            <span><span className="ms on" />Reached by this moment</span><span><span className="ms" />Reached later</span>
            <span><Chip kind="dot">Provisional</Chip> Final count not certified yet</span>
            <span>All times are Eastern. Under each, the time since the last polls closed there.</span>
          </div>
        </div>
        <SelectedPlace line={selected} axis={axis} frames={frames} at={at} onSeek={onSeek} />
      </div>
      <SourceLine sources={read.data!.meta.sources}>Counted is votes at the moment divided by the final count. The feed's own "percent reporting" is not used.</SourceLine>
    </>
  );
}

export const CountPane = memo(function CountPane({ states, choice, onChoice, ...rest }: CountProps & {
  /** States with a race in each chamber, for the county list. */
  states: { senate: string[]; house: string[] };
  onChoice: (choice: Choice) => void;
}) {
  const [ref, near] = useNear();
  return (
    <Pane id="count" title={`How the count came in at ${timeEt(rest.at)}`} actions={
      <>
        <div className="seg" role="group" aria-label="Which votes">
          {(["senate", "house"] as const).map((office) => (
            <button key={office} type="button" className="btn sm" aria-pressed={choice.office === office} onClick={() => onChoice({ office, state: choice.state && states[office].includes(choice.state) ? choice.state : null })}>{office === "senate" ? "Senate" : "House"}</button>
          ))}
        </div>
        <select className="sel" aria-label="Places" value={choice.state ?? ""} onChange={(event) => onChoice({ office: choice.office, state: event.target.value || null })}>
          <option value="">States</option>
          {states[choice.office].map((state) => <option key={state} value={state}>{STATE_NAMES[state]} counties</option>)}
        </select>
      </>
    }>
      <div ref={ref} className="stack">
        {near ? <Count key={`${choice.office}${choice.state}`} choice={choice} {...rest} /> : <p className="nodata">This loads when you reach it.</p>}
      </div>
    </Pane>
  );
});
