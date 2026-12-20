import { memo, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { parseRace, raceLabel, raceTitle } from "@/features/war-room/raceCodes";
import type { Epoch, RaceCode, SourceNote } from "../api/types";
import { racePath } from "../paths";
import { Pane } from "../ui/parts";
import type { Axis } from "./axis";
import type { PricePoint, RaceMoment, ReplayIndex } from "./engine";
import { RaceDetail } from "./RaceDetail";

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

export const RacePane = memo(function RacePane({ index, axis, race, at, prices, priceState, unknown, onPick, onClear, onSeek, sources }: {
  index: ReplayIndex; axis: Axis; race: RaceMoment | null; at: Epoch; prices: PricePoint[] | undefined; priceState: string | null; unknown: string | null;
  onPick: (code: RaceCode) => void; onClear: () => void; onSeek: (frame: number) => void; sources: SourceNote[];
}) {
  return (
    <Pane id="race" className="rp-race" title={race ? `One race: ${raceTitle(race.code)}` : "One race"} actions={race ? <button type="button" className="btn sm" onClick={onClear}>Close this race</button> : null}>
      <RaceBox index={index} onPick={onPick} unknown={unknown} />
      {race
        ? <RaceDetail key={race.code} index={index} axis={axis} race={race} at={at} prices={prices} priceState={priceState} onSeek={onSeek} sources={sources}
          link={<Link className="btn rp-open" to={`${racePath(race.code)}?at=${at}`}>Open the race page</Link>} />
        : <p className="small">Pick a race on the map, in a table or in the box to see its votes, margin, share counted and market price on one time line.</p>}
    </Pane>
  );
});
