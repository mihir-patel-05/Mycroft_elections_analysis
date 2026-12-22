import { Link } from "react-router-dom";
import { useField } from "../api/client";
import { DelegateRules } from "../hub2028/DelegateRules";
import { FieldSource } from "../hub2028/FieldNotes";
import { FieldParty } from "../hub2028/FieldParty";
import { PrimaryPollsPane } from "../hub2028/PrimaryPollsPane";
import { PATHS } from "../paths";
import { Pane, ReadState, ScreenHead } from "../ui/parts";
import "../hub2028/hub2028.css";

/** Both nominations side by side: who is running, what the polls say, and the delegate rules. */
export default function PrimariesScreen() {
  const field = useField();
  const answer = field.data;
  return (
    <>
      <ScreenHead title="Primaries" lede="Who is running for each party's 2028 nomination, and the newest polls."
        actions={<Link className="btn" to={PATHS.yourMap}>Fill in the states</Link>} />
      <Pane id="field" title="The field">
        {answer ? (
          <>
            <div className="cols">
              <FieldParty candidates={answer.data.candidates} party="D" />
              <FieldParty candidates={answer.data.candidates} party="R" />
              {answer.data.candidates.some((person) => person.party === "O") ? <FieldParty candidates={answer.data.candidates} party="O" /> : null}
            </div>
            <p className="small h28-gap">
              Someone missing, or someone you'd leave out? Change the <Link to={`${PATHS.yourMap}?mode=dem`}>Democratic list</Link> or the <Link to={`${PATHS.yourMap}?mode=rep`}>Republican list</Link> on your own map.
            </p>
            <FieldSource data={answer.data} meta={answer.meta} />
          </>
        ) : <ReadState loading={field.isPending} error={field.error} what="the field" retry={() => void field.refetch()} />}
      </Pane>
      <PrimaryPollsPane />
      <DelegateRules />
    </>
  );
}
