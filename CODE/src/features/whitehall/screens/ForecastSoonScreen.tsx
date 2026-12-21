import { Link } from "react-router-dom";
import { ComingSoon } from "../forecast/ComingSoon";
import type { SoonScreen } from "../hub2028/soon";
import { PATHS } from "../paths";
import { ScreenHead } from "../ui/parts";
import "../hub2028/hub2028.css";

/** A 2028 screen that needs the forecast: what it will do, that it is not here yet, and what can be used now. */
export default function ForecastSoonScreen({ screen }: { screen: SoonScreen }) {
  return (
    <>
      <ScreenHead title={screen.title} lede={screen.line} />
      <div className="h28-soon">
        <ComingSoon />
        <p className="prose">Until then, fill in <Link to={PATHS.yourMap}>your map</Link> or see who is running in the <Link to={PATHS.primaries}>primaries</Link>.</p>
      </div>
    </>
  );
}
