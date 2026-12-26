from __future__ import annotations

import re
import unicodedata

_PLAIN = (
    dict.fromkeys("[【〔〖〚⟦⟬⦋⦍⦏❲⁅", "[")
    | dict.fromkeys("]】〕〗〛⟧⟭⦌⦎⦐❳⁆", "]")
    | dict.fromkeys("SЅՏᏕᏚꓢ𐊖𐐠", "S")
    | dict.fromkeys("sѕꜱ", "s")
)
_UNSEEN_KINDS = ("Cf", "Cc", "Mn", "Me")
_UNSEEN = "\u115f\u1160\u2065\u2800\u3164\uffa0"

_MARKS = r"(?:[^\w\[\]]|_)*"
_LABEL_RE = re.compile(rf"\[{_MARKS}(?:S{_MARKS}(?:\d{_MARKS})+)+\]|\[\s*s\s*(?:\d\s*)+\]")
_READ_AS_A_CITATION_RE = re.compile(r"\[S\d+\]")
_IN_A_FORMULA_RE = re.compile(r"\[[ -~₀-₉⁰¹²³⁴-⁹⁻⁺₊₋−–′″]+\]")
_WORD_RE = re.compile(r"[^\W_]")
_MARKS_IN_LINE = r"(?:[^\w\n]|_)*"
_HEADING_RE = re.compile(
    rf"^{_MARKS_IN_LINE}(?:SOURCES|QUESTION|TOPIC|SO +FAR){_MARKS_IN_LINE}$", re.M
)
_PLACE_RE = re.compile(r"\.\s*(?:pdf|pptx)\s*,\s*p\s*\.\s*\d[\d\s]*\)", re.I)


def _ends_a_line(character: str) -> bool:
    return len(f"a{character}a".splitlines()) > 1


def _plain(text: str) -> tuple[str, list[int]]:
    seen: list[str] = []
    places: list[int] = []
    for place, character in enumerate(text):
        if character.isspace():
            plain = "\n" if _ends_a_line(character) else " "
        elif character in _UNSEEN or unicodedata.category(character) in _UNSEEN_KINDS:
            continue
        else:
            plain = "".join(_PLAIN.get(c, c) for c in unicodedata.normalize("NFKC", character))
        seen.append(plain)
        places.extend([place] * len(plain))
    return "".join(seen), places


def _without_labels(text: str, plain: str, places: list[int]) -> str:
    kept = list(text)
    line_start = looked_to = 0
    first_word = -1
    for label in _LABEL_RE.finditer(plain):
        line_end = plain.rfind("\n", looked_to, label.start())
        looked_to = label.start()
        if line_end >= 0:
            line_start = line_end + 1
        if first_word < line_start:
            found = _WORD_RE.search(plain, line_start)
            first_word = found.start() if found else len(plain)
        first, last = places[label.start()], places[label.end() - 1]
        shown = text[first : last + 1]
        in_a_formula = _IN_A_FORMULA_RE.fullmatch(shown) and not _READ_AS_A_CITATION_RE.fullmatch(
            shown
        )
        if first_word > label.start() or not in_a_formula:
            kept[first], kept[last] = "(", ")"
    return "".join(kept)


def quoted_passage(text: str) -> str:
    plain, places = _plain(text)
    if not any(each.search(plain) for each in (_LABEL_RE, _HEADING_RE, _PLACE_RE)):
        return text
    return "\n".join(f"> {line}" for line in _without_labels(text, plain, places).splitlines())


def quoted_name(name: str) -> str:
    plain, places = _plain(name)
    one_line = "".join(" " if _ends_a_line(each) else each for each in name)
    return _without_labels(one_line, plain, places)
