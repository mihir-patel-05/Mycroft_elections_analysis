import { useNationalPolls, useVoteHubTrends, type NationalEnvironment, type VoteHubTrend, type VoteHubTrends } from "@/features/polls/nationalPolls";
import { fieldDates, sampleDescription, sampleLabel } from "@/features/polls/pollFormat";
import { PollsError, type PollsErrorCode } from "@/features/polls/polls";
import { nationalPollsEnabled } from "@/lib/featureFlags";
import { useWidth } from "../compare/useWidth";
import { asOfEt, margin, percent } from "../format";
import { Chip, NoData, Pane, ReadState } from "../ui/parts";
import { averageNote, genericBallotLine, isLate, monthly, netLabel, noTrend, scaleOf, seriesOf, spanOf, trendChart, trendDescription, trendOf, unavailable, type NationalSeries } from "./national";

const HEIGHT = 150;
const POLLS_SHOWN = 5;
const codeOf = (error: Error | null): PollsErrorCode | null => (error ? (error instanceof PollsError ? error.code : "UNAVAILABLE") : null);

function Trend({ series, points, scale, span }: { series: NationalSeries; points: VoteHubTrend["points"]; scale: [number, number]; span: [string, string] }) {
  const [box, width] = useWidth(380);
  const frame = { left: 32, right: width - 34, top: 8, bottom: HEIGHT - 22 };
  const chart = trendChart(points, scale, span, frame);
  return (
    <figure className="hm-trend">
      <figcaption className="small">
        <b>Trend: VoteHub's average</b>, not ours, by day
        <span className="hm-trend-keys">
          <span className="hm-trend-key"><i /> {series.answers[0]}</span>
          <span className="hm-trend-key second"><i /> {series.answers[1]}</span>
        </span>
      </figcaption>
      <div ref={box}>
        <svg className="ch" viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} role="img" aria-label={trendDescription(series, points)}>
          {chart.grid.map((line) => (
            <g key={line.value}>
              <line className="gr" x1={frame.left} x2={frame.right} y1={line.y} y2={line.y} />
              <text x={frame.left - 5} y={line.y + 3.5} textAnchor="end">{line.value}%</text>
            </g>
          ))}
          {chart.ticks.map((tick) => (
            <g key={tick.day}>
              <line className="gr" x1={tick.x} x2={tick.x} y1={frame.bottom} y2={frame.bottom + 4} />
              <text x={tick.x} y={HEIGHT - 6} textAnchor="middle">{tick.label}</text>
            </g>
          ))}
          <path className="hm-line second" d={chart.second} />
          <path className="hm-line" d={chart.first} />
          {chart.ends.map((end, index) => <text key={index} className="lab" x={frame.right + 5} y={end.y + 3.5}>{end.value.toFixed(1)}</text>)}
        </svg>
      </div>
      <details className="hm-trend-table">
        <summary>VoteHub's average as a table</summary>
        <div className="tbl-box" tabIndex={0} role="region" aria-label={`VoteHub's average, ${series.title}`}>
          <table className="tbl">
            <caption className="wh-sr">{series.title}: VoteHub's average on the first day of each month and on the last day we hold</caption>
            <thead><tr><th scope="col">Day</th><th scope="col" className="r">{series.answers[0]}</th><th scope="col" className="r">{series.answers[1]}</th></tr></thead>
            <tbody>{monthly(points).map(([day, first, second]) => <tr key={day}><td className="num">{asOfEt(day)}</td><td className="r num">{percent(first)}</td><td className="r num">{percent(second)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** A party committee's poll is named as one, in the same words for either party. */
function leftOut(poll: NationalSeries["recent"][number]) {
  if (poll.inAverage) return null;
  const sponsor = poll.partisan === "DEM" ? "Democratic sponsor, " : poll.partisan === "REP" ? "Republican sponsor, " : poll.partisan ? "Party sponsor, " : "";
  return `${sponsor}${sponsor ? "not" : "Not"} averaged`;
}

function Polls({ series, year }: { series: NationalSeries; year: number }) {
  if (!series.recent.length) return null;
  // As reported: a poll that gives 38 is not shown as 38.0.
  const share = (poll: NationalSeries["recent"][number], answer: string) => {
    const pct = poll.answers.find((item) => item.choice.toLowerCase() === answer.toLowerCase())?.pct ?? null;
    return percent(pct, pct === null || Number.isInteger(pct) ? 0 : 1);
  };
  return (
    <div className="tbl-box">
      <table className="tbl hm-polls">
        <caption className="wh-sr">{series.title}: the newest polls</caption>
        <thead><tr><th scope="col">Newest polls</th><th scope="col" className="r">{series.answers[0]}</th><th scope="col" className="r">{series.answers[1]}</th></tr></thead>
        <tbody>
          {series.recent.slice(0, POLLS_SHOWN).map((poll) => {
            const why = leftOut(poll);
            return (
              <tr key={poll.id}>
                <th scope="row">
                  {poll.url ? <a href={poll.url} target="_blank" rel="noreferrer">{poll.pollster}</a> : poll.pollster}
                  <span className="small">{fieldDates(poll.startDate, poll.endDate, year)} · <span title={sampleDescription(poll)}>{sampleLabel(poll)}</span>{why ? ` · ${why}` : ""}</span>
                </th>
                <td className="r num">{share(poll, series.answers[0])}</td>
                <td className="r num">{share(poll, series.answers[1])}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export interface TrendsRead { data: VoteHubTrends | undefined; loading: boolean; error: PollsErrorCode | null }

/** The pane's contents once the polls are in. Apart from the reads, so every state can be tested. */
export function NationalView({ data, trends, now }: { data: NationalEnvironment; trends: TrendsRead; now: number }) {
  const cards = seriesOf(data);
  const lines = cards.map((series) => trendOf(trends.data, series.trendKey)?.points ?? []);
  const [scale, span] = [scaleOf(lines), spanOf(lines)];
  const year = Number(data.asOf.slice(0, 4));
  return (
    <div className="stack hm-national">
      {isLate(data.fetchedAt, now) ? <div className="nodata" role="status">VoteHub has not been read since {asOfEt(data.fetchedAt)}, so newer polls may be missing.</div> : null}
      <div className="cols-3">
        {cards.map((series, index) => (
          <section key={series.title} className="stack" aria-label={series.title}>
            <h3 className="h3">{series.title}</h3>
            {series.net !== null ? (
              <div>
                <span className="mid">{netLabel(series.net)}</span>{" "}
                <span className="num">{percent(series.first)}</span> {series.answers[0].toLowerCase()}, <span className="num">{percent(series.second)}</span> {series.answers[1].toLowerCase()}
              </div>
            ) : <div><Chip kind="dash">No current average</Chip></div>}
            <p className="small">{averageNote(series)}</p>
            {lines[index].length ? <Trend series={series} points={lines[index]} scale={scale} span={span} />
              : trends.loading ? <p className="nodata" role="status">Loading the trend line…</p>
                : <NoData>{noTrend(trends.data ? null : trends.error)}</NoData>}
            <Polls series={series} year={year} />
          </section>
        ))}
      </div>
      <div className="hairtop">
        <h3 className="h3 hm-closed">2026 generic ballot <Chip kind="plain">Closed</Chip></h3>
        <p className="prose">{genericBallotLine(data.genericBallot.newestEndDate, trendOf(trends.data, "generic_ballot_2026"), margin)}</p>
      </div>
      <p className="src">
        <b>Source</b>
        <a href={data.source.homepageUrl} target="_blank" rel="noreferrer">Polls via VoteHub</a>, licensed <a href={data.source.licenseUrl} target="_blank" rel="noreferrer">CC BY 4.0</a>,
        read <span className="num">{asOfEt(data.fetchedAt)}</span>. Our average ({data.method}) takes each pollster's newest poll from the last {data.approval.windowDays} days,
        weighted by sample size and recency, without party-sponsored polls. The trend lines are VoteHub's own average, worked out another way, so the two can differ.
      </p>
    </div>
  );
}

/** What national polls say now: approval and favorability, their history, and the newest polls. Polls, not a forecast. */
export function NationalPane() {
  const polls = useNationalPolls();
  const trends = useVoteHubTrends();
  const error = codeOf(polls.error);
  return (
    <Pane title="National polls" id="national-polls" actions={<span className="small">What pollsters found. Not a forecast.</span>}>
      {!nationalPollsEnabled || error === "DISABLED" ? <NoData>{unavailable("DISABLED")}</NoData>
        : polls.data ? <NationalView data={polls.data} trends={{ data: trends.data, loading: trends.isLoading, error: codeOf(trends.error) }} now={Date.now()} />
          : error ? (
            <div className="nodata" role="alert">{unavailable(error)} <button type="button" className="lnk" onClick={() => void polls.refetch()}>Try again</button></div>
          ) : <ReadState loading error={null} what="national polls" />}
    </Pane>
  );
}
