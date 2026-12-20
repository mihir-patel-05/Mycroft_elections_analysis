import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { describe, expect, it } from "vitest";
import type { Party, ScorecardData } from "../api/types";
import ScorecardScreen from "../screens/ScorecardScreen";
import { Calibration } from "./Calibration";
import { MOCK_META, mockScorecard, scorecardOf } from "./fixture";
import { Misses } from "./Misses";
import { readParams } from "./params";
import { RaceTable } from "./RaceTable";
import { markLevel, type Answer, type Scorecard } from "./scores";
import { SameRaces, Signals } from "./Signals";

const answer = mockScorecard();
const card = markLevel(answer);
const cardOf = (races: Answer["races"]) => markLevel(scorecardOf(races));
const [kalshi, polls] = card.signals;
const html = (element: ReactElement) => renderToStaticMarkup(<StaticRouter location="/scorecard">{element}</StaticRouter>);
/** What a reader sees, without the markup. */
const text = (markup: string) => markup.replace(/<title>.*?<\/title>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const table = (of: Scorecard, query = "") => html(<RaceTable card={of} params={readParams(new URLSearchParams(query))} set={() => {}} sources={MOCK_META.sources} />);

describe("scores by signal", () => {
  const seen = text(html(<Signals card={card} />));
  it("puts coverage beside every score and counts what was left out", () => {
    expect(seen).toContain(`on ${kalshi.scored} of 470 races`);
    expect(seen).toContain(`${polls.scored} of 470 races scored`);
    expect(seen).toContain(`No public polling ${polls.notScored[0].count}`);
    expect(seen).toContain(`Scored on ${kalshi.certified} certified and ${kalshi.provisional} provisional results.`);
  });
  it("gives a poll average words instead of a Brier score", () => expect(seen).toContain("Not a probability, so it has no Brier score"));
  it("counts races left out with no reason", () => {
    const odd = { ...card, signals: [{ ...kalshi, notScored: kalshi.notScored.slice(1) }, polls] };
    expect(text(html(<Signals card={odd} />))).toContain(`No reason recorded ${kalshi.notScored[0].count}`);
  });
  it("says not scored, not 0%, when a signal covered nothing", () => {
    const none = text(html(<Signals card={cardOf(answer.races.map((race) => ({ ...race, signals: race.signals.filter((item) => item.signal === "poll-average") })))} />));
    expect(none).toContain("Not scored: it had no usable value in any race");
    expect(none).not.toContain("0.0%");
  });
});

describe("the same races", () => {
  const shared = (count: number) => {
    let kept = 0;
    return cardOf(answer.races.map((race) => (race.signals.length === 2 && kept++ >= count ? { ...race, signals: race.signals.slice(0, 1) } : race)));
  };
  it("says how many races it rests on", () => expect(text(html(<SameRaces card={card} />))).toContain(`${card.sameRaces.races} races both signals covered`));
  it("warns when they are few", () => {
    expect(text(html(<SameRaces card={shared(20)} />))).toContain("Few races. With only 20, one race going the other way moves races called right by 5.0 points.");
    expect(text(html(<SameRaces card={shared(30)} />))).not.toContain("Few races.");
  });
  it("says so when there are none", () => expect(text(html(<SameRaces card={shared(0)} />))).toContain("No race had a value from every signal"));
});

describe("biggest misses", () => {
  const markup = html(<Misses card={card} />);
  it("links each race to its page and to the replay", () => {
    expect(markup).toContain('href="/races/NE-SEN"');
    expect(markup).toContain('href="/replay?race=NE-SEN"');
  });
  it("counts what it doesn't show", () => expect(text(markup)).toContain(`Showing 5 of ${card.misses.filter((miss) => miss.signal === "kalshi-price").length}, highest price first.`));
});

describe("every race", () => {
  it("has a row for all 470, scored or not", () => {
    const markup = table(card);
    expect(markup.match(/data-race=/g)).toHaveLength(470);
    expect(text(markup)).toContain(`Showing 470 of 470 races, ${card.races.filter((race) => race.signals.length === 0).length} of them not scored for any signal.`);
    expect(text(markup)).toContain("No winner recorded");
    expect(text(markup)).toContain("50¢ = Level");
  });
  it("opens the race in the address, and says when the filters hide it", () => {
    expect(table(card, "race=NH-SEN")).toContain('href="/replay?race=NH-SEN"');
    expect(text(table(card, "race=NH-SEN&office=house"))).toContain("NH-SEN is selected, but the filters hide it.");
  });
  it("says when nothing matches", () => expect(text(table(card, "q=nobody"))).toContain("No race matches these filters."));
});

describe("calibration", () => {
  it("has no chart when there is nothing to draw", () => {
    const empty = html(<Calibration card={{ ...card, calibration: [] }} />);
    expect(empty).not.toContain("<svg");
    expect(text(empty)).toContain("No race had a market price at this cut-off");
  });
});

describe("neutrality", () => {
  const other: Record<Party, Party> = { D: "R", R: "D", O: "O" };
  const swapped: Scorecard = cardOf(answer.races.map((race) => ({
    ...race,
    winner: race.winner ? other[race.winner] : null,
    margin: race.margin === null ? null : -race.margin,
    signals: race.signals.map((signal) => ({ ...signal, favours: other[signal.favours] })),
  })));
  const swapLabels = (markup: string) => markup.replace(/Democratic|Republican|pm d\b|pm r\b|\b[DR]\+/g, (label) => ({ Democratic: "Republican", Republican: "Democratic", "pm d": "pm r", "pm r": "pm d", "D+": "R+", "R+": "D+" })[label]!);
  /** The legend lists the parties in one fixed order, so it is left out. */
  const rows = (markup: string) => markup.slice(0, markup.indexOf('class="legend'));
  it("changes nothing but the labels when the parties swap", () => {
    expect(swapLabels(html(<Misses card={swapped} />))).toBe(html(<Misses card={card} />));
    expect(swapLabels(rows(table(swapped, "sort=margin")))).toBe(rows(table(card, "sort=margin")));
    expect(html(<><Signals card={swapped} /><SameRaces card={swapped} /><Calibration card={swapped} /></>)).toBe(html(<><Signals card={card} /><SameRaces card={card} /><Calibration card={card} /></>));
  });
});

describe("the screen", () => {
  const screen = (address: string, path?: string, data?: ScorecardData, cutoff: string | null = null) => {
    const client = new QueryClient();
    if (path && data) client.setQueryData(["v1", path, { cutoff }], { data, meta: MOCK_META });
    return renderToStaticMarkup(<QueryClientProvider client={client}><StaticRouter location={address}><ScorecardScreen /></StaticRouter></QueryClientProvider>);
  };
  it("gives the reason for a year with no scorecard, and no chart or cut-off", () => {
    const markup = screen("/scorecard?year=2020", "/scorecard/2020", { available: false, reason: "We stored no prices before that election." });
    expect(text(markup)).toContain("No scorecard for 2020");
    expect(text(markup)).toContain("We stored no prices before that election.");
    expect(text(markup)).toContain("What would change this.");
    expect(markup).not.toMatch(/<svg|<table|Election night/);
  });
  it("shows the cut-off the server used and says when the data is made up", () => {
    const cutoff = "2026-10-27T22:00:00Z";
    const seen = text(screen(`/scorecard?cutoff=${cutoff}`, "/scorecard/2026", { ...answer, cutoff }, cutoff));
    expect(seen).toContain("Scored as of Oct 27, 6:00 PM ET 7 days before");
    expect(seen).toContain("Test data. Every figure on this screen is made up.");
  });
  it("says it is loading while there is no answer", () => expect(text(screen("/scorecard"))).toContain("Loading the scorecard…"));
  it("never calls a signal our forecast", () => {
    const seen = text(screen("/scorecard", "/scorecard/2026", answer)).toLowerCase();
    expect(seen).not.toMatch(/our forecast|best signal|beat the|outperform/);
  });
});
