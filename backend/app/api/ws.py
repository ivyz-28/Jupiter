"""The live connection for one page.

Client -> server (JSON):
  {"type": "add",    "strokes": [...]}     new strokes (ones already on the page are ignored)
  {"type": "remove", "stroke_ids": [...]}  erased strokes
  {"type": "clear"}                        erase the ink sent on this connection (older tabs)
  {"type": "recognize"}                    run recognition now

Server -> client:
  {"type": "saved", "op": "..."}                                the change sent with this "op" is on disk
  {"type": "status", "engine": {...}}                           on connect
  {"type": "recognizing"}                                       a run has started
  {"type": "recognition", "regions": [...], "results": [...]}   a run has finished
  {"type": "error", "message": "..."}

A client never sends its whole page to replace the saved one: it may be out of
date. After ink changes the server waits for a short pause in the writing and then
runs recognition by itself; "recognize" skips the wait.
"""
from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

from app.core.config import settings
from app.models.schemas import Stroke, validate_id
from app.services import live, store
from app.services.recognition import engine_status

router = APIRouter(tags=["ws"])
_strokes = TypeAdapter(list[Stroke])
_ids = TypeAdapter(list[str])


@router.websocket("/ws/{session_id}/{page_id}")
async def page_socket(websocket: WebSocket, session_id: str, page_id: str):
    try:
        validate_id(session_id)
        validate_id(page_id)
    except ValueError:
        await websocket.close(code=1008)
        return
    await websocket.accept()
    channel = live.channel(session_id, page_id)
    channel.sockets.add(websocket)
    debounce = settings.recognition_debounce_seconds
    sent: set[str] = set()                          # ids of the ink this client has sent here, which is all it shows
    try:
        await websocket.send_json({"type": "status", "engine": engine_status().model_dump()})
        while True:
            try:
                message = await websocket.receive_json()
            except ValueError:                      # not JSON
                await websocket.send_json({"type": "error", "message": "Messages must be JSON."})
                continue
            kind = message.get("type") if isinstance(message, dict) else None
            try:
                # "strokes" and "sync" (its whole page, on connect) are what older clients send
                if kind in ("add", "strokes", "sync"):
                    strokes = _strokes.validate_python(message.get("strokes", []))
                    store.add_strokes(session_id, page_id, strokes)
                    sent.update(stroke.id for stroke in strokes)
                    channel.schedule(debounce)
                elif kind == "remove":
                    store.remove_strokes(session_id, page_id, _ids.validate_python(message.get("stroke_ids", [])))
                    channel.schedule(debounce)
                elif kind == "clear":
                    store.remove_strokes(session_id, page_id, list(sent))   # not newer ink from another tab
                    channel.schedule(0)
                elif kind == "recognize":
                    channel.schedule(0)
                else:
                    await websocket.send_json({"type": "error", "message": f"Unknown message type: {kind!r}"})
                    continue
                if "op" in message:
                    await websocket.send_json({"type": "saved", "op": message["op"]})
            except ValidationError as exc:
                await websocket.send_json({"type": "error", "message": f"Invalid {kind} message: {exc.errors()[0]['msg']}"})
    except WebSocketDisconnect:
        pass
    finally:
        channel.sockets.discard(websocket)
