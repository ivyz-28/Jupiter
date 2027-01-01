"""Compilation: LaTeX source -> PDF, with a per-line safety net.

Uses `tectonic` if it is installed (self-contained, no TeX Live needed) and
otherwise `pdflatex`. With neither, the .tex is still written and can be
downloaded.

The recognizer sometimes emits LaTeX that doesn't compile. If the whole
document fails, every math line is test-compiled on its own, the failing ones
are replaced by their source text in a box, and the document is compiled
again. A PDF therefore always comes out as long as a LaTeX engine exists.
"""
from __future__ import annotations

import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable

from app.core.config import settings
from app.models.schemas import CompileResult
from app.services.latex_assembly import single_line_document

INSTALL_HINT = ("No LaTeX engine was found. Install one and compile again:\n"
                "  macOS:  brew install tectonic\n"
                "  Linux:  sudo apt install texlive-latex-extra\n"
                "The .tex source was saved and can be downloaded.")


def find_engine() -> str | None:
    for engine in dict.fromkeys((settings.preferred_latex_engine, "tectonic", "pdflatex")):
        if shutil.which(engine):
            return engine
    return None


def _run(engine: str, tex_path: Path) -> tuple[bool, str]:
    """Compiles tex_path next to itself. Returns (pdf produced, tail of the log)."""
    out_dir = tex_path.parent
    pdf_path = tex_path.with_suffix(".pdf")
    pdf_path.unlink(missing_ok=True)            # never let an old PDF pass for a new one
    if engine == "tectonic":
        command = ["tectonic", "--outdir", str(out_dir), str(tex_path)]
    else:
        command = ["pdflatex", "-interaction=nonstopmode", "-halt-on-error",
                   "-output-directory", str(out_dir), str(tex_path)]
    try:
        process = subprocess.run(command, capture_output=True, text=True, errors="replace",
                                 cwd=out_dir, timeout=settings.compile_timeout_seconds)
        log = process.stdout + process.stderr
        ok = process.returncode == 0 and pdf_path.exists()
    except subprocess.TimeoutExpired:
        log, ok = f"{engine} timed out after {settings.compile_timeout_seconds}s", False
    if not ok:
        pdf_path.unlink(missing_ok=True)
    return ok, "\n".join(log.splitlines()[-25:])


def _compiles(engine: str, latex: str) -> bool:
    with tempfile.TemporaryDirectory(prefix="jupiter-check-") as folder:
        tex_path = Path(folder) / "check.tex"
        tex_path.write_text(single_line_document(latex), encoding="utf-8")
        return _run(engine, tex_path)[0]


def failing_regions(engine: str, math_by_region: dict[str, str]) -> set[str]:
    """Region ids whose LaTeX does not compile on its own."""
    items = list(math_by_region.items())
    with ThreadPoolExecutor(max_workers=4) as pool:
        verdicts = list(pool.map(lambda item: _compiles(engine, item[1]), items))
    return {region_id for (region_id, _), ok in zip(items, verdicts) if not ok}


def compile_document(job_dir: Path, job_name: str, build: Callable[[set[str]], str],
                     math_by_region: dict[str, str]) -> CompileResult:
    """
    build(verbatim_regions) -> LaTeX source, with those regions set as source text
    math_by_region          region id -> math body, for the per-line check
    """
    job_dir.mkdir(parents=True, exist_ok=True)
    tex_path = job_dir / f"{job_name}.tex"
    tex_path.write_text(build(set()), encoding="utf-8")

    engine = find_engine()
    if engine is None:
        (job_dir / f"{job_name}.pdf").unlink(missing_ok=True)
        return CompileResult(success=False, engine=None, tex_available=True, message=INSTALL_HINT)

    ok, log = _run(engine, tex_path)
    if ok:
        return CompileResult(success=True, engine=engine, pdf_available=True, tex_available=True, log_tail=log)

    bad = failing_regions(engine, math_by_region)
    if bad:
        tex_path.write_text(build(bad), encoding="utf-8")
        ok, log = _run(engine, tex_path)
        if ok:
            plural = "s" if len(bad) != 1 else ""
            return CompileResult(success=True, engine=engine, pdf_available=True, tex_available=True,
                                 fallback_regions=len(bad), log_tail=log,
                                 message=f"{len(bad)} line{plural} could not be typeset and "
                                         f"{'are' if plural else 'is'} shown as source text.")
    return CompileResult(success=False, engine=engine, tex_available=True, log_tail=log,
                         message=f"{engine} could not compile the document; see the log.")
