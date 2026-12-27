from __future__ import annotations

import re
import unicodedata

_NOTE_MARK = re.compile(r"([⁰¹²³⁴-⁹ᵃᵇᶜᵈ])(?<=[^\W\d_⁰¹²³⁴-⁹₀-₉]{4}.)")

_HEBREW_OR_ARABIC = re.compile("[\u0590-\u08ff]")
_VOWEL_MARKS = re.compile(
    " ?[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670"
    "\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u08ca-\u08e1\u08e3-\u08ff]+"
)
_ONE_LETTER = str.maketrans("أإآٱىیئؤةۀەکۂۓ", "اااايييوهههكہے", "\u0640")


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", _NOTE_MARK.sub(r" \1", text))


def one_spelling(text: str) -> str:
    if text.isascii() or not _HEBREW_OR_ARABIC.search(text):
        return text
    return _VOWEL_MARKS.sub("", text).translate(_ONE_LETTER)


def storable(text: str) -> str:
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def as_read(name: str) -> str:
    return unicodedata.normalize("NFC", name.lower())


def class_as_read(name: str) -> str:
    return as_read(name.strip().casefold())
