"""REST access to a page's ink. The live WebSocket (ws.py) is what the app
normally uses; these endpoints do the same things one request at a time.

Those that change ink are `async` because telling the open tabs has to happen on
the event loop."""
from fastapi import APIRouter

from app.api.deps import check_ids
from app.models.schemas import PageDocument, StrokeBatch, StrokeIds
from app.services import live, store

router = APIRouter(prefix="/api/strokes", tags=["strokes"])


@router.post("/ingest", response_model=PageDocument)
async def ingest_strokes(batch: StrokeBatch) -> PageDocument:
    check_ids(batch.session_id, batch.page_id)
    store.add_strokes(batch.session_id, batch.page_id, batch.strokes)
    live.channel(batch.session_id, batch.page_id).changed(
        {"type": "add", "strokes": [s.model_dump(mode="json") for s in batch.strokes]})
    return store.get_page(batch.session_id, batch.page_id)


@router.get("/{session_id}/{page_id}", response_model=PageDocument)
def get_page(session_id: str, page_id: str) -> PageDocument:
    check_ids(session_id, page_id)
    return store.get_page(session_id, page_id)


@router.post("/{session_id}/{page_id}/remove", response_model=PageDocument)
async def remove_strokes(session_id: str, page_id: str, body: StrokeIds) -> PageDocument:
    check_ids(session_id, page_id)
    store.remove_strokes(session_id, page_id, body.stroke_ids)
    live.channel(session_id, page_id).changed({"type": "remove", "stroke_ids": body.stroke_ids})
    return store.get_page(session_id, page_id)


@router.delete("/{session_id}/{page_id}", response_model=PageDocument)
async def clear_page(session_id: str, page_id: str) -> PageDocument:
    check_ids(session_id, page_id)
    ids = [stroke.id for stroke in store.get_page(session_id, page_id).strokes]
    store.clear_page(session_id, page_id)
    live.channel(session_id, page_id).changed({"type": "remove", "stroke_ids": ids})
    return store.get_page(session_id, page_id)
