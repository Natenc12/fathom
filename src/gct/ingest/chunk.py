from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from gct.ingest.parse import NOTES_HEADING, ParsedUnit, split_slide

CHUNK_SIZE_WORDS = 250
CHUNK_OVERLAP_WORDS = 40

assert 0 <= CHUNK_OVERLAP_WORDS < CHUNK_SIZE_WORDS, "overlap must be in [0, size)"

SLIDE_TEXT_POSITION = 0
SPEAKER_NOTES_POSITION = 1

_NOT_A_TAB = re.compile(r"[^\t]")


@dataclass(frozen=True)
class TextChunk:
    text: str
    file: str
    page_or_slide: int


def chunk_units(
    units: list[ParsedUnit],
    *,
    size: int = CHUNK_SIZE_WORDS,
    overlap: int = CHUNK_OVERLAP_WORDS,
) -> list[TextChunk]:
    if not (0 <= overlap < size):
        raise ValueError(f"overlap must be in [0, size); got overlap={overlap}, size={size}")

    chunks: list[TextChunk] = []
    for unit in units:
        chunks.extend(_chunk_one(unit, size, overlap))
    return chunks


def _chunk_one(unit: ParsedUnit, size: int, overlap: int) -> list[TextChunk]:
    words = _spaced_words(unit.text)
    windows = _word_windows(len(words), size, overlap)
    return [
        TextChunk(
            text=_as_on_the_page(words[start:end]),
            file=unit.file,
            page_or_slide=unit.page_or_slide,
        )
        for start, end in windows
    ]


def _spaced_words(text: str) -> list[str]:
    spaced: list[str] = []
    for line in text.splitlines():
        words = line.split()
        if words:
            indent = _NOT_A_TAB.sub(" ", line[: line.index(words[0])])
            spaced.append(f"\n{indent}{words[0]}")
            spaced.extend(f" {word}" for word in words[1:])
    return spaced


def _as_on_the_page(spaced: Sequence[str]) -> str:
    return "".join(spaced)[1:]


def _word_windows(n_words: int, size: int, overlap: int) -> list[tuple[int, int]]:
    assert 0 <= overlap < size, "overlap must be in [0, size)"
    if n_words == 0:
        return []

    windows = []
    start = 0
    stride = size - overlap

    while True:
        end = min(start + size, n_words)
        windows.append((start, end))
        if end == n_words:
            break
        start += stride

    return windows


@dataclass(frozen=True)
class SlidePassage:
    position: int
    text: str
    notes: bool


def cut_slide(stored: str) -> list[SlidePassage]:
    own, notes = split_slide(stored)
    cut: list[SlidePassage] = []
    if own.split():
        cut.append(
            SlidePassage(SLIDE_TEXT_POSITION, _as_on_the_page(_spaced_words(own)), notes=False)
        )
    if len(notes.split()) > len(NOTES_HEADING.split()):
        cut.append(
            SlidePassage(SPEAKER_NOTES_POSITION, _as_on_the_page(_spaced_words(notes)), notes=True)
        )
    return cut
