import { numberFormat } from "@/features/election-monitor/constants";
import { etClock } from "../clock";
import { leadersUnder } from "../seatTally";
import type { Board } from "../useBoard";

const DASH = "–";

/** Six national figures. Each reads "–" until its source answers, never 0. */
export function KeyFigures({ board, races }: { board: Board; races: number | null }) {
  const { senate, house } = board;
  const both = senate && house;
  const lastTick = [senate?.lastChange, house?.lastChange].filter((at): at is string => Boolean(at)).sort().pop();
  const cells: Array<{ label: string; value: string; note?: string; }> = [
    { label: "Races on file", value: races === null ? DASH : numberFormat.format(races), note: "FEC, 2026 general" },
    { label: "Markets open", value: board.marketCount === null ? DASH : numberFormat.format(board.marketCount), note: "Kalshi outcomes" },
    { label: "Races priced", value: both ? numberFormat.format(senate.priced + house.priced) : DASH, note: "Senate + House" },
    { label: "Flip watch", value: both ? `${senate.flips.size} · ${house.flips.size}` : DASH, note: "Sen · House" },
    { label: "Under 60¢", value: both ? `${leadersUnder(senate, 60)} · ${leadersUnder(house, 60)}` : DASH, note: "Sen · House leader" },
    { label: "Last price", value: lastTick ? etClock(Date.parse(lastTick)) : DASH, note: "ET" },
  ];
  return (
    <section className="wr-panel wr-figures" aria-label="Key figures" data-flush>
      <dl>
        {cells.map((cell) => (
          <div key={cell.label}>
            <dt>{cell.label}</dt>
            <dd>{cell.value}</dd>
            {cell.note && <dd className="wr-figure-note">{cell.note}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
