import { Link } from "react-router-dom";
import { useField } from "../api/client";
import type { FieldCandidate, Party } from "../api/types";
import { PARTY_NAMES } from "../format";
import { PATHS } from "../paths";
import { Pane, PartyMark, ReadState } from "../ui/parts";
import { groupField } from "./field";
import { FieldSource } from "./FieldNotes";

const Summary = ({ candidates, party }: { candidates: FieldCandidate[]; party: Party }) => {
  const groups = groupField(candidates, party);
  return (
    <div>
      <h3 className="h3"><PartyMark party={party} />{PARTY_NAMES[party]}</h3>
      {groups.length ? (
        <dl className="kv h28-gap">
          {groups.map((group) => <div key={group.status} className="h28-kv"><dt>{group.title} <span className="num">{group.people.length}</span></dt><dd>{group.people.map((person) => person.name).join(", ")}</dd></div>)}
        </dl>
      ) : <p className="nodata h28-gap">Nobody is on this list yet.</p>}
    </div>
  );
};

/** Who is in the presidential race, by party and status. The primaries screen has the dates and sources. */
export function FieldSummary() {
  const field = useField();
  const answer = field.data;
  return (
    <Pane id="field" title="Running for president" actions={<Link to={PATHS.primaries}>Open the primaries</Link>}>
      {answer ? (
        <>
          <div className="cols"><Summary candidates={answer.data.candidates} party="D" /><Summary candidates={answer.data.candidates} party="R" /></div>
          <FieldSource data={answer.data} meta={answer.meta} />
        </>
      ) : <ReadState loading={field.isPending} error={field.error} what="the field" retry={() => void field.refetch()} />}
    </Pane>
  );
}
