from __future__ import annotations

from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass

from gct.contracts import RetrievedChunk
from gct.library import adding
from gct.library.store import Library, LibraryError, UnknownClassError
from gct.search import keyword, meaning, model
from gct.search.keyword import DEFAULT_K
from gct.search.meaning import ModelLoader
from gct.search.passages import ClassPassage, class_passages

FUSION_CONSTANT = 60

KEYWORD_ONLY = "This answer used keyword search only"


@dataclass(frozen=True)
class Found:
    passages: list[RetrievedChunk]
    notice: str | None = None


def keyword_only_notice(reason: str) -> str:
    return f"{KEYWORD_ONLY}, because {reason}."


MODEL_MISSING = keyword_only_notice("the search model is not installed")
MODEL_FAILED_CHECK = keyword_only_notice("the search model failed its check")
NEEDS_THE_MODEL = frozenset({MODEL_MISSING, MODEL_FAILED_CHECK})


def find(
    library: Library,
    class_id: str,
    question: str,
    *,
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
    if not keyword.has_words(question):
        return Found([])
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
    by_words = keyword.rank(passages, question)
    if embedder is None:
        return Found(_chunks(passages, _one_per_page(passages, by_words, k)), notice)
    try:
        by_meaning = meaning.rank(passages, question, embedder)
    except model.ModelError:
        notice = keyword_only_notice("the search model did not run")
        return Found(_chunks(passages, _one_per_page(passages, by_words, k)), notice)

    fused: dict[int, float] = {}
    for ranking in (by_words, by_meaning):
        for place, (index, _) in enumerate(ranking, start=1):
            fused[index] = fused.get(index, 0.0) + 1.0 / (FUSION_CONSTANT + place)
    best = sorted(fused, key=lambda index: (-fused[index], index))
    chosen = _one_per_page(passages, [(index, fused[index]) for index in best], k)
    if by_meaning:
        closest = by_meaning[0][0]
        if passages[closest].place not in {passages[index].place for index, _ in chosen}:
            chosen[-1] = (closest, fused[closest])
    return Found(_chunks(passages, chosen))


def _one_per_page(
    passages: Sequence[ClassPassage], ranking: Sequence[tuple[int, float]], k: int
) -> list[tuple[int, float]]:
    places: set[tuple[str, int, bool]] = set()
    chosen: list[tuple[int, float]] = []
    for index, score in ranking:
        if len(chosen) == k:
            break
        if passages[index].place not in places:
            places.add(passages[index].place)
            chosen.append((index, score))
    return chosen


def _chunks(
    passages: Sequence[ClassPassage], chosen: Sequence[tuple[int, float]]
) -> list[RetrievedChunk]:
    return [passages[index].chunk(score) for index, score in chosen]
