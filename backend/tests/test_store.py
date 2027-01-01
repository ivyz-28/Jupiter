"""Pages on disk: store.reset() drops everything in memory, like a restart."""
import sqlite3

import pytest

from app.core.config import settings
from app.services import store

from .conftest import line_of_symbols

S, P = "session-abc", "page-1"


def after_restart(page=P, session=S):
    store.reset()
    return [s.id for s in store.get_page(session, page).strokes]


def test_every_kind_of_change_survives_a_restart():
    a, b = line_of_symbols("a", y=40), line_of_symbols("b", y=200)
    store.add_strokes(S, P, a)
    store.add_strokes(S, "page-2", b)
    assert after_restart() == [s.id for s in a]
    assert store.get_page(S, P).strokes == a                       # points, colour and width too
    store.remove_strokes(S, P, ["a-1", "nope"])
    assert after_restart() == ["a-0", "a-2", "a-3"]
    store.add_strokes(S, P, [a[1]])                                # undo of an erase
    assert after_restart() == ["a-0", "a-2", "a-3", "a-1"]
    store.replace_strokes(S, P, b + a[:1])
    assert after_restart() == ["b-0", "b-1", "b-2", "b-3", "a-0"]
    store.clear_page(S, P)
    assert after_restart() == []
    assert after_restart(page="page-2") == [s.id for s in b]       # other pages are untouched
    assert after_restart(session="someone-else") == []


def test_a_failed_save_raises_and_leaves_the_page_as_it_was():
    a, b = line_of_symbols("a", y=40), line_of_symbols("b", y=200)
    store.add_strokes(S, P, a)
    store._db().execute("PRAGMA query_only = ON")                  # stands in for a full disk
    for change in (lambda: store.add_strokes(S, P, b), lambda: store.replace_strokes(S, P, b),
                   lambda: store.remove_strokes(S, P, ["a-0"]), lambda: store.clear_page(S, P)):
        with pytest.raises(sqlite3.OperationalError):
            change()
        assert store.get_page(S, P).strokes == a
    assert after_restart() == [s.id for s in a]


def test_a_damaged_file_is_an_error_not_an_empty_page():
    settings.pages_file.write_bytes(b"this is not a database" * 100)
    with pytest.raises(sqlite3.DatabaseError):
        store.get_page(S, P)
    assert settings.pages_file.read_bytes().startswith(b"this is not")
