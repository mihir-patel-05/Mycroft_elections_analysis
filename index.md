# Index ideas for the Whitehall map

Written Dec 30, 2026. Indexes Whitehall could calculate for each county or state, to help explain who lives in a place and how it votes.

This is an idea list, not a commitment. `PLAN.md` is still the plan, and anything picked from here goes through Spec Kit first. The IX numbers are only labels for this file.

## What the map has now

| Layer | State | District | County |
|---|---|---|---|
| Past results | Yes | Yes | Yes, for President since 2000 |
| Census, 23 single measures (income, poverty, unemployment, education, race, age and more) | Yes | Yes | Yes |
| Tariff exposure score | Yes | No | No |

- **Education is already covered.** "Bachelor's degree or higher" is one of the 23 Census measures, so it isn't listed below as a new index.
- **There is no recession indicator yet.** None was found in the code on this branch. IX-05 proposes one.
- **No combined score works by county yet.** Tariff exposure is the only composite, and it is by state.

## All the ideas at a glance

"Stored" means the inputs are already in the database or the repo.

| ID | Index | County | State | Data | Priority |
|---|---|---|---|---|---|
| IX-01 | Economic strain | Yes | Yes | Stored | 1 |
| IX-02 | Government transfer income | Yes | Yes | New: BEA | 1 |
| IX-03 | Rurality | Yes | Yes | New: USDA | 1 |
| IX-04 | Population change | Yes | Yes | New: Census | 1 |
| IX-05 | Recession signal | Later | Yes | State stored; county new: BLS | 1 |
| IX-06 | Realignment | Yes | Yes | Stored | 1 |
| IX-07 | Electoral volatility | Yes | Yes | Stored | 2 |
| IX-08 | Turnout | Yes | Yes | Stored, with a date mismatch | 2 |
| IX-09 | Housing affordability | Yes | Yes | Stored | 2 |
| IX-10 | Generational balance | Yes | Yes | Stored | 2 |
| IX-11 | Racial and ethnic diversity | Yes | Yes | Stored | 2 |
| IX-12 | County tariff exposure | Yes | Has one | New: BLS | 2 |
| IX-13 | Industry dependence | Yes | No | New: USDA | 2 |
| IX-14 | Fossil fuel jobs | Yes | Yes | New: BLS | 3 |
| IX-15 | White non-college share | Yes | Yes | New Census table | 3 |
| IX-16 | Religious adherence | Yes | Yes | New: U.S. Religion Census | 3 |
| IX-17 | Military community | Yes | Yes | Mostly stored | 3 |

## How to score them

Reuse the tariff exposure method (`backend/src/services/tariff/exposure.ts`), so every composite reads the same way:

1. Turn each measure into a percentile, from 0 (lowest) to 100 (highest), among places of the same kind. Counties are ranked against counties, states against states.
2. Average the percentiles with equal weights.
3. Need a minimum number of measures. Below it, the place is "Not scored".
4. Show every measure behind the score in the place panel.
5. Give each method a version, such as `economic-strain-v1`.

Rules that apply, from the constitution:

- **Missing is not zero.** Suppressed or missing data gets its own legend entry.
- **Numbers come from code, not AI.**
- **No party colors or loaded names.** An index describes a place, never whether it is good or bad.
- **An index next to a result doesn't show cause.** It also describes the county, not the individual voters in it.

If one measure is easy to understand alone, show it as it is. A composite is worth it only when no single measure tells the story.

---

## Priority 1: build first

### IX-01. Economic strain

**What it shows.** How hard local economic conditions are.

**Formula.** The average percentile of four measures:

- poverty rate
- unemployment rate
- adults 25 and over with no high school diploma (100% minus `education_hs_plus`)
- median household income, reversed so that lower income scores higher

**Data.** All four come from the ACS tables already stored, so this needs no new source.

**Watch out for.** These are five-year averages, so the score moves slowly and won't catch a sudden downturn. Small counties have wide margins of error.

**Why not use an existing one?** The Economic Innovation Group publishes a Distressed Communities Index using seven measures. A scores-only file is free, but the full data costs $500 to $2,000, and the business license bars including the data in a product that is sold. Our own version avoids the question and lets us show every input.

### IX-02. Government transfer income

**What it shows.** How much of a place's income comes from programs such as Social Security, Medicare, Medicaid and SNAP.

**Formula.** Personal current transfer receipts ÷ total personal income.

**Data.** BEA table CAINC4, by county, yearly.

**Watch out for.**

- **Only the total is current.** BEA discontinued CAINC35, the table that split transfers by program, in November 2024. The split stops at 2022, so a "Medicaid share" can't be kept up to date from BEA.
- The total also includes some transfers from businesses and nonprofits.
- Much of it is Social Security and Medicare, so older counties score higher. Show it beside the share aged 65 and over.
- Avoid "dependency" in the label. It reads as a judgment.

**Useful bands.** EIG's 2024 study calls under 15% minimal, 15% to 25% moderate, and 25% or more significant. It put 53% of counties in the top group in 2022, up from 10% in 2000.

### IX-03. Rurality

**What it shows.** Where a county sits between a big metro area and remote countryside.

**Formula.** None needed. USDA's Rural-Urban Continuum Codes already grade every county from 1 to 9: codes 1 to 3 are metro, 4 to 9 are nonmetro. For a state, use the share of people living in nonmetro counties.

**Data.** USDA Economic Research Service, 2023 edition.

**Watch out for.** These are categories, not a scale, so don't average the codes. A metro county can still have large rural areas.

### IX-04. Population change

**What it shows.** Whether a place is growing or emptying out, and why.

**Formula.** Two figures, shown separately:

- percent change in population since April 2020
- net domestic migration per 1,000 residents

**Data.** Census Bureau population estimates, Vintage 2025, covering April 2020 to July 2025.

**Watch out for.** These are estimates and get revised every year. Births, deaths and international migration also change the total, which is why migration gets its own figure.

### IX-05. Recession signal

**What it shows.** Where the job market is getting worse now.

**State formula.** Unemployment rate minus its lowest point in the previous 12 months. Flag a state at 0.5 points or more. This follows the San Francisco Fed's Labor Market Stress Indicator, a state version of the Sahm rule.

**County formula.** Unemployment rate minus the rate in the same month a year earlier. County rates are not seasonally adjusted, so comparing with last month would mostly show the season.

**National line.** Count how many states are flagged. The San Francisco Fed found the U.S. was in recession every time 30 or more stayed flagged. The count briefly reached 30 in July 2024, which its authors treat as a false alarm.

**Data.** State unemployment rates are already stored from FRED. Counties need BLS Local Area Unemployment Statistics, published monthly. The Philadelphia Fed's monthly coincident indexes are a useful second check for states.

**Watch out for.** Call it a "signal", not a recession. Recessions are declared for the country, not for a county. Small counties will jump around, so test on past years before choosing a county threshold.

### IX-06. Realignment

**What it shows.** How far a place has moved between the parties, beyond the national swing.

**Formula.** (Place margin − national margin) in 2024, minus the same figure in 2012.

**Data.** Stored. A test run on the stored files scored 3,111 counties. The median county moved 9.2 points toward Republicans relative to the nation. Checks:

| County | Change, 2012 to 2024 |
|---|---|
| Starr, TX | 83.9 toward Republicans |
| Wayne, MI | 12.4 toward Republicans |
| Macomb, MI | 12.3 toward Republicans |
| Bucks, PA | 4.1 toward Democrats |
| Washtenaw, MI | 13.9 toward Democrats |

**Watch out for.**

- The starting year matters. Several Utah counties are among the biggest moves toward Democrats, probably because Mitt Romney ran unusually well there in 2012. Let the reader change the year.
- The median counts every county equally, however few people live there.
- This overlaps with V3-18, Realignment strips, in `Mycroft_v3.md`. Build them together.

---

## Priority 2: strong additions

### IX-07. Electoral volatility

**What it shows.** Whether a place swings a lot or votes the same way every time.

**Formula.** The average size of the change in relative margin between one presidential election and the next, 2000 to 2024, ignoring direction.

**Data.** Stored. In the test run the median county moved 5.8 points per election. Bucks County, PA moved 2.3 and Starr County, TX moved 17.8.

**Watch out for.** A place that drifts steadily one way also scores high. Read it beside IX-06.

### IX-08. Turnout

**What it shows.** How many eligible residents vote.

**Formula.** Votes for President ÷ citizens of voting age.

**Data.** Both stored.

**Watch out for.** The population figure is a five-year average while the vote is one day, so match the years as closely as possible. Citizens of voting age includes some people who can't vote, such as those barred by a felony conviction. Small counties can come out above 100%: flag those, don't cap them.

### IX-09. Housing affordability

**What it shows.** How far home prices have pulled away from local incomes.

**Formula.** Median home value ÷ median household income.

**Data.** Both stored.

**Watch out for.** It says nothing about renters. Adding ACS table B25070 (rent as a share of income) would fix that.

### IX-10. Generational balance

**What it shows.** Whether a place skews old or young.

**Formula.** Share aged 65 and over ÷ share aged 18 to 29.

**Data.** Both stored.

**Watch out for.** College towns look very young, but many students vote elsewhere or not at all.

### IX-11. Racial and ethnic diversity

**What it shows.** The chance that two residents picked at random are from different racial or ethnic groups.

**Formula.** 1 minus the sum of each group's share squared. The Census Bureau's Diversity Index uses the same approach.

**Data.** Stored (ACS table B03002).

**Watch out for.** The seven stored groups leave out "some other race". Count whatever is left after them as one more group, so the shares add up to 100%. A high score doesn't say which groups live there, so link it to the single measures.

### IX-12. County tariff exposure

**What it shows.** How many local jobs are in industries affected by tariffs.

**Formula.** Start with two measures, shown separately: the share of jobs in import-competing or import-using manufacturing, and the share in industries hit by other countries' retaliation.

**Data.** BLS Quarterly Census of Employment and Wages (QCEW), plus a dated list of which industries each tariff covers.

**Watch out for.**

- **The state method can't be copied.** It uses imports by state, which our source doesn't give by county. Give this one its own name and version.
- **BLS suppresses about 60% of the most detailed county and industry data.** Use broad industries and show "Suppressed" where needed.
- QCEW leaves out the self-employed and most workers on small farms, so farm counties will look less exposed than they are.
- Tariff lists change often. Keeping the list current is the real cost here.

### IX-13. Industry dependence

**What it shows.** The industry a county relies on most: farming, mining, manufacturing, government or recreation.

**Formula.** None needed. USDA assigns each county to at most one.

**Data.** USDA County Typology Codes, 2025 edition. The same file flags persistent poverty, population loss, retirement destinations, low employment and housing stress.

**Watch out for.** It is a category, so it needs its own colors and an entry for "no single industry".

---

## Priority 3: later

### IX-14. Fossil fuel jobs

**Formula.** Jobs in oil and gas extraction (NAICS 211), coal mining (2121), mining support (213) and petroleum and coal products (324) ÷ all jobs.

**Data.** BLS QCEW.

**Watch out for.** Suppression will be heavy because one employer often dominates. NAICS 213 also covers support for other kinds of mining.

### IX-15. White non-college share

**What it shows.** Education and race together, which the two separate measures can't show.

**Formula.** White, non-Hispanic adults 25 and over without a bachelor's degree ÷ all adults 25 and over.

**Data.** Needs a new ACS table, C15002H. The method works for other groups too, so publish them side by side.

### IX-16. Religious adherence

**Formula.** Members of religious congregations ÷ population.

**Data.** 2020 U.S. Religion Census, by county.

**Watch out for.** It runs once every ten years and counts what congregations report, not what people believe. **Check the terms of use before publishing.** The download page doesn't state any.

### IX-17. Military community

**Formula.** Veterans as a share of adults, shown beside active-duty members as a share of people 16 and over.

**Data.** Veterans are stored. Active duty is in ACS table B23025, which we already use for unemployment. Check that the armed forces line is being saved.

---

## Considered, not recommended

| Idea | Why not |
|---|---|
| EIG Distressed Communities Index | License limits on the full data. IX-01 covers most of the same ground. |
| CDC Social Vulnerability Index | The latest data is from 2022, and it mixes poverty, race, age and housing into one number, which makes it hard to read beside election results. |
| Transfers split by program | BEA's table stops at 2022. |
| One "how will it vote" score | That is a forecast, so it belongs in the 2028 model with its uncertainty shown. |

## Suggested build order

1. **IX-01, IX-06 and the state half of IX-05.** Their inputs are stored, so they prove the shared scoring and map layer without a new data feed.
2. **IX-03 and IX-04.** One small file each.
3. **IX-02.** The first BEA county feed.
4. **IX-07 to IX-11.** Mostly formulas on stored data.
5. **BLS county data.** This unlocks the county half of IX-05, then IX-12 and IX-14.

## Before building any of them

- **Decide where they go.** Seventeen more buttons would bury the map. One "Indexes" layer with a menu, like the Census layer, would hold them all.
- **Handle Connecticut.** Census now reports nine planning regions there, while its votes are still reported by the eight old counties. Any index that joins the two needs a rule or a "Not comparable" state.
- **Handle Alaska.** It doesn't report votes by county, so the vote-based indexes won't cover it.
- **Check for overlap.** IX-01, IX-02 and IX-10 will probably move together. Measure that before presenting them as separate findings.

## Sources

Checked Dec 30, 2026.

- BEA: [discontinued or delayed statistics](https://bea.gov/data/discontinued-or-delayed-statistics), [discontinued tables](https://www.bea.gov/itable/discontinued-data-tables), [county GDP and personal income, 2024](https://www.bea.gov/news/2026/gross-domestic-product-county-and-personal-income-county-2024)
- EIG: [The Great Transfer-mation](https://eig.org/great-transfermation/), [what transfer data is left](https://agglomerations.eig.org/p/transfers-deficits-and-your-community), [Distressed Communities Index data](https://eig.org/download-dci-data/), [its 2025 method](https://eig.org/wp-content/uploads/2025/08/Distressed_Communities_Index_Methodology_2025.pdf), [its business license](https://eig.org/?p=20433)
- USDA: [Rural-Urban Continuum Codes](https://ers.usda.gov/data-products/rural-urban-continuum-codes), [County Typology Codes](https://ers.usda.gov/data-products/county-typology-codes/documentation)
- Census Bureau: [county population totals and components of change, 2020 to 2025](https://www.census.gov/data/tables/time-series/demo/popest/2020s-counties-total.html)
- BLS: [local unemployment FAQ](https://www.bls.gov/lau/laufaq.htm), [QCEW questions and answers](https://www.bls.gov/cew/questions-and-answers.htm)
- Federal Reserve: [San Francisco Fed, Tracking Labor Market Stress](https://www.frbsf.org/research-and-insights/publications/economic-letter/2025/08/tracking-labor-market-stress/), [Philadelphia Fed, State Coincident Indexes](https://www.philadelphiafed.org/surveys-and-data/regional-economic-analysis/state-coincident-indexes)
- Brookings: [county exposure to retaliatory tariffs](https://www.brookings.edu/articles/chinas-retaliatory-tariffs-will-hurt-trump-voting-counties-most)
- CDC: [Social Vulnerability Index data](https://www.atsdr.cdc.gov/place-health/php/svi/svi-data-documentation-download.html)
- U.S. Religion Census: [2020 data files](https://usreligioncensus.org/node/1639)

The ACS table numbers and NAICS codes in IX-09, IX-14, IX-15 and IX-17 are from general knowledge. Confirm them when writing a spec.
