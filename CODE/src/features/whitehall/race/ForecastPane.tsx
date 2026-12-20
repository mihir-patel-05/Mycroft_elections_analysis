import { Link } from "react-router-dom";
import { savedAtLabel } from "@/features/simulator/savedForecast";
import { simulatorEnabled } from "@/lib/featureFlags";
import { raceLabel } from "@/features/war-room/raceCodes";
import { simulatorLink, useForecastLines } from "@/features/war-room/forecast/forecastLines";
import { NoData, Pane, PartyMark } from "../ui/parts";

/** This race in the viewer's own saved simulator forecast, kept in this browser. Not Whitehall's, and not a price. */
export function ForecastPane({ code }: { code: string }) {
  const forecast = useForecastLines([code]);
  if (!simulatorEnabled) return null;
  const line = forecast?.lines[0];
  return (
    <Pane id="forecast" title="Your saved forecast">
      <div className="stack">
        {forecast ? (
          <>
            {line ? (
              <p className="row"><strong>{line.winner === "D" || line.winner === "R" ? <PartyMark party={line.winner} /> : null}{line.result}</strong><span className="small">{line.from}</span></p>
            ) : <NoData>Your saved forecast has no call for this race.</NoData>}
            <p className="small">Saved {savedAtLabel(forecast.saved.savedAt)} in this browser. Your own scenario, not a Whitehall forecast or a market price.</p>
            <p><Link className="btn sm" to={simulatorLink(code, forecast.saved.scenario)}>Open it in the simulator</Link></p>
          </>
        ) : (
          <>
            <p className="small">You haven't saved a forecast in this browser. Make your calls in the simulator and save them; your call for {raceLabel(code)} then shows here beside the result.</p>
            <p><Link className="btn sm" to={simulatorLink(code, null)}>Open the simulator</Link></p>
          </>
        )}
      </div>
    </Pane>
  );
}
