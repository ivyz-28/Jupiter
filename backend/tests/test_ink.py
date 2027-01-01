import numpy as np

from app.services.ink import render_for_model, render_in_colour

from .conftest import make_stroke


def ink_fraction(image):
    return float((np.asarray(image.convert("L")) < 128).mean())


def test_model_image_is_black_on_white_and_fits_the_training_frame():
    strokes = [make_stroke("a", [(0, 0), (300, 60)], color="#FF0000", width=9)]
    image = render_for_model(strokes)
    assert image.mode == "RGB"
    assert image.size == (451 + 20, round(60 * 451 / 300) + 20)
    pixels = np.asarray(image)
    assert pixels[0, 0].tolist() == [255, 255, 255]                 # white margin
    assert (pixels.max(axis=2) - pixels.min(axis=2)).max() == 0     # grey only: the pen colour is ignored
    assert 0.002 < ink_fraction(image) < 0.05


def test_model_image_looks_the_same_at_any_writing_size():
    small = [make_stroke("a", [(10, 10), (60, 30)]), make_stroke("b", [(60, 10), (10, 30)])]
    big = [make_stroke("a", [(40, 40), (240, 120)]), make_stroke("b", [(240, 40), (40, 120)])]
    a, b = render_for_model(small), render_for_model(big)
    assert a.size == b.size
    assert np.abs(np.asarray(a, dtype=int) - np.asarray(b, dtype=int)).mean() < 1.0


def test_tall_ink_is_limited_by_height():
    image = render_for_model([make_stroke("a", [(0, 0), (20, 400)])])
    assert image.size[1] == 336 + 20


def test_a_single_dot_renders_without_being_blown_up():
    image = render_for_model([make_stroke("dot", [(5, 5)])])
    assert image.size == (20, 20) and ink_fraction(image) > 0


def test_colour_render_keeps_the_pen_colour():
    image = render_in_colour([make_stroke("a", [(0, 0), (100, 0)], color="#FF0000", width=6)], scale=2, margin=10)
    assert image.size == (240, 40)
    assert image.getpixel((120, 20)) == (255, 0, 0)


def test_colour_render_caps_huge_pages():
    image = render_in_colour([make_stroke("a", [(0, 0), (20000, 100)])], scale=2)
    assert max(image.size) <= 6000
