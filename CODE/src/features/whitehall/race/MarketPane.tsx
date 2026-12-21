import { useState } from "react";
import { historyByTicker, historyStart, useMarketHistory } from "@/features/election-monitor/marketHistory";
import { HOUR_MS } from "@/features/war-room/trace";
import { dateEt, dateTimeEt } from "../format";
import { NoData, Pane, PartyMark, ReadState, SourceLine } from "../ui/parts";
import { partyOf } from "./words";

const RANGES = [7, 14, 30];
const WIDTH = 1000;
const HEIGHT = 200;

/** One mark per stored hour, in the party's shape. Never joined: an hour with no price has no mark. */
function Marks({ series, start, end }: { series: Array<{ key: string; party: string | null; points: Array<[number, number]> }>; start: number; end: number }) {
  const x = (at: number) => ((at - start) / (end - start)) * WIDTH;
  const y = (cents: number) => HEIGHT - (cents / 100) * HEIGHT;
  return (
    <svg className="rc-marks" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {[0, 50, 100].map((cents) => <line key={cents} x1={0} x2={WIDTH} y1={y(cents)} y2={y(cents)} className={cents === 0 ? "rc-axis" : "rc-grid"} />)}
      {series.map((item) => {
        const party = partyOf(item.party).toLowerCase();
        return <g key={item.key} className={`rc-mk ${party}`}>{item.points.map(([at, cents]) => <rect key={at} x={x(at) - 3} y={y(cents) - 3} width={6} height={6} rx={party === "r" ? 3 : 0} />)}</g>;
      })}
    </svg>
  );
}

/** Each priced outcome's hourly Kalshi price over the last 7, 14 or 30 days. */
export function MarketPane({ code }: { code: string }) {
  const [days, setDays] = useState(14);
  const history = useMarketHistory([code], days);
  const byTicker = historyByTicker(history.data);
  const end = history.data ? Date.parse(history.data.to) : Date.now();
  const start = end - days * 24 * HOUR_MS;
  const stored = [...byTicker.values()].filter((item) => item.points.length > 0);
  const series = stored.map((item) => ({ key: item.ticker, label: item.outcome, party: item.party, points: item.points.map(([at, cents]) => [at, cents] as [number, number]) }));
  const first = historyStart(history.data);
  return (
    <Pane id="market" title="Market price history" actions={(
      <div className="seg" role="group" aria-label="How many days">
        {RANGES.map((value) => <button key={value} type="button" className="btn sm" aria-pressed={value === days} onClick={() => setDays(value)}>{value} days</button>)}
      </div>
    )}>
      <div className="stack">
        <ReadState loading={history.isPending} error={history.error} what="the market's price history" retry={() => void history.refetch()} />
        {history.data && series.length === 0 ? (
          <NoData>No Kalshi price is stored for this race in the last {days} days. A race's market is no longer read once it is settled; its prices on election night are in the night above.</NoData>
        ) : null}
        {series.length ? (
          <>
            <p className="legend">{series.map((item) => <span key={item.key}><PartyMark party={partyOf(item.party)} />{item.label}</span>)}</p>
            <Marks series={series} start={start} end={end} />
            <p className="row rc-between small num"><span>{dateEt(start / 1000)}</span><span>100¢ top, 0¢ bottom</span><span>{dateEt(end / 1000)}</span></p>
            <p className="wh-sr">{series.map((item) => `${item.label}: ${item.points[0][1]} cents on ${dateTimeEt(item.points[0][0] / 1000)}, ${item.points[item.points.length - 1][1]} cents on ${dateTimeEt(item.points[item.points.length - 1][0] / 1000)}`).join(". ")}</p>
          </>
        ) : null}
        <SourceLine sources={[{ name: "Kalshi", url: "https://kalshi.com", asOf: history.data?.to ?? null }]}>
          Market price, one mark for each stored hour; an hour with no price has no mark. Traded prices, not forecasts{first && first > start ? `. History starts ${dateEt(first / 1000)}` : ""}.
        </SourceLine>
      </div>
    </Pane>
  );
}
