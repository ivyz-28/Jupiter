"""Pages on disk: store.reset() drops everything in memory, like a restart."""
import sqlite3

import pytest

from app.core.config import settings
from app.models.schemas import Notebook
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
    store.clear_page(S, P)
    assert after_restart() == []
    assert after_restart(page="page-2") == [s.id for s in b]       # other pages are untouched
    assert after_restart(session="someone-else") == []


def test_a_failed_save_raises_and_leaves_the_page_as_it_was():
    a, b = line_of_symbols("a", y=40), line_of_symbols("b", y=200)
    store.add_strokes(S, P, a)
    store._db().execute("PRAGMA query_only = ON")                  # stands in for a full disk
    for change in (lambda: store.add_strokes(S, P, b), lambda: store.remove_strokes(S, P, ["a-0"]), lambda: store.clear_page(S, P)):
        with pytest.raises(sqlite3.OperationalError):
            change()
        assert store.get_page(S, P).strokes == a
    assert after_restart() == [s.id for s in a]


def test_a_damaged_file_is_an_error_not_an_empty_page():
    settings.pages_file.write_bytes(b"this is not a database" * 100)
    with pytest.raises(sqlite3.DatabaseError):
        store.get_page(S, P)
    assert settings.pages_file.read_bytes().startswith(b"this is not")


def rows(file):
    db = sqlite3.connect(file)
    found = db.execute("SELECT * FROM strokes ORDER BY position").fetchall()
    db.close()
    return found


def file_from_before_notebooks(*pages):
    """A pages.db as version 0.2.0 wrote it."""
    db = sqlite3.connect(settings.pages_file)
    db.execute("CREATE TABLE strokes (position INTEGER PRIMARY KEY, session_id TEXT, "
               "page_id TEXT, stroke_id TEXT, stroke TEXT, UNIQUE (session_id, page_id, stroke_id))")
    for session, strokes in pages:
        db.executemany("INSERT INTO strokes (session_id, page_id, stroke_id, stroke) VALUES (?, ?, ?, ?)",
                       [(session, P, s.id, s.model_dump_json()) for s in strokes])
    db.commit()
    db.close()


def test_pages_from_before_notebooks_each_become_one():
    a, b = line_of_symbols("a", y=40), line_of_symbols("b", y=200)
    file_from_before_notebooks(("session-z", a), ("session-b", b))
    before = rows(settings.pages_file)
    assert store.notebooks() == [Notebook(id="session-b", name="Notebook 2", pages=1),
                                  Notebook(id="session-z", name="Notebook 1", pages=1)]
    assert store.get_page("session-z", P).strokes == a and store.get_page("session-b", P).strokes == b
    copy = settings.pages_file.with_name("pages.db.before-notebooks")
    assert rows(copy) == rows(settings.pages_file) == before
    store.save_notebook("session-z", "Physics")
    assert after_restart(session="session-z") == [s.id for s in a]
    assert [n.name for n in store.notebooks()] == ["Notebook 2", "Physics"]     # not converted twice


def test_a_conversion_that_fails_changes_nothing_and_can_be_tried_again():
    a = line_of_symbols("a", y=40)
    file_from_before_notebooks((S, a))
    copy = settings.pages_file.with_name("pages.db.before-notebooks")
    copy.mkdir()                                                               # the copy can't be made
    with pytest.raises(sqlite3.OperationalError):
        store.notebooks()
    copy.rmdir()
    assert [n.id for n in store.notebooks()] == [S]
    assert after_restart() == [s.id for s in a]


def test_notebooks_from_before_many_pages_get_one_page_each():
    a = line_of_symbols("a", y=40)
    file_from_before_notebooks((S, a))
    db = sqlite3.connect(settings.pages_file)
    db.execute("CREATE TABLE notebooks (position INTEGER PRIMARY KEY, id TEXT UNIQUE, name TEXT)")
    db.execute("INSERT INTO notebooks (id, name) VALUES (?, 'Physics')", (S,))
    db.execute("PRAGMA user_version = 1")
    db.commit()
    db.close()
    assert store.notebooks() == [Notebook(id=S, name="Physics", pages=1)]
    assert after_restart() == [s.id for s in a]
    assert rows(settings.pages_file.with_name("pages.db.before-pages")) == rows(settings.pages_file)


def test_ink_is_always_on_a_page_that_can_be_found():
    store.add_strokes("session-old-tab", P, line_of_symbols("a", y=40))           # no such notebook
    store.save_notebook("nb", "Physics")
    store.add_strokes("nb", "page-3", line_of_symbols("b", y=40))                 # a page added while offline
    store.add_strokes("nb", "page-2", line_of_symbols("c", y=40))
    assert [(n.id, n.pages) for n in store.notebooks()] == [("nb", 3), ("session-old-tab", 1)]


def test_a_conversion_that_stops_half_way_is_undone(monkeypatch):
    a = line_of_symbols("a", y=40)
    file_from_before_notebooks((S, a))

    class StopsHalfWay(sqlite3.Connection):
        def execute(self, sql, *args):
            if "user_version = " in sql:                                       # the last step
                raise sqlite3.OperationalError("disk full")
            return super().execute(sql, *args)

    connect = sqlite3.connect
    with monkeypatch.context() as patch:
        patch.setattr(sqlite3, "connect", lambda *args, **kwargs: connect(*args, factory=StopsHalfWay, **kwargs))
        with pytest.raises(sqlite3.OperationalError):
            store.notebooks()
    assert [n.id for n in store.notebooks()] == [S]
    assert after_restart() == [s.id for s in a]


def test_ink_an_older_version_adds_after_the_move_is_listed():
    store.save_notebook("nb", "Physics")
    store.add_strokes("nb", P, line_of_symbols("a", y=40))                     # which must not reset the name
    store.reset()
    db = sqlite3.connect(settings.pages_file)
    db.execute("INSERT INTO strokes (session_id, page_id, stroke_id, stroke) VALUES ('session-new', ?, 'b-0', ?)",
               (P, line_of_symbols("b", y=40)[0].model_dump_json()))
    db.commit()
    db.close()
    assert [(n.id, n.name) for n in store.notebooks()] == [("session-new", "Untitled Notes"), ("nb", "Physics")]


def test_new_ink_takes_back_what_was_deleted_also_after_a_restart():
    a, b = line_of_symbols("a", y=40), line_of_symbols("b", y=200)
    store.save_notebook("nb", "Physics")
    store.add_strokes("nb", "page-2", a)
    store.add_strokes("nb", "page-3", a)
    for page in (1, 2, 0):
        assert store.set_deleted("nb", page, True)
    store.reset()
    store.add_strokes("nb", "page-2", a)                                        # a repeat is not new ink
    store.remove_strokes("nb", "page-2", ["a-0"])
    [notebook] = store.notebooks()
    assert (notebook.deleted, notebook.deleted_pages) == (True, [1, 2])
    store.add_strokes("nb", "page-2", b)
    [notebook] = store.notebooks()
    assert (notebook.deleted, notebook.deleted_pages) == (False, [1])
