"""Store for notebooks and their pages.

A page is keyed by (session_id, page_id). The session id is the notebook's id:
each browser had one session before there were notebooks, and those became the
first notebooks. A notebook's pages are page-1, page-2 and so on.

Deleting a page or a notebook only marks it: its ink stays in the file, other
pages keep their numbers, and new ink on it takes it back, so that what an
offline device still has to send never ends up out of sight.

The ink is saved in a SQLite file (settings.pages_file) as it changes, and
read back the first time a page is opened. Recognition is kept in memory only:
it is worked out again from the ink. Each change is written to disk before
memory, so a failed write is never mistaken for saved ink.

All access goes through these functions, which are safe to call from the
event loop and from worker threads.
"""
from __future__ import annotations

import re
import sqlite3
import threading
from contextlib import closing
from dataclasses import dataclass, field

from app.core.config import settings
from app.models.schemas import Notebook, PageDocument, RecognitionResult, Stroke


@dataclass
class _Page:
    document: PageDocument
    revision: int = 0                                               # bumped on every ink change
    result_cache: dict[str, RecognitionResult] = field(default_factory=dict)   # region id -> result


_lock = threading.RLock()
_pages: dict[tuple[str, str], _Page] = {}
_connection: sqlite3.Connection | None = None


def _keep_copy(db: sqlite3.Connection, suffix: str) -> None:
    file = settings.pages_file
    with closing(sqlite3.connect(file.with_name(f"{file.name}.{suffix}"))) as copy:
        db.backup(copy)


def _add_notebooks(db: sqlite3.Connection) -> None:
    """Move a file from before there were notebooks to one with them, keeping a copy of it."""
    sessions = [row[0] for row in db.execute("SELECT session_id FROM strokes GROUP BY session_id ORDER BY MIN(position)")]
    if sessions:
        _keep_copy(db, "before-notebooks")
    with db:
        db.execute("BEGIN")
        db.execute("CREATE TABLE notebooks (position INTEGER PRIMARY KEY, id TEXT UNIQUE, name TEXT, "
                   "pages INTEGER NOT NULL DEFAULT 1)")
        db.executemany("INSERT INTO notebooks (id, name) VALUES (?, ?)",
                       [(session, f"Notebook {number}") for number, session in enumerate(sessions, start=1)])
        db.execute("PRAGMA user_version = 2")


def _add_page_counts(db: sqlite3.Connection) -> None:
    """Move a file whose notebooks have one page each to one where they can have more."""
    _keep_copy(db, "before-pages")
    with db:
        db.execute("BEGIN")
        db.execute("ALTER TABLE notebooks ADD COLUMN pages INTEGER NOT NULL DEFAULT 1")
        db.execute("PRAGMA user_version = 2")


def _db() -> sqlite3.Connection:
    """The open database. Only use it while holding `_lock`."""
    global _connection
    if _connection is None:
        settings.pages_file.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(settings.pages_file, check_same_thread=False)
        connection.execute("CREATE TABLE IF NOT EXISTS strokes (position INTEGER PRIMARY KEY, session_id TEXT, "
                           "page_id TEXT, stroke_id TEXT, stroke TEXT, UNIQUE (session_id, page_id, stroke_id))")
        # page 0 is the whole notebook. An older version doesn't know this table, and shows everything.
        connection.execute("CREATE TABLE IF NOT EXISTS deleted (notebook_id TEXT, page INTEGER, UNIQUE (notebook_id, page))")
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version == 0:
            _add_notebooks(connection)
        elif version == 1:
            _add_page_counts(connection)
        with connection:
            # Ink from an older version that was run again after the move has no notebook yet.
            connection.execute("INSERT OR IGNORE INTO notebooks (id, name) SELECT session_id, 'Untitled Notes' "
                               "FROM strokes GROUP BY session_id ORDER BY MIN(position)")
        _connection = connection
    return _connection


def _insert(db: sqlite3.Connection, session_id: str, page_id: str, strokes: list[Stroke]) -> None:
    # Ink must be findable, also from a tab from before notebooks or for a page added while offline.
    found = re.fullmatch(r"page-(\d{1,4})", page_id)
    number = max(int(found[1]), 1) if found else 1
    db.execute("INSERT INTO notebooks (id, name, pages) VALUES (?, 'Untitled Notes', ?) "
               "ON CONFLICT (id) DO UPDATE SET pages = MAX(pages, excluded.pages)",
               (session_id, number))
    db.execute("DELETE FROM deleted WHERE notebook_id = ? AND page IN (0, ?)", (session_id, number))
    db.executemany("INSERT OR REPLACE INTO strokes (session_id, page_id, stroke_id, stroke) VALUES (?, ?, ?, ?)",
                   [(session_id, page_id, s.id, s.model_dump_json()) for s in strokes])


def _delete_all(db: sqlite3.Connection, session_id: str, page_id: str) -> None:
    db.execute("DELETE FROM strokes WHERE session_id = ? AND page_id = ?", (session_id, page_id))


def _page(session_id: str, page_id: str) -> _Page:
    key = (session_id, page_id)
    if key not in _pages:
        rows = _db().execute("SELECT stroke FROM strokes WHERE session_id = ? AND page_id = ? ORDER BY position", key)
        strokes = [Stroke.model_validate_json(row[0]) for row in rows]
        _pages[key] = _Page(PageDocument(page_id=page_id, session_id=session_id, strokes=strokes))
    return _pages[key]


def notebooks() -> list[Notebook]:
    """Newest first, with the deleted ones."""
    with _lock:
        gone: dict[str, list[int]] = {}
        for notebook_id, page in _db().execute("SELECT notebook_id, page FROM deleted ORDER BY page"):
            gone.setdefault(notebook_id, []).append(page)
        return [Notebook(id=row[0], name=row[1], pages=row[2], deleted=0 in gone.get(row[0], []),
                         deleted_pages=[page for page in gone.get(row[0], []) if page > 0])
                for row in _db().execute("SELECT id, name, pages FROM notebooks ORDER BY position DESC")]


def save_notebook(notebook_id: str, name: str) -> None:
    """Create the notebook, or rename it if it exists."""
    with _lock, _db() as db:
        db.execute("INSERT INTO notebooks (id, name) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name",
                   (notebook_id, name))


def extend_notebook(notebook_id: str, pages: int) -> None:
    """Make sure the notebook has at least this many pages."""
    with _lock, _db() as db:
        db.execute("UPDATE notebooks SET pages = MAX(pages, ?) WHERE id = ?", (pages, notebook_id))


def set_deleted(notebook_id: str, page: int, deleted: bool) -> bool:
    """Delete a page (or the notebook, page 0) or take it back. False if it doesn't exist or is the only page left."""
    with _lock, _db() as db:
        if not deleted:
            db.execute("DELETE FROM deleted WHERE notebook_id = ? AND page = ?", (notebook_id, page))
            return True
        found = next((notebook for notebook in notebooks() if notebook.id == notebook_id), None)
        if found is None or page > found.pages:
            return False
        if page > 0 and len({*found.deleted_pages, page}) >= found.pages:
            return False
        db.execute("INSERT OR IGNORE INTO deleted VALUES (?, ?)", (notebook_id, page))
        return True


def get_page(session_id: str, page_id: str) -> PageDocument:
    """The page as it is now. Its lists are copies; what is in them is never changed in place."""
    with _lock:
        page = _page(session_id, page_id).document
        return page.model_copy(update={"strokes": list(page.strokes), "regions": list(page.regions), "results": list(page.results)})


def snapshot(session_id: str, page_id: str) -> tuple[list[Stroke], int]:
    """(strokes, revision) for a recognition run. Strokes are never mutated in
    place, so sharing the objects with the worker thread is safe."""
    with _lock:
        page = _page(session_id, page_id)
        return list(page.document.strokes), page.revision


def revision(session_id: str, page_id: str) -> int:
    with _lock:
        return _page(session_id, page_id).revision


def add_strokes(session_id: str, page_id: str, strokes: list[Stroke]) -> int:
    """Adds strokes (ignoring ids already present). Returns how many were new."""
    with _lock:
        page = _page(session_id, page_id)
        known = {s.id for s in page.document.strokes}
        fresh = [s for s in strokes if s.id not in known]
        if fresh:
            with _db() as db:
                _insert(db, session_id, page_id, fresh)
            page.document.strokes.extend(fresh)
            page.revision += 1
        return len(fresh)


def remove_strokes(session_id: str, page_id: str, stroke_ids: list[str]) -> int:
    with _lock:
        page = _page(session_id, page_id)
        doomed = set(stroke_ids)
        kept = [s for s in page.document.strokes if s.id not in doomed]
        removed = len(page.document.strokes) - len(kept)
        if removed:
            with _db() as db:
                db.executemany("DELETE FROM strokes WHERE session_id = ? AND page_id = ? AND stroke_id = ?",
                               [(session_id, page_id, stroke_id) for stroke_id in doomed])
            page.document.strokes = kept
            page.revision += 1
        return removed


def clear_page(session_id: str, page_id: str) -> None:
    with _lock:
        page = _page(session_id, page_id)
        with _db() as db:
            _delete_all(db, session_id, page_id)
        page.document = PageDocument(page_id=page_id, session_id=session_id)
        page.result_cache.clear()
        page.revision += 1


def cached_results(session_id: str, page_id: str) -> dict[str, RecognitionResult]:
    with _lock:
        return dict(_page(session_id, page_id).result_cache)


def save_recognition(session_id: str, page_id: str, at_revision: int, regions, results) -> bool:
    """Stores a recognition run. Results are always cached (they are valid for
    the ink they were computed from); the page's visible regions/results are
    only replaced if the ink hasn't changed since the run started. Returns
    whether the run is still current."""
    with _lock:
        page = _page(session_id, page_id)
        page.result_cache = {r.region_id: r for r in results}
        current = page.revision == at_revision
        if current:
            page.document.regions = list(regions)
            page.document.results = list(results)
        return current


def reset() -> None:
    """Forget what is in memory and close the file, like a restart (tests)."""
    global _connection
    with _lock:
        _pages.clear()
        if _connection is not None:
            _connection.close()
            _connection = None
