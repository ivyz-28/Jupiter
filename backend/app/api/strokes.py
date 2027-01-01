"""REST access to a page's ink. The live WebSocket (ws.py) is what the app
normally uses; these endpoints do the same things one request at a time.

Those that change ink are `async` because telling the open tabs has to happen on
the event loop."""
from fastapi import APIRouter, Response

from app.api.deps import check_ids
from app.models.schemas import PageDocument, StrokeBatch, StrokeChange, StrokeIds
from app.services import live, store

router = APIRouter(prefix="/api/strokes", tags=["strokes"])


@router.post("/ingest", response_model=PageDocument)
async def ingest_strokes(batch: StrokeBatch) -> PageDocument:
    check_ids(batch.session_id, batch.page_id)
    live.channel(batch.session_id, batch.page_id).add(batch.strokes)
    return store.get_page(batch.session_id, batch.page_id)


@router.get("/{session_id}/{page_id}", response_model=PageDocument)
def get_page(session_id: str, page_id: str) -> PageDocument:
    check_ids(session_id, page_id)
    return store.get_page(session_id, page_id)


@router.post("/{session_id}/{page_id}/remove", response_model=PageDocument)
async def remove_strokes(session_id: str, page_id: str, body: StrokeIds) -> PageDocument:
    check_ids(session_id, page_id)
    live.channel(session_id, page_id).remove(body.stroke_ids)
    return store.get_page(session_id, page_id)


@router.post("/{session_id}/{page_id}/changes", status_code=204, response_class=Response)
async def make_changes(session_id: str, page_id: str, changes: list[StrokeChange]) -> None:
    """Changes the app couldn't send over the page's own WebSocket, oldest first."""
    check_ids(session_id, page_id)
    channel = live.channel(session_id, page_id)
    for change in changes:
        if change.type == "add":
            channel.add(change.strokes, change.op)
        else:
            channel.remove(change.stroke_ids, change.op)


@router.delete("/{session_id}/{page_id}", response_model=PageDocument)
async def clear_page(session_id: str, page_id: str) -> PageDocument:
    check_ids(session_id, page_id)
    ids = [stroke.id for stroke in store.get_page(session_id, page_id).strokes]
    live.channel(session_id, page_id).remove(ids)
    return store.get_page(session_id, page_id)
