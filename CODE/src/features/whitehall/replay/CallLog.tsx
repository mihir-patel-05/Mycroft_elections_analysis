import { memo, useState } from "react";
import { raceLabel } from "@/features/war-room/raceCodes";
import type { RaceCode } from "../api/types";
import { dateTimeEt } from "../format";
import { Chip, Pane, PartyMark } from "../ui/parts";
import type { LogEntry, ReplayIndex } from "./engine";

const FIRST = 30;

function Entry({ entry, at, onPick }: { entry: LogEntry; at: number; onPick: (code: RaceCode) => void }) {
  const { call, contest, kind } = entry;
  const name = contest?.candidates.find((item) => item.id === call.candidateId);
  const gone = kind !== "withdrawn" && call.retractedAt !== null && call.retractedAt <= at;
  return (
    <li>
      <span className="num rp-when">{dateTimeEt(entry.at).replace(" ET", "")}</span>
      <span>
        <button type="button" className="lnk" onClick={() => onPick(call.code)}>{raceLabel(call.code)}</button>{" "}
        <span className={gone ? "strike" : ""}><PartyMark party={call.party} label />{name?.name ?? "Candidate not in our record"}</span>{" "}
        {kind === "withdrawn" ? <Chip kind="dash">Call withdrawn</Chip> : null}
        {kind === "runoff" ? <Chip>To a runoff</Chip> : null}
        {gone ? <span className="small">Withdrawn {dateTimeEt(call.retractedAt)}</span> : null}
        <span className="small rp-by">
          {kind === "withdrawn" ? "Withdrawn" : "Called"} by {call.calledBy}. {kind === "withdrawn" || !call.sourceTime ? "Time we first saw it." : "Their time."}
        </span>
      </span>
    </li>
  );
}

/** Newest first. Only redrawn when a call is added or taken away, not on every step. */
export const CallLog = memo(function CallLog({ index, logged, onPick }: { index: ReplayIndex; logged: number; onPick: (code: RaceCode) => void }) {
  const [all, setAll] = useState(false);
  const from = all ? 0 : Math.max(0, logged - FIRST);
  const entries = index.log.slice(from, logged).reverse();
  const at = entries[0]?.at ?? 0;
  return (
    <Pane title="Call log" className="rp-log" actions={<span className="small"><span className="num">{logged}</span> of <span className="num">{index.log.length}</span></span>}>
      <p className="small">Newest first, with who made each call. Whitehall does not call races. Times are Eastern.</p>
      {entries.length ? (
        <ol className="rule-list rp-list" tabIndex={0} aria-label="Calls so far, newest first">
          {entries.map((entry) => <Entry key={`${entry.call.code}${entry.call.candidateId}${entry.at}${entry.kind}`} entry={entry} at={at} onPick={onPick} />)}
        </ol>
      ) : <p className="nodata">No race has been called at this moment.</p>}
      {logged > FIRST ? <button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? `Show the newest ${FIRST}` : `Show all ${logged}`}</button> : null}
    </Pane>
  );
});
