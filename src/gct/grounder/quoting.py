from __future__ import annotations

import re
import unicodedata

_PLAIN = (
    dict.fromkeys("[【〔〖〚⟦⟬⦋⦍⦏❲⁅", "[")
    | dict.fromkeys("]】〕〗〛⟧⟭⦌⦎⦐❳⁆", "]")
    | dict.fromkeys("SЅՏᏕᏚꓢ𐊖𐐠", "S")
    | dict.fromkeys("sѕꜱ", "s")
)
_UNSEEN_KINDS = ("Cf", "Mn")
_UNSEEN = "\u115f\u1160\u2065\u2800\u3164\uffa0"

_MARKS = r"(?:[^\w\[\]]|_)*"
_LABEL_RE = re.compile(rf"\[{_MARKS}(?:S{_MARKS}(?:\d{_MARKS})+)+\]", re.I)
_READ_AS_A_CITATION_RE = re.compile(r"\[S\d+\]")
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
    for label in _LABEL_RE.finditer(plain):
        first, last = places[label.start()], places[label.end() - 1]
        before = plain[plain.rfind("\n", 0, label.start()) + 1 : label.start()]
        starts_its_line = not any(each.isalnum() for each in before)
        if starts_its_line or _READ_AS_A_CITATION_RE.fullmatch(text, first, last + 1):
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
