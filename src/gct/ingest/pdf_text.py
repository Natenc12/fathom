from __future__ import annotations

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING

from gct.ingest.scripts import scripted

if TYPE_CHECKING:
    from pypdf import PageObject

_NUMBER = re.compile(r"[+\u2212-]?[0-9]{1,3}[+\u2212-]?")
_LARGEST_SCRIPT = 0.85
_LEAST_SHIFT = 0.08
_MOST_SHIFT = 0.7
_SLASHES = ("/", "\u2044")


@dataclass(frozen=True)
class _Chunk:
    text: str
    height: float
    size: float

    def level_beside(self, base: _Chunk) -> int:
        if not 0 < self.size <= _LARGEST_SCRIPT * base.size:
            return 0
        shift = (self.height - base.height) / base.size
        if not _LEAST_SHIFT < abs(shift) < _MOST_SHIFT:
            return 0
        return 1 if shift > 0 else -1

    def continues(self, other: _Chunk) -> bool:
        return (
            not other.text[-1].isspace()
            and not self.text[0].isspace()
            and abs(self.size - other.size) < 0.05 * other.size
            and abs(self.height - other.height) < 0.05 * other.size
        )


def page_text(page: PageObject) -> str:
    chunks: list[_Chunk] = []

    def keep(
        text: str, outer: Sequence[float], inner: Sequence[float], _font: object, size: float
    ) -> None:
        if text:
            a, b, c, d, e, f = (float(each) for each in inner)
            across, up = a * outer[1] + b * outer[3], c * outer[1] + d * outer[3]
            level = abs(across) < 0.001 and up > 0
            height = e * outer[1] + f * outer[3] + outer[5]
            chunks.append(_Chunk(text, height, abs(size * up) if level else 0.0))

    text = page.extract_text(visitor_text=keep) or ""
    if "".join(chunk.text for chunk in chunks) != text:
        return text
    return "".join(_with_scripts(chunks))


def _with_scripts(chunks: Sequence[_Chunk]) -> Iterator[str]:
    base = _Chunk(" ", 0, 0)
    before = " "
    halved = False
    at = 0
    while at < len(chunks):
        chunk = chunks[at]
        attached = not before.isspace() and not chunk.text[0].isspace()
        level = chunk.level_beside(base) if attached else 0
        end = at + 1
        if level:
            while end < len(chunks) and chunks[end].continues(chunks[end - 1]):
                end += 1
        elif not chunk.text.isspace():
            base = chunk
        text = "".join(each.text for each in chunks[at:end])
        after = chunks[end] if end < len(chunks) else _Chunk(" ", 0, 0)
        halved = level != 0 and (halved or _in_a_fraction(before, after, base))
        if level and not halved and _NUMBER.fullmatch(text.strip()):
            yield scripted(text, level)
        else:
            yield text
        before = text[-1]
        at = end


def _in_a_fraction(before: str, after: _Chunk, base: _Chunk) -> bool:
    if before in _SLASHES:
        return True
    return before.isdigit() and (
        after.text[0] in _SLASHES or (after.text[0].isdigit() and after.level_beside(base) < 0)
    )
