import { useEffect } from "react";
import { setKalshiWatchdog, useKalshiMarkets } from "@/features/election-monitor/useKalshiLive";
import { useNationalPolls } from "@/features/polls/nationalPolls";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { useNow } from "@/features/war-room/useNow";
import { nationalPollsEnabled } from "@/lib/featureFlags";
import { dateTimeEt } from "../format";
import { callsFeed, certificationFeed, pollsFeed, pricesFeed, resultsFeed } from "./feeds";

/** How fresh each feed is, in words, with a filled mark when it is current and a dashed one when it is not. */
export function StatusBar({ results }: { results: LiveResultsState }) {
  const { status, liveAt } = useKalshiMarkets();
  const polls = useNationalPolls();
  const feeds = [
    resultsFeed(results),
    callsFeed(results),
    pricesFeed(status, liveAt),
    pollsFeed({ on: nationalPollsEnabled, fetchedAt: polls.data?.fetchedAt ?? null, failed: polls.isError }),
    certificationFeed(results),
  ];
  return (
    <footer className="foot" aria-label="Data status">
      <ul className="wrap statusbar">
        {feeds.map((feed) => (
          <li key={feed.name}><span className={`dotk${feed.fresh ? "" : " stale"}`} aria-hidden="true" /><b>{feed.name}</b> {feed.text}</li>
        ))}
      </ul>
    </footer>
  );
}

/** Quick reconnects, such as after a deploy, say nothing. */
const STALE_AFTER_MS = 20_000;

/** One line above every screen while market prices have stopped updating, so no one reads an old price as live. */
export function StalePrices({ on }: { on: boolean }) {
  const { status, liveAt, notLiveSince, markets } = useKalshiMarkets();
  const now = useNow(5_000);
  useEffect(() => { setKalshiWatchdog(on); }, [on]);
  if (!on || (status !== "degraded" && status !== "offline") || markets.size === 0 || notLiveSince === null || now - notLiveSince < STALE_AFTER_MS) return null;
  return (
    <p className="nodata" role="status" style={{ margin: "12px 0 0" }}>
      <strong>Market prices have stopped updating.</strong> {liveAt === null ? "They may be old." : `They are from ${dateTimeEt(new Date(liveAt))}.`} We keep trying to reconnect.
    </p>
  );
}
