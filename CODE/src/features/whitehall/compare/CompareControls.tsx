import type { ElectionInfo, Geography } from "../api/types";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { ElectionPair, PairNote } from "./ElectionPair";
import { FACTS, type FactKey } from "./facts";
import { GEOGRAPHY_LABELS, type GeographyChoice, type PairProblem, PRESETS } from "./pairs";
import type { CompareParams, Range, SetParams } from "./params";
import { stateName } from "./rows";

const STATES = [...Object.keys(STATE_NAMES), "DC"].sort((a, b) => stateName(a).localeCompare(stateName(b)));

/** One end of a range. Whole numbers only; empty means open-ended. */
function Bound({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <input type="text" inputMode="numeric" aria-label={label} placeholder="Any" value={value ?? ""}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, "").slice(0, 9);
        onChange(digits ? Number(digits) : null);
      }} />
  );
}

function RangeField({ fact, range, onChange }: { fact: (typeof FACTS)[number]; range: Range | undefined; onChange: (range: Range) => void }) {
  const { min, max } = range ?? { min: null, max: null };
  return (
    <fieldset className="cmp-range">
      <legend>{fact.label}</legend>
      <span className="small">{fact.unit}</span>
      <div>
        <Bound label={`${fact.label}, at least`} value={min} onChange={(value) => onChange({ min: value, max })} />
        <span aria-hidden="true">to</span>
        <Bound label={`${fact.label}, at most`} value={max} onChange={(value) => onChange({ min, max: value })} />
      </div>
      {min !== null && max !== null && min > max ? <span className="small" role="status">The first number is higher than the second, so nothing matches.</span> : null}
    </fieldset>
  );
}

/** What to compare, and which places. Everything here changes the summary, the map, the table and the chart together. */
export function CompareControls({ elections, from, to, geo, choices, problem, params, setParams, hasFacts }: {
  elections: ElectionInfo[];
  from: string;
  to: string;
  geo: Geography | null;
  choices: GeographyChoice[];
  problem: PairProblem | null;
  params: CompareParams;
  setParams: SetParams;
  /** False when this comparison came with no Census figures. */
  hasFacts: boolean;
}) {
  const setRange = (key: FactKey, range: Range) => setParams({ ranges: { ...params.ranges, [key]: range } });
  const active = Object.keys(params.ranges).length;
  const presets = PRESETS.filter((preset) => [preset.from, preset.to].every((id) => elections.some((election) => election.id === id)));
  return (
    <section className="cmp-controls" aria-label="What to compare">
      <div className="row">
        {presets.map((preset) => {
          const on = preset.from === from && preset.to === to && preset.geo === geo;
          return (
            <button key={preset.label} type="button" className="btn sm" aria-pressed={on}
              onClick={() => setParams({ from: preset.from, to: preset.to, geo: preset.geo, place: null }, true)}>
              {preset.label}
            </button>
          );
        })}
      </div>
      <div className="cmp-pickers">
        <ElectionPair from={from} to={to} elections={elections} onChange={(pair) => setParams({ from, to, ...pair }, true)} />
        <div className="field">
          <span id="cmp-geo">Compare by</span>
          <div className="seg" role="group" aria-labelledby="cmp-geo">
            {choices.map((choice) => (
              <button key={choice.geography} type="button" className="btn" aria-pressed={choice.geography === geo} disabled={!choice.available}
                onClick={() => setParams({ geo: choice.geography, place: null }, true)}>
                {GEOGRAPHY_LABELS[choice.geography]}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          State
          <select className="sel" value={params.state ?? ""} onChange={(event) => setParams({ state: event.target.value || null })}>
            <option value="">All states</option>
            {STATES.map((code) => <option key={code} value={code}>{stateName(code)}</option>)}
          </select>
        </label>
      </div>
      {problem ? <PairNote problem={problem} onSwap={() => setParams({ from: to, to: from }, true)} /> : null}
      {choices.some((choice) => choice.reason) ? <p className="small cmp-note">{choices.flatMap((choice) => choice.reason ?? []).join(" ")}</p> : null}
      <details className="disc" open={active > 0}>
        <summary>Filter by kind of place{active ? ` (${active} on)` : ""}</summary>
        <div>
          {hasFacts ? (
            <>
              <div className="cmp-ranges">
                {FACTS.map((fact) => <RangeField key={fact.key} fact={fact} range={params.ranges[fact.key]} onChange={(range) => setRange(fact.key, range)} />)}
              </div>
              {active ? <button type="button" className="lnk cmp-clear" onClick={() => setParams({ ranges: {} })}>Clear these filters</button> : null}
            </>
          ) : (
            <p className="small cmp-note">
              No Census figures came with this comparison, so it can’t be filtered this way.{" "}
              {active ? <button type="button" className="lnk" onClick={() => setParams({ ranges: {} })}>Clear these filters</button> : null}
            </p>
          )}
        </div>
      </details>
    </section>
  );
}
