from __future__ import annotations

import re
import unicodedata

_NOTE_MARK = re.compile(r"([⁰¹²³⁴-⁹ᵃᵇᶜᵈ])(?<=[^\W\d_⁰¹²³⁴-⁹₀-₉]{4}.)")


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", _NOTE_MARK.sub(r" \1", text))
