import type { ReactNode } from "react";
import { PartyMark } from "@/features/whitehall/ui/parts";

/** Text about a party: its mark (square, circle or diamond), then the words in ink. Colour never names a party alone. */
export function PartyText({ party, children }: { party: string | null | undefined; children: ReactNode }) {
  return <span className="wr-party"><PartyMark party={party === "D" || party === "R" ? party : party ? "O" : null} />{children}</span>;
}
