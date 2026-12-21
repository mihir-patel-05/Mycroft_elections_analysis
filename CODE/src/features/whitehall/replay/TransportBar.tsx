import { memo, useEffect, useState } from "react";
import { dateTimeEt, timeEt } from "../format";
import type { Axis } from "./axis";
import type { Moment, ReplayIndex } from "./engine";
import { focusOf, keyAction } from "./keys";
import { Scrubber } from "./Scrubber";
import { SPEEDS, type Transport } from "./useTransport";

const dayName = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" });

const ICONS = {
  back: "M11 2 4 8l7 6z", forward: "M5 2l7 6-7 6z", play: "M4 2l10 6-10 6z", pause: "M3 2h4v12H3zM9 2h4v12H9z",
  previous: "M13 2 6 8l7 6zM3 2h2v12H3z", next: "M3 2l7 6-7 6zM11 2h2v12h-2z",
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={ICONS[name]} /></svg>;

/** Space, arrows, Home and End, unless what has focus uses them itself. */
function useKeys({ toggle, step, toCall, seek }: Transport, last: number) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const action = keyAction(event, focusOf(event.target));
      if (!action) return;
      event.preventDefault();
      if (action === "toggle") { if (!event.repeat) toggle(); }
      else if (action === "back") step(-1);
      else if (action === "forward") step(1);
      else if (action === "previous-call") toCall(-1);
      else if (action === "next-call") toCall(1);
      else seek(action === "start" ? 0 : last);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [toggle, step, toCall, seek, last]);
}

/** Says the moment once it settles, for a screen reader. Silent while playing, and when the slider says it already. */
function Announce({ moment, playing, total }: { moment: Moment; playing: boolean; total: number }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (playing) return;
    const timer = setTimeout(() => {
      if (!document.activeElement?.matches("[data-replay-scrubber]")) setText(`${dateTimeEt(moment.at)}. ${moment.called} of ${total} races called.`);
    }, 600);
    return () => clearTimeout(timer);
  }, [moment, playing, total]);
  return <p className="wh-sr" role="status">{text}</p>;
}

/** The controls stay on screen while the panes below scroll, because every pane shows this moment. */
export const TransportBar = memo(function TransportBar({ index, axis, moment, transport }: { index: ReplayIndex; axis: Axis; moment: Moment; transport: Transport }) {
  const { frames } = index.night;
  const { frame, playing, seek, toggle, step, toCall } = transport;
  const last = frames.length - 1;
  const total = moment.races.length;
  useKeys(transport, last);
  const firstCall = index.callFrames[0] ?? Infinity;
  const lastCall = index.callFrames[index.callFrames.length - 1] ?? -1;
  return (
    <section className="rp-bar" aria-label="Replay controls">
      <div className="rp-top">
        <div className="rp-clock">
          <span className="hl rp-time">{timeEt(moment.at)}</span>
          <span className="rp-day">{dayName.format(moment.at * 1000)}</span>
        </div>
        <div className="rp-buttons">
          <button type="button" className="btn" onClick={() => toCall(-1)} disabled={frame <= firstCall} aria-label="Previous call" title="Previous call (Shift + ←)"><Icon name="previous" /></button>
          <button type="button" className="btn" onClick={() => step(-1)} disabled={frame === 0} aria-label="Back one step" title="Back one step (←)"><Icon name="back" /></button>
          <button type="button" className="btn solid rp-play" onClick={toggle} title={playing ? "Pause (Space)" : "Play (Space)"}>
            <Icon name={playing ? "pause" : "play"} />{playing ? "Pause" : "Play"}
          </button>
          <button type="button" className="btn" onClick={() => step(1)} disabled={frame === last} aria-label="Forward one step" title="Forward one step (→)"><Icon name="forward" /></button>
          <button type="button" className="btn" onClick={() => toCall(1)} disabled={frame >= lastCall} aria-label="Next call" title="Next call (Shift + →)"><Icon name="next" /></button>
        </div>
        <p className="rp-tally">
          <strong className="num">{moment.called}</strong> of <span className="num">{total}</span> races called
          <span className="rp-closed"> · polls closed in <strong className="num">{moment.statesClosed}</strong> of <span className="num">{index.closings.size}</span> states</span>
        </p>
      </div>
      <Scrubber index={index} axis={axis} frame={frame} onSeek={seek} />
      <Announce moment={moment} playing={playing} total={total} />
    </section>
  );
});

/** Speed, the link and what the marks mean. These scroll away. */
export function TransportNotes({ index, axis, moment, transport, link }: { index: ReplayIndex; axis: Axis; moment: Moment; transport: Transport; link: () => string }) {
  const [copied, setCopied] = useState<{ at: number; url: string; ok: boolean } | null>(null);
  const copy = async () => {
    const url = link();
    let ok = true;
    try { await navigator.clipboard.writeText(url); } catch { ok = false; }
    setCopied({ at: moment.at, url, ok });
  };
  const here = copied?.at === moment.at ? copied : null;
  return (
    <div className="rp-notes">
      <div className="row">
        <div className="seg" role="group" aria-label="Speed">
          {SPEEDS.map(({ label, steps, name }) => (
            <button key={steps} type="button" className="btn sm num" aria-pressed={transport.steps === steps} aria-label={`${name}, ${steps} steps a second`} title={`${name}, ${steps} steps a second`} onClick={() => transport.setSteps(steps)}>{label}</button>
          ))}
        </div>
        <button type="button" className="btn sm" onClick={copy}>{here?.ok ? "Link copied" : "Copy link to this moment"}</button>
        <span className="wh-sr" role="status">{here?.ok ? "Link copied" : ""}</span>
        {here && !here.ok ? <label className="rp-link">Copy this link: <input readOnly value={here.url} onFocus={(event) => event.target.select()} /></label> : null}
      </div>
      <div className="legend">
        <span><i className="rp-key-call" />Calls (taller means more at once)</span>
        <span><i className="hatch-bg rp-key-gap" />Gap in the record (taller means more races)</span>
        {axis.breakFrame !== null ? <span><i className="rp-key-turn" />Steps are 5 minutes until {dateTimeEt(index.night.frames[axis.breakFrame])}, then 1 hour. Play skips later hours with no change.</span> : null}
        <span className="rp-keys">Keys: Space plays, ← → move a step, Shift + ← → move a call, Home and End go to the ends.</span>
      </div>
      {moment.inGap > 0 ? (
        <p className="rp-ingap hatch-bg"><span><strong>Gap in the record.</strong> No count was stored for <span className="num">{moment.inGap}</span> {moment.inGap === 1 ? "race" : "races"} at this moment. Each shows its last count, with that count's time. Nothing is filled in.</span></p>
      ) : null}
    </div>
  );
}
