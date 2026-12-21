# Plan: The 2028 view

## How

- **The view** is a pure function of the address (`viewOf` in `shell/tabs.ts`). The app bar, tab strip, status line and
  find box all read it, so they can't disagree. The switch is two links in a labelled `nav`.
- **Tabs:** the hub's address starts every other 2028 address, so its tab matches exactly.
- **Routes:** added to `WHITEHALL_ROUTES`, lazy. Without the flag the list is empty and the addresses are "not found".
- **`hub2028/`:** `calendar.ts` holds the dates and their sources; `field.ts` groups the field; `primaryPolls.ts` is the
  polls client; `feeds.ts` words the status line; `soon.ts` lists the screens that wait. The rest are panels.
- **Reads:** `GET /api/v1/field/2028` through `useField()`, and `GET /api/polls/primaries`. The status line shares both.
- **Senate seats** come from `seats2028.ts`, which spec 018 fills in.

## Constitution check

| Rule | How it is met |
|---|---|
| I Nonpartisan | Same groups, order and wording for each party, side by side; people stay in the API's order, by last name |
| II Numbers from code | The countdown is computed; everything else is a stored or cited value |
| III Market prices are not forecasts | No prices in this view |
| IV Missing is not zero | "Not set yet", "Date not known", "Nobody is on this list yet", and separate words for off, not synced and failed |
| V Source and time | Each date, count and poll links to its source; reads show when they were read |
| VII Privacy | Nothing the visitor does is sent; the polls' place is only in the link |
| VIII Mock data | Test fixtures are named MOCK and never ship |
| Feature flags | `VITE_FEATURE_2028`, already in the Dockerfile |
| Accessibility | Links and native controls, party shape as well as colour, 40px targets on a phone |

## Risks

- **The calendar goes stale.** It is a file, checked on the date it shows. The parties' and states' dates need another
  look in 2027.
