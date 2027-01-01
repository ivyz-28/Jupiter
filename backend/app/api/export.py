"""Downloads: the handwriting as drawn (PNG) and the typeset notes (.pdf, .tex)."""
from __future__ import annotations

import io

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response

from app.api.deps import check_ids
from app.core.config import settings
from app.services import store
from app.services.ink import render_in_colour

router = APIRouter(prefix="/api/export", tags=["export"])


@router.get("/{session_id}/{page_id}/handwriting.png")
def export_handwriting_png(session_id: str, page_id: str):
    check_ids(session_id, page_id)
    page = store.get_page(session_id, page_id)
    if not page.strokes:
        raise HTTPException(status_code=404, detail="This page has no ink yet.")
    buffer = io.BytesIO()
    render_in_colour(page.strokes).save(buffer, format="PNG")
    return Response(buffer.getvalue(), media_type="image/png",
                    headers={"Content-Disposition": f'attachment; filename="{page_id}-handwritten.png"'})


def _compiled_file(session_id: str, suffix: str, media_type: str):
    check_ids(session_id)
    path = settings.outputs_dir / session_id / f"{session_id}.{suffix}"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"No .{suffix} yet: press COMPILE PDF first.")
    return FileResponse(path, media_type=media_type, filename=f"{session_id}-notes.{suffix}")


@router.get("/{session_id}/pdf")
def export_compiled_pdf(session_id: str):
    return _compiled_file(session_id, "pdf", "application/pdf")


@router.get("/{session_id}/tex")
def export_tex_source(session_id: str):
    return _compiled_file(session_id, "tex", "text/plain; charset=utf-8")
