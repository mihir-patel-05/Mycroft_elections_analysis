"""Deciding whether a name on a ballot is the person who holds the seat."""

import re
import unicodedata
from difflib import SequenceMatcher

_SUFFIXES = {"JR", "SR", "II", "III", "IV"}
_SHORT_FORMS = {
    "BILL": "WILLIAM", "WILL": "WILLIAM", "BOB": "ROBERT", "BOBBY": "ROBERT", "DICK": "RICHARD", "RICK": "RICHARD",
    "TED": "EDWARD", "NED": "EDWARD", "JACK": "JOHN", "CHUCK": "CHARLES", "TONY": "ANTHONY", "PEGGY": "MARGARET",
    "HANK": "HENRY", "LIZ": "ELIZABETH", "BETSY": "ELIZABETH", "BETH": "ELIZABETH", "NICK": "DOMINIC",
}  # fmt: skip


def words(name: str) -> list[str]:
    """ "James T. (Jim) O'Neill, Jr." -> ["JAMES", "T", "JIM", "ONEILL"]."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().upper().replace("'", "")
    return [w for w in re.sub(r"[^A-Z ]", " ", plain).split() if w not in _SUFFIXES]


def _same_family(ballot: str, held: str) -> bool:
    return ballot == held or (min(len(ballot), len(held)) >= 5 and SequenceMatcher(None, ballot, held).ratio() >= 0.8)


def same_person(ballot_name: str | None, last: str, given: str) -> bool:
    """The last name matches, and so does a given name's first letter: "BOB CASEY" is Robert Casey, "DAN" isn't William.

    Allows for the misspellings in the files ("LLOYD DOGETT") and for a name added or dropped since ("MARY BONO" is
    Mary Bono Mack). It can't tell a parent from a child with the same first letter in the same seat.
    """
    ballot, family = words(ballot_name or ""), words(last)
    if not ballot or not family:
        return False
    whole = "".join(family)
    initials = {w[0] for w in words(given)} | {_SHORT_FORMS.get(w, w)[0] for w in words(given)}
    for i in range(1, len(ballot)):
        # "RON WYDEN", and the files' occasional "WYDEN RON".
        for first, family_name in ((ballot[:i], ballot[i:]), (ballot[i:], ballot[:i])):
            if any(w[0] in initials or _SHORT_FORMS.get(w, w)[0] in initials for w in first) and (
                _same_family("".join(family_name), whole) or any(_same_family(family_name[-1], w) for w in family)
            ):
                return True
    return False
