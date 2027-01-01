"""Turning strokes into images.

Two renderers:

* `render_for_model`  -- what the recognizer sees. It imitates the images the
  model was fine-tuned on (CROHME ink drawn by matplotlib: black 2pt lines at
  100 dpi, the ink scaled to fit a 451 x 336 px box, 10 px of white margin).
  Matching that matters more than looking nice: the image is squashed to
  384 x 384 by the processor, so stroke thickness relative to the ink size is
  what the model actually keys on.
* `render_in_colour` -- what people see (PNG export, diagrams in the PDF):
  the user's own colours and pen widths.
"""
from __future__ import annotations

from PIL import Image, ImageDraw

from app.models.schemas import BoundingBox, Stroke

# Geometry of the training images (see module docstring).
_FIT_WIDTH = 451.0
_FIT_HEIGHT = 336.0
_LINE_WIDTH = 2.8
_MARGIN = 10
_MAX_UPSCALE = 40.0          # a lone dot has no size to scale by
_SUPERSAMPLE = 3             # draw big, shrink with a filter -> anti-aliased lines


def bounding_box(strokes: list[Stroke]) -> BoundingBox:
    xs = [p.x for s in strokes for p in s.points]
    ys = [p.y for s in strokes for p in s.points]
    if not xs:
        return BoundingBox(x0=0, y0=0, x1=0, y1=0)
    return BoundingBox(x0=min(xs), y0=min(ys), x1=max(xs), y1=max(ys))


def _draw_stroke(draw: ImageDraw.ImageDraw, points: list[tuple[float, float]], width: float, fill) -> None:
    radius = width / 2
    if len(points) == 1:
        x, y = points[0]
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=fill)
        return
    draw.line(points, fill=fill, width=max(int(round(width)), 1), joint="curve")
    # round caps, so strokes don't end in square notches
    for x, y in (points[0], points[-1]):
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=fill)


def render_for_model(strokes: list[Stroke]) -> Image.Image:
    """Black-on-white image of one handwriting region, in the training style."""
    box = bounding_box(strokes)
    scale = min(_FIT_WIDTH / max(box.width, 1e-6), _FIT_HEIGHT / max(box.height, 1e-6), _MAX_UPSCALE)
    width = int(round(box.width * scale)) + 2 * _MARGIN
    height = int(round(box.height * scale)) + 2 * _MARGIN

    ss = _SUPERSAMPLE
    image = Image.new("L", (width * ss, height * ss), 255)
    draw = ImageDraw.Draw(image)
    for stroke in strokes:
        points = [
            (((p.x - box.x0) * scale + _MARGIN) * ss, ((p.y - box.y0) * scale + _MARGIN) * ss)
            for p in stroke.points
        ]
        _draw_stroke(draw, points, _LINE_WIDTH * ss, 0)
    return image.resize((width, height), Image.LANCZOS).convert("RGB")


def render_in_colour(strokes: list[Stroke], *, scale: float = 2.0, margin: float = 24.0,
                     box: BoundingBox | None = None, max_side: int = 6000) -> Image.Image:
    """The ink as the user drew it, on white. `scale` is pixels per page unit."""
    box = box or bounding_box(strokes)
    longest = max(box.width, box.height) + 2 * margin
    scale = min(scale, max_side / max(longest, 1.0))
    width = max(int(round((box.width + 2 * margin) * scale)), 1)
    height = max(int(round((box.height + 2 * margin) * scale)), 1)
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    for stroke in strokes:
        points = [((p.x - box.x0 + margin) * scale, (p.y - box.y0 + margin) * scale) for p in stroke.points]
        _draw_stroke(draw, points, stroke.width * scale, stroke.color)
    return image
