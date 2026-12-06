from __future__ import annotations

from dataclasses import dataclass

from gct.contracts import RetrievedChunk
from gct.library.store import Library, LibraryError, UnknownClassError
from gct.search import keyword, meaning, model
from gct.search.keyword import DEFAULT_K
from gct.search.meaning import ModelLoader
from gct.search.passages import class_passages

FUSION_CONSTANT = 60

KEYWORD_ONLY = "Search by meaning is off"

_FETCH = "To turn it on, run: uv run python -m gct.search.model"


@dataclass(frozen=True)
class Found:
    passages: list[RetrievedChunk]
    notice: str | None = None


def keyword_only_notice(reason: str) -> str:
    return f"{KEYWORD_ONLY} because {reason}, so keyword search was used."


def find(
    library: Library,
    class_id: str,
    question: str,
    *,
    k: int = DEFAULT_K,
    document_id: str | None = None,
    load_model: ModelLoader = meaning.load_model,
) -> Found:
    keyword.check_k(k)
    if not keyword.has_search_words(question):
        class_passages(
            library,
            class_id,
            document_id=document_id,
            model=model.NAME,
            dimensions=model.DIMENSIONS,
        )
        return Found([])
    notice: str | None = None
    embedder: meaning.Embeds | None = None
    try:
        embedder = load_model()
        meaning.prepare(library, class_id, embedder)
    except model.ModelMissingError:
        notice = f"{keyword_only_notice('the search model is not installed')} {_FETCH}"
    except model.ModelCheckError:
        notice = f"{keyword_only_notice('the search model failed its check')} {_FETCH}"
    except UnknownClassError:
        raise
    except LibraryError:
        notice = keyword_only_notice("this class's files could not be prepared for it")
    except model.ModelError:
        notice = keyword_only_notice("the search model did not run")
    if notice is not None:
        embedder = None

    passages = class_passages(
        library, class_id, document_id=document_id, model=model.NAME, dimensions=model.DIMENSIONS
    )
    by_words = keyword.rank(passages, question, document_id=document_id)
    if embedder is None:
        return Found([passages[i].chunk(score) for i, score in by_words[:k]], notice)
    try:
        by_meaning = meaning.rank(passages, question, embedder, document_id=document_id)
    except model.ModelError:
        notice = keyword_only_notice("the search model did not run")
        return Found([passages[i].chunk(score) for i, score in by_words[:k]], notice)

    fused: dict[int, float] = {}
    for ranking in (by_words, by_meaning):
        for place, (index, _) in enumerate(ranking, start=1):
            fused[index] = fused.get(index, 0.0) + 1.0 / (FUSION_CONSTANT + place)
    best = sorted(fused, key=lambda index: (-fused[index], index))[:k]
    return Found([passages[index].chunk(fused[index]) for index in best])


def search(
    library: Library,
    class_id: str,
    question: str,
    *,
    k: int = DEFAULT_K,
    document_id: str | None = None,
    load_model: ModelLoader = meaning.load_model,
) -> list[RetrievedChunk]:
    return find(
        library, class_id, question, k=k, document_id=document_id, load_model=load_model
    ).passages
