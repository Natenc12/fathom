"""Worked examples and practice problems through the helper.

A real PDF with a solved problem is imported through the tutor's own import, then asked about in
the example mode with the free stand-in, as the window will. The stand-in copies the page's
Problem, Step and Answer lines; so these tests prove the plumbing (citations that open real
passages, what is saved and read back, the labels, the answer check), not the quality of any
model's example.

The #417 tests near the end cover the owner's ruling on that issue: save practice under its own
label, and mark it made up when a follow-up reads it.
"""

from __future__ import annotations

import io
import itertools
import json
import re
import sqlite3
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

import pytest
from old_library import undo_version_13
from reportlab.pdfgen import canvas

import gct.library.cli as cli
from gct.grounder.answer import GrounderState
from gct.grounder.example import MADE_UP
from gct.library import (
    Exchange,
    Library,
    SavedCitation,
    SavedFile,
    UpgradeError,
    rewrite,
    schema,
)
from gct.library.helper import Helper
from gct.providers.base import PRACTICE_MODE, Message, TransientGenerationError
from gct.providers.claude import NOT_SIGNED_IN, WINDOW_NOT_SIGNED_IN, ClaudeNotSignedInError
from gct.providers.standin import StandInGeneration
from gct.search.combined import find

LECTURE = [
    "Lecture 4: Worked example, sediment loss",
    "Problem: The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its",
    "storage to sediment each year. How much storage is lost in one year?",
    "Step 1: Write the loss rate as a fraction. 0.5 percent is 0.005.",
    "Step 2: Multiply the storage by the rate. That is 40 million times 0.005.",
    "Step 3: Work out the product. 40 million times 0.005 is 0.2 million.",
    "Answer: The Kell Reservoir loses 0.2 million cubic metres of storage each year.",
]
NOTES = ["Lecture 5: Spillways", "A spillway passes flood water around a dam."]
HYDROLOGY = {"class": "Hydrology"}
Reply = dict[str, object]


def pdf_of_pages(path: Path, pages: list[list[str]]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for lines in pages:
        for row, line in enumerate(lines):
            pdf.drawString(40, 760 - 14 * row, line)
        pdf.showPage()
    pdf.save()
    return path


class Calls:
    def __init__(self, place: cli._Place) -> None:
        self.written: list[str] = []
        self.helper = Helper(place, StandInGeneration, self.written.append)
        self.numbers = itertools.count(1)

    def __call__(self, op: str, **fields: object) -> tuple[list[Reply], Reply]:
        before = len(self.written)
        self.helper.handle(json.dumps({"id": next(self.numbers), "op": op, **fields}).encode())
        messages = [json.loads(line) for line in self.written[before:]]
        return messages[:-1], messages[-1]


@pytest.fixture
def library_path(tmp_path: Path) -> Path:
    path = tmp_path / "library.sqlite3"
    pdf = pdf_of_pages(tmp_path / "lectures.pdf", [LECTURE, NOTES])
    assert (
        cli.main(["--library", str(path), "add-class", "Hydrology"], generator=StandInGeneration)
        == 0
    )
    assert (
        cli.main(
            ["--library", str(path), "import", "Hydrology", str(pdf)], generator=StandInGeneration
        )
        == 0
    )
    return path


@pytest.fixture
def call(library_path: Path) -> Calls:
    return Calls(cli._place(str(library_path)))


def result(reply: Reply) -> dict[str, object]:
    assert reply["ok"] is True, reply
    found = reply["result"]
    assert isinstance(found, dict)
    return found


def test_the_example_comes_back_in_steps_and_each_citation_opens_the_page_that_solves_it(call):
    progress, reply = call(
        "ask", **HYDROLOGY, question="how much storage is lost to sediment", mode="example"
    )

    found = result(reply)
    example = found["example"]
    assert isinstance(example, dict)
    assert example["kind"] == "example"
    assert example["problem"]["text"].startswith("The Kell Reservoir holds 40 million")
    assert [step["text"][:6] for step in example["steps"]] == ["Write ", "Multip", "Work o"]
    assert example["answer"]["text"] == (
        "The Kell Reservoir loses 0.2 million cubic metres of storage each year."
    )
    assert found["state"] == "GROUNDED"
    [citation] = found["citations"]
    assert example["problem"]["citations"] == [citation["number"]]
    assert all(step["citations"] == [citation["number"]] for step in example["steps"])
    assert (citation["file"], citation["page_or_slide"]) == ("lectures.pdf", 1)
    opened = result(call("source", **HYDROLOGY, passage=citation["passage_id"])[1])
    assert "Step 3: Work out the product" in str(opened["before"]) + str(opened["marked"]) + str(
        opened["after"]
    )
    assert [each["stage"] for each in progress] == ["searching", "writing", "checking"]


def test_an_example_is_saved_and_a_new_helper_reads_it_back_whole(call, library_path):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])

    reopened = Calls(cli._place(str(library_path)))
    shown = result(reopened("show", **HYDROLOGY, number=asked["conversation"])[1])

    [exchange] = shown["exchanges"]
    assert exchange["example"] == asked["example"]
    assert exchange["citations"] == asked["citations"]


@pytest.mark.parametrize("mode", ["answer", "example"])
def test_an_answer_the_library_could_not_save_still_comes_back_whole_with_why(
    call, library_path: Path, monkeypatch: pytest.MonkeyPatch, mode: str
):
    asked = {**HYDROLOGY, "question": "How much storage is lost to sediment?", "mode": mode}
    saved = result(call("ask", **asked)[1])
    monkeypatch.setattr(cli, "Library", lambda path, **_: Library(path, timeout=0.1))
    other_window = sqlite3.connect(library_path, isolation_level=None)
    other_window.execute("BEGIN IMMEDIATE")

    reply = call("ask", **asked)[1]
    other_window.close()

    assert reply["ok"] is False
    assert str(reply["error"]).startswith(
        "The question and its answer were not saved: another window is using the library"
    )
    unsaved = reply["result"]
    assert isinstance(unsaved, dict)
    assert saved.pop("conversation") == 1
    assert saved.pop("asked_at") and unsaved.pop("asked_at")
    assert saved["state"] == "GROUNDED" and saved["citations"]
    assert unsaved == saved


def test_a_worked_example_asked_as_a_follow_up_searches_with_the_question_as_understood(
    call, monkeypatch: pytest.MonkeyPatch
):
    first = result(call("ask", **HYDROLOGY, question="What is sediment loss?", mode="example")[1])
    searched: list[str] = []

    def recorded(library, class_id, question, **options):
        searched.append(question)
        return find(library, class_id, question, **options)

    monkeypatch.setattr("gct.library.ask.find", recorded)
    progress, reply = call(
        "ask",
        **HYDROLOGY,
        question="Show how it is worked out",
        mode="example",
        conversation=first["conversation"],
    )

    found = result(reply)
    understood = "Show how sediment loss is worked out"
    assert found["question"] == "Show how it is worked out"
    assert found["understood_as"] == understood
    assert [each.startswith(understood) for each in searched] == [True, True]
    assert found["example"] == first["example"]
    stages = [each["stage"] for each in progress]
    assert stages == ["reading", "searching", "writing", "checking"]


@pytest.mark.parametrize(
    ("op", "fields", "heading"),
    [
        ("ask", {"mode": "example"}, "ERROR: no answer.\n\n"),
        ("guide", {"move": "next", "turns": []}, ""),
    ],
    ids=["worked-example", "guide"],
)
def test_a_worked_example_or_guide_step_whose_search_fails_says_so_and_writes_nothing(
    call, library_path: Path, op: str, fields: dict[str, object], heading: str
):
    def send(line: str) -> None:
        call.written.append(line)
        if json.loads(line).get("stage") == "searching":
            library_path.unlink()

    call.helper = Helper(cli._place(str(library_path)), StandInGeneration, send)

    progress, reply = call(op, **HYDROLOGY, question="sediment loss", **fields)

    assert (reply["ok"], reply["result"]) == (False, {})
    assert str(reply["error"]).startswith(f"{heading}The class could not be searched")
    assert [each["stage"] for each in progress] == ["searching"]


def test_a_topic_with_no_solved_problem_is_refused_and_shows_no_example(call):
    found = result(
        call("ask", **HYDROLOGY, question="worked example of a pumping test", mode="example")[1]
    )

    assert found["state"] == "REFUSAL"
    assert found["example"] is None
    assert found["citations"] == []


def test_a_practice_problem_is_marked_made_up_cites_nothing_and_sits_after_the_example(call):
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])

    practice = result(
        call(
            "ask",
            **HYDROLOGY,
            question="sediment loss",
            mode="practice",
            conversation=first["conversation"],
        )[1]
    )

    assert practice["heading"] == MADE_UP == "Made up by Claude, not from your files"
    assert practice["citations"] == []
    assert practice["sources"] == []
    example = practice["example"]
    assert isinstance(example, dict) and example["kind"] == "practice"
    assert all(part["citations"] == [] for part in (example["problem"], *example["steps"]))
    shown = result(call("show", **HYDROLOGY, number=first["conversation"])[1])
    assert [each["example"]["kind"] for each in shown["exchanges"]] == ["example", "practice"]


def shown_in_terminal(library_path: Path, number: object, capsys) -> str:
    capsys.readouterr()
    argv = ["--library", str(library_path), "show", "Hydrology", str(number)]
    assert cli.main(argv, generator=StandInGeneration) == 0
    return capsys.readouterr().out


def test_terminal_shows_a_saved_example_with_its_steps_its_answer_and_their_sources(
    call, library_path: Path, capsys
):
    reply = (
        "PROBLEM: How much storage is lost? [S2]\n"
        "STEP 1: Write the **loss rate** as a fraction. [S2]\n"
        "STEP 2: Multiply the storage by the rate. [S1][S2]\n"
        "ANSWER: 0.2 million cubic metres. [S1]"
    )
    call.helper = Helper(
        cli._place(str(library_path)), lambda: Scripted(reply), call.written.append
    )
    question = "sediment loss from a reservoir, and a spillway round a dam"
    asked = result(call("ask", **HYDROLOGY, question=question, mode="example")[1])

    out = shown_in_terminal(library_path, asked["conversation"], capsys)

    first, second = (each["page_or_slide"] for each in asked["citations"])
    assert {first, second} == {1, 2}
    assert (
        "\nGROUNDED: answered from your files.\n"
        "\nHow much storage is lost? [1]\n"
        "\nStep 1. Write the loss rate as a fraction. [1]\n"
        "\nStep 2. Multiply the storage by the rate. [2] [1]\n"
        "\nAnswer: 0.2 million cubic metres. [2]\n"
        "\nSources:\n"
        f"  [1] lectures.pdf, page {first}\n"
        f"  [2] lectures.pdf, page {second}\n"
    ) in out


def test_terminal_shows_a_saved_practice_problem_with_its_steps_and_answer_marked_made_up(
    call, library_path: Path, capsys
):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="practice")[1])
    example = asked["example"]
    assert isinstance(example, dict) and example["steps"]

    out = shown_in_terminal(library_path, asked["conversation"], capsys)

    steps = [
        f"Step {number}. {each['text']}" for number, each in enumerate(example["steps"], start=1)
    ]
    told = [example["problem"]["text"], *steps, f"Answer: {example['answer']['text']}"]
    assert (
        "\nMADE UP: made up by Claude, not from your files.\n\n"
        + "\n\n".join(told)
        + "\n\nAnswered by "
    ) in out


def test_terminal_does_not_say_the_files_miss_a_topic_that_only_has_no_solved_problem(
    call, library_path: Path, capsys
):
    refused = result(call("ask", **HYDROLOGY, question="spillway", mode="example")[1])
    covered = result(call("ask", **HYDROLOGY, question="What is a spillway?")[1])
    assert (refused["state"], refused["nothing_matched"]) == ("REFUSAL", False)
    assert covered["state"] == "GROUNDED"

    out = shown_in_terminal(library_path, refused["conversation"], capsys)

    assert (
        "\nREFUSAL: not answered, because it was not found in your files for this class.\n"
        "\nNot covered by your files:\n"
        "  no solved problem on this topic appears in the sources.\n"
    ) in out


def test_a_right_answer_is_correct_and_a_wrong_one_is_not_yet_and_never_gives_the_answer_away(call):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": asked["conversation"], "reply": 1}

    right = result(call("check-answer", **where, answer="0.2 million cubic metres")[1])
    wrong = result(call("check-answer", **where, answer="2 million cubic metres")[1])

    assert right == {"verdict": "correct", "feedback": ""}
    assert wrong["verdict"] == "not yet"
    assert "0.2" not in str(wrong["feedback"])


def test_an_empty_answer_to_a_real_example_is_not_checked(call):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": asked["conversation"], "reply": 1}

    nothing = call("check-answer", **where, answer="   ")[1]

    assert nothing["ok"] is False
    assert "Type your answer" in str(nothing["error"])


def test_a_reply_that_is_not_an_example_is_not_checked(call):
    plain = result(call("ask", **HYDROLOGY, question="What is a spillway?")[1])
    where = {**HYDROLOGY, "conversation": plain["conversation"], "reply": 1}

    not_a_problem = call("check-answer", **where, answer="a dam")[1]

    assert not_a_problem["ok"] is False
    assert "not a worked example" in str(not_a_problem["error"])


def test_an_unknown_mode_is_refused_not_treated_as_a_plain_answer(call):
    reply = call("ask", **HYDROLOGY, question="sediment loss", mode="quiz")[1]

    assert reply["ok"] is False


def test_a_library_made_before_examples_upgrades_and_then_saves_one(library_path: Path):
    undo_version_13(library_path)
    connection = sqlite3.connect(library_path, isolation_level=None)
    connection.execute("DROP TRIGGER made_up_cites_nothing")
    for table in (
        "worked_examples",
        "document_added",
        "conversation_titles",
        "message_files",
        "notes_passages",
        "earlier_passages",
    ):
        connection.execute(f"DROP TABLE {table}")
    connection.execute("PRAGMA user_version = 7")
    connection.close()

    with Library(library_path) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (
            7,
            schema.VERSION,
        )
        assert library.check() == []

    call = Calls(cli._place(str(library_path)))
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    assert asked["example"] is not None


class Scripted:
    model_id = "scripted"

    def __init__(self, reply: str) -> None:
        self.reply = reply

    def generate(self, messages: list[Message]) -> str:
        return self.reply


def test_a_failed_check_of_an_answer_says_so_in_words_not_as_a_wrong_answer(
    call, library_path: Path
):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    muddled = Calls(cli._place(str(library_path)))
    muddled.helper = Helper(
        cli._place(str(library_path)), lambda: Scripted("hmm"), muddled.written.append
    )

    reply = muddled(
        "check-answer", **HYDROLOGY, conversation=asked["conversation"], reply=1, answer="3"
    )[1]

    assert reply["ok"] is False
    assert "could not be checked" in str(reply["error"])


class Failing:
    model_id = "failing"

    def __init__(self, failure: Exception) -> None:
        self.failure = failure

    def generate(self, messages: list[Message]) -> str:
        raise self.failure


@pytest.mark.parametrize(
    ("failure", "words"),
    [
        (TransientGenerationError("The model is busy. Try again in a minute."), "busy"),
        (RuntimeError("Claude is not signed in on this Mac."), "not signed in"),
    ],
)
def test_a_check_the_provider_stops_shows_the_providers_own_words_and_no_exception_name(
    call, library_path: Path, failure: Exception, words: str
):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    stopped = Calls(cli._place(str(library_path)))
    stopped.helper = Helper(
        cli._place(str(library_path)), lambda: Failing(failure), stopped.written.append
    )

    reply = stopped(
        "check-answer", **HYDROLOGY, conversation=asked["conversation"], reply=1, answer="3"
    )[1]

    assert reply["ok"] is False
    assert words in str(reply["error"])
    assert "Error" not in str(reply["error"])
    assert "error_kind" not in reply


def test_checking_an_answer_while_claude_is_signed_out_reaches_the_window_as_signed_out(
    call, library_path: Path
):
    """#418: the window offers Sign in to Claude beside the answer box from this kind."""
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    signed_out = Calls(cli._place(str(library_path)))
    signed_out.helper = Helper(
        cli._place(str(library_path)),
        lambda: Failing(ClaudeNotSignedInError(NOT_SIGNED_IN)),
        signed_out.written.append,
    )

    reply = signed_out(
        "check-answer", **HYDROLOGY, conversation=asked["conversation"], reply=1, answer="3"
    )[1]

    assert (reply["ok"], reply["error"]) == (False, WINDOW_NOT_SIGNED_IN)
    assert reply["error_kind"] == "claude-signed-out"


class BusyOnceThenTheLibraryBreaks(StandInGeneration):
    def __init__(self, library: Path) -> None:
        self.library = library
        self.busy = True

    def generate(self, messages: Sequence[Message]) -> str:
        if self.busy:
            self.busy = False
            raise TransientGenerationError("Claude did not answer within 120 seconds.")
        damage = sqlite3.connect(self.library)
        damage.execute("DROP TABLE passage_vectors")
        damage.close()
        return super().generate(messages)


@pytest.mark.parametrize("mode", ["answer", "example"])
def test_a_library_problem_after_claude_recovers_is_shown_as_the_library_problem(
    call, library_path: Path, mode: str
):
    asked = result(call("ask", **HYDROLOGY, question="What is a spillway?")[1])
    recovered = Calls(cli._place(str(library_path)))
    recovered.helper = Helper(
        cli._place(str(library_path)),
        lambda: BusyOnceThenTheLibraryBreaks(library_path),
        recovered.written.append,
    )

    reply = recovered(
        "ask",
        **HYDROLOGY,
        question="How does it work?",
        mode=mode,
        conversation=asked["conversation"],
    )[1]

    assert reply["ok"] is False
    assert "ERROR: no answer.\n\nThe class could not be searched" in str(reply["error"])
    assert "120 seconds" not in str(reply["error"])


def test_a_reply_number_past_the_end_of_the_chat_is_not_a_reply_to_check(call):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": asked["conversation"], "reply": 2}

    reply = call("check-answer", **where, answer="3")[1]

    assert reply["ok"] is False
    assert "not a worked example" in str(reply["error"])


KELL_PROBLEM = (
    "The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its storage to "
    "sediment each year. How much storage is lost in one year?"
)
LAKE_PRACTICE = (
    "PROBLEM: A lake holds 60 million cubic metres and loses 0.5 percent of its storage each "
    "year. How much is lost?\n"
    "STEP 1: Multiply 60 million by 0.005.\n"
    "ANSWER: 0.3 million cubic metres each year."
)
LAKE_PROBLEM = (
    "A lake holds 60 million cubic metres and loses 0.5 percent of its storage each year. "
    "How much is lost?"
)
KELL_TOLD = (
    f"Problem: {KELL_PROBLEM} "
    "Step 1: Write the loss rate as a fraction. 0.5 percent is 0.005. "
    "Step 2: Multiply the storage by the rate. That is 40 million times 0.005. "
    "Step 3: Work out the product. 40 million times 0.005 is 0.2 million. "
    "Answer: The Kell Reservoir loses 0.2 million cubic metres of storage each year."
)
LAKE_TOLD = (
    f"Problem: {LAKE_PROBLEM} "
    "Step 1: Multiply 60 million by 0.005. "
    "Answer: 0.3 million cubic metres each year."
)
MARKED_MADE_UP = "made up by Claude as practice, not from the student's files"
RULE_6 = (
    "6. An earlier answer marked as made up is a practice problem Claude invented. It is not from "
    "the student's files. If the follow-up points back to it, say in the rewritten question that "
    "it is about the made-up practice problem, and never state its invented details as facts."
)
MESSAGES_V10 = """
    CREATE TABLE messages (
        id INTEGER PRIMARY KEY,
        conversation_id INTEGER NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 1),
        asked_at TEXT NOT NULL CHECK (
            asked_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:*'
        ),
        question TEXT NOT NULL CHECK (trim(question) <> ''),
        state TEXT NOT NULL
            CHECK (state IN ('GROUNDED', 'PARTIAL', 'REFUSAL', 'INTEGRITY_FLAGGED')),
        answer TEXT,
        nothing_matched INTEGER NOT NULL CHECK (nothing_matched IN (0, 1)),
        gaps TEXT NOT NULL CHECK (json_valid(gaps) AND json_type(gaps) = 'array'),
        unchecked_because TEXT NOT NULL
            CHECK (json_valid(unchecked_because) AND json_type(unchecked_because) = 'array'),
        answered_by TEXT NOT NULL CHECK (trim(answered_by) <> ''),
        UNIQUE (conversation_id, position)
    ) STRICT
    """
SAVED = (
    "conversations",
    "messages",
    "citations",
    "understood_as",
    "worked_examples",
    "message_files",
)
STAND_IN = "the free stand-in model (standin-quoted-sentence-v1), which does not really read"


def _part(text: str, labels: list[str]) -> dict[str, object]:
    return {"text": text, "labels": labels}


def _version_10_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A chat as version 10 saved it: a worked example, a practice problem and a follow-up, all
    three labelled GROUNDED, in a library with no made-up label and no rule against its sources."""
    lectures = pdf_of_pages(path.with_name("lectures.pdf"), [LECTURE, NOTES])
    with monkeypatch.context() as before_11:
        before_11.setattr(schema, "VERSION", 10)
        before_11.setattr(
            schema,
            "STATEMENTS",
            tuple(
                MESSAGES_V10 if each == schema.MESSAGES else each
                for each in schema.STATEMENTS
                if each not in (schema.MADE_UP_CITES_NOTHING, *schema.SLIDE_PASSAGES)
            ),
        )
        before_11.setattr(schema, "UPGRADES", {})
        for argv in (["add-class", "Hydrology"], ["import", "Hydrology", str(lectures)]):
            assert cli.main([argv[0], "--library", str(path), *argv[1:]], generator=never) == 0
        connection = sqlite3.connect(path)
        try:
            [(kell,)] = connection.execute(
                "SELECT stable_id FROM passages WHERE page_or_slide = 1"
            ).fetchall()
        finally:
            connection.close()
        cited = SavedCitation("S1", "lectures.pdf", 1, kell)
        worked = {
            "kind": "example",
            "problem": _part(KELL_PROBLEM, ["S1"]),
            "steps": [_part("Write the loss rate as a fraction. 0.5 percent is 0.005.", ["S1"])],
            "answer": _part("The Kell Reservoir loses 0.2 million cubic metres each year.", ["S1"]),
        }
        practice = {
            "kind": "practice",
            "problem": _part(LAKE_PROBLEM, []),
            "steps": [_part("Multiply 60 million by 0.005.", [])],
            "answer": _part("0.3 million cubic metres each year.", []),
        }
        with Library(path) as old:
            [hydrology] = old.list_classes()
            [document] = old.list_documents(hydrology.id)
            for number, exchange in enumerate(
                (
                    _saved("sediment loss", KELL_PROBLEM, (cited,), example=json.dumps(worked)),
                    _saved("sediment loss", LAKE_PROBLEM, (), example=json.dumps(practice)),
                    _saved(
                        "How much would it lose in two years?",
                        "It loses 0.2 million cubic metres a year, so 0.4 million in two. [S1]",
                        (cited,),
                        understood_as="How much would the Kell Reservoir lose in two years?",
                        picked=(SavedFile(document.id, "lectures.pdf"),),
                    ),
                )
            ):
                old.save_exchange(hydrology.id, exchange, conversation=1 if number else None)
    undo_version_13(path)


def _saved(
    question: str,
    answer: str,
    citations: tuple[SavedCitation, ...],
    *,
    example: str | None = None,
    understood_as: str | None = None,
    picked: tuple[SavedFile, ...] = (),
) -> Exchange:
    return Exchange(
        asked_at=datetime(2026, 12, 19, 15, 0, tzinfo=UTC),
        question=question,
        state=GrounderState.GROUNDED,
        answer=answer,
        nothing_matched=False,
        gaps=(),
        unchecked_because=(),
        citations=citations,
        answered_by=STAND_IN,
        understood_as=understood_as,
        example=example,
        picked=picked,
    )


def never() -> StandInGeneration:
    raise AssertionError("making the library asks no question")


def _saved_rows(path: Path) -> dict[str, list[tuple[object, ...]]]:
    connection = sqlite3.connect(path)
    try:
        return {
            table: connection.execute(f"SELECT * FROM {table} ORDER BY 1, 2").fetchall()
            for table in SAVED
        }
    finally:
        connection.close()


def test_a_version_10_chat_upgrades_with_every_row_kept_and_only_its_practice_made_up(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """#417: the one-time upgrade relabels saved practice, keeps every other saved row, and
    leaves a byte-for-byte copy of the library from before it."""
    path = tmp_path / "tutor.sqlite3"
    _version_10_library(path, monkeypatch)
    before = _saved_rows(path)
    original = path.read_bytes()
    assert [row[5] for row in before["messages"]] == ["GROUNDED", "GROUNDED", "GROUNDED"]
    assert all(before[table] for table in SAVED), "every kind of saved row should be there"

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (
            10,
            schema.VERSION,
        )
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []

    practice_relabelled = [
        (*row[:5], "MADE_UP", *row[6:]) if row[4] == "sediment loss" and row[2] == 2 else row
        for row in before["messages"]
    ]
    assert _saved_rows(path) == {**before, "messages": practice_relabelled}
    assert copy.read_bytes() == original


def test_after_the_upgrade_deleting_a_chat_still_deletes_everything_saved_with_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """#417: the upgrade turns foreign keys off to rebuild the saved answers, and back on after,
    so the library it leaves open still deletes a chat's sources with the chat."""
    path = tmp_path / "tutor.sqlite3"
    _version_10_library(path, monkeypatch)

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        [hydrology] = upgraded.list_classes()
        upgraded.delete_conversation(hydrology.id, 1)

    assert _saved_rows(path) == {table: [] for table in SAVED}


LOSES_THE_FIRST_ANSWER = (
    "CREATE TEMP TABLE kept AS SELECT * FROM messages WHERE position > 1",
    "DROP TABLE messages",
    schema.MESSAGES,
    "INSERT INTO messages SELECT * FROM temp.kept",
    "DROP TABLE temp.kept",
    schema.MADE_UP_CITES_NOTHING,
)


def test_an_upgrade_that_would_leave_a_source_without_its_answer_is_undone_with_no_copy_left(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """#417: with foreign keys off for the rebuild, nothing deletes a lost answer's sources, so
    the upgrade checks every link itself and keeps nothing when one is broken."""
    path = tmp_path / "tutor.sqlite3"
    _version_10_library(path, monkeypatch)
    original = path.read_bytes()
    beside = sorted(each.name for each in tmp_path.iterdir())
    monkeypatch.setattr(schema, "UPGRADES", {**schema.UPGRADES, 11: LOSES_THE_FIRST_ANSWER})

    with pytest.raises(UpgradeError, match="lost what it belongs to. The library is unchanged."):
        Library(path)

    assert path.read_bytes() == original
    assert sorted(each.name for each in tmp_path.iterdir()) == beside


def _add_a_source_whose_answer_is_gone(path: Path) -> None:
    connection = sqlite3.connect(path)
    [columns] = connection.execute("SELECT * FROM citations LIMIT 1")
    names = [each[1] for each in connection.execute("PRAGMA table_info(citations)")]
    row = {**dict(zip(names, columns, strict=True)), "message_id": 999_999}
    marks = ", ".join("?" for _ in names)
    with connection:
        connection.execute(f"INSERT INTO citations VALUES ({marks})", tuple(row.values()))
    connection.close()


def test_a_source_that_had_already_lost_its_answer_does_not_stop_an_upgrade(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """#667: the same source in a library of this version never stops it from opening."""
    path = tmp_path / "tutor.sqlite3"
    _version_10_library(path, monkeypatch)
    _add_a_source_whose_answer_is_gone(path)

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        [hydrology] = upgraded.list_classes()
        assert upgraded.conversation(hydrology.id, 1)


def test_an_upgrade_that_loses_an_answer_is_undone_also_when_one_was_already_lost(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "tutor.sqlite3"
    _version_10_library(path, monkeypatch)
    _add_a_source_whose_answer_is_gone(path)
    original = path.read_bytes()
    monkeypatch.setattr(schema, "UPGRADES", {**schema.UPGRADES, 11: LOSES_THE_FIRST_ANSWER})

    with pytest.raises(UpgradeError, match="lost what it belongs to. The library is unchanged."):
        Library(path)

    assert path.read_bytes() == original


def test_a_new_practice_problem_is_saved_made_up_and_the_terminal_says_made_up(
    call, library_path: Path
):
    """#417, the owner's ruling: practice is saved under its own label, not as a cited answer."""
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    practice = result(
        call(
            "ask",
            **HYDROLOGY,
            question="sediment loss",
            mode="practice",
            conversation=first["conversation"],
        )[1]
    )

    assert (first["state"], practice["state"]) == ("GROUNDED", "MADE_UP")
    connection = sqlite3.connect(library_path)
    try:
        saved = connection.execute("SELECT state FROM messages ORDER BY position").fetchall()
    finally:
        connection.close()
    assert saved == [("GROUNDED",), ("MADE_UP",)]
    out = io.StringIO()
    shown = ["show", "--library", str(library_path), "Hydrology", str(first["conversation"])]
    assert cli.main(shown, generator=never, out=out) == 0
    assert out.getvalue().count("\nMADE UP: made up by Claude, not from your files.\n") == 1
    assert out.getvalue().count("\nGROUNDED: answered from your files.\n") == 1


def test_the_library_refuses_a_source_on_a_made_up_practice_turn(call, library_path: Path):
    """#417: practice cites nothing, and the library file itself refuses a source on it."""
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    result(
        call(
            "ask",
            **HYDROLOGY,
            question="sediment loss",
            mode="practice",
            conversation=first["conversation"],
        )[1]
    )
    connection = sqlite3.connect(library_path, isolation_level=None)
    connection.execute("PRAGMA foreign_keys = ON")
    add = (
        "INSERT INTO citations (message_id, ordinal, label, file, page_or_slide, passage_id) "
        "VALUES (?, 2, 'S2', 'lectures.pdf', 2, 'p-2')"
    )
    try:
        [example, practice] = connection.execute(
            "SELECT id FROM messages ORDER BY position"
        ).fetchall()
        with pytest.raises(sqlite3.IntegrityError, match="made-up practice problem cannot cite"):
            connection.execute(add, practice)
        connection.execute(add, example)
        assert connection.execute(
            "SELECT message_id, count(*) FROM citations GROUP BY message_id"
        ).fetchall() == [(example[0], 2)]
    finally:
        connection.close()


class Recording(StandInGeneration):
    def __init__(self) -> None:
        super().__init__()
        self.sent: list[list[Message]] = []

    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        return super().generate(messages)


class LakePractice(Recording):
    """The stand-in copies the lecture's own problem as practice; this one makes up a lake, so
    the practice text is nowhere in the lecture."""

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[0]["content"].startswith(PRACTICE_MODE):
            self.sent.append(list(messages))
            return LAKE_PRACTICE
        return super().generate(messages)


def _helper_with(library_path: Path, model: StandInGeneration) -> Calls:
    calls = Calls(cli._place(str(library_path)))
    calls.helper = Helper(cli._place(str(library_path)), lambda: model, calls.written.append)
    return calls


def test_a_follow_up_reads_only_the_practice_turn_as_made_up_with_rule_6(library_path: Path):
    """#417, the owner's ruling: mark practice made up when a follow-up reads it."""
    model = LakePractice()
    call = _helper_with(library_path, model)
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": first["conversation"]}
    result(call("ask", **where, question="sediment loss", mode="practice")[1])
    result(call("ask", **where, question="What does a spillway pass around a dam?")[1])

    result(call("ask", **where, question="How much would it lose in two years?")[1])

    [instructions, chat] = [
        sent for sent in model.sent if sent[0]["content"] == rewrite.SYSTEM_PROMPT
    ][-1]
    assert RULE_6 in " ".join(instructions["content"].split())
    answers = [line for line in chat["content"].splitlines() if line.startswith("Answer ")]
    assert [line.partition(": ")[0] for line in answers] == [
        "Answer 1",
        f"Answer 2 ({MARKED_MADE_UP})",
        "Answer 3",
    ]
    assert answers[1] == f"Answer 2 ({MARKED_MADE_UP}): {LAKE_TOLD}"
    assert answers[0] == f"Answer 1: {KELL_TOLD}"


class ReadsStepTwo(Recording):
    """Stands in for Claude working out what step 2 was from what it is given of the chat."""

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[0]["content"] == rewrite.SYSTEM_PROMPT:
            given = re.search(r"Step 2: (.*?)\.", messages[-1]["content"])
            return "Why " + (given.group(1).lower() if given else "do that in step 2") + "?"
        return super().generate(messages)


def test_a_follow_up_about_a_step_of_an_example_is_searched_with_what_that_step_does(
    library_path: Path,
):
    model = ReadsStepTwo()
    call = _helper_with(library_path, model)
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])

    follow_up = result(
        call(
            "ask",
            **HYDROLOGY,
            question="Why do we do that in step 2?",
            conversation=first["conversation"],
        )[1]
    )

    assert follow_up["understood_as"] == "Why multiply the storage by the rate?"
    assert model.sent[-1][-1]["content"].endswith(
        "\n\nQUESTION\nWhy multiply the storage by the rate?"
    )
    assert follow_up["state"] == "GROUNDED"


def test_a_follow_up_about_a_practice_problem_takes_its_sources_only_from_the_lecture(
    library_path: Path,
):
    """#417 and the vision's trust principle: practice is made up and kept apart, so it never
    becomes a passage, and a follow-up's sources hold none of its text."""
    call = _helper_with(library_path, LakePractice())
    first = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": first["conversation"]}
    practice = result(call("ask", **where, question="sediment loss", mode="practice")[1])
    assert practice["example"]["problem"]["text"] == LAKE_PROBLEM

    follow_up = result(
        call("ask", **where, question="How much storage would the lake lose to sediment?")[1]
    )

    connection = sqlite3.connect(library_path)
    try:
        passages = dict(connection.execute("SELECT stable_id, text FROM passages").fetchall())
    finally:
        connection.close()
    assert passages and not any("60 million" in text for text in passages.values())
    assert follow_up["citations"], "the follow-up should cite the lecture"
    assert {each["passage_id"] for each in follow_up["citations"]} <= set(passages)
    assert "60 million" not in str(follow_up["answer"])
