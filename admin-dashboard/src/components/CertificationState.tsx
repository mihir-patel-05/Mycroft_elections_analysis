import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  certificationAPI, type CertificationCount, type CertificationEntryBody, type CertificationEntryRow, type CertificationEventType,
  type CertificationPreviewRace, type CertificationRaceTotals, type CertificationStateRow,
} from '../lib/api';
import { formatCalendarDate } from '../lib/calendarDate';
import { button, change, Field, input, primary, readVotes, secondary, votes } from './certificationForm';
import { FinalRoundForm } from './FinalRoundForm';

const EVENTS: Record<CertificationEventType, string> = {
  CERTIFIED: 'Certified',
  CORRECTED: 'Certified counts amended',
  RECOUNT_STARTED: 'Recount started',
  RECOUNT_COMPLETED: 'Recount finished',
  CONTESTED: 'Contested in court',
};
const RANKED_CHOICE_STATES = new Set(['AK', 'ME']);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
const raceCount = (count: number) => `${count} race${count === 1 ? '' : 's'}`;
/** One race's counts as typed: kept as text until the preview, so an empty box is never read as 0. */
type Typed = { total: string; votes: Record<string, string> };

/** One state: its deadline, the entry form with its preview, the final rounds, and everything entered so far. */
export function CertificationState({ row, onChanged }: { row: CertificationStateRow; onChanged: () => Promise<void> }) {
  const { state } = row;
  const [totals, setTotals] = useState<CertificationRaceTotals[]>([]);
  const [entries, setEntries] = useState<CertificationEntryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [deadline, setDeadline] = useState({ deadline: row.deadline?.deadline ?? '', sourceUrl: row.deadline?.sourceUrl ?? '', notes: row.deadline?.notes ?? '' });

  const load = useCallback(async () => {
    const [{ races }, history] = await Promise.all([certificationAPI.totals(state), certificationAPI.entries(state)]);
    setTotals(races);
    setEntries(history.entries);
  }, [state]);
  const panel = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  // On a phone the panel opens below the list of states.
  useEffect(() => { if (window.matchMedia('(max-width: 1023px)').matches) panel.current?.scrollIntoView(); }, []);
  useEffect(() => {
    load().catch((cause) => setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'Could not load the state' }));
  }, [load]);

  /** Runs one action, then shows what it did and reads the state again. Resolves to false when it failed. */
  const run = async (action: () => Promise<string>, { stay = false } = {}): Promise<boolean> => {
    // What happened is written at the top of the panel; the button can be 52 races further down.
    const tell = (ok: boolean, text: string) => {
      setMessage({ ok, text });
      if (!ok || !stay) status.current?.scrollIntoView({ block: 'nearest' });
    };
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      await Promise.all([load(), onChanged()]);
      tell(true, text);
      return true;
    } catch (cause) {
      tell(false, cause instanceof Error ? cause.message : 'Update failed');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const finalRounds = totals.filter((race) => RANKED_CHOICE_STATES.has(state) || race.advanced.length > 0);

  return (
    <div ref={panel} className="space-y-6 text-sm min-w-0">
      <div ref={status} className="min-h-6" aria-live="polite">
        {busy && <p className="text-slate-300 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Working…</p>}
        {message && <p className={message.ok ? 'text-emerald-400' : 'text-red-400'}>{message.text}</p>}
      </div>
      <EntryForm state={state} totals={totals} busy={busy} run={run} />
      {finalRounds.length > 0 && (
        <section>
          <h3 className="text-white font-semibold mb-2">{state} · final rounds</h3>
          {finalRounds.map((race) => (
            <FinalRoundForm key={`${race.contestId}:${JSON.stringify(race.rankedChoice)}`} race={race} runoff={!RANKED_CHOICE_STATES.has(state)} busy={busy} run={run} />
          ))}
        </section>
      )}
      <History state={state} entries={entries} busy={busy} run={run} />
      <section>
        <h3 className="text-white font-semibold mb-2">{state} · certification deadline</h3>
        <div className="flex flex-wrap gap-3 items-end">
          <Field label="Deadline"><input type="date" className={input} value={deadline.deadline} onChange={(event) => setDeadline({ ...deadline, deadline: event.target.value })} /></Field>
          <Field label="Link to the state’s law or calendar" className="flex-1 min-w-full sm:min-w-64"><input type="url" className={`${input} w-full`} value={deadline.sourceUrl} onChange={(event) => setDeadline({ ...deadline, sourceUrl: event.target.value })} /></Field>
          <button type="button" className={`${button} ${secondary}`} disabled={busy || !deadline.deadline || !deadline.sourceUrl} onClick={() => void run(async () => {
            await certificationAPI.setDeadlines({ deadlines: [{ state, ...deadline, notes: deadline.notes || null }] });
            return `${state}: deadline saved`;
          })}>Save deadline</button>
        </div>
        {row.deadline?.notes && <p className="text-slate-400 mt-1">{row.deadline.notes}</p>}
      </section>
      <details>
        <summary className="cursor-pointer py-2 min-h-10 text-white font-semibold">{state} · what the site shows now ({raceCount(totals.length)})</summary>
        {totals.map((race) => (
          <div key={race.race} className="border-t border-slate-700 py-2">
            <p className="text-slate-200 font-medium">
              {race.race} · {votes(race.totalVotes)}{race.totalVotes !== null && ' votes'}
              {race.lastChangedAt && <span className="text-slate-400"> · last changed {day(race.lastChangedAt)}</span>}
            </p>
            <ul className="text-slate-300">
              {race.candidates.map((candidate) => <li key={candidate.candidacyId}>{candidate.name} ({candidate.party ?? 'no party listed'}): {votes(candidate.votes)}</li>)}
            </ul>
          </div>
        ))}
      </details>
    </div>
  );
}

interface FormProps { state: string; busy: boolean; run: (action: () => Promise<string>, options?: { stay?: boolean }) => Promise<boolean> }

function EntryForm({ state, totals, busy, run }: FormProps & { totals: CertificationRaceTotals[] }) {
  const empty = { type: 'CERTIFIED' as CertificationEventType, race: '', date: '', sourceUrl: '', notes: '' };
  const [form, setForm] = useState(empty);
  const [enterCounts, setEnterCounts] = useState(false);
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [pasted, setPasted] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ body: CertificationEntryBody; races: CertificationPreviewRace[] } | null>(null);

  const withCounts = form.type === 'CORRECTED' || (form.type === 'CERTIFIED' && enterCounts);
  // Any edit makes the preview out of date, so recording always follows the numbers on screen.
  const edit = (next: Partial<typeof form>) => {
    setForm({ ...form, ...next });
    setPreview(null);
    if (next.race !== undefined || next.type) setTyped({});
  };
  const editCounts = (next: Record<string, Typed>) => { setTyped(next); setPreview(null); };
  const countable = totals.filter((race) => !form.race || race.race === form.race);
  const shown = withCounts && form.race ? countable : countable.filter((race) => race.race in typed);

  const body = (): CertificationEntryBody => {
    const counts: CertificationCount[] | null = withCounts ? shown.map((race) => ({
      race: race.race,
      votes: race.candidates.map((candidate) => ({ candidacyId: candidate.candidacyId, votes: readVotes(typed[race.race]?.votes[candidate.candidacyId], `${race.race}, ${candidate.name}`) })),
      totalVotes: readVotes(typed[race.race]?.total, `${race.race}, total`),
    })) : null;
    if (withCounts && counts!.length === 0) throw new Error('Paste the state’s counts, or choose a race to type them in');
    return { type: form.type, effectiveAt: form.date, sourceUrl: form.sourceUrl, notes: form.notes || null, races: form.race ? [form.race] : null, counts };
  };
  const included = preview?.races.filter((race) => race.included) ?? [];

  return (
    <section className="space-y-3">
      <h3 className="text-white font-semibold">{state} · record what the state published</h3>
      <div className="flex flex-wrap gap-3 items-end">
        <Field label="What happened">
          <select className={input} value={form.type} onChange={(event) => edit({ type: event.target.value as CertificationEventType })}>
            {Object.entries(EVENTS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </select>
        </Field>
        <Field label="Races">
          <select className={input} value={form.race} onChange={(event) => edit({ race: event.target.value })}>
            <option value="">{form.type === 'CERTIFIED' ? `Every race left in ${state}` : 'Choose a race'}</option>
            {totals.map((race) => <option key={race.race} value={race.race}>{race.race}</option>)}
          </select>
        </Field>
        <Field label="Date the state acted"><input type="date" className={input} value={form.date} onChange={(event) => edit({ date: event.target.value })} /></Field>
      </div>
      <Field label="Link to the state’s page or notice"><input type="url" className={`${input} w-full`} value={form.sourceUrl} onChange={(event) => edit({ sourceUrl: event.target.value })} /></Field>
      <Field label="Notes (shown with the result; optional)"><input className={`${input} w-full`} value={form.notes} onChange={(event) => edit({ notes: event.target.value })} /></Field>

      {form.type === 'CERTIFIED' && (
        <fieldset className="text-slate-300">
          <legend className="mb-1">Counts</legend>
          <label className="flex items-center gap-2 min-h-10"><input type="radio" name={`counts-${state}`} className="w-4 h-4" checked={!enterCounts} onChange={() => { setEnterCounts(false); setPreview(null); }} /> The state certified the counts we show</label>
          <label className="flex items-center gap-2 min-h-10"><input type="radio" name={`counts-${state}`} className="w-4 h-4" checked={enterCounts} onChange={() => { setEnterCounts(true); setPreview(null); }} /> Some certified counts differ: enter them</label>
        </fieldset>
      )}
      {withCounts && (
        <div className="space-y-3 border border-slate-700 rounded p-3">
          <Field label={`Paste the state’s counts: one candidate per line, ${form.race ? '' : 'race first, '}votes last. Add a “Total” line for all votes in the race, write-ins included.`}>
            <textarea rows={5} className={`${input} w-full font-mono`} placeholder={form.race ? 'Candidate name, 123,456\nTotal, 234,567' : `${totals[0]?.race ?? `${state}-SEN`}, Candidate name, 123,456\n${totals[0]?.race ?? `${state}-SEN`}, Total, 234,567`} value={pasted} onChange={(event) => setPasted(event.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-3 items-end">
            <button type="button" className={`${button} ${secondary}`} disabled={busy || !pasted.trim()} onClick={() => void run(async () => {
              const { counts, problems: unread } = await certificationAPI.parseCounts(state, pasted, form.race || null);
              setProblems(unread);
              editCounts({ ...typed, ...Object.fromEntries(counts.filter((count) => !form.race || count.race === form.race).map((count) => [count.race, {
                total: count.totalVotes === null ? typed[count.race]?.total ?? '' : String(count.totalVotes),
                votes: { ...typed[count.race]?.votes, ...Object.fromEntries(count.votes.map((item) => [item.candidacyId, String(item.votes)])) },
              }])) });
              return `Read counts for ${raceCount(counts.length)}. Check them below`;
            }, { stay: true })}>Fill in the boxes</button>
            {!form.race && (
              <Field label="Or add a race to type in">
                <select className={input} value="" onChange={(event) => event.target.value && editCounts({ ...typed, [event.target.value]: { total: '', votes: {} } })}>
                  <option value="">Choose a race</option>
                  {totals.filter((race) => !(race.race in typed)).map((race) => <option key={race.race} value={race.race}>{race.race}</option>)}
                </select>
              </Field>
            )}
          </div>
          {problems.length > 0 && (
            <div role="alert" className="text-amber-400">
              <p>Not used:</p>
              <ul className="list-disc ml-5 break-words">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
            </div>
          )}
          {shown.map((race) => {
            const value = typed[race.race] ?? { total: '', votes: {} };
            const set = (next: Partial<Typed>) => editCounts({ ...typed, [race.race]: { ...value, ...next } });
            return (
              <fieldset key={race.race} className="border-t border-slate-700 pt-2">
                <legend className="text-slate-200 font-medium">{race.race}</legend>
                {race.candidates.map((candidate) => (
                  <label key={candidate.candidacyId} className="flex flex-wrap items-center gap-x-3 mb-2 text-slate-200">
                    <span className="flex-1 min-w-40">{candidate.name} <span className="text-slate-400">(we show {votes(candidate.votes)})</span></span>
                    <input inputMode="numeric" className={`${input} w-36`} value={value.votes[candidate.candidacyId] ?? ''} onChange={(event) => set({ votes: { ...value.votes, [candidate.candidacyId]: event.target.value } })} />
                  </label>
                ))}
                <label className="flex flex-wrap items-center gap-x-3 mb-2 text-slate-200">
                  <span className="flex-1 min-w-40">All votes, write-ins included <span className="text-slate-400">(we show {votes(race.totalVotes)})</span></span>
                  <input inputMode="numeric" className={`${input} w-36`} value={value.total} onChange={(event) => set({ total: event.target.value })} />
                </label>
                {!form.race && <button type="button" className={`${button} ${secondary}`} onClick={() => { const { [race.race]: _removed, ...rest } = typed; editCounts(rest); }}>Remove {race.race}</button>}
              </fieldset>
            );
          })}
          {!form.race && shown.length > 0 && <p className="text-slate-400">Races not listed here are certified with the counts we show.</p>}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="button" className={`${button} ${secondary}`} disabled={busy} onClick={() => { setPreview(null); void run(async () => `${state}: ${(await certificationAPI.refresh(state)).message}`); }}>Get the latest count first</button>
        <button type="button" className={`${button} ${preview ? secondary : primary}`} disabled={busy || !form.date || !form.sourceUrl || (form.type !== 'CERTIFIED' && !form.race)} onClick={() => void run(async () => {
          const request = body();
          const { races } = await certificationAPI.preview(state, request);
          setPreview({ body: request, races });
          return 'Preview ready. Nothing is recorded yet';
        }, { stay: true })}>Preview</button>
      </div>

      {preview && (
        <div className="border border-slate-600 rounded p-3 space-y-2">
          <h4 className="text-white font-medium">{EVENTS[preview.body.type]} {formatCalendarDate(preview.body.effectiveAt)}: {raceCount(included.length)} to record{preview.races.length > included.length && `, ${preview.races.length - included.length} left out`}</h4>
          {preview.races.map((race) => <PreviewRace key={race.contestId} race={race} />)}
          {included.length > 0 && (
            <button type="button" className={`${button} ${primary}`} disabled={busy} onClick={() => void run(async () => {
              const result = await certificationAPI.record(state, { ...preview.body, expected: Object.fromEntries(included.map((race) => [race.contestId, race.snapshotId!])) });
              setForm(empty);
              setTyped({});
              setPasted('');
              setProblems([]);
              setEnterCounts(false);
              setPreview(null);
              return `Recorded for ${raceCount(result.races.length)}: ${result.races.join(', ')}. The public results are updated`;
            })}>Record {raceCount(included.length)} and publish</button>
          )}
        </div>
      )}
    </section>
  );
}

/** One race in the preview. A race with nothing to check stays folded, so a state of 52 reads at a glance. */
function PreviewRace({ race }: { race: CertificationPreviewRace }) {
  const totalChange = race.totalVotes === null || race.lastUnofficialTotal === null ? null : race.totalVotes - race.lastUnofficialTotal;
  const changed = totalChange !== 0 || race.candidates.some((candidate) => candidate.change !== 0);
  const summary = !race.included ? `left out. ${race.reason}`
    : race.uncounted ? 'unopposed, no votes counted'
      : `${votes(race.totalVotes)} votes, ${changed ? `${change(totalChange)} in the total` : 'as counted'}`;
  return (
    <details open={race.included && (changed || race.warnings.length > 0)} className="border-t border-slate-700">
      <summary className="cursor-pointer py-2 min-h-10 text-slate-200"><span className="font-medium">{race.race}</span>: {summary}</summary>
      {race.warnings.map((warning) => <p key={warning} className="text-amber-400 flex items-start gap-2 mb-1"><AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{warning}</span></p>)}
      {!race.uncounted && race.candidates.length > 0 && (
        <table className="w-full text-left mb-2">
          <caption className="text-left text-slate-400">Compared with the last unofficial count{race.lastUnofficialAsOf && `, ${day(race.lastUnofficialAsOf)}`}</caption>
          <thead className="text-slate-400"><tr><th scope="col">Candidate</th><th scope="col" className="text-right px-2">Unofficial</th><th scope="col" className="text-right px-2">New</th><th scope="col" className="text-right">Change</th></tr></thead>
          <tbody className="text-slate-200">
            {race.candidates.map((candidate) => (
              <tr key={candidate.candidacyId}><th scope="row" className="font-normal">{candidate.name}</th><td className="text-right px-2 tabular-nums">{votes(candidate.lastUnofficial)}</td><td className="text-right px-2 tabular-nums">{votes(candidate.votes)}</td><td className="text-right tabular-nums">{change(candidate.change)}</td></tr>
            ))}
            <tr className="border-t border-slate-700"><th scope="row" className="font-normal">All votes</th><td className="text-right px-2 tabular-nums">{votes(race.lastUnofficialTotal)}</td><td className="text-right px-2 tabular-nums">{votes(race.totalVotes)}</td><td className="text-right tabular-nums">{change(totalChange)}</td></tr>
          </tbody>
        </table>
      )}
    </details>
  );
}

/** Everything entered for the state. Undo adds an entry that puts the earlier numbers back; nothing is deleted. */
function History({ state, entries, busy, run }: FormProps & { entries: CertificationEntryRow[] }) {
  const [undoing, setUndoing] = useState<{ entryId: string; race: string } | null>(null);
  return (
    <section>
      <h3 className="text-white font-semibold mb-2">{state} · entries</h3>
      {entries.length === 0 && <p className="text-slate-400">Nothing entered yet.</p>}
      <ul>
        {entries.map((entry) => {
          const left = entry.races.filter((race) => !entry.undone.includes(race));
          const what = entry.action === 'UNDO' ? 'Undone' : entry.action === 'FINAL_ROUND' ? 'Final round' : EVENTS[entry.type!];
          return (
            <li key={entry.entryId} className="border-t border-slate-700 py-2 text-slate-300">
              <p><span className="text-white font-medium">{what}</span>{entry.effectiveAt && ` ${day(entry.effectiveAt)}`} · {entry.races.length > 4 ? raceCount(entry.races.length) : entry.races.join(', ')}{entry.undone.length > 0 && <span className="text-amber-400"> · {left.length === 0 ? 'undone' : `undone for ${entry.undone.join(', ')}`}</span>}</p>
              <p className="text-slate-400 break-words">Entered {new Date(entry.enteredAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} by {entry.by} · <a className="text-amber-400 underline" href={entry.sourceUrl} target="_blank" rel="noreferrer">source</a>{entry.notes && ` · ${entry.notes}`}</p>
              {entry.action !== 'UNDO' && left.length > 0 && (undoing?.entryId !== entry.entryId ? (
                <button type="button" className={`${button} ${secondary} mt-1`} disabled={busy} onClick={() => setUndoing({ entryId: entry.entryId, race: '' })}>Undo…</button>
              ) : (
                <div className="flex flex-wrap gap-3 items-end mt-1">
                  {left.length > 1 && (
                    <Field label="Undo for">
                      <select className={input} value={undoing.race} onChange={(event) => setUndoing({ ...undoing, race: event.target.value })}>
                        <option value="">All {raceCount(left.length)}</option>
                        {left.map((race) => <option key={race} value={race}>{race}</option>)}
                      </select>
                    </Field>
                  )}
                  <button type="button" className={`${button} ${primary}`} disabled={busy} onClick={() => void run(async () => {
                    const { races } = await certificationAPI.undo(state, { entryId: entry.entryId, race: undoing.race || null });
                    setUndoing(null);
                    return `Undone for ${races.join(', ')}. The public results are updated`;
                  })}>Undo and publish</button>
                  <button type="button" className={`${button} ${secondary}`} onClick={() => setUndoing(null)}>Keep it</button>
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
