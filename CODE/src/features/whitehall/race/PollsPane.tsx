import { candidateNamesOf } from "@/features/election-monitor/constants";
import { RacePolls } from "@/features/polls/RacePolls";
import { pollsEnabled } from "@/lib/featureFlags";
import { NoData, Pane } from "../ui/parts";
import { useCandidates } from "./useDossier";

/** The public polls VoteHub collected for this race and our average of them, or "No public polling". */
export function PollsPane({ code }: { code: string }) {
  const { contest } = useCandidates(code);
  return (
    <Pane id="polls" title="Polls">
      {pollsEnabled ? <RacePolls race={code} candidateNames={candidateNamesOf(contest)} /> : <NoData>Polls are switched off on this site.</NoData>}
    </Pane>
  );
}
