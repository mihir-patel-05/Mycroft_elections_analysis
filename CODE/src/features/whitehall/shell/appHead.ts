import type { Theme } from "../theme";

/** Matches --paper in whitehall.css: the browser's own bar, which cannot read a CSS variable. */
const PAPER: Record<Theme, string> = { light: "#F7F8F7", dark: "#0F1213" };

function headTag(name: "link" | "meta", attributes: Record<string, string>) {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return document.head.appendChild(element);
}

/**
 * Offers Whitehall as an installable app while it is open: its manifest, the browser bar's colour, and its own
 * home-screen icon and name on an iPhone or iPad. The rest of the site links no manifest, so it is never offered for
 * install. Returns the undo.
 */
export function addAppHead(theme: Theme) {
  const added = [
    headTag("link", { rel: "manifest", href: "/war-room.webmanifest" }),
    headTag("meta", { name: "theme-color", content: PAPER[theme] }),
    headTag("meta", { name: "apple-mobile-web-app-title", content: "Whitehall" }),
  ];
  const touchIcon = document.head.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  const touchHref = touchIcon?.getAttribute("href");
  if (touchIcon) touchIcon.setAttribute("href", "/war-room-apple-touch-icon.png");
  else added.push(headTag("link", { rel: "apple-touch-icon", href: "/war-room-apple-touch-icon.png" }));
  return () => {
    added.forEach((element) => element.remove());
    if (touchIcon && touchHref) touchIcon.setAttribute("href", touchHref);
  };
}
