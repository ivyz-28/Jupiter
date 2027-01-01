"""The notebooks on this computer. Every device sees the same ones."""
from fastapi import APIRouter, Response

from app.api.deps import check_ids
from app.models.schemas import Notebook, NotebookName, NotebookPages
from app.services import store

router = APIRouter(prefix="/api/notebooks", tags=["notebooks"])


@router.get("", response_model=list[Notebook])
def list_notebooks() -> list[Notebook]:
    return store.notebooks()


@router.put("/{notebook_id}", status_code=204, response_class=Response)
def save_notebook(notebook_id: str, body: NotebookName) -> None:
    """Create a notebook with this id, or rename it."""
    check_ids(notebook_id)
    store.save_notebook(notebook_id, body.name)


@router.put("/{notebook_id}/pages", status_code=204, response_class=Response)
def extend_notebook(notebook_id: str, body: NotebookPages) -> None:
    """Make sure the notebook has at least this many pages. Asking twice adds nothing."""
    check_ids(notebook_id)
    store.extend_notebook(notebook_id, body.pages)
