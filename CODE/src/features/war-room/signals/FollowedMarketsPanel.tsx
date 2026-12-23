import { useMemo } from "react";
import { WebLink } from "@/components/WebLink";
import { dateTimeEt } from "@/features/whitehall/format";
import { useKalshiMarkets } from "@/features/election-monitor/useKalshiLive";
import { Badge, Panel, StatusLine } from "../panels/Panel";
import { cents } from "../seatTally";
import { followedGroups, followedRaces, type FollowedGroup } from "./followed";

const PRICE_TYPE = { MIDPOINT: "mid", LAST_TRADE: "last" } as const;

/**
 * The Kalshi events the API follows beyond the 2026 races (its KALSHI_TRACKED_EVENTS setting), from the live board.
 * National markets show at once; the primaries and the 50-odd places are folded, so the panel stays short.
 * Renders nothing when the API follows none, so the setting is this panel's switch.
 */
export function FollowedMarketsPanel() {
  const { status, markets } = useKalshiMarkets();
  const groups = useMemo(() => followedGroups(followedRaces(markets.values())), [markets]);
  if (groups.length === 0) return null;
  return (
    <Panel flush title="Markets we follow" className="wr-followed"
      meta={status === "live" ? <Badge tone="live">Kalshi live</Badge> : <Badge tone="off">Kalshi {status === "offline" ? "offline" : status}</Badge>}
      footnote="Kalshi market prices, in cents on the dollar · mid = bid/ask midpoint, last = last trade · market prices are not forecasts">
      {status !== "live" && <StatusLine tone="warn">Prices are from the last time the feed was live</StatusLine>}
      {groups.map(({ label, races }, index) => (index === 0
        ? <FollowedTable key={label} label={label} races={races} />
        : (
          <details key={label} className="wr-followed-more">
            <summary>{label} ({races.length})</summary>
            <FollowedTable label={label} races={races} />
          </details>
        )))}
    </Panel>
  );
}

function FollowedTable({ label, races }: FollowedGroup) {
  return (
    <div className="wr-table-wrap">
      <table className="wr-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Highest market prices</th>
            <th scope="col">Updated</th>
          </tr>
        </thead>
        <tbody>
          {races.map((race) => (
            <tr key={race.race}>
              <td><strong>{race.title}</strong></td>
              <td>
                {race.top.length === 0 ? <span className="wr-dim">No price</span> : race.top.map((market, index) => (
                  <span key={market.ticker}>
                    {index > 0 && " · "}
                    <WebLink href={market.url}
                      aria-label={`${market.outcome}, ${cents(market.pricePercent)} market price on Kalshi${market.priceType ? `, ${market.priceType === "MIDPOINT" ? "bid/ask midpoint" : "last trade"}` : ""}`}>
                      {market.outcome}
                    </WebLink>{" "}
                    <span className="wr-num">{cents(market.pricePercent)}</span>
                    {market.priceType && <span className="wr-dim"> {PRICE_TYPE[market.priceType]}</span>}
                  </span>
                ))}
                {(race.more > 0 || race.unpriced > 0) && (
                  <span className="wr-dim">{` · ${[race.more > 0 && `${race.more} more`, race.unpriced > 0 && `${race.unpriced} unpriced`].filter(Boolean).join(", ")}`}</span>
                )}
              </td>
              <td className="wr-dim">{dateTimeEt(race.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
