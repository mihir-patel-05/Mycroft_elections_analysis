"""The places a presidential election is decided in, and their electoral votes.

56 units: 50 states and DC (Maine and Nebraska statewide are worth 2 each), and the five Maine and Nebraska districts.
Ids follow the database: "PA", "ME-02". Electoral votes are the 2020 census apportionment, used in 2024 and 2028; they
match CODE/src/features/simulator/electoralVotes.ts, which a test checks.
"""

STATE_ELECTORAL_VOTES: dict[str, int] = {
    "AL": 9, "AK": 3, "AZ": 11, "AR": 6, "CA": 54, "CO": 10, "CT": 7, "DE": 3, "DC": 3, "FL": 30,
    "GA": 16, "HI": 4, "ID": 4, "IL": 19, "IN": 11, "IA": 6, "KS": 6, "KY": 8, "LA": 8, "ME": 4,
    "MD": 10, "MA": 11, "MI": 15, "MN": 10, "MS": 6, "MO": 10, "MT": 4, "NE": 5, "NV": 6, "NH": 4,
    "NJ": 14, "NM": 5, "NY": 28, "NC": 16, "ND": 3, "OH": 17, "OK": 7, "OR": 8, "PA": 19, "RI": 4,
    "SC": 9, "SD": 3, "TN": 11, "TX": 40, "UT": 6, "VT": 3, "VA": 13, "WA": 12, "WV": 4, "WI": 10,
    "WY": 3,
}  # fmt: skip
SPLIT_DISTRICTS: dict[str, tuple[str, ...]] = {"ME": ("ME-01", "ME-02"), "NE": ("NE-01", "NE-02", "NE-03")}

STATES: tuple[str, ...] = tuple(sorted(STATE_ELECTORAL_VOTES))
DISTRICTS: tuple[str, ...] = tuple(d for ds in SPLIT_DISTRICTS.values() for d in ds)
UNITS: tuple[str, ...] = STATES + DISTRICTS
"""Every array over places uses this order, unless it says otherwise."""

ELECTORAL_VOTES: dict[str, int] = {
    **{s: v - len(SPLIT_DISTRICTS.get(s, ())) for s, v in STATE_ELECTORAL_VOTES.items()},
    **dict.fromkeys(DISTRICTS, 1),
}
TOTAL_ELECTORAL_VOTES = 538
VOTES_TO_WIN = 270

CENSUS_DIVISIONS: dict[str, tuple[str, ...]] = {
    "new_england": ("CT", "MA", "ME", "NH", "RI", "VT"),
    "middle_atlantic": ("NJ", "NY", "PA"),
    "east_north_central": ("IL", "IN", "MI", "OH", "WI"),
    "west_north_central": ("IA", "KS", "MN", "MO", "ND", "NE", "SD"),
    "south_atlantic": ("DC", "DE", "FL", "GA", "MD", "NC", "SC", "VA", "WV"),
    "east_south_central": ("AL", "KY", "MS", "TN"),
    "west_south_central": ("AR", "LA", "OK", "TX"),
    "mountain": ("AZ", "CO", "ID", "MT", "NM", "NV", "UT", "WY"),
    "pacific": ("AK", "CA", "HI", "OR", "WA"),
}
DIVISION_OF: dict[str, str] = {s: name for name, states in CENSUS_DIVISIONS.items() for s in states}


def state_of(place: str) -> str:
    """ "ME-02" -> "ME", "PA" -> "PA"."""
    return place[:2]
