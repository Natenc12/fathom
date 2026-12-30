from __future__ import annotations

import json
from collections.abc import Callable, Collection, Sequence
from dataclasses import replace
from datetime import datetime
from typing import assert_never

from gct.contracts import AskResult, ExampleAsked, RetrievedChunk
from gct.grounder.answer import (
    ERROR_KIND_PROVIDER_TERMINAL,
    ERROR_KIND_PROVIDER_TRANSIENT,
    MAX_GENERATION_ATTEMPTS,
    Citation,
    ErrorKind,
    Failed,
    Grounded,
    GrounderError,
    IntegrityFlagged,
    Partial,
    Refusal,
    ReportStage,
    answer,
)
from gct.grounder.example import (
    Part,
    Practice,
    Worked,
    practice_problem,
    worked_example,
)
from gct.library import (
    Exchange,
    Library,
    LibraryError,
    MadeUp,
    SavedCitation,
    SavedFile,
    UnknownClassError,
    UnknownDocumentError,
    rewrite,
)
from gct.library.shown import with_pictures
from gct.providers.base import Generation, TransientGenerationError
from gct.search import DEFAULT_K, meaning
from gct.search.combined import Found, find
from gct.search.meaning import ModelLoader

ERROR_KIND_UNKNOWN_CLASS: ErrorKind = "unknown_class"
ERROR_KIND_UNKNOWN_DOCUMENT: ErrorKind = "unknown_document"
ERROR_KIND_SEARCH_FAILED: ErrorKind = "search_failed"
ERROR_KIND_REWRITE_UNUSABLE: ErrorKind = "rewrite_unusable"
UNUSABLE_REWRITE = (
    "The follow-up could not be made into a full question ({reason}), so nothing was searched "
    "or saved. Ask it again, or type it as a full question."
)

_OWNER = "library"
_SOLVED_PROBLEM_WORDS = "worked example solved problem solution steps answer"


def ask(
    library: Library,
    class_id: str,
    question: str,
    *,
    generator: Generation,
    earlier: Sequence[Exchange] = (),
    document_ids: Collection[str] | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
    on_stage: ReportStage | None = None,
    stop: Callable[[], None] | None = None,
) -> AskResult:
    understood_as = full_question(question, earlier, generator, on_stage)
    if isinstance(understood_as, Failed):
        return AskResult(result=understood_as, retrieved=[], retrieval_ran=False)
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
        return AskResult(
            result=search_failed(exc),
            retrieved=[],
            retrieval_ran=False,
            understood_as=understood_as,
        )
    shown, result = shown.answered(
        lambda passages: answer(searched, passages, _OWNER, generator=generator, on_stage=on_stage)
    )
    return AskResult(
        result=result,
        retrieved=shown.passages,
        notice=shown.notice,
        understood_as=understood_as,
    )


def ask_example(
    library: Library,
    class_id: str,
    topic: str,
    *,
    generator: Generation,
    practice: bool = False,
    earlier: Sequence[Exchange] = (),
    document_ids: Collection[str] | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
    on_stage: ReportStage | None = None,
    stop: Callable[[], None] | None = None,
) -> ExampleAsked:
    understood_as = full_question(topic, () if practice else earlier, generator, on_stage)
    if isinstance(understood_as, Failed):
        return ExampleAsked(result=understood_as, retrieved=[])
    searched = understood_as or topic
    if on_stage is not None:
        on_stage("searching", None)
    try:
        solved = find(
            library,
            class_id,
            searched,
            also_search=_SOLVED_PROBLEM_WORDS,
            k=k,
            document_ids=document_ids,
            load_model=load_model,
            stop=stop,
        )
        on_topic = find(
            library,
            class_id,
            searched,
            k=k,
            document_ids=document_ids,
            load_model=load_model,
            stop=stop,
        )
        found = replace(solved, passages=_merged(solved, on_topic))
        shown = with_pictures(library, class_id, found, most=2 * k, stop=stop)
    except LibraryError as exc:
        return ExampleAsked(result=search_failed(exc), retrieved=[], understood_as=understood_as)
    make = practice_problem if practice else worked_example
    shown, result = shown.answered(
        lambda passages: make(searched, passages, generator=generator, on_stage=on_stage)
    )
    return ExampleAsked(
        result=result,
        retrieved=shown.passages,
        notice=shown.notice,
        understood_as=understood_as,
    )


def _merged(first: Found, second: Found) -> list[RetrievedChunk]:
    seen: set[str] = set()
    merged: list[RetrievedChunk] = []
    for chunk in (*first.passages, *second.passages):
        if chunk.chunk_id not in seen:
            seen.add(chunk.chunk_id)
            merged.append(chunk)
    return merged


def full_question(
    question: str,
    earlier: Sequence[Exchange],
    generator: Generation,
    on_stage: ReportStage | None,
) -> str | None | Failed:
    if not earlier:
        return None
    if on_stage is not None:
        on_stage("reading", None)
    messages = rewrite.messages(earlier, question)
    busy = ""
    for _attempt in range(MAX_GENERATION_ATTEMPTS):
        try:
            reply = generator.generate(messages)
        except TransientGenerationError as err:
            busy = str(err)
            continue
        except Exception as err:
            return Failed(
                GrounderError(ERROR_KIND_PROVIDER_TERMINAL, f"{type(err).__name__}: {err}")
            )
        try:
            return rewrite.understood(reply, question)
        except rewrite.UnusableRewrite as err:
            return Failed(
                GrounderError(ERROR_KIND_REWRITE_UNUSABLE, UNUSABLE_REWRITE.format(reason=err))
            )
    return Failed(
        GrounderError(
            ERROR_KIND_PROVIDER_TRANSIENT,
            f"the follow-up could not be rewritten after {MAX_GENERATION_ATTEMPTS} attempts: "
            f"{busy}",
        )
    )


def exchange(
    asked: AskResult,
    question: str,
    answered_by: str,
    asked_at: datetime,
    picked: tuple[SavedFile, ...] = (),
) -> Exchange:
    result = asked.result
    prose: str | None = None
    cited: list[Citation] = []
    gaps: list[str] = []
    reasons: list[str] = []
    match result:
        case Grounded() | Partial():
            prose, cited, gaps = result.answer_prose, result.citations, result.coverage.gaps
        case Refusal():
            gaps = result.coverage.gaps
        case IntegrityFlagged():
            prose, cited, gaps = result.answer_prose, result.citations, result.coverage.gaps
            reasons = result.integrity.reasons
        case Failed():
            pass
        case _:
            assert_never(result)
    return Exchange(
        asked_at=asked_at,
        question=question,
        state=result.state,
        answer=prose,
        nothing_matched=not asked.retrieved,
        gaps=tuple(gaps),
        unchecked_because=tuple(reasons),
        citations=saved_citations(cited, asked.retrieved),
        answered_by=answered_by,
        understood_as=asked.understood_as,
        picked=picked,
    )


def example_exchange(
    asked: ExampleAsked,
    question: str,
    answered_by: str,
    asked_at: datetime,
    picked: tuple[SavedFile, ...] = (),
) -> Exchange:
    result = asked.result
    match result:
        case Worked() | Practice():
            return Exchange(
                asked_at=asked_at,
                question=question,
                state=MadeUp.MADE_UP if isinstance(result, Practice) else result.state,
                answer=result.problem.text,
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=saved_citations(result.citations, asked.retrieved),
                answered_by=answered_by,
                understood_as=asked.understood_as,
                example=json.dumps(_payload(result)),
                picked=picked,
            )
        case Refusal() | IntegrityFlagged():
            plain = AskResult(
                result=result,
                retrieved=asked.retrieved,
                notice=asked.notice,
                understood_as=asked.understood_as,
            )
            return exchange(plain, question, answered_by, asked_at, picked)
        case Failed():
            raise ValueError("A failed request has nothing to save")
        case _:
            assert_never(result)


def saved_citations(
    cited: Sequence[Citation], retrieved: Sequence[RetrievedChunk]
) -> tuple[SavedCitation, ...]:
    parts = {chunk.chunk_id: chunk.part for chunk in retrieved}
    return tuple(
        SavedCitation(
            label=citation.label,
            file=citation.file,
            page_or_slide=citation.page_or_slide,
            passage_id=citation.chunk_id,
            part=parts.get(citation.chunk_id),
        )
        for citation in cited
    )


def _payload(result: Worked | Practice) -> dict[str, object]:
    def part(each: Part) -> dict[str, object]:
        return {"text": each.text, "labels": [c.label for c in each.citations]}

    return {
        "kind": result.kind,
        "problem": part(result.problem),
        "steps": [part(each) for each in result.steps],
        "answer": part(result.answer),
    }


def search_failed(exc: LibraryError) -> Failed:
    kind = ERROR_KIND_SEARCH_FAILED
    if isinstance(exc, UnknownClassError):
        kind = ERROR_KIND_UNKNOWN_CLASS
    elif isinstance(exc, UnknownDocumentError):
        kind = ERROR_KIND_UNKNOWN_DOCUMENT
    return Failed(GrounderError(kind, str(exc)))
