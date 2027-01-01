"""Jupiter backend.

    uvicorn app.main:app --host 0.0.0.0 --port 8000

--host 0.0.0.0 makes it reachable from the iPad on the same Wi-Fi. If the
frontend has been built (`npm run build` in frontend/), this server also
serves it, so the whole app is at http://<this-machine>:8000.
"""
from __future__ import annotations

import logging
import socket
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import compile as compile_api
from app.api import export, notebooks, recognize, strokes, ws
from app.core.config import settings
from app.services import recognition
from app.services.compiler import find_engine

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("jupiter")


def _lan_ip() -> str:
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("8.8.8.8", 80))          # picks the outgoing interface; sends nothing
        return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        probe.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    ip = _lan_ip()
    built = (settings.frontend_dist_dir / "index.html").exists()
    app_port = settings.port if built else 5173
    logger.info("Jupiter backend is up.")
    logger.info("  This computer:  http://localhost:%s", app_port)
    logger.info("  iPad (same Wi-Fi):  http://%s:%s", ip, app_port)
    if not built:
        logger.info("  (start the frontend with `npm run dev` in frontend/)")
    logger.info("  LaTeX engine: %s", find_engine() or "none found -- PDF export is disabled")
    if settings.preload_model:
        recognition.preload_in_background()
    yield


app = FastAPI(title="Jupiter API", description="Handwritten notes -> LaTeX", version="0.2.0",
              lifespan=lifespan)

# Any device on the local network may call the API (the iPad's address isn't
# known in advance); other origins are refused.
app.add_middleware(CORSMiddleware, allow_origin_regex=settings.allow_origin_regex,
                   allow_methods=["*"], allow_headers=["*"])

app.include_router(notebooks.router)
app.include_router(strokes.router)
app.include_router(recognize.router)
app.include_router(compile_api.router)
app.include_router(export.router)
app.include_router(ws.router)


@app.get("/api/health")
def health():
    return {"status": "ok", "engine": recognition.engine_status().model_dump(), "latex_engine": find_engine()}


# Serve the built frontend, if there is one. Mounted last so /api and /ws win.
if (settings.frontend_dist_dir / "index.html").exists():
    app.mount("/", StaticFiles(directory=settings.frontend_dist_dir, html=True), name="frontend")
