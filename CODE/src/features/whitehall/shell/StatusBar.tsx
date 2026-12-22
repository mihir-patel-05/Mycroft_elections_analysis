import { useEffect } from "react";
import { setKalshiWatchdog, useKalshiMarkets } from "@/features/election-monitor/useKalshiLive";
import { useNationalPolls } from "@/features/polls/nationalPolls";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { useNow } from "@/features/war-room/useNow";
import { nationalPollsEnabled, news2028Enabled, pollsEnabled } from "@/lib/featureFlags";
import { useField } from "../api/client";
import { dateTimeEt } from "../format";
import { fieldFeed, forecastFeed, newsFeed, primaryPollsFeed } from "../hub2028/feeds";
import { useNews2028 } from "../hub2028/news/news";
import { usePrimaryPolls } from "../hub2028/primaryPolls";
import { callsFeed, certificationFeed, pollsFeed, pricesFeed, resultsFeed, type Feed } from "./feeds";

/** How fresh each feed is, in words, with a filled mark when it is current and a dashed one when it is not. */
const FeedLine = ({ feeds }: { feeds: Feed[] }) => (
  <footer className="foot" aria-label="Data status">
    <ul className="wrap statusbar">
      {feeds.map((feed) => (
        <li key={feed.name}><span className={`dotk${feed.fresh ? "" : " stale"}`} aria-hidden="true" /><b>{feed.name}</b> {feed.text}</li>
      ))}
    </ul>
  </footer>
);

/** The historical view: the 2026 record and what sits beside it. */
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
  return <FeedLine feeds={feeds} />;
}

/** The 2028 view: only what its own screens show. */
export function StatusBar2028() {
  const news = useNews2028();
  return <FeedLine feeds={[fieldFeed(useField()), primaryPollsFeed(usePrimaryPolls(), pollsEnabled), ...(news2028Enabled ? [newsFeed(news)] : []), forecastFeed]} />;
}

/** Quick reconnects, such as after a deploy, say nothing. */
const STALE_AFTER_MS = 20_000;

/** One line above every screen while market prices have stopped updating, so no one reads an old price as live. `shown` is false in the 2028 view, which has no prices. */
export function StalePrices({ on, shown }: { on: boolean; shown: boolean }) {
  const { status, liveAt, notLiveSince, markets } = useKalshiMarkets();
  const now = useNow(5_000);
  useEffect(() => { setKalshiWatchdog(on); }, [on]);
  if (!on || !shown || (status !== "degraded" && status !== "offline") || markets.size === 0 || notLiveSince === null || now - notLiveSince < STALE_AFTER_MS) return null;
  return (
    <p className="nodata" role="status" style={{ margin: "12px 0 0" }}>
      <strong>Market prices have stopped updating.</strong> {liveAt === null ? "They may be old." : `They are from ${dateTimeEt(new Date(liveAt))}.`} We keep trying to reconnect.
    </p>
  );
}
