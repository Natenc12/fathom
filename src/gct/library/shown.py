from __future__ import annotations

import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace

from gct.contracts import SPEAKER_NOTES, RetrievedChunk
from gct.ingest.parse import is_slide_deck
from gct.library import pictures
from gct.library.store import Library, LibraryError, passage_part
from gct.search.combined import Found, NamedPage

MOST_PICTURES = 3
SECONDS_TO_DRAW = 20.0
MOST_PAGES_LISTED = 3


@dataclass(frozen=True)
class Shown:
    passages: list[RetrievedChunk]
    notice: str | None


@dataclass(frozen=True)
class _Page:
    named: NamedPage
    own: list[RetrievedChunk]

    @property
    def has_words(self) -> bool:
        return any(each.part != SPEAKER_NOTES for each in self.own)

    def with_picture(self, image: bytes, whole_page: str) -> list[RetrievedChunk]:
        if self.has_words:
            at = next(at for at, each in enumerate(self.own) if each.part != SPEAKER_NOTES)
            return [*self.own[:at], replace(self.own[at], picture=image), *self.own[at + 1 :]]
        alone = RetrievedChunk(
            chunk_id=whole_page,
            text="",
            file=self.named.file,
            page_or_slide=self.named.page_or_slide,
            score=0.0,
            part=passage_part(self.named.file, notes=False, earlier=False),
            picture=image,
        )
        return [alone, *self.own]


def with_pictures(
    library: Library,
    class_id: str,
    found: Found,
    *,
    most: int,
    stop: Callable[[], None] | None = None,
) -> Shown:
    if not found.named:
        return Shown(found.passages, found.notice)
    by_id = {each.chunk_id: each for each in found.passages}
    pages = [
        _Page(named, [by_id[each] for each in named.chunk_ids if each in by_id])
        for named in found.named
    ]
    ends_at = time.monotonic() + SECONDS_TO_DRAW
    seen: dict[NamedPage, list[RetrievedChunk]] = {}
    for page in sorted(pages, key=lambda each: each.has_words)[:MOST_PICTURES]:
        of = page.named.document_id, page.named.file, page.named.page_or_slide
        picture = pictures.drawn_by(ends_at, library, *of, stop=stop)
        if picture is not None:
            try:
                whole_page = library.whole_page(class_id, of[0], of[2])
            except LibraryError:
                continue
            seen[page.named] = page.with_picture(picture.image, whole_page)
    first = [each for page in pages for each in seen.get(page.named, page.own)]
    taken = {each.chunk_id for each in first}
    passages = [*first, *(each for each in found.passages if each.chunk_id not in taken)][:most]
    said = [found.notice, *_left_out(pages, passages)]
    return Shown(passages, " ".join(each for each in said if each) or None)


def _left_out(pages: Sequence[_Page], passages: Sequence[RetrievedChunk]) -> list[str]:
    used = {(each.file, each.page_or_slide) for each in passages}
    seen = {(each.file, each.page_or_slide) for each in passages if each.picture is not None}
    unseen = [
        each.named for each in pages if (each.named.file, each.named.page_or_slide) not in seen
    ]
    words_only = [each for each in unseen if (each.file, each.page_or_slide) in used]
    nothing = [each for each in unseen if not each.chunk_ids]
    return [
        *(
            f"This answer uses only the words of {which} of {file}, not "
            f"{'its picture' if one else 'their pictures'}."
            for file, which, one in _by_file(words_only)
        ),
        *(
            f"{which.capitalize()} of {file} {'has' if one else 'have'} no text Fathom can "
            f"search, so this answer does not use {'it' if one else 'them'}."
            for file, which, one in _by_file(nothing)
        ),
    ]


def _by_file(pages: Iterable[NamedPage]) -> list[tuple[str, str, bool]]:
    numbers: dict[str, list[str]] = {}
    for each in pages:
        numbers.setdefault(each.file, []).append(f"{each.page_or_slide:,}")
    return [
        (file, _listed("slide" if is_slide_deck(file) else "page", every), len(every) == 1)
        for file, every in numbers.items()
    ]


def _listed(unit: str, numbers: Sequence[str]) -> str:
    if len(numbers) == 1:
        return f"{unit} {numbers[0]}"
    if len(numbers) > MOST_PAGES_LISTED:
        return f"{len(numbers):,} {unit}s"
    return f"{unit}s {', '.join(numbers[:-1])} and {numbers[-1]}"
