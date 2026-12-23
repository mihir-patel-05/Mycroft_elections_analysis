import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fieldDates, formatShare, sampleDescription } from "@/features/polls/pollFormat";
import { pollsEnabled } from "@/lib/featureFlags";
import { webLink } from "@/lib/webLink";
import { asOfEt, PARTY_NAMES } from "../format";
import { NoData, Pane, PartyMark, ReadState } from "../ui/parts";
import { placeLabel, polledPlaces, PrimaryPollsError, PROBLEM_WORDS, seriesFor, usePrimaryPolls, type PrimaryPoll, type PrimaryPolls } from "./primaryPolls";

const FIRST = 6;

function PollRow({ poll }: { poll: PrimaryPoll }) {
  const [all, setAll] = useState(false);
  const link = webLink(poll.url);
  const more = poll.answers.length - FIRST;
  return (
    <li>
      <div className="h28-poll">
        <span className="h28-name">{link ? <a href={link} target="_blank" rel="noreferrer">{poll.pollster}</a> : poll.pollster}</span>
        <span className="small">{fieldDates(poll.startDate, poll.endDate)} · {sampleDescription(poll)}{poll.partisan ? ` · partisan poll (${poll.partisan})` : ""}</span>
      </div>
      <ul className="h28-answers" aria-label="Answers">
        {(all ? poll.answers : poll.answers.slice(0, FIRST)).map((answer) => <li key={answer.choice}>{answer.choice} <span className="num">{formatShare(answer.pct)}%</span></li>)}
        {more > 0 ? <li><button type="button" className="lnk" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${more} more`}</button></li> : null}
      </ul>
    </li>
  );
}

function PartyPolls({ data, party, state }: { data: PrimaryPolls; party: "D" | "R"; state: string | null }) {
  const series = seriesFor(data.series, party, state);
  return (
    <div>
      <h3 className="h3"><PartyMark party={party} />{PARTY_NAMES[party]}</h3>
      {series?.polls.length ? (
        <>
          <p className="small h28-gap">{series.total > series.polls.length ? `The newest ${series.polls.length} of ${series.total} polls` : `${series.total} ${series.total === 1 ? "poll" : "polls"}`}, {placeLabel(state)}</p>
          <ul className="rule-list h28-gap">{series.polls.map((poll) => <PollRow key={poll.id} poll={poll} />)}</ul>
        </>
      ) : <p className="nodata h28-gap">No public {PARTY_NAMES[party]} primary polls here yet.</p>}
    </div>
  );
}

/** What each pollster reported, newest first. No average and no leader: neither would be a pollster's own number. */
export function PrimaryPollsPane() {
  const polls = usePrimaryPolls();
  const [params, setParams] = useSearchParams();
  const data = polls.data;
  const places = data ? polledPlaces(data.series) : [null];
  const asked = params.get("place");
  const state = places.includes(asked) ? asked : null;
  const pick = (value: string) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (value) next.set("place", value);
    else next.delete("place");
    return next;
  }, { replace: true });
  const problem = polls.error instanceof PrimaryPollsError ? polls.error.problem : "failed";
  const credit = data ? webLink(data.attribution.url) : null;
  const licence = data ? webLink(data.attribution.licenseUrl) : null;

  return (
    <Pane id="polls" title="Newest primary polls" actions={places.length > 1 ? (
      <select className="sel" aria-label="Where the polls were taken" value={state ?? ""} onChange={(event) => pick(event.target.value)}>
        {places.map((place) => <option key={place ?? ""} value={place ?? ""}>{placeLabel(place)}</option>)}
      </select>
    ) : null}>
      {!pollsEnabled ? <NoData>Polls are switched off on this site.</NoData>
        : data ? (
          <>
            {data.series.length ? <div className="cols"><PartyPolls data={data} party="D" state={state} /><PartyPolls data={data} party="R" state={state} /></div>
              : <NoData>{data.syncedAt ? "No public 2028 primary polls have been published yet." : PROBLEM_WORDS.waiting}</NoData>}
            <p className="small h28-gap">Each poll is shown as its pollster reported it. We do not average them.</p>
            <p className="src">
              <b>Source</b>{credit ? <a href={credit} target="_blank" rel="noreferrer">{data.attribution.text}</a> : data.attribution.text}
              {licence ? <> (<a href={licence} target="_blank" rel="noreferrer">license</a>)</> : null}, {data.syncedAt ? <>read <span className="num">{asOfEt(data.syncedAt)}</span></> : "time not known"}
            </p>
          </>
        ) : polls.isError && problem !== "failed" ? <NoData>{PROBLEM_WORDS[problem]}</NoData>
          : <ReadState loading={polls.isPending} error={polls.error} what="primary polls" retry={() => void polls.refetch()} />}
    </Pane>
  );
}
