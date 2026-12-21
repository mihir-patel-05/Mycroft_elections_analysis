import type { UseQueryResult } from "@tanstack/react-query";
import type { RaceOutsideSpending } from "@/lib/api";
import { committeeName, formatShortDate } from "@/features/election-monitor/constants";
import { historyByTicker, useMarketHistory } from "@/features/election-monitor/marketHistory";
import type { MonitorCandidate } from "@/features/election-monitor/types";
import type { KalshiMarket } from "@/features/election-monitor/useKalshiLive";
import { cents } from "@/features/war-room/seatTally";
import { changeOver, signedPoints } from "@/features/war-room/trace";
import { TARGET_DAYS } from "@/features/war-room/queries";
import { noPricesText } from "@/features/war-room/useBoard";
import { DASH } from "../format";
import { NoData, Pane, PartyMark, ReadState, SourceLine } from "../ui/parts";
import { money } from "./dossier";
import { useCandidates, useMarkets } from "./useDossier";

type Spending = UseQueryResult<RaceOutsideSpending>;

/** Outside money for and against one candidate. Undefined when the FEC's Schedule E isn't loaded; never netted. */
function outsideFor(spending: Spending, candidate: MonitorCandidate | null) {
  const data = spending.data;
  if (!candidate || !data || data.coverage.status === "not_synced") return undefined;
  return data.candidates.find((item) => item.candidateId && item.candidateId === candidate.fecId) ?? { support: 0, oppose: 0 };
}
const sum = (value: number | null | undefined) => (value === null || value === undefined ? DASH : money(value));

function Card({ candidate, side, market, change, spending }: { candidate: MonitorCandidate | null; side: "D" | "R"; market: KalshiMarket | undefined; change: number | null; spending: Spending }) {
  const label = side === "D" ? "Democrat" : "Republican";
  if (!candidate) return <div className="rc-card"><p className="eyebrow"><PartyMark party={side} />{label}</p><NoData>No {label} is on file with the FEC for this race.</NoData></div>;
  const outside = outsideFor(spending, candidate);
  const outsideText = (value: number | undefined) => (spending.isPending ? "Loading…" : outside === undefined ? "Not loaded" : money(value ?? 0));
  return (
    <div className="rc-card stack">
      <p className="eyebrow"><PartyMark party={side} />{label} · {candidate.ballotStatus === "UNCONFIRMED" ? "ballot unconfirmed" : "on the ballot"}</p>
      <h3 className="h3">{candidate.name}</h3>
      <p className="small">{[candidate.isIncumbent ? "Incumbent" : null, candidate.fundingThrough ? `FEC reports through ${formatShortDate(candidate.fundingThrough)}` : "No FEC report on file"].filter(Boolean).join(" · ")}</p>
      <dl className="kv">
        <dt>Market price</dt>
        <dd className="num">{market?.pricePercent != null ? cents(market.pricePercent) : DASH}<div className="small">Kalshi, last traded{change === null ? "" : ` · ${signedPoints(change)} in 24 hours`}</div></dd>
        <dt>Receipts</dt><dd className="num">{sum(candidate.receipts)}</dd>
        <dt>Cash on hand</dt><dd className="num">{sum(candidate.cashOnHand)}</dd>
        <dt>Outside money for</dt><dd className="num">{outsideText(outside?.support)}</dd>
        <dt>Outside money against</dt><dd className="num">{outsideText(outside?.oppose)}</dd>
      </dl>
    </div>
  );
}

/** The Democrat and the Republican on file with the FEC, with their market price and money. */
export function CandidatesPane({ code }: { code: string }) {
  const { contests, picked, spending } = useCandidates(code);
  const { board, markets } = useMarkets(code);
  const history = useMarketHistory([code], TARGET_DAYS);
  const byTicker = historyByTicker(history.data);
  const priced = (side: "D" | "R") => markets.find((market) => market.party === side);
  const change = (market: KalshiMarket | undefined) => (market ? changeOver(byTicker.get(market.ticker)?.points ?? [], 24) : null);
  const others = markets.filter((market) => market.party !== "D" && market.party !== "R" && market.pricePercent !== null);
  return (
    <Pane id="candidates" title="Candidates">
      <div className="stack">
        <ReadState loading={contests.isPending} error={contests.error} what="the candidates" retry={() => void contests.refetch()} />
        {contests.data ? (
          <div className="cols">
            <Card candidate={picked.d} side="D" market={priced("D")} change={change(priced("D"))} spending={spending} />
            <Card candidate={picked.r} side="R" market={priced("R")} change={change(priced("R"))} spending={spending} />
          </div>
        ) : null}
        {picked.others > 0 ? <p className="small">{picked.others} more FEC filers are on file for this race.</p> : null}
        {others.length ? <p className="small">Kalshi also prices {others.map((market) => `${market.outcome} at ${cents(market.pricePercent!)}`).join(", ")}.</p> : null}
        {board.marketCount === null ? <p className="small">{noPricesText(board.status)}</p> : null}
        <SourceLine sources={[{ name: "FEC", url: "https://www.fec.gov", asOf: null }, { name: "Kalshi market prices, not forecasts", url: "https://kalshi.com", asOf: null }]} />
      </div>
    </Pane>
  );
}

/** Candidate money and outside money, side by side on one scale. Support and opposition are never netted. */
export function MoneyPane({ code }: { code: string }) {
  const { contests, picked, spending } = useCandidates(code);
  const { d, r } = picked;
  const data = spending.data;
  const synced = data && data.coverage.status !== "not_synced";
  const dOut = synced ? outsideFor(spending, d) : undefined;
  const rOut = synced ? outsideFor(spending, r) : undefined;
  const rows = [
    { label: "Receipts", d: d?.receipts ?? null, r: r?.receipts ?? null },
    { label: "Cash on hand", d: d?.cashOnHand ?? null, r: r?.cashOnHand ?? null },
    { label: "Outside money for", d: dOut?.support ?? null, r: rOut?.support ?? null },
    { label: "Outside money against", d: dOut?.oppose ?? null, r: rOut?.oppose ?? null },
  ];
  const most = Math.max(1, ...rows.flatMap((row) => [row.d ?? 0, row.r ?? 0]));
  const through = [d?.fundingThrough, r?.fundingThrough].filter((value): value is string => Boolean(value)).sort().pop();
  return (
    <Pane id="money" title="Money">
      <div className="stack">
        <ReadState loading={contests.isPending} error={contests.error} what="the candidates" retry={() => void contests.refetch()} />
        {!contests.data ? null : !d && !r ? <NoData>No candidates are on file with the FEC for this race.</NoData> : (
          <div className="tbl-box">
            <table className="tbl rc-money">
              <thead><tr><th scope="col"><span className="wh-sr">What</span></th><th scope="col" className="r"><PartyMark party="D" />{d?.name ?? "No Democrat on file"}</th><th scope="col"><PartyMark party="R" />{r?.name ?? "No Republican on file"}</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td className="r"><span className="num">{sum(row.d)}</span><span className="rc-bar rc-left" aria-hidden="true"><i className="rc-fill d" style={{ width: `${((row.d ?? 0) / most) * 100}%` }} /></span></td>
                    <td><span className="num">{sum(row.r)}</span><span className="rc-bar" aria-hidden="true"><i className="rc-fill r" style={{ width: `${((row.r ?? 0) / most) * 100}%` }} /></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ReadState loading={spending.isPending} error={spending.error} what="outside spending" retry={() => void spending.refetch()} />
        {data?.coverage.status === "not_synced" ? <NoData>The FEC's independent expenditures (Schedule E) aren't loaded yet, so outside money isn't shown.</NoData> : null}
        {synced ? (
          <>
            <h3 className="h3">Top outside spenders</h3>
            {data.topSpenders.length ? (
              <ul className="rule-list">
                {data.topSpenders.slice(0, 5).map((spender) => (
                  <li key={spender.committeeId} className="row rc-between">
                    <span title={spender.committeeName}>{committeeName(spender.committeeName)}</span>
                    <span className="num">{[spender.support ? `For ${money(spender.support)}` : null, spender.oppose ? `Against ${money(spender.oppose)}` : null].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="small">No outside spending was reported in this race.</p>}
          </>
        ) : null}
        <SourceLine sources={[{ name: "FEC candidate totals", url: "https://www.fec.gov", asOf: through ?? null }, ...(synced && data.coverage.lastSyncedAt ? [{ name: "FEC Schedule E", url: "https://www.fec.gov", asOf: data.coverage.lastSyncedAt }] : [])]}>
          2026 cycle. Support and opposition are never netted{data?.coverage.status === "backfilling" ? "; older filings are still loading" : ""}.
        </SourceLine>
      </div>
    </Pane>
  );
}
