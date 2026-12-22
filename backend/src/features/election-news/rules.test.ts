import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { isExcludedDomain } from '../../services/news/domain-rules.js';
import type { NewsPerson, Relation } from './contracts.js';
import { chooseSample, groupOf, readMarkingCsv, scoreLabels, toMarkingCsv, type CheckArticle, type Group } from './label-check.js';
import { labelArticle } from './label.js';
import { matchPeople, partiesOf } from './match.js';

// Fictional people, except where a real name is the point.
const person = (name: string, party: NewsPerson['party'] = 'D', key = name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '')): NewsPerson => ({ key, name, party });
const search = (name: string) => `"${name}" (2028 OR presidential)`;
/** Who a headline names. `found` is whose own search found it. */
const who = (headline: string, people: NewsPerson[], found: string[] = [], snippet: string | null = null) =>
  matchPeople({ headline, snippet, queries: ['2028 presidential election', ...found.map(search)] }, people).map((match) => match.name);

test('a full name counts anywhere, however it is spelled', () => {
  const people = [person('Jane Example'), person('JD Vance', 'R'), person("Beto O'Rourke"), person('José Sample', 'R'), person('Robert F. Stone', 'R')];
  assert.deepEqual(who('A new poll', people, [], 'Voters met Jane Example’s team'), ['Jane Example']);
  for (const spelling of ['J.D. Vance', 'J. D. Vance', 'JD Vance', 'VICE PRESIDENT JD VANCE']) assert.deepEqual(who(`${spelling} speaks`, people), ['JD Vance'], spelling);
  assert.deepEqual(who('Beto O’Rourke and Jose Sample debate'.normalize('NFD'), people), ["Beto O'Rourke", 'José Sample']);
  assert.deepEqual(who('Jane Q. Example meets Robert Stone', people), ['Jane Example', 'Robert F. Stone']);
  assert.deepEqual(who('Robert G. Stone wins', people), [], 'another middle initial is another person');
  assert.deepEqual(who('A note from Jane', people, [], 'Example of the year'), [], 'a name does not run from headline into summary');
});

test('a father and a son are two people', () => {
  const [father, son] = [person('Donald Trump', 'R'), person('Donald Trump Jr.', 'R')];
  assert.deepEqual(who('Donald Trump speaks', [father, son]), ['Donald Trump']);
  for (const spelling of ['Donald Trump Jr.', 'Donald Trump, Jr.', 'Donald J. Trump Jr.', 'Donald Trump Jr.’s']) assert.deepEqual(who(`${spelling} speaks`, [father, son]), ['Donald Trump Jr.'], spelling);
  assert.deepEqual(who('Trump speaks', [son], ['Donald Trump Jr.']), [], 'a name with a suffix never matches by last name');
  assert.deepEqual(who('Trump Jr. speaks', [father], ['Donald Trump']), []);
});

test('a last name alone counts only in that person\'s own search, as a name', () => {
  const people = [person('Mark Kelly'), person('John Sample', 'R'), person('Chris Van Hollen'), person('Alexandria Ocasio-Cortez')];
  assert.deepEqual(who('Kelly says he will decide soon', people), []);
  assert.deepEqual(who('Kelly says he will decide soon', people, ['John Sample']), []);
  assert.deepEqual(who('Kelly says he will decide soon', people, ['Mark Kelly']), ['Mark Kelly']);
  assert.deepEqual(who('a kelly green jacket; Kellys everywhere', people, ['Mark Kelly']), []);
  assert.deepEqual(who('Van Hollen and Ocasio-Cortez hold a rally', people, ['Chris Van Hollen', 'Alexandria Ocasio-Cortez']), ['Alexandria Ocasio-Cortez', 'Chris Van Hollen']);
  assert.deepEqual(who('Hollen Speaks as Cortez Waits', people, ['Chris Van Hollen', 'Alexandria Ocasio-Cortez']), []);
  // Headlines in title case put a capital on every word.
  for (const headline of ['Kelly Unveils Plan', 'Kelly Touts Arizona Win', 'Kelly Podcast Fuels Talk', 'Donors Press Kelly', 'Poll Puts Kelly Ahead', 'Dem Kelly weighs a bid', 'Could Kelly Run in 2028?', 'Will Kelly Run?', 'Sen. Kelly Weighs a Bid', 'Arizona’s Kelly Leads', 'KELLY SLAMS TRUMP', 'Kelly’s Iowa Trip', 'Kelly-Sample Debate Set',
    'Can Kelly Win in 2028?', 'Kelly Kicks Off 2028 Campaign', 'Kelly Rules Out 2028 Run', 'Kelly Files for President', 'Kelly Favored in Primary',
    'Kelly Will Decide on 2028 After Midterms', 'Kelly Racks Up Endorsements for 2028']) {
    assert(who(headline, people, ['Mark Kelly']).includes('Mark Kelly'), headline);
  }
});

test('in title case a capital after a last name says nothing, unless the last name is also a first name', () => {
  const people = [person('Jane Example'), person('Mark Kelly'), person('Todd Young', 'R')];
  const own = people.map((entry) => entry.name);
  for (const headline of ['Example Vaults Ahead', 'Example Skewers the Front-runner', 'Example Rakes In Cash, Harvard CAPS/Harris Poll Finds', 'Example High-Speed Rail Plan Stalls']) assert.deepEqual(who(headline, people, own), ['Jane Example'], headline);
  for (const headline of ['Ann Example Vaults Ahead', 'Example Jr. Vaults Ahead', 'Example County Counts Votes', 'Example High Wins Again', 'Example Placeholder wins again',
    'Kelly Placeholder Vaults Ahead', 'Sen. Young Placeholder Votes No']) assert.deepEqual(who(headline, people, own), [], headline);
});

test('someone else with the same last name is not matched', () => {
  const people = [person('Mark Kelly'), person('Kamala Harris'), person('Todd Young', 'R'), person('JD Vance', 'R')];
  const own = people.map((entry) => entry.name);
  for (const headline of ['Megyn Kelly on the race', 'Kelly Ayotte Signs Budget', 'Kelly criticizes DNC, and Megyn Kelly replies', 'R. Kelly loses appeal', 'Will Kelly Joins Race',
    'Harris County counts votes', 'New Harris Poll out', 'Young voters turn on both parties', 'Rep. Young Kim votes no',
    'Kelly Evers wins', 'Harris Jones wins', 'Kelly Reed wins', 'Voters sour on prices: Harvard CAPS/Harris poll', 'Harvard-Harris Poll Finds Shift',
    'Vance Boelter Pleads Guilty in Lawmaker Shootings']) assert.deepEqual(who(headline, people, own), [], headline);
  assert.deepEqual(who('Sen. Young votes no', people, own), ['Todd Young']);
  // The pollster's name doesn't hide the person's.
  for (const headline of ['Harris leads the field, Harvard CAPS/Harris Poll finds', 'Harris/Walz ticket could return']) assert.deepEqual(who(headline, people, own), ['Kamala Harris'], headline);
  assert.deepEqual(who('Example leads', [person('Jane Example'), person('Tom Example', 'R')], ['Jane Example', 'Tom Example']), [], 'two on the list share it');
});

test('nicknames: only the reviewed ones, for either party', () => {
  const people = [person('Alexandria Ocasio-Cortez'), person('Robert F. Kennedy Jr.', 'R', 'robert-f-kennedy-jr'), person('Donald Trump Jr.', 'R', 'donald-trump-jr')];
  assert.deepEqual(who('AOC and RFK Jr. trade barbs with Don Jr.', people), ['Robert F. Kennedy Jr.', 'Alexandria Ocasio-Cortez', 'Donald Trump Jr.']);
  assert.deepEqual(who('RFK’s 1968 run; Fred Trump Jr. remembered', people), []);
});

test('parties: from the people, else from the one party named, by one rule for both', () => {
  const none = (headline: string) => partiesOf({ headline, snippet: null, queries: [] }, []);
  assert.deepEqual(partiesOf({ headline: 'Republicans react', snippet: null, queries: [] }, [person('A B', 'O'), person('C D', 'R'), person('E F', 'D'), person('G H', 'D')]), ['D', 'R', 'O']);
  for (const [text, party] of [['Democrats meet', 'D'], ['Republicans meet', 'R'], ['DNC sets rules', 'D'], ['RNC sets rules', 'R'], ['Democratic voters', 'D'], ['Republican voters', 'R'], ['GOP field grows', 'R']] as const) assert.deepEqual(none(text), [party], text);
  for (const text of ['Democrats and Republicans meet', 'A threat to the democratic process', 'Democratic Institutions Under Strain', 'A Republican Form of Government', 'the republican ideal', 'Voters meet']) assert.deepEqual(none(text), [], text);
});

const FIELD = [person('Jane Example', 'D'), person('John Sample', 'R')];

test('a last name too unclear to match still keeps the article out of the other party\'s list', () => {
  const field = [person('Jane Kelly'), person('John Murphy', 'R')];
  const parties = (headline: string, found = ['Jane Kelly', 'John Murphy']) => labelArticle({ headline, snippet: null, queries: found.map(search) }, field).parties;
  assert.deepEqual([parties('Kelly Memorabilia Mocks Republicans'), parties('Murphy Memorabilia Mocks Democrats')], [[], []]);
  assert.deepEqual(parties('Kelly Memorabilia Mocks Republicans', ['John Murphy']), ['R'], 'only when their own search found it');
  assert.deepEqual(parties('Republicans wear kelly green'), ['R'], 'a name has a capital');
  assert.deepEqual(parties('Young Republicans Meet', ['Todd Young']), ['R'], 'a last name that is also a word proves nothing');
});

test('two launches in stock title case are about two people, each in their own party', () => {
  for (const rest of ['Kicks Off 2028 Presidential Campaign', 'Rules Out 2028 Run', 'Files for 2028 Presidential Run', 'Kicks Off 2028 Campaign, Rivals Pounce', 'Vaults Ahead in 2028']) {
    const [one, other] = ['Example', 'Sample'].map((last) => labelArticle({ headline: `${last} ${rest}`, snippet: null, queries: FIELD.map(({ name }) => search(name)) }, FIELD));
    assert.deepEqual([one, other].map(({ relation, people, parties }) => [relation, people.map(({ name }) => name), parties]), [['ABOUT', ['Jane Example'], ['D']], ['ABOUT', ['John Sample'], ['R']]], rest);
  }
});

const relation = (headline: string, snippet: string | null = null) => labelArticle({ headline, snippet, queries: [] }, FIELD).relation;

test('about the race: the year, or running for president in so many words', () => {
  for (const headline of [
    'Jane Example eyes 2028', '2028 hopefuls head to South Carolina', 'Democrats already have a 2028 problem', "Who’s running in 2028?", 'Jane Example leads ’28 field',
    'John Sample launches White House bid', 'A presidential hopeful visits Iowa', 'Democrats fight over who goes first: the Iowa caucuses', 'Will Republicans keep the New Hampshire primary first?',
    'Jane Example says she is not running for president', 'Former presidential candidate Jane Example weighs another presidential run', 'Jane Example will launch a presidential campaign in 2027',
    'Former Gov. John Sample presidential bid takes shape', 'After 2028 bid rumors, John Sample speaks', 'China hawk John Sample launches presidential bid',
    'Jane Example could skip a 2028 Senate race for a presidential run', 'Trump Says Republican Will Win Presidential Election',
    'The 2028 election season has begun', '2028 primary season kicks off in Iowa', 'Jane Example, a 2028 contender, signs budget',
    'New poll puts Jane Example ahead in 2028', 'Donors press Jane Example before 2028 decision', 'Aides hint John Sample is ahead in 2028', 'Rally draws John Sample before 2028 decision',
    'John Sample leads Republicans in 2028', 'Jane Example would be strongest Democrat in 2028, survey says', 'Jane Example Unveils Plan to Beat Republicans in 2028', 'Governor endorses Jane Example for president',
    'Most Democrats want a new face in 2028', 'RNC panel weighs which states go first in 2028', 'Nevada wants to be first in 2028', 'Who should Democrats pick in 2028?',
    "Trump's Iran war could reshape the 2028 race", 'How Ukraine could shape the 2028 presidential race', 'Israel divides 2028 Democrats', 'China tariffs split 2028 hopefuls',
    '2028 hopefuls campaign for governor candidates', '2028 Republican hopefuls campaign for Senate candidates', '2028 Democrats stump for House candidates',
    'Jane Example could face 2028 primary challenge', 'Republican to challenge Jane Example in 2028', 'Former Senate candidate weighs 2028 bid', 'Mark Placeholder eyes 2028',
    'A radio host teases a presidential run', 'Unlisted governor eyes 2028', 'Why Democrats want a fighter in ’28', 'Republicans choose a city for their 2028 convention', 'Trump floats a third term in 2028',
    'Jane Example enters race for president', 'Businesswoman Ann Placeholder enters race for president', 'John Sample drops out of race for the White House', 'Jane Example files for president',
    'Sen. Placeholder eyes White House', 'John Sample eyes the presidency after midterms', 'Teachers union endorses Jane Example for president', 'Police union backs John Sample for president',
    'Nurses union launches 2028 presidential endorsement process', 'Democrats fear a crowded field in 2028', 'Republicans fear a crowded field in 2028', 'DNC votes to shake up early state calendar',
    'New Hampshire primary will stay first, secretary of state says', 'Jane Example launches 2028 campaign to unseat Vice President Placeholder',
  ]) assert.equal(relation(headline), 'ABOUT', headline);
  assert.equal(relation('2028 hopefuls speak at a university in China'), 'ABOUT');
  assert.equal(relation('A crowded weekend', 'Sen. Jane Example would not rule out a run in 2028.'), 'ABOUT');
});

test('not about the race: another event, office, year, country or post', () => {
  for (const headline of [
    'Los Angeles readies for the 2028 Olympics', 'LA 2028 Olympic bid costs rise', 'Governor signs 2028 budget', 'Republicans plan 2028 Senate race in Georgia', 'Who will run for governor in 2028?',
    'U.S. to phase out rule by 2028', 'School names class of 2028', 'White House sets $2,028 credit', 'How the 2024 presidential primary changed Democrats', 'Trump’s presidential campaign finances, revisited',
    'Republicans who ran for president in 2016', 'Trump congratulates winner of Poland’s presidential election', 'Presidential election in Brazil heads to runoff', 'Taiwan 2028 presidential election: who is running',
    'Presidential candidate Duterte leads poll', 'The president’s campaign against drug boats', 'She is running for president of the teachers union, U.S. officials say', 'Senate confirms presidential nominee for Fed chair, Republicans say',
    'Senator Ann Placeholder faces 2028 primary challenge', 'Bob Placeholder draws 2028 primary challenger', 'Georgia Republican to challenge Sen. Placeholder in 2028',
    "North Carolina governor's race 2028: Placeholder draws challenger", 'Senate race in Arizona 2028: a crowded field', '2028 candidates for governor in North Carolina', '2028 Democratic candidates for Senate',
    'Sara Duterte announces 2028 presidential bid', 'Trump praises Duterte ally in 2028 presidential race', 'Republicans lead push to end tax credit in 2028', 'Democrats lead push to end tax credit in 2028',
    'Democratic tax breaks expire in 2028', 'White House says ships will be built in 2028', 'Carmaker eyes 2028 launch', 'Budget plan for 2028 wins votes',
    'New Hampshire primary for Senate draws a crowd', 'Presidential candidate hurt in crash', 'Moon landing delayed to 2028, White House says', 'Republican tax breaks expire in 2028', 'University presidential candidate withdraws, U.S. officials say',
    'Mayor Placeholder launches 2028 campaign to unseat Sen. Whitlock', 'Democrat launches 2028 bid to unseat Rep. Placeholder', 'Republican launches 2028 bid to unseat Rep. Placeholder', 'Placeholder to run against Sen. Whitlock in 2028',
    'Placeholder draws 2028 Republican opponent', 'Placeholder draws 2028 Democratic opponent', 'Democrat announces 2028 run for secretary of state', 'Republican announces 2028 run for county clerk',
    'Democrats see 2028 pickup chance in Wisconsin Senate seat', 'Republicans see 2028 pickup chance in Wisconsin Senate seat', 'Voters to decide on 2028 ballot measure to repeal gas tax',
    'White House eyes tariffs after court loss', 'Startup eyes White House contract', 'Union presidential election set for spring, U.S. officials say', 'Poland’s right backs Placeholder for president',
  ]) assert.equal(relation(headline), 'NOT_RELATED', headline);
});

test('may be related: names someone on the list in political news, without the race', () => {
  assert.equal(relation('Jane Example vetoes bill passed by lawmakers'), 'MAYBE');
  assert.equal(relation('Jane Example says a tax credit for voters ends by 2028'), 'MAYBE');
  for (const party of ['Democratic', 'Dem', 'GOP']) assert.equal(relation(`Jane Example, the 2024 ${party} presidential nominee, writes a book`), 'MAYBE', party);
  assert.equal(relation('Jane Example signs housing bill', 'The governor, whose term ends in January 2028, backed the change.'), 'MAYBE');
  for (const headline of ["Jane Example won't seek third term as governor in 2028", 'John Sample appoints Placeholder to Senate; special election set for 2028', 'Jane Example opposes 2028 ballot measure, voters say']) assert.equal(relation(headline), 'MAYBE', headline);
  assert.equal(relation('Jane Example bakes a pie'), 'NOT_RELATED');
  assert.equal(relation('Lawmakers pass a bill'), 'NOT_RELATED');
});

test('a story about running files under campaigns, unless its headline is about something else', () => {
  const topic = (headline: string) => labelArticle({ headline, snippet: null, queries: [] }, FIELD).topic;
  assert.deepEqual(['Jane Example eyes 2028', "John Sample won't rule out another White House run"].map(topic), ['campaign', 'campaign']);
  assert.equal(topic('New poll: Jane Example leads the 2028 field'), 'polls');
});

test('swapping the parties swaps the labels and changes nothing else', () => {
  const swap = (text: string) => text.replace(/Democrat(ic)?|Republican/g, (word) => (word === 'Republican' ? 'Democratic' : 'Republican')).replace(/\bDem\b|GOP/g, (word) => (word === 'GOP' ? 'Dem' : 'GOP')).replace(/DNC|RNC/g, (word) => (word === 'DNC' ? 'RNC' : 'DNC')).replace(/Jane|John/g, (name) => (name === 'Jane' ? 'John' : 'Jane')).replace(/Example|Sample/g, (name) => (name === 'Example' ? 'Sample' : 'Example'));
  for (const headline of ['Jane Example eyes 2028', 'Democratic voters want a new nominee in 2028', 'DNC plans its 2028 debate calendar', 'Former Democratic presidential candidate retires', 'Jane Example meets Democratic lawmakers', 'Democratic institutions and 2028',
    'Former Dem presidential candidate charged with fraud', 'Former Democrat presidential candidate retires', 'Who will be the next Dem nominee?', 'Jane Example could win the Dem nomination', 'Jane Example is the favorite for the Dem nomination',
    'Iowa Dem caucus date set', 'New Hampshire Dem primary moves', 'Dem Example weighs 2028 bid']) {
    const [one, other] = [headline, swap(headline)].map((text) => labelArticle({ headline: text, snippet: null, queries: FIELD.map(({ name }) => search(name)) }, FIELD));
    assert.deepEqual([other.relation, other.topic, other.parties], [one.relation, one.topic, one.parties.map((party) => (party === 'D' ? 'R' : 'D'))], headline);
  }
});

test('opinion is only what the headline says about itself', () => {
  const opinion = (headline: string) => labelArticle({ headline, snippet: null, queries: [] }, FIELD).isOpinion;
  for (const headline of ['Opinion | Jane Example should run', 'Editorial: Time to choose', 'Jane Example should run | Opinion']) assert.equal(opinion(headline), true, headline);
  for (const headline of ['Opinion polls show Jane Example ahead', 'Opinion-makers meet Jane Example']) assert.equal(opinion(headline), null, headline);
});

test('campaign sites are not news', () => {
  assert(isExcludedDomain('janeexampleforpresident.com') && isExcludedDomain('www.johnsampleforpresident.org'));
  assert(!isExcludedDomain('presidentialnews.example'));
});

/* ------------------------------------- measuring the rules ------------------------------------- */

const hash = (n: number) => createHash('sha256').update(String(n)).digest('hex');
const article = (n: number, queries: string[], extra: Partial<CheckArticle> = {}): CheckArticle => ({
  id: hash(n), headline: `Story ${n}`, snippet: null, outlet: 'Outlet', url: `https://outlet.example/${n}`, publishedAt: new Date(Date.UTC(2026, 11, 1, n)), queries, ...extra,
});

test('the sample: half from each party\'s searches, spread over time, the overall searches apart', () => {
  const pool = [
    ...Array.from({ length: 100 }, (_, n) => article(n, [search('Jane Example')])),
    ...Array.from({ length: 6 }, (_, n) => article(200 + n, ['2028 Republican presidential primary', '2028 convention'])),
    ...Array.from({ length: 10 }, (_, n) => article(300 + n, ['2028 convention'])),
  ];
  const { chosen, counts } = chooseSample(pool, FIELD, 20);
  assert.deepEqual(counts, { Democratic: { chosen: 10, available: 100, wanted: 10 }, Republican: { chosen: 6, available: 6, wanted: 10 }, Overall: { chosen: 5, available: 10, wanted: 5 } });
  const hours = chosen.filter((entry) => entry.group === 'Democratic').map((entry) => pool.indexOf(entry.article)).sort((a, b) => a - b);
  assert(hours[0] < 10 && hours.at(-1)! >= 90 && new Set(hours).size === 10, `not only the newest: ${hours}`);
  const shared = Array.from({ length: 200 }, (_, n) => groupOf(article(n, [search('Jane Example'), search('John Sample')]), FIELD));
  const democratic = shared.filter((group) => group === 'Democratic').length;
  assert(democratic > 70 && democratic < 130, 'articles both sides found are split between them');
});

test('the spreadsheet: a headline can\'t run as a formula, and everything survives the trip', () => {
  const headlines = ['=HYPERLINK("https://bad.example")', '+1, "quoted"\nsecond line', '-5 points, for José', '@name', "'=already quoted", "'Tis the season", 'Plain'];
  const chosen = headlines.map((headline, n) => ({ article: article(n, [search('Jane Example')], { headline, snippet: n === 0 ? null : `=${headline}` }), group: 'Democratic' as const }));
  const csv = toMarkingCsv(chosen);
  for (const start of ['=', '+', '-', '@']) assert(!csv.includes(`"${start}`), start);
  const back = readMarkingCsv(csv);
  assert.deepEqual(back.map(({ headline, snippet, queries, mark }) => ({ headline, snippet, queries, mark })), chosen.map(({ article: { headline, snippet, queries } }) => ({ headline, snippet, queries, mark: null })));
  // As a spreadsheet saves it: no quotes it doesn't need, no mark at the start, and a cell filled in.
  const row = csv.split('\r\n').at(-2)!;
  const resaved = `${csv.slice(1).split('\r\n')[0].replace(/"/g, '')}\n${row.replace('""', ' About ')}\n,,,,,,,,\n`;
  assert.deepEqual(readMarkingCsv(resaved).map((entry) => [entry.headline, entry.mark]), [['Plain', 'ABOUT']]);
  assert.throws(() => readMarkingCsv(csv.replace('\n""', '\n"yes"')), /is marked "yes"/);
  assert.throws(() => readMarkingCsv('a,b\n1,2'), /has no column named/);
});

test('the score: wrong and missed count against different totals, and too few marks say so', () => {
  const marked = (count: number, mark: Relation, label: Relation, group: Group) => Array.from({ length: count }, () => ({ id: label, group, headline: 'h', snippet: null, queries: [], mark }));
  const rows = [
    ...marked(18, 'ABOUT', 'ABOUT', 'Democratic'), ...marked(2, 'MAYBE', 'ABOUT', 'Democratic'), ...marked(4, 'ABOUT', 'MAYBE', 'Democratic'), ...marked(30, 'NOT_RELATED', 'NOT_RELATED', 'Democratic'),
    ...marked(5, 'ABOUT', 'ABOUT', 'Republican'), ...marked(1, 'NOT_RELATED', 'ABOUT', 'Republican'),
    { ...marked(1, 'ABOUT', 'MAYBE', 'Overall')[0], mark: null },
  ];
  const { groups, wrong, missed } = scoreLabels(rows, (row) => row.id as Relation);
  assert.deepEqual(groups.map(({ name, marked: count, wrong: w, missed: m }) => [name, count, w.bad, w.of, w.verdict, m.bad, m.of, m.verdict]), [
    ['Democratic', 54, 2, 20, 'within', 4, 22, 'over'],
    ['Republican', 6, 1, 6, 'not enough marked', 0, 5, 'not enough marked'],
    ['Overall', 0, 0, 0, 'not enough marked', 0, 0, 'not enough marked'],
    ['All', 60, 3, 26, 'over', 4, 27, 'over'],
  ]);
  assert.deepEqual([wrong.length, missed.length], [3, 4]);
});
