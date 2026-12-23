/** Google Fonts stylesheets, kept out of our own CSS. */
export const SITE_FONTS = "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000&family=Inter:wght@400..800&family=Source+Sans+3:ital,wght@0,200..900;1,200..900&display=swap";
export const WHITEHALL_FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@400..700&family=JetBrains+Mono:wght@400..700&display=swap";

/**
 * Adds a font stylesheet once, without holding up the page. An @import inside one of our stylesheets would fail that
 * whole stylesheet when Google Fonts is blocked or down, and a screen that loads on demand would then not open. This
 * way the page only falls back to the system's fonts.
 */
export function loadFonts(href: string, doc: Pick<Document, "createElement" | "head"> = document) {
  if ([...doc.head.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.getAttribute("href") === href)) return;
  const link = doc.createElement("link");
  link.setAttribute("rel", "stylesheet");
  link.setAttribute("href", href);
  doc.head.appendChild(link);
}
