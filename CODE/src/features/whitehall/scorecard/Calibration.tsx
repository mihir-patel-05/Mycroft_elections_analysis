import { percent, price } from "../format";
import { NoData, Pane } from "../ui/parts";
import { calibrationDots, cents, FEW_IN_BAND, shareText, ticksFrom, type Scorecard } from "./scores";
import { Sources } from "./Sources";

const HEIGHT = 300;
const left = (x: number) => `${(100 * x).toFixed(2)}%`;
const top = (y: number) => Number((HEIGHT * (1 - y)).toFixed(1));
const band = (from: number, to: number) => `${Math.round(from * 100)} to ${Math.round(to * 100)}¢`;

function Chart({ bins, label }: { bins: Scorecard["calibration"][number]["bins"]; label: string }) {
  const { lowPrice, lowShare, across, up, dots } = calibrationDots(bins);
  return (
    <div className="split">
      <div className="main">
        <p className="sc-axis">Share of those favourites that won</p>
        <div className="sc-plot">
          <svg className="ch" height={HEIGHT} style={{ height: HEIGHT }} role="img" aria-label={`Calibration of the ${label}. The same numbers are in the table that follows.`}>
            {ticksFrom(lowShare).map((tick) => (
              <g key={tick}>
                <line className={tick === lowShare ? "ax" : "gr"} x1="0" x2="100%" y1={top(up(tick))} y2={top(up(tick))} />
                <text x="-8" y={top(up(tick)) + 4} textAnchor="end">{percent(tick * 100, 0)}</text>
              </g>
            ))}
            {ticksFrom(lowPrice).map((tick) => <text key={tick} x={left(across(tick))} y={HEIGHT + 18} textAnchor="middle">{price(tick)}</text>)}
            <line className="dash" x1="0" y1={top(up(lowPrice))} x2="100%" y2="0" />
            {dots.map((dot) => (
              <g key={dot.from}>
                <line className="li" style={{ strokeWidth: 1 }} x1={left(dot.x)} x2={left(dot.x)} y1={top(dot.y)} y2={top(dot.match)} />
                <circle className={dot.few ? "hollow" : "ink"} cx={left(dot.x)} cy={top(dot.y)} r={6} />
                <text className="lab" x={left(dot.x)} y={HEIGHT + 38} textAnchor="middle">{dot.races}</text>
                <circle cx={left(dot.x)} cy={top(dot.y)} r={18} fill="transparent"><title>{`${band(dot.from, dot.to)}: ${dot.won} of ${dot.races} won`}</title></circle>
              </g>
            ))}
          </svg>
        </div>
        <p className="sc-axis sc-right">Price of the favourite at the cut-off, with the number of races in each band below it</p>
      </div>
      <div className="side stack">
        <p className="prose">
          The favourites are grouped by price. If a price matched how often those sides won, its dot sits on the dashed line. Above the line, they won
          more often than the price. Below it, less often.
        </p>
        <div className="legend sc-legend">
          <span><i className="sc-dot" />{FEW_IN_BAND} races or more in the band</span>
          <span><i className="sc-dot sc-hollow" />Fewer than {FEW_IN_BAND}: one race moves it a lot</span>
          <span><i className="sc-dash" />Dashed line: price and share won are equal</span>
        </div>
        <div className="tbl-box">
          <table className="tbl">
            <caption className="wh-sr">Calibration of the {label}, by price band</caption>
            <thead><tr><th scope="col">Price band</th><th scope="col" className="r">Average</th><th scope="col" className="r">Won</th><th scope="col" className="r">Share</th></tr></thead>
            <tbody>
              {dots.map((dot, index) => (
                <tr key={dot.from}>
                  <th scope="row" className="num">{band(dot.from, dot.to)}</th>
                  <td className="r num">{cents(bins[index].meanPrice)}</td>
                  <td className="r num">{dot.won} of {dot.races}</td>
                  <td className="r num">{shareText({ right: dot.won, of: dot.races })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function Calibration({ card }: { card: Scorecard }) {
  return (
    <Pane title="Price against how often that side won">
      {card.calibration.every((item) => item.bins.length === 0) ? <NoData>No race had a market price at this cut-off, so there are no bands to show.</NoData> : null}
      {card.calibration.filter((item) => item.bins.length > 0).map((item) => {
        const signal = card.signals.find((candidate) => candidate.id === item.signal);
        if (!signal) return null;
        return (
          <div key={item.signal} className="stack">
            <h3 className="h3">{signal.label} <span className="small"><span className="num">{item.bins.reduce((sum, bin) => sum + bin.races, 0)}</span> races</span></h3>
            <Chart bins={item.bins} label={signal.label} />
            <Sources sources={[signal.source]} />
          </div>
        );
      })}
      <p className="small sc-after">A poll average is not a probability, so it has no bands.</p>
    </Pane>
  );
}
