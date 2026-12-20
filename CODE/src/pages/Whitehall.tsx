import { lazy, Suspense, useLayoutEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { useTheme } from "@/features/whitehall/theme";
import "@/features/whitehall/whitehall.css";

const ReplayScreen = lazy(() => import("@/features/whitehall/screens/ReplayScreen"));
const CompareScreen = lazy(() => import("@/features/whitehall/screens/CompareScreen"));
const PlaceScreen = lazy(() => import("@/features/whitehall/screens/PlaceScreen"));
const ScorecardScreen = lazy(() => import("@/features/whitehall/screens/ScorecardScreen"));
const RaceScreen = lazy(() => import("@/features/whitehall/screens/RaceScreen"));
const MapScreen = lazy(() => import("@/features/whitehall/screens/MapScreen"));

/** Whitehall's screens. Lazy-loaded and only routed when VITE_FEATURE_WAR_ROOM is "true". */
export default function Whitehall() {
  const theme = useTheme();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.skin = "whitehall";
    root.dataset.theme = theme;
    return () => {
      delete root.dataset.skin;
      delete root.dataset.theme;
    };
  }, [theme]);
  return (
    <div className="wh" style={{ minHeight: "100vh" }}>
      <main className="wrap">
        <Suspense fallback={<p className="nodata" role="status">Loading screen…</p>}>
          <Routes>
            <Route path="/map" element={<MapScreen />} />
            <Route path="/replay" element={<ReplayScreen />} />
            <Route path="/compare" element={<CompareScreen />} />
            <Route path="/places" element={<PlaceScreen />} />
            <Route path="/places/:id" element={<PlaceScreen />} />
            <Route path="/scorecard" element={<ScorecardScreen />} />
            <Route path="/races" element={<RaceScreen />} />
            <Route path="/races/:code" element={<RaceScreen />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
