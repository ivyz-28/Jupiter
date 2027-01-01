"""The notebooks on this computer. Every device sees the same ones."""
from fastapi import APIRouter

from app.api.deps import check_ids
from app.models.schemas import Notebook, NotebookName
from app.services import store

router = APIRouter(prefix="/api/notebooks", tags=["notebooks"])


@router.get("", response_model=list[Notebook])
def list_notebooks() -> list[Notebook]:
    return store.notebooks()


@router.put("/{notebook_id}", response_model=Notebook)
def save_notebook(notebook_id: str, body: NotebookName) -> Notebook:
    """Create a notebook with this id, or rename it."""
    check_ids(notebook_id)
    notebook = Notebook(id=notebook_id, name=body.name)
    store.save_notebook(notebook)
    return notebook
