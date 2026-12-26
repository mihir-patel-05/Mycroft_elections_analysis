"""The databases the db tests write to. The same rule as backend/src/utils/test-database.ts: on this machine, with a
name that says it is for tests, so a wrong value in a shell can't reach a real one.

    MODELS_TEST_DATABASE_URL         every migration applied, past results loaded (npm run import:past-results)
    MODELS_TEST_POLLS_DATABASE_URL   every polls migration applied
"""

import os
import re
from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlsplit

import psycopg
import pytest

MAIN = "MODELS_TEST_DATABASE_URL"
POLLS = "MODELS_TEST_POLLS_DATABASE_URL"


def database_url(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        pytest.skip(f"{name} is not set")
    url = urlsplit(value)
    if (
        url.hostname not in {"localhost", "127.0.0.1", "::1"}
        or url.query
        or not re.fullmatch(r"/(ci_\w+|\w+_(test|main|polls))", url.path)
    ):
        pytest.fail(f"{name} is not a local test database")
    return value


@contextmanager
def rolled_back(name: str) -> Iterator[psycopg.Connection]:
    """A connection whose changes are never kept."""
    with psycopg.connect(database_url(name)) as conn:
        try:
            yield conn
        finally:
            conn.rollback()
