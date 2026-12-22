from __future__ import annotations

import json
from collections.abc import Collection, Sequence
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
    document_id: str | None = None,
    document_ids: Collection[str] | None = None,
    k: int = DEFAULT_K,
    load_model: ModelLoader = meaning.load_model,
    on_stage: ReportStage | None = None,
) -> AskResult:
    understood_as: str | None = None
    if earlier:
        if on_stage is not None:
            on_stage("reading", None)
        rewritten = _rewrite(question, earlier, generator)
        if isinstance(rewritten, Failed):
            return AskResult(result=rewritten, retrieved=[], retrieval_ran=False)
        understood_as = rewritten
    searched = understood_as or question
    if on_stage is not None:
        on_stage("searching", None)
    try:
        found = find(
            library,
            class_id,
            searched,
            k=k,
            document_id=document_id,
            document_ids=document_ids,
            load_model=load_model,
        )
    except LibraryError as exc:
        return AskResult(
            result=Failed(GrounderError(_search_failure(exc), str(exc))),
            retrieved=[],
            retrieval_ran=False,
            understood_as=understood_as,
        )
    return AskResult(
        result=answer(searched, found.passages, _OWNER, generator=generator, on_stage=on_stage),
        retrieved=found.passages,
        notice=found.notice,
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
) -> ExampleAsked:
    understood_as: str | None = None
    if earlier and not practice:
        if on_stage is not None:
            on_stage("reading", None)
        rewritten = _rewrite(topic, earlier, generator)
        if isinstance(rewritten, Failed):
            return ExampleAsked(result=rewritten, retrieved=[])
        understood_as = rewritten
    searched = understood_as or topic
    if on_stage is not None:
        on_stage("searching", None)
    try:
        solved = find(
            library,
            class_id,
            f"{searched} {_SOLVED_PROBLEM_WORDS}",
            k=k,
            document_ids=document_ids,
            load_model=load_model,
        )
        on_topic = find(
            library, class_id, searched, k=k, document_ids=document_ids, load_model=load_model
        )
    except LibraryError as exc:
        failed = Failed(GrounderError(_search_failure(exc), str(exc)))
        return ExampleAsked(result=failed, retrieved=[], understood_as=understood_as)
    passages = _merged(solved, on_topic)
    make = practice_problem if practice else worked_example
    return ExampleAsked(
        result=make(searched, passages, generator=generator, on_stage=on_stage),
        retrieved=passages,
        notice=solved.notice,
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


def _rewrite(
    question: str, earlier: Sequence[Exchange], generator: Generation
) -> str | None | Failed:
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


def _search_failure(exc: LibraryError) -> ErrorKind:
    if isinstance(exc, UnknownClassError):
        return ERROR_KIND_UNKNOWN_CLASS
    if isinstance(exc, UnknownDocumentError):
        return ERROR_KIND_UNKNOWN_DOCUMENT
    return ERROR_KIND_SEARCH_FAILED
