"""Run recognition on a page right now and return the result."""
from fastapi import APIRouter

from app.api.deps import check_ids
from app.models.schemas import RecognitionUpdate
from app.services import pipeline

router = APIRouter(prefix="/api/recognize", tags=["recognize"])


@router.post("/{session_id}/{page_id}", response_model=RecognitionUpdate)
def recognize_page(session_id: str, page_id: str) -> RecognitionUpdate:
    check_ids(session_id, page_id)
    update, _ = pipeline.recognize_page(session_id, page_id)
    return update
