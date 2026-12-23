import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocation } from "react-router-dom";
import { useWarRoomFlags } from "@/features/war-room/flags";
import { CallWatcher } from "@/features/war-room/results/CallAlerts";
import { MarketWatcher } from "@/features/war-room/results/MarketAlerts";
import { useLiveResults } from "@/features/war-room/results/useLiveResults";
import { loadFonts, WHITEHALL_FONTS } from "@/lib/webFonts";
import { removeSkin, useTheme, wearSkin } from "../theme";
import { addAppHead } from "./appHead";
import { AppBar, TabStrip } from "./AppBar";
import { testDataNote } from "./feeds";
import { hashId } from "./hashId";
import { StalePrices, StatusBar, StatusBar2028 } from "./StatusBar";
import { viewOf } from "./tabs";
import "../whitehall.css";
import "@/features/war-room/warRoom.css";

/** Wears the skin from the first render, because a screen may read its colours before any effect has run. */
function useSkin() {
  const theme = useTheme();
  useState(wearSkin);
  useEffect(() => loadFonts(WHITEHALL_FONTS), []);
  useLayoutEffect(() => {
    wearSkin();
    return removeSkin;
  }, []);
  useLayoutEffect(() => addAppHead(theme), [theme]);
}

/**
 * A new screen starts at its top with the focus on it, as a page load would, so a keyboard or a screen reader is not left
 * on the tab it came from. Not on the first load, where the browser has already done it.
 */
function useScreenChange(main: RefObject<HTMLElement>) {
  const { pathname, hash } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else {
      main.current?.focus({ preventScroll: true });
      if (!hash) window.scrollTo(0, 0);
    }
    // Only a new screen counts, not a link within one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  // "#polls" scrolls once its panel has rendered, and once more after the data above it has loaded and moved it down.
  useEffect(() => {
    const id = hashId(hash);
    if (!id) return;
    const scroll = () => document.getElementById(id)?.scrollIntoView({ block: "start" });
    const timers = [0, 900].map((delay) => window.setTimeout(scroll, delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [hash, pathname]);
}

/** Whitehall's frame: title bar, tabs, the screen, the status line, and alerts. It stays mounted while screens change. */
export function Shell({ children }: { children: ReactNode }) {
  useSkin();
  const main = useRef<HTMLElement>(null);
  useScreenChange(main);
  const results = useLiveResults();
  const flags = useWarRoomFlags();
  const in2028 = viewOf(useLocation().pathname) === "2028";
  // The note is about the 2026 results, which the 2028 view does not show.
  const testData = in2028 ? null : testDataNote(results);
  return (
    <>
      <div className="wh shell">
        {/* Moves the focus without changing the address: some screens keep their state behind the "#". */}
        <a className="skip" href="#main" onClick={(event) => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
        {testData ? <div className="band" role="note"><div className="wrap"><span className="t">{testData}</span></div></div> : null}
        <AppBar results={results} />
        <TabStrip />
        <main id="main" className="wrap" tabIndex={-1} ref={main}>
          <StalePrices on={flags.stale_prices} shown={!in2028} />
          <Suspense fallback={<p className="nodata" role="status" style={{ marginTop: 14 }}>Loading screen…</p>}>{children}</Suspense>
        </main>
        {in2028 ? <StatusBar2028 /> : <StatusBar results={results} />}
      </div>
      <div className="wh wr-alert-stack">
        <CallWatcher alerts={flags.watchlist_alerts} />
        {flags.market_alerts && <MarketWatcher />}
      </div>
    </>
  );
}
