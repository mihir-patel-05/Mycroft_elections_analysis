import { useState } from "react";
import { Link } from "react-router-dom";
import { useNow } from "@/features/war-room/useNow";
import { news2028Enabled } from "@/lib/featureFlags";
import { PARTY_NAMES } from "../../format";
import { PATHS } from "../../paths";
import { NoData, Pane, PartyMark, ReadState } from "../../ui/parts";
import { isEmpty, isPendingConnection, lateWords, NOT_COLLECTED, nothingFound, useNews2028, type News2028Data } from "./news";
import { StoryRow } from "./StoryRow";

const NEWEST = 3;

function Newest({ data, party, now }: { data: News2028Data; party: "D" | "R"; now: number }) {
  const { stories } = party === "D" ? data.democratic : data.republican;
  return (
    <div>
      <h3 className="h3"><PartyMark party={party} />{PARTY_NAMES[party]}</h3>
      {stories.length ? <ul className="rule-list h28-gap">{stories.slice(0, NEWEST).map((story) => <StoryRow key={story.id} story={story} now={now} brief />)}</ul>
        : <p className="nodata h28-gap">{nothingFound(data.filters, null, true)}</p>}
    </div>
  );
}

/** Each party's newest stories, on the hub. */
export function HubNewsPane() {
  const news = useNews2028();
  const [again, setAgain] = useState(false);
  return <HubNews news={news} again={again} retry={() => { setAgain(true); void news.refetch(); }} />;
}

/**
 * Not there at all when the news is off or its source isn't connected yet, or before an answer says which. It stays
 * when the reader asks `again`, so the button they pressed doesn't take the pane with it.
 */
export function HubNews({ news, again, retry }: { news: ReturnType<typeof useNews2028>; again: boolean; retry: () => void }) {
  const now = useNow(60_000);
  if (!news2028Enabled || (news.isPending && !again) || isPendingConnection(news)) return null;
  const data = news.data?.data;
  const late = data ? lateWords(data.collection) : null;
  return (
    <Pane id="news" title="Newest articles" actions={<Link to={PATHS.news2028}>Open the news</Link>}>
      {!data ? <ReadState loading={news.isPending} error={news.error} what="news" retry={retry} />
        : isEmpty(data) ? <NoData>{data.collection.state === "never" ? NOT_COLLECTED : `${nothingFound(data.filters, null)}${late ? ` ${late}` : ""}`}</NoData>
          : (
            <>
              {late ? <p className="small h28-tight">{late}</p> : null}
              <div className="cols"><Newest data={data} party="D" now={now} /><Newest data={data} party="R" now={now} /></div>
            </>
          )}
    </Pane>
  );
}
