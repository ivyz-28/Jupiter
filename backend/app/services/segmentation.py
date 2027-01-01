"""Segmentation: the strokes of a page -> ordered regions.

* Pen strokes are grouped into lines of handwriting. A new line starts where
  the vertical gap between ink is large compared with the writer's own symbol
  size, so it adapts to big and small handwriting and to any screen.
  Fractions are the exception: a numerator and denominator usually sit further
  from their bar than that, so a fraction bar (a long, flat stroke with ink
  just above AND just below it) holds the three parts together as one line.
* Sketch strokes (the SKETCH tool) are grouped into diagrams by proximity.
  Diagrams are never sent to the recognizer; they are kept as pictures.

Regions are returned in reading order (top to bottom).

The recognizer is a math model, so every handwriting line is a MATH region.
Swap `GeometricSegmenter` for a model-backed one via `get_segmenter()` if you
need something smarter; the rest of the pipeline only sees `Region`s.
"""
from __future__ import annotations

import hashlib
from abc import ABC, abstractmethod

from app.models.schemas import BoundingBox, Region, RegionKind, Stroke, Tool

# A new line starts when the vertical gap exceeds this fraction of the typical symbol height...
LINE_GAP_FRACTION = 0.4
# ...clamped to this range (page units).
MIN_LINE_GAP = 8.0
MAX_LINE_GAP = 40.0
# A fraction bar is at least this many symbol heights wide...
FRACTION_BAR_MIN_WIDTH = 1.5
# ...at most this tall for its width...
FRACTION_BAR_MAX_FLATNESS = 0.25
# ...and has ink no further than this many symbol heights above and below it.
# (Measured on real handwriting: 0.6-0.8 above, 0.8-1.4 below.)
FRACTION_REACH = 1.75
# Sketch strokes closer than this (page units) belong to the same diagram.
DIAGRAM_JOIN_DISTANCE = 32.0


class Segmenter(ABC):
    @abstractmethod
    def segment(self, page_id: str, strokes: list[Stroke]) -> list[Region]: ...


def stroke_bbox(stroke: Stroke) -> BoundingBox:
    xs = [p.x for p in stroke.points]
    ys = [p.y for p in stroke.points]
    return BoundingBox(x0=min(xs), y0=min(ys), x1=max(xs), y1=max(ys))


def _union(a: BoundingBox, b: BoundingBox) -> BoundingBox:
    return BoundingBox(x0=min(a.x0, b.x0), y0=min(a.y0, b.y0), x1=max(a.x1, b.x1), y1=max(a.y1, b.y1))


def _region_id(kind: RegionKind, strokes: list[Stroke]) -> str:
    """Stable id: the same ink always gets the same id, which lets the pipeline
    reuse earlier results and lets the UI keep its place while you write."""
    digest = hashlib.sha1()
    digest.update(kind.value.encode())
    for stroke in sorted(strokes, key=lambda s: s.id):
        digest.update(f"|{stroke.id}:{len(stroke.points)}".encode())
    return f"r-{digest.hexdigest()[:12]}"


def typical_height(strokes: list[Stroke]) -> float:
    """Height of a full-size symbol in this handwriting."""
    heights = sorted(stroke_bbox(s).height for s in strokes)
    if not heights:
        return 0.0
    # Upper-quartile stroke height ~ a full-size symbol; minus signs, dots and
    # fraction bars sit below it, the odd integral sign above.
    return heights[min(int(len(heights) * 0.75), len(heights) - 1)]


def line_gap(strokes: list[Stroke]) -> float:
    """Vertical gap that separates two lines, from the writer's symbol size."""
    return min(max(LINE_GAP_FRACTION * typical_height(strokes), MIN_LINE_GAP), MAX_LINE_GAP)


class _Groups:
    """Union-find over stroke indices."""

    def __init__(self, n: int):
        self.parent = list(range(n))

    def find(self, i: int) -> int:
        while self.parent[i] != i:
            self.parent[i] = self.parent[self.parent[i]]
            i = self.parent[i]
        return i

    def join(self, i: int, j: int) -> None:
        self.parent[self.find(i)] = self.find(j)

    def members(self) -> list[list[int]]:
        groups: dict[int, list[int]] = {}
        for i in range(len(self.parent)):
            groups.setdefault(self.find(i), []).append(i)
        return list(groups.values())


def _bar_candidates(boxes: list[BoundingBox], typical: float) -> dict[int, tuple[list[int], list[int]]]:
    """Strokes shaped like a fraction bar with ink close above AND below it:
    bar index -> (strokes just above, strokes just below)."""
    reach = FRACTION_REACH * typical
    found = {}
    for i, b in enumerate(boxes):
        if b.width < FRACTION_BAR_MIN_WIDTH * typical or b.height > FRACTION_BAR_MAX_FLATNESS * b.width:
            continue
        above, below = [], []
        for j, o in enumerate(boxes):
            if j == i or not (b.x0 <= (o.x0 + o.x1) / 2 <= b.x1):
                continue
            if o.y1 <= b.y1 and b.y0 - o.y1 <= reach:
                above.append(j)
            elif o.y0 >= b.y0 and o.y0 - b.y1 <= reach:
                below.append(j)
        if above and below:
            found[i] = (above, below)
    return found


def _group_lines(strokes: list[Stroke]) -> list[list[Stroke]]:
    if not strokes:
        return []
    typical = typical_height(strokes)
    gap = line_gap(strokes)
    boxes = [stroke_bbox(s) for s in strokes]
    groups = _Groups(len(strokes))

    # 1. Sweep top to bottom: ink that overlaps or nearly touches vertically is one line.
    head, bottom = None, None
    for i in sorted(range(len(strokes)), key=lambda k: boxes[k].y0):
        if bottom is None or boxes[i].y0 - bottom > gap:
            head, bottom = i, boxes[i].y1
        else:
            groups.join(i, head)
            bottom = max(bottom, boxes[i].y1)

    # 2. Fraction bars hold their numerator and denominator together. A long
    #    minus sign between two lines of writing looks like a bar too, so the
    #    band of ink on each side must consist mostly of strokes that sit over
    #    or under a bar (numerators and denominators), not of whole lines.
    bars = _bar_candidates(boxes, typical)
    over_a_bar = {j for above, below in bars.values() for j in above + below}
    bands = {i: groups.find(i) for i in range(len(strokes))}
    band_members: dict[int, list[int]] = {}
    for i, band in bands.items():
        band_members.setdefault(band, []).append(i)

    def mostly_fraction_parts(band: int) -> bool:
        members = band_members[band]
        return sum(j in over_a_bar or j in bars for j in members) >= 0.5 * len(members)

    for bar, (above, below) in bars.items():
        sides = {bands[j] for j in above + below} - {bands[bar]}
        if all(mostly_fraction_parts(band) for band in sides):
            for j in above + below:
                groups.join(bar, j)

    return [[strokes[i] for i in sorted(members)] for members in groups.members()]


def _group_diagrams(strokes: list[Stroke]) -> list[list[Stroke]]:
    """Connected components of sketch strokes whose boxes are near each other."""
    boxes = [stroke_bbox(s) for s in strokes]
    groups = _Groups(len(strokes))
    d = DIAGRAM_JOIN_DISTANCE
    for i in range(len(strokes)):
        for j in range(i + 1, len(strokes)):
            a, b = boxes[i], boxes[j]
            if a.x0 - d <= b.x1 and b.x0 - d <= a.x1 and a.y0 - d <= b.y1 and b.y0 - d <= a.y1:
                groups.join(i, j)
    return [[strokes[i] for i in sorted(members)] for members in groups.members()]


class GeometricSegmenter(Segmenter):
    def segment(self, page_id: str, strokes: list[Stroke]) -> list[Region]:
        pen = [s for s in strokes if s.tool == Tool.PEN]
        sketch = [s for s in strokes if s.tool == Tool.SKETCH]

        groups = [(RegionKind.MATH, g) for g in _group_lines(pen)]
        groups += [(RegionKind.DIAGRAM, g) for g in _group_diagrams(sketch)]

        regions = []
        for kind, group in groups:
            box = stroke_bbox(group[0])
            for stroke in group[1:]:
                box = _union(box, stroke_bbox(stroke))
            regions.append(Region(id=_region_id(kind, group), page_id=page_id, kind=kind, bbox=box,
                                  stroke_ids=[s.id for s in group]))
        regions.sort(key=lambda r: (r.bbox.y0, r.bbox.x0))
        for order, region in enumerate(regions):
            region.order = order
        return regions


_segmenter: Segmenter = GeometricSegmenter()


def get_segmenter() -> Segmenter:
    return _segmenter
