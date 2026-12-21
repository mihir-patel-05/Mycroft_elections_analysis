import type { LiveBoard } from "@/features/war-room/results/liveResults";
import { VICE_PRESIDENT } from "@/features/simulator/midterms/races2026";
import { HouseChamber, SeatKey, SeatSource, SenateChamber } from "../replay/SeatCounts";
import type { ChamberSeats } from "../replay/engine";
import { SourceLine } from "../ui/parts";
import { controlLine } from "./words";

/** The House and the Senate side by side, each in its own box, with the replay's seat bars and words. */
export function Chambers({ board, house, senate }: { board: LiveBoard; house: ChamberSeats; senate: ChamberSeats }) {
  const source = { name: board.source.name, url: board.source.url, asOf: board.updatedAt, note: "calls are its decision desk's, not certified results" };
  return (
    <section aria-label="Seats in each chamber" className="hm-chambers">
      <div className="cols">
        <div className="stack hm-chamber">
          <HouseChamber seats={house} />
          <p className="prose">{controlLine("House", house, null)}</p>
        </div>
        <div className="stack hm-chamber">
          <SenateChamber seats={senate} />
          <p className="prose">{controlLine("Senate", senate, `the vice president (${VICE_PRESIDENT.party})`)}</p>
        </div>
      </div>
      <div className="hm-key">
        <SeatKey />
        <SeatSource senate={senate} />
        <SourceLine sources={[source]} />
      </div>
    </section>
  );
}
