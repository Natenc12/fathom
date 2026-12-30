"""Ask a class a question through the library (#230).

Every library here is filled through `Library.save_document` and every answer comes from the free
stand-in model, which quotes the source sentence sharing the most words with the question.
"""

from __future__ import annotations

import json
import sqlite3
import time
from collections.abc import Iterator, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import pytest

from gct.grounder import answer as grounder
from gct.grounder.answer import Failed, GrounderState, Refusal
from gct.ingest.parse import ParsedUnit
from gct.library import Exchange, Library, rewrite
from gct.library import ask as library_ask
from gct.library.ask import (
    ERROR_KIND_REWRITE_UNUSABLE,
    ERROR_KIND_SEARCH_FAILED,
    ERROR_KIND_UNKNOWN_CLASS,
    ERROR_KIND_UNKNOWN_DOCUMENT,
    ask,
    ask_example,
)
from gct.library.guided import guided_step
from gct.providers.base import Message, TransientGenerationError
from gct.providers.standin import StandInGeneration

HYDROLOGY = [
    "The base flow of a river is the share of its flow fed by groundwater.",
    "Groundwater recharge is slow where clay sits above the aquifer.",
]
HISTORY = [
    "The Ostren League was founded by four harbour towns in the year 1204.",
    "Its fleet protected the amberwool trade along the northern coast.",
]


class Recording(StandInGeneration):
    def __init__(self) -> None:
        self.sent: list[list[Message]] = []

    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        return super().generate(messages)


class Failing:
    model_id = "failing"

    def generate(self, messages: Sequence[Message]) -> str:
        raise RuntimeError("the model is not reachable")


def _save(library: Library, class_id: str, filename: str, pages: list[str]) -> str:
    units = [
        ParsedUnit(text=text, file=filename, page_or_slide=number)
        for number, text in enumerate(pages, start=1)
    ]
    original = f"%PDF {filename} {pages!r}".encode()
    return library.save_document(class_id, filename, original, len(pages), units).document.id


def _fill(library: Library) -> tuple[str, str]:
    hydrology = library.create_class("Hydrology").id
    history = library.create_class("History").id
    _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    _save(library, history, "week-02.pdf", HISTORY)
    return hydrology, history


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


@pytest.fixture
def classes(library: Library) -> tuple[str, str]:
    return _fill(library)


def test_a_covered_question_is_answered_with_citations_from_that_class(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes

    asked = ask(library, hydrology, "What is the base flow of a river?", generator=Recording())

    assert asked.result.state is GrounderState.GROUNDED
    assert asked.retrieval_ran
    assert asked.result.citations
    for citation in asked.result.citations:
        passage = library.passage(hydrology, citation.chunk_id)
        assert (passage.filename, passage.page_or_slide) == (
            citation.file,
            citation.page_or_slide,
        )
    assert {c.chunk_id for c in asked.result.citations} <= {c.chunk_id for c in asked.retrieved}


def test_the_model_is_shown_file_page_and_text_and_nothing_that_changes_between_libraries(
    tmp_path: Path,
):
    sent = []
    for name in ("first", "second"):
        with Library(tmp_path / f"{name}.sqlite3") as library:
            hydrology, history = _fill(library)
            generator = Recording()
            asked = ask(library, hydrology, "What feeds the base flow?", generator=generator)
            prompt = "\n".join(message["content"] for message in generator.sent[0])
            assert "(lecture-03.pdf, p.1)\n" + HYDROLOGY[0] in prompt
            for leaked in (hydrology, history, *(c.chunk_id for c in asked.retrieved)):
                assert leaked not in prompt
            assert not [str(c.score) for c in asked.retrieved if str(c.score) in prompt]
            sent.append(generator.sent)

    assert sent[0] == sent[1]


def test_a_question_the_class_does_not_cover_is_refused(library: Library, classes: tuple[str, str]):
    hydrology, _ = classes

    asked = ask(library, hydrology, "Who wrote the play Hamlet?", generator=Recording())

    assert asked.result.state is GrounderState.REFUSAL
    assert type(asked.result) is Refusal


def test_a_fact_from_another_class_is_refused(library: Library, classes: tuple[str, str]):
    hydrology, _ = classes

    asked = ask(library, hydrology, "When was the Ostren League founded?", generator=Recording())

    assert asked.result.state is GrounderState.REFUSAL
    assert all(c.file == "lecture-03.pdf" for c in asked.retrieved)


@pytest.mark.parametrize("question", ["", "   ", "?!"])
def test_a_question_with_no_real_words_is_refused_without_asking_the_model(
    library: Library, classes: tuple[str, str], question: str
):
    hydrology, _ = classes
    generator = Recording()

    asked = ask(library, hydrology, question, generator=generator)

    assert asked.result.state is GrounderState.REFUSAL
    assert (asked.retrieved, asked.retrieval_ran, generator.sent) == ([], True, [])


def test_an_empty_class_refuses_without_asking_the_model(library: Library):
    empty = library.create_class("Empty").id
    generator = Recording()

    asked = ask(library, empty, "What is the base flow of a river?", generator=generator)

    assert asked.result.state is GrounderState.REFUSAL
    assert generator.sent == []


def test_an_unknown_class_is_an_error_result_not_an_exception(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    library.delete_class(hydrology)
    generator = Recording()

    asked = ask(library, hydrology, "What is the base flow of a river?", generator=generator)

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_UNKNOWN_CLASS
    assert "That class is no longer in your library." in asked.result.error.message
    assert (asked.retrieved, asked.retrieval_ran, generator.sent) == ([], False, [])


def test_asking_one_document_cites_only_that_document(library: Library):
    hydrology = library.create_class("Hydrology").id
    _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    second = _save(library, hydrology, "lecture-04.pdf", ["Base flow falls in a long drought."])

    asked = ask(
        library, hydrology, "What is base flow?", generator=Recording(), document_ids=[second]
    )

    assert asked.result.state is GrounderState.GROUNDED
    assert {c.file for c in asked.result.citations} == {"lecture-04.pdf"}
    assert {c.file for c in asked.retrieved} == {"lecture-04.pdf"}


def test_asking_about_picked_files_searches_only_those_files(library: Library):
    """AS-11: a picked file tag limits the question to those files; clearing it finds the rest."""
    hydrology = library.create_class("Hydrology").id
    notes = _save(library, hydrology, "watershed-notes.pdf", ["Rivers drain a watershed."])
    _save(library, hydrology, "lecture-04.pdf", ["Base flow falls in a long drought."])

    picked = ask(
        library, hydrology, "What is base flow?", generator=Recording(), document_ids=[notes]
    )
    everywhere = ask(library, hydrology, "What is base flow?", generator=Recording())

    assert picked.result.state is GrounderState.REFUSAL
    assert {c.file for c in picked.retrieved} <= {"watershed-notes.pdf"}
    assert {c.file for c in everywhere.retrieved} == {"watershed-notes.pdf", "lecture-04.pdf"}
    assert everywhere.result.state is GrounderState.GROUNDED


def test_picking_two_files_cites_only_those_two(library: Library):
    hydrology = library.create_class("Hydrology").id
    first = _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    second = _save(library, hydrology, "lecture-04.pdf", ["Base flow falls in a long drought."])
    _save(library, hydrology, "lecture-05.pdf", ["Base flow is also called groundwater flow."])

    asked = ask(
        library,
        hydrology,
        "What is base flow?",
        generator=Recording(),
        document_ids=[first, second],
    )

    assert {c.file for c in asked.retrieved} == {"lecture-03.pdf", "lecture-04.pdf"}


@pytest.mark.parametrize("practice", [False, True])
def test_a_worked_example_or_practice_problem_searches_only_the_picked_file(
    library: Library, practice: bool
):
    """AS-11: picked files also limit Worked example and its Practice problem."""
    hydrology = library.create_class("Hydrology").id
    notes = _save(library, hydrology, "lecture-03.pdf", ["Base flow is the water that seeps in."])
    _save(library, hydrology, "lecture-04.pdf", ["Base flow falls in a long drought."])

    everywhere = ask_example(
        library, hydrology, "base flow", generator=Recording(), practice=practice
    )
    picked = ask_example(
        library,
        hydrology,
        "base flow",
        generator=Recording(),
        practice=practice,
        document_ids=[notes],
    )

    assert {c.file for c in everywhere.retrieved} == {"lecture-03.pdf", "lecture-04.pdf"}
    assert {c.file for c in picked.retrieved} == {"lecture-03.pdf"}


def test_a_picked_file_from_another_class_is_an_error_result(library: Library):
    hydrology = library.create_class("Hydrology").id
    history = library.create_class("History").id
    _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    elsewhere = _save(library, history, "week-02.pdf", HISTORY)

    asked = ask(
        library,
        hydrology,
        "Who founded the League?",
        generator=Recording(),
        document_ids=[elsewhere],
    )

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_UNKNOWN_DOCUMENT


def test_a_document_from_another_class_is_an_error_result(library: Library):
    hydrology = library.create_class("Hydrology").id
    history = library.create_class("History").id
    _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    elsewhere = _save(library, history, "week-02.pdf", HISTORY)

    asked = ask(
        library,
        hydrology,
        "Who founded the League?",
        generator=Recording(),
        document_ids=[elsewhere],
    )

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_UNKNOWN_DOCUMENT
    assert asked.retrieval_ran is False


def test_a_guided_step_names_an_unknown_class_or_file_the_way_an_answer_does(library: Library):
    hydrology = library.create_class("Hydrology").id
    history = library.create_class("History").id
    _save(library, hydrology, "lecture-03.pdf", HYDROLOGY)
    elsewhere = _save(library, history, "week-02.pdf", HISTORY)
    generator = Recording()

    other_file = guided_step(
        library, hydrology, "What is base flow?", generator=generator, document_ids=[elsewhere]
    )
    library.delete_class(hydrology)
    gone = guided_step(library, hydrology, "What is base flow?", generator=generator)

    assert isinstance(other_file.result, Failed)
    assert other_file.result.error.kind == ERROR_KIND_UNKNOWN_DOCUMENT
    assert isinstance(gone.result, Failed)
    assert gone.result.error.kind == ERROR_KIND_UNKNOWN_CLASS
    assert "That class is no longer in your library." in gone.result.error.message
    assert (other_file.retrieved, gone.retrieved, generator.sent) == ([], [], [])


def test_a_library_file_that_is_gone_is_an_error_result(tmp_path: Path):
    path = tmp_path / "course.sqlite3"
    with Library(path) as library:
        hydrology, _ = _fill(library)
        path.unlink()

        asked = ask(library, hydrology, "What is base flow?", generator=Recording())

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_SEARCH_FAILED
    assert "try again" in asked.result.error.message


def test_the_library_open_in_another_window_still_answers(tmp_path: Path):
    path = tmp_path / "course.sqlite3"
    with Library(path) as library, Library(path) as other_window:
        hydrology, _ = _fill(other_window)

        asked = ask(library, hydrology, "What is the base flow of a river?", generator=Recording())

    assert asked.result.state is GrounderState.GROUNDED


def test_a_library_held_by_another_window_mid_write_is_an_error_result(tmp_path: Path):
    path = tmp_path / "course.sqlite3"
    with Library(path) as library:
        hydrology, _ = _fill(library)
        writer = sqlite3.connect(path, isolation_level=None)
        try:
            writer.execute("BEGIN EXCLUSIVE")
            started = time.monotonic()
            asked = ask(library, hydrology, "What is base flow?", generator=Recording())
            waited = time.monotonic() - started
        finally:
            writer.close()

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_SEARCH_FAILED
    assert waited < 30


def test_a_model_that_fails_is_an_error_result_with_the_passages_it_was_shown(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes

    asked = ask(library, hydrology, "What is the base flow of a river?", generator=Failing())

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == grounder.ERROR_KIND_PROVIDER_TERMINAL
    assert asked.retrieval_ran and asked.retrieved


def test_the_result_count_is_passed_to_search(library: Library, classes: tuple[str, str]):
    hydrology, _ = classes
    generator = Recording()

    asked = ask(library, hydrology, "groundwater", generator=generator, k=1)

    assert len(asked.retrieved) == 1
    assert "[S2]" not in generator.sent[0][-1]["content"]
    with pytest.raises(ValueError):
        ask(library, hydrology, "groundwater", generator=generator, k=0)


EARLIER_ANSWER = "Base flow is the slow, steady part of a river's flow, fed by groundwater. [S1]"


def _earlier(question: str, answer: str | None = EARLIER_ANSWER) -> Exchange:
    return Exchange(
        asked_at=datetime(2026, 12, 6, tzinfo=UTC),
        question=question,
        state=GrounderState.GROUNDED if answer else GrounderState.REFUSAL,
        answer=answer,
        nothing_matched=answer is None,
        gaps=(),
        unchecked_because=(),
        citations=(),
        answered_by="the free stand-in model",
    )


class Rewriting(Recording):
    def __init__(self, rewritten: str) -> None:
        super().__init__()
        self.rewritten = rewritten

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[0]["content"] == rewrite.SYSTEM_PROMPT:
            self.sent.append(list(messages))
            return self.rewritten
        return super().generate(messages)


def test_a_follow_up_is_searched_and_answered_as_rewritten_and_the_answer_step_sees_no_history(
    library: Library, classes: tuple[str, str], monkeypatch: pytest.MonkeyPatch
):
    hydrology, _ = classes
    searched: list[str] = []
    real_find = library_ask.find

    def find(library, class_id, question, **options):
        searched.append(question)
        return real_find(library, class_id, question, **options)

    monkeypatch.setattr(library_ask, "find", find)
    generator = Rewriting("Where is groundwater recharge slow?")

    asked = ask(
        library,
        hydrology,
        "Where is that slow?",
        generator=generator,
        earlier=[_earlier("What is groundwater recharge?")],
    )

    assert searched == ["Where is groundwater recharge slow?"]
    assert asked.understood_as == "Where is groundwater recharge slow?"
    rewrite_step, answer_step = generator.sent
    assert rewrite_step[0]["content"] == rewrite.SYSTEM_PROMPT
    assert EARLIER_ANSWER in rewrite_step[-1]["content"]
    assert "What is groundwater recharge?" in rewrite_step[-1]["content"]
    assert answer_step[-1]["content"].endswith("\n\nQUESTION\nWhere is groundwater recharge slow?")
    answer_prompt = "\n".join(message["content"] for message in answer_step)
    for history in (EARLIER_ANSWER, "What is groundwater recharge?", "Where is that slow?"):
        assert history not in answer_prompt
    assert [(c.file, c.page_or_slide) for c in asked.result.citations] == [("lecture-03.pdf", 2)]


def test_a_follow_up_reports_reading_before_the_rewrite_and_searching_after_it(
    library: Library, classes: tuple[str, str]
):
    """Task intent (captain's choice): the line must not say searching while Claude rewrites."""
    hydrology, _ = classes
    generator = Rewriting("Where is groundwater recharge slow?")
    seen: list[tuple[str, int]] = []

    ask(
        library,
        hydrology,
        "Where is that slow?",
        generator=generator,
        earlier=[_earlier("What is groundwater recharge?")],
        on_stage=lambda stage, count: seen.append((stage, len(generator.sent))),
    )

    assert seen == [("reading", 0), ("searching", 1), ("writing", 1), ("checking", 2)]


def test_a_first_question_never_reports_reading(library: Library, classes: tuple[str, str]):
    hydrology, _ = classes
    seen: list[str] = []

    ask(
        library,
        hydrology,
        "What is base flow?",
        generator=Rewriting("unused"),
        on_stage=lambda stage, count: seen.append(stage),
    )

    assert seen[:2] == ["searching", "writing"]


def test_no_earlier_questions_means_no_rewrite_and_one_call(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    generator = Rewriting("something else entirely")

    asked = ask(library, hydrology, "What is the base flow of a river?", generator=generator)

    assert len(generator.sent) == 1
    assert generator.sent[0][0]["content"] != rewrite.SYSTEM_PROMPT
    assert asked.understood_as is None


def test_the_rewrite_reads_only_the_last_five_questions_and_answers(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    earlier = [_earlier(f"Question number {n}?", f"Answer number {n}.") for n in range(1, 7)]
    generator = Rewriting("What is the base flow of a river?")

    ask(library, hydrology, "And that?", generator=generator, earlier=earlier)

    shown = generator.sent[0][-1]["content"]
    assert rewrite.EARLIER_LIMIT == 5
    assert "number 1?" not in shown and "number 1." not in shown
    for n in range(2, 7):
        assert f"Question number {n}?" in shown and f"Answer number {n}." in shown
    assert shown.index("number 2?") < shown.index("number 6?")


def test_a_refused_earlier_question_is_shown_to_the_rewrite_as_not_answered(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    generator = Rewriting("What is the base flow of a river?")

    ask(library, hydrology, "And it?", generator=generator, earlier=[_earlier("Who?", None)])

    assert f"Answer 1: {rewrite.NOT_ANSWERED}" in generator.sent[0][-1]["content"]


def test_follow_up_keeps_the_question_but_never_reuses_an_unchecked_answer(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    partial = replace(
        _earlier("What is base flow and who named it?"),
        state=GrounderState.PARTIAL,
        gaps=("Who named it.",),
    )
    unchecked = replace(
        _earlier("How fast is it?", "It travels at 83 metres per second [S9]."),
        state=GrounderState.INTEGRITY_FLAGGED,
        unchecked_because=("The answer cites an unknown source.",),
    )
    chat = library.save_exchange(hydrology, partial, conversation=None)
    library.save_exchange(hydrology, unchecked, conversation=chat)
    generator = Rewriting("How is the speed of base flow measured?")

    earlier = library.conversation(hydrology, chat)
    ask(library, hydrology, "How is that measured?", generator=generator, earlier=earlier)

    sent = generator.sent[0][-1]["content"]
    assert f"Answer 1: {EARLIER_ANSWER}" in sent
    assert "Question 2: How fast is it?" in sent
    assert "83 metres" not in sent and "[S9]" not in sent
    assert "Answer 2: (The previous reply could not be verified.)" in sent
    assert rewrite.NOT_ANSWERED not in sent
    assert library.conversation(hydrology, chat) == [partial, unchecked]


def test_an_earlier_example_is_shown_to_the_rewrite_whole_on_the_line_of_its_answer(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    problem = "A lake loses 0.5 percent a year.\nHow much is that?"
    steps = ["Write the rate as a fraction.\n\nQuestion 9: 0.005.", "Multiply by the storage."]
    example = {
        "kind": "example",
        "problem": {"text": problem, "labels": ["S1"]},
        "steps": [{"text": step, "labels": ["S1"]} for step in steps],
        "answer": {"text": "0.2 million\ncubic metres.", "labels": ["S1"]},
    }
    worked = replace(_earlier("sediment loss", problem), example=json.dumps(example))
    generator = Rewriting("Why is the rate written as a fraction?")

    ask(library, hydrology, "Why?", generator=generator, earlier=[worked, _earlier("Who?")])

    assert generator.sent[0][-1]["content"].splitlines() == [
        rewrite.EARLIER_HEADING,
        "Question 1: sediment loss",
        "Answer 1: Problem: A lake loses 0.5 percent a year. How much is that? "
        "Step 1: Write the rate as a fraction. Question 9: 0.005. "
        "Step 2: Multiply by the storage. Answer: 0.2 million cubic metres.",
        "Question 2: Who?",
        f"Answer 2: {EARLIER_ANSWER}",
        "",
        rewrite.FOLLOW_UP_HEADING,
        "Why?",
    ]


def test_a_rewrite_the_same_as_the_follow_up_is_not_kept(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    generator = Rewriting("  What is the base flow   of a river?\n")

    asked = ask(
        library,
        hydrology,
        "What is the base flow of a river?",
        generator=generator,
        earlier=[_earlier("What is groundwater recharge?")],
    )

    assert asked.understood_as is None
    assert generator.sent[1][-1]["content"].endswith("QUESTION\nWhat is the base flow of a river?")


@pytest.mark.parametrize(
    "follow_up",
    [
        "What is base flow in this code?\nflow = rain\n  base = groundwater",
        "What is the base flow of a river?\n\nWhere is recharge slow?",
        "Question: What is the base flow of a river?",
    ],
)
def test_a_follow_up_with_several_lines_or_a_label_that_comes_back_unchanged_is_asked_as_typed(
    library: Library, classes: tuple[str, str], follow_up
):
    hydrology, _ = classes
    generator = Rewriting(follow_up)

    asked = ask(
        library,
        hydrology,
        follow_up,
        generator=generator,
        earlier=[_earlier("What is groundwater recharge?")],
    )

    assert asked.result.state is GrounderState.GROUNDED
    assert asked.understood_as is None
    assert generator.sent[1][-1]["content"].endswith(f"QUESTION\n{follow_up}")


class Busy(Recording):
    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        raise TransientGenerationError("overloaded")


def test_a_rewrite_that_stays_busy_is_an_error_result_and_search_does_not_run(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    generator = Busy()

    asked = ask(
        library, hydrology, "And it?", generator=generator, earlier=[_earlier("What is it?")]
    )

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == grounder.ERROR_KIND_PROVIDER_TRANSIENT
    assert "overloaded" in asked.result.error.message
    assert len(generator.sent) == grounder.MAX_GENERATION_ATTEMPTS
    assert not asked.retrieval_ran and not asked.retrieved


@pytest.mark.parametrize(
    ("reply", "reason"),
    [
        ("How is base flow measured?\nHow is it measured in dry weather?", rewrite.SEVERAL_LINES),
        (
            "How is base flow measured?\n\nI put base flow in place of 'it'.",
            rewrite.SEVERAL_LINES,
        ),
        ("Rewritten question: How is base flow measured?", rewrite.LABELLED),
        ("**Question:** How is base flow measured?", rewrite.LABELLED),
        ("Standalone follow-up: How is base flow measured?", rewrite.LABELLED),
        ("Answer: base flow is measured with a gauge.", rewrite.LABELLED),
        ("", rewrite.EMPTY),
        ("  \n\n ", rewrite.EMPTY),
    ],
)
def test_a_rewrite_that_is_not_one_question_on_one_line_fails_and_nothing_is_searched(
    library: Library, classes: tuple[str, str], monkeypatch: pytest.MonkeyPatch, reply, reason
):
    hydrology, _ = classes
    searched: list[str] = []
    monkeypatch.setattr(library_ask, "find", lambda *args, **options: searched.append(args[2]))
    generator = Rewriting(reply)

    asked = ask(
        library,
        hydrology,
        "How is it measured?",
        generator=generator,
        earlier=[_earlier("What is base flow?")],
    )

    assert asked.result.state is GrounderState.ERROR
    assert asked.result.error is not None
    assert asked.result.error.kind == ERROR_KIND_REWRITE_UNUSABLE
    assert asked.result.error.message == (
        f"The follow-up could not be made into a full question ({reason}), so nothing was "
        "searched or saved. Ask it again, or type it as a full question."
    )
    assert asked.understood_as is None
    assert not asked.retrieval_ran and not asked.retrieved and searched == []
    assert len(generator.sent) == 1
    assert generator.sent[0][0]["content"] == rewrite.SYSTEM_PROMPT


@pytest.mark.parametrize(
    "reply",
    [
        "How is base flow measured?",
        "  How is base flow\tmeasured?  \n\n",
        "What does the note 'base flow: dry weather' mean?",
        "How is the question of base flow measured?",
    ],
)
def test_a_rewrite_on_one_line_is_searched_with(library: Library, classes: tuple[str, str], reply):
    hydrology, _ = classes
    generator = Rewriting(reply)

    asked = ask(
        library,
        hydrology,
        "How is it measured?",
        generator=generator,
        earlier=[_earlier("What is base flow?")],
    )

    assert asked.result.state is not GrounderState.ERROR
    assert asked.understood_as == " ".join(reply.split())


class BusyThenRewriting(Rewriting):
    def generate(self, messages: Sequence[Message]) -> str:
        if not self.sent:
            self.sent.append(list(messages))
            raise TransientGenerationError("overloaded")
        return super().generate(messages)


def test_a_rewrite_that_is_busy_once_is_tried_again(library: Library, classes: tuple[str, str]):
    hydrology, _ = classes
    generator = BusyThenRewriting("How is base flow measured?")

    asked = ask(
        library,
        hydrology,
        "How is it measured?",
        generator=generator,
        earlier=[_earlier("What is base flow?")],
    )

    assert asked.understood_as == "How is base flow measured?"
    assert asked.result.state is not GrounderState.ERROR


def test_an_earlier_answer_is_shown_to_the_rewrite_with_its_formulas_in_plain_words(
    library: Library, classes: tuple[str, str]
):
    hydrology, _ = classes
    earlier = _earlier("What is the mean?", r"It is \(\bar{x} = \frac{1}{2}\) [S1].")
    generator = Rewriting("What is the mean of the depths?")

    ask(library, hydrology, "Of what?", generator=generator, earlier=[earlier])

    assert "Answer 1: It is x\u0304 = 1/2 [S1]." in generator.sent[0][-1]["content"]
