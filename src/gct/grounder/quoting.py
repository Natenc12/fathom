from __future__ import annotations

import re
import unicodedata

_OPENING = "[［【〔〖〚⟦⟬⦋⦍⦏❲⁅"
_CLOSING = "]］】〕〗〛⟧⟭⦌⦎⦐❳⁆"
_LOOKS_LIKE_S = "SЅՏᏕᏚꓢ𐊖𐐠"
_PLAIN = (
    dict.fromkeys(_OPENING, "[") | dict.fromkeys(_CLOSING, "]") | dict.fromkeys(_LOOKS_LIKE_S, "S")
)
_UNSEEN = ("Cf", "Cc", "Mn", "Me")

_LABEL_RE = re.compile(r"\[\s*S\s*(?:\d\s*)+\]", re.I)
_HEADING_RE = re.compile(r"^[\W_]*(?:SOURCES|QUESTION|TOPIC|SO\s+FAR)[\W_]*$", re.M)
_PLACE_RE = re.compile(r"\.\s*\w{2,5}\s*,\s*p\s*\.\s*\d[\d\s]*\)", re.I)


def _plain(text: str) -> tuple[str, list[int]]:
    seen: list[str] = []
    places: list[int] = []
    for place, character in enumerate(text):
        if character.isspace():
            plain = "\n" if len(f"a{character}a".splitlines()) > 1 else " "
        elif unicodedata.category(character) in _UNSEEN:
            continue
        else:
            plain = _PLAIN.get(character) or unicodedata.normalize("NFKC", character)
        seen.append(plain)
        places.extend([place] * len(plain))
    return "".join(seen), places


def _without_labels(text: str, plain: str, places: list[int]) -> str:
    kept = list(text)
    for label in _LABEL_RE.finditer(plain):
        kept[places[label.start()]] = "("
        kept[places[label.end() - 1]] = ")"
    return "".join(kept)


def quoted_passage(text: str) -> str:
    plain, places = _plain(text)
    if not any(each.search(plain) for each in (_LABEL_RE, _HEADING_RE, _PLACE_RE)):
        return text
    return "\n".join(f"> {line}" for line in _without_labels(text, plain, places).splitlines())


def quoted_name(name: str) -> str:
    plain, places = _plain(name)
    one_line = "".join(" " if len(f"a{each}a".splitlines()) > 1 else each for each in name)
    return _without_labels(one_line, plain, places)
