"""Choose the lean's settings: `uv run python -m whitehall.lean.tune`.

Each election from 1984 to 2012 is predicted from earlier ones. 2016, 2020 and 2024 are held out, so they are dropped
before anything is computed, and this file never scores them.
"""

from dataclasses import replace
from itertools import product

import numpy as np
import polars as pl

from whitehall.common.places import CENSUS_DIVISIONS, DIVISION_OF, STATES
from whitehall.common.results import results_from_files
from whitehall.lean.districts import average_offset, load_districts, offsets_by_year
from whitehall.lean.history import History, read_history
from whitehall.lean.home_state import HomeEffect, effects_from, home_state_effect, home_state_effects
from whitehall.lean.model import DEFAULT, LeanSettings, lean_errors, state_leans, state_sds

LAST_TUNING_YEAR = 2012
FIRST_TARGET = 1984  # two elections before it, so an average has something to average
FIRST_SD_TARGET = 1992  # three past errors before it

SAME_AS_LAST = replace(DEFAULT, elections=1, home_effect=HomeEffect.NONE)


def typical_miss(errors: np.ndarray) -> float:
    return float(np.sqrt((errors**2).mean()))


def average_errors(history: History, settings: LeanSettings) -> np.ndarray:
    targets = np.array(history.years[1:]) >= FIRST_TARGET
    return lean_errors(history, settings)[targets]


def pulled_errors(history: History, settings: LeanSettings, share: float, toward_division: bool) -> np.ndarray:
    """The misses if each lean were pulled `share` of the way to the nation (0) or to its census division."""
    member = np.array([[DIVISION_OF[s] == d for d in CENSUS_DIVISIONS] for s in STATES], dtype=float)
    to_mean = member @ (member / member.sum(axis=0)).T
    rows = []
    for year, actual in zip(history.years, history.relative, strict=True):
        if year >= FIRST_TARGET:
            lean = state_leans(history.before(year), settings)
            goal = to_mean @ lean if toward_division else 0.0
            rows.append(actual - ((1 - share) * lean + share * goal))
    return np.array(rows)


def near_home_errors(history: History, settings: LeanSettings) -> np.ndarray:
    """The misses in states a nominee came from in the election or the two before it.

    Here the target's own nominees get their effect back, as the forecast gives it, so this scores the effect itself.
    """
    misses = []
    for i, year in enumerate(history.years):
        if year >= FIRST_TARGET:
            past = history.before(year)
            effects, _ = effects_from(past, settings.home_effect)
            miss = history.relative[i] - state_leans(past, settings) - effects * history.home[i]
            misses.extend(miss[(history.home[i - 2 : i + 1] != 0).any(axis=0)])
    return np.array(misses)


def sd_fit(history: History, settings: LeanSettings) -> tuple[float, float]:
    """(average log score of a normal curve, higher is better; share of results inside the 80% range)."""
    scores, inside = [], []
    for year, actual in zip(history.years, history.relative, strict=True):
        if year >= FIRST_SD_TARGET:
            past = history.before(year)
            sd = state_sds(past, settings)
            z = (actual - state_leans(past, settings)) / sd
            scores.append(-np.log(sd) - z**2 / 2)
            inside.append(np.abs(z) < 1.2816)
    return float(np.mean(scores)), float(np.mean(inside))


def district_offset_errors(offsets: dict[str, dict[int, float]], settings: LeanSettings) -> tuple[float, float]:
    """(how far the gap to the state moves from its average, the usual size of the gap)."""
    misses, sizes = [], []
    for by_year in offsets.values():
        for year, gap in by_year.items():
            sizes.append(gap)
            earlier = {y: g for y, g in by_year.items() if y < year}
            if past := average_offset(earlier, settings.elections, settings.decay):
                misses.append(gap - past.mean)
    return typical_miss(np.array(misses)), typical_miss(np.array(sizes))


def main() -> None:
    results = results_from_files().filter(pl.col("year") <= LAST_TUNING_YEAR)
    history = read_history(results, LAST_TUNING_YEAR + 1)

    print(f"Typical miss, {FIRST_TARGET} to {LAST_TUNING_YEAR}, points\n")
    print(f"{typical_miss(average_errors(history, SAME_AS_LAST)):6.3f}  same as last election (the simple rival)")
    print("\nThe home-state effect taken out of past margins, with the chosen average")
    print("   all   near home   gain on none, in squared miss per election (standard error)")
    none = average_errors(history, replace(DEFAULT, home_effect=HomeEffect.NONE))
    for form in HomeEffect:
        tried = replace(DEFAULT, home_effect=form)
        errors = average_errors(history, tried)
        gain = (none**2 - errors**2).mean(axis=1)
        noise = gain.std(ddof=1) / len(gain) ** 0.5
        near = typical_miss(near_home_errors(history, tried))
        print(f"{typical_miss(errors):6.3f}  {near:6.3f}   {gain.mean():+.2f} ({noise:.2f})  {form}")

    for form in (HomeEffect.NONE, HomeEffect.FLAT, HomeEffect.SIZE):
        print(f"\nHome-state effect: {form}")
        print(f"{typical_miss(average_errors(history, replace(SAME_AS_LAST, home_effect=form))):6.3f}  last one")
        for elections, decay in product((2, 3, 4), (0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 1.0)):
            tried = replace(DEFAULT, elections=elections, decay=decay, home_effect=form)
            print(
                f"{typical_miss(average_errors(history, tried)):6.3f}  last {elections}, each worth {decay} of the next"
            )

    print("\nThe chosen average, pulled part of the way")
    for toward_division, share in product((False, True), (0.05, 0.1, 0.2)):
        miss = typical_miss(pulled_errors(history, DEFAULT, share, toward_division))
        print(f"{miss:6.3f}  {share:.0%} toward {'its census division' if toward_division else 'the nation'}")

    print(f"\nError size, {FIRST_SD_TARGET} to {LAST_TUNING_YEAR}: log score (higher is better), share inside 80%")
    for recent, prior in product((2, 3, 4, 99), (2.0, 4.0, 8.0, 1e9)):
        score, inside = sd_fit(history, replace(DEFAULT, error_elections=recent, error_prior=prior))
        blend = "one size for all" if prior == 1e9 else f"all-state error counts as {prior:.0f}"
        print(f"{score:7.3f} {inside:5.0%}  last {recent} elections, {blend}")

    print("\nHome-state effect (standard error), measured on 1976 to 2012")
    for form in (HomeEffect.FLAT, HomeEffect.SIZE, HomeEffect.SHRUNK):
        effects = home_state_effects(results, LAST_TUNING_YEAR + 1, form)
        shown = {"average": home_state_effect(results, LAST_TUNING_YEAR + 1, form), **effects}
        some = ("average", "CA", "TX", "IL", "MA", "AZ", "DE")
        print(f"{form:>7}: " + ", ".join(f"{s} {shown[s][0]:.1f} ({shown[s][1]:.1f})" for s in some))
    moved, size = district_offset_errors(offsets_by_year(load_districts(), LAST_TUNING_YEAR + 1), DEFAULT)
    print(f"District gap to its state: moves {moved:.2f} from its average, usual size {size:.2f}")


if __name__ == "__main__":
    main()
