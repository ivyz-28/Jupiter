import pytest

from app.services.latex_cleanup import clean_math, escape_text


@pytest.mark.parametrize("raw, expected", [
    ("$3+5$", "3+5"),
    (" $e = m {c^{2}}$ ", "e = m {c^{2}}"),
    ("$$x$$", "x"),
    (r"\[ a \]", "a"),
    ("$128 + 32 x^2 = 15 x", "128 + 32 x^2 = 15 x"),              # unclosed delimiter
    ("a $ b", "a b"),                                              # stray delimiter
    (r" \frac { a } { b } ", r"\frac { a } { b }"),
    ("x  ^ {  2 }", "x ^ { 2 }"),                                  # whitespace collapsed only
    (r"\frac{a}{b", r"\frac{a}{b}"),                               # open brace closed
    (r"\frac{a}{b}}}", r"\frac{a}{b}"),                            # extra braces dropped
    (r"\{ a \}", r"\{ a \}"),                                      # escaped braces untouched
    (r"\left( x \right)", r"\left( x \right)"),
    (r"\left( x", "( x"),                                          # unpaired \left removed
    (r"x \right)", "x )"),
    (r"\leftarrow x", r"\leftarrow x"),                            # not a \left
    ("", ""),
    ("$$", ""),
])
def test_clean_math(raw, expected):
    assert clean_math(raw) == expected


def test_clean_math_is_idempotent():
    for raw in ("$a_{1$", r"\left( \frac{1}{2", "x}}", "$$ y $$"):
        once = clean_math(raw)
        assert clean_math(once) == once


def test_escape_text_neutralises_tex_specials():
    assert escape_text(r"50% of $x_1 & {y}") == r"50\% of \$x\_1 \& \{y\}"
    assert escape_text("a\\b") == r"a\textbackslash{}b"


@pytest.mark.parametrize("raw, expected", [
    (r"128 + 32 \x^2 = 15 x", r"128 + 32 x^2 = 15 x"),       # real output of the pre-fix checkpoint
    (r"\x", "x"),
    (r"\S 3", r"\S 3"),                                       # \S and \P are real commands
    (r"a \\ b", r"a \\ b"),                                   # a line break is not a stranded backslash
    (r"a \, b", r"a \, b"),
    (r"\alpha + \beta", r"\alpha + \beta"),
])
def test_stranded_backslash_before_a_letter_is_the_letter(raw, expected):
    assert clean_math(raw) == expected


@pytest.mark.parametrize("raw, expected", [
    (r"28 \times + 15", "28 x + 15"),                         # real output of the pre-fix checkpoint
    (r"\times y", "x y"),
    (r"(\times + 1)", "(x + 1)"),
    (r"y = 2 \times", "y = 2 x"),
    (r"3 \times 4 = 12", r"3 \times 4 = 12"),                 # a real multiplication is left alone
    (r"5\times10^{3}", r"5\times10^{3}"),
    (r"\frac{a}{b} \times -1", r"\frac{a}{b} \times -1"),     # times minus one
])
def test_times_with_nothing_to_multiply_is_the_letter_x(raw, expected):
    assert clean_math(raw) == expected


@pytest.mark.parametrize("raw, expected", [
    # real output of the repaired checkpoint: the numerator is never closed
    (r"\frac { \sqrt { x + \sqrt { 2 8 - 3 } } { 1 5 }", r"\frac { \sqrt { x + \sqrt { 2 8 - 3 } } } { 1 5 }"),
    (r"\frac{a {b}", r"\frac{a } {b}"),
    (r"\frac{2 \pi {T_0}", r"\frac{2 \pi } {T_0}"),
    (r"\frac{a {b", r"\frac{a } {b}"),                         # two braces missing
    (r"\frac{x^{2}", r"\frac{x^{2}}"),                         # {2} is the exponent, not a denominator
    (r"\frac{\frac{a}{b}", r"\frac{\frac{a}{b}}"),             # {b} belongs to the inner fraction
    (r"\frac 1 {2", r"\frac 1 {2}"),
    (r"\sqrt{x {y}", r"\sqrt{x {y}}"),                         # no fraction: closed at the end as before
])
def test_a_missing_brace_goes_where_the_fraction_needs_it(raw, expected):
    assert clean_math(raw) == expected
    assert clean_math(expected) == expected
