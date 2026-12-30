from __future__ import annotations

import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace
from typing import Literal

from gct.contracts import SPEAKER_NOTES, RetrievedChunk
from gct.ingest.parse import is_slide_deck
from gct.library import pictures
from gct.library.store import Library, LibraryError, passage_part
from gct.providers.base import PicturesRefusedError
from gct.search.combined import Found, NamedFile, NamedPage

MOST_PICTURES = 3
SECONDS_TO_DRAW = 10.0
NUMBERS_IN_A_ROW = 4
MOST_PAGES_LISTED = 10

type Why = Literal["too many pictures", "no picture", "no room"]
type Look = Callable[[NamedPage], RetrievedChunk | None]


@dataclass
class _Page:
    named: NamedPage
    first: RetrievedChunk | None = None
    picture: bytes | None = None
    why: Why | None = None

    @property
    def has_words(self) -> bool:
        return any(each.part != SPEAKER_NOTES for each in self.named.passages)

    def with_picture(self, own: Sequence[RetrievedChunk]) -> list[RetrievedChunk]:
        if self.picture is None:
            return list(own)
        at = next(at for at, each in enumerate(own) if each.part != SPEAKER_NOTES)
        return [*own[:at], replace(own[at], picture=self.picture), *own[at + 1 :]]


@dataclass(frozen=True)
class Shown:
    passages: list[RetrievedChunk]
    notice: str | None
    found: Found
    most: int

    def answered[Result](
        self, make: Callable[[list[RetrievedChunk]], Result]
    ) -> tuple[Shown, Result]:
        try:
            return self, make(self.passages)
        except PicturesRefusedError:
            words_only = _chosen(self.found, self.most, lambda page: None)
            return words_only, make(words_only.passages)


def with_pictures(
    library: Library,
    class_id: str,
    found: Found,
    *,
    most: int,
    stop: Callable[[], None] | None = None,
) -> Shown:
    ends_at = time.monotonic() + SECONDS_TO_DRAW

    def look(page: NamedPage) -> RetrievedChunk | None:
        of = page.document_id, page.file, page.page_or_slide
        picture = pictures.drawn_by(ends_at, library, *of, stop=stop)
        if picture is None:
            return None
        try:
            whole_page = library.whole_page(class_id, page.document_id, page.page_or_slide)
        except LibraryError:
            return None
        return RetrievedChunk(
            chunk_id=whole_page,
            text="",
            file=page.file,
            page_or_slide=page.page_or_slide,
            score=0.0,
            part=passage_part(page.file, notes=False, earlier=False),
            picture=picture.image,
            only_a_picture=not page.passages,
        )

    return _chosen(found, most, look)


def _chosen(found: Found, most: int, look: Look) -> Shown:
    if not found.named:
        return Shown(found.passages, found.notice, found, most)
    pages = [_Page(each) for each in found.named]
    _give_each_a_source(pages, most, look)
    of_page = {each.chunk_id: page for page in pages for each in page.named.passages}
    given = {each.chunk_id for each in found.passages}
    turns = [(turn, each) for page in pages for turn, each in enumerate(page.named.passages)]
    first = [page.first for page in pages if page.first is not None]
    of_files, files_left_out = _one_of_each_file(found, pages, most - len(first))
    later = [each for _, each in sorted(turns, key=lambda turn: turn[0]) if each.chunk_id in given]
    others = [each for each in found.passages if each.chunk_id not in of_page]
    others += [each for each in of_files if each.chunk_id not in given]
    in_named_files = {each.chunk_id for file in found.named_files for each in file.passages}
    promised = [each for each in others if each.chunk_id in in_named_files]
    in_turn = (*first, *of_files, *promised, *later, *others)
    kept = list(dict.fromkeys(each.chunk_id for each in in_turn))[:most]
    passages: list[RetrievedChunk] = []
    for page in pages:
        own = [each for each in found.passages if of_page.get(each.chunk_id) is page]
        if page.first is not None and page.first.chunk_id not in given:
            own = [page.first, *own]
        passages += page.with_picture([each for each in own if each.chunk_id in kept])
    passages += [each for each in others if each.chunk_id in kept]
    said = [found.notice, *_left_out(pages, files_left_out, most)]
    return Shown(passages, " ".join(each for each in said if each) or None, found, most)


def _give_each_a_source(pages: Sequence[_Page], most: int, look: Look) -> None:
    room, pictures_left = most, MOST_PICTURES

    def picture_of(page: _Page) -> RetrievedChunk | None:
        nonlocal pictures_left
        if pictures_left == 0:
            page.why = "too many pictures"
            return None
        seen = look(page.named)
        if seen is None:
            page.why = "no picture"
        else:
            pictures_left -= 1
        return seen

    for page in pages:
        if room == 0:
            page.why = "no room"
            continue
        page.first = None if page.has_words else picture_of(page)
        if page.first is None:
            page.first = next(iter(page.named.passages), None)
        room -= page.first is not None
    for page in pages:
        if page.first is not None and page.has_words:
            seen = picture_of(page)
            page.picture = None if seen is None else seen.picture


def _one_of_each_file(
    found: Found, pages: Sequence[_Page], room: int
) -> tuple[list[RetrievedChunk], list[NamedFile]]:
    placed = {page.named.document_id for page in pages if page.first is not None}
    waiting = [each for each in found.named_files if each.document_id not in placed]
    best: list[RetrievedChunk] = []
    for file in waiting[:room]:
        own = {each.chunk_id for each in file.passages}
        chosen = [each for each in found.passages if each.chunk_id in own]
        best.append((chosen or file.passages)[0])
    return best, waiting[room:]


def _left_out(pages: Sequence[_Page], files: Sequence[NamedFile], most: int) -> list[str]:
    def those(why: Why, *, used: bool = False) -> list[tuple[str, str, bool]]:
        return _by_file(
            page.named for page in pages if page.why == why and (page.first is not None) is used
        )

    def only_words(which: str, file: str, one: bool) -> str:
        return (
            f"his answer uses only the words of {which} of {file}, not "
            f"{'its picture' if one else 'their pictures'}."
        )

    limit = f"Claude gets {MOST_PICTURES} pictures at most, so t"
    no_room = [
        *(f"{which} of {file}" for which, file, _ in those("no room")),
        *(each.file for each in files),
    ]
    return [
        *(f"T{only_words(*each)}" for each in those("no picture", used=True)),
        *(f"{limit}{only_words(*each)}" for each in those("too many pictures", used=True)),
        *(
            f"{limit}his answer does not use {which} of {file}, which "
            f"{'is only a picture' if one else 'are only pictures'}."
            for which, file, one in those("too many pictures")
        ),
        *(
            f"{which.capitalize()} of {file} {'has' if one else 'have'} no text Fathom can search "
            f"and {'its picture' if one else 'their pictures'} could not be used, so this answer "
            f"does not use {'it' if one else 'them'}."
            for which, file, one in those("no picture")
        ),
        f"An answer uses {most} {'passage' if most == 1 else 'passages'} at most, so this one "
        f"leaves out {_and(no_room)}."
        if no_room
        else "",
    ]


def _by_file(pages: Iterable[NamedPage]) -> list[tuple[str, str, bool]]:
    numbers: dict[tuple[str, str], list[int]] = {}
    for each in pages:
        numbers.setdefault((each.document_id, each.file), []).append(each.page_or_slide)
    return [
        (_listed("slide" if is_slide_deck(file) else "page", every), file, len(every) == 1)
        for (_, file), every in numbers.items()
    ]


def _listed(unit: str, numbers: Sequence[int]) -> str:
    rows: list[list[int]] = []
    for number in numbers:
        if rows and number == rows[-1][-1] + 1:
            rows[-1].append(number)
        else:
            rows.append([number])
    said = [
        part
        for row in rows
        for part in (
            [f"{row[0]:,} to {row[-1]:,}"]
            if len(row) >= NUMBERS_IN_A_ROW
            else [f"{each:,}" for each in row]
        )
    ]
    if len(numbers) == 1:
        return f"{unit} {said[0]}"
    if len(said) > MOST_PAGES_LISTED:
        return f"{len(numbers):,} {unit}s"
    return f"{unit}s {_and(said)}"


def _and(parts: Sequence[str]) -> str:
    *before, last = parts
    return f"{', '.join(before)} and {last}" if before else last
