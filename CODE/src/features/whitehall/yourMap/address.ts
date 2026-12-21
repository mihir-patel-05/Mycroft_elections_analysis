import type { Outcome, Side } from "@/features/simulator/model";
import { EMPTY_MAP, isUnit, MODES, type Mode, type Picks, UNITS, type YourMap } from "./picks";

/**
 * The whole map lives in the address: `pres=D_CAME.R_TXME2&dem=jane-q-doe_IANH&rnom=john-roe`. Each group is a pick,
 * "_", then two-letter codes run together ("ME2" is Maine's 2nd district). Anything that can't be read is dropped,
 * except a candidate we don't know: that key is kept, so an old link still says someone was picked.
 */
const PARAM: Record<Mode, string> = { dem: "dem", rep: "rep", president: "pres", senate: "sen" };
const NOMINEE: Record<Side, string> = { D: "dnom", R: "rnom" };
const MAP_KEYS = [...Object.values(PARAM), ...Object.values(NOMINEE)];

const CANDIDATE = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
const ALLOWED: Record<Mode, (pick: string) => boolean> = {
  dem: (pick) => CANDIDATE.test(pick),
  rep: (pick) => CANDIDATE.test(pick),
  president: (pick) => pick === "D" || pick === "R" || pick === "T",
  senate: (pick) => pick === "D" || pick === "R",
};

function readPicks(mode: Mode, text: string | null): Picks {
  const picks: Picks = {};
  for (const group of text?.split(".") ?? []) {
    const [pick, codes = ""] = group.split("_");
    if (!ALLOWED[mode](pick)) continue;
    for (const code of codes.match(/[A-Z]{2}\d?/g) ?? []) {
      const unit = code.length > 2 ? `${code.slice(0, 2)}-${code[2]}` : code;
      // A state named twice keeps its first pick, whoever that is.
      if (isUnit(mode, unit) && !(unit in picks)) picks[unit] = pick;
    }
  }
  return picks;
}
function writePicks(mode: Mode, picks: Picks): string {
  const groups = new Map<string, string>();
  for (const unit of UNITS[mode]) if (picks[unit]) groups.set(picks[unit], (groups.get(picks[unit]) ?? "") + unit.replace("-", ""));
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([pick, codes]) => `${pick}_${codes}`).join(".");
}
const readKey = (text: string | null) => (text && CANDIDATE.test(text) ? text : null);

export function readMap(search: URLSearchParams): YourMap {
  return {
    dem: readPicks("dem", search.get(PARAM.dem)),
    rep: readPicks("rep", search.get(PARAM.rep)),
    president: readPicks("president", search.get(PARAM.president)) as Record<string, Outcome>,
    senate: readPicks("senate", search.get(PARAM.senate)) as Record<string, Side>,
    nominees: { D: readKey(search.get(NOMINEE.D)), R: readKey(search.get(NOMINEE.R)) },
  };
}
/** `search` with its map replaced. Other parameters, such as the mode, stay. */
export function writeMap(search: URLSearchParams, map: YourMap): URLSearchParams {
  const next = new URLSearchParams(search);
  for (const key of MAP_KEYS) next.delete(key);
  for (const mode of MODES) {
    const text = writePicks(mode, map[mode]);
    if (text) next.set(PARAM[mode], text);
  }
  for (const side of ["D", "R"] as const) if (map.nominees[side]) next.set(NOMINEE[side], map.nominees[side]);
  return next;
}
/** The map alone, as text: "" is a blank one, and two equal maps are the same text. */
export const mapText = (map: YourMap) => writeMap(new URLSearchParams(), map).toString();
export const mapFromText = (text: string) => readMap(new URLSearchParams(text));
export const BLANK_TEXT = mapText(EMPTY_MAP);

export function readMode(search: URLSearchParams): Mode {
  const mode = search.get("mode");
  return MODES.find((item) => item === mode) ?? "president";
}
export function writeMode(search: URLSearchParams, mode: Mode) {
  const next = new URLSearchParams(search);
  if (mode === "president") next.delete("mode");
  else next.set("mode", mode);
  return next;
}
