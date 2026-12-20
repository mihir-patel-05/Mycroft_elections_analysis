import { RaceBoard, ResultsStatus } from "./ResultsPanels";
import { boardOf, useLiveResults } from "./useLiveResults";

/** Every 2026 Senate and House race with its count, each linking to its own page. */
export function RaceList() {
  const results = useLiveResults();
  return (
    <>
      <div className="wr-head"><h1 className="wr-page-title">Races</h1></div>
      <ResultsStatus state={results} />
      <RaceBoard board={boardOf(results)} />
    </>
  );
}
