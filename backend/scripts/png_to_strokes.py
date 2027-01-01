"""Turn pictures of handwriting into stroke data the app can replay.

    python scripts/png_to_strokes.py NAME=EXPECTED_LATEX:image.png ... > samples.json

This is how tests/data/handwriting_samples.json was made (from the pictures in
the Math2LaTeX repo: handwritten_val/q1..q7.png and demo/demo.png). The ink is
thinned to a one-pixel skeleton and traced into polylines, which gives strokes
close enough to the original pen movement for testing the pipeline end to end:
strokes -> segmentation -> model image -> recognition.
"""
import json
import sys

import numpy as np
from PIL import Image

INK_THRESHOLD = 110        # grey level below which a pixel counts as ink


def thin(ink: np.ndarray) -> np.ndarray:
    """Zhang-Suen thinning of a 0/1 image."""
    img = ink.copy().astype(np.uint8)
    changed = True
    while changed:
        changed = False
        for step in (0, 1):
            p = np.pad(img, 1)
            p2, p3, p4, p5 = p[:-2, 1:-1], p[:-2, 2:], p[1:-1, 2:], p[2:, 2:]
            p6, p7, p8, p9 = p[2:, 1:-1], p[2:, :-2], p[1:-1, :-2], p[:-2, :-2]
            ring = [p2, p3, p4, p5, p6, p7, p8, p9]
            neighbours = sum(ring)
            transitions = sum((ring[i] == 0) & (ring[(i + 1) % 8] == 1) for i in range(8))
            if step == 0:
                corner = (p2 * p4 * p6 == 0) & (p4 * p6 * p8 == 0)
            else:
                corner = (p2 * p4 * p8 == 0) & (p2 * p6 * p8 == 0)
            doomed = (img == 1) & (neighbours >= 2) & (neighbours <= 6) & (transitions == 1) & corner
            if doomed.any():
                img[doomed] = 0
                changed = True
    return img


def trace(skeleton: np.ndarray) -> list[list[tuple[int, int]]]:
    """Walk the skeleton into polylines of (row, column) pixels."""
    pixels = set(zip(*np.nonzero(skeleton)))

    def neighbours(p):
        return [(p[0] + dy, p[1] + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1)
                if (dy or dx) and (p[0] + dy, p[1] + dx) in pixels]

    todo = set(pixels)
    lines = []
    while todo:
        # start at a loose end if there is one, leftmost first
        start = min(todo, key=lambda p: (sum(n in todo for n in neighbours(p)), p[1], p[0]))
        line = [start]
        todo.discard(start)
        previous = None
        while True:
            options = [n for n in neighbours(line[-1]) if n in todo]
            if not options:
                break
            if previous is not None:        # keep going straight where possible
                heading = (line[-1][0] - previous[0], line[-1][1] - previous[1])
                options.sort(key=lambda n: -((n[0] - line[-1][0]) * heading[0] + (n[1] - line[-1][1]) * heading[1]))
            previous = line[-1]
            line.append(options[0])
            todo.discard(options[0])
        lines.append(line)
    return lines


def strokes_from_image(path: str, name: str) -> list[dict]:
    grey = np.asarray(Image.open(path).convert("L"))
    lines = [line for line in trace(thin(grey < INK_THRESHOLD)) if len(line) >= 3]
    strokes = []
    for i, line in enumerate(lines):
        kept = line[::2] + ([line[-1]] if (len(line) - 1) % 2 else [])
        strokes.append({"id": f"{name}-{i}", "tool": "pen", "color": "#20242B", "width": 2.5,
                        "points": [{"x": float(x), "y": float(y)} for (y, x) in kept]})
    return strokes


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    samples = {}
    for spec in sys.argv[1:]:
        head, path = spec.rsplit(":", 1)
        name, expected = head.split("=", 1)
        samples[name] = {"expected": expected, "strokes": strokes_from_image(path, name)}
        print(f"{name}: {len(samples[name]['strokes'])} strokes", file=sys.stderr)
    json.dump(samples, sys.stdout)
