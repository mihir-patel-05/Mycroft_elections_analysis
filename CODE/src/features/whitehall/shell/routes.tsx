import { lazy, type ComponentType, type ReactElement } from "react";
import { normaliseRaceCode, raceLabel, STATE_NAMES } from "@/features/war-room/raceCodes";
import { PATHS } from "../paths";
import { EARLY_VOTE_PATH } from "./paths";
import { WarRoomScreen } from "./WarRoomScreen";

const named = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((module) => ({ default: module[name] })));

const ReplayScreen = lazy(() => import("../screens/ReplayScreen"));
const CompareScreen = lazy(() => import("../screens/CompareScreen"));
const PlaceScreen = lazy(() => import("../screens/PlaceScreen"));
const ScorecardScreen = lazy(() => import("../screens/ScorecardScreen"));

// From the War Room. The first four stand in until their new screens are ready: then home is ../screens/HomeScreen, the
// map ../screens/MapScreen, and both race addresses ../screens/RaceScreen.
const CommandView = named(() => import("@/features/war-room/command/CommandView"), "CommandView");
const MapScreen = named(() => import("@/features/war-room/map/MapScreen"), "MapScreen");
const RaceList = named(() => import("@/features/war-room/results/RaceList"), "RaceList");
const RaceDossier = named(() => import("@/features/war-room/dossier/RaceDossier"), "RaceDossier");
const SignalsView = named(() => import("@/features/war-room/signals/SignalsView"), "SignalsView");
const NightOps = named(() => import("@/features/war-room/night/NightOps"), "NightOps");
const WallRoute = named(() => import("@/features/war-room/wall/WallRoute"), "WallRoute");
const NewsScreen = named(() => import("@/features/war-room/news/NewsScreen"), "NewsScreen");
const EarlyVoteScreen = named(() => import("@/features/war-room/earlyVote/EarlyVoteScreen"), "EarlyVoteScreen");
const SimScreen = lazy(() => import("@/features/war-room/sim/SimScreen").then((module) => ({ default: module.SimScreen })));

const old = (screen: ReactElement) => <WarRoomScreen>{screen}</WarRoomScreen>;

type Params = Record<string, string | undefined>;
export interface ScreenRoute {
  path: string;
  /** The page title, without " · Whitehall". */
  title: string | ((params: Params) => string);
  element: ReactElement;
}

const raceName = ({ code }: Params) => {
  const race = normaliseRaceCode(code);
  return race ? raceLabel(race) : "Race not found";
};
const placeName = ({ id = "" }: Params) => STATE_NAMES[id] ?? (/^[A-Z]{2}-\d{2}$/.test(id) ? raceLabel(id) : "Places");

/** Every screen in Whitehall's frame: its address, its title, and what it shows. */
export const WHITEHALL_ROUTES: ScreenRoute[] = [
  { path: PATHS.home, title: "The result", element: old(<CommandView />) },
  { path: PATHS.map, title: "Map", element: old(<MapScreen />) },
  { path: PATHS.replay, title: "Replay", element: <ReplayScreen /> },
  { path: PATHS.compare, title: "Compare", element: <CompareScreen /> },
  { path: `${PATHS.places}/:id?`, title: placeName, element: <PlaceScreen /> },
  { path: PATHS.scorecard, title: "Scorecard", element: <ScorecardScreen /> },
  { path: PATHS.races, title: "Races", element: old(<RaceList />) },
  { path: `${PATHS.races}/:code`, title: raceName, element: old(<RaceDossier />) },
  { path: PATHS.signals, title: "Signals", element: old(<SignalsView />) },
  { path: PATHS.night, title: "Election night", element: old(<NightOps />) },
  { path: PATHS.wall, title: "Election night wall", element: old(<WallRoute />) },
  { path: PATHS.news, title: "News", element: old(<NewsScreen />) },
  { path: PATHS.simulator, title: "Midterm simulator", element: old(<SimScreen kind="midterms" />) },
  { path: PATHS.simulatorElectoral, title: "Electoral college simulator", element: old(<SimScreen kind="electoral" />) },
  { path: EARLY_VOTE_PATH, title: "Early vote", element: old(<EarlyVoteScreen />) },
];
