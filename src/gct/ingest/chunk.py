from __future__ import annotations

from dataclasses import dataclass

from gct.ingest.parse import NOTES_HEADING, ParsedUnit, split_slide

CHUNK_SIZE_WORDS = 250
CHUNK_OVERLAP_WORDS = 40

assert 0 <= CHUNK_OVERLAP_WORDS < CHUNK_SIZE_WORDS, "overlap must be in [0, size)"

SLIDE_TEXT_POSITION = 0
SPEAKER_NOTES_POSITION = 1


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
    words = unit.text.split()
    windows = _word_windows(len(words), size, overlap)
    return [
        TextChunk(
            text=" ".join(words[start:end]),
            file=unit.file,
            page_or_slide=unit.page_or_slide,
        )
        for start, end in windows
    ]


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
        cut.append(SlidePassage(SLIDE_TEXT_POSITION, " ".join(own.split()), notes=False))
    if len(notes.split()) > len(NOTES_HEADING.split()):
        cut.append(SlidePassage(SPEAKER_NOTES_POSITION, " ".join(notes.split()), notes=True))
    return cut
