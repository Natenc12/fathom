from __future__ import annotations

import unicodedata


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", text)


def as_read(name: str) -> str:
    return unicodedata.normalize("NFC", name.lower())


def class_as_read(name: str) -> str:
    return as_read(name.strip().casefold())
