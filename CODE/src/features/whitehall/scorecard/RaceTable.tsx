import { memo, useDeferredValue, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { raceLabel, raceTitle, STATE_NAMES } from "@/features/war-room/raceCodes";
import type { RaceCode, SignalScore, SourceNote } from "../api/types";
import { asOfEt, PARTY_NAMES } from "../format";
import { racePath, replayPath } from "../paths";
import { Chip, NoData, Pane, PartyMark } from "../ui/parts";
import { ResultChip } from "./Misses";
import { NO_FILTERS, writeSort, type Filters, type ParamPatch, type ScorecardParams, type Sort, type SortKey } from "./params";
import { errorText, favoured, finalMargin, matches, outcomeOf, signalOf, signalValue, sortRaces, type Outcome, type Race, type Said, type Scorecard, type SignalType, whyNotScored } from "./scores";
import { Sources } from "./Sources";

const VERDICTS: Record<Exclude<Outcome, "none">, { mark: string; word: string; ended: string }> = {
  right: { mark: "✓", word: "Right", ended: "That side won." },
  wrong: { mark: "✕", word: "Wrong", ended: "That side lost." },
  level: { mark: "=", word: "Level", ended: "It favoured no one, which does not count as right." },
};
const verdictOf = (said: Said) => VERDICTS[outcomeOf(said) as keyof typeof VERDICTS];
const Verdict = ({ said }: { said: Said }) => (
  <span className={`sc-verdict sc-${outcomeOf(said)}`}><i aria-hidden="true">{verdictOf(said).mark}</i>{verdictOf(said).word}</span>
);

function SignalCells({ signal, type, label }: { signal: Said | null; type: SignalType; label: string }) {
  if (!signal) return <><td className="sc-sig"><Chip kind="dash">Not scored</Chip></td><td className="r small"><span aria-hidden="true">–</span><span className="wh-sr">No error: {label} not scored</span></td></>;
  return (
    <>
      <td className="sc-sig">
        <span className="sc-said"><span className="num"><PartyMark party={signal.favours} label={type === "market price"} />{signalValue(type, signal.value, signal.favours)}</span><Verdict said={signal} /></span>
      </td>
      <td className="r num">{errorText(type, signal.error)}</td>
    </>
  );
}

function Detail({ race, signals }: { race: Race; signals: SignalScore[] }) {
  return (
    <div className="sc-detail stack">
      {signals.map((signal) => {
        const { id, label, type } = signal;
        const said = signalOf(race, id);
        return (
          <p key={id}>
            <b>{label}:</b> {said
              ? <>{said.favours ? `favoured ${favoured(type, said.value, said.favours)}` : `level, at ${signalValue(type, said.value, null)}`}{type === "poll average" ? ", newest poll ended " : ", as of "}<span className="num">{asOfEt(said.asOf)}</span>. {verdictOf(said).ended}</>
              : `not scored: ${whyNotScored(signal, race.code)?.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase()) ?? "no reason was recorded"}.`}
          </p>
        );
      })}
      <p className="row"><Link className="btn" to={racePath(race.code)}>Open the race page</Link><Link className="btn" to={replayPath(null, race.code)}>Replay the count</Link></p>
    </div>
  );
}

const Row = memo(function Row({ race, signals, selected, onSelect }: { race: Race; signals: SignalScore[]; selected: boolean; onSelect: (code: RaceCode | null) => void }) {
  return (
    <>
      <tr className={selected ? "sel" : undefined} data-race={race.code}>
        <th scope="row">
          <button type="button" className="lnk sc-race" aria-expanded={selected} onClick={() => onSelect(selected ? null : race.code)}>{raceLabel(race.code)}</button>
          <div className="small">{raceTitle(race.code)}</div>
        </th>
        <td>{race.winner ? <><PartyMark party={race.winner} />{PARTY_NAMES[race.winner]}<div className="small">{race.winnerName}</div></> : <Chip kind="dash">No winner recorded</Chip>}</td>
        <td className="num">{finalMargin(race)}</td>
        <td><ResultChip certified={race.certified} /></td>
        {signals.map(({ id, type, label }) => <SignalCells key={id} signal={signalOf(race, id)} type={type} label={label} />)}
      </tr>
      {selected ? <tr><td colSpan={4 + 2 * signals.length}><Detail race={race} signals={signals} /></td></tr> : null}
    </>
  );
});

function SortHead({ name, column, first, sort, set, className }: { name: string; column: SortKey; first: "up" | "down"; sort: Sort; set: (patch: ParamPatch) => void; className?: string }) {
  const active = sort.key === column;
  const descending = active ? !sort.descending : first === "down";
  return (
    <th scope="col" className={className} aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}>
      <button type="button" className="sort" onClick={() => set({ sort: column === "race" && !descending ? null : writeSort({ key: column, descending }) })}>
        {name} <span aria-hidden="true">{active ? (sort.descending ? "↓" : "↑") : "↕"}</span>
      </button>
    </th>
  );
}

function FilterBar({ params, signals, states, set }: { params: Filters; signals: SignalScore[]; states: string[]; set: (patch: ParamPatch) => void }) {
  return (
    <div className="sc-filters" role="search" aria-label="Filter the races">
      <label className="field">Find a race
        <input type="search" value={params.text} placeholder="PA-07, Ohio or a name" onChange={(event) => set({ q: event.target.value })} />
      </label>
      <label className="field">Office
        <select value={params.office ?? ""} onChange={(event) => set({ office: event.target.value })}>
          <option value="">House and Senate</option><option value="house">House</option><option value="senate">Senate</option>
        </select>
      </label>
      <label className="field">State
        <select value={params.state ?? ""} onChange={(event) => set({ state: event.target.value })}>
          <option value="">All states</option>
          {states.map((code) => <option key={code} value={code}>{STATE_NAMES[code] ?? code}</option>)}
        </select>
      </label>
      <label className="field">Result
        <select value={params.result ?? ""} onChange={(event) => set({ result: event.target.value })}>
          <option value="">Any result</option>
          {signals.map(({ id, label }) => (
            <optgroup key={id} label={label}>
              <option value={`${id}:right`}>{label}: right</option>
              <option value={`${id}:wrong`}>{label}: wrong</option>
              <option value={`${id}:level`}>{label}: level</option>
              <option value={`${id}:none`}>{label}: not scored</option>
            </optgroup>
          ))}
          <optgroup label="Count"><option value="certified">Certified</option><option value="provisional">Provisional</option></optgroup>
        </select>
      </label>
    </div>
  );
}

export function RaceTable({ card, params, set, sources }: { card: Scorecard; params: ScorecardParams; set: (patch: ParamPatch) => void; sources: SourceNote[] }) {
  // Typing stays quick: the rows catch up a moment after the box does.
  const late = useDeferredValue(params);
  const rows = useMemo(() => sortRaces(card.races.filter((race) => matches(race, late)), late.sort), [card.races, late]);
  const states = useMemo(() => [...new Set(card.races.map((race) => race.state))].sort((a, b) => (STATE_NAMES[a] ?? a).localeCompare(STATE_NAMES[b] ?? b)), [card.races]);
  const onSelect = useMemo(() => (code: RaceCode | null) => set({ race: code }), [set]);
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(params.race);

  // A link to a race opens with that race in view. Later clicks don't move the table under the reader.
  useEffect(() => {
    const row = opened.current ? box.current?.querySelector<HTMLElement>(`[data-race="${opened.current}"]`) : null;
    if (row && box.current) box.current.scrollTop = row.offsetTop - 60;
  }, []);

  const unscored = rows.filter((race) => race.signals.length === 0).length;
  const filtered = Boolean(params.office || params.state || params.result || params.text);
  const hidden = params.race !== null && !rows.some((race) => race.code === params.race);
  const clear = <button type="button" className="btn sm" onClick={() => set(NO_FILTERS)}>Clear filters</button>;

  return (
    <Pane title="Every race" id="races">
      <FilterBar params={params} signals={card.signals} states={states} set={set} />
      <div className="row sc-count">
        <span role="status">Showing <b className="num">{rows.length}</b> of <span className="num">{card.races.length}</span> races{unscored > 0 ? <>, <span className="num">{unscored}</span> of them not scored for any signal</> : null}.</span>
        {filtered ? clear : null}
      </div>
      {hidden ? <p className="nodata sc-gap">{raceLabel(params.race!)} is selected, but {card.races.some((race) => race.code === params.race) ? "the filters hide it" : "it is not in this scorecard"}.</p> : null}
      {rows.length === 0 ? <NoData>No race matches these filters.</NoData> : (
        <div className="tbl-box sc-races" role="region" aria-label="Every race and what each signal said" tabIndex={0} ref={box}>
          <table className="tbl">
            <thead>
              <tr>
                <SortHead name="Race" column="race" first="up" sort={params.sort} set={set} />
                <th scope="col">Winner</th>
                <SortHead name="Final margin" column="margin" first="up" sort={params.sort} set={set} />
                <th scope="col">Result</th>
                {card.signals.map(({ id, label, type }) => [
                  <SortHead key={`${id}.value`} name={label} column={`${id}.value`} first="down" sort={params.sort} set={set} className="sc-sig" />,
                  <SortHead key={`${id}.error`} name={type === "market price" ? "Squared error" : "Poll error"} column={`${id}.error`} first="down" sort={params.sort} set={set} className="r" />,
                ])}
              </tr>
            </thead>
            <tbody>{rows.map((race) => <Row key={race.code} race={race} signals={card.signals} selected={race.code === params.race} onSelect={onSelect} />)}</tbody>
          </table>
        </div>
      )}
      <div className="legend sc-after">
        <span><PartyMark party="D" />Democratic</span><span><PartyMark party="R" />Republican</span><span><PartyMark party="O" />Other</span>
        <span><Chip kind="dash">Not scored</Chip> no usable value at the cut-off, or no contest to score. The reasons are counted under "Scores by signal".</span>
      </div>
      <p className="small sc-after">Final margin sorts by how close the race was, whoever won. "No margin" means the race did not have both a Democrat and a Republican. Squared error runs from 0 to 1, poll error is in points, and lower is better for both.</p>
      <Sources sources={sources} />
    </Pane>
  );
}
