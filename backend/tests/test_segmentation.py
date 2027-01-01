import json
from pathlib import Path

import pytest

from app.models.schemas import RegionKind, Stroke
from app.services.segmentation import GeometricSegmenter, line_gap

from .conftest import line_of_symbols, make_stroke

SAMPLES = json.loads((Path(__file__).parent / "data" / "handwriting_samples.json").read_text())

segment = GeometricSegmenter().segment


def test_empty_page_has_no_regions():
    assert segment("p", []) == []


def test_two_lines_are_separated_and_ordered_top_to_bottom():
    lower = line_of_symbols("b", y=140)
    upper = line_of_symbols("a", y=40)
    regions = segment("p", lower + upper)             # given out of order on purpose
    assert [r.kind for r in regions] == [RegionKind.MATH, RegionKind.MATH]
    assert [r.order for r in regions] == [0, 1]
    assert set(regions[0].stroke_ids) == {s.id for s in upper}
    assert set(regions[1].stroke_ids) == {s.id for s in lower}


def test_fraction_stays_one_line():
    # numerator, bar and denominator with small gaps between them
    strokes = line_of_symbols("num", y=40, count=2) + [make_stroke("bar", [(30, 84), (150, 85)])] \
        + line_of_symbols("den", y=92, count=2)
    assert len(segment("p", strokes)) == 1


def loose_fraction(prefix, x0, y, height=30):
    """A fraction written with the generous spacing measured on real handwriting:
    the numerator ends 0.8 symbol-heights above the bar, the denominator starts
    1.4 below it."""
    bar_y = y + height + 0.8 * height
    numerator = line_of_symbols(f"{prefix}n", y=y, count=2, height=height, x0=x0 + 10)
    bar = make_stroke(f"{prefix}bar", [(x0, bar_y), (x0 + 110, bar_y + 2)])
    denominator = line_of_symbols(f"{prefix}d", y=bar_y + 1.4 * height, count=2, height=height, x0=x0 + 10)
    return numerator + [bar] + denominator


def test_loosely_written_fraction_stays_one_line():
    assert len(segment("p", loose_fraction("f", 40, 40))) == 1


def test_fraction_inside_a_line_and_sums_of_fractions_stay_one_line():
    lhs = line_of_symbols("lhs", y=82, count=2, height=30, x0=0)            # "x =" level with the bars
    page = lhs + loose_fraction("f", 120, 40) + [make_stroke("plus", [(250, 95), (270, 95)])] \
        + loose_fraction("g", 290, 40)
    assert len(segment("p", page)) == 1


def test_long_minus_sign_does_not_glue_lines_together():
    # Three lines of writing, the middle one with a long minus sign, spaced
    # tightly enough that the lines above and below are within a bar's reach.
    line1 = line_of_symbols("a", y=40, count=8, height=30)
    line2 = line_of_symbols("b", y=100, count=3, height=30) + [make_stroke("minus", [(200, 117), (260, 118)])] \
        + line_of_symbols("c", y=100, count=3, height=30, x0=290)
    line3 = line_of_symbols("d", y=160, count=8, height=30)
    assert len(segment("p", line1 + line2 + line3)) == 3


@pytest.mark.parametrize("name", list(SAMPLES))
def test_each_real_handwriting_sample_is_one_line(name):
    strokes = [Stroke.model_validate(s) for s in SAMPLES[name]["strokes"]]
    assert len(segment("p", strokes)) == 1


def test_real_samples_written_one_under_another_split_into_lines():
    page, offset = [], 0.0
    names = list(SAMPLES)
    for name in names:
        strokes = [Stroke.model_validate(s) for s in SAMPLES[name]["strokes"]]
        top = min(p.y for s in strokes for p in s.points)
        bottom = max(p.y for s in strokes for p in s.points)
        page += [s.model_copy(update={"points": [p.model_copy(update={"y": p.y - top + offset}) for p in s.points]})
                 for s in strokes]
        offset += bottom - top + 50
    regions = segment("p", page)
    assert len(regions) == len(names)
    for region, name in zip(regions, names):
        assert all(stroke_id.startswith(name + "-") for stroke_id in region.stroke_ids)


def test_gap_scales_with_handwriting_size():
    small = line_of_symbols("s", y=0, height=16)
    large = line_of_symbols("l", y=0, height=70)
    assert line_gap(small) < line_gap(large)
    # Large writing: a 25px gap is still the same line; small writing: it is a new line.
    assert len(segment("p", large + line_of_symbols("l2", y=95, height=70))) == 1
    assert len(segment("p", small + line_of_symbols("s2", y=41, height=16))) == 2


def _symbols(prefix, y, heights, x0=120):
    """One stroke per entry in `heights`, left to right, bottoms aligned at y + max(heights)."""
    base = y + max(heights)
    return [make_stroke(f"{prefix}-{i}", [(x0 + 40 * i, base - h), (x0 + 40 * i + 18, base)])
            for i, h in enumerate(heights)]


def test_the_layout_from_the_bug_report_splits_into_three_lines():
    # "1+1=2", "5+5=10" and an integral with limits, measured from the screenshot (CSS px).
    # The integral's upper limit pokes up to within 22px of the line above.
    line1 = _symbols("a", 165, [40, 3, 28, 38, 3, 3, 30])                 # 1 + 1 = 2  (+ and = are short strokes)
    line2 = _symbols("b", 235, [35, 3, 3, 30, 35, 3, 3, 3, 35, 30])       # 5 + 5 = 1 0
    integral = [make_stroke("int", [(140, 298), (150, 408)]), make_stroke("upper", [(168, 295), (180, 310)]),
                make_stroke("lower", [(160, 402), (172, 412)])]
    line3 = integral + _symbols("c", 330, [40, 40, 14, 50, 35, 35, 3, 3, 40, 3, 38], x0=200)
    regions = segment("p", line1 + line2 + line3)
    assert len(regions) == 3
    assert {"int", "upper", "lower"} <= set(regions[2].stroke_ids)


def test_sketch_strokes_become_diagrams_and_are_grouped_by_proximity():
    box = [make_stroke(f"box-{i}", pts, tool="sketch") for i, pts in enumerate(
        [[(300, 300), (400, 300)], [(400, 300), (400, 380)], [(400, 380), (300, 380)], [(300, 380), (300, 300)]])]
    far = [make_stroke("far", [(700, 600), (760, 640)], tool="sketch")]
    regions = segment("p", line_of_symbols("a", y=40) + box + far)
    kinds = [r.kind for r in regions]
    assert kinds == [RegionKind.MATH, RegionKind.DIAGRAM, RegionKind.DIAGRAM]
    assert set(regions[1].stroke_ids) == {s.id for s in box}


def test_region_ids_depend_only_on_the_ink_in_the_region():
    line = line_of_symbols("a", y=40)
    first = segment("p", line)[0].id
    assert segment("p", list(reversed(line)))[0].id == first                       # order doesn't matter
    assert segment("p", line + line_of_symbols("b", y=200))[0].id == first          # other lines don't matter
    assert segment("p", line + [make_stroke("extra", [(300, 45), (310, 70)])])[0].id != first


def test_single_point_strokes_are_fine():
    regions = segment("p", [make_stroke("dot", [(10, 10)])])
    assert len(regions) == 1 and regions[0].bbox.width == 0
