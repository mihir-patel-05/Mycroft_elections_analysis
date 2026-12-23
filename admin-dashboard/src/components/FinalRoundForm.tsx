import { useState } from 'react';
import { certificationAPI, type CertificationRaceTotals } from '../lib/api';
import { button, Field, input, primary, readVotes } from './certificationForm';

/**
 * The round that decided a race: ranked choice's final round (Alaska, Maine), shown beside first choices, or a
 * runoff's certified result. Leave a candidate empty if they were eliminated earlier.
 */
export function FinalRoundForm({ race, runoff, busy, run }: {
  race: CertificationRaceTotals; runoff: boolean; busy: boolean; run: (action: () => Promise<string>) => Promise<boolean>;
}) {
  const [round, setRound] = useState(String(race.rankedChoice[0]?.round ?? (runoff ? 2 : '')));
  const [sourceUrl, setSourceUrl] = useState('');
  const [certifiedAt, setCertifiedAt] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>(Object.fromEntries(race.rankedChoice.map((row) => [row.candidacyId, String(row.votes)])));
  const [winner, setWinner] = useState(race.rankedChoice.find((row) => row.isWinner)?.candidacyId ?? '');
  const [tieNote, setTieNote] = useState('');
  const candidates = runoff ? race.candidates.filter((candidate) => race.advanced.includes(candidate.candidacyId)) : race.candidates;
  const count = (candidacyId: string) => Number((typed[candidacyId] ?? '').trim().replace(/,/g, '') || NaN);
  const tied = candidates.some((candidate) => candidate.candidacyId !== winner && count(candidate.candidacyId) === count(winner));

  return (
    <details className="border-t border-slate-700" open={runoff && race.rankedChoice.length === 0}>
      <summary className="cursor-pointer py-2 min-h-10 text-slate-200">{race.race}: {runoff ? 'runoff' : 'ranked-choice final round'}, {race.rankedChoice.length > 0 ? 'recorded' : 'not recorded'}</summary>
      <div className="space-y-3 pb-3">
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
        <button type="button" className={`${button} ${primary}`} disabled={busy || !sourceUrl || !winner || (runoff && !certifiedAt)} onClick={() => void run(async () => {
          const results = candidates.filter((candidate) => runoff || typed[candidate.candidacyId]?.trim())
            .map((candidate) => ({ candidacyId: candidate.candidacyId, votes: readVotes(typed[candidate.candidacyId], candidate.name), isWinner: candidate.candidacyId === winner }));
          await certificationAPI.setFinalRound(race.contestId, { round: readVotes(round, 'Round'), sourceUrl, certifiedAt: certifiedAt || null, tieNote: tieNote.trim() || null, results });
          return `${race.race}: ${runoff ? 'runoff' : 'final round'} saved. The public results are updated`;
        })}>Save and publish</button>
      </div>
    </details>
  );
}
