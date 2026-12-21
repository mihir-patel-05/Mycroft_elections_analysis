import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { signInRequired } from "@/features/accounts/flags";
import { SignOutButton } from "@/features/accounts/SignOutButton";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { boardOf } from "@/features/war-room/results/useLiveResults";
import { dateTimeEt } from "../format";
import { PATHS } from "../paths";
import { setTheme, useTheme } from "../theme";
import { certification } from "./feeds";
import { FindBox } from "./FindBox";
import { isCurrentTab, TABS } from "./tabs";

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

/** Who this is, the find box, what time the record is from, how much of it is certified, the theme, and sign-out. */
export function AppBar({ results }: { results: LiveResultsState }) {
  const board = boardOf(results);
  return (
    <header className="wrap appbar">
      <Link className="brand" to={PATHS.home}>
        <span className="glyph" aria-hidden="true"><i /><i /><i /><i /></span>
        <span>Whitehall <small>Mycroft · election analysis</small></span>
      </Link>
      <FindBox />
      <div className="ctx">
        <div><span className="k">Record as of</span><span className="num">{board ? dateTimeEt(board.updatedAt) : "–"}</span></div>
        <div><span className="k">Status</span><span className="chip dot">{certification(results)}</span></div>
        <ThemeButton />
        {signInRequired ? <SignOutButton /> : null}
      </div>
    </header>
  );
}

/** One link per screen. On a phone the strip scrolls, and the current tab is brought into view. */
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
      {TABS.map((tab) => <Link key={tab.to} to={tab.to} aria-current={isCurrentTab(tab, pathname) ? "page" : undefined}>{tab.label}</Link>)}
    </nav>
  );
}
