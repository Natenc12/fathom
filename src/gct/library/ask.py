from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

from gct.contracts import AskResult
from gct.grounder.answer import (
    ERROR_KIND_PROVIDER_TERMINAL,
    ERROR_KIND_PROVIDER_TRANSIENT,
    MAX_GENERATION_ATTEMPTS,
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
    rewrite,
)
from gct.providers.base import Generation, TransientGenerationError
from gct.search import DEFAULT_K, meaning
from gct.search.combined import find
from gct.search.meaning import ModelLoader

ERROR_KIND_UNKNOWN_CLASS = "unknown_class"
ERROR_KIND_UNKNOWN_DOCUMENT = "unknown_document"
ERROR_KIND_SEARCH_FAILED = "search_failed"
ERROR_KIND_REWRITE_UNUSABLE = "rewrite_unusable"
UNUSABLE_REWRITE = (
    "The follow-up could not be made into a full question ({reason}), so nothing was searched "
    "or saved. Ask it again, or type it as a full question."
)

_OWNER = "library"


def ask(
    library: Library,
    class_id: str,
    question: str,
    *,
    generator: Generation,
    earlier: Sequence[Exchange] = (),
    document_id: str | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
) -> AskResult:
    understood_as: str | None = None
    if earlier:
        rewritten = _rewrite(question, earlier, generator)
        if isinstance(rewritten, GrounderResult):
            return AskResult(result=rewritten, retrieved=[], retrieval_ran=False)
        understood_as = rewritten
    searched = understood_as or question
    try:
        found = find(
            library, class_id, searched, k=k, document_id=document_id, load_model=load_model
        )
    except LibraryError as exc:
        return AskResult(
            result=_search_error(exc),
            retrieved=[],
            retrieval_ran=False,
            understood_as=understood_as,
        )
    return AskResult(
        result=answer(searched, found.passages, _OWNER, generator=generator),
        retrieved=found.passages,
        notice=found.notice,
        understood_as=understood_as,
    )


def _rewrite(
    question: str, earlier: Sequence[Exchange], generator: Generation
) -> str | None | GrounderResult:
    messages = rewrite.messages(earlier, question)
    busy = ""
    for _attempt in range(MAX_GENERATION_ATTEMPTS):
        try:
            reply = generator.generate(messages)
        except TransientGenerationError as err:
            busy = str(err)
            continue
        except Exception as err:
            return _error(ERROR_KIND_PROVIDER_TERMINAL, f"{type(err).__name__}: {err}")
        try:
            return rewrite.understood(reply, question)
        except rewrite.UnusableRewrite as err:
            return _error(ERROR_KIND_REWRITE_UNUSABLE, UNUSABLE_REWRITE.format(reason=err))
    return _error(
        ERROR_KIND_PROVIDER_TRANSIENT,
        f"the follow-up could not be rewritten after {MAX_GENERATION_ATTEMPTS} attempts: {busy}",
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
        understood_as=asked.understood_as,
    )


def _search_error(exc: LibraryError) -> GrounderResult:
    if isinstance(exc, UnknownClassError):
        kind = ERROR_KIND_UNKNOWN_CLASS
    elif isinstance(exc, UnknownDocumentError):
        kind = ERROR_KIND_UNKNOWN_DOCUMENT
    else:
        kind = ERROR_KIND_SEARCH_FAILED
    return _error(kind, str(exc))


def _error(kind: str, message: str) -> GrounderResult:
    return GrounderResult(
        state=GrounderState.ERROR,
        answer_prose=None,
        citations=[],
        coverage=Coverage(complete=False, gaps=[]),
        integrity=Integrity(ok=True, reasons=[]),
        error=GrounderError(kind=kind, message=message),
    )
