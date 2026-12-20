export type KeyAction = "toggle" | "back" | "forward" | "previous-call" | "next-call" | "start" | "end";

type Press = Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented">;
/** What has focus: something that needs its own keys, a button or link (which needs only Space), or nothing. */
export type Focus = "own-keys" | "button" | "none";

/** What a key does to the replay, or null to leave it alone. Pure, so the rules can be tested. */
export function keyAction(press: Press, focus: Focus): KeyAction | null {
  if (press.defaultPrevented || press.ctrlKey || press.metaKey || press.altKey || focus === "own-keys") return null;
  switch (press.key) {
    case " ": return focus === "button" || press.shiftKey ? null : "toggle";
    case "ArrowLeft": return press.shiftKey ? "previous-call" : "back";
    case "ArrowRight": return press.shiftKey ? "next-call" : "forward";
    case "Home": return "start";
    case "End": return "end";
    default: return null;
  }
}

/** Boxes, menus, scrolling tables and the map use the arrow keys themselves. The scrubber is ours. */
export function focusOf(target: EventTarget | null): Focus {
  if (!(target instanceof Element)) return "none";
  if (target.closest("[data-replay-scrubber]")) return "none";
  if (target.closest('input, select, textarea, [contenteditable="true"], canvas, [tabindex="0"], [role="dialog"], [role="menu"], [role="listbox"], [role="tablist"], [role="application"]')) return "own-keys";
  return target.closest("button, a, summary") ? "button" : "none";
}
