from __future__ import annotations

import unicodedata


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", text)


def storable(text: str) -> str:
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def as_read(name: str) -> str:
    return unicodedata.normalize("NFC", name.lower())
