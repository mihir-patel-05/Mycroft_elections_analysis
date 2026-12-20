import { Link } from "react-router-dom";
import { raceLabel } from "@/features/war-room/raceCodes";
import { targetSearch } from "@/features/war-room/links";
import { PATHS, replayPath } from "../paths";
import { Chip } from "../ui/parts";
import { ChangePane, CertificationPane, ResultPane, ResultState } from "./ResultPanes";
import { CandidatesPane, MoneyPane } from "./CandidatesPane";
import { ForecastPane } from "./ForecastPane";
import { LogPane } from "./LogPane";
import { MarketPane } from "./MarketPane";
import { PastMarginsPane } from "./PastMarginsPane";
import { PollsPane } from "./PollsPane";
import { ProfilePane } from "./ProfilePane";
import { RaceNight } from "./RaceNight";
import { RaceSignals } from "./RaceSignals";
import { RaceSwing } from "./RaceSwing";
import { SourcesFoot } from "./SourcesFoot";
import { WhenSeen } from "./WhenSeen";
import { aboutRace, raceWords, useHolder, useLiveRace } from "./useRace";
import { chipsOf, headline } from "./words";

const PARTS = [
  ["result", "Result"], ["certification", "Certification"], ["night", "The night"], ["swing", "Swing"], ["signals", "Signals"], ["candidates", "Candidates"],
  ["market", "Market"], ["money", "Money"], ["polls", "Polls"], ["past", "Past margins"], ["people", "People"], ["log", "Log"], ["sources", "Sources"],
];

const OFF: Record<string, string> = {
  off: "Live results are switched off on this site, so the result isn't shown.",
  "not-connected": "No results source is connected, so the result isn't shown.",
  "switched-off": "The results source was switched off, so the result isn't shown.",
};

/** One 2026 race: its result and certification first, then its night, its swing, the signals and the old dossier. */
export function RacePage({ code }: { code: string }) {
  const about = aboutRace(code);
  const live = useLiveRace(code);
  const holder = useHolder(code);
  const { race } = live;
  const ready = live.state.kind === "ready";
  const missing = ready && !race;
  return (
    <div className="rc">
      <header className="rc-head">
        <p className="eyebrow">{raceWords(code)}</p>
        <h1 className="h1 rc-title"><span className="num">{raceLabel(code)}</span> · {ready || race ? headline(race, holder) : live.state.kind === "loading" ? "Loading the result…" : "No result shown"}</h1>
        <div className="row rc-chips">{(ready ? chipsOf(race, about) : []).map((chip) => <Chip key={chip.text} kind={chip.kind}>{chip.text}</Chip>)}</div>
        <div className="row rc-actions">
          <Link className="btn sm" to={{ pathname: PATHS.map, search: targetSearch("", about.state, code) }}>Show on the map</Link>
          <Link className="btn sm" to={replayPath(null, code)}>Replay the night</Link>
          <Link className="btn sm" to={PATHS.races}>Every race</Link>
        </div>
      </header>
      <nav className="row rc-parts" aria-label="Parts of this page">
        {PARTS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
      </nav>

      {race ? (
        <>
          <div className="split">
            <ResultPane code={code} race={race} />
            <CertificationPane race={race} />
          </div>
          <ChangePane race={race} />
        </>
      ) : missing ? (
        <p className="nodata">The results source has not reported {raceLabel(code)}, so there is no result to show.</p>
      ) : (
        <ResultState loading={live.state.kind === "loading"} failed={live.state.kind === "unavailable"} off={OFF[live.state.kind] ?? null} retry={live.retry} />
      )}

      <WhenSeen id="night" title="The night" height={520}><RaceNight code={code} /></WhenSeen>
      <WhenSeen id="swing" title="Swing by county" height={520}><RaceSwing code={code} race={race} /></WhenSeen>
      <WhenSeen id="signals" title="Signals at the cut-off"><RaceSignals code={code} /></WhenSeen>
      <WhenSeen id="candidates" title="Candidates"><CandidatesPane code={code} /></WhenSeen>
      <WhenSeen id="market" title="Market price history"><MarketPane code={code} /></WhenSeen>
      <div className="cols rc-pairs">
        <WhenSeen id="money" title="Money"><MoneyPane code={code} /></WhenSeen>
        <WhenSeen id="polls" title="Polls"><PollsPane code={code} /></WhenSeen>
        <WhenSeen id="past" title="Past margins"><PastMarginsPane code={code} /></WhenSeen>
        <WhenSeen id="people" title="People"><ProfilePane code={code} /></WhenSeen>
        <WhenSeen id="log" title="Race log"><LogPane code={code} /></WhenSeen>
        <WhenSeen id="forecast" title="Your saved forecast"><ForecastPane code={code} /></WhenSeen>
      </div>
      <SourcesFoot race={race} house={about.house} />
    </div>
  );
}
