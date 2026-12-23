import { useId, type ReactNode } from "react";
import { WebLink } from "@/components/WebLink";
import type { Party, SourceNote } from "../api/types";
import { asOfEt, PARTY_NAMES } from "../format";

/** The small parts every Whitehall screen shares. Their styles are in whitehall.css. */

/** A ruled section with a title bar. Every part of a screen is one of these. */
export function Pane({ title, actions, children, id, className = "" }: { title: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; className?: string }) {
  const heading = useId();
  return (
    <section className={`sec ${className}`.trim()} aria-labelledby={heading} id={id}>
      <div className="sec-h">
        <h2 className="h2" id={heading}>{title}</h2>
        {actions ? <div className="row">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** A screen's own title, with one line on what it shows. */
export function ScreenHead({ title, lede, actions }: { title: string; lede?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="row" style={{ justifyContent: "space-between", paddingTop: 14 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 className="h1">{title}</h1>
        {lede ? <p className="lede">{lede}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

const MARK: Record<Party, string> = { D: "d", R: "r", O: "o" };
/** Colour and shape: a square for Democrats, a circle for Republicans, a diamond for others. Decorative unless `label` is set. */
export function PartyMark({ party, label = false }: { party: Party | null; label?: boolean }) {
  return (
    <>
      <span className={`pm ${party ? MARK[party] : "n"}`} aria-hidden="true" />
      {label ? <span className="wh-sr">{party ? PARTY_NAMES[party] : "No party"} </span> : null}
    </>
  );
}

export type ChipKind = "solid" | "hatch" | "dash" | "dot" | "mk" | "plain" | "outline";
/** Solid = certified or called, outline = unchanged, hatch = not counted or called, dash = unknown, dot = provisional or stale. */
export const Chip = ({ kind = "outline", children, title }: { kind?: ChipKind; children: ReactNode; title?: string }) => (
  <span className={`chip ${kind === "outline" ? "" : kind}`.trim()} title={title}>{children}</span>
);

/** Where a number came from and when it was true. Goes under every figure, table and chart. */
export function SourceLine({ sources, children }: { sources: SourceNote[]; children?: ReactNode }) {
  return (
    <p className="src">
      <b>Source</b>
      {sources.map((source, index) => (
        <span key={source.name}>
          {index > 0 ? " · " : ""}
          {source.url ? <WebLink href={source.url}>{source.name}</WebLink> : source.name}
          {source.asOf ? <>, as of <span className="num">{asOfEt(source.asOf)}</span></> : ", time not known"}
          {source.note ? ` (${source.note})` : ""}
        </span>
      ))}
      {children ? <> · {children}</> : null}
    </p>
  );
}

/** There is no number here, and why. Never an empty chart. */
export const NoData = ({ children }: { children: ReactNode }) => <p className="nodata">{children}</p>;

/** A read that is loading or failed. Null once there is something to show. */
export function ReadState({ loading, error, what, retry }: { loading: boolean; error: unknown; what: string; retry?: () => void }) {
  if (loading) return <p className="nodata" role="status">Loading {what}…</p>;
  if (!error) return null;
  return (
    <div className="nodata" role="alert">
      Could not load {what}. {retry ? <button type="button" className="lnk" onClick={retry}>Try again</button> : null}
    </div>
  );
}
