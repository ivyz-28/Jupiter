"""Compile recognized pages into one PDF (+ the .tex source)."""
from fastapi import APIRouter, HTTPException

from app.api.deps import check_ids
from app.core.config import settings
from app.models.schemas import CompileRequest, CompileResult, RegionKind
from app.services import pipeline, store
from app.services.compiler import compile_document
from app.services.ink import render_in_colour
from app.services.latex_assembly import assemble_document

router = APIRouter(prefix="/api/compile", tags=["compile"])

# A diagram as wide as the page (PAGE_WIDTH in frontend/src/lib/ink.js) fills the text width of the PDF.
FULL_WIDTH_PX = 816.0


@router.post("", response_model=CompileResult)
def compile_notes(request: CompileRequest) -> CompileResult:
    check_ids(request.session_id, *request.page_ids)

    pages = []
    for page_id in request.page_ids:
        # Recognize first, so the PDF always matches the ink on the page.
        # Lines that haven't changed come from the cache, so this is cheap.
        pipeline.recognize_page(request.session_id, page_id)
        pages.append(store.get_page(request.session_id, page_id))
    if not any(page.results for page in pages):
        raise HTTPException(status_code=400, detail="Nothing to compile yet: the page is empty.")

    job_dir = settings.outputs_dir / request.session_id
    job_dir.mkdir(parents=True, exist_ok=True)

    diagram_files: dict[str, tuple[str, float]] = {}
    math_by_region: dict[str, str] = {}
    for page in pages:
        strokes = {stroke.id: stroke for stroke in page.strokes}
        for region in page.regions:
            if region.kind == RegionKind.DIAGRAM:
                filename = f"{page.page_id}-{region.id}.png"
                image = render_in_colour([strokes[i] for i in region.stroke_ids], scale=3.0, margin=8.0)
                image.save(job_dir / filename)
                width = min(max(region.bbox.width / FULL_WIDTH_PX, 0.15), 0.95)
                diagram_files[region.id] = (filename, width)
        for result in page.results:
            if result.kind == RegionKind.MATH and result.latex:
                math_by_region[result.region_id] = result.latex

    def build(verbatim_regions: set[str]) -> str:
        return assemble_document(pages, title=request.title, author=request.author,
                                 diagram_files=diagram_files, verbatim_regions=verbatim_regions)

    return compile_document(job_dir, request.session_id, build, math_by_region)
