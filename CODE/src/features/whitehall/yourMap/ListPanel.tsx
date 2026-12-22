import { type FormEvent, useId, useRef, useState } from "react";
import type { Side } from "@/features/simulator/model";
import type { FieldCandidate } from "../api/types";
import { PARTY_NAMES } from "../format";
import { Pane } from "../ui/parts";
import { mapText } from "./address";
import { STATUS_NOTE } from "./brushes";
import { addPerson, everyoneFor, heldBy, putBack, removePerson } from "./lists";
import { NAME_LIMIT } from "./names";
import type { YourMap } from "./picks";

/** What removing someone also took with them. */
const alsoUndone = (held: { states: number; nominee: boolean }) => [
  held.states ? `${held.states} ${held.states === 1 ? "state was" : "states were"} cleared.` : "",
  held.nominee ? "They are no longer the nominee on your presidential map." : "",
].filter(Boolean).join(" ");

/** Add people to one party's list and take them off. It changes this map only, never the list our editors keep. */
export function ListPanel({ map, field, side, change, onAdded, onChanged }: {
  map: YourMap; field: FieldCandidate[] | null; side: Side;
  change: (what: string, update: (map: YourMap) => YourMap) => void;
  onAdded: (key: string) => void; onChanged: () => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; about: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const summary = useRef<HTMLElement>(null);

  const everyone = everyoneFor(map, field, side);
  const people = everyone.filter((person) => !person.removed);
  const removed = everyone.filter((person) => person.removed);
  // A message is about the map it was said of, so it goes when the map changes.
  const shown = message?.about === mapText(map) ? message.text : "";
  const done = (next: YourMap, text: string) => {
    setMessage({ text, about: mapText(next) });
    setProblem(null);
    onChanged();
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const result = addPerson(map, field, side, name);
    input.current?.focus();
    if ("problem" in result) {
      setProblem(result.problem);
      return;
    }
    change(`adding ${result.name}`, () => result.map);
    done(result.map, result.back ? `${result.name} is back on the list.` : `${result.name} added. States you select now go to ${result.name}.`);
    onAdded(result.key);
    setName("");
  };
  const remove = (person: { key: string; name: string }) => {
    const next = removePerson(map, field, side, person.key);
    change(`removing ${person.name}`, () => next);
    done(next, `${person.name} removed. ${alsoUndone(heldBy(map, side, person.key))}`.trim());
    // The button that was pressed is gone.
    summary.current?.focus();
  };
  const restore = (person: { key: string; name: string }) => {
    const next = putBack(map, side, person.key);
    change(`putting ${person.name} back`, () => next);
    done(next, `${person.name} is back on the list.`);
    summary.current?.focus();
  };

  return (
    <Pane title={`${PARTY_NAMES[side]} candidates`}>
      <form className="ym-add" onSubmit={add} noValidate>
        <label className="field">
          Add a candidate
          <input ref={input} type="text" value={name} maxLength={NAME_LIMIT} autoComplete="off" placeholder="First and last name"
            aria-invalid={problem !== null} aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => { setName(event.target.value); setProblem(null); }} />
        </label>
        <button type="submit" className="btn">Add</button>
      </form>
      {problem ? <p id={`${id}-problem`} role="alert" className="ym-said"><strong>{problem}</strong></p> : null}
      <div role="status" className="ym-said">{shown}</div>
      <details className="disc">
        <summary ref={summary}>Remove candidates ({people.length} listed{removed.length ? `, ${removed.length} removed` : ""})</summary>
        <div className="stack">
          {people.length ? (
            <ul className="ym-people" aria-label="On the list">
              {people.map((person) => (
                <li key={person.key}>
                  <span><strong>{person.name}</strong><span className="small">{STATUS_NOTE[person.status]}</span></span>
                  <button type="button" className="btn sm" aria-label={`Remove ${person.name}`} onClick={() => remove(person)}>Remove</button>
                </li>
              ))}
            </ul>
          ) : <p className="small">Nobody is on this list.</p>}
          {removed.length ? (
            <>
              <h4 className="eyebrow">Removed</h4>
              <ul className="ym-people" aria-label="Removed from the list">
                {removed.map((person) => (
                  <li key={person.key}>
                    <span>{person.name}</span>
                    <button type="button" className="btn sm" aria-label={`Put ${person.name} back`} onClick={() => restore(person)}>Put back</button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </details>
      <p className="small">This changes your map and its link only. Our own list of who is running stays the same.</p>
    </Pane>
  );
}
