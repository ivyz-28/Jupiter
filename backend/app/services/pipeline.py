"""The recognition pipeline for one page: segment -> recognize -> clean up.

Results are cached per region. A region's id is derived from the ink in it,
so only lines that changed since the last run are sent to the model; the rest
come straight from the cache. That is what keeps live recognition responsive
while a page fills up.
"""
from __future__ import annotations

from app.models.schemas import RecognitionResult, RecognitionUpdate, RegionKind
from app.services import store
from app.services.ink import render_for_model
from app.services.latex_cleanup import clean_math
from app.services.recognition import get_recognizer
from app.services.segmentation import get_segmenter


def recognize_page(session_id: str, page_id: str) -> tuple[RecognitionUpdate, bool]:
    """Runs the pipeline on the page's current ink.

    Returns (update, current). `current` is False if the ink changed while the
    run was in progress, in which case the caller should run again.
    This blocks while the model works: call it from a worker thread.
    """
    strokes, revision = store.snapshot(session_id, page_id)
    regions = get_segmenter().segment(page_id, strokes)
    cache = store.cached_results(session_id, page_id)
    recognizer = get_recognizer()
    by_id = {stroke.id: stroke for stroke in strokes}

    results = []
    for region in regions:
        if region.kind == RegionKind.DIAGRAM:
            results.append(RecognitionResult(region_id=region.id, kind=region.kind, latex="",
                                             confidence=1.0, engine="sketch"))
            continue
        cached = cache.get(region.id)
        if cached is not None and cached.engine == recognizer.name:
            results.append(cached)
            continue
        image = render_for_model([by_id[stroke_id] for stroke_id in region.stroke_ids])
        raw, confidence = recognizer.recognize_image(image)
        results.append(RecognitionResult(region_id=region.id, kind=region.kind, latex=clean_math(raw),
                                         confidence=confidence, raw_model_output=raw, engine=recognizer.name))

    current = store.save_recognition(session_id, page_id, revision, regions, results)
    return RecognitionUpdate(page_id=page_id, regions=regions, results=results), current
