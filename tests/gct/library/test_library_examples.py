"""Worked examples and practice problems through the helper.

A real PDF with a solved problem is imported through the tutor's own import, then asked about in
the example mode with the free stand-in, as the window will. The stand-in copies the page's
Problem, Step and Answer lines; so these tests prove the plumbing (citations that open real
passages, what is saved and read back, the labels, the answer check), not the quality of any
model's example.
"""

from __future__ import annotations

import itertools
import json
import sqlite3
from pathlib import Path

import pytest
from reportlab.pdfgen import canvas

import gct.library.cli as cli
from gct.grounder.example import MADE_UP
from gct.library import Library, schema
from gct.library.helper import Helper
from gct.providers.base import Message, TransientGenerationError
from gct.providers.claude import NOT_SIGNED_IN, WINDOW_NOT_SIGNED_IN, ClaudeNotSignedInError
from gct.providers.standin import StandInGeneration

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
    connection = sqlite3.connect(library_path, isolation_level=None)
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


def test_a_reply_number_past_the_end_of_the_chat_is_not_a_reply_to_check(call):
    asked = result(call("ask", **HYDROLOGY, question="sediment loss", mode="example")[1])
    where = {**HYDROLOGY, "conversation": asked["conversation"], "reply": 2}

    reply = call("check-answer", **where, answer="3")[1]

    assert reply["ok"] is False
    assert "not a worked example" in str(reply["error"])
