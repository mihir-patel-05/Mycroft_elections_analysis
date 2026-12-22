import { useState } from "react";
import type { Party } from "../../api/types";
import { PARTY_NAMES } from "../../format";
import { Pane, PartyMark } from "../../ui/parts";
import { OVERALL_NAME, storyCount, type NewsSection } from "./news";
import { StoryRow } from "./StoryRow";

const STEP = 20;

/** One party's stories, or with no party, those about another party, several parties or the race as a whole. `empty` says why there are none. */
export function NewsSectionPane({ section, party, empty, now }: { section: NewsSection; party: Party | null; empty: string; now: number }) {
  const [shown, setShown] = useState(STEP);
  const { stories } = section;
  const more = Math.min(STEP, stories.length - shown);
  return (
    <Pane title={party ? <><PartyMark party={party} />{PARTY_NAMES[party]}</> : OVERALL_NAME}
      actions={section.total ? <span className="small">{storyCount(section)}</span> : null}>
      {stories.length ? <ul className="rule-list">{stories.slice(0, shown).map((story) => <StoryRow key={story.id} story={story} now={now} />)}</ul> : <p className="nodata">{empty}</p>}
      {/* The button stays when everything is out, so a keyboard is not left on nothing. */}
      {stories.length > STEP ? (
        <button type="button" className="btn h28-gap" onClick={() => setShown(more > 0 ? shown + STEP : STEP)}>
          {more > 0 ? `Show ${more} more` : "Show fewer"}<span className="wh-sr"> {party ? PARTY_NAMES[party] : "overall"} stories</span>
        </button>
      ) : null}
    </Pane>
  );
}
