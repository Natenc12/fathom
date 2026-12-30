from __future__ import annotations

from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace

from gct.contracts import RetrievedChunk
from gct.ingest.parse import is_slide_deck
from gct.library import adding
from gct.library.store import Library, LibraryError, UnknownClassError
from gct.search import keyword, meaning, model
from gct.search.keyword import DEFAULT_K
from gct.search.meaning import ModelLoader
from gct.search.named import (
    Named,
    may_name_a_file_or_page,
    named,
    notices,
)
from gct.search.passages import ClassFile, ClassPassage, class_files, class_passages

FUSION_CONSTANT = 60
BEST_PAGES_KEPT = 3
PLACES_FOR_NAMED_FILES = 2
FIRST_PAGES_OF_A_FILE = 2

KEYWORD_ONLY = "This answer used keyword search only"

type Place = tuple[str, int, bool]


@dataclass(frozen=True)
class NamedPage:
    document_id: str
    file: str
    page_or_slide: int
    passages: tuple[RetrievedChunk, ...] = ()


@dataclass(frozen=True)
class NamedFile:
    document_id: str
    file: str
    passages: tuple[RetrievedChunk, ...]


@dataclass(frozen=True)
class Found:
    passages: list[RetrievedChunk]
    notice: str | None = None
    named: tuple[NamedPage, ...] = ()
    named_files: tuple[NamedFile, ...] = ()


def keyword_only_notice(reason: str) -> str:
    return f"{KEYWORD_ONLY}, because {reason}."


MODEL_MISSING = keyword_only_notice("the search model is not installed")
MODEL_FAILED_CHECK = keyword_only_notice("the search model failed its check")
NEEDS_THE_MODEL = (MODEL_MISSING, MODEL_FAILED_CHECK)


def find(
    library: Library,
    class_id: str,
    question: str,
    *,
    also_search: str = "",
    k: int = DEFAULT_K,
    document_ids: Collection[str] | None = None,
    load_model: ModelLoader = meaning.load_model,
    stop: Callable[[], None] | None = None,
) -> Found:
    keyword.check_k(k)
    passages = class_passages(
        library,
        class_id,
        model=model.NAME,
        dimensions=model.DIMENSIONS,
        document_ids=document_ids,
    )
    searched = f"{question} {also_search}" if also_search else question
    if not keyword.has_words(searched):
        return Found([])
    asked = Named()
    if may_name_a_file_or_page(question):
        asked = named(question, class_files(library, class_id), document_ids)
    notice: str | None = None
    embedder: meaning.Embeds | None = None
    try:
        embedder = load_model()
        meaning.prepare(library, class_id, embedder, stop, leaving_out=adding.unfinished())
    except model.ModelMissingError:
        notice = MODEL_MISSING
    except model.ModelCheckError:
        notice = MODEL_FAILED_CHECK
    except UnknownClassError:
        raise
    except LibraryError:
        notice = keyword_only_notice("this class's files could not be prepared for it")
    except model.ModelError:
        notice = keyword_only_notice("the search model did not run")
    if notice is not None:
        embedder = None
    elif any(each.vector is None for each in passages):
        passages = class_passages(
            library,
            class_id,
            model=model.NAME,
            dimensions=model.DIMENSIONS,
            document_ids=document_ids,
        )
    by_words = keyword.rank(passages, searched)
    if embedder is None:
        return _found(passages, by_words, None, k, asked, notice)
    try:
        by_meaning = meaning.rank(passages, searched, embedder)
    except model.ModelError:
        notice = keyword_only_notice("the search model did not run")
        return _found(passages, by_words, None, k, asked, notice)

    fused: dict[int, float] = {}
    for ranking in (by_words, by_meaning):
        for place, (index, _) in enumerate(ranking, start=1):
            fused[index] = fused.get(index, 0.0) + 1.0 / (FUSION_CONSTANT + place)
    best = sorted(fused, key=lambda index: (-fused[index], index))
    closest = by_meaning[0][0] if by_meaning else None
    return _found(passages, [(index, fused[index]) for index in best], closest, k, asked, notice)


def _found(
    passages: Sequence[ClassPassage],
    ranking: Sequence[tuple[int, float]],
    closest: int | None,
    k: int,
    asked: Named,
    notice: str | None,
) -> Found:
    scores = dict(ranking)
    asked, both = _with_printed_numbers(asked, passages)
    on_page: dict[tuple[str, int], list[int]] = {(file.id, at): [] for file, at in asked.pages}
    for index, passage in enumerate(passages):
        if passage.page in on_page:
            on_page[passage.page].append(index)
    room = min(k, max(len(on_page), k - BEST_PAGES_KEPT)) if asked.page_alone else k
    first = _whole_pages(passages, scores, room, list(on_page.values()))
    chosen = [(index, scores.get(index, 0.0)) for index in first]
    taken = {passages[index].place for index, _ in chosen}
    rest = _one_per_page(passages, ranking, k - len(chosen), taken)
    if closest is not None and len(rest) > (BEST_PAGES_KEPT if asked.page_alone else 0):
        if passages[closest].place not in taken | {passages[index].place for index, _ in rest}:
            rest[-1] = (closest, scores[closest])
    chosen = _with_named_files(passages, ranking, [*chosen, *rest], len(chosen), k, asked.files)
    if asked.only_about:
        chosen = _about_files(passages, ranking, chosen, k, asked.files)

    held = {passage.document_id for passage in passages}
    listed = tuple(
        NamedPage(
            file.id,
            file.filename,
            at,
            tuple(
                passages[index].chunk(scores.get(index, 0.0))
                for index in _best_first(passages, scores, on_page[file.id, at])
            ),
        )
        for file, at in asked.pages
        if file.id in held
    )
    files = tuple(
        NamedFile(file.id, file.filename, tuple(_of_file(passages, scores, file.id)))
        for file in asked.files
        if file.id in held
    )
    said = [each for each in (notice, *notices(asked), *both) if each]
    return Found(
        _chunks(passages, chosen),
        " ".join(said) or None,
        listed,
        files,
    )


def _of_file(
    passages: Sequence[ClassPassage], scores: Mapping[int, float], document_id: str
) -> list[RetrievedChunk]:
    own = [at for at, passage in enumerate(passages) if passage.document_id == document_id]
    best = sorted(own, key=lambda at: (-scores.get(at, 0.0), at))
    return [passages[at].chunk(scores.get(at, 0.0)) for at in best]


def _best_first(
    passages: Sequence[ClassPassage], scores: Mapping[int, float], page: Sequence[int]
) -> list[int]:
    return sorted(page, key=lambda each: (passages[each].notes, -scores.get(each, 0.0)))


def _whole_pages(
    passages: Sequence[ClassPassage],
    scores: Mapping[int, float],
    room: int,
    pages: Sequence[Sequence[int]],
) -> list[int]:
    turns = [
        (turn, index)
        for page in pages
        for turn, index in enumerate(_best_first(passages, scores, page))
    ]
    kept = {index for _, index in sorted(turns, key=lambda each: each[0])[:room]}
    return [index for page in pages for index in page if index in kept]


def _with_printed_numbers(
    asked: Named, passages: Sequence[ClassPassage]
) -> tuple[Named, list[str]]:
    printed: dict[tuple[str, str], set[int]] = {}
    files = {file.id for file, _ in asked.pages if not is_slide_deck(file.filename)}
    for each in passages:
        if each.document_id in files:
            lines = each.text.split("\n")
            for line in (lines[0], lines[-1]):
                printed.setdefault((each.document_id, line.strip()), set()).add(each.page_or_slide)
    pages: list[tuple[ClassFile, int]] = []
    said: list[str] = []
    for file, number in asked.pages:
        pages.append((file, number))
        shows_it = printed.get((file.id, str(number)), set())
        single = sum(each.id == file.id for each, _ in asked.pages) == 1
        if single and len(shows_it) == 1 and number not in shows_it:
            other = next(iter(shows_it))
            pages.append((file, other))
            said.append(
                f"{file.filename} prints the number {number:,} on page {other:,}, so this answer "
                f"looks at pages {number:,} and {other:,} of the file."
            )
    return replace(asked, pages=tuple(dict.fromkeys(pages))), said[:1]


def _with_named_files(
    passages: Sequence[ClassPassage],
    ranking: Sequence[tuple[int, float]],
    usual: Sequence[tuple[int, float]],
    named_pages: int,
    k: int,
    files: Sequence[ClassFile],
) -> list[tuple[int, float]]:
    kept = usual[: max(named_pages, BEST_PAGES_KEPT, k - PLACES_FOR_NAMED_FILES)]
    held = [passages[index].document_id for index, _ in kept]
    want = 1 if len(files) > 1 else PLACES_FOR_NAMED_FILES
    lacks = {file.id: want - held.count(file.id) for file in files if held.count(file.id) < want}
    own: dict[str, list[tuple[int, float]]] = {each: [] for each in lacks}
    room = min(k - len(kept), PLACES_FOR_NAMED_FILES, sum(lacks.values()))
    if not own or room < 1:
        return list(usual)
    ranked = {index for index, _ in ranking}
    for index, score in (*ranking, *((at, 0.0) for at in range(len(passages)) if at not in ranked)):
        if passages[index].document_id in own:
            own[passages[index].document_id].append((index, score))
    taken = {passages[index].place for index, _ in kept}
    turns = [
        turn
        for each in own.values()
        for turn in enumerate(_one_per_page(passages, each, room, taken))
    ]
    promised = [each for _, each in sorted(turns, key=lambda turn: turn[0])[:room]]
    taken |= {passages[index].place for index, _ in promised}
    left = _one_per_page(passages, usual[len(kept) :], k - len(kept) - len(promised), taken)
    return [*kept, *left, *promised]


def _about_files(
    passages: Sequence[ClassPassage],
    ranking: Sequence[tuple[int, float]],
    usual: Sequence[tuple[int, float]],
    k: int,
    files: Sequence[ClassFile],
) -> list[tuple[int, float]]:
    scores, turns = dict(ranking), list[tuple[int, tuple[int, float]]]()
    for file in files:
        own = [at for at, passage in enumerate(passages) if passage.document_id == file.id]
        start = [(at, 0.0) for at in own if not passages[at].notes]
        first = _one_per_page(passages, start, FIRST_PAGES_OF_A_FILE)
        best = sorted(own, key=lambda at: -scores.get(at, 0.0))
        turns += enumerate(_one_per_page(passages, [*first, *((at, 0.0) for at in best)], k))
    shared = [(at, scores.get(at, 0.0)) for _, (at, _) in sorted(turns, key=lambda turn: turn[0])]
    return _one_per_page(passages, [*shared, *usual], k)


def _one_per_page(
    passages: Sequence[ClassPassage],
    ranking: Sequence[tuple[int, float]],
    room: int,
    taken: Collection[Place] = (),
) -> list[tuple[int, float]]:
    places = set(taken)
    chosen: list[tuple[int, float]] = []
    for index, score in ranking:
        if len(chosen) >= room:
            break
        if passages[index].place not in places:
            places.add(passages[index].place)
            chosen.append((index, score))
    return chosen


def _chunks(
    passages: Sequence[ClassPassage], chosen: Sequence[tuple[int, float]]
) -> list[RetrievedChunk]:
    return [passages[index].chunk(score) for index, score in chosen]
