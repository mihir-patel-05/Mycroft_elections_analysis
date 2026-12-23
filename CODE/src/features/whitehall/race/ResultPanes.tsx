import { WebLink } from "@/components/WebLink";
import { isUncountedUnopposed, type LiveRace } from "@/features/war-room/results/liveResults";
import { usePlace } from "../api/client";
import type { PlaceElection } from "../api/types";
import { asOfEt, dateEt, DASH, margin, PARTY_PLURALS, percent, swing, votes } from "../format";
import { Chip, NoData, Pane, PartyMark, ReadState, SourceLine } from "../ui/parts";
import { resultSources } from "./sources";
import { aboutRace } from "./useRace";
import {
  awaitingRunoff, certificationSteps, certifiedChange, decidingCount, leadOf, marginText, partyMargin, partyOf, partyWord, signed,
  type Count, type Step,
} from "./words";

const ROUND_TITLE: Record<Count["kind"], string> = { count: "Votes", runoff: "Runoff", "final-round": "Final round" };

/** One count as a table: candidates, votes, shares and a bar. Bars sit on one scale, from 0 to 100%. */
/** `marksWinner` is off for a first round or first choices, so the winner is marked once, where the seat was decided. */
function CountTable({ race, count, caption, advanced, marksWinner = true }: { race: LiveRace; count: Count; caption: string; advanced: Set<string>; marksWinner?: boolean }) {
  const uncounted = isUncountedUnopposed(race);
  return (
    <div className="tbl-box">
      <table className="tbl rc-count">
        <caption className="wh-sr">{caption}</caption>
        <thead><tr><th scope="col">Candidate</th><th scope="col" className="r">Votes</th><th scope="col" className="r">Share</th><th scope="col" className="rc-barcol"><span className="wh-sr">Share as a bar</span></th></tr></thead>
        <tbody>
          {count.rows.map(({ candidate, votes: cast, pct, won }) => (
            <tr key={candidate.id}>
              <th scope="row" className="rc-who">
                <PartyMark party={partyOf(candidate.party)} /><strong>{candidate.name}</strong>
                {won && marksWinner ? <> <Chip kind="solid">Winner</Chip></> : advanced.has(candidate.id) ? <> <Chip kind="outline">To the runoff</Chip></> : null}
                <div className="small">{partyWord(candidate)}{candidate.isIncumbent ? " · incumbent" : ""}{candidate.isWriteIn ? " · write-in" : ""}</div>
              </th>
              <td className="r num">{uncounted ? "Not counted" : votes(cast)}</td>
              <td className="r num">{uncounted ? DASH : percent(pct)}</td>
              <td className="rc-barcol"><span className="rc-bar" aria-hidden="true"><i className={`rc-fill ${partyOf(candidate.party).toLowerCase()}`} style={{ width: `${uncounted ? 0 : Math.min(100, pct)}%` }} /></span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The race's 2024 result here, or why there is none to set beside it. */
function Past({ code }: { code: string }) {
  const { house, state } = aboutRace(code);
  const place = usePlace(house ? code : state);
  const wanted = house ? "2024-house" : "2024-president";
  const label = house ? "2024 House here" : "2024 President here";
  const found: PlaceElection | undefined = place.data?.data.elections.find((item) => item.election.id === wanted && item.stage === "general" && !item.special);
  let value = DASH;
  let note: string;
  if (place.isPending) note = "Loading…";
  else if (place.error) note = "Could not load the 2024 result.";
  else if (!found) note = "No 2024 result held for this place.";
  else if (found.earlierLines) note = "Not comparable: the 2024 race was on earlier district lines.";
  else if (found.status === "unopposed") { value = "Unopposed"; note = found.note ?? "Only one major party ran."; }
  else if (found.status === "no-result" || found.margin === null) note = "No usable 2024 count.";
  else { value = margin(found.margin); note = `${found.candidates.slice(0, 2).map((candidate) => candidate.name).join(" against ")}`; }
  return (
    <div className="rc-stat">
      <p className="eyebrow">{label}</p>
      <p className="mid">{value}</p>
      <p className="small">{note}{place.error ? <> <button type="button" className="lnk" onClick={() => void place.refetch()}>Try again</button></> : null}</p>
    </div>
  );
}

/** Who won, by how much, and the count that decided it: a runoff's or a ranked-choice final round before the first. */
export function ResultPane({ code, race }: { code: string; race: LiveRace }) {
  const count = decidingCount(race);
  const first = count.kind === "count" ? null : decidingCount({ ...race, runoff: null, finalStatus: race.finalStatus ? { ...race.finalStatus, rankedChoiceFinalRound: undefined } : null });
  const advanced = new Set(awaitingRunoff(race).map((candidate) => candidate.id));
  const between = partyMargin(count);
  const lead = leadOf(count);
  const [a, b] = count.rows;
  const uncounted = isUncountedUnopposed(race);
  return (
    <Pane id="result" className="main" title={race.certified ? "The certified result" : "The result"}>
      <div className="stack">
        {count.kind !== "count" ? <h3 className="h3">{count.kind === "runoff" ? "The runoff, which decided the seat" : `Ranked-choice final round${count.round ? ` (round ${count.round})` : ""}`}</h3> : null}
        <CountTable race={race} count={count} caption={ROUND_TITLE[count.kind]} advanced={advanced} />
        {first ? (
          <>
            <h3 className="h3">{count.kind === "runoff" ? "The first round" : "First choices"}</h3>
            <CountTable race={race} count={first} caption={count.kind === "runoff" ? "The first round" : "First choices"} marksWinner={false}
              advanced={new Set(race.calls.filter((call) => call.kind === "ADVANCED").map((call) => call.candidateId))} />
          </>
        ) : null}
        {uncounted ? <NoData>Unopposed. The state prints no votes for a race with one candidate, so there is no count to show.</NoData> : null}
        <div className="cols-3 rc-stats">
          <div className="rc-stat">
            <p className="eyebrow">Margin{count.kind === "runoff" ? " in the runoff" : count.kind === "final-round" ? " in the final round" : ""}</p>
            <p className="mid">{uncounted ? DASH : marginText(count) ?? DASH}</p>
            <p className="small">{a && b && lead !== null ? `${votes(a.votes - b.votes)} votes${between === null ? ` between ${a.candidate.name} and ${b.candidate.name}` : ""}` : "Only one candidate ran."}</p>
          </div>
          <div className="rc-stat">
            <p className="eyebrow">Votes cast</p>
            <p className="mid">{uncounted ? DASH : votes(count.kind === "count" ? race.totalVotes : count.total)}</p>
            <p className="small">{count.kind === "runoff" ? `First round: ${votes(race.totalVotes)}` : count.kind === "final-round" ? `First choices: ${votes(race.totalVotes)}` : race.certified ? "Certified count" : "Unofficial count"}</p>
          </div>
          <Past code={code} />
        </div>
        <SourceLine sources={resultSources(race)}>{count.sourceUrl ? <WebLink href={count.sourceUrl}>{ROUND_TITLE[count.kind]} from the state</WebLink> : null}</SourceLine>
      </div>
    </Pane>
  );
}

const when = (step: Step) => (step.when === null ? "Date not recorded" : /^\d{4}-\d{2}-\d{2}$/.test(step.when) ? dateEt(`${step.when}T12:00:00Z`) : asOfEt(step.when));

/** The certification timeline we hold. Certified comes from the certification state, never from the status. */
export function CertificationPane({ race }: { race: LiveRace }) {
  const steps = certificationSteps(race);
  const status = race.finalStatus;
  return (
    <Pane id="certification" className="side" title="Certification">
      <div className="stack">
        {race.certified ? null : <NoData>No certification recorded yet.</NoData>}
        {steps.length ? (
          <ol className="rule-list rc-steps">
            {steps.map((step) => (
              <li key={step.key} className={step.certified ? "on" : undefined}>
                <span className="rc-step" aria-hidden="true" />
                <div>
                  <strong>{step.what}</strong> <span className="num small">{when(step)}</span>
                  {step.detail ? <div className="small">{step.detail}</div> : null}
                  {step.sourceUrl ? <div className="small"><WebLink href={step.sourceUrl}>The state's source</WebLink></div> : null}
                </div>
              </li>
            ))}
          </ol>
        ) : null}
        <dl className="kv">
          <dt>Where it stands</dt><dd>{status?.label ?? (race.certified ? "Certified" : "Unofficial")}</dd>
          {status?.notes && status.status !== "RECOUNT" && status.status !== "CONTESTED" ? <><dt>Note</dt><dd>{status.notes}</dd></> : null}
        </dl>
        <p className="src">An editor records each certification, recount and contest from the state's own source. Nothing here is estimated.</p>
      </div>
    </Pane>
  );
}

const margin2 = (value: number | null) => (value === null ? DASH : value === 0 ? "Tie" : `${value > 0 ? "D" : "R"}+${Math.abs(value).toFixed(2)}`);

/** The last unofficial count against the certified one, per candidate. Only when the API holds both. */
export function ChangePane({ race }: { race: LiveRace }) {
  const change = certifiedChange(race);
  if (!change) return null;
  // From the margins as shown, so the change always matches the two numbers beside it.
  const round2 = (value: number) => Math.round(value * 100) / 100;
  const moved = change.margin && change.margin.before !== null ? round2(round2(change.margin.after) - round2(change.margin.before)) : null;
  return (
    <Pane id="change" title="Unofficial against certified count">
      <div className="stack">
        <div className="tbl-box">
          <table className="tbl rc-change-tbl">
            <thead><tr><th scope="col">Candidate</th><th scope="col" className="r">Last unofficial</th><th scope="col" className="r">Certified</th><th scope="col" className="r">Change</th></tr></thead>
            <tbody>
              {change.rows.map((row) => (
                <tr key={row.candidateId}>
                  <th scope="row">{row.candidate ? <><PartyMark party={partyOf(row.candidate.party)} />{row.candidate.name}</> : "A candidate no longer listed"}</th>
                  <td className="r num">{row.before === null ? "Not in that count" : votes(row.before)}</td>
                  <td className="r num">{votes(row.after)}</td>
                  <td className="r num">{signed(row.change) ?? DASH}</td>
                </tr>
              ))}
              <tr className="rc-total"><th scope="row">All votes</th><td className="r num">{votes(change.total.before)}</td><td className="r num">{votes(change.total.after)}</td><td className="r num">{signed(change.total.change)}</td></tr>
              {change.margin ? <tr className="rc-total"><th scope="row">Margin</th><td className="r num">{margin2(change.margin.before)}</td><td className="r num">{margin2(change.margin.after)}</td><td className="r num">{moved === null ? DASH : moved === 0 ? "0.00" : `${Math.abs(moved).toFixed(2)} toward ${PARTY_PLURALS[moved > 0 ? "D" : "R"]}`}</td></tr> : null}
            </tbody>
          </table>
        </div>
        <p className="prose">
          Certification {change.total.change === 0 ? "left the total unchanged" : `${change.total.change > 0 ? "added" : "removed"} ${votes(Math.abs(change.total.change))} ${Math.abs(change.total.change) === 1 ? "vote" : "votes"}`}
          {moved === null ? "." : moved === 0 ? " and did not move the margin." : `, and the margin moved ${swing(moved)}.`}
        </p>
        <SourceLine sources={[{ name: "Last unofficial count", url: null, asOf: change.asOf }, { name: "The state's certified results", url: change.sourceUrl, asOf: race.certification?.certifiedAt ?? null }]} />
      </div>
    </Pane>
  );
}

/** While the shell's live results load or fail, the result panes say so in their place. */
export function ResultState({ loading, failed, off, retry }: { loading: boolean; failed: boolean; off: string | null; retry: () => void }) {
  if (off) return <NoData>{off}</NoData>;
  return <ReadState loading={loading} error={failed ? true : null} what="the result" retry={retry} />;
}
