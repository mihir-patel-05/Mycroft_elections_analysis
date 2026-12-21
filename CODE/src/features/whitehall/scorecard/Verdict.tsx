import type { SignalScore } from "../api/types";
import { asOfEt } from "../format";
import { favoured, outcomeOf, signalOf, signalValue, verdictOf, whyNotScored, type Race, type Said } from "./scores";

/** Right, wrong or level: a mark and a word, so it never rests on colour. */
export const Verdict = ({ said }: { said: Said }) => (
  <span className={`sc-verdict sc-${outcomeOf(said)}`}><i aria-hidden="true">{verdictOf(said).mark}</i>{verdictOf(said).word}</span>
);

/** What one signal said about one race at the cut-off and how it ended, or why it was not scored. */
export function SignalSaid({ race, signal }: { race: Race; signal: SignalScore }) {
  const { id, type } = signal;
  const said = signalOf(race, id);
  if (!said) return <>{`not scored: ${whyNotScored(signal, race.code)?.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase()) ?? "no reason was recorded"}.`}</>;
  return (
    <>
      {said.favours ? `favoured ${favoured(type, said.value, said.favours)}` : `level, at ${signalValue(type, said.value, null)}`}
      {type === "poll average" ? ", newest poll ended " : ", as of "}<span className="num">{asOfEt(said.asOf)}</span>. {verdictOf(said).ended}
    </>
  );
}
