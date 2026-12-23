import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Flag, Loader2, Plus, Search } from 'lucide-react';
import { presidentialFieldAPI, type FieldParty, type FieldPerson, type FieldPersonBody, type FieldStatus, type FieldSuggestion } from '../lib/api';
import { formatCalendarDate } from '../lib/calendarDate';
import { webLink } from '../lib/webLink';

const PARTIES: Array<[FieldParty, string]> = [['D', 'Democratic'], ['R', 'Republican'], ['O', 'Other parties']];
const STATUSES: Array<[FieldStatus, string]> = [
  ['DECLARED', 'Declared'], ['EXPLORATORY', 'Exploring a run'], ['NOMINEE', 'Nominee'], ['WITHDRAWN', 'Withdrew'], ['DECLINED', 'Not running (hidden on the site)'],
];
const statusName = (status: FieldStatus) => STATUSES.find(([value]) => value === status)![1];

type Draft = Record<Exclude<keyof FieldPersonBody, 'party' | 'status'>, string> & { party: FieldParty | ''; status: FieldStatus | '' };
const EMPTY: Draft = { name: '', party: '', status: '', statusDate: '', homeState: '', sourceUrl: '', fecCandidateId: '', notes: '' };
const draftOf = (person: FieldPerson): Draft => ({
  name: person.name, party: person.party, status: person.status, statusDate: person.statusDate ?? '', homeState: person.homeState ?? '',
  sourceUrl: person.sourceUrl, fecCandidateId: person.fecCandidateId ?? '', notes: person.notes ?? '',
});
const bodyOf = (draft: Draft): FieldPersonBody => ({
  name: draft.name.trim(), party: draft.party as FieldParty, status: draft.status as FieldStatus, sourceUrl: draft.sourceUrl.trim(),
  statusDate: draft.statusDate || null, homeState: draft.homeState.trim() || null, fecCandidateId: draft.fecCandidateId.trim() || null, notes: draft.notes.trim() || null,
});

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400';
const INPUT = `w-full rounded-lg bg-slate-900 border border-slate-600 px-3 py-1.5 text-sm text-white [color-scheme:dark] ${FOCUS}`;
const LABEL = 'block text-sm text-slate-300 mb-1';
const PLAIN_BUTTON = `px-3 py-1.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white text-sm rounded-lg ${FOCUS}`;
const MAIN_BUTTON = `px-3 py-1.5 bg-amber-700 hover:bg-amber-600 disabled:opacity-50 text-white text-sm rounded-lg ${FOCUS}`;
const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/**
 * Who is running for president in 2028, kept by hand so the site does not depend on an outside service. FEC filings
 * only fill in the form; nothing is added until it is saved.
 */
export function PresidentialFieldAdmin() {
  const [people, setPeople] = useState<FieldPerson[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<FieldPerson | null>(null);
  const [filings, setFilings] = useState<{ suggestions: FieldSuggestion[]; truncated: boolean } | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setPeople((await presidentialFieldAPI.list()).candidates);
    } catch (error) {
      setLoadError(errorText(error, 'Could not load the list'));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = (next: Draft, person: FieldPerson | null, focus: 'name' | 'status' = 'name') => {
    setDraft(next);
    setEditing(person);
    setMessage(null);
    // After the form is on the page.
    setTimeout(() => {
      form.current?.scrollIntoView({ block: 'nearest' });
      form.current?.querySelector<HTMLElement>(`[name="${focus}"]`)?.focus();
    });
  };
  const close = () => {
    setDraft(null);
    setEditing(null);
    heading.current?.focus();
  };
  const set = (change: Partial<Draft>) => setDraft((current) => current && { ...current, ...change });

  /** The date and link belong to a status, so a new status starts without them. */
  const setStatus = (status: FieldStatus) => {
    if (!editing) return set({ status });
    const saved = draftOf(editing);
    set(status === saved.status ? { status, statusDate: saved.statusDate, sourceUrl: saved.sourceUrl } : { status, statusDate: '', sourceUrl: '' });
  };

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ type: 'success', text: `${done} The site shows it within about a minute.` });
      await load();
      return true;
    } catch (error) {
      setMessage({ type: 'error', text: errorText(error, 'That did not save. Try again.') });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const body = bodyOf(draft);
    const saved = await run(() => (editing ? presidentialFieldAPI.update(editing.id, body) : presidentialFieldAPI.add(body)), `${body.name} saved.`);
    if (!saved) return;
    setFilings((current) => current && { ...current, suggestions: current.suggestions.filter((filing) => filing.fecCandidateId !== body.fecCandidateId) });
    close();
  };

  const remove = async (person: FieldPerson) => {
    if (!window.confirm(`Delete ${person.name}? This can't be undone. If they said they are not running, change their status instead.`)) return;
    if (await run(() => presidentialFieldAPI.remove(person.id), `${person.name} deleted.`)) close();
  };

  const lookUp = async () => {
    setLookingUp(true);
    setLookupError(null);
    try {
      setFilings(await presidentialFieldAPI.suggestions());
    } catch (error) {
      setFilings(null);
      setLookupError(errorText(error, 'The FEC lookup failed. Try again.'));
    } finally {
      setLookingUp(false);
    }
  };

  /** The date stays empty: the first filing may be from an earlier election. */
  const prefill = (filing: FieldSuggestion) => open({
    ...EMPTY, name: filing.name, party: filing.party, sourceUrl: filing.sourceUrl, fecCandidateId: filing.fecCandidateId,
  }, null);

  // Beside the Save button while the form is open, so a refusal is seen.
  const notice = (
    <div aria-live="polite">
      {message && (
        <p className={`rounded-lg px-3 py-2 text-sm ${message.type === 'success' ? 'bg-emerald-900/40 text-emerald-300' : 'bg-red-900/40 text-red-300'}`}>{message.text}</p>
      )}
    </div>
  );

  return (
    <section aria-labelledby="field-title" className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden mb-8">
      <div className="px-6 py-4 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <h2 id="field-title" ref={heading} tabIndex={-1} className="text-lg font-semibold text-white flex items-center gap-2 focus:outline-none">
          <Flag className="w-5 h-5 text-amber-400" aria-hidden="true" />
          2028 presidential candidates
        </h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void lookUp()} disabled={lookingUp} className={`${PLAIN_BUTTON} flex items-center gap-2`}>
            {lookingUp ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Search className="w-4 h-4" aria-hidden="true" />}
            {lookingUp ? 'Looking up…' : 'Look up FEC filings'}
          </button>
          <button type="button" onClick={() => open(EMPTY, null)} className={`${MAIN_BUTTON} flex items-center gap-2`}>
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add a person
          </button>
        </div>
      </div>
      <div className="px-6 py-4 space-y-5">
        <p className="text-sm text-slate-400">
          The people readers can pick on the 2028 pages. People named in at least half of recent national primary polls also
          show there, marked as polled. To hide one, add them as not running.
        </p>
        {!draft && notice}

        {draft && (
          <form ref={form} onSubmit={(event) => void save(event)} onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
            aria-labelledby="field-form-title" className="rounded-lg border border-slate-600 p-4 space-y-4">
            <h3 id="field-form-title" className="font-medium text-white">{editing ? `Edit ${editing.name}` : 'Add a person'}</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="field-name" className={LABEL}>Name</label>
                <input id="field-name" name="name" required maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })}
                  aria-describedby="field-name-help" className={INPUT} />
                <p id="field-name-help" className="text-xs text-slate-400 mt-1">First name first, spelled as polls spell it.</p>
              </div>
              <div>
                <label htmlFor="field-party" className={LABEL}>Party</label>
                <select id="field-party" required value={draft.party} onChange={(event) => set({ party: event.target.value as FieldParty })} className={INPUT}>
                  <option value="" disabled>Choose a party</option>
                  {PARTIES.map(([value, label]) => <option key={value} value={value}>{value === 'O' ? 'Other' : label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="field-status" className={LABEL}>Status</label>
                <select id="field-status" name="status" required value={draft.status} onChange={(event) => setStatus(event.target.value as FieldStatus)} className={INPUT}>
                  <option value="" disabled>Choose a status</option>
                  {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="field-date" className={LABEL}>Date of that status (optional)</label>
                <input id="field-date" type="date" value={draft.statusDate} onChange={(event) => set({ statusDate: event.target.value })} className={INPUT} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="field-source" className={LABEL}>Source link</label>
                <input id="field-source" type="url" required maxLength={1000} value={draft.sourceUrl} onChange={(event) => set({ sourceUrl: event.target.value })}
                  aria-describedby="field-source-help" className={INPUT} />
                <p id="field-source-help" className="text-xs text-slate-400 mt-1">The announcement or filing that shows this status. Readers see it.</p>
              </div>
              <div>
                <label htmlFor="field-state" className={LABEL}>Home state (optional)</label>
                <input id="field-state" maxLength={2} placeholder="PA" value={draft.homeState} onChange={(event) => set({ homeState: event.target.value.toUpperCase() })} className={INPUT} />
              </div>
              <div>
                <label htmlFor="field-fec" className={LABEL}>FEC ID (optional)</label>
                <input id="field-fec" maxLength={9} placeholder="P00000000" value={draft.fecCandidateId} onChange={(event) => set({ fecCandidateId: event.target.value.toUpperCase() })} className={INPUT} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="field-notes" className={LABEL}>Notes for admins (optional, never on the site)</label>
                <textarea id="field-notes" rows={2} maxLength={1000} value={draft.notes} onChange={(event) => set({ notes: event.target.value })} className={INPUT} />
              </div>
            </div>
            {notice}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className={MAIN_BUTTON}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={close} className={PLAIN_BUTTON}>Cancel</button>
            </div>
          </form>
        )}

        {lookupError && <p role="alert" className="rounded-lg px-3 py-2 text-sm bg-red-900/40 text-red-300">{lookupError}</p>}
        {filings && (
          <div className="rounded-lg border border-slate-600 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-medium text-white">FEC filings not on the list ({filings.suggestions.length})</h3>
              <button type="button" onClick={() => setFilings(null)} className={PLAIN_BUTTON}>Close filings</button>
            </div>
            <p className="text-sm text-slate-400 mt-1">
              Active filers who raised money. Anyone can file, so check for an announcement first. Check the spelling too:
              the FEC writes names in capitals.{filings.truncated && ' The FEC has more than fit here.'}
            </p>
            {filings.suggestions.length === 0 ? <p className="text-sm text-slate-300 mt-3">Nobody new.</p> : (
              <ul className="mt-3 max-h-80 overflow-y-auto divide-y divide-slate-700" tabIndex={0} aria-label="FEC filings">
                {filings.suggestions.map((filing) => (
                  <li key={filing.fecCandidateId} className="py-2 pr-2 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="text-slate-300">
                      <span className="text-white">{filing.name}</span> · {filing.partyName ?? 'No party given'}
                      {filing.firstFiled && ` · first filed ${formatCalendarDate(filing.firstFiled)}`}{' · '}
                      <a href={webLink(filing.sourceUrl)} target="_blank" rel="noreferrer" className={`underline ${FOCUS}`} aria-label={`${filing.name}'s FEC page`}>FEC page</a>
                    </span>
                    <button type="button" onClick={() => prefill(filing)} aria-label={`Use this: ${filing.name}`} className={PLAIN_BUTTON}>Use this</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {loadError ? (
          <div role="alert" className="text-sm text-red-300 flex flex-wrap items-center gap-3">
            {loadError}
            <button type="button" onClick={() => void load()} className={PLAIN_BUTTON}>Try again</button>
          </div>
        ) : !people ? (
          <div role="status"><Loader2 className="w-6 h-6 animate-spin text-slate-400 mx-auto" aria-hidden="true" /><span className="sr-only">Loading the list</span></div>
        ) : people.length === 0 ? (
          <p className="text-sm text-slate-300">Nobody is on the list yet. Add a person, or look up FEC filings.</p>
        ) : PARTIES.map(([party, label]) => {
          const members = people.filter((person) => person.party === party);
          return (
            <div key={party}>
              <h3 className="text-sm font-medium text-slate-300 mb-1">{label} ({members.length})</h3>
              {members.length === 0 ? <p className="text-sm text-slate-400">Nobody yet.</p> : (
                <ul className="divide-y divide-slate-700">
                  {members.map((person) => (
                    <li key={person.id} className="py-2 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-sm min-w-0">
                        <div className="text-white font-medium">{person.name}{person.homeState && <span className="text-slate-400 font-normal"> · {person.homeState}</span>}</div>
                        <div className="text-slate-300">
                          {statusName(person.status)}{person.statusDate ? `, ${formatCalendarDate(person.statusDate)}` : ', no date'}{' · '}
                          <a href={webLink(person.sourceUrl)} target="_blank" rel="noreferrer" className={`underline inline-flex items-center gap-1 ${FOCUS}`} aria-label={`Source for ${person.name}`}>
                            Source<ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        </div>
                        {person.notes && <div className="text-slate-400 break-words">{person.notes}</div>}
                        <div className="text-xs text-slate-400">Changed by {person.updatedBy}, {new Date(person.updatedAt).toLocaleString()}</div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => open(draftOf(person), person, 'status')} aria-label={`Change status: ${person.name}`} className={PLAIN_BUTTON}>Change status</button>
                        <button type="button" onClick={() => open(draftOf(person), person)} aria-label={`Edit ${person.name}`} className={PLAIN_BUTTON}>Edit</button>
                        <button type="button" disabled={busy} onClick={() => void remove(person)} aria-label={`Delete ${person.name}`} className={PLAIN_BUTTON}>Delete</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
