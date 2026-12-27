from __future__ import annotations

import re
import unicodedata

_NOTE_MARK = re.compile(r"([⁰¹²³⁴-⁹ᵃᵇᶜᵈ])(?<=[^\W\d_⁰¹²³⁴-⁹₀-₉]{4}.)")


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", _NOTE_MARK.sub(r" \1", text))


def storable(text: str) -> str:
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def as_read(name: str) -> str:
    return unicodedata.normalize("NFC", name.lower())
