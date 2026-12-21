import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { newFrontendEnabled } from "./lib/featureFlags";
import { ErrorBoundary, reloadOnStaleChunks } from "./components/ErrorBoundary";
import { startSentry } from "./lib/monitoring/sentry";
import "./index.css";

// Loads Sentry only when VITE_SENTRY_DSN is set (specs/014-monitoring).
void startSentry();

reloadOnStaleChunks();

if (newFrontendEnabled) document.documentElement.dataset.frontend = "v2";

// The root boundary catches what App's own boundary can't (its providers), and reports it.
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
