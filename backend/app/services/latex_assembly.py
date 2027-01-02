"""Assembly: recognized pages -> one LaTeX document.

Each handwriting line becomes a displayed equation; each sketch becomes an
image. A line whose LaTeX does not compile (the recognizer is not perfect) is
set as its source text in a box instead, so one bad line never costs you the
whole PDF. Which lines those are is decided by compiler.py.
"""
from __future__ import annotations

from app.models.schemas import PageDocument, RecognitionResult, RegionKind
from app.services.latex_cleanup import escape_text

PREAMBLE = r"""\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb,amsfonts}
\usepackage{graphicx}
\usepackage[margin=1in]{geometry}
\usepackage{parskip}
"""


def math_block(latex: str) -> str:
    return "\\[\n" + latex + "\n\\]\n"


def verbatim_block(result: RecognitionResult) -> str:
    source = escape_text(result.latex or result.raw_model_output or "")
    return ("% The recognized LaTeX for this line did not compile; shown as source.\n"
            "\\begin{center}\\fbox{\\parbox{0.9\\linewidth}{\\footnotesize\\ttfamily\\raggedright "
            + source + "}}\\end{center}\n")


def diagram_block(filename: str, width_fraction: float) -> str:
    return ("\\begin{center}\n"
            f"\\includegraphics[width={width_fraction:.2f}\\linewidth]{{{filename}}}\n"
            "\\end{center}\n")


def single_line_document(latex: str) -> str:
    """A minimal document holding one math line, to check that it compiles."""
    return PREAMBLE + "\\begin{document}\n" + math_block(latex) + "\\end{document}\n"


def assemble_document(pages: list[PageDocument], title: str, author: str,
                      diagram_files: dict[str, tuple[str, float]] | None = None,
                      verbatim_regions: set[str] | None = None) -> str:
    """
    diagram_files     region id -> (image filename, width as a fraction of the line)
    verbatim_regions  region ids to set as source text instead of math
    """
    diagram_files = diagram_files or {}
    verbatim_regions = verbatim_regions or set()

    filled = []
    for page in pages:
        body = []
        order = {region.id: region.order for region in page.regions}
        for result in sorted(page.results, key=lambda r: order.get(r.region_id, 0)):
            if result.kind == RegionKind.DIAGRAM:
                if result.region_id in diagram_files:
                    body.append(diagram_block(*diagram_files[result.region_id]))
            elif result.region_id in verbatim_regions:
                body.append(verbatim_block(result))
            elif result.latex:
                body.append(math_block(result.latex))
        if body:                # a blank first page would leave a sheet with nothing but the title
            filled.append("\n".join(body))

    return (PREAMBLE
            + f"\\title{{{escape_text(title.strip() or 'Untitled Notes')}}}\n"
            + f"\\author{{{escape_text(author.strip())}}}\n"
            + "\\date{\\today}\n\\begin{document}\n\\maketitle\n\n"
            + "\n\\newpage\n\n".join(filled)
            + "\n\\end{document}\n")
