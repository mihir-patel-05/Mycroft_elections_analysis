import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLiveResults, type LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { dateTimeEt } from "../format";
import { buildCertLayer, CERT_LAYER } from "../home/certLayer";
import { statesCertification, todayEt } from "../home/certification";
import { Chambers } from "../home/Chambers";
import { CertificationPane } from "../home/CertificationPane";
import { CountStatusPane } from "../home/CountStatus";
import { Doors } from "../home/Doors";
import { NationalPane } from "../home/NationalPane";
import { liveSeats } from "../home/seats";
import { countStatus, openRaces } from "../home/status";
import { chamberClause, statusSentence } from "../home/words";
import type { ExtraLayer } from "../map/types";
import { useMapParams } from "../map/useMapParams";
import { WhitehallMap } from "../map/WhitehallMap";
import { NoData, ReadState, ScreenHead } from "../ui/parts";
import "../replay/replay.css";
import "../home/home.css";

/** The Certification tab before the results are in: why it can't be chosen yet. */
const waiting = (failed: boolean): ExtraLayer => ({
  id: CERT_LAYER, label: "Certification", views: {},
  unavailable: failed ? "Certification comes with the results, which could not be loaded." : "Certification loads with the results.",
});

/** Why there is no result to show, when the answer is not "loading" or "failed". */
function absent(state: LiveResultsState): string | null {
  if (state.kind === "off") return "Results are switched off on this site.";
  if (state.kind === "not-connected") return "This server has no results source connected, so there is no result to show.";
  if (state.kind === "switched-off") return "The results source is switched off, so no numbers are shown.";
  return null;
}

/** The result of the 2026 midterms: both chambers, the map, where every race stands, certification, national polls, and the other tools. */
export default function HomeScreen() {
  const results = useLiveResults();
  const queryClient = useQueryClient();
  const retry = () => void queryClient.refetchQueries({ queryKey: ["war-room", "live-results"] });
  const board = results.kind === "ready" ? results.board : null;
  const map = useMapParams({ layer: "results", geography: "state" });

  const figures = useMemo(() => {
    if (!board) return null;
    const states = statesCertification(board);
    const latest = states.map((row) => row.certifiedAt).filter((at): at is string => at !== null).sort().pop() ?? null;
    return {
      seats: liveSeats(board), status: countStatus(board), open: openRaces(board), states,
      layer: buildCertLayer(states, { name: "Official state certification pages, entered by Whitehall editors", url: null, asOf: latest }),
    };
  }, [board]);

  const why = absent(results);
  const lede = figures
    ? `${chamberClause("House", figures.seats.house)} ${chamberClause("Senate", figures.seats.senate)} ${statusSentence(figures.status)}`
    : "Both chambers, where each of the 470 races stands, and how far certification has got.";

  return (
    <>
      <ScreenHead title="The result of the 2026 midterms" lede={lede} />
      {board && (board.isTestData || board.isMock) ? <NoData>These are test numbers, not election results.</NoData> : null}
      {results.kind === "ready" && results.delayed ? (
        <div className="nodata hm-stale" role="status">
          Could not refresh the results. These are as of {dateTimeEt(results.fetchedAt / 1000)}.{" "}
          <button type="button" className="lnk" onClick={retry}>Try again</button>
        </div>
      ) : null}
      {why ? <NoData>{why}</NoData> : <ReadState loading={results.kind === "loading"} error={results.kind === "unavailable" ? true : null} what="the results" retry={retry} />}

      {figures && board ? <Chambers board={board} house={figures.seats.house} senate={figures.seats.senate} /> : null}

      <div style={{ marginTop: 16 }}>
        <WhitehallMap {...map} extra={figures?.layer ?? waiting(results.kind !== "loading")} />
      </div>

      {figures && board ? (
        <>
          <CountStatusPane board={board} status={figures.status} open={figures.open} />
          <CertificationPane states={figures.states} today={todayEt()} />
        </>
      ) : null}

      <NationalPane />
      <Doors />
    </>
  );
}
