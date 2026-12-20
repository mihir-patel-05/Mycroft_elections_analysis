import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { normaliseRaceCode } from "@/features/war-room/raceCodes";
import { PATHS, racePath } from "../paths";
import { NoData, ScreenHead } from "../ui/parts";
import { RaceList } from "../race/RaceList";
import { RacePage } from "../race/RacePage";
import "../race/race.css";

/** Every 2026 race at /races, and one race at /races/:code. */
export default function RaceScreen() {
  const { code: segment } = useParams();
  const { search, hash } = useLocation();
  if (segment === undefined) return <RaceList />;
  const code = normaliseRaceCode(segment);
  if (!code) {
    return (
      <>
        <ScreenHead title="Race not found" />
        <NoData>
          There is no 2026 race “{segment?.slice(0, 20)}”. A race code is a state and a district, like PA-07, AK-AL for an at-large seat, or
          GA-SEN for a Senate race. <Link to={PATHS.races}>See every race</Link>.
        </NoData>
      </>
    );
  }
  // "pa-7" and "AK-AL" work as links; the address settles on the canonical code.
  if (code !== segment) return <Navigate to={{ pathname: racePath(code), search, hash }} replace />;
  return <RacePage key={code} code={code} />;
}
