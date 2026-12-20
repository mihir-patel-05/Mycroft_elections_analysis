import { useId, useState } from "react";
import { AreaBrief } from "@/features/election-monitor/AreaBrief";
import { DemographicsTab } from "@/features/election-monitor/DemographicsTab";
import { EconomyTab } from "@/features/election-monitor/EconomyTab";
import { CostOfLivingTab } from "@/features/war-room/costOfLiving/CostOfLivingTab";
import { ForecastBrief } from "@/features/war-room/forecast/SavedForecast";
import { StateNews } from "@/features/war-room/news/StateNews";
import { HOUSE_APPORTIONMENT } from "@/features/simulator/midterms/races2026";
import { costOfLivingEnabled, demographicsEnabled, economyEnabled, newsEnabled } from "@/lib/featureFlags";
import { stateName } from "./places";
// The War Room's and monitor's panels, as they are: PlaceIntel only gives them Whitehall's colours (map.css).
import "@/features/election-monitor/monitor.css";
import "@/features/war-room/warRoom.css";
import "./map.css";

export type IntelTab = "brief" | "people" | "economy" | "cost" | "news";
// Early vote is left out: that count ended with the election.
const TABS: Array<{ id: IntelTab; label: string; on: boolean }> = [
  { id: "brief", label: "Brief", on: true },
  { id: "people", label: "Demographics", on: demographicsEnabled },
  { id: "economy", label: "Economy", on: economyEnabled || demographicsEnabled },
  { id: "cost", label: "Cost of living", on: costOfLivingEnabled },
  { id: "news", label: "News", on: newsEnabled },
];

/** Every House district in a state, "00" for an at-large seat. */
function districtsOf(state: string | null) {
  const seats = state ? HOUSE_APPORTIONMENT[state] ?? 0 : 0;
  return seats === 1 ? ["00"] : Array.from({ length: seats }, (_, i) => String(i + 1).padStart(2, "0"));
}

export interface PlaceIntelProps {
  /** "PA", or null for the United States. */
  state: string | null;
  /** Two-digit districts of that state, the one in focus first. */
  districts?: string[];
  /** County FIPS codes in that state. */
  counties?: string[];
  /** A tab's name, from the address. One that is gone, switched off or missing opens the brief. */
  tab: string | null;
  onTab: (tab: IntelTab) => void;
  /** The Demographics tab can add and remove places. Without this the panel keeps those changes to itself. */
  onPlaces?: (change: PlaceChange) => void;
}
export interface PlaceChange { districts?: string[]; counties?: string[] }

const NONE: string[] = [];

/** What we know about a place, in tabs: its brief, demographics, economy, cost of living and news. */
export function PlaceIntel({ state, tab: askedTab, onTab, onPlaces, ...asked }: PlaceIntelProps) {
  const id = useId();
  const key = [state, ...(asked.districts ?? NONE), ...(asked.counties ?? NONE)].join();
  const [own, setOwn] = useState<{ key: string; change: PlaceChange }>({ key, change: {} });
  // A new place drops what was added to the last one.
  const { districts = NONE, counties = NONE } = own.key === key ? { ...asked, ...own.change } : asked;
  const change = onPlaces ?? ((next: PlaceChange) => setOwn({ key, change: { ...(own.key === key ? own.change : {}), ...next } }));
  const name = state ? stateName(state) : null;
  const [district = null] = districts;
  const shown = TABS.filter((item) => item.on);
  const tab = shown.find((item) => item.id === askedTab)?.id ?? "brief";
  return (
    <section className="mp intel" aria-label={name ? `About ${name}` : "About the United States"}>
      <div className="mp-tabs" role="tablist" aria-label="About this place">
        {shown.map((item, index) => (
          <button key={item.id} type="button" role="tab" id={`${id}-${item.id}`} aria-controls={`${id}-panel`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1}
            onClick={() => onTab(item.id)}
            onKeyDown={(event) => {
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              const next = shown[(index + step + shown.length) % shown.length];
              onTab(next.id);
              document.getElementById(`${id}-${next.id}`)?.focus();
            }}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="intel-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        {tab === "brief" ? (
          <>
            {state ? <ForecastBrief codes={[`${state}-SEN`, ...(district ? [`${state}-${district}`] : [])]} /> : null}
            <AreaBrief stateCode={state} stateName={name} district={district} districts={districts} counties={counties} onOpenProfile={() => onTab(demographicsEnabled ? "people" : "brief")} />
          </>
        ) : null}
        {tab === "people" ? (
          <DemographicsTab full stateCode={state} stateName={name} counties={counties} districts={districts} districtOptions={districtsOf(state)}
            onCountiesChange={(next) => change({ counties: next })} onDistrictsChange={(next) => change({ districts: next })} onClear={() => change({ counties: [], districts: [] })} />
        ) : null}
        {tab === "economy" ? <EconomyTab stateCode={state} stateName={name} counties={counties} districts={districts} /> : null}
        {tab === "cost" ? <CostOfLivingTab stateCode={state} stateName={name} /> : null}
        {tab === "news" ? <StateNews state={state} /> : null}
      </div>
    </section>
  );
}
