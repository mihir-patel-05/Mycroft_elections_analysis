import { useState } from 'react';
import { certificationAPI, type CertificationRaceTotals } from '../lib/api';
import { button, change, Field, input, primary, readVotes, secondary, votes } from './certificationForm';

/**
 * The round that decided a race: ranked choice's final round (Alaska, Maine), shown beside first choices, or a
 * runoff's certified result. Leave a candidate empty if they were eliminated earlier. Publishing takes two steps, and
 * the server refuses it when another editor changed the round since this form loaded.
 */
export function FinalRoundForm({ race, runoff, busy, run }: {
  race: CertificationRaceTotals; runoff: boolean; busy: boolean; run: (action: () => Promise<string>, options?: { stay?: boolean }) => Promise<boolean>;
}) {
  const [round, setRound] = useState(String(race.rankedChoice[0]?.round ?? (runoff ? 2 : '')));
  const [sourceUrl, setSourceUrl] = useState('');
  const [certifiedAt, setCertifiedAt] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>(Object.fromEntries(race.rankedChoice.map((row) => [row.candidacyId, String(row.votes)])));
  const [winner, setWinner] = useState(race.rankedChoice.find((row) => row.isWinner)?.candidacyId ?? '');
  const [tieNote, setTieNote] = useState('');
  const [checked, setChecked] = useState<{ round: number; results: Array<{ candidacyId: string; votes: number; isWinner: boolean }> } | null>(null);
  const candidates = runoff ? race.candidates.filter((candidate) => race.advanced.includes(candidate.candidacyId)) : race.candidates;
  const count = (candidacyId: string) => Number((typed[candidacyId] ?? '').trim().replace(/,/g, '') || NaN);
  const tied = candidates.some((candidate) => candidate.candidacyId !== winner && count(candidate.candidacyId) === count(winner));

  return (
    <details className="border-t border-slate-700" open={runoff && race.rankedChoice.length === 0}>
      <summary className="cursor-pointer py-2 min-h-10 text-slate-200">{race.race}: {runoff ? 'runoff' : 'ranked-choice final round'}, {race.rankedChoice.length > 0 ? 'recorded' : 'not recorded'}</summary>
      <div className="space-y-3 pb-3">
        {/* Any edit takes the preview away, so what is published is what was shown. */}
        <div className="space-y-3" onChange={() => setChecked(null)}>
          <div className="flex flex-wrap gap-3">
            {runoff
              ? <Field label="Date the state certified the runoff"><input type="date" className={input} value={certifiedAt} onChange={(event) => setCertifiedAt(event.target.value)} /></Field>
              : <Field label="Final round number"><input inputMode="numeric" className={`${input} w-24`} value={round} onChange={(event) => setRound(event.target.value)} /></Field>}
            <Field label="Link to the state’s page" className="flex-1 min-w-full sm:min-w-64"><input type="url" className={`${input} w-full`} value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} /></Field>
          </div>
          <fieldset>
            <legend className="text-slate-300 mb-1">Votes, and who won{!runoff && ' (leave a candidate empty if eliminated earlier)'}</legend>
            {candidates.map((candidate) => (
              <div key={candidate.candidacyId} className="flex flex-wrap items-center gap-x-3 mb-2 text-slate-200">
                <label className="flex items-center gap-2 flex-1 min-w-40 min-h-10">
                  <input type="radio" className="w-4 h-4" name={`winner-${race.contestId}`} aria-label={`${candidate.name} won`} checked={winner === candidate.candidacyId} onChange={() => setWinner(candidate.candidacyId)} />
                  {candidate.name}
                </label>
                <input inputMode="numeric" aria-label={`${candidate.name}, votes`} className={`${input} w-36`} value={typed[candidate.candidacyId] ?? ''} onChange={(event) => setTyped({ ...typed, [candidate.candidacyId]: event.target.value })} />
              </div>
            ))}
          </fieldset>
          {tied && <Field label={`The votes are tied. How did the state decide the winner? (${runoff ? 'shown with the result' : 'kept with the entry'})`}><input className={`${input} w-full`} maxLength={1000} value={tieNote} onChange={(event) => setTieNote(event.target.value)} /></Field>}
        </div>
        <button type="button" className={`${button} ${secondary}`} disabled={busy || !sourceUrl || !winner || (runoff && !certifiedAt) || (tied && !tieNote.trim())} onClick={() => void run(async () => {
          setChecked(null);
          const results = candidates.filter((candidate) => runoff || typed[candidate.candidacyId]?.trim())
            .map((candidate) => ({ candidacyId: candidate.candidacyId, votes: readVotes(typed[candidate.candidacyId], candidate.name), isWinner: candidate.candidacyId === winner }));
          const won = results.find((result) => result.isWinner);
          if (!won) throw new Error('Enter the winner’s votes');
          if (results.some((result) => result.votes > won.votes)) throw new Error('The candidate marked as the winner has fewer votes than another. Check the votes and the winner');
          setChecked({ round: readVotes(round, 'Round'), results });
          return `${race.race}: check the preview, then publish it`;
        }, { stay: true })}>Preview</button>
        {checked && (
          <div className="border border-slate-600 rounded p-3 space-y-2">
            <p className="text-slate-200">{runoff ? `Runoff, certified ${certifiedAt}` : `Final round ${checked.round}`}. {race.rankedChoice.length > 0 ? 'It replaces the one recorded now.' : 'None is recorded yet.'}</p>
            <ul className="text-slate-200">
              {[...checked.results].sort((a, b) => b.votes - a.votes).map((result) => {
                const before = race.rankedChoice.find((row) => row.candidacyId === result.candidacyId);
                return (
                  <li key={result.candidacyId}>
                    {candidates.find((candidate) => candidate.candidacyId === result.candidacyId)?.name}: {votes(result.votes)}{result.isWinner && ', won'}
                    {before && ` (${change(result.votes - before.votes)}${before.isWinner && !result.isWinner ? ', was the winner' : ''})`}
                  </li>
                );
              })}
            </ul>
            <button type="button" className={`${button} ${primary}`} disabled={busy} onClick={() => void run(async () => {
              await certificationAPI.setFinalRound(race.contestId, { expected: race.rankedChoice, ...checked, sourceUrl, certifiedAt: certifiedAt || null, tieNote: tieNote.trim() || null });
              setChecked(null);
              return `${race.race}: ${runoff ? 'runoff' : 'final round'} saved. The public results are updated`;
            })}>Save and publish</button>
          </div>
        )}
      </div>
    </details>
  );
}
