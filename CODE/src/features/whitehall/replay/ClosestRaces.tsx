import { memo, useMemo, useState } from "react";
import { raceLabel } from "@/features/war-room/raceCodes";
import type { RaceCode, SourceNote } from "../api/types";
import { dateTimeEt, shareCounted, timeEt } from "../format";
import { Chip, NoData, Pane, PartyMark, SourceLine } from "../ui/parts";
import { CLOSEST_MIN_SHARE, closestRaces, priceAt, type Moment, type PriceIndex, type RaceMoment } from "./engine";
import { SortHeader } from "./SortHeader";
import { leadText, priceText, STATUS } from "./words";

const LIMIT = 12;
type Key = "race" | "lead" | "share" | "price";

/** How sure the market was, whichever party it favoured. */
const priceSize = (race: RaceMoment, prices: PriceIndex | null, at: number) => {
  const mark = priceAt(prices?.get(race.code), at);
  return mark ? Math.max(mark.d ?? 0, mark.r ?? 0) : null;
};

export const ClosestRaces = memo(function ClosestRaces({ moment, prices, priceState, selected, onPick, sources }: {
  moment: Moment;
  prices: PriceIndex | null;
  /** Why there are no prices to show, while there are none. */
  priceState: string | null;
  selected: RaceCode | null;
  onPick: (code: RaceCode) => void;
  sources: SourceNote[];
}) {
  const [office, setOffice] = useState<"all" | "senate" | "house">("all");
  const [sort, setSort] = useState<{ key: Key; direction: 1 | -1 }>({ key: "lead", direction: 1 });
  const { rows, tooEarly } = useMemo(() => closestRaces(moment.races, office, LIMIT), [moment, office]);
  const sorted = useMemo(() => {
    const value = (race: RaceMoment) => (sort.key === "race" ? race.code : sort.key === "lead" ? race.lead : sort.key === "share" ? race.share : priceSize(race, prices, moment.at));
    return [...rows].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sort.direction;
    });
  }, [rows, sort, prices, moment.at]);
  const header = (key: Key, label: string, right = false) => (
    <SortHeader label={label} right={right} sorted={sort.key === key ? sort.direction : 0} onSort={() => setSort((now) => ({ key, direction: now.key === key ? (now.direction === 1 ? -1 : 1) : 1 }))} />
  );
  return (
    <Pane title={`Closest races at ${timeEt(moment.at)}`} actions={
      <div className="seg" role="group" aria-label="Chamber">
        {(["all", "senate", "house"] as const).map((key) => <button key={key} type="button" className="btn sm" aria-pressed={office === key} onClick={() => setOffice(key)}>{{ all: "Both", senate: "Senate", house: "House" }[key]}</button>)}
      </div>
    }>
      {sorted.length ? (
        <div className="tbl-box" tabIndex={0} role="region" aria-label="Closest races">
          <table className="tbl rp-closest">
            <thead><tr>
              {header("race", "Race")}{header("lead", "Lead")}<th>Ahead</th>{header("share", "Counted", true)}{header("price", "Market price", true)}<th>Status</th><th>Count as of</th>
            </tr></thead>
            <tbody>
              {sorted.map((race) => {
                const ahead = race.leader === null ? null : race.contest.candidates[race.leader];
                const mark = priceAt(prices?.get(race.code), moment.at);
                return (
                  <tr key={race.code} className={race.code === selected ? "sel" : ""}>
                    <td><button type="button" className="lnk" onClick={() => onPick(race.code)}>{raceLabel(race.code)}</button></td>
                    <td className="num"><strong>{leadText(race)}</strong></td>
                    <td><PartyMark party={ahead?.party ?? null} label />{ahead?.name ?? "Tied"}</td>
                    <td className="r num">{shareCounted(race.share)}</td>
                    <td className="r"><span className="num">{prices ? priceText(mark) : "–"}</span>{mark ? <div className="small num">{dateTimeEt(mark.hour).replace(" ET", "")}</div> : null}</td>
                    <td className="rp-status"><Chip kind={STATUS[race.status].chip}>{STATUS[race.status].text}</Chip></td>
                    <td className="num">{dateTimeEt(race.asOf).replace(" ET", "")}{race.inGap ? <> <Chip kind="dot">Gap</Chip></> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <NoData>No race has {CLOSEST_MIN_SHARE}% of its final count in yet at this moment.</NoData>}
      <div className="tbl-foot">
        <p className="small">
          The {LIMIT} narrowest gaps between the top two candidates, in points of all votes.
          {tooEarly > 0 ? <> <span className="num">{tooEarly}</span> {tooEarly === 1 ? "race" : "races"} with under {CLOSEST_MIN_SHARE}% counted left out.</> : null}
          {" "}Counted is votes so far divided by the final count. Market price (Kalshi, hourly) is a price, not a forecast. Times are Eastern.
        </p>
        {priceState ? <p className="small" role="status">{priceState}</p> : null}
      </div>
      <SourceLine sources={sources} />
    </Pane>
  );
});
