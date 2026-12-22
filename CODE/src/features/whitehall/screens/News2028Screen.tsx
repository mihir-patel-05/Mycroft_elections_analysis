import { useSearchParams } from "react-router-dom";
import { useNow } from "@/features/war-room/useNow";
import { useField } from "../api/client";
import { HowMade } from "../hub2028/news/HowMade";
import { DEFAULT_FILTERS, filtersFrom, isEmpty, isPendingConnection, lateWords, NOT_COLLECTED, nothingFound, totalWords, useNews2028, withFilters, type NewsFilters } from "../hub2028/news/news";
import { NewsFilterRow } from "../hub2028/news/NewsFilterRow";
import { NewsSectionPane } from "../hub2028/news/NewsSectionPane";
import { NoData, Pane, ReadState, ScreenHead } from "../ui/parts";
import "../hub2028/hub2028.css";

/** Articles that are, or may be, about the presidential race: each party's side by side, then the rest. */
export default function News2028Screen() {
  const [params, setParams] = useSearchParams();
  const filters = filtersFrom(params);
  const news = useNews2028(filters);
  const field = useField();
  const now = useNow(60_000);
  const answer = news.data;
  const data = answer?.data;
  const change = (next: Partial<NewsFilters>) => setParams((old) => withFilters(old, { ...filtersFrom(old), ...next }), { replace: true });
  const nameOf = (key: string | null) => key && ([...(data?.people ?? []), ...(field.data?.data.candidates ?? [])].find((person) => person.key === key)?.name ?? key);
  const head = <ScreenHead title="News about the 2028 race" lede="Articles that are, or may be, about the presidential race." />;
  if (isPendingConnection(news)) return <>{head}<Pane title="Pending connection"><NoData>News will appear here once our news source is connected.</NoData></Pane></>;

  const late = data ? lateWords(data.collection) : null;
  // The words follow the list on screen, which is the last filter's while a new one loads.
  const empty = (inSection: boolean) => (data ? nothingFound(data.filters, nameOf(data.filters.person), inSection) : "");
  const nothing = data?.collection.state === "never" ? NOT_COLLECTED : empty(false);
  // Said aloud after a filter change. When nothing was found the page already shows the words, so here they are only heard.
  const status = news.isPlaceholderData ? "Updating…" : !data ? "" : isEmpty(data) ? <span className="wh-sr">{nothing}</span> : totalWords(data);
  const narrowed = filters.person !== null || filters.topic !== null || filters.aboutOnly || filters.days < DEFAULT_FILTERS.days;
  return (
    <>
      {head}
      {/* Not before the first answer, which may say there is nothing to filter yet. */}
      {news.isPending ? null : <NewsFilterRow filters={filters} people={data?.people ?? []} personName={nameOf(filters.person)} status={status} change={change} />}
      {!answer || !data ? <Pane title="Articles"><ReadState loading={news.isPending} error={news.error} what="news" retry={() => void news.refetch()} /></Pane> : (
        <div className="h28-news" aria-busy={news.isPlaceholderData}>
          {answer.meta.isMockData ? <p className="nodata h28-gap"><b>Test data.</b> These articles are made up.</p> : null}
          {news.isError ? <p className="nodata h28-gap" role="alert">This list could not be updated. <button type="button" className="lnk" onClick={() => void news.refetch()}>Try again</button></p> : null}
          {late && !(data.collection.state === "never" && isEmpty(data)) ? <p className="nodata h28-gap">{late}</p> : null}
          {answer.meta.limitations.map((limitation) => <p key={limitation} className="small h28-gap">{limitation}</p>)}
          {isEmpty(data) ? (
            <Pane title="Articles">
              <NoData>
                {nothing}
                {data.collection.state !== "never" && narrowed ? <> <button type="button" className="lnk" onClick={() => change(DEFAULT_FILTERS)}>Clear filters</button></> : null}
              </NoData>
            </Pane>
          ) : (
            // A new filter starts each section at its first stories again.
            <div key={JSON.stringify(data.filters)}>
              <div className="cols">
                <NewsSectionPane section={data.democratic} party="D" empty={empty(true)} now={now} />
                <NewsSectionPane section={data.republican} party="R" empty={empty(true)} now={now} />
              </div>
              <NewsSectionPane section={data.overall} party={null} empty={empty(true)} now={now} />
            </div>
          )}
          <HowMade collection={data.collection} days={data.filters.days} sources={answer.meta.sources} />
        </div>
      )}
    </>
  );
}
