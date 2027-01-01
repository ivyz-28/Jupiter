"""The live connection for one page.

Client -> server (JSON):
  {"type": "add",    "strokes": [...]}     new strokes (ones already on the page are ignored)
  {"type": "remove", "stroke_ids": [...]}  erased strokes
  {"type": "clear"}                        erase the ink sent on this connection (older tabs)
  {"type": "recognize"}                    run recognition now
  {"type": "load"}                         send the page's ink

Server -> client:
  {"type": "saved", "op": "..."}                                the change sent with this "op" is on disk
  {"type": "status", "engine": {...}, "stroke_ids": [...]}      on connect; the ids of the ink on the page
  {"type": "add", "strokes": [...]}                             another tab or device wrote this
  {"type": "remove", "stroke_ids": [...]}                       another tab or device erased this
  {"type": "page", "strokes": [...]}                            the answer to "load"
  {"type": "recognizing"}                                       a run has started
  {"type": "recognition", "regions": [...], "results": [...]}   a run has finished
  {"type": "error", "message": "..."}

A client never sends its whole page to replace the saved one: it may be out of
date. Other clients are told of each change. After ink changes the server waits for a short pause in the writing and then
runs recognition by itself; "recognize" skips the wait.
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import TypeAdapter, ValidationError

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
    client = live.Client(websocket)
    channel.clients.add(client)
    delivery = asyncio.create_task(client.deliver())
    sent: set[str] = set()                          # ids of the ink this client has sent here, which is all it shows
    try:
        client.send({"type": "status", "engine": engine_status().model_dump(),
                     "stroke_ids": [stroke.id for stroke in store.get_page(session_id, page_id).strokes]})
        while True:
            try:
                message = await websocket.receive_json()
            except ValueError:                      # not JSON
                client.send({"type": "error", "message": "Messages must be JSON."})
                continue
            kind = message.get("type") if isinstance(message, dict) else None
            op = str(message["op"]) if kind and "op" in message else None
            if op in channel.saved_ops:             # a repeat, perhaps late from a link the client gave up: it could undo newer changes
                client.send({"type": "saved", "op": op})
                continue
            try:
                # "strokes" and "sync" (its whole page, on connect) are what older clients send
                if kind in ("add", "strokes", "sync"):
                    strokes = _strokes.validate_python(message.get("strokes", []))
                    store.add_strokes(session_id, page_id, strokes)
                    channel.changed({"type": "add", "strokes": [s.model_dump(mode="json") for s in strokes]}, by=client)
                    sent.update(stroke.id for stroke in strokes)
                elif kind == "remove":
                    ids = _ids.validate_python(message.get("stroke_ids", []))
                    store.remove_strokes(session_id, page_id, ids)
                    channel.changed({"type": "remove", "stroke_ids": ids}, by=client)
                elif kind == "clear":
                    store.remove_strokes(session_id, page_id, list(sent))   # not newer ink from another tab
                    channel.changed({"type": "remove", "stroke_ids": list(sent)}, by=client)
                elif kind == "recognize":
                    channel.schedule(0)
                elif kind == "load":
                    strokes = store.get_page(session_id, page_id).strokes
                    client.send({"type": "page", "strokes": [s.model_dump(mode="json") for s in strokes]})
                else:
                    client.send({"type": "error", "message": f"Unknown message type: {kind!r}"})
                    continue
                if op:
                    channel.saved_ops.add(op)
                    client.send({"type": "saved", "op": op})
            except ValidationError as exc:
                client.send({"type": "error", "message": f"Invalid {kind} message: {exc.errors()[0]['msg']}"})
    except WebSocketDisconnect:
        pass
    finally:
        channel.clients.discard(client)
        delivery.cancel()
