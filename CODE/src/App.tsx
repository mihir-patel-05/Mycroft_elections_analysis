import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import Index from "./pages/Index";
import Elections from "./pages/Elections";
import Candidates from "./pages/Candidates";
import CandidatesPage from "./pages/CandidatesPage";
import VoterResources from "./pages/VoterResources";
import RaceDetail from "./pages/RaceDetail";
import About from "./pages/About";
import NotFound from "./pages/NotFound";
import ResearcherLogin from "./pages/research/ResearcherLogin";
import ResearchDashboard from "./pages/research/ResearchDashboard";
import RaceTracker from "./pages/research/RaceTracker";
import Simulator from "./pages/research/Simulator";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { RequireResearcher } from "./components/research/RequireResearcher";
import { newFrontendEnabled, newsEnabled, simulatorEnabled, warRoomEnabled } from "./lib/featureFlags";
import { MONITOR_PATH } from "./features/whitehall/shell/paths";
import { warRoomRedirect } from "./features/whitehall/shell/redirects";
import { WHITEHALL_ROUTES } from "./features/whitehall/shell/routes";
import { signInRequired } from "./features/accounts/flags";
import { LOGIN_PATH } from "./features/accounts/paths";
import { SignInGate } from "./features/accounts/SignInGate";

const ElectionDashboard = lazy(() => import("./pages/ElectionDashboard"));
const ElectionSimulator = lazy(() => import("./pages/ElectionSimulator"));
const MidtermSimulator = lazy(() => import("./pages/MidtermSimulator"));
const News = lazy(() => import("./pages/News"));
// Only rendered with its flag on; until then its chunk is never requested.
const Whitehall = lazy(() => import("./pages/Whitehall"));
// Only routed when sign-in is switched on (specs/015-google-sign-in).
const LoginPage = lazy(() => import("./features/accounts/LoginPage"));

const queryClient = new QueryClient();

const dashboard = (
  <Suspense fallback={<main className="min-h-screen bg-background p-8 text-foreground">Loading dashboard…</main>}>
    <ElectionDashboard />
  </Suspense>
);

/** Old dashboard links keep working wherever the dashboard moved: the home page, or /monitor once Whitehall is home. */
function DashboardRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: warRoomEnabled ? MONITOR_PATH : "/", search, hash }} replace />;
}

/** Old /war-room links keep working too, query string and hash included. */
function WarRoomRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={{ pathname: warRoomRedirect(pathname), search, hash }} replace />;
}

/** With Whitehall on: one frame that stays mounted while its screens change, and the old dashboard at its own address. */
const whitehallRoutes = (
  <>
    <Route element={<Suspense fallback={<main style={{ minHeight: "100vh", padding: "2rem" }}>Loading Whitehall…</main>}><Whitehall /></Suspense>}>
      {WHITEHALL_ROUTES.map(({ path, element }) => <Route key={path} path={path} element={element} />)}
    </Route>
    <Route path="/war-room/*" element={<WarRoomRedirect />} />
    <Route path={MONITOR_PATH} element={dashboard} />
    <Route path="/election-dashboard" element={<DashboardRedirect />} />
    {newFrontendEnabled && <Route path="/classic" element={<Index />} />}
  </>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <ErrorBoundary>
          <SignInGate>
          <Routes>
            {warRoomEnabled ? whitehallRoutes : newFrontendEnabled ? (
              <>
                <Route path="/" element={dashboard} />
                {/* Legacy landing page, kept reachable for one release. */}
                <Route path="/classic" element={<Index />} />
                <Route path="/election-dashboard" element={<DashboardRedirect />} />
                {simulatorEnabled && (
                  <>
                    <Route
                      path="/simulator"
                      element={
                        <Suspense fallback={<main className="min-h-screen bg-background p-8 text-foreground">Loading simulator…</main>}>
                          <ElectionSimulator />
                        </Suspense>
                      }
                    />
                    <Route
                      path="/simulator/midterms"
                      element={
                        <Suspense fallback={<main className="min-h-screen bg-background p-8 text-foreground">Loading simulator…</main>}>
                          <MidtermSimulator />
                        </Suspense>
                      }
                    />
                  </>
                )}
                {newsEnabled && (
                  <Route
                    path="/news"
                    element={
                      <Suspense fallback={<main className="min-h-screen bg-background p-8 text-foreground">Loading top stories…</main>}>
                        <News />
                      </Suspense>
                    }
                  />
                )}
              </>
            ) : (
              <>
                <Route path="/" element={<Index />} />
                <Route path="/election-dashboard" element={dashboard} />
              </>
            )}
            {signInRequired && (
              <Route
                path={LOGIN_PATH}
                element={<Suspense fallback={<main className="min-h-screen bg-background p-8 text-foreground">Loading…</main>}><LoginPage /></Suspense>}
              />
            )}
            <Route path="/elections" element={<Elections />} />
            <Route path="/elections/:state" element={<Elections />} />
            <Route path="/elections/:state/:electionId" element={<RaceDetail />} />
            <Route path="/candidates" element={<CandidatesPage />} />
            <Route path="/candidates/:id" element={<Candidates />} />
            <Route path="/voter-resources" element={<VoterResources />} />
            <Route path="/about" element={<About />} />
            <Route path="/research/login" element={<ResearcherLogin />} />
            <Route
              path="/research"
              element={
                <RequireResearcher>
                  <ResearchDashboard />
                </RequireResearcher>
              }
            />
            <Route
              path="/research/races"
              element={
                <RequireResearcher>
                  <RaceTracker />
                </RequireResearcher>
              }
            />
            <Route
              path="/research/simulate"
              element={
                <RequireResearcher>
                  <Simulator />
                </RequireResearcher>
              }
            />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </SignInGate>
        </ErrorBoundary>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
