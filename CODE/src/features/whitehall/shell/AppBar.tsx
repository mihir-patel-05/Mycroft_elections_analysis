import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { signInRequired } from "@/features/accounts/flags";
import { SignOutButton } from "@/features/accounts/SignOutButton";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { boardOf } from "@/features/war-room/results/useLiveResults";
import { view2028Enabled } from "@/lib/featureFlags";
import { dateTimeEt } from "../format";
import { ELECTION_DAY_LABEL } from "../hub2028/calendar";
import { PATHS } from "../paths";
import { setTheme, useTheme } from "../theme";
import { certification } from "./feeds";
import { FindBox } from "./FindBox";
import { isCurrentTab, tabsOf, VIEW_HOME, VIEW_NAMES, viewOf, type View } from "./tabs";

function ThemeButton() {
  const theme = useTheme();
  const other = theme === "light" ? "dark" : "light";
  return (
    <button type="button" className="btn sm" onClick={() => setTheme(other)} aria-label={`Switch to ${other} theme`}>
      <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4Z" fill="currentColor" /></svg>
      {other === "dark" ? "Dark" : "Light"}
    </button>
  );
}

const VIEWS: View[] = ["history", "2028"];
/** Which half of the app is open. Links, not a menu: each view has its own address, so it opens in a new tab and Back works. */
function ViewSwitch({ view }: { view: View }) {
  return (
    <nav className="seg views" aria-label="View">
      {VIEWS.map((item) => <Link key={item} className="btn sm" to={VIEW_HOME[item]} aria-current={item === view ? "true" : undefined}>{VIEW_NAMES[item]}</Link>)}
    </nav>
  );
}

/**
 * Who this is, the view, the find box, what the view's figures rest on (the historical one: what time the record is from
 * and how much of it is certified), the theme, and sign-out.
 */
export function AppBar({ results }: { results: LiveResultsState }) {
  const board = boardOf(results);
  const view = viewOf(useLocation().pathname);
  return (
    <header className="wrap appbar">
      <Link className="brand" to={PATHS.home}>
        <span className="glyph" aria-hidden="true"><i /><i /><i /><i /></span>
        <span>Whitehall <small>Mycroft · {view === "2028" ? "the 2028 election" : "election analysis"}</small></span>
      </Link>
      {view2028Enabled ? <ViewSwitch view={view} /> : null}
      <FindBox />
      <div className="ctx">
        {view === "2028" ? (
          <>
            <div><span className="k">Election day</span><span className="num">{ELECTION_DAY_LABEL}</span></div>
            <div><span className="k">Forecast</span><span className="chip dash">Not released yet</span></div>
          </>
        ) : (
          <>
            <div><span className="k">Record as of</span><span className="num">{board ? dateTimeEt(board.updatedAt) : "–"}</span></div>
            <div><span className="k">Status</span><span className="chip dot">{certification(results)}</span></div>
          </>
        )}
        <ThemeButton />
        {signInRequired ? <SignOutButton /> : null}
      </div>
    </header>
  );
}

/** One link per screen of the open view. On a phone the strip scrolls, and the current tab is brought into view. */
export function TabStrip() {
  const { pathname } = useLocation();
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>('[aria-current="page"]');
    // Set on the strip itself: scrollIntoView would also move the page.
    if (strip.current && tab) strip.current.scrollLeft = tab.offsetLeft - (strip.current.clientWidth - tab.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav className="nav" aria-label="Screens" ref={strip}>
      {tabsOf(viewOf(pathname)).map((tab) => <Link key={tab.to} to={tab.to} aria-current={isCurrentTab(tab, pathname) ? "page" : undefined}>{tab.label}</Link>)}
    </nav>
  );
}
