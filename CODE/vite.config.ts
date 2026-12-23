import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Sentry's release and environment (specs/014-monitoring): when not set, use the commit and environment Railway passes
// to the build, so every error names the deploy it came from. Vite reads VITE_* from process.env after this runs.
process.env.VITE_SENTRY_RELEASE ||= process.env.RAILWAY_GIT_COMMIT_SHA ?? "";
process.env.VITE_SENTRY_ENVIRONMENT ||= process.env.RAILWAY_ENVIRONMENT_NAME ?? "";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  // A console line left in by mistake never reaches visitors: production builds drop these calls.
  esbuild: { pure: mode === "production" ? ["console.log", "console.info", "console.debug"] : [] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
