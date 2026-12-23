import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Loader2, Newspaper, RefreshCw } from 'lucide-react';
import {
  electionNewsAPI, type FieldParty, type NewsArticle, type NewsLabelChange, type NewsList, type NewsRelation, type NewsRun, type NewsShow, type NewsStatus, type NewsTopic,
} from '../lib/api';
import { webLink } from '../lib/webLink';

const RELATIONS: Array<[NewsRelation, string]> = [['ABOUT', 'About the race'], ['MAYBE', 'May be related'], ['NOT_RELATED', 'Not related (never on the site)']];
const TOPICS: Array<[NewsTopic, string]> = [
  ['campaign', 'Campaign'], ['polls', 'Polls'], ['congress', 'Congress'], ['white_house', 'White House'], ['courts', 'Courts'],
  ['money', 'Money'], ['voting', 'Voting'], ['results', 'Results'], ['policy', 'Policy'], ['other', 'Other'],
];
const SHOW: Array<[NewsShow, string]> = [
  ['shown', 'On the site'], ['about', 'About the race'], ['maybe', 'May be related'], ['not_related', 'Not related'], ['hidden', 'Hidden by an admin'], ['all', 'Everything found'],
];
const DAYS: Array<[string, string]> = [['1', 'Past day'], ['7', 'Past 7 days'], ['30', 'Past 30 days']];
const RUN_STATUS: Record<string, string> = { QUEUED: 'Waiting', RUNNING: 'Running', SUCCEEDED: 'Finished', PARTIAL: 'Finished in part', FAILED: 'Failed', CANCELLED: 'Skipped' };
const PARTY: Record<FieldParty, string> = { D: 'Democratic', R: 'Republican', O: 'Other party' };
const nameOf = <T extends string>(options: Array<[T, string]>, value: T) => options.find(([key]) => key === value)?.[1] ?? value;

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400';
const INPUT = `w-full rounded-lg bg-slate-900 border border-slate-600 px-3 py-1.5 text-sm text-white [color-scheme:dark] ${FOCUS}`;
const LABEL = 'block text-sm text-slate-300 mb-1';
// aria-disabled rather than disabled while saving: a disabled button drops the keyboard focus.
const PLAIN_BUTTON = `px-3 py-1.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 aria-disabled:opacity-50 text-white text-sm rounded-lg ${FOCUS}`;
const MAIN_BUTTON = `px-3 py-1.5 bg-amber-700 hover:bg-amber-600 aria-disabled:opacity-50 text-white text-sm rounded-lg ${FOCUS}`;
const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

const time = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const usd = (amount: number) => (amount > 0 && amount < 0.01 ? 'under $0.01' : `$${amount.toFixed(2)}`);
const count = (number: number, one: string, many = `${one}s`) => `${number.toLocaleString('en-US')} ${number === 1 ? one : many}`;
const runTime = (run: NewsRun) => { const at = run.completedAt ?? run.startedAt; return at ? time(at) : 'time not known'; };
const runFacts = (run: NewsRun) => [
  count(run.found, 'result'),
  run.newArticles !== null && count(run.newArticles, 'new article'),
  run.perSearch !== null && `up to ${run.perSearch} per search`,
  run.costUsd === null ? 'cost not known' : usd(run.costUsd),
].filter(Boolean).join(', ');
/** Which of the page's three lists it is in. */
const column = (parties: FieldParty[]) => (parties.length === 1 && parties[0] !== 'O' ? `${PARTY[parties[0]]} list` : 'Overall list');
const setBy = ({ source, setBy: admin }: NewsArticle['label']) => (source === 'ADMIN' ? admin ?? 'an admin' : source === 'AI' ? 'AI' : 'the rules');
const headingLink = `text-white font-medium underline decoration-slate-500 hover:decoration-white ${FOCUS}`;

interface Draft { relation: NewsRelation; topic: NewsTopic; people: string[] }

function StatusPanel({ status }: { status: NewsStatus }) {
  const [last] = status.runs;
  const good = status.runs.find((run) => run.status === 'SUCCEEDED');
  const { spend } = status;
  return (
    <div className="rounded-lg border border-slate-600 p-4 space-y-1 text-sm text-slate-300">
      <p>
        <span className="text-white font-medium">{status.enabled ? 'News is on.' : 'News is off.'}</span>
        {status.enabled ? ' Searches run on a schedule.' : ' Nothing is searched for, and readers don\'t see the list.'}
        {status.aiEnabled && ' AI labels are on.'}
      </p>
      {status.problem && <p className="text-amber-300 break-words">A search can't run: {status.problem}</p>}
      {!last ? <p>No search has run yet.</p> : (
        <>
          <p>Last search: {RUN_STATUS[last.status]?.toLowerCase() ?? last.status}, {runTime(last)}. {last.status !== 'RUNNING' && `${runFacts(last)}.`}</p>
          {last.reason && <p className={`break-words ${last.status === 'FAILED' ? 'text-red-300' : 'text-amber-300'}`}>{last.reason}</p>}
          {last !== good && <p>{good ? `Last good search: ${runTime(good)}.` : `None of the last ${status.runs.length} finished.`}</p>}
        </>
      )}
      <p>
        Cost: {usd(spend.last24hUsd)} in the last 24 hours (limit {usd(spend.dailyLimitUsd)}), {usd(spend.last30dUsd)} in the last 30 days (limit {usd(spend.monthlyLimitUsd)}).
      </p>
      {status.runs.length > 1 && (
        <details>
          <summary className={`cursor-pointer w-fit rounded ${FOCUS}`}>Recent searches</summary>
          <ul className="mt-2 divide-y divide-slate-700">
            {status.runs.map((run) => (
              <li key={run.id} className="py-1.5 break-words">
                {runTime(run)}: {RUN_STATUS[run.status] ?? run.status}.{run.status !== 'RUNNING' && ` ${runFacts(run)}.`}{run.reason && <span className="block text-slate-400">{run.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The articles found for the 2028 news page, how each is labelled, and corrections. Every change is kept, with who made it. */
export function ElectionNewsAdmin() {
  const [status, setStatus] = useState<NewsStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [filters, setFilters] = useState<{ show: NewsShow; days: string; q: string; page: number }>({ show: 'shown', days: '7', q: '', page: 1 });
  const [words, setWords] = useState('');
  const [list, setList] = useState<NewsList | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; type: 'success' | 'error'; text: string } | null>(null);
  const newest = useRef(0);
  const turnedPage = useRef(false);
  const total = useRef<HTMLParagraphElement>(null);
  const scroller = useRef<HTMLUListElement>(null);

  const loadStatus = useCallback(async () => {
    setStatusError(null);
    try {
      setStatus(await electionNewsAPI.status());
    } catch (error) {
      setStatusError(errorText(error, 'Could not load the searches'));
    }
  }, []);
  const loadList = useCallback(async () => {
    const request = ++newest.current;
    setLoading(true);
    setListError(null);
    try {
      const next = await electionNewsAPI.list(filters);
      // A slow answer to an earlier filter must not replace this one.
      if (request !== newest.current) return;
      setList(next);
      setEditing(null);
      setMessage(null);
      if (scroller.current) scroller.current.scrollTop = 0;
      if (turnedPage.current) setTimeout(() => total.current?.focus());
      turnedPage.current = false;
    } catch (error) {
      if (request === newest.current) setListError(errorText(error, 'Could not load the articles'));
    } finally {
      if (request === newest.current) setLoading(false);
    }
  }, [filters]);
  useEffect(() => { void loadStatus(); }, [loadStatus]);
  useEffect(() => { void loadList(); }, [loadList]);

  const filter = (change: Partial<typeof filters>) => setFilters((current) => ({ ...current, q: words.trim(), page: 1, ...change }));
  const turnTo = (page: number) => {
    turnedPage.current = true;
    setFilters((current) => ({ ...current, page }));
  };

  const open = (article: NewsArticle) => {
    const { relation, topic, people } = article.label;
    setDraft({ relation, topic, people: people.map(({ key }) => key) });
    setEditing(article.id);
    setMessage(null);
    setTimeout(() => document.getElementById(`news-relation-${article.id}`)?.focus());
  };
  const close = (id: string) => {
    setEditing(null);
    document.getElementById(`news-change-${id}`)?.focus();
  };

  const change = async (article: NewsArticle, body: NewsLabelChange, done: string) => {
    if (saving) return false;
    setSaving(article.id);
    setMessage(null);
    try {
      const saved = await electionNewsAPI.relabel(article.id, body);
      setList((current) => current && { ...current, articles: current.articles.map((row) => (row.id === saved.id ? saved : row)) });
      setMessage({ id: article.id, type: 'success', text: done });
      return true;
    } catch (error) {
      setMessage({ id: article.id, type: 'error', text: errorText(error, 'That did not save. Try again.') });
      return false;
    } finally {
      setSaving(null);
    }
  };

  /** Sends only what differs, so another admin's change to the rest is kept. */
  const save = async (event: FormEvent, article: NewsArticle) => {
    event.preventDefault();
    if (!draft) return;
    const { relation, topic, people } = article.label;
    const body: NewsLabelChange = {
      ...(draft.relation !== relation && { relation: draft.relation }),
      ...(draft.topic !== topic && { topic: draft.topic }),
      ...((draft.people.length !== people.length || people.some(({ key }) => !draft.people.includes(key))) && { people: draft.people }),
    };
    if (Object.keys(body).length === 0 || await change(article, body, 'Saved.')) close(article.id);
  };
  const toggle = (key: string) => setDraft((current) => current && {
    ...current, people: current.people.includes(key) ? current.people.filter((other) => other !== key) : [...current.people, key],
  });

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <section aria-labelledby="news-title" className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden mb-8">
      <div className="px-6 py-4 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <h2 id="news-title" className="text-lg font-semibold text-white flex items-center gap-2">
          <Newspaper className="w-5 h-5 text-amber-400" aria-hidden="true" />
          2028 news
        </h2>
        <button type="button" onClick={() => { void loadStatus(); void loadList(); }} className={`${PLAIN_BUTTON} flex items-center gap-2`}>
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Refresh
        </button>
      </div>
      <div className="px-6 py-4 space-y-5">
        <p className="text-sm text-slate-400">
          Articles found for the 2028 news page. Hide one that doesn't belong, or correct its label, topic or people. Each
          article is changed on its own, so another outlet's article on the same story stays. The public page keeps its last
          answer for a few minutes, so a change can take that long to show.
        </p>

        {statusError ? (
          <div role="alert" className="text-sm text-red-300 flex flex-wrap items-center gap-3">
            {statusError}
            <button type="button" onClick={() => void loadStatus()} className={PLAIN_BUTTON}>Try again</button>
          </div>
        ) : status ? <StatusPanel status={status} /> : <p role="status" className="text-sm text-slate-400">Loading the searches…</p>}

        <form onSubmit={(event) => { event.preventDefault(); filter({}); }} aria-label="Filter the articles" className="grid gap-4 sm:grid-cols-[1fr_1fr_2fr_auto] items-end">
          <div>
            <label htmlFor="news-show" className={LABEL}>Show</label>
            <select id="news-show" value={filters.show} onChange={(event) => filter({ show: event.target.value as NewsShow })} className={INPUT}>
              {SHOW.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="news-days" className={LABEL}>Published</label>
            <select id="news-days" value={filters.days} onChange={(event) => filter({ days: event.target.value })} className={INPUT}>
              {DAYS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="news-words" className={LABEL}>Words in the headline or outlet</label>
            <input id="news-words" type="search" maxLength={100} value={words} onChange={(event) => setWords(event.target.value)} className={INPUT} />
          </div>
          <button type="submit" className={PLAIN_BUTTON}>Search</button>
        </form>

        {/* Read out as each thing happens; the same words are on screen where it happened. */}
        <p aria-live="polite" className="sr-only">{message?.text ?? (loading ? 'Loading articles' : list && !listError ? `${count(list.total, 'article')} found` : '')}</p>

        {listError ? (
          <div role="alert" className="text-sm text-red-300 flex flex-wrap items-center gap-3">
            {listError}
            <button type="button" onClick={() => void loadList()} className={PLAIN_BUTTON}>Try again</button>
          </div>
        ) : !list ? <Loader2 className="w-6 h-6 animate-spin text-slate-400 mx-auto" aria-hidden="true" /> : (
          <div aria-busy={loading} className={loading ? 'opacity-60' : ''}>
            <p ref={total} tabIndex={-1} className={`text-sm text-slate-300 mb-2 w-fit rounded ${FOCUS}`}>
              {list.total === 0 ? (filters.q ? 'No articles match these filters.' : 'No articles here for this time.')
                : list.articles.length === 0 ? 'No articles are left on this page.'
                  : `${((list.page - 1) * list.pageSize + 1).toLocaleString('en-US')} to ${((list.page - 1) * list.pageSize + list.articles.length).toLocaleString('en-US')} of ${count(list.total, 'article')}, newest first`}
            </p>
            {list.articles.length > 0 && (
              <ul ref={scroller} className="max-h-[44rem] overflow-y-auto divide-y divide-slate-700 border-y border-slate-700 [color-scheme:dark]">
                {list.articles.map((article) => {
                  const { label } = article;
                  const isOpen = editing === article.id && draft;
                  const busy = saving === article.id;
                  const said = message?.id === article.id && (
                    <p className={`rounded-lg px-3 py-2 text-sm ${message.type === 'success' ? 'bg-emerald-900/40 text-emerald-300' : 'bg-red-900/40 text-red-300'}`}>{message.text}</p>
                  );
                  // People taken off the presidential field can still be on an older article.
                  const choices = [...list.people, ...label.people.filter(({ key }) => !list.people.some((person) => person.key === key))];
                  return (
                    <li key={article.id} className="py-3 pr-2 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="text-sm min-w-0 flex-1 basis-80 break-words">
                          {/^https?:\/\//i.test(article.url) ? (
                            <a href={webLink(article.url)} target="_blank" rel="noreferrer" className={headingLink}>
                              {article.headline}<ExternalLink className="inline w-3 h-3 ml-1" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                            </a>
                          ) : <span className="text-white font-medium">{article.headline}</span>}
                          <div className="text-slate-300">{article.outlet} · {time(article.publishedAt)}</div>
                          {article.snippet && <div className="text-slate-400">{article.snippet}</div>}
                          <div className="text-slate-300 mt-1">
                            {label.hidden && <span className="text-amber-300 font-medium">Hidden · </span>}
                            {nameOf(RELATIONS, label.relation)} · {nameOf(TOPICS, label.topic)}{label.isOpinion && ' · Opinion'} · {column(label.parties)}
                          </div>
                          <div className="text-slate-300">People: {label.people.length ? label.people.map(({ name, party }) => `${name} (${PARTY[party]})`).join(', ') : 'nobody'}</div>
                          <div className="text-xs text-slate-400">Labelled by {setBy(label)}, {time(label.setAt)}</div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" aria-disabled={saving !== null} onClick={() => void change(article, { hidden: !label.hidden }, label.hidden ? 'No longer hidden.' : 'Hidden from the site.')}
                            aria-label={`${label.hidden ? 'Show again' : 'Hide'}: ${article.headline}`} className={PLAIN_BUTTON}>
                            {label.hidden ? 'Show again' : 'Hide'}
                          </button>
                          <button type="button" id={`news-change-${article.id}`} aria-expanded={!!isOpen} onClick={() => (isOpen ? close(article.id) : open(article))}
                            aria-label={`Change label: ${article.headline}`} className={PLAIN_BUTTON}>Change label</button>
                        </div>
                      </div>
                      {!isOpen && said}
                      {isOpen && (
                        <form onSubmit={(event) => void save(event, article)} onKeyDown={(event) => { if (event.key === 'Escape') close(article.id); }}
                          aria-label={`Change label: ${article.headline}`} className="rounded-lg border border-slate-600 p-4 space-y-4">
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div>
                              <label htmlFor={`news-relation-${article.id}`} className={LABEL}>Label</label>
                              <select id={`news-relation-${article.id}`} value={draft.relation} onChange={(event) => setDraft({ ...draft, relation: event.target.value as NewsRelation })} className={INPUT}>
                                {RELATIONS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                              </select>
                            </div>
                            <div>
                              <label htmlFor={`news-topic-${article.id}`} className={LABEL}>Topic</label>
                              <select id={`news-topic-${article.id}`} value={draft.topic} onChange={(event) => setDraft({ ...draft, topic: event.target.value as NewsTopic })} className={INPUT}>
                                {TOPICS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                              </select>
                            </div>
                          </div>
                          <fieldset>
                            <legend className={LABEL}>People it is about</legend>
                            {choices.length === 0 ? <p className="text-sm text-slate-400">Nobody is on the list of 2028 candidates yet.</p> : (
                              <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                                {choices.map(({ key, name, party }) => (
                                  <label key={key} className="flex items-center gap-2 text-sm text-slate-300">
                                    <input type="checkbox" checked={draft.people.includes(key)} onChange={() => toggle(key)} className={`accent-amber-600 ${FOCUS}`} />
                                    {name} ({PARTY[party]})
                                  </label>
                                ))}
                              </div>
                            )}
                            <p className="text-xs text-slate-400 mt-2">
                              Their parties decide which list the article is in. With nobody chosen, the party words in it decide.
                            </p>
                          </fieldset>
                          <p className="text-xs text-slate-400 break-words">Found by searching for: {article.searches.join('; ')}</p>
                          {said}
                          <div className="flex flex-wrap gap-2">
                            <button type="submit" aria-disabled={saving !== null} className={MAIN_BUTTON}>{busy ? 'Saving…' : 'Save'}</button>
                            <button type="button" onClick={() => close(article.id)} className={PLAIN_BUTTON}>Cancel</button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {(pages > 1 || list.page > 1) && (
              <nav aria-label="Pages of articles" className="mt-3 flex items-center gap-3 text-sm text-slate-300">
                <button type="button" disabled={loading || list.page <= 1} onClick={() => turnTo(Math.min(list.page - 1, pages))} className={PLAIN_BUTTON}>Previous</button>
                Page {list.page} of {pages}
                <button type="button" disabled={loading || list.page >= pages} onClick={() => turnTo(list.page + 1)} className={PLAIN_BUTTON}>Next</button>
              </nav>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
