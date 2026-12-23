import { Link } from "react-router-dom";
import type { SourceNote } from "../../api/types";
import { asOfEt } from "../../format";
import { PATHS } from "../../paths";
import { Pane, SourceLine } from "../../ui/parts";
import { OVERALL_NAME, pastDays, type News2028Data } from "./news";

/** What is searched, what sorts the articles, and what that can skew (spec R11). */
export function HowMade({ collection, days, sources }: { collection: News2028Data["collection"]; days: number; sources: SourceNote[] }) {
  const { nameSearches: names, perSearch, labelledBy, lastCheckedAt, leftOut } = collection;
  return (
    <Pane id="how" title="How this list is made" actions={<span className="small">{lastCheckedAt ? `Last checked ${asOfEt(lastCheckedAt)}` : "Not checked yet"}</span>}>
      <ul className="prose h28-how">
        <li>
          Once a day we search Google News for each person on the <Link to={PATHS.primaries}>presidential field's list</Link> who has not withdrawn, for each party, and for the race as a whole.
          Every name gets the same search words, and every search has the same limit{perSearch === null ? "" : ` (${perSearch} articles last time)`}.
        </li>
        {names ? <li>Names in the last search: {names.D} Democratic, {names.R} Republican{names.O ? `, ${names.O} other` : ""}. More names on one side means more searches for it.</li>
          : <li>More names on one side means more searches for it.</li>}
        <li>{labelledBy === "ai" ? "An AI model sorts the articles by their headline and search summary, and it can be wrong." : "Fixed rules sort the articles by the words in their headline and search summary, and they can be wrong."}</li>
        <li>
          Articles that don't seem to be about the race, or political news about someone on the list, are left out. Our staff can also hide an article or correct its label.
          Articles from the {pastDays(days)} left out or hidden: {leftOut.toLocaleString("en-US")}.
        </li>
        <li>"About 2028" means the article is about the presidential race. "May be related" means it names someone on the list but does not mention the race, or that it is not clear whether it is about the race.</li>
        <li>An article about another party, or about more than one party, goes under "{OVERALL_NAME}". Every section is newest first.</li>
      </ul>
      <div className="h28-gap"><SourceLine sources={sources} /></div>
    </Pane>
  );
}
