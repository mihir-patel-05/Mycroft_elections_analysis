import { useMemo, useState } from "react";
import type { CompareData, CompareRow } from "../api/types";
import { swing, votes } from "../format";
import { NoData, Pane, SourceLine } from "../ui/parts";
import { FACTS, factInfo, factText } from "./facts";
import type { CompareParams, SetParams } from "./params";
import { buildScatter, type Dot, nearestDot } from "./scatter";
import { compareSources } from "./sources";
import { useWidth } from "./useWidth";

const HEIGHT = 340;
const axis = (value: number) => (value === 0 ? "0" : `${Math.abs(value)} ${value > 0 ? "D" : "R"}`);

/** Does the swing go with how dense, rich or educated a place is? One neutral dot per place: the height says the direction. */
export function SwingScatter({ data, rows, params, setParams }: { data: CompareData; rows: CompareRow[]; params: CompareParams; setParams: SetParams }) {
  const [box, width] = useWidth(1000);
  const [over, setOver] = useState<Dot | null>(null);
  const fact = factInfo(params.x);
  const frame = useMemo(() => ({ left: 46, right: width - 6, top: 12, bottom: HEIGHT - 20 }), [width]);
  const chart = useMemo(() => buildScatter(rows, params.x, frame), [rows, params.x, frame]);
  // One path: a zero-length line with round ends is a dot, and 3,100 dots stay one element.
  const path = useMemo(() => chart.dots.map((dot) => `M${dot.x.toFixed(1)} ${dot.y.toFixed(1)}h0`).join(""), [chart]);
  const picked = chart.dots.find((dot) => dot.row.place === params.place);
  const shown = over && chart.dots.includes(over) ? over : null;
  const at = (event: React.MouseEvent<SVGSVGElement>) => {
    const edge = event.currentTarget.getBoundingClientRect();
    return nearestDot(chart.dots, event.clientX - edge.left, event.clientY - edge.top);
  };
  const { quarters } = chart;
  const say = (value: number) => (value === 0 ? "no change" : swing(value));
  const words = quarters
    ? `In the quarter of places with the lowest ${fact.noun}, the median swing was ${say(quarters.lowest)}. In the quarter with the highest, it was ${say(quarters.highest)}.`
    : `${votes(chart.dots.length)} places is too few to split into quarters.`;
  return (
    <Pane title="Swing against a fact"
      actions={
        <div className="seg" role="group" aria-label="Plot swing against">
          {FACTS.map((item) => <button key={item.key} type="button" className="btn sm" aria-pressed={item.key === params.x} onClick={() => setParams({ x: item.key })}>{item.key === "medianIncome" ? "Income" : item.key === "bachelors" ? "Degree" : item.label}</button>)}
        </div>
      }>
      {chart.dots.length === 0 ? <NoData>Nothing to plot: none of the places compared has a figure for {fact.label.toLowerCase()}.</NoData> : (
        <>
          <p className="prose cmp-words">{words} This describes what happened. It doesn’t say why.</p>
          <div className="cmp-chart" ref={box}>
            <svg className="ch" viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} role="img"
              aria-label={`Swing in points against ${fact.label.toLowerCase()}, ${fact.unit}, for ${votes(chart.dots.length)} places. ${words} The table above has every figure.`}
              onMouseMove={(event) => setOver(at(event))} onMouseLeave={() => setOver(null)}
              onClick={(event) => { const dot = at(event); if (dot) setParams({ place: dot.row.place }); }}>
              {chart.yTicks.map((tick) => (
                <g key={tick.value}>
                  <line className={tick.value === 0 ? "ax" : "gr"} x1={frame.left} x2={frame.right} y1={tick.y} y2={tick.y} />
                  <text x={frame.left - 6} y={tick.y + 3.5} textAnchor="end">{axis(tick.value)}</text>
                </g>
              ))}
              {chart.xTicks.map((tick) => (
                <g key={tick.value}>
                  <line className="gr" x1={tick.x} x2={tick.x} y1={frame.top} y2={frame.bottom} />
                  <text x={tick.x} y={frame.bottom + 14} textAnchor="middle">{factText(params.x, tick.value).replace(/\.0%$/, "%")}</text>
                </g>
              ))}
              <path className="cmp-dots" d={path} />
              {shown ? <circle className="hollow" cx={shown.x} cy={shown.y} r={5} /> : null}
              {picked ? <circle className="fm" cx={picked.x} cy={picked.y} r={6} /> : null}
              <text className="lab" x={frame.left + 6} y={frame.top + 12}>↑ Toward Democrats</text>
              <text className="lab" x={frame.left + 6} y={frame.bottom - 6}>↓ Toward Republicans</text>
            </svg>
            <p className="small cmp-axis" aria-hidden="true">{fact.label}, {fact.unit}{fact.log ? " (each step is 10 times the last)" : ""}</p>
            {shown ? (
              <div className="cmp-tip" style={{ top: Math.max(0, shown.y - 70), ...(shown.x > width / 2 ? { right: width - shown.x + 12 } : { left: shown.x + 12 }) }}>
                <b>{shown.row.name}{data.geography === "county" ? `, ${shown.row.state}` : ""}</b>
                <span>{swing(shown.swing)}</span>
                <span>{fact.label}: {factText(params.x, shown.value)}</span>
              </div>
            ) : null}
          </div>
        </>
      )}
      <SourceLine sources={compareSources(data, true)}>
        {votes(chart.dots.length)} places plotted{chart.missing ? `, ${votes(chart.missing)} left out because Census has no figure` : ""}
        {chart.beyond ? `, ${votes(chart.beyond)} drawn on the edge because ${chart.beyond === 1 ? "it" : "they"} moved further than the chart shows` : ""}
      </SourceLine>
    </Pane>
  );
}
