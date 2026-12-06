from __future__ import annotations

from datetime import datetime

from gct.contracts import AskResult
from gct.grounder.answer import (
    Coverage,
    GrounderError,
    GrounderResult,
    GrounderState,
    Integrity,
    answer,
)
from gct.library import (
    Exchange,
    Library,
    LibraryError,
    SavedCitation,
    UnknownClassError,
    UnknownDocumentError,
)
from gct.providers.base import Generation
from gct.search import DEFAULT_K, meaning
from gct.search.combined import find
from gct.search.meaning import ModelLoader

ERROR_KIND_UNKNOWN_CLASS = "unknown_class"
ERROR_KIND_UNKNOWN_DOCUMENT = "unknown_document"
ERROR_KIND_SEARCH_FAILED = "search_failed"

_OWNER = "library"


def ask(
    library: Library,
    class_id: str,
    question: str,
    *,
    generator: Generation,
    document_id: str | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
) -> AskResult:
    try:
        found = find(
            library, class_id, question, k=k, document_id=document_id, load_model=load_model
        )
    except LibraryError as exc:
        return AskResult(result=_search_error(exc), retrieved=[], retrieval_ran=False)
    return AskResult(
        result=answer(question, found.passages, _OWNER, generator=generator),
        retrieved=found.passages,
        notice=found.notice,
    )


def exchange(asked: AskResult, question: str, answered_by: str, asked_at: datetime) -> Exchange:
    result = asked.result
    return Exchange(
        asked_at=asked_at,
        question=question,
        state=result.state,
        answer=result.answer_prose,
        nothing_matched=not asked.retrieved,
        gaps=tuple(result.coverage.gaps),
        unchecked_because=tuple(result.integrity.reasons),
        citations=tuple(
            SavedCitation(
                label=citation.label,
                file=citation.file,
                page_or_slide=citation.page_or_slide,
                passage_id=citation.chunk_id,
            )
            for citation in result.citations
        ),
        answered_by=answered_by,
    )


def _search_error(exc: LibraryError) -> GrounderResult:
    if isinstance(exc, UnknownClassError):
        kind = ERROR_KIND_UNKNOWN_CLASS
    elif isinstance(exc, UnknownDocumentError):
        kind = ERROR_KIND_UNKNOWN_DOCUMENT
    else:
        kind = ERROR_KIND_SEARCH_FAILED
    return GrounderResult(
        state=GrounderState.ERROR,
        answer_prose=None,
        citations=[],
        coverage=Coverage(complete=False, gaps=[]),
        integrity=Integrity(ok=True, reasons=[]),
        error=GrounderError(kind=kind, message=str(exc)),
    )
