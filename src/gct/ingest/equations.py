from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

from gct.ingest.scripts import IN_AN_EQUATION, Piece, joined, written

UNREAD = "[equation]"
EQUATION = "{http://schemas.microsoft.com/office/drawing/2010/main}m"

_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
_MATHS_LETTERS = re.compile("[\U0001d400-\U0001d7ff\u210e]")
_RELATIONS = re.compile("([=≈≠≤≥<>≡∝]+)")
_ONE_TERM = re.compile(r"[^\W_]+")
_CLEAR_UNDER_A_LINE = re.compile(r"\d+|d?[^\W\d_]|[a-z]{4,}")
_VISIBLE = {*"()[]{}|‖⌈⌉⌊⌋⟨⟩〈〉"}
_CARRIES_ON = tuple("=≈≠≤≥<>≡∝+-\u2212±")
_CLOSES = {"(": ")", "[": "]", "{": "}", "|": "|", "‖": "‖", "⟨": "⟩", "〈": "〉"}
_OPENS = {closing: opening for opening, closing in _CLOSES.items()}
_ROWS = ("eqArr", "m")
_GET_BRACKETS = ("f", *_ROWS)
_ROOTS = {"": "√", "2": "√", "3": "∛", "4": "∜"}
_NEEDS_NO_BRACKETS = {"r", "acc", "bar"}
_MOST_WORK = 50_000
_MOST_DEPTH = 100
_LETTERS_A_PART = 10
_STRUCK_OUT = ("strikeH", "strikeV", "strikeBLTR", "strikeTLBR")


class _Strange(Exception):
    pass


def equation_pieces(element, *, alone: bool = False) -> list[Piece]:
    try:
        return joined(
            (_spaced(text) if level == 0 else text, level)
            for text, level in _inside(element, alone=alone)
        )
    except Exception:
        return [(UNREAD, 0)]


def keep_within_bounds(tree) -> None:
    from lxml import etree

    left = _MOST_WORK
    for equation in list(tree.iter(EQUATION)):
        depth = 0
        for event, part in etree.iterwalk(equation, events=("start", "end")):
            if event == "end":
                depth -= 1
                continue
            depth += 1
            left -= 1 + len(part.text or "") // _LETTERS_A_PART
            if left <= 0 or depth > _MOST_DEPTH:
                equation.insert(0, etree.Element(f"{_M}unread"))
                break


def _spaced(text: str) -> str:
    first, *others = _RELATIONS.split(text)
    if not others:
        return text
    *middle, last = others
    parts = [first.rstrip(), *(part.strip() for part in middle), last.lstrip()]
    return "".join(f" {part} " if at % 2 else part for at, part in enumerate(parts))


def _says_something(pieces: list[Piece]) -> bool:
    return any(text.strip() for text, _ in pieces)


def _children(element) -> list:
    return [each for each in element.iterchildren("*") if not _name(each).endswith("Pr")]


def _inside(element, *, alone: bool = False) -> list[Piece]:
    children = _children(element)
    read = []
    for child in children:
        name = _name(child)
        if name in ("oMathPara", "oMath", "box", "e"):
            pieces = _inside(child, alone=alone and len(children) == 1)
        else:
            reader = _READERS.get(name)
            if reader is None:
                raise _Strange(name)
            pieces = reader(child)
        if _says_something(pieces):
            read.append((name, pieces))
    if alone and len(read) == 1:
        return joined(read[0][1])
    together: list[Piece] = []
    for number, (name, pieces) in enumerate(read):
        together += [("; ", 0)] if number and name == "oMath" else []
        together += _bracketed(pieces) if name in _GET_BRACKETS else pieces
    return together


def _name(element) -> str:
    return element.tag.removeprefix(_M)


def _part(element, name: str, *, alone: bool = False) -> list[Piece]:
    found = element.find(f"{_M}{name}")
    return [] if found is None else _inside(found, alone=alone)


def _needed(element, name: str, *, alone: bool = False) -> list[Piece]:
    pieces = _part(element, name, alone=alone)
    if not _says_something(pieces):
        raise _Strange(name)
    return pieces


def _setting(element, name: str, default: str) -> str:
    found = element.find(f"{_M}{_name(element)}Pr/{_M}{name}")
    return default if found is None else found.get(f"{_M}val", "")


def _is_on(element, name: str) -> bool:
    found = element.find(f"{_M}{_name(element)}Pr/{_M}{name}")
    return found is not None and found.get(f"{_M}val", "1") not in ("0", "off", "false")


def _script(element, name: str, level: int) -> list[Piece]:
    text = written(_part(element, name, alone=True)).strip()
    return [(text, level * IN_AN_EQUATION)] if text else []


def _bracketed(pieces: list[Piece]) -> list[Piece]:
    return [("(", 0), *pieces, (")", 0)]


def _enclosed(element, name: str) -> list[Piece]:
    return _once_bracketed(element, name, _needed(element, name))


def _once_bracketed(element, name: str, pieces: list[Piece]) -> list[Piece]:
    only = _only(element.find(f"{_M}{name}"))
    if only is None or not (_name(only) in _GET_BRACKETS or _is_in_brackets(only)):
        return _bracketed(pieces)
    return pieces


def _is_in_brackets(element) -> bool:
    ends = (_setting(element, "begChr", "("), _setting(element, "endChr", ")"))
    return _name(element) == "d" and _VISIBLE.issuperset(ends)


def _only(element):
    parts = [
        each
        for each in _children(element)
        if _name(each) != "r" or "".join(each.itertext()).strip()
    ]
    if len(parts) != 1:
        return None
    return _only(parts[0]) if _name(parts[0]) in ("box", "e") else parts[0]


def _term(element, name: str, clear: re.Pattern[str]) -> list[Piece]:
    pieces = _needed(element, name)
    on_the_line = "".join(text for text, level in pieces if level == 0)
    return pieces if clear.fullmatch(on_the_line) else _once_bracketed(element, name, pieces)


def _base(element) -> list[Piece]:
    parts = {_name(each) for each in _children(element.find(f"{_M}e"))}
    return _needed(element, "e") if parts <= _NEEDS_NO_BRACKETS else _enclosed(element, "e")


def _run(element) -> list[Piece]:
    if any(each.tag not in (f"{_M}rPr", f"{_A}rPr", f"{_M}t") for each in element):
        raise _Strange("run")
    looks = element.find(f"{_A}rPr")
    if looks is not None and (
        looks.get("strike", "noStrike") != "noStrike" or looks.get("baseline", "0") != "0"
    ):
        raise _Strange("run")
    text = "".join(each.text or "" for each in element.iterchildren(f"{_M}t"))
    text = _MATHS_LETTERS.sub(lambda each: unicodedata.normalize("NFKC", each[0]), text)
    if element.find(f"{_M}rPr/{_M}brk") is not None:
        text = f"{' ' if text.strip().startswith(_CARRIES_ON) else '; '}{text}"
    return [(text, 0)]


def _framed(element) -> list[Piece]:
    if any(_is_on(element, each) for each in _STRUCK_OUT):
        raise _Strange("borderBox")
    return _inside(element.find(f"{_M}e"))


def _fraction(element) -> list[Piece]:
    if _setting(element, "type", "bar") == "noBar":
        raise _Strange("noBar")
    over = _term(element, "num", _ONE_TERM)
    return [*over, ("/", 0), *_term(element, "den", _CLEAR_UNDER_A_LINE)]


def _scripts(element) -> list[Piece]:
    return [*_base(element), *_script(element, "sub", -1), *_script(element, "sup", 1)]


def _scripts_before(element) -> list[Piece]:
    before = [*_script(element, "sup", 1), *_script(element, "sub", -1)]
    return [(" ", 0), *before, *_base(element)]


def _root(element) -> list[Piece]:
    hidden = _is_on(element, "degHide")
    degree = "" if hidden else written(_part(element, "deg")).strip()
    under = _enclosed(element, "e")
    if degree in _ROOTS:
        return [(_ROOTS[degree], 0), *under]
    return [*under, (f"1/{degree}" if len(degree) == 1 else f"1/({degree})", IN_AN_EQUATION)]


def _sum(element) -> list[Piece]:
    sign = _setting(element, "chr", "∫")
    if not sign.strip():
        raise _Strange("nary")
    under = [] if _is_on(element, "subHide") else _script(element, "sub", -1)
    over = [] if _is_on(element, "supHide") else _script(element, "sup", 1)
    return [(sign, 0), *under, *over, (" ", 0), *_part(element, "e")]


def _brackets(element) -> list[Piece]:
    between = _setting(element, "sepChr", "|")
    opening, closing = _setting(element, "begChr", "("), _setting(element, "endChr", ")")
    parts = list(element.iterchildren(f"{_M}e"))
    only = _only(parts[0]) if len(parts) == 1 else None
    if only is None or _name(only) not in _ROWS:
        inside = [_inside(part) for part in parts]
    else:
        inside = [_READERS[_name(only)](only)]
        opening = opening or _OPENS.get(closing, "(")
        closing = closing or _CLOSES.get(opening, "")
        if not _VISIBLE.issuperset((opening, closing)):
            raise _Strange("brackets")
    pieces = [(opening, 0)]
    for number, part in enumerate(inside):
        pieces += [(between, 0)] if number else []
        pieces += part
    return [*pieces, (closing, 0)]


def _function(element) -> list[Piece]:
    return [*_needed(element, "fName"), *_enclosed(element, "e")]


def _accented(mark: str, element) -> list[Piece]:
    text = written(_part(element, "e")).strip()
    if len(text) != 1 or len(mark) != 1 or not unicodedata.combining(mark):
        raise _Strange("accent")
    return [(unicodedata.normalize("NFC", text + mark), 0)]


def _bar(element) -> list[Piece]:
    return _accented("\u0304" if _setting(element, "pos", "bot") == "top" else "\u0332", element)


def _limit(level: int, element) -> list[Piece]:
    return [*_base(element), *_script(element, "lim", level)]


def _listed(parts: Iterable, between: str, separators: str) -> list[Piece]:
    pieces: list[Piece] = []
    for number, part in enumerate(parts):
        inside = [(text.replace("&", ""), level) for text, level in _inside(part)]
        if any(mark in text for text, _ in inside for mark in separators):
            raise _Strange("list")
        pieces += [(between, 0)] if number else []
        pieces += inside
    return pieces


def _stack(element) -> list[Piece]:
    return _listed(element.iterchildren(f"{_M}e"), "; ", ";")


def _matrix(element) -> list[Piece]:
    pieces: list[Piece] = []
    for number, row in enumerate(element.iterchildren(f"{_M}mr")):
        pieces += [("; ", 0)] if number else []
        pieces += _listed(row.iterchildren(f"{_M}e"), ", ", ",;")
    return pieces


_READERS = {
    "r": _run,
    "borderBox": _framed,
    "f": _fraction,
    "sSub": _scripts,
    "sSup": _scripts,
    "sSubSup": _scripts,
    "sPre": _scripts_before,
    "rad": _root,
    "nary": _sum,
    "d": _brackets,
    "func": _function,
    "acc": lambda element: _accented(_setting(element, "chr", "\u0302"), element),
    "bar": _bar,
    "limLow": lambda element: _limit(-1, element),
    "limUpp": lambda element: _limit(1, element),
    "eqArr": _stack,
    "m": _matrix,
}
