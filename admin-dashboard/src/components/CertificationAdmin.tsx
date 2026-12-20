import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, Loader2 } from 'lucide-react';
import { certificationAPI, type CertificationStateRow } from '../lib/api';
import { formatCalendarDate } from '../lib/calendarDate';
import { CertificationState } from './CertificationState';
import { button, Field, input, primary } from './certificationForm';

/**
 * After the election (#136, #153): what each state has certified, its deadline, and the form that records it.
 * Recording publishes: the public results say "certified" with the date and the state's link right away.
 */
export function CertificationAdmin() {
  const [states, setStates] = useState<CertificationStateRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [settlements, setSettlements] = useState<Awaited<ReturnType<typeof certificationAPI.settlementDisagreements>> | null>(null);

  const load = useCallback(async () => {
    try {
      setStates((await certificationAPI.list()).states);
      setError(null);
      setSettlements(await certificationAPI.settlementDisagreements().catch(() => null));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load certification');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const done = states.filter((row) => row.certified === row.races).length;
  const overdue = states.filter((row) => row.overdue);
  const noDeadline = states.filter((row) => !row.deadline).length;
  const row = states.find((item) => item.state === selected);

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden mb-8">
      <div className="px-4 sm:px-6 py-4 border-b border-slate-700">
        <h2 className="text-lg font-semibold text-white flex items-center gap-2">
          <BadgeCheck className="w-5 h-5 text-amber-400" />
          Certification · 2026 federal races
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Enter what each state publishes, with the link to its page. Preview shows what will change; recording it updates the public results.
        </p>
      </div>
      {error && <p role="alert" className="px-4 sm:px-6 pt-3 text-sm text-red-400">{error}</p>}
      {loading ? (
        <div className="p-6 text-slate-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
      ) : states.length > 0 && (
        <div className="p-4 sm:p-6 space-y-4">
          <div className="text-sm text-slate-300 space-y-1">
            <p>{done} of {states.length} states have certified every race.{noDeadline > 0 && ` ${noDeadline} have no deadline entered, so they can’t be flagged as late.`}</p>
            {overdue.length > 0 && (
              <p className="text-amber-400 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                <span>Past the deadline with races not certified: {overdue.map((item) => item.state).join(', ')}</span>
              </p>
            )}
            {settlements && settlements.settled > 0 && (
              <p>
                Kalshi: {settlements.settled} race markets settled.{' '}
                {settlements.disagreements.length === 0 ? 'None disagrees with the race’s called winner.' : 'These settled against the called winner:'}
              </p>
            )}
            {settlements && settlements.disagreements.length > 0 && (
              <ul className="list-disc ml-5 text-amber-400">
                {settlements.disagreements.map((item) => <li key={item.market}>{item.race}: {item.market} settled YES on “{item.settledOutcome}”; called for {item.winner}</li>)}
              </ul>
            )}
          </div>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="space-y-4 min-w-0">
              <label className="flex items-center gap-2 text-sm text-slate-300 min-h-10">
                <input type="checkbox" className="w-4 h-4" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} />
                Only states with races to certify
              </label>
              <div className="overflow-y-auto max-h-72 lg:max-h-[40rem] border border-slate-700 rounded">
                <table className="w-full text-sm text-left">
                  <thead className="text-slate-400 bg-slate-800 sticky top-0"><tr><th scope="col" className="px-2 py-2">State</th><th scope="col" className="px-2">Certified</th><th scope="col" className="px-2">Deadline</th></tr></thead>
                  <tbody>
                    {states.filter((item) => !onlyOpen || item.uncertified.length > 0 || item.runoffs.length > 0).map((item) => (
                      <tr key={item.state} className={`border-t border-slate-700 ${selected === item.state ? 'bg-slate-700/60' : ''}`}>
                        <th scope="row" className="px-1 font-medium">
                          <button type="button" aria-pressed={selected === item.state} aria-label={`Open ${item.state}`} className="min-h-10 min-w-10 px-2 text-amber-400 underline underline-offset-2" onClick={() => setSelected(item.state)}>{item.state}</button>
                        </th>
                        <td className="px-2 text-slate-300">
                          <span className={item.certified === item.races ? 'text-emerald-400' : ''}>{item.certified} of {item.races}</span>
                          {item.recount > 0 && <span className="block text-amber-400">{item.recount} in recount</span>}
                          {item.contested > 0 && <span className="block text-amber-400">{item.contested} contested</span>}
                          {item.runoffs.length > 0 && <span className="block text-amber-400">Runoff to enter: {item.runoffs.join(', ')}</span>}
                        </td>
                        <td className="px-2 text-slate-300">
                          {item.deadline ? formatCalendarDate(item.deadline.deadline) : <span className="text-slate-400">Not entered</span>}
                          {item.overdue && <span className="flex items-center gap-1 text-amber-400"><AlertTriangle className="w-4 h-4" /> Past</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PasteDeadlines onSaved={load} />
            </div>
            {row ? <CertificationState key={row.state} row={row} onChanged={load} /> : <p className="text-sm text-slate-400">Choose a state to record its certification.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function PasteDeadlines({ onSaved }: { onSaved: () => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const { saved } = await certificationAPI.setDeadlines({ text });
      setText('');
      setMessage({ ok: true, text: `Saved ${saved.length} deadlines: ${saved.join(', ')}` });
      await onSaved();
    } catch (cause) {
      setMessage({ ok: false, text: cause instanceof Error ? cause.message : 'Save failed' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="text-sm text-slate-300 border border-slate-700 rounded px-3">
      <summary className="cursor-pointer py-2 min-h-10">Paste deadlines for several states</summary>
      <div className="space-y-2 pb-3">
        <Field label="One state per line: state, date (YYYY-MM-DD), link to the law or the state’s calendar">
          <textarea rows={5} className={`${input} w-full font-mono`} value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
        <button type="button" className={`${button} ${primary}`} disabled={busy || !text.trim()} onClick={() => void save()}>Save deadlines</button>
        {message && <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'text-emerald-400' : 'text-red-400'}>{message.text}</p>}
      </div>
    </details>
  );
}
