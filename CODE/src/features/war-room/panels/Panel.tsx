import { useId, type ReactNode } from "react";

export interface PanelProps {
  title: ReactNode;
  /** Right side of the heading row: a source, a count, or controls. */
  meta?: ReactNode;
  /** Lists and tables run edge to edge under a ruled heading; other panels are padded with the heading inline. */
  flush?: boolean;
  /** One line under the body: sources, method, caveats. */
  footnote?: ReactNode;
  id?: string;
  className?: string;
  children?: ReactNode;
}

/** The panel frame of the screens that came from the War Room. Every panel is a labelled section, so screen readers can jump between them. */
export function Panel({ title, meta, flush = false, footnote, id, className, children }: PanelProps) {
  const headingId = useId();
  return (
    <section id={id} className={`wr-panel${className ? ` ${className}` : ""}`} aria-labelledby={headingId} data-flush={flush || undefined}>
      <div className="wr-panel-head">
        <h2 id={headingId} className="wr-panel-title">{title}</h2>
        {meta && <div className="wr-panel-meta">{meta}</div>}
      </div>
      {children}
      {footnote && <p className="wr-panel-foot">{footnote}</p>}
    </section>
  );
}

/** No longer drawn. map/IntelPanel.tsx still imports it; delete this when that file goes. */
export const Brackets = (_: { top?: boolean }) => null;

/** Loading or unavailable, in words. Never a zero standing in for missing data. */
export function StatusLine({ children, tone }: { children: ReactNode; tone?: "warn" }) {
  return <p className="wr-status" role="status" data-tone={tone}>{children}</p>;
}

export function Badge({ children, tone }: { children: ReactNode; tone?: "off" | "live" | "accent" | "mock" }) {
  return <span className="wr-badge" data-tone={tone}>{children}</span>;
}
