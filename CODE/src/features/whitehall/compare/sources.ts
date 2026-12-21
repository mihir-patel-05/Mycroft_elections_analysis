import type { CompareData, SourceNote } from "../api/types";

/** One note per source. Two elections from one file share a line; the same name with another time keeps its election's label. */
export function mergeSources(sources: Array<SourceNote & { label?: string }>): SourceNote[] {
  const merged: SourceNote[] = [];
  for (const { label, ...source } of sources) {
    if (merged.some((item) => item.name === source.name && item.asOf === source.asOf && item.url === source.url)) continue;
    merged.push(merged.some((item) => item.name === source.name) ? { ...source, name: `${source.name} (${label ?? "another file"})` } : source);
  }
  return merged;
}
export const compareSources = (data: CompareData, facts = false) =>
  mergeSources([{ ...data.from.source, label: data.from.label }, { ...data.to.source, label: data.to.label }, ...(facts && data.factsSource ? [data.factsSource] : [])]);
