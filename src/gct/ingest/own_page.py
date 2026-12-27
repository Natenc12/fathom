from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping
from contextlib import AbstractContextManager, nullcontext, suppress

import pypdfium2 as pdfium

_SAME = 0.7
_ALIKE = 0.5
_LEAST_MOVED = 2
_RAREST = 8
_MOST_SHARING = 50
_MOST_PAGES_MORE = 2_000
_WORD = re.compile(r"\w+")
_LETTERS = re.compile(r"[^\W\d_]{3}")

type _Words = frozenset[str]


class OwnPages:
    def __init__(
        self,
        stored: Callable[[], Mapping[int, str]],
        looking: Callable[[], AbstractContextManager[object]] = nullcontext,
    ) -> None:
        self._stored = stored
        self._looking = looking
        self._places: dict[int, int] | None = None

    def find(
        self, document: pdfium.PdfDocument, number: int, passages: Iterable[str]
    ) -> int | None:
        if self._places is None:
            read = _words_in(" ".join(passages))
            if read and _likeness(read, _words_on(document, number)) < _SAME:
                with self._looking():
                    self._places = _find_places(document, self._stored())
        return self._places.get(number) if self._places else number


def _words_in(text: str) -> _Words:
    return frozenset(_WORD.findall(unicodedata.normalize("NFKC", text).casefold()))


def _words_on(document: pdfium.PdfDocument, number: int) -> _Words:
    with suppress(pdfium.PdfiumError):
        page = document[number - 1]
        try:
            text_page = page.get_textpage()
            try:
                return _words_in(text_page.get_text_range())
            finally:
                text_page.close()
        finally:
            page.close()
    return frozenset()


def _likeness(one: _Words, other: _Words) -> float:
    return len(one & other) / max(len(one), len(other), 1)


def _find_places(document: pdfium.PdfDocument, stored: Mapping[int, str]) -> dict[int, int]:
    read = {number: words for number, text in stored.items() if (words := _words_in(text))}
    most = max(stored, default=0) + _MOST_PAGES_MORE
    drawn = {
        number: words
        for number in range(1, min(len(document), most) + 1)
        if (words := _words_on(document, number))
    }
    likeness = _compare(read, drawn)
    claims: dict[int, list[float]] = defaultdict(list)
    for found in likeness.values():
        for page, alike in found.items():
            claims[page].append(alike)
    own = {number: found.get(number, 0.0) for number, found in likeness.items()}
    places: dict[int, int] = {}
    elsewhere = 0
    for number, found in likeness.items():
        best = max(found.values(), default=0.0)
        if own[number] >= _ALIKE and own[number] == max(claims[number]):
            places[number] = number
        if best < _SAME or best == own[number] or not any(map(_LETTERS.search, read[number])):
            continue
        place, *others = [page for page, alike in found.items() if alike == best]
        if others or [alike for alike in claims[place] if alike >= best] != [best]:
            continue
        places[number] = place
        if max(own[number], own.get(place, 0.0)) < _ALIKE:
            elsewhere += 1
    out_of_place = sum(alike < _ALIKE for alike in own.values())
    return places if elsewhere >= max(_LEAST_MOVED, out_of_place / 2) else {}


def _compare(
    read: Mapping[int, _Words], drawn: Mapping[int, _Words]
) -> dict[int, dict[int, float]]:
    holding: dict[str, list[int]] = defaultdict(list)
    for page, words in drawn.items():
        for word in words:
            holding[word].append(page)
    likeness: dict[int, dict[int, float]] = {}
    for number, words in read.items():
        rarest = sorted((len(holding[word]), word) for word in words if word in holding)
        sharing = Counter(
            page
            for pages, word in rarest[:_RAREST]
            if pages <= _MOST_SHARING
            for page in holding[word]
        )
        near = {number, *(page for page, _ in sharing.most_common(_RAREST))} & drawn.keys()
        likeness[number] = {page: _likeness(words, drawn[page]) for page in near}
    return likeness
