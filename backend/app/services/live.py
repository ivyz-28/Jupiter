"""Live pages: one channel per open page.

A channel collects the WebSocket clients viewing a page, passes each change to
the ink on to the others, and owns that page's recognition runs: it waits for
a pause in the writing, runs the pipeline in a worker thread (so the server
keeps receiving ink meanwhile), and sends the result to every client. If more
ink arrived during a run it goes again. Nothing is read by itself while every
client shows the handwriting only.
"""
from __future__ import annotations

import asyncio
import logging
import re
from collections import Counter

from fastapi import WebSocket

from app.core.config import settings
from app.models.schemas import Stroke
from app.services import pipeline, store

logger = logging.getLogger("jupiter.live")


class Client:
    """One WebSocket. Messages go out in the order they were sent here, and a
    device that has gone quiet holds up nobody else."""

    def __init__(self, socket: WebSocket):
        self._socket = socket
        self._queue: asyncio.Queue[dict] = asyncio.Queue()
        self.reads = True                       # does it show what the ink is read as?

    def send(self, message: dict) -> None:
        self._queue.put_nowait(message)

    async def deliver(self) -> None:
        try:
            while True:
                await self._socket.send_json(await self._queue.get())
        except Exception:  # noqa: BLE001 -- the link is gone: its page_socket ends too
            pass


class PageChannel:
    def __init__(self, session_id: str, page_id: str):
        self.session_id = session_id
        self.page_id = page_id
        self.clients: set[Client] = set()
        self.saved_ops: set[str] = set()        # the "op" of every change made
        self._deadline = 0.0
        self._task: asyncio.Task | None = None

    def broadcast(self, message: dict, but: Client | None = None) -> None:
        for client in self.clients:
            if client is not but:
                client.send(message)

    # Every change to the ink goes through these two. One with an "op" is made only once: a client sends it again
    # if no answer came, and the first copy can still arrive after that, when it would undo newer changes.

    def add(self, strokes: list[Stroke], op: str | None = None, by: Client | None = None) -> None:
        if op in self.saved_ops:
            return
        store.add_strokes(self.session_id, self.page_id, strokes)
        self._changed({"type": "add", "strokes": [s.model_dump(mode="json") for s in strokes]}, op, by)

    def remove(self, stroke_ids: list[str], op: str | None = None, by: Client | None = None) -> None:
        if op in self.saved_ops:
            return
        store.remove_strokes(self.session_id, self.page_id, stroke_ids)
        self._changed({"type": "remove", "stroke_ids": stroke_ids}, op, by)

    def _changed(self, message: dict, op: str | None, by: Client | None) -> None:
        """Tell everyone but the client who did it, and read the ink again after a pause."""
        if op is not None:
            self.saved_ops.add(op)
        if number := re.fullmatch(r"page-([1-9]\d{0,3})", self.page_id):
            writing[self.session_id] = int(number[1])
            writes[self.session_id] += 1
        self.broadcast(message, but=by)
        if any(client.reads for client in self.clients):
            self.schedule(settings.recognition_debounce_seconds)

    def schedule(self, delay: float) -> None:
        """Run recognition once `delay` seconds pass without another call."""
        loop = asyncio.get_running_loop()
        self._deadline = loop.time() + delay
        if self._task is None or self._task.done():
            self._task = loop.create_task(self._run())

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        while True:
            while (wait := self._deadline - loop.time()) > 0:
                await asyncio.sleep(wait)
            self.broadcast({"type": "recognizing"})
            try:
                update, current = await asyncio.to_thread(
                    pipeline.recognize_page, self.session_id, self.page_id)
            except Exception as exc:  # noqa: BLE001 -- report it, keep the socket alive
                logger.exception("Recognition failed for %s/%s", self.session_id, self.page_id)
                self.broadcast({"type": "error", "message": f"Recognition failed: {exc}"})
                return
            self.broadcast({"type": "recognition", "current": current, **update.model_dump(mode="json")})
            if current or not any(client.reads for client in self.clients):
                return
            # More ink arrived while the model was working: go round again
            # (the deadline was pushed back by that ink, so this still debounces).


_channels: dict[tuple[str, str], PageChannel] = {}
writing: dict[str, int] = {}                    # notebook id -> the page whose ink changed last
writes: Counter[str] = Counter()                # notebook id -> how often its ink changed


def channel(session_id: str, page_id: str) -> PageChannel:
    key = (session_id, page_id)
    if key not in _channels:
        _channels[key] = PageChannel(session_id, page_id)
    return _channels[key]
