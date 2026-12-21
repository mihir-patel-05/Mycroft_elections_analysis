import { PATHS } from "../paths";

export interface SoonScreen { path: string; title: string; line: string }

/** The screens that wait for the forecast, and what each will do. */
export const SOON_SCREENS: SoonScreen[] = [
  { path: PATHS.forecast, title: "Forecast", line: "Each party's chance of winning the presidency, the Senate and the House, and how sure the forecast is." },
  { path: PATHS.scenarios, title: "Scenarios", line: "Change one thing, such as turnout or a state's result, and see what else moves with it." },
  { path: PATHS.pathsTo270, title: "Paths to 270", line: "The combinations of states that get each party to 270 electoral votes." },
  { path: PATHS.signalBoard, title: "Signal board", line: "Our forecast beside polls and market prices, and where they disagree." },
  { path: PATHS.trackRecord, title: "Track record", line: "Every forecast we publish, scored against what happened." },
  { path: PATHS.night2028, title: "Election night 2028", line: "The count on Nov 7, 2028, and what is still out." },
];
