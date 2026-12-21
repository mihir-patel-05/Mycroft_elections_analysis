import { lazy, Suspense, useMemo } from "react";
import type { SimLook } from "@/features/simulator/look";
import { simulatorEnabled } from "@/lib/featureFlags";
import { useMapColors, useTintedMap } from "../mapColors";
import { NotConnectedPanel } from "../panels/NotConnectedPanel";
import { StatusLine } from "../panels/Panel";
import { SIM_PATHS } from "../screens";
import "@/features/simulator/simulator.css";

const MidtermSimulatorContent = lazy(() => import("@/pages/MidtermSimulator").then((module) => ({ default: module.MidtermSimulatorContent })));
const ElectionSimulatorContent = lazy(() => import("@/pages/ElectionSimulator").then((module) => ({ default: module.ElectionSimulatorContent })));

/** The midterm and electoral college simulators inside Whitehall, with their scenarios in the URL as on the site. */
export function SimScreen({ kind }: { kind: "midterms" | "electoral" }) {
  const { simulator: colors, theme, tokens } = useMapColors();
  const [, onMap] = useTintedMap(tokens);
  const look = useMemo<SimLook>(() => ({ colors, theme, onMap }), [colors, theme, onMap]);
  if (!simulatorEnabled) return <NotConnectedPanel title="Simulator" source="past results files" description="The simulator is switched off in this build." />;
  const Content = kind === "midterms" ? MidtermSimulatorContent : ElectionSimulatorContent;
  return (
    <div className="wr-sim">
      <Suspense fallback={<StatusLine>Loading simulator…</StatusLine>}>
        <Content paths={SIM_PATHS} look={look} />
      </Suspense>
    </div>
  );
}
