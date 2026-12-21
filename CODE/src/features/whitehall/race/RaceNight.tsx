import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NotThere, useReplayRace } from "../api/client";
import type { RaceCode, SourceNote } from "../api/types";
import { dateTimeEt } from "../format";
import { replayPath } from "../paths";
import { NoData, Pane, ReadState } from "../ui/parts";
import { buildAxis, frameOf } from "../replay/axis";
import { buildIndex, momentAt, raceIn, type ReplayNight } from "../replay/engine";
import { RaceDetail } from "../replay/RaceDetail";
import { Scrubber } from "../replay/Scrubber";
import { raceNight, type RaceAnswer } from "./night";
import "../replay/replay.css";

/** The moment in the address, in epoch seconds as the replay writes it. */
const readAt = (search: URLSearchParams) => {
  const at = search.get("at");
  return at && /^\d{9,10}$/.test(at) ? Number(at) : null;
};

function Night({ code, night, answer, sources }: { code: RaceCode; night: ReplayNight; answer: RaceAnswer; sources: SourceNote[] }) {
  const index = useMemo(() => buildIndex(night), [night]);
  const axis = useMemo(() => buildAxis(night.frames), [night]);
  const [search, setSearch] = useSearchParams();
  const asked = readAt(search);
  const last = night.frames.length - 1;
  // It opens on the race's last change, so the final count shows at once, unless the link names a moment.
  const [frame, setFrame] = useState(() => (asked === null ? last : frameOf(night.frames, asked)));
  const at = night.frames[frame];
  // The address follows once the moment settles, so dragging doesn't redraw the whole page on every step.
  useEffect(() => {
    if (asked === at || (asked === null && frame === last)) return;
    const timer = window.setTimeout(() => setSearch((current) => {
      const next = new URLSearchParams(current);
      next.set("at", String(at));
      return next;
    }, { replace: true, preventScrollReset: true }), 400);
    return () => window.clearTimeout(timer);
  }, [asked, at, frame, last, setSearch]);
  const race = raceIn(index, momentAt(index, at), code)!;
  const seek = (next: number) => setFrame(Math.min(last, Math.max(0, next)));
  return (
    <div className="stack">
      <p className="row rp-between"><span className="h3 num">{dateTimeEt(at)}</span><span className="small">Drag, or use the arrow keys, to move through the count.</span></p>
      <Scrubber index={index} axis={axis} frame={frame} onSeek={seek} />
      <RaceDetail index={index} axis={axis} race={race} at={at} prices={answer.prices} onSeek={seek} sources={sources}
        priceState={answer.prices.length ? null : "No Democratic or Republican market price is stored for this race on the night."}
        link={<Link className="btn rp-open" to={replayPath(at, code)}>Open this moment in the replay</Link>} />
    </div>
  );
}

/** This race's count, margin, share counted and market prices over the night, with its own scrubber. */
export function RaceNight({ code }: { code: RaceCode }) {
  const read = useReplayRace(code);
  const answer = read.data?.data;
  const night = useMemo(() => (answer?.available ? raceNight(answer) : null), [answer]);
  return (
    <Pane id="night" className="rp-race" title="The night">
      {read.error instanceof NotThere ? <NoData>We hold no record of {code}'s night.</NoData>
        : <ReadState loading={read.isPending} error={read.error} what="this race's night" retry={() => void read.refetch()} />}
      {answer?.available === false ? <NoData>{answer.reason}</NoData> : null}
      {night && answer?.available ? <Night code={code} night={night} answer={answer} sources={read.data!.meta.sources} /> : null}
    </Pane>
  );
}
