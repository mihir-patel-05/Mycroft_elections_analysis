import { useState } from "react";
import { Chip, Pane } from "../ui/parts";
import { SAVED_LIMIT, savedOn, savedSummary, type useSavedMaps } from "./saved";

/** The link, and maps kept in this browser. `text` is the map on screen; "" is a blank one. */
export function KeepPanel({ text, maps: { saved, save, remove }, onOpen }: { text: string; maps: ReturnType<typeof useSavedMaps>; onOpen: (text: string) => void }) {
  const [message, setMessage] = useState<{ text: string; about: string; url?: string } | null>(null);
  const say = (words: string, url?: string) => setMessage({ text: words, about: text, url });
  const copy = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      say("Link copied. Anyone who opens it sees this map.");
    } catch {
      say("The link could not be copied. Copy it from here:", url);
    }
  };
  const onSave = () => {
    const result = save(text);
    say(result === "saved" ? "Saved in this browser." : result === "full" ? `This browser already keeps ${SAVED_LIMIT} maps. Delete one to save another.`
      : "This browser would not keep the map. Copy the link instead.");
  };
  const here = saved.find((item) => item.map === text);
  // A message is about the map it was said of, so it goes when the map changes.
  const shown = message?.about === text ? message : null;
  return (
    <Pane title="Keep it">
      <div className="row">
        <button type="button" className="btn solid" disabled={text === "" || Boolean(here)} onClick={onSave}>{here ? "Saved" : "Save in this browser"}</button>
        <button type="button" className="btn" onClick={() => void copy()}>Copy link</button>
      </div>
      <div role="status" className="ym-said">{shown?.text}</div>
      {shown?.url ? <input className="ym-url" readOnly aria-label="Link to this map" value={shown.url} onFocus={(event) => event.target.select()} /> : null}
      {saved.length ? (
        <ul className="ym-saved" aria-label="Saved maps">
          {saved.map((item) => (
            <li key={item.savedAt}>
              <span><strong>{savedOn(item.savedAt)}</strong> {item.map === text ? <Chip kind="plain">On screen</Chip> : null}<span className="small">{savedSummary(item.map)}</span></span>
              <span className="row">
                <button type="button" className="btn sm" disabled={item.map === text} aria-label={`Open the map saved ${savedOn(item.savedAt)}`} onClick={() => onOpen(item.map)}>Open</button>
                <button type="button" className="btn sm" aria-label={`Delete the map saved ${savedOn(item.savedAt)}`}
                  onClick={() => say(remove(item.savedAt) ? "Saved map deleted. The map on screen has not changed." : "This browser would not delete the map.")}>Delete</button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="small">Your picks are in this page's link and, if you save them, in this browser. They are never sent to us.</p>
    </Pane>
  );
}
