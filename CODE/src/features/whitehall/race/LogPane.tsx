import { historyStart, historyByTicker, useMarketHistory } from "@/features/election-monitor/marketHistory";
import { useRacePolls } from "@/features/polls/polls";
import { TARGET_DAYS } from "@/features/war-room/queries";
import { changeOver } from "@/features/war-room/trace";
import { pollsEnabled } from "@/lib/featureFlags";
import { dateEt, dateTimeEt } from "../format";
import { NoData, Pane } from "../ui/parts";
import { buildRaceLog } from "./dossier";
import { useCandidates, useMarkets } from "./useDossier";

/** The race's dated events from its sources, newest first. */
export function LogPane({ code }: { code: string }) {
  const { picked, spending } = useCandidates(code);
  const { race } = useMarkets(code);
  const history = useMarketHistory([code], TARGET_DAYS);
  const polls = useRacePolls(pollsEnabled ? code : null);
  const leader = race?.leader ?? null;
  const points = leader ? historyByTicker(history.data).get(leader.market.ticker)?.points ?? [] : [];
  const entries = buildRaceLog({
    historyStart: historyStart(history.data),
    leader: leader && points.length ? { label: leader.market.outcome, price: leader.price, change: changeOver(points, 24), at: points[points.length - 1][0] } : null,
    candidates: [picked.d, picked.r].flatMap((candidate) => (candidate ? [{ name: candidate.name, fundingThrough: candidate.fundingThrough ?? null }] : [])),
    spending: spending.data?.coverage ?? null,
    newestPoll: polls.data?.average?.newestEndDate ?? null,
  });
  const loading = history.isPending || spending.isPending;
  return (
    <Pane id="log" title="Race log">
      {entries.length === 0 ? <NoData>{loading ? "Loading…" : "Nothing is logged for this race."}</NoData> : (
        <ol className="rule-list">
          {entries.map((entry) => (
            <li key={`${entry.title}-${entry.at}`} className="rc-logrow">
              <time className="num small" dateTime={new Date(entry.at).toISOString()}>{entry.dateOnly ? dateEt(entry.at / 1000) : dateTimeEt(entry.at / 1000)}</time>
              <span><strong>{entry.title}</strong> {entry.text}</span>
            </li>
          ))}
        </ol>
      )}
    </Pane>
  );
}
