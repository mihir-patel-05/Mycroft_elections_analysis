"""Whether a House district is the same place in two elections.

A port of `sameLines` in backend/src/features/history/redistricting.ts, whose comments say why each state is listed.
A test checks that the two agree. New lines for 2028 aren't in either file: add them to both (issue #162).
"""

REDREW_FOR_2026 = ("AL", "CA", "FL", "LA", "MO", "NC", "OH", "TN", "TX", "UT")
NEW_LINES: tuple[tuple[int, tuple[str, ...] | None], ...] = (
    (2004, ("ME", "PA", "TX")),
    (2006, ("GA", "TX")),
    (2012, None),
    (2016, ("FL", "NC", "VA")),
    (2018, ("PA",)),
    (2020, ("NC",)),
    (2022, None),
    (2024, ("AL", "GA", "LA", "NC", "NY")),
    (2026, REDREW_FOR_2026),
)
"""The first general election on new lines, and the states that had them. None is every state, after a census."""
LINES_CHECKED_FROM = 2002


def same_lines(state: str, start: int, end: int, at_large: bool = False) -> bool:
    """True only when we can vouch for it. One at-large seat both times is the whole state, so it never changes."""
    if at_large or start == end:
        return True
    first, last = sorted((start, end))
    if first < LINES_CHECKED_FROM:
        return False
    return not any(first < year <= last and (states is None or state in states) for year, states in NEW_LINES)
