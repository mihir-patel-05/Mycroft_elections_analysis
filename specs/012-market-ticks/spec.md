# Spec: Market price tick capture (F-20)

**Branch:** `phase0/f20-market-ticks` · **Issue:** #178 (storage) · **Date:** Dec 21, 2026 · **Status:** built, not deployed

## What and why

Kalshi prices can't be backfilled: a price we don't store today is gone. Today the live feed in `api` follows only 2026
races, and every 2026 market has settled, so it follows 0 open markets and stores nothing. The owner chose eight 2028
events to follow now (Dec 21). This feature makes the list of followed events a setting, follows them on the existing
socket, and stores every price change in a new `market_ticks` table. It also lists them where the app already shows
live prices.

| Event | What | Open contracts on Dec 21 |
|---|---|---|
| `KXPRESPERSON-28` | 2028 president, by candidate | 54 |
| `KXPRESPARTY-2028` | 2028 president, by party | 2 |
| `KXPOPVOTE-28` | 2028 popular vote winner | 2 (very thin) |
| `KXPRESSTATE-TX-28` | Texas, 2028 presidential winner | 2 |
| `KXPRESNOMD-28` | 2028 Democratic nominee | 87 (one more is inactive) |
| `KXPRESNOMR-28` | 2028 Republican nominee | 67 |
| `CONTROLS-2028` | 2028 Senate control | 2 |
| `CONTROLH-2028` | 2028 House control | 2 |

## User stories

1. **(P1)** As the owner, I add or drop a Kalshi event by changing one setting on `api`, with no code change.
2. **(P1)** As the owner, every price change of a followed market is stored within a few seconds of the socket sending it.
3. **(P1)** As a reader, the Signals screen lists the followed markets with their current market price, venue, price type
   and time.
4. **(P2)** As the owner, the 2026 behaviour (race markets, hourly snapshots, history, movers) is unchanged.

## Requirements

- **R1** `KALSHI_TRACKED_EVENTS` (comma-separated event tickers) lists the events to follow. It defaults to the eight
  above. Empty follows none. Each event is read from `/events/{ticker}?with_nested_markets=true` on every catalog refresh.
- **R2** Each followed event gets a race key that includes its year, so a 2028 race never shares a key with a 2026 one:
  `US-PRES-2028` (by party), `US-PRES-PERSON-2028` (by candidate), `US-POPVOTE-2028`, `TX-PRES-2028`,
  `US-PRES-NOM-D-2028`, `US-PRES-NOM-R-2028`, `US-SENATE-2028`, `US-HOUSE-2028`. An event of a shape we don't know
  keeps its own ticker as its race key, so a new setting never fails.
- **R3** Party comes from the ticker's `-D`/`-R` only in party markets, and from the event for a party's nominee market.
  A candidate market in the general election has no party (null), never a guessed one.
- **R4** Every followed market carries `followed: true` on the board (`/api/prediction-markets/kalshi/board` and the
  stream). The 2026 markets carry `followed: false`.
- **R5** `market_ticks` stores one row per price change of a followed or 2026 market from the socket: the market and event
  tickers, Kalshi's time (`ts_ms`), the yes bid, yes ask and last price as numbers, and the volume, open interest and
  dollar volume when the message has them. A price of 0 or 1 is Kalshi's "no quote" and is stored as null, never 0.
- **R6** A tick whose bid, ask and last price all equal the market's previous stored tick is not stored again.
- **R7** Rows are only ever inserted. The key includes the time: `(market_ticker, ts, seq)`.
- **R8** Writes are batched (every 2 seconds or 500 rows) and never block the socket. A failed write is logged and its
  rows retried; past 50,000 waiting rows the oldest are dropped and the count is logged.
- **R9** `KALSHI_TICKS_ENABLED` (default true) turns the tick writer off without a deploy.
- **R10** Hourly `market_snapshots` keep only the 2026 markets, as before, so history and movers don't mix 2026 and 2028.

## Edge cases

- **An event that 404s or fails:** counted as a failed lookup like the 2026 ones, and its markets are kept from the last
  catalog until a refresh succeeds.
- **An inactive contract** (one in `KXPRESNOMD-28`) is skipped until it opens.
- **The same event in the setting and in the 2026 list** (e.g. `CONTROLS-2026`): the 2026 entry wins.
- **Two ticks with the same millisecond** for one market get `seq` 0, 1, … A tick sent again after a reconnect has the
  same key and is skipped.
- **Thin markets** (the popular vote, Texas): stored as they come. The board shows the price type, so a last trade on a
  wide book reads as one.

## Out of scope

A 2028 page or map (the owner may design one later), charts of ticks, an API that reads ticks, 2027 special-election
markets (add their tickers to the setting when they list), and moving the table to TimescaleDB (Phase_dev 6.7).

## Success

After deploy, with the feed live, new rows land in `market_ticks` within a minute of a Kalshi price change on any of the
eight events, and the Signals screen lists them.
