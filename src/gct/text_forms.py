from __future__ import annotations

import unicodedata


def comparable(text: str) -> str:
    return unicodedata.normalize("NFKC", text)


def storable(text: str) -> str:
    """Half a character, as in text cut in the middle of an emoji, becomes a replacement mark."""
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
