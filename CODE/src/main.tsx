import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { newFrontendEnabled } from "./lib/featureFlags";
import { ErrorBoundary, reloadOnStaleChunks } from "./components/ErrorBoundary";
import { loadFonts, SITE_FONTS } from "./lib/webFonts";
import { startSentry } from "./lib/monitoring/sentry";
import { analyticsFromEnv, startAnalytics } from "./lib/monitoring/analytics";
import "./index.css";

// Loads Sentry only when VITE_SENTRY_DSN is set, and Umami only when VITE_UMAMI_WEBSITE_ID is (specs/014-monitoring).
void startSentry();
startAnalytics(analyticsFromEnv);

reloadOnStaleChunks();
loadFonts(SITE_FONTS);

if (newFrontendEnabled) document.documentElement.dataset.frontend = "v2";

// The root boundary catches what App's own boundary can't (its providers), and reports it.
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
