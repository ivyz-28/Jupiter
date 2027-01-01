"""Shared request validation."""
from fastapi import HTTPException

from app.models.schemas import validate_id


def check_ids(*ids: str) -> None:
    """Session and page ids become file names; reject anything unusual."""
    for value in ids:
        try:
            validate_id(value)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
