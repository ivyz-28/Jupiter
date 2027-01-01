"""Store for pages, keyed by (session_id, page_id).

The ink is saved in a SQLite file (settings.pages_file) as it changes, and
read back the first time a page is opened. Recognition is kept in memory only:
it is worked out again from the ink. Each change is written to disk before
memory, so a failed write is never mistaken for saved ink.

All access goes through these functions, which are safe to call from the
event loop and from worker threads.
"""
from __future__ import annotations

import sqlite3
import threading
from dataclasses import dataclass, field

from app.core.config import settings
from app.models.schemas import PageDocument, RecognitionResult, Stroke


@dataclass
class _Page:
    document: PageDocument
    revision: int = 0                                               # bumped on every ink change
    result_cache: dict[str, RecognitionResult] = field(default_factory=dict)   # region id -> result


_lock = threading.RLock()
_pages: dict[tuple[str, str], _Page] = {}
_connection: sqlite3.Connection | None = None


def _db() -> sqlite3.Connection:
    """The open database. Only use it while holding `_lock`."""
    global _connection
    if _connection is None:
        settings.pages_file.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(settings.pages_file, check_same_thread=False)
        connection.execute("CREATE TABLE IF NOT EXISTS strokes (position INTEGER PRIMARY KEY, session_id TEXT, "
                           "page_id TEXT, stroke_id TEXT, stroke TEXT, UNIQUE (session_id, page_id, stroke_id))")
        _connection = connection
    return _connection


def _insert(db: sqlite3.Connection, session_id: str, page_id: str, strokes: list[Stroke]) -> None:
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


def get_page(session_id: str, page_id: str) -> PageDocument:
    """A copy of the page as it is now."""
    with _lock:
        return _page(session_id, page_id).document.model_copy(deep=True)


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


def replace_strokes(session_id: str, page_id: str, strokes: list[Stroke]) -> None:
    """Make the page's ink exactly `strokes` (used when a client re-syncs)."""
    with _lock:
        page = _page(session_id, page_id)
        unique = list({s.id: s for s in strokes}.values())
        if [s.id for s in unique] != [s.id for s in page.document.strokes]:
            with _db() as db:
                _delete_all(db, session_id, page_id)
                _insert(db, session_id, page_id, unique)
            page.document.strokes = unique
            page.revision += 1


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
