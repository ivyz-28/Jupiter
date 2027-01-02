import shutil

import pytest

from app.api.compile import FULL_WIDTH_PX
from app.models.schemas import BoundingBox, PageDocument, RecognitionResult, Region
from app.services import compiler
from app.services.latex_assembly import PREAMBLE, assemble_document

from .conftest import REPO_ROOT, needs_latex


def page_with(*lines, page_id="page-1"):
    """A page whose results are the given (kind, latex) pairs, in order."""
    regions, results = [], []
    for order, (kind, latex) in enumerate(lines):
        region_id = f"{page_id}-r{order}"
        regions.append(Region(id=region_id, page_id=page_id, kind=kind, order=order,
                              bbox=BoundingBox(x0=0, y0=order * 50, x1=300, y1=order * 50 + 30)))
        results.append(RecognitionResult(region_id=region_id, kind=kind, latex=latex, raw_model_output=latex))
    return PageDocument(page_id=page_id, session_id="s", regions=regions, results=results)


def test_assembled_document_structure():
    page = page_with(("math", "a+b"), ("diagram", ""), ("math", ""), ("math", r"\frac{1}{2}"))
    tex = assemble_document([page], title="Fourier & friends: 50%", author="I_Z",
                            diagram_files={"page-1-r1": ("page-1-fig.png", 0.4)})
    assert tex.index("a+b") < tex.index("page-1-fig.png") < tex.index(r"\frac{1}{2}")
    assert "\\[\na+b\n\\]" in tex
    assert r"\includegraphics[width=0.40\linewidth]{page-1-fig.png}" in tex
    assert r"\title{Fourier \& friends: 50\%}" in tex and r"\author{I\_Z}" in tex
    assert tex.count(r"\[") == 2                       # the empty line produced nothing


def test_the_pdf_has_the_shape_of_a_page():
    ink = (REPO_ROOT / "frontend" / "src" / "lib" / "ink.js").read_text()
    assert f"PAGE_WIDTH = {FULL_WIDTH_PX:.0f};" in ink and "a4paper" in PREAMBLE


def test_results_are_emitted_in_reading_order_not_list_order():
    page = page_with(("math", "FIRST"), ("math", "SECOND"))
    page.results.reverse()
    tex = assemble_document([page], "t", "")
    assert tex.index("FIRST") < tex.index("SECOND")


def test_pages_are_separated():
    tex = assemble_document([page_with(("math", "a")), page_with(("math", "b"), page_id="page-2")], "t", "")
    assert tex.index("a\n") < tex.index(r"\newpage") < tex.index("b\n")


def test_blank_pages_leave_no_sheet_with_only_the_title():
    blank, unread = page_with(), page_with(("math", ""), page_id="page-2")
    a, b = page_with(("math", "a"), page_id="page-3"), page_with(("math", "b"), page_id="page-5")
    tex = assemble_document([blank, unread, a, blank, b, blank], "t", "")
    assert tex.count(r"\newpage") == 1 and tex.index(r"\maketitle") < tex.index("a\n") < tex.index(r"\newpage") < tex.index("b\n")


def test_verbatim_regions_are_escaped_source_not_math():
    page = page_with(("math", r"\frac{a}{"))
    tex = assemble_document([page], "t", "", verbatim_regions={"page-1-r0"})
    assert r"\[" not in tex
    assert r"\textbackslash{}frac\{a\}\{" in tex


def _compile(tmp_path, page, title="Notes"):
    def build(verbatim):
        return assemble_document([page], title, "", verbatim_regions=verbatim)
    math = {r.region_id: r.latex for r in page.results if r.kind == "math" and r.latex}
    return compiler.compile_document(tmp_path / "job", "job", build, math)


@needs_latex
def test_good_document_compiles(tmp_path):
    result = _compile(tmp_path, page_with(("math", r"\int_0^2 x^2\,dx = \frac{8}{3}"), ("math", "e = mc^2")))
    assert result.success and result.pdf_available and result.fallback_regions == 0
    assert (tmp_path / "job" / "job.pdf").read_bytes().startswith(b"%PDF")
    assert result.engine in ("tectonic", "pdflatex")


@needs_latex
@pytest.mark.parametrize("broken", [
    r"\x^^ = \ox s",                 # unknown commands, double superscript
    r"\frac{a}{b",                   # unbalanced (as if clean-up had been skipped)
    r"a \right) + \left( b",         # unpaired \left / \right
    r"x_1_2",                        # double subscript
    r"\begin{array}{ll} a & b",      # unclosed environment
])
def test_a_line_that_does_not_compile_is_boxed_and_the_rest_still_typesets(tmp_path, broken):
    page = page_with(("math", "a^2 + b^2 = c^2"), ("math", broken), ("math", r"\sqrt{2}"))
    result = _compile(tmp_path, page)
    assert result.success and result.pdf_available
    assert result.fallback_regions == 1
    assert "1 line could not be typeset" in result.message
    tex = (tmp_path / "job" / "job.tex").read_text()
    assert "a^2 + b^2 = c^2" in tex and r"\sqrt{2}" in tex
    assert "did not compile" in tex
    assert (tmp_path / "job" / "job.pdf").exists()


@needs_latex
def test_a_failed_compile_never_leaves_a_stale_pdf(tmp_path):
    assert _compile(tmp_path, page_with(("math", "x"))).success
    assert (tmp_path / "job" / "job.pdf").exists()

    def build(verbatim):
        return r"\documentclass{article}\begin{document}\undefinedcommand\end{document}"
    result = compiler.compile_document(tmp_path / "job", "job", build, {})
    assert not result.success and not result.pdf_available and result.tex_available
    assert not (tmp_path / "job" / "job.pdf").exists()
    assert "could not compile" in result.message and result.log_tail


def test_without_a_latex_engine_the_tex_is_still_saved(tmp_path, monkeypatch):
    monkeypatch.setattr(shutil, "which", lambda name: None)
    result = _compile(tmp_path, page_with(("math", "x")))
    assert not result.success and result.engine is None and result.tex_available
    assert "brew install tectonic" in result.message
    assert "x" in (tmp_path / "job" / "job.tex").read_text()
