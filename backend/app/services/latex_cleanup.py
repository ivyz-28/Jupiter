"""Tidying the recognizer's raw output into a math body.

The model writes things like `$3+5$`, ` \\frac { a } { b } ` or an expression
with a brace left open. `clean_math` turns that into a body that can go
straight between math delimiters. It repairs structure (delimiters, spacing,
bracket balance) and two symbol slips that are never right as written:

* `\\x` -- a backslash stranded in front of a single letter. No math-mode
  command is spelled like that (bar `\\S` and `\\P`), so it is the letter.
* `\\times` with nothing to multiply (`28 \\times + 15`) -- handwritten x and
  the times sign look alike, and an operator next to `+`, `=` or the edge of
  the expression can only be the letter x.

Whether the result really typesets is decided later by actually compiling it
(see compiler.py), which is the only reliable test.
"""
from __future__ import annotations

import re

_SPACES = re.compile(r"\s+")
_LEFT_RIGHT = re.compile(r"\\(left|right)(?![a-zA-Z])")
# A backslash + one letter that isn't a math-mode command (\S and \P are).
_STRANDED_BACKSLASH = re.compile(r"(?<!\\)\\([A-OQRT-Za-z])(?![A-Za-z])")
# \times with no left operand (start, open bracket, operator) or no right one.
_TIMES_AS_LETTER = re.compile(
    r"(?:(?<=^)|(?<=[(=+\-<>,]))(\s*)\\times(?![A-Za-z])"       # nothing on the left
    r"|\\times(?![A-Za-z])(?=\s*(?:$|[)=+<>,]))"                   # nothing on the right (a minus may be unary)
)


def _strip_delimiters(text: str) -> str:
    text = text.strip()
    for opener, closer in (("$$", "$$"), ("$", "$"), (r"\[", r"\]"), (r"\(", r"\)")):
        if text.startswith(opener):
            text = text[len(opener):]
            if text.endswith(closer):
                text = text[: -len(closer)]
            break
    # Any `$` left is stray (an unclosed or doubled delimiter): math mode is
    # supplied by the document, so they can only do harm.
    return re.sub(r"(?<!\\)\$", "", text).strip()


# What a missing `}` must not be put after: the next group is an argument there.
_TAKES_GROUP = re.compile(r"(?:[\^_]|\\(?:[dt]?frac|sqrt|mbox|text\w*|math\w+|operatorname|overline|bar|hat|vec))\s*$")
_FRAC = re.compile(r"\\[dt]?frac(?![A-Za-z])")


def _argument_end(text: str, i: int) -> int | None:
    """Index just after the TeX argument starting at i, or None if there is none."""
    while i < len(text) and text[i] == " ":
        i += 1
    if i == len(text) or text[i] == "}":
        return None
    if text[i] != "{":
        command = re.match(r"\\(?:[A-Za-z]+|.)", text[i:])
        return i + (command.end() if command else 1)
    depth = 0
    while i < len(text):
        if text[i] == "\\":
            i += 1
        elif text[i] in "{}":
            depth += 1 if text[i] == "{" else -1
            if depth == 0:
                return i + 1
        i += 1
    return None


def _fractions_complete(text: str) -> bool:
    for frac in _FRAC.finditer(text):
        end = _argument_end(text, frac.end())
        if end is None or _argument_end(text, end) is None:
            return False
    return True


def _close_open_braces(text: str, missing: int) -> str:
    """Add the missing closing braces: at the end, unless that leaves a \\frac
    without a denominator and closing the numerator earlier gives it one."""
    closed = text + "}" * missing
    if missing and not _fractions_complete(closed):
        for i in range(len(text) - 1, 0, -1):
            if text[i] == "{" and text[i - 1] != "\\" and not _TAKES_GROUP.search(text[:i]):
                candidate = text[:i] + "} " + text[i:] + "}" * (missing - 1)
                if _fractions_complete(candidate):
                    return candidate
    return closed


def _balance_braces(text: str) -> str:
    """Drop closing braces that close nothing; close the ones left open."""
    out = []
    depth = 0
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == "\\" and i + 1 < len(text):      # \{ \} \\ and friends are not grouping
            out.append(text[i:i + 2])
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            if depth == 0:
                i += 1
                continue
            depth -= 1
        out.append(ch)
        i += 1
    return _close_open_braces("".join(out), depth)


def _balance_left_right(text: str) -> str:
    """`\\left` without its `\\right` (or the reverse) is a fatal TeX error.
    If they don't pair up, fall back to plain delimiters."""
    kinds = _LEFT_RIGHT.findall(text)
    depth = 0
    for kind in kinds:
        depth += 1 if kind == "left" else -1
        if depth < 0:
            break
    if depth != 0:
        return _LEFT_RIGHT.sub("", text)
    return text


def _fix_symbol_slips(text: str) -> str:
    text = _STRANDED_BACKSLASH.sub(r"\1", text)
    return _TIMES_AS_LETTER.sub(lambda m: (m.group(1) or "") + "x", text)


def clean_math(raw: str) -> str:
    """Raw model output -> math body without delimiters ("" if nothing usable)."""
    text = _strip_delimiters(raw or "")
    text = _SPACES.sub(" ", text)
    text = _fix_symbol_slips(text)
    text = _balance_braces(text)
    text = _balance_left_right(text)
    return text.strip()


_TEX_SPECIALS = {
    "\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&", "#": r"\#",
    "%": r"\%", "_": r"\_", "^": r"\textasciicircum{}", "~": r"\textasciitilde{}",
}


def escape_text(text: str) -> str:
    """Make arbitrary text safe to place in a LaTeX document."""
    return "".join(_TEX_SPECIALS.get(ch, ch) for ch in text)
