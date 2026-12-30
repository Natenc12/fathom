from __future__ import annotations

from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass

from gct.contracts import RetrievedChunk
from gct.grounder.answer import Failed, ReportStage
from gct.grounder.guide import GuideResult, Move, Turn, guide
from gct.library import Exchange, Library, LibraryError
from gct.library.ask import full_question, search_failed
from gct.library.shown import with_pictures
from gct.providers.base import Generation
from gct.search import DEFAULT_K, meaning
from gct.search.combined import find
from gct.search.meaning import ModelLoader


@dataclass(frozen=True)
class GuidedStep:
    result: GuideResult
    retrieved: list[RetrievedChunk]
    notice: str | None = None
    understood_as: str | None = None


def guided_step(
    library: Library,
    class_id: str,
    question: str,
    *,
    generator: Generation,
    move: Move = "next",
    turns: Sequence[Turn] = (),
    earlier: Sequence[Exchange] = (),
    document_ids: Collection[str] | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
    on_stage: ReportStage | None = None,
    stop: Callable[[], None] | None = None,
) -> GuidedStep:
    understood_as = full_question(question, earlier, generator, on_stage)
    if isinstance(understood_as, Failed):
        return GuidedStep(result=understood_as, retrieved=[])
    searched = understood_as or question
    if on_stage is not None:
        on_stage("searching", None)
    try:
        found = find(
            library,
            class_id,
            searched,
            k=k,
            document_ids=document_ids,
            load_model=load_model,
            stop=stop,
        )
        shown = with_pictures(library, class_id, found, most=k, stop=stop)
    except LibraryError as exc:
        return GuidedStep(result=search_failed(exc), retrieved=[])
    shown, result = shown.answered(
        lambda passages: guide(
            searched,
            passages,
            generator=generator,
            move=move,
            turns=turns,
            on_stage=on_stage,
        )
    )
    return GuidedStep(
        result=result,
        retrieved=shown.passages,
        notice=shown.notice,
        understood_as=understood_as,
    )
