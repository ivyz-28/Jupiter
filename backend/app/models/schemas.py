"""Shared data contracts for the ink -> recognition -> LaTeX pipeline.

Every service speaks these types, so a stage can be swapped without touching
the others.

Coordinates are page units, origin top-left: a page is 794 x 1123 (A4 at
96 per inch) whatever size it is shown at.
"""
from __future__ import annotations

import re
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def validate_id(value: str) -> str:
    """Session and page ids end up in file paths, so keep them boring."""
    if not _ID_PATTERN.match(value):
        raise ValueError("ids may only contain letters, digits, '-' and '_' (max 64 characters)")
    return value


class Point(BaseModel):
    x: float
    y: float
    pressure: float = 0.5
    tilt_x: float = 0.0
    tilt_y: float = 0.0
    t: float = 0.0          # ms since the stroke started


class Tool(str, Enum):
    PEN = "pen"             # handwriting to be recognized
    SKETCH = "sketch"       # diagram ink: kept as a picture, never recognized


class Stroke(BaseModel):
    id: str
    points: list[Point] = Field(min_length=1)
    tool: Tool = Tool.PEN
    color: str = "#20242B"
    width: float = 2.5

    @field_validator("id")
    @classmethod
    def _check_id(cls, value: str) -> str:
        return validate_id(value)

    @field_validator("color")
    @classmethod
    def _check_color(cls, value: str) -> str:
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", value):
            raise ValueError("color must look like #RRGGBB")
        return value


class NotebookName(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class NotebookPages(BaseModel):
    pages: int = Field(ge=1, le=9999)       # page-1 to page-<pages>


class Notebook(NotebookName, NotebookPages):
    id: str                 # also the session_id of its pages
    deleted: bool = False
    deleted_pages: list[int] = []
    writing: Optional[int] = None           # the page whose ink changed last, if any did since the start
    writes: int = 0                         # how often its ink changed since the start


class Deleted(BaseModel):
    deleted: bool           # false takes it back


class StrokeBatch(BaseModel):
    session_id: str
    page_id: str
    strokes: list[Stroke]


class StrokeIds(BaseModel):
    stroke_ids: list[str]


class StrokeChange(BaseModel):
    """An "add" or "remove" message of the WebSocket."""
    type: Literal["add", "remove"]
    op: str
    strokes: list[Stroke] = []
    stroke_ids: list[str] = []


class RegionKind(str, Enum):
    MATH = "math"
    DIAGRAM = "diagram"


class BoundingBox(BaseModel):
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.y1 - self.y0


class Region(BaseModel):
    """One segmented chunk of a page: a line of handwriting or a sketch."""
    id: str
    page_id: str
    kind: RegionKind
    bbox: BoundingBox
    stroke_ids: list[str] = Field(default_factory=list)
    order: int = 0          # reading order on the page


class RecognitionResult(BaseModel):
    region_id: str
    kind: RegionKind
    latex: str                              # math body without delimiters; "" for diagrams
    confidence: float = 0.0                 # 0..1, geometric-mean token probability
    raw_model_output: Optional[str] = None  # exactly what the model emitted, before clean-up
    engine: str = "stub"                    # which recognizer produced it


class PageDocument(BaseModel):
    page_id: str
    session_id: str
    strokes: list[Stroke] = Field(default_factory=list)
    regions: list[Region] = Field(default_factory=list)
    results: list[RecognitionResult] = Field(default_factory=list)


class RecognitionUpdate(BaseModel):
    """Regions + results only: the client already has the strokes."""
    page_id: str
    regions: list[Region]
    results: list[RecognitionResult]


class CompileRequest(BaseModel):
    session_id: str
    page_ids: list[str] = Field(min_length=1)
    title: str = "Untitled Notes"
    author: str = ""


class CompileResult(BaseModel):
    success: bool
    engine: Optional[str] = None            # tectonic | pdflatex | None if none is installed
    pdf_available: bool = False
    tex_available: bool = False
    fallback_regions: int = 0               # regions typeset as plain source because their LaTeX did not compile
    message: str = ""
    log_tail: str = ""


class EngineStatus(BaseModel):
    state: str                              # loading | ready | stub | error
    engine: str                             # trocr | stub
    device: Optional[str] = None
    decoding: Optional[str] = None          # "standard" | "skip-one"
    detail: str = ""
