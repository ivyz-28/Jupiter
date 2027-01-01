"""In-memory store for pages, keyed by (session_id, page_id).

The browser keeps its own copy of the ink and re-sends it when it reconnects,
so a backend restart doesn't lose the page that is open. Nothing is written
to disk; swap this module for a database when notes need to outlive both.

All access goes through these functions, which are safe to call from the
event loop and from worker threads.
"""
from __future__ import annotations

import threading
from dataclasses import dataclass, field

from app.models.schemas import PageDocument, RecognitionResult, Stroke


@dataclass
class _Page:
    document: PageDocument
    revision: int = 0                                               # bumped on every ink change
    result_cache: dict[str, RecognitionResult] = field(default_factory=dict)   # region id -> result


_lock = threading.RLock()
_pages: dict[tuple[str, str], _Page] = {}


def _page(session_id: str, page_id: str) -> _Page:
    key = (session_id, page_id)
    if key not in _pages:
        _pages[key] = _Page(PageDocument(page_id=page_id, session_id=session_id))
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
            page.document.strokes = kept
            page.revision += 1
        return removed


def replace_strokes(session_id: str, page_id: str, strokes: list[Stroke]) -> None:
    """Make the page's ink exactly `strokes` (used when a client re-syncs)."""
    with _lock:
        page = _page(session_id, page_id)
        unique = list({s.id: s for s in strokes}.values())
        if [s.id for s in unique] != [s.id for s in page.document.strokes]:
            page.document.strokes = unique
            page.revision += 1


def clear_page(session_id: str, page_id: str) -> None:
    with _lock:
        page = _page(session_id, page_id)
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
    """Forget everything (tests)."""
    with _lock:
        _pages.clear()
