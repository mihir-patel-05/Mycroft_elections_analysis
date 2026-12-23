import { webLink } from "@/lib/webLink";
import { asOfEt } from "../../format";
import { Chip } from "../../ui/parts";
import { publishedWords, TOPIC_NAMES, type NewsStory } from "./news";

const count = (outlets: number) => `${outlets} ${outlets === 1 ? "outlet" : "outlets"}`;

function AlsoCovered({ story }: { story: NewsStory }) {
  const unlisted = story.outletCount - 1 - story.alsoCoveredBy.length;
  return (
    <details className="h28-also">
      <summary>Also covered by {count(story.outletCount - 1)}</summary>
      <ul>
        {story.alsoCoveredBy.map((other) => {
          const link = webLink(other.url);
          return <li key={other.url}>{link ? <a href={link} target="_blank" rel="noreferrer">{other.outlet}<span className="wh-sr"> on "{story.headline}"</span></a> : other.outlet}</li>;
        })}
        {unlisted > 0 ? <li>and {unlisted} more</li> : null}
      </ul>
    </details>
  );
}

/** One story: the headline at its publisher, when it ran, and how it was sorted. `brief` leaves out what only the News tab shows. */
export function StoryRow({ story, now, brief = false }: { story: NewsStory; now: number; brief?: boolean }) {
  const link = webLink(story.url);
  return (
    <li className="h28-story">
      {link ? <a href={link} target="_blank" rel="noreferrer">{story.headline}<span className="wh-sr"> ({story.outlet})</span></a> : <span className="h28-name">{story.headline}</span>}
      <p className="small">
        {story.outlet} · <time dateTime={story.publishedAt} title={asOfEt(story.publishedAt)}>{publishedWords(story.publishedAt, now)}</time>
        {!brief && story.people.length ? ` · ${story.people.map((person) => person.name).join(", ")}` : null}
      </p>
      <p className="small h28-labels">
        {story.relation === "about" ? <Chip kind="solid">About 2028</Chip> : <Chip kind="dash">May be related</Chip>}
        {story.isOpinion ? <Chip kind="plain">Opinion</Chip> : null}
        {brief ? null : <span>{TOPIC_NAMES[story.topic]}</span>}
      </p>
      {!brief && story.alsoCoveredBy.length ? <AlsoCovered story={story} /> : null}
    </li>
  );
}
