import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCountyNames } from "@/features/simulator/useCountyNames";
import { find, type Found } from "./find";
import { allTabs, viewOf } from "./tabs";

/**
 * Find a race, state, district, county or screen. The arrow keys move through the list, Enter opens the marked one, and
 * Escape closes it. County names come with the map's shapes, so they load only once someone types a word.
 */
export function FindBox() {
  const navigate = useNavigate();
  const view = viewOf(useLocation().pathname);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typing = text.trim().length > 0;
  const counties = useCountyNames(/[a-z]{3}/i.test(text));
  const found = useMemo(() => find(text, allTabs(view), counties.data ?? null), [text, view, counties.data]);
  const showing = open && typing;

  const go = (item: Found | undefined) => {
    if (!item) return;
    setText("");
    setOpen(false);
    input.current?.blur();
    navigate(item.to);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (found.length) setActive((index) => (index + (event.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (showing) go(found[active]);
      else setOpen(true);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="search" role="search">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.6" /><path d="M10.5 10.5 14.5 14.5" /></svg>
      <input ref={input} type="text" role="combobox" aria-label="Find a race, state, county or screen" aria-autocomplete="list" aria-expanded={showing} aria-controls={list}
        aria-activedescendant={showing && found[active] ? `${list}-${active}` : undefined} autoComplete="off" spellCheck={false}
        placeholder="Find a race, state, county or screen" value={text}
        onChange={(event) => { setText(event.target.value); setActive(0); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      <ul className="results" id={list} role="listbox" aria-label="Matches" hidden={!showing || !found.length}>
        {found.map((item, index) => (
          // mousedown, not click: the input would lose focus and close the list first.
          <li key={item.to} id={`${list}-${index}`} role="option" aria-selected={index === active}
            onMouseDown={(event) => { event.preventDefault(); go(item); }} onMouseEnter={() => setActive(index)}>
            <span>{item.label}</span><span className="small">{item.kind}</span>
          </li>
        ))}
      </ul>
      {showing && !found.length ? <p className="results small" role="status">{counties.isFetching ? "Searching…" : `Nothing matches "${text.trim()}". Try a race such as PA-07 or NC-SEN, a state, or a county.`}</p> : null}
    </div>
  );
}
