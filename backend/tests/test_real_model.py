"""End to end with the REAL checkpoint, on real handwriting.

The samples in tests/data/handwriting_samples.json are the pictures from the
Math2LaTeX repo (handwritten_val/q1..q7.png, demo/demo.png) turned into strokes
by scripts/png_to_strokes.py, so these tests drive exactly what the app does
with ink from the iPad: segmentation -> model image -> model -> clean-up.

They need the 2 GB checkpoint in models/ and take a minute or two on a CPU, so
they only run when asked for:

    JUPITER_REAL_MODEL_TESTS=1 python -m pytest tests/test_real_model.py -v

Checkpoints from the old training scripts (skip-one decoding) are only
expected to get the simpler samples right; a checkpoint trained with the fixed
scripts should be held to all of them (set JUPITER_REAL_MODEL_STRICT=1).
"""
import json
import os
from pathlib import Path

import pytest

from app.core.config import settings
from app.models.schemas import Stroke
from app.services import decoding, pipeline, recognition, store
from app.services.ink import render_for_model

SAMPLES = json.loads((Path(__file__).parent / "data" / "handwriting_samples.json").read_text())
# What the pre-fix checkpoint (skip-one decoding) reads correctly, measured on
# 2026-11-15. q4 comes out as w_0 = \frac{2x}{T_0} (right structure, omega and
# pi misread); q3, q6 and q7 are garbled inside. Those are reported, and only
# required with JUPITER_REAL_MODEL_STRICT=1 or a checkpoint from the fixed scripts.
MUST_PASS = {"q1", "q2", "q5", "demo"}

pytestmark = [
    pytest.mark.skipif(os.environ.get("JUPITER_REAL_MODEL_TESTS") != "1",
                       reason="set JUPITER_REAL_MODEL_TESTS=1 to run the real-model tests"),
    pytest.mark.skipif(not (settings.model_path / "config.json").exists(), reason="no checkpoint in models/"),
]


def loose(latex: str) -> str:
    return "".join(ch for ch in latex if ch not in " {}")


@pytest.fixture(scope="module")
def real_recognizer():
    recognition.set_recognizer(None)
    recognizer = recognition.get_recognizer()
    assert recognizer.name == "trocr", recognizer.status().detail
    return recognizer


@pytest.fixture
def use_real(real_recognizer, clean_state):
    recognition.set_recognizer(real_recognizer)       # replaces the fake from conftest
    yield real_recognizer


def strokes_of(name):
    return [Stroke.model_validate(s) for s in SAMPLES[name]["strokes"]]


@pytest.mark.parametrize("name", list(SAMPLES))
def test_real_handwriting(use_real, name):
    raw, confidence = use_real.recognize_image(render_for_model(strokes_of(name)))
    from app.services.latex_cleanup import clean_math
    got, expected = clean_math(raw), SAMPLES[name]["expected"]
    print(f"\n{name}: {got!r}  (expected {expected!r}, confidence {confidence:.2f})")
    strict = os.environ.get("JUPITER_REAL_MODEL_STRICT") == "1" or use_real.mode == decoding.STANDARD
    if name in MUST_PASS or strict:
        assert loose(got) == loose(expected)
    elif loose(got) != loose(expected):
        pytest.xfail("known limit of skip-one decoding on the pre-fix checkpoint")


def test_page_of_three_lines(use_real):
    """Three of the samples written one under another on a single page: the
    pipeline must split them into lines and read each one."""
    page = []
    offset = 0.0
    for name in ("q1", "q5", "demo"):
        strokes = strokes_of(name)
        top = min(p.y for s in strokes for p in s.points)
        bottom = max(p.y for s in strokes for p in s.points)
        for s in strokes:
            page.append(s.model_copy(update={"points": [p.model_copy(update={"y": p.y - top + offset})
                                                        for p in s.points]}))
        offset += (bottom - top) + 60
    store.add_strokes("s", "p", page)
    update, current = pipeline.recognize_page("s", "p")
    assert current
    got = [loose(r.latex) for r in update.results]
    assert got == [loose(SAMPLES[n]["expected"]) for n in ("q1", "q5", "demo")], got
