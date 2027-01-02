"""The notebooks on this computer. Every device sees the same ones."""
from fastapi import APIRouter, HTTPException, Path, Response

from app.api.deps import check_ids
from app.models.schemas import Deleted, Notebook, NotebookName, NotebookPages
from app.services import live, store

router = APIRouter(prefix="/api/notebooks", tags=["notebooks"])


@router.get("", response_model=list[Notebook])
def list_notebooks() -> list[Notebook]:
    """All of them, also the deleted ones, which are marked."""
    return [notebook.model_copy(update={"writing": live.writing.get(notebook.id), "writes": live.writes[notebook.id]})
            for notebook in store.notebooks()]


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


@router.put("/{notebook_id}/deleted", status_code=204, response_class=Response)
def delete_notebook(notebook_id: str, body: Deleted) -> None:
    """Delete the notebook or take it back. Nothing is erased."""
    _set_deleted(notebook_id, 0, body.deleted)


@router.put("/{notebook_id}/pages/{number}/deleted", status_code=204, response_class=Response)
def delete_page(notebook_id: str, body: Deleted, number: int = Path(ge=1)) -> None:
    """Delete a page or take it back. The other pages keep their numbers."""
    _set_deleted(notebook_id, number, body.deleted)


def _set_deleted(notebook_id: str, page: int, deleted: bool) -> None:
    check_ids(notebook_id)
    if not store.set_deleted(notebook_id, page, deleted):
        raise HTTPException(status_code=409, detail="A notebook keeps at least one page." if page else "No such notebook.")
