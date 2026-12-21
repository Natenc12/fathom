from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass

from gct.contracts import RetrievedChunk
from gct.grounder.answer import Failed, GrounderError, ReportStage
from gct.grounder.guide import GuideResult, Move, Turn, guide
from gct.library import Library, LibraryError, UnknownClassError, UnknownDocumentError
from gct.library.ask import (
    ERROR_KIND_SEARCH_FAILED,
    ERROR_KIND_UNKNOWN_CLASS,
    ERROR_KIND_UNKNOWN_DOCUMENT,
)
from gct.providers.base import Generation
from gct.search import DEFAULT_K, meaning
from gct.search.combined import find
from gct.search.meaning import ModelLoader


@dataclass(frozen=True)
class GuidedStep:
    result: GuideResult
    retrieved: list[RetrievedChunk]
    notice: str | None = None


def guided_step(
    library: Library,
    class_id: str,
    question: str,
    *,
    generator: Generation,
    move: Move = "next",
    turns: Sequence[Turn] = (),
    document_ids: Collection[str] | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
    on_stage: ReportStage | None = None,
) -> GuidedStep:
    if on_stage is not None:
        on_stage("searching", None)
    try:
        found = find(
            library, class_id, question, k=k, document_ids=document_ids, load_model=load_model
        )
    except LibraryError as exc:
        kind = (
            ERROR_KIND_UNKNOWN_CLASS
            if isinstance(exc, UnknownClassError)
            else ERROR_KIND_UNKNOWN_DOCUMENT
            if isinstance(exc, UnknownDocumentError)
            else ERROR_KIND_SEARCH_FAILED
        )
        return GuidedStep(result=Failed(GrounderError(kind, str(exc))), retrieved=[])
    return GuidedStep(
        result=guide(
            question,
            found.passages,
            generator=generator,
            move=move,
            turns=turns,
            on_stage=on_stage,
        ),
        retrieved=found.passages,
        notice=found.notice,
    )
