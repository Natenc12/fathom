from __future__ import annotations

import re
import unicodedata

_NOTE_MARK = re.compile(r"(?<=[^\W\d_⁰¹²³⁴-⁹₀-₉]{4})(?=[⁰¹²³⁴-⁹ᵃᵇᶜᵈ])")


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", _NOTE_MARK.sub(" ", text))
