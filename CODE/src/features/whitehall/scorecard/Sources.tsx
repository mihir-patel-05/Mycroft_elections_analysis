import { WebLink } from "@/components/WebLink";
import type { SourceNote } from "../api/types";
import { sourceTime } from "./scores";

/** The shared source line, for sources dated by day: a poll average is as old as its newest poll, not as a moment. */
export function Sources({ sources }: { sources: SourceNote[] }) {
  return (
    <p className="src">
      <b>Source</b>
      {sources.map((source, index) => (
        <span key={source.name}>
          {index > 0 ? " · " : ""}
          {source.url ? <WebLink href={source.url}>{source.name}</WebLink> : source.name}
          {`, ${sourceTime(source)}`}{source.note ? `. ${source.note}` : ""}
        </span>
      ))}
    </p>
  );
}
