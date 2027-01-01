"""Live recognition: one channel per open page.

A channel collects the WebSocket clients viewing a page and owns that page's
recognition runs: it waits for a pause in the writing, runs the pipeline in a
worker thread (so the server keeps receiving ink meanwhile), and sends the
result to every client. If more ink arrived during a run it goes again.
"""
from __future__ import annotations

import asyncio
import logging

from fastapi import WebSocket

from app.services import pipeline

logger = logging.getLogger("jupiter.live")


class PageChannel:
    def __init__(self, session_id: str, page_id: str):
        self.session_id = session_id
        self.page_id = page_id
        self.sockets: set[WebSocket] = set()
        self._deadline = 0.0
        self._task: asyncio.Task | None = None

    async def broadcast(self, message: dict) -> None:
        for socket in list(self.sockets):
            try:
                await socket.send_json(message)
            except Exception:  # noqa: BLE001 -- a dead socket must not stop the others
                self.sockets.discard(socket)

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
            await self.broadcast({"type": "recognizing"})
            try:
                update, current = await asyncio.to_thread(
                    pipeline.recognize_page, self.session_id, self.page_id)
            except Exception as exc:  # noqa: BLE001 -- report it, keep the socket alive
                logger.exception("Recognition failed for %s/%s", self.session_id, self.page_id)
                await self.broadcast({"type": "error", "message": f"Recognition failed: {exc}"})
                return
            await self.broadcast({"type": "recognition", "current": current, **update.model_dump(mode="json")})
            if current:
                return
            # More ink arrived while the model was working: go round again
            # (the deadline was pushed back by that ink, so this still debounces).


_channels: dict[tuple[str, str], PageChannel] = {}


def channel(session_id: str, page_id: str) -> PageChannel:
    key = (session_id, page_id)
    if key not in _channels:
        _channels[key] = PageChannel(session_id, page_id)
    return _channels[key]
