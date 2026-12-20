/** A column title that sorts. The arrow and aria-sort say which way. */
export function SortHeader({ label, sorted, onSort, right = false }: { label: string; sorted: 1 | -1 | 0; onSort: () => void; right?: boolean }) {
  return (
    <th className={right ? "r" : ""} aria-sort={sorted === 0 ? "none" : sorted === 1 ? "ascending" : "descending"}>
      <button type="button" className="sort" onClick={onSort}>{label}<span aria-hidden="true">{sorted === 1 ? "↑" : sorted === -1 ? "↓" : ""}</span></button>
    </th>
  );
}
