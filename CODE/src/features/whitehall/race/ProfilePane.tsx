import { Link } from "react-router-dom";
import { RaceMixBar } from "@/features/election-monitor/AreaBrief";
import { DemographicsError, useDemographics, type DemographicMetric } from "@/features/election-monitor/demographics";
import { demographicsEnabled } from "@/lib/featureFlags";
import { targetSearch } from "@/features/war-room/links";
import { DASH } from "../format";
import { PATHS, placePath } from "../paths";
import { NoData, Pane, ReadState, SourceLine } from "../ui/parts";
import { money } from "./dossier";
import { aboutRace } from "./useRace";

const NONE: string[] = [];
const count = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const share = (metric: DemographicMetric) => `${(metric.value! * 100).toFixed(1)}%`;
const FIGURES: Array<{ key: string; label: string; format: (metric: DemographicMetric) => string }> = [
  { key: "population", label: "Population", format: (metric) => count.format(metric.value!) },
  { key: "cvap", label: "Citizens 18 and over", format: (metric) => count.format(metric.value!) },
  { key: "median_household_income", label: "Median household income", format: (metric) => money(metric.value!) },
  { key: "education_ba_plus", label: "Bachelor's degree or more", format: share },
  { key: "poverty_rate", label: "In poverty", format: share },
  { key: "unemployment_rate", label: "Unemployed", format: share },
];

/** Six Census figures and the race and ethnicity mix for the state or the district. */
export function ProfilePane({ code }: { code: string }) {
  const { state, district } = aboutRace(code);
  const query = useDemographics(demographicsEnabled ? state : null, NONE, district ? [district] : NONE);
  const data = query.data;
  const byKey = new Map((data?.combined ?? []).map((metric) => [metric.key, metric]));
  const notLoaded = query.error instanceof DemographicsError && query.error.notLoaded;
  return (
    <Pane id="people" title="People">
      <div className="stack">
        {!demographicsEnabled ? <NoData>Census figures are switched off on this site.</NoData>
          : notLoaded ? <NoData>The Census figures aren't loaded yet.</NoData>
            : <ReadState loading={query.isPending} error={query.error} what="the Census figures" retry={() => void query.refetch()} />}
        {data && !data.combined ? <NoData>We have no Census figures for this area.</NoData> : null}
        {data?.combined ? (
          <>
            <p className="small">{district ? "The district on the lines of the 119th Congress" : "The whole state"}. An asterisk marks a figure the Census Bureau calls unreliable.</p>
            <dl className="kv">
              {FIGURES.map((figure) => {
                const metric = byKey.get(figure.key);
                return <div key={figure.key} style={{ display: "contents" }}><dt>{figure.label}</dt><dd className="num">{metric?.value === null || metric?.value === undefined ? DASH : figure.format(metric)}{metric?.lowReliability ? " *" : ""}</dd></div>;
              })}
            </dl>
            <RaceMixBar metrics={byKey} />
            <SourceLine sources={[{ name: `${data.source.dataset}, ${data.source.attribution}`, url: null, asOf: null }]} />
          </>
        ) : null}
        <p className="row">
          <Link className="btn sm" to={placePath(district ? code : state)}>Place profile</Link>
          <Link className="btn sm" to={{ pathname: PATHS.map, search: `${targetSearch("", state, code)}&intel=people` }}>Economy and more on the map</Link>
        </p>
      </div>
    </Pane>
  );
}
