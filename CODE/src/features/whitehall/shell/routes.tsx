import { lazy, type ComponentType, type ReactElement } from "react";
import { normaliseRaceCode, raceLabel, STATE_NAMES } from "@/features/war-room/raceCodes";
import { news2028Enabled, view2028Enabled } from "@/lib/featureFlags";
import { PATHS } from "../paths";
import { SOON_SCREENS } from "../hub2028/soon";
import { EARLY_VOTE_PATH } from "./paths";
import { WarRoomScreen } from "./WarRoomScreen";

const named = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((module) => ({ default: module[name] })));

const MapScreen = lazy(() => import("../screens/MapScreen"));
const ReplayScreen = lazy(() => import("../screens/ReplayScreen"));
const CompareScreen = lazy(() => import("../screens/CompareScreen"));
const PlaceScreen = lazy(() => import("../screens/PlaceScreen"));
const ScorecardScreen = lazy(() => import("../screens/ScorecardScreen"));
const HomeScreen = lazy(() => import("../screens/HomeScreen"));
const RaceScreen = lazy(() => import("../screens/RaceScreen"));

const Hub2028Screen = lazy(() => import("../screens/Hub2028Screen"));
const YourMapScreen = lazy(() => import("../screens/YourMapScreen"));
const PrimariesScreen = lazy(() => import("../screens/PrimariesScreen"));
const News2028Screen = lazy(() => import("../screens/News2028Screen"));
const ForecastSoonScreen = lazy(() => import("../screens/ForecastSoonScreen"));

// From the War Room.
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
const placeName = ({ id = "" }: Params) => (hasOwn(STATE_NAMES, id) ? STATE_NAMES[id] : /^[A-Z]{2}-\d{2}$/.test(id) ? raceLabel(id) : "Places");

/** The 2028 view. Without its flag these addresses do not exist. */
const ROUTES_2028: ScreenRoute[] = view2028Enabled ? [
  { path: PATHS.hub2028, title: "2028 hub", element: <Hub2028Screen /> },
  { path: PATHS.yourMap, title: "Your map", element: <YourMapScreen /> },
  { path: PATHS.primaries, title: "Primaries", element: <PrimariesScreen /> },
  ...(news2028Enabled ? [{ path: PATHS.news2028, title: "News 2028", element: <News2028Screen /> }] : []),
  ...SOON_SCREENS.map((screen) => ({ path: screen.path, title: screen.title, element: <ForecastSoonScreen key={screen.path} screen={screen} /> })),
] : [];

/** Every screen in Whitehall's frame: its address, its title, and what it shows. */
export const WHITEHALL_ROUTES: ScreenRoute[] = [
  { path: PATHS.home, title: "The result", element: <HomeScreen /> },
  { path: PATHS.map, title: "Map", element: <MapScreen /> },
  { path: PATHS.replay, title: "Replay", element: <ReplayScreen /> },
  { path: PATHS.compare, title: "Compare", element: <CompareScreen /> },
  { path: `${PATHS.places}/:id?`, title: placeName, element: <PlaceScreen /> },
  { path: PATHS.scorecard, title: "Scorecard", element: <ScorecardScreen /> },
  { path: PATHS.races, title: "Races", element: <RaceScreen /> },
  { path: `${PATHS.races}/:code`, title: raceName, element: <RaceScreen /> },
  { path: PATHS.signals, title: "Signals", element: old(<SignalsView />) },
  { path: PATHS.night, title: "Election night", element: old(<NightOps />) },
  { path: PATHS.wall, title: "Election night wall", element: old(<WallRoute />) },
  { path: PATHS.news, title: "News", element: old(<NewsScreen />) },
  { path: PATHS.simulator, title: "Midterm simulator", element: old(<SimScreen kind="midterms" />) },
  { path: PATHS.simulatorElectoral, title: "Electoral college simulator", element: old(<SimScreen kind="electoral" />) },
  { path: EARLY_VOTE_PATH, title: "Early vote", element: old(<EarlyVoteScreen />) },
  ...ROUTES_2028,
];import { hasOwn } from "@/lib/hasOwn";

