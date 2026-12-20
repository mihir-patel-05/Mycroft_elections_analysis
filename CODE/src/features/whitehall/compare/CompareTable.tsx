import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import type { CompareData, CompareRow, PlaceId } from "../api/types";
import { DASH, margin, votes } from "../format";
import { Chip, Pane, SourceLine } from "../ui/parts";
import { FACTS, factText } from "./facts";
import { placesText } from "./pairs";
import { type CompareParams, DEFAULT_SORT, type SetParams, type Sort, type SortKey, type Toward } from "./params";
import { SwingText } from "./parts";
import { changeText, LEFT_OUT, stateName, votesChange } from "./rows";
import { compareSources } from "./sources";

const PAGE = 50;

interface Column {
  key: SortKey;
  label: string;
  /** For screen readers, where the heading alone is too short. */
  full?: string;
  text?: boolean;
  /** Kept at phone width. The rest moves to the row's detail. */
  phone?: boolean;
  cell: (row: CompareRow) => ReactNode;
}

const Status = ({ row }: { row: CompareRow }) =>
  row.status !== "compared" ? <Chip kind={LEFT_OUT[row.status].chip} title={LEFT_OUT[row.status].why}>{LEFT_OUT[row.status].label}</Chip>
    : row.provisional ? <Chip kind="dot">Provisional</Chip> : <Chip kind="plain">Final</Chip>;

function columns(data: CompareData): Column[] {
  return [
    { key: "place", label: "Place", text: true, phone: true, cell: (row) => row.name },
    ...(data.geography === "state" ? [] : [{ key: "state" as const, label: "State", text: true, cell: (row: CompareRow) => <abbr title={stateName(row.state)}>{row.state}</abbr> }]),
    { key: "from", label: data.from.label, full: `${data.from.label} margin`, cell: (row) => margin(row.marginFrom) },
    { key: "to", label: data.to.label, full: `${data.to.label} margin`, phone: true, cell: (row) => margin(row.marginTo) },
    {
      key: "swing", label: "Swing", full: "Swing (points)", phone: true,
      cell: (row) => (row.status === "compared" && row.swing !== null ? <b><SwingText value={row.swing} /></b> : <span className="cmp-why">{LEFT_OUT[row.status as keyof typeof LEFT_OUT].label}</span>),
    },
    { key: "votes", label: `Votes, ${data.to.year}`, full: `Votes cast, ${data.to.label}`, cell: (row) => votes(row.to?.total) },
    { key: "votesChange", label: "Change in votes", full: `Change in votes cast since ${data.from.label}`, cell: (row) => changeText(votesChange(row)) ?? DASH },
    ...FACTS.map((fact) => ({ key: fact.key, label: fact.short, full: `${fact.label} (${fact.unit})`, cell: (row: CompareRow) => factText(fact.key, row.facts?.[fact.key]) })),
    { key: "status", label: "Status", text: true, cell: (row) => <Status row={row} /> },
  ];
}

/** Text opens A to Z and numbers open high to low; another click turns it round. A third click on Swing goes back to the largest change first. */
function nextSort(current: Sort, column: Column): Sort {
  if (current.key !== column.key) return { key: column.key, descending: !column.text };
  if (column.key === "swing" && !current.descending) return DEFAULT_SORT;
  return { key: column.key, descending: !current.descending };
}
function ariaSort(current: Sort, key: SortKey) {
  if (current.key === key) return current.descending ? "descending" as const : "ascending" as const;
  // Sorted by the size of the swing, which is neither up nor down.
  return key === "swing" && current.key === "change" ? "other" as const : undefined;
}
const ARROW = { descending: "↓", ascending: "↑", other: "↕" };

function sortWords(sort: Sort, list: Column[]) {
  if (sort.key === "change") return "largest change first";
  const column = list.find((item) => item.key === sort.key);
  if (!column) return "";
  const [down, up] = column.text ? ["Z to A", "A to Z"]
    : sort.key === "swing" ? ["furthest toward Democrats first", "furthest toward Republicans first"]
      : sort.key === "from" || sort.key === "to" ? ["most Democratic first", "most Republican first"]
        : ["highest first", "lowest first"];
  const order = sort.descending ? down : up;
  return `by ${(column.full ?? column.label).replace(/ \(.*\)$/, "").replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())}, ${order}`;
}

const TOWARD: Array<{ value: Toward | null; label: string }> = [
  { value: null, label: "All" },
  { value: "D", label: "Toward Democrats" },
  { value: "R", label: "Toward Republicans" },
  { value: "same", label: "No change" },
  { value: "none", label: "Not compared" },
];

export function CompareTable({ data, rows, total, params, setParams }: {
  data: CompareData;
  /** Filtered and sorted. */
  rows: CompareRow[];
  /** Every place in the comparison, before any filter. */
  total: number;
  params: CompareParams;
  setParams: SetParams;
}) {
  const { place: selected, sort } = params;
  const list = columns(data);
  const box = useRef<HTMLDivElement>(null);

  // A new order or filter starts at the top. A place picked on the map or in the chart opens the page it is on.
  const [view, setView] = useState<{ rows: CompareRow[] | null; selected: PlaceId | null; page: number }>({ rows: null, selected: null, page: 0 });
  let page = view.page;
  if (view.rows !== rows || view.selected !== selected) {
    const index = selected !== null && view.selected !== selected ? rows.findIndex((row) => row.place === selected) : -1;
    page = index >= 0 ? Math.floor(index / PAGE) : view.rows !== rows ? 0 : view.page;
    setView({ rows, selected, page });
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, (page + 1) * PAGE);
  const turn = (to: number) => setView({ rows, selected, page: to });

  // Bring the selected row into view by scrolling the table's own box, never the page.
  useEffect(() => {
    const frame = box.current;
    const line = frame?.querySelector<HTMLElement>("tr.sel");
    if (!frame) return;
    if (!line) frame.scrollTop = 0;
    else if (line.offsetTop < frame.scrollTop + 40 || line.offsetTop + line.offsetHeight > frame.scrollTop + frame.clientHeight) frame.scrollTop = line.offsetTop - frame.clientHeight / 3;
  }, [page, selected, rows]);

  const choose = (place: PlaceId) => setParams({ place: place === selected ? null : place });
  return (
    <Pane title="Places">
      <div className="cmp-bar">
        <label className="field">
          Find a place
          <input type="search" value={params.text} placeholder="Name, state or code" onChange={(event) => setParams({ text: event.target.value })} />
        </label>
        <label className="field">
          Show
          <select className="sel" value={params.toward ?? ""} onChange={(event) => setParams({ toward: (event.target.value || null) as Toward | null })}>
            {TOWARD.map((option) => <option key={option.label} value={option.value ?? ""}>{option.label}</option>)}
          </select>
        </label>
        <label className="field cmp-phone">
          Sort by
          <select className="sel" value={`${sort.descending ? "-" : ""}${sort.key}`}
            onChange={(event) => setParams({ sort: { key: event.target.value.replace("-", "") as SortKey, descending: event.target.value.startsWith("-") } })}>
            <option value="-change">Largest change first</option>
            {list.flatMap((column) => [!column.text, Boolean(column.text)].map((descending) => (
              <option key={`${column.key}${descending}`} value={`${descending ? "-" : ""}${column.key}`}>{sortWords({ key: column.key, descending }, list).replace(/^by /, "").replace(/^./, (letter) => letter.toUpperCase())}</option>
            )))}
          </select>
        </label>
        <p className="cmp-count" role="status">
          Showing <b className="num">{votes(rows.length)}</b> of <b className="num">{votes(total)}</b>, {sortWords(sort, list)}
        </p>
      </div>
      {rows.length === 0 ? <p className="nodata">No places match. Loosen a filter or clear the search.</p> : (
        <div className="tbl-box cmp-box" ref={box} role="region" aria-label="Table of places" tabIndex={0}>
          <table className="tbl cmp-table">
            <caption className="wh-sr">
              {data.from.label} to {data.to.label}: {placesText(data.geography, rows.length)}, {sortWords(sort, list)}. Rows {page * PAGE + 1} to {page * PAGE + shown.length}.
            </caption>
            <thead>
              <tr>
                {list.map((column) => {
                  const order = ariaSort(sort, column.key);
                  return (
                    <th key={column.key} scope="col" aria-sort={order} className={`${column.text ? "" : "r"} ${column.phone ? "" : "cmp-wide"}`.trim()}>
                      <button type="button" className="sort" title={column.full} onClick={() => setParams({ sort: nextSort(sort, column) })}>
                        <span aria-hidden={column.full ? true : undefined}>{column.label}</span>
                        {column.full ? <span className="wh-sr">{column.full}</span> : null}
                        <span aria-hidden="true">{order ? ARROW[order] : ""}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const open = row.place === selected;
                return (
                  <Fragment key={row.place}>
                    <tr className={open ? "sel" : undefined}>
                      {list.map((column) => column.key === "place" ? (
                        <th key={column.key} scope="row">
                          <button type="button" className="lnk" aria-pressed={open} onClick={() => choose(row.place)}>{row.name}</button>
                          {data.geography === "state" ? null : <span className="cmp-phone small">{stateName(row.state)}</span>}
                        </th>
                      ) : (
                        <td key={column.key} className={`${column.text ? "" : "r num"} ${column.phone ? "" : "cmp-wide"}`.trim()}>{column.cell(row)}</td>
                      ))}
                    </tr>
                    {open ? (
                      <tr className="cmp-detail">
                        <td colSpan={3}>
                          <dl className="kv">
                            {list.filter((column) => !column.phone).map((column) => (
                              <Fragment key={column.key}><dt>{column.full ?? column.label}</dt><dd className={column.text ? undefined : "num"}>{column.cell(row)}</dd></Fragment>
                            ))}
                          </dl>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="tbl-foot">
        <SourceLine sources={compareSources(data, true)}>margins are shares of all votes cast</SourceLine>
        {pages > 1 ? (
          <nav className="row" aria-label="Pages of the table">
            <button type="button" className="btn sm" disabled={page === 0} onClick={() => turn(page - 1)}>Previous</button>
            <span className="small num">{votes(page * PAGE + 1)} to {votes(page * PAGE + shown.length)} of {votes(rows.length)}</span>
            <button type="button" className="btn sm" disabled={page >= pages - 1} onClick={() => turn(page + 1)}>Next</button>
          </nav>
        ) : null}
      </div>
    </Pane>
  );
}
