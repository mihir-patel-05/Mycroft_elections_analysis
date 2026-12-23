import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotThere } from "../../api/client";
import type { FieldData, Party, V1Meta } from "../../api/types";
import Hub2028Screen from "../../screens/Hub2028Screen";
import News2028Screen from "../../screens/News2028Screen";
import PrimariesScreen from "../../screens/PrimariesScreen";
import { StatusBar2028 } from "../../shell/StatusBar";
import { newsFeed } from "../feeds";
import { HubNews } from "./HubNewsPane";
import { filtersFrom, useNews2028, withFilters, type News2028Data, type NewsPerson, type NewsStory } from "./news";
import { NewsSectionPane } from "./NewsSectionPane";

const flags = vi.hoisted(() => ({ news: true }));
vi.mock("@/lib/featureFlags", async (original) => ({ ...(await original<object>()), get news2028Enabled() { return flags.news; } }));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-01T15:00:00Z") }); });
afterEach(() => { flags.news = true; vi.useRealTimers(); });

const jane: NewsPerson = { key: "jane-example", name: "Jane Example", party: "D" };
const john: NewsPerson = { key: "john-sample", name: "John Sample", party: "R" };
const meta: V1Meta = { contractVersion: "1", generatedAt: "2027-03-01T15:00:00Z", sources: [{ name: "Google News, through Apify", url: "https://news.google.com", asOf: "2027-03-01T11:15:00Z" }], limitations: [], isMockData: false };
const story = (id: string, more: Partial<NewsStory> = {}): NewsStory => ({
  id, headline: `Headline ${id}`, outlet: "Example Times", url: `https://example.com/${id}`, publishedAt: "2027-03-01T10:00:00Z",
  relation: "about", topic: "polls", isOpinion: null, people: [], alsoCoveredBy: [], outletCount: 1, ...more,
});
const section = (...stories: NewsStory[]) => ({ total: stories.length, stories });
const news = (more: Partial<News2028Data> = {}): News2028Data => ({
  cycle: 2028, filters: { days: 7, person: null, topic: null, aboutOnly: false }, people: [jane, john],
  democratic: section(), republican: section(), overall: section(),
  collection: { state: "current", lastCheckedAt: "2027-03-01T11:15:00Z", nameSearches: { D: 2, R: 3, O: 0 }, perSearch: 12, labelledBy: "code", leftOut: 0 }, ...more,
});
const collection = (more: Partial<News2028Data["collection"]>) => ({ ...news().collection, ...more });
const ALL = { days: "7", person: null, topic: null, about: null };
const FIELD: [unknown[], unknown] = [["v1", "/field/2028", {}], { meta, data: { cycle: 2028, polledFrom: { D: 4, R: 4 }, candidates: [{ ...jane, status: "declared", statusDate: null, homeState: null, sourceUrl: null }, { key: "pat-placeholder", name: "Pat Placeholder", party: "R", status: "withdrawn", statusDate: null, homeState: null, sourceUrl: null }] } as FieldData }];

/** What a reader sees when the news for these filters is this answer or this failure. Undefined is still loading. */
async function show(element: ReactElement, answer?: News2028Data | Error, { path = "/2028/news", params = {}, limitations = [] as string[] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  const queryKey = ["v1", "/news/2028", { ...ALL, ...params }];
  client.setQueryData(...FIELD);
  if (answer instanceof Error) await client.prefetchQuery({ queryKey, queryFn: () => Promise.reject(answer) });
  else if (answer) client.setQueryData(queryKey, { data: answer, meta: { ...meta, limitations } });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><StaticRouter location={path}>{element}</StaticRouter></QueryClientProvider>);
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ") };
}

describe("the filters in the address", () => {
  it("reads good values, and falls back on each bad one", () => {
    expect(filtersFrom(new URLSearchParams("days=30&person=jane-example&topic=white_house&about=2028"))).toEqual({ days: 30, person: "jane-example", topic: "white_house", aboutOnly: true });
    expect(filtersFrom(new URLSearchParams("days=2&person=Jane%20Example&topic=toString&about=2024"))).toEqual({ days: 7, person: null, topic: null, aboutOnly: false });
  });
  it("leaves the defaults out, and keeps what isn't a filter", () => {
    const next = withFilters(new URLSearchParams("from=x&days=30&topic=polls"), { days: 7, person: "john-sample", topic: null, aboutOnly: true });
    expect(next.toString()).toBe("from=x&person=john-sample&about=2028");
  });
});

describe("the News tab", () => {
  it("shows each story with its outlet, time, people and labels in words", async () => {
    const { html, text } = await show(<News2028Screen />, news({
      democratic: section(story("a", { people: [jane], isOpinion: true, outletCount: 4, alsoCoveredBy: [{ outlet: "Sample Post", url: "https://example.org/a" }, { outlet: "Bad Link", url: "javascript:alert(1)" }] })),
      republican: section(story("b", { people: [john], relation: "maybe", topic: "congress", publishedAt: "2027-02-26T10:00:00Z" })),
    }));
    expect(text).toMatch(/Headline a \(Example Times\) Example Times · 5 hr ago · Jane Example About 2028 Opinion Polls Also covered by 3 outlets Sample Post .*Bad Link and 1 more/);
    expect(text).toMatch(/Headline b .* Feb 26, 2027 · John Sample May be related Congress/);
    expect(html).toContain('<time dateTime="2027-03-01T10:00:00Z" title="Mar 1, 2027, 5:00 AM ET">');
    expect(html).toContain('href="https://example.com/a" target="_blank" rel="noreferrer"');
    expect(html).not.toContain("javascript:");
    expect(text.match(/Opinion/g)).toHaveLength(1);
  });
  it("gives the outlets that also ran it targets of 24 px on a wide screen", () => {
    const [wide] = readFileSync(new URL("../hub2028.css", import.meta.url), "utf8").split("@container");
    // Padding above and below a 16 px line. A link needs inline-block for its padding to count.
    expect(wide).toContain(".wh .h28-also summary, .wh .h28-also a { padding: 4px 0; }");
    expect(wide).toContain(".wh .h28-also a { display: inline-block; }");
  });
  it("puts another party's news under a name that is true of it", async () => {
    const { text } = await show(<News2028Screen />, news({ overall: section(story("o", { people: [{ key: "ira-instance", name: "Ira Instance", party: "O" }] })) }));
    expect(text).toMatch(/Other parties and the race overall 1 story Headline o /);
    expect(text).toContain('An article about another party, or about more than one party, goes under "Other parties and the race overall".');
    expect(text).not.toContain("Both parties");
  });
  it("never links a headline to an address that isn't a web page", async () => {
    const { html, text } = await show(<News2028Screen />, news({ overall: section(story("c", { url: "javascript:alert(1)" })) }));
    expect(text).toContain("Headline c");
    expect(html).not.toContain("javascript:");
  });
  it("treats the two parties alike", () => {
    const stories = Array.from({ length: 25 }, (_, index) => story(String(index)));
    const pane = (party: Party, own = stories) => renderToStaticMarkup(<NewsSectionPane party={party} section={section(...own)} empty="Nothing" now={0} />);
    const mirror = (html: string) => html.replace("Republican</h2>", "Democratic</h2>").replace("pm r", "pm d").replace(" Republican stories", " Democratic stories");
    expect(mirror(pane("R"))).toBe(pane("D"));
    expect(mirror(pane("R", []))).toBe(pane("D", []));
  });
  it("shows 20 stories first, and counts the ones that weren't sent", async () => {
    const stories = Array.from({ length: 23 }, (_, index) => story(String(index)));
    const { text } = await show(<News2028Screen />, news({ democratic: { total: 240, stories } }));
    expect(text.match(/Headline \d+/g)).toHaveLength(20);
    expect(text).toContain("Show 3 more");
    expect(text).toContain("The newest 23 of 240 stories");
  });
  it("says how the list is made, the limits of the last search, and when AI sorts it", async () => {
    const { text } = await show(<News2028Screen />, news(), { limitations: ["The last search was cut short."] });
    expect(text).toContain("Names in the last search: 2 Democratic, 3 Republican. More names on one side means more searches for it.");
    expect(text).toContain("Last checked Mar 1, 2027, 6:15 AM ET");
    expect(text).toContain("The last search was cut short.");
    expect(text).not.toContain("AI model");
    expect(text).toContain("Articles that don't seem to be about the race, or political news about someone on the list, are left out.");
    expect(text).toContain("\"May be related\" means it names someone on the list but does not mention the race, or that it is not clear whether it is about the race.");
    expect(text).toContain("Our staff can also hide an article or correct its label. Articles from the past 7 days left out or hidden: 0.");
    const month = await show(<News2028Screen />, news({ filters: { ...news().filters, days: 30 }, collection: collection({ leftOut: 1204 }) }), { path: "/2028/news?days=30", params: { days: "30" } });
    expect(month.text).toContain("Articles from the past 30 days left out or hidden: 1,204.");
    expect((await show(<News2028Screen />, news({ collection: collection({ labelledBy: "ai" }) }))).text).toContain("An AI model sorts the articles");
  });
  it("says what a filter found where a screen reader hears it", async () => {
    // The words between the tags. Fails when the page has no status line.
    const said = async (answer: News2028Data | Error) => (await show(<News2028Screen />, answer)).html.match(/role="status">(.*?)<\/div>/)![1].split(/<[^>]*>/).join("");
    expect(await said(news({ democratic: { total: 240, stories: [story("a")] }, overall: section(story("c")) }))).toBe("241 stories");
    expect(await said(news({ republican: section(story("b")) }))).toBe("1 story");
    expect(await said(news())).toBe("No articles found in the past 7 days.");
    expect(await said(news({ collection: collection({ state: "never", lastCheckedAt: null }) }))).toBe("News hasn&#x27;t been collected yet.");
    // The failure is an alert of its own.
    expect(await said(new Error("500"))).toBe("");
  });
  it("keeps someone from the address chosen when no article names them", async () => {
    const at = (person: string) => show(<News2028Screen />, news({ filters: { days: 7, person, topic: null, aboutOnly: false } }), { path: `/2028/news?person=${person}`, params: { person } });
    const { html, text } = await at("pat-placeholder");
    expect(html).toContain('<option value="pat-placeholder" selected="">Pat Placeholder</option>');
    expect(text).toContain("No articles found for Pat Placeholder in the past 7 days. Clear filters");
    expect((await at("nobody-known")).html).toContain('<option value="nobody-known" selected="">nobody-known</option>');
  });
});

describe("when there is little or nothing to show", () => {
  it("words each reason differently", async () => {
    const text = async (answer?: News2028Data | Error) => (await show(<News2028Screen />, answer)).text;
    expect(await text()).toContain("Loading news…");
    expect(await text(new Error("500"))).toContain("Could not load news. Try again");
    const never = await text(news({ collection: collection({ state: "never", lastCheckedAt: null, nameSearches: null, perSearch: null, labelledBy: null }) }));
    expect(never).toContain("News hasn't been collected yet.");
    expect(never).not.toMatch(/No articles|Newer articles|null/);
    const nothing = await text(news());
    expect(nothing).toContain("No articles found in the past 7 days.");
    expect(nothing).not.toContain("Clear filters");
  });
  it.each([["turned off on the server", new NotThere("/news/2028")], ["on without its Apify settings", news({ collection: collection({ state: "pending", lastCheckedAt: null }) })]])("says it is waiting for its source when news is %s", async (_, answer) => {
    const { html, text } = await show(<News2028Screen />, answer);
    expect(text).toContain("Pending connection News will appear here once our news source is connected.");
    expect(text).not.toMatch(/Try again|No articles|Democratic|How this list|hasn't been/);
    expect(html).not.toContain("<select");
    expect((await show(<StatusBar2028 />, answer)).text).toMatch(/News:? pending connection/);
    expect((await show(<Hub2028Screen />, answer)).text).not.toContain("Newest articles");
    expect((await show(<PrimariesScreen />, answer)).html).not.toContain("/2028/news");
  });
  it("names every filter that found nothing", async () => {
    const { text } = await show(<News2028Screen />, news({ filters: { days: 1, person: "jane-example", topic: "money", aboutOnly: true } }),
      { path: "/2028/news?days=1&person=jane-example&topic=money&about=2028", params: { days: "1", person: "jane-example", topic: "money", about: "2028" } });
    expect(text).toContain("No articles about 2028 found for Jane Example under Money in the past 24 hours.");
  });
  it("keeps an old list up with its date, and says which section is empty", async () => {
    const { text } = await show(<News2028Screen />, news({ republican: section(story("b")), collection: collection({ state: "late" }) }));
    expect(text).toContain("Last checked Mar 1, 2027, 6:15 AM ET. Newer articles may be missing.");
    expect(text).toContain("Headline b");
    expect(text.match(/No articles found in this section in the past 7 days\./g)).toHaveLength(2);
  });
});

describe("the hub, the primaries and the status line", () => {
  const four = (party: string) => section(...[1, 2, 3, 4].map((number) => story(`${party}${number}`)));
  it("shows three stories a party on the hub", async () => {
    const { html, text } = await show(<Hub2028Screen />, news({ democratic: four("d"), republican: four("r") }), { path: "/2028" });
    expect(text.match(/Headline \w+/g)).toEqual(["Headline d1", "Headline d2", "Headline d3", "Headline r1", "Headline r2", "Headline r3"]);
    expect(html).toContain('href="/2028/news"');
    expect((await show(<Hub2028Screen />, new Error("500"))).text).toContain("Could not load news.");
  });
  it("doesn't mention news on the hub before an answer says its source is connected", async () => {
    expect((await show(<Hub2028Screen />)).text).not.toMatch(/Newest articles|Open the news|Loading news/);
  });
  it("keeps the hub's pane up while the reader's \"Try again\" loads, unless the source turns out not to be connected", async () => {
    const Again = () => <HubNews news={useNews2028()} again retry={() => {}} />;
    expect((await show(<Again />)).text).toMatch(/Newest articles.*Loading news…/);
    expect((await show(<Again />, new Error("500"))).text).toContain("Could not load news. Try again");
    expect((await show(<Again />, new NotThere("/news/2028"))).html).toBe("");
  });
  it("links each person on Primaries to their news, by name", async () => {
    const { html } = await show(<PrimariesScreen />, news());
    expect(html).toMatch(/href="\/2028\/news\?person=jane-example"[^>]*>News<span class="wh-sr"> about Jane Example<\/span>/);
  });
  it("words loading, failed, late and never differently in the status line", () => {
    const read = { data: undefined, isError: false, error: null };
    const feed = (more: Partial<News2028Data["collection"]>) => newsFeed({ ...read, data: { data: news({ collection: collection(more) }), meta } });
    expect(newsFeed(read).text).toBe("loading");
    expect(newsFeed({ ...read, isError: true, error: new Error("500") }).text).toBe("could not be loaded");
    expect(feed({ state: "never", lastCheckedAt: null })).toMatchObject({ text: "not collected yet", fresh: false });
    expect(feed({})).toMatchObject({ text: "Google News, checked Mar 1, 6:15 AM ET", fresh: true });
    expect(feed({ state: "late" })).toMatchObject({ text: "Google News, last checked Mar 1, 6:15 AM ET", fresh: false });
  });
  it("leaves no trace of news with the flag off", async () => {
    flags.news = false;
    for (const screen of [<Hub2028Screen />, <PrimariesScreen />, <StatusBar2028 />]) {
      const { html, text } = await show(screen, news({ democratic: four("d") }), { path: "/2028" });
      expect(html).not.toContain("/2028/news");
      expect(text).not.toMatch(/Headline|Newest articles|News about|Google News|loading .*News/);
    }
  });
});
