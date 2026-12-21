import { useEffect } from "react";
import { matchPath, Outlet, useLocation } from "react-router-dom";
import { WHITEHALL_ROUTES } from "@/features/whitehall/shell/routes";
import { Shell } from "@/features/whitehall/shell/Shell";

/** "Replay · Whitehall", from the route list. The site's own title comes back when someone leaves for an older page. */
function usePageTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const before = document.title;
    return () => { document.title = before; };
  }, []);
  useEffect(() => {
    for (const { path, title } of WHITEHALL_ROUTES) {
      const match = matchPath(path, pathname);
      if (!match) continue;
      document.title = `${typeof title === "string" ? title : title(match.params)} · Whitehall`;
      return;
    }
  }, [pathname]);
}

/** Whitehall: one frame around every screen (shell/routes.tsx). Only routed when VITE_FEATURE_WAR_ROOM is "true". */
export default function Whitehall() {
  usePageTitle();
  return <Shell><Outlet /></Shell>;
}
