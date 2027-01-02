"""Shared fixtures. Tests never need the real 2 GB checkpoint: recognition is
replaced by a scripted recognizer unless a test asks for something else."""
import shutil
from pathlib import Path

import pytest
from PIL import Image

from app.core.config import settings
from app.models.schemas import Point, Stroke
from app.services import live, recognition, store


class FakeRecognizer(recognition.Recognizer):
    """Returns a fixed answer per call and remembers what it was shown."""
    name = "fake"

    def __init__(self, answers=None):
        self.answers = list(answers or [])
        self.images: list[Image.Image] = []

    def recognize_image(self, image):
        self.images.append(image)
        index = len(self.images) - 1
        return (self.answers[index] if index < len(self.answers) else f"x_{{{index}}}"), 0.9


@pytest.fixture(autouse=True)
def clean_state(tmp_path, monkeypatch):
    store.reset()
    live._channels.clear()
    live.writing.clear()
    live.writes.clear()
    monkeypatch.setattr(settings, "outputs_dir", tmp_path / "outputs")
    monkeypatch.setattr(settings, "pages_file", tmp_path / "pages.db")
    monkeypatch.setattr(settings, "recognition_debounce_seconds", 0.05)
    recognizer = FakeRecognizer()
    recognition.set_recognizer(recognizer)
    yield recognizer
    recognition.set_recognizer(None)


def make_stroke(stroke_id, points, tool="pen", width=2.5, color="#20242B"):
    return Stroke(id=stroke_id, points=[Point(x=x, y=y) for x, y in points], tool=tool, width=width, color=color)


def line_of_symbols(prefix, y, count=4, height=36, x0=40, tool="pen"):
    """`count` symbol-sized strokes side by side on one line starting at height y."""
    return [make_stroke(f"{prefix}-{i}", [(x0 + 50 * i, y), (x0 + 50 * i + 20, y + height)], tool=tool)
            for i in range(count)]


def as_json(strokes):
    return [stroke.model_dump(mode="json") for stroke in strokes]


def has_latex() -> bool:
    return shutil.which("pdflatex") is not None or shutil.which("tectonic") is not None


needs_latex = pytest.mark.skipif(not has_latex(), reason="no LaTeX engine installed")

REPO_ROOT = Path(__file__).resolve().parents[2]
