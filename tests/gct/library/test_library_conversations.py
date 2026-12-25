"""Saved conversations per class (#310): `tutor ask` saves each question with its answer and
citations in a numbered conversation, `--in N` continues one, `tutor conversations` lists them and
`tutor show` prints one again.

Every file is generated here and every answer comes from the free stand-in model or a scripted
reply. Times come from a fixed clock, read in UTC.
"""

from __future__ import annotations

import io
import sqlite3
import time
from collections.abc import Callable, Iterator, Sequence
from datetime import UTC, datetime
from pathlib import Path

import pytest
from old_library import undo_version_13
from reportlab.pdfgen import canvas

import gct.library.cli as cli
from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError, rewrite, schema
from gct.providers import active
from gct.providers.base import Generation, Message, TransientGenerationError
from gct.providers.claude import NOT_SIGNED_IN, ClaudeNotSignedInError
from gct.providers.standin import StandInGeneration

HYDROLOGY_PAGES = [
    "Hydrology studies how water moves over and under the land.",
    "The base flow of a river is the part of its flow fed by groundwater.",
]
HISTORY_SLIDES = ["The Ostren League was founded by four harbour towns in 1204."]
COVERED = "What feeds the base flow of a river?"
SECOND = "What does hydrology study?"
UNCOVERED = "Who won the 1966 World Cup?"
STANDIN_BY = (
    "Answered by the free stand-in model (standin-quoted-sentence-v1), which does not really read."
)
FIRST_DAY = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)


def write_pdf(path: Path, pages: list[str]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages:
        pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    return path


class Scripted:
    """Answers with one fixed reply, and leaves a follow-up as it was typed."""

    model_id = "scripted"

    def __init__(self, reply: str) -> None:
        self.reply = reply

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[0]["content"] == rewrite.SYSTEM_PROMPT:
            return messages[-1]["content"].rpartition(f"\n{rewrite.FOLLOW_UP_HEADING}\n")[2]
        return self.reply


class Failing:
    model_id = "failing"

    def generate(self, messages: Sequence[Message]) -> str:
        raise ClaudeNotSignedInError(NOT_SIGNED_IN)


def never() -> Generation:
    raise AssertionError("this command must not build a model")


@pytest.fixture(autouse=True)
def utc(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("TZ", "UTC")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> list[datetime]:
    moments = [FIRST_DAY]
    monkeypatch.setattr(cli, "now", lambda: moments[-1])
    return moments


@pytest.fixture(autouse=True)
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)


@pytest.fixture
def library(tmp_path: Path) -> Path:
    return tmp_path / "tutor.sqlite3"


@pytest.fixture
def run(library: Path):
    def run(
        *argv: str, generator: Callable[[], Generation] = StandInGeneration
    ) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        code = cli.main(
            [argv[0], "--library", str(library), *argv[1:]], generator=generator, out=out, err=err
        )
        header = f"Library: {library}\n"
        assert out.getvalue().startswith(header)
        return code, out.getvalue().removeprefix(header), err.getvalue()

    return run


@pytest.fixture
def hydrology(run, tmp_path: Path, search_model) -> None:
    assert run("add-class", "Hydrology")[0] == 0
    pdf = write_pdf(tmp_path / "lecture-03.pdf", HYDROLOGY_PAGES)
    assert run("import", "Hydrology", str(pdf))[0] == 0


def follow_up(library: Path, name: str, number: int) -> str:
    return (
        f"Conversation {number}. To ask a follow-up: "
        f'uv run tutor ask --library {library} {name} --in {number} "..."'
    )


def rows(library: Path, sql: str) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(library)
    try:
        return connection.execute(sql).fetchall()
    finally:
        connection.close()


GROUNDED_ANSWER = (
    "\nGROUNDED: answered from your files.\n"
    "\n"
    "The base flow of a river is the part of its flow fed by groundwater. [1]\n"
    "\n"
    "Sources:\n"
    "  [1] lecture-03.pdf, page 2\n"
    "\n"
    f"{STANDIN_BY}\n"
)


def test_each_ask_starts_a_new_numbered_conversation_and_names_it_at_the_end(
    run, hydrology, library: Path
):
    first = run("ask", "Hydrology", COVERED)
    second = run("ask", "Hydrology", SECOND)

    assert first == (0, f"{GROUNDED_ANSWER}\n{follow_up(library, 'Hydrology', 1)}\n", "")
    assert second[0] == 0
    assert second[1].endswith(f"\n\n{follow_up(library, 'Hydrology', 2)}\n")
    assert rows(
        library,
        "SELECT conversations.number, messages.position, messages.question, messages.state, "
        "messages.answer, messages.asked_at FROM messages "
        "JOIN conversations ON conversations.id = messages.conversation_id ORDER BY messages.id",
    ) == [
        (
            1,
            1,
            COVERED,
            "GROUNDED",
            "The base flow of a river is the part of its flow fed by groundwater. [S1]",
            "2026-12-06T12:00:00+00:00",
        ),
        (
            2,
            1,
            SECOND,
            "GROUNDED",
            "Hydrology studies how water moves over and under the land. [S1]",
            "2026-12-06T12:00:00+00:00",
        ),
    ]
    assert rows(
        library, "SELECT label, file, page_or_slide FROM citations ORDER BY message_id"
    ) == [
        ("S1", "lecture-03.pdf", 2),
        ("S1", "lecture-03.pdf", 1),
    ]


def test_conversation_numbers_count_within_each_class(run, hydrology, tmp_path: Path):
    run("ask", "Hydrology", COVERED)
    run("ask", "Hydrology", SECOND)
    run("add-class", "History")
    write_pdf(tmp_path / "week-02.pdf", HISTORY_SLIDES)
    run("import", "History", str(tmp_path / "week-02.pdf"))

    code, out, _ = run("ask", "History", "When was the Ostren League founded?")

    assert code == 0
    assert out.splitlines()[-1].startswith("Conversation 1. To ask a follow-up:")


def test_a_refusal_is_saved_too(run, hydrology, library: Path):
    code, out, _ = run("ask", "Hydrology", UNCOVERED)

    assert code == 0
    assert out.startswith("\nREFUSAL:")
    assert out.endswith(f"\n{follow_up(library, 'Hydrology', 1)}\n")
    assert rows(library, "SELECT question, state FROM messages") == [(UNCOVERED, "REFUSAL")]
    assert rows(library, "SELECT count(*) FROM citations") == [(0,)]


def test_a_question_that_got_no_answer_is_not_saved_and_names_no_conversation(
    run, hydrology, library: Path
):
    code, out, _ = run("ask", "Hydrology", COVERED, generator=Failing)

    assert (code, out) == (1, f"\nERROR: no answer.\n\n{NOT_SIGNED_IN}\n")
    assert rows(library, "SELECT count(*) FROM conversations") == [(0,)]
    assert rows(library, "SELECT count(*) FROM messages") == [(0,)]


def test_in_adds_the_next_question_to_that_conversation(run, hydrology, library: Path, clock):
    run("ask", "Hydrology", COVERED)
    run("ask", "Hydrology", UNCOVERED)
    clock.append(datetime(2026, 12, 7, 9, 30, tzinfo=UTC))

    code, out, _ = run("ask", "Hydrology", "--in", "1", SECOND)

    assert code == 0
    assert out.startswith("\nGROUNDED:")
    assert out.endswith(f"\n\n{follow_up(library, 'Hydrology', 1)}\n")
    assert rows(
        library,
        "SELECT conversations.number, messages.position, messages.question FROM messages "
        "JOIN conversations ON conversations.id = messages.conversation_id "
        "ORDER BY conversations.number, messages.position",
    ) == [(1, 1, COVERED), (1, 2, SECOND), (2, 1, UNCOVERED)]


def test_in_may_also_come_after_the_question(run, hydrology, library: Path):
    run("ask", "Hydrology", COVERED)

    code, out, _ = run("ask", "Hydrology", SECOND, "--in", "1")

    assert code == 0
    assert out.endswith(f"\n\n{follow_up(library, 'Hydrology', 1)}\n")
    assert rows(library, "SELECT count(*) FROM conversations") == [(1,)]


def test_an_unknown_conversation_is_refused_plainly_before_any_model_runs(
    run, hydrology, library: Path
):
    run("ask", "Hydrology", COVERED)
    run("ask", "Hydrology", SECOND)

    assert run("ask", "Hydrology", "--in", "7", COVERED, generator=never) == (
        1,
        "",
        "There is no conversation 7 in Hydrology. See its conversations with:\n"
        f"  uv run tutor conversations --library {library} Hydrology\n",
    )
    assert rows(library, "SELECT count(*) FROM messages") == [(2,)]


def test_in_on_a_class_with_no_conversations_says_how_to_start_one(run, hydrology, library: Path):
    assert run("ask", "Hydrology", "--in", "1", COVERED, generator=never) == (
        1,
        "",
        "There is no conversation 1 in Hydrology; it has no conversations yet. Start one with:\n"
        f"  uv run tutor ask --library {library} Hydrology QUESTION\n",
    )
    assert rows(library, "SELECT count(*) FROM conversations") == [(0,)]


def test_a_conversation_of_another_class_is_unknown(run, hydrology, library: Path):
    run("ask", "Hydrology", COVERED)
    run("add-class", "History")

    code, _, err = run("show", "History", "1", generator=never)

    assert code == 1
    assert err.startswith("There is no conversation 1 in History; it has no conversations yet.")


@pytest.mark.parametrize("number", ["x", "0", "-1", "1.5", "٣"])
def test_a_conversation_number_that_is_not_a_number_is_a_usage_mistake(number: str):
    out, err = io.StringIO(), io.StringIO()

    code = cli.main(
        ["ask", "Hydrology", "--in", number, COVERED], generator=never, out=out, err=err
    )

    assert (code, out.getvalue()) == (cli.USAGE_MISTAKE, "")
    assert err.getvalue() == (
        "Put a conversation's number after --in, like --in 4.\n"
        'For example: uv run tutor ask Hydrology "What is base flow?"\n'
    )


@pytest.mark.parametrize(
    ("argv", "plain", "example"),
    [
        (
            ["ask", "Hydrology", COVERED, "--in"],
            "Put a conversation's number after --in, like --in 4.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
        (
            ["show", "Hydrology", "four"],
            "Put a conversation's number after the class name, like 4.",
            "uv run tutor show Hydrology 4",
        ),
        (
            ["show", "Hydrology"],
            "Say which class, then the number of the conversation to show.",
            "uv run tutor show Hydrology 4",
        ),
        (
            ["conversations"],
            "Say which class's conversations to list.",
            "uv run tutor conversations Hydrology",
        ),
        (
            ["conversations", "Water", "Science"],
            "A class name with spaces needs quotes around it.",
            "uv run tutor conversations Hydrology",
        ),
        (
            ["ask", "Hydrology", COVERED, "--inn", "1"],
            "There is no option --inn; the options are --library PATH and --in N.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
    ],
)
def test_a_wrong_conversation_command_line_gets_one_plain_line_and_an_example(
    argv: list[str], plain: str, example: str
):
    out, err = io.StringIO(), io.StringIO()

    code = cli.main(argv, generator=never, out=out, err=err)

    assert (code, out.getvalue(), err.getvalue()) == (
        cli.USAGE_MISTAKE,
        "",
        f"{plain}\nFor example: {example}\n",
    )


def test_conversations_lists_number_date_first_question_and_how_many_questions(
    run, hydrology, library: Path, clock
):
    run("ask", "Hydrology", COVERED)
    clock.append(datetime(2026, 12, 7, 9, 30, tzinfo=UTC))
    run("ask", "Hydrology", UNCOVERED)
    run("ask", "Hydrology", "--in", "1", SECOND)
    run("ask", "Hydrology", "--in", "1", "What is base flow?")

    assert run("conversations", "Hydrology", generator=never) == (
        0,
        "Conversations in Hydrology:\n"
        f"  1. 2026-12-06, 3 questions: {COVERED}\n"
        f"  2. 2026-12-07, 1 question: {UNCOVERED}\n"
        "See one again with:\n"
        f"  uv run tutor show --library {library} Hydrology N\n",
        "",
    )


def test_conversations_dates_are_the_owners_local_date(run, hydrology, monkeypatch, clock):
    clock.append(datetime(2026, 12, 7, 3, 0, tzinfo=UTC))
    run("ask", "Hydrology", COVERED)
    monkeypatch.setenv("TZ", "America/New_York")
    time.tzset()

    _, out, _ = run("conversations", "Hydrology", generator=never)

    assert f"  1. 2026-12-06, 1 question: {COVERED}\n" in out


def test_a_long_first_question_is_shortened_in_the_list(run, hydrology):
    long = "What feeds the base flow of a river " + "and why " * 30 + "?"
    run("ask", "Hydrology", long)

    _, out, _ = run("conversations", "Hydrology", generator=never)

    line = out.splitlines()[1]
    first = line.split(": ", 1)[1]
    assert len(first) <= cli.LONGEST_FIRST_QUESTION
    assert first.endswith("…")


def test_conversations_of_a_class_with_none_says_how_to_start_one(run, hydrology, library: Path):
    assert run("conversations", "hydrology", generator=never) == (
        0,
        "Hydrology has no conversations yet. Start one with:\n"
        f"  uv run tutor ask --library {library} Hydrology QUESTION\n",
        "",
    )


def test_conversations_of_an_unknown_class_names_the_classes_there_are(run, hydrology):
    code, _, err = run("conversations", "Geology", generator=never)

    assert code == 1
    assert (
        err == "There is no class called 'Geology' in this library. Its classes are: Hydrology.\n"
    )


def test_show_prints_each_question_with_its_answer_and_sources_as_ask_did(
    run, hydrology, library: Path
):
    asked = run("ask", "Hydrology", COVERED)[1]
    followed = run("ask", "Hydrology", "--in", "1", UNCOVERED)[1]
    ending = f"\n{follow_up(library, 'Hydrology', 1)}\n"

    assert run("show", "Hydrology", "1", generator=never) == (
        0,
        "Conversation 1 in Hydrology, started 2026-12-06.\n"
        f"\nQuestion 1: {COVERED}\n"
        f"{asked.removesuffix(ending)}"
        f"\nQuestion 2: {UNCOVERED}\n"
        f"{followed.removesuffix(ending)}"
        f"{ending}",
        "",
    )
    assert asked.removesuffix(ending) == GROUNDED_ANSWER


def test_show_prints_what_a_partial_answer_left_out_and_why_one_was_flagged(run, hydrology):
    """The owner's ruling: keep partly answered, and print only a notice in place of an answer
    whose citations cannot be checked (the vision's trust principle)."""
    partial = "Base flow is fed by groundwater [S1].\nCOVERAGE: gaps: how fast it moves"
    unchecked = "Base flow is fed by groundwater [S9].\nCOVERAGE: complete"
    run("ask", "Hydrology", COVERED, generator=lambda: Scripted(partial))
    run("ask", "Hydrology", "--in", "1", COVERED, generator=lambda: Scripted(unchecked))

    code, out, _ = run("show", "Hydrology", "1", generator=never)

    assert code == 0
    first, second = out.split(f"\nQuestion 2: {COVERED}\n")
    assert "\nPARTIAL: partly answered from your files;" in first
    assert "Sources:\n  [1] lecture-03.pdf, page " in first
    assert "\nNot covered by your files:\n  how fast it moves\n" in first
    assert "\nAnswered by scripted.\n" in first
    assert second.startswith(
        "\nINTEGRITY_FLAGGED: not shown, because it could not be checked against your files.\n"
        "\nWhy it could not be checked:\n  cited label(s) [S9] were not in the "
    )
    assert "Base flow is fed by groundwater" not in second
    assert "Sources:" not in second


def test_show_still_prints_the_sources_after_their_file_is_deleted(run, hydrology, library: Path):
    run("ask", "Hydrology", COVERED)
    with Library(library) as opened:
        hydrology_class = opened.list_classes()[0]
        for document in opened.list_documents(hydrology_class.id):
            opened.delete_document(hydrology_class.id, document.id)

    code, out, _ = run("show", "Hydrology", "1", generator=never)

    assert code == 0
    assert "Sources:\n  [1] lecture-03.pdf, page 2\n" in out


def test_show_of_an_unknown_conversation_is_refused_plainly(run, hydrology, library: Path):
    run("ask", "Hydrology", COVERED)

    assert run("show", "Hydrology", "2", generator=never) == (
        1,
        "",
        "There is no conversation 2 in Hydrology. See its conversations with:\n"
        f"  uv run tutor conversations --library {library} Hydrology\n",
    )


def test_when_the_answer_cannot_be_saved_it_is_still_printed_with_why(
    run, hydrology, library: Path, monkeypatch
):
    def full_disk(*_: object, **__: object) -> int:
        raise LibraryError("The question and its answer were not saved: the disk is full.")

    monkeypatch.setattr(Library, "save_exchange", full_disk)

    assert run("ask", "Hydrology", COVERED) == (
        1,
        GROUNDED_ANSWER,
        "The question and its answer were not saved: the disk is full.\n",
    )


def test_deleting_a_class_deletes_its_conversations(run, hydrology, library: Path):
    run("ask", "Hydrology", COVERED)
    with Library(library) as opened:
        opened.delete_class(opened.list_classes()[0].id)
        assert opened.check() == []

    for table in ("conversations", "messages", "citations"):
        assert rows(library, f"SELECT count(*) FROM {table}") == [(0,)]


def test_the_overview_names_the_conversation_commands():
    out = io.StringIO()

    assert cli.main([], generator=never, out=out) == 0

    lines = out.getvalue().splitlines()
    assert "  uv run tutor conversations Hydrology                  see its past conversations" in (
        lines
    )
    assert "  uv run tutor show Hydrology 4                         see conversation 4 again" in (
        lines
    )


def _without_added_dates(path: Path) -> None:
    """The builders save files with today's code, which also dates them; version 3 and 4 had no
    such table, so take it out again."""
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
    finally:
        connection.close()
    undo_version_13(path)


def _version_3_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with monkeypatch.context() as before_310:
        before_310.setattr(schema, "VERSION", 3)
        later = (
            *schema.CONVERSATIONS,
            schema.UNDERSTOOD_AS,
            *schema.PICTURES,
            *schema.REVIEW,
            schema.WORKED_EXAMPLES,
            schema.CONVERSATION_TITLES,
            schema.MADE_UP_CITES_NOTHING,
        )
        version_3 = tuple(s for s in schema.STATEMENTS if s not in later)
        before_310.setattr(schema, "STATEMENTS", version_3)
        before_310.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            for name, filename, pages in (
                ("Hydrology", "lecture-03.pdf", HYDROLOGY_PAGES),
                ("History", "week-02.pdf", HISTORY_SLIDES),
            ):
                made = old.create_class(name)
                old.save_document(
                    made.id,
                    filename,
                    f"%PDF-1.7 {filename} {pages!r}".encode(),
                    len(pages),
                    [
                        ParsedUnit(text=text, file=filename, page_or_slide=number)
                        for number, text in enumerate(pages, start=1)
                    ],
                )
            old.create_class("Geology")
    _without_added_dates(path)


def _everything(path: Path) -> list[list[tuple[object, ...]]]:
    return [
        rows(path, "SELECT * FROM classes ORDER BY id"),
        rows(path, "SELECT * FROM documents ORDER BY id"),
        rows(path, "SELECT * FROM pages ORDER BY document_id, page_or_slide"),
        rows(path, "SELECT * FROM passages ORDER BY id"),
        rows(path, "SELECT * FROM passage_vectors ORDER BY passage_id"),
    ]


def test_a_version_3_library_is_upgraded_in_place_with_a_copy_and_keeps_every_class_and_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    folder = tmp_path / "library"
    folder.mkdir()
    path = folder / "tutor.sqlite3"
    _version_3_library(path, monkeypatch)
    assert rows(path, "PRAGMA user_version") == [(3,)]
    assert rows(path, "SELECT name FROM sqlite_schema WHERE name = 'conversations'") == []
    before = path.read_bytes()
    kept = _everything(path)
    assert [len(table) for table in kept[:4]] == [3, 2, 3, 3]

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (3, schema.VERSION)
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []

    assert copy == folder / f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3"
    assert copy.read_bytes() == before
    assert sorted(p.name for p in folder.iterdir()) == sorted([path.name, copy.name])
    assert rows(path, "PRAGMA user_version") == [(schema.VERSION,)]
    in_the_class_list = sorted(str(name) for _, name in kept[0])
    kept[0] = [(*row, in_the_class_list.index(str(row[1]))) for row in kept[0]]
    assert _everything(path) == kept


def test_an_upgraded_library_saves_lists_and_shows_conversations(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, search_model
):
    path = tmp_path / "tutor.sqlite3"
    _version_3_library(path, monkeypatch)

    def tutor(*argv: str) -> tuple[int, str]:
        out = io.StringIO()
        code = cli.main(
            [argv[0], "--library", str(path), *argv[1:]],
            generator=StandInGeneration,
            out=out,
            err=out,
        )
        return code, out.getvalue()

    code, out = tutor("ask", "Hydrology", COVERED)
    assert code == 0
    assert "Your library was upgraded to work with this version of the tutor." in out
    assert out.endswith(f"\n{follow_up(path, 'Hydrology', 1)}\n")
    assert tutor("conversations", "Hydrology")[1].endswith(
        f"Conversations in Hydrology:\n  1. 2026-12-06, 1 question: {COVERED}\n"
        "See one again with:\n"
        f"  uv run tutor show --library {path} Hydrology N\n"
    )
    assert "  [1] lecture-03.pdf, page 2\n" in tutor("show", "Hydrology", "1")[1]


BASE_FLOW = "What is base flow?"
LEANING = "How is it measured?"
LEANING_REWRITTEN = "How is base flow measured?"


class Counting(StandInGeneration):
    def __init__(self) -> None:
        self.sent: list[list[Message]] = []

    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        return super().generate(messages)


def test_a_follow_up_is_rewritten_searched_with_and_shown_above_the_answer(
    run, hydrology, library: Path
):
    """#311: "How is it measured?" alone matches nothing, so the page found and cited shows that
    search and the answer used the rewritten question."""
    assert run("ask", "Hydrology", BASE_FLOW)[1].startswith("\nGROUNDED:")
    alone = run("ask", "Hydrology", LEANING)[1]
    assert alone.startswith("\nREFUSAL:")

    code, out, err = run("ask", "Hydrology", "--in", "1", LEANING)

    assert (code, err) == (0, "")
    assert out == (
        f"\nUnderstood as: {LEANING_REWRITTEN}\n"
        "\nGROUNDED: answered from your files.\n"
        "\n"
        "The base flow of a river is the part of its flow fed by groundwater. [1]\n"
        "\n"
        "Sources:\n"
        "  [1] lecture-03.pdf, page 2\n"
        "\n"
        f"{STANDIN_BY}\n"
        f"\n{follow_up(library, 'Hydrology', 1)}\n"
    )


def test_the_rewrite_reads_that_conversation_not_the_latest_one(run, hydrology, library: Path):
    run("ask", "Hydrology", BASE_FLOW)
    run("ask", "Hydrology", "What is hydrology?")

    out = run("ask", "Hydrology", "--in", "1", LEANING)[1]

    assert out.startswith(f"\nUnderstood as: {LEANING_REWRITTEN}\n")


def test_the_first_question_is_not_rewritten_and_asks_the_model_once(run, hydrology, library):
    model = Counting()

    code, out, _ = run("ask", "Hydrology", LEANING, generator=lambda: model)

    assert code == 0
    assert len(model.sent) == 1
    assert model.sent[0][0]["content"] != rewrite.SYSTEM_PROMPT
    assert "Understood as" not in out
    assert rows(library, "SELECT count(*) FROM understood_as") == [(0,)]


def test_a_follow_up_asks_the_model_twice_rewrite_first(run, hydrology):
    run("ask", "Hydrology", BASE_FLOW)
    model = Counting()

    run("ask", "Hydrology", "--in", "1", LEANING, generator=lambda: model)

    assert [sent[0]["content"] == rewrite.SYSTEM_PROMPT for sent in model.sent] == [True, False]


def test_a_follow_up_that_stands_alone_is_not_shown_or_saved_as_rewritten(
    run, hydrology, library: Path
):
    run("ask", "Hydrology", BASE_FLOW)

    out = run("ask", "Hydrology", "--in", "1", SECOND)[1]

    assert out.startswith("\nGROUNDED:")
    assert "Understood as" not in out
    assert rows(library, "SELECT count(*) FROM understood_as") == [(0,)]


def test_the_conversation_saves_the_typed_question_and_beside_it_the_rewritten_one(
    run, hydrology, library: Path
):
    run("ask", "Hydrology", BASE_FLOW)
    run("ask", "Hydrology", "--in", "1", LEANING)

    assert rows(
        library,
        "SELECT messages.position, messages.question, understood_as.question FROM messages "
        "LEFT JOIN understood_as ON understood_as.message_id = messages.id "
        "ORDER BY messages.position",
    ) == [(1, BASE_FLOW, None), (2, LEANING, LEANING_REWRITTEN)]


def test_show_prints_the_rewritten_question_beside_the_typed_one_where_they_differ(
    run, hydrology, library: Path
):
    run("ask", "Hydrology", BASE_FLOW)
    followed = run("ask", "Hydrology", "--in", "1", LEANING)[1]
    run("ask", "Hydrology", "--in", "1", SECOND)
    ending = f"\n{follow_up(library, 'Hydrology', 1)}\n"

    code, out, _ = run("show", "Hydrology", "1", generator=never)

    assert code == 0
    assert out.count("Understood as:") == 1
    assert f"\nQuestion 2: {LEANING}\nUnderstood as: {LEANING_REWRITTEN}\n\nGROUNDED:" in out
    assert followed.removesuffix(ending).removeprefix(
        f"\nUnderstood as: {LEANING_REWRITTEN}\n"
    ) in (out)
    assert f"\nQuestion 1: {BASE_FLOW}\n\nGROUNDED:" in out
    assert f"\nQuestion 3: {SECOND}\n\nGROUNDED:" in out


def test_a_follow_up_whose_rewrite_fails_gets_no_answer_and_is_not_saved(
    run, hydrology, library: Path
):
    run("ask", "Hydrology", BASE_FLOW)

    code, out, _ = run("ask", "Hydrology", "--in", "1", LEANING, generator=Failing)

    assert (code, out) == (1, f"\nERROR: no answer.\n\n{NOT_SIGNED_IN}\n")
    assert rows(library, "SELECT question FROM messages") == [(BASE_FLOW,)]


def _version_4_library(path: Path, monkeypatch: pytest.MonkeyPatch, search_model) -> None:
    with monkeypatch.context() as before_311:
        before_311.setattr(schema, "VERSION", 4)
        later = (
            schema.UNDERSTOOD_AS,
            *schema.PICTURES,
            *schema.REVIEW,
            schema.WORKED_EXAMPLES,
            schema.CONVERSATION_TITLES,
            schema.MADE_UP_CITES_NOTHING,
        )
        version_4 = tuple(s for s in schema.STATEMENTS if s not in later)
        before_311.setattr(schema, "STATEMENTS", version_4)
        before_311.setattr(schema, "UPGRADES", {})
        out = io.StringIO()
        for argv in (
            ("add-class", "Hydrology"),
            ("import", "Hydrology", str(write_pdf(path.with_suffix(".pdf"), HYDROLOGY_PAGES))),
            ("ask", "Hydrology", BASE_FLOW),
        ):
            code = cli.main(
                [argv[0], "--library", str(path), *argv[1:]],
                generator=StandInGeneration,
                out=out,
                err=out,
            )
            assert code == 0, out.getvalue()
    _without_added_dates(path)


def test_a_version_4_library_keeps_its_conversations_and_takes_follow_ups(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, search_model
):
    path = tmp_path / "tutor.sqlite3"
    _version_4_library(path, monkeypatch, search_model)
    assert rows(path, "PRAGMA user_version") == [(4,)]
    kept = rows(path, "SELECT * FROM messages")

    out = io.StringIO()
    code = cli.main(
        ["ask", "--library", str(path), "Hydrology", "--in", "1", LEANING],
        generator=StandInGeneration,
        out=out,
        err=out,
    )

    assert code == 0, out.getvalue()
    assert "Your library was upgraded to work with this version of the tutor." in out.getvalue()
    assert f"\nUnderstood as: {LEANING_REWRITTEN}\n" in out.getvalue()
    assert rows(path, "PRAGMA user_version") == [(schema.VERSION,)]
    assert rows(path, "SELECT * FROM messages")[:1] == kept
    with Library(path) as upgraded:
        assert upgraded.check() == []


class RewritesBadly(StandInGeneration):
    def __init__(self) -> None:
        self.rewrites = 0

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[0]["content"] == rewrite.SYSTEM_PROMPT:
            self.rewrites += 1
            return "How is base flow measured?\nI put base flow in place of 'it'."
        return super().generate(messages)


def test_a_rewrite_on_two_lines_gets_no_answer_and_nothing_is_saved(run, hydrology, library: Path):
    run("ask", "Hydrology", BASE_FLOW)
    model = RewritesBadly()

    code, out, _ = run("ask", "Hydrology", "--in", "1", LEANING, generator=lambda: model)

    assert (code, out) == (
        1,
        "\nERROR: no answer.\n"
        "\nThe follow-up could not be made into a full question (the model's reply was more "
        "than one line), so nothing was searched or saved. Ask it again, or type it as a full "
        "question.\n",
    )
    assert model.rewrites == 1
    assert rows(library, "SELECT question FROM messages") == [(BASE_FLOW,)]
    assert rows(library, "SELECT count(*) FROM understood_as") == [(0,)]


class BusyThenRewritesBadly(RewritesBadly):
    def __init__(self) -> None:
        super().__init__()
        self.busy = False

    def generate(self, messages: Sequence[Message]) -> str:
        if not self.busy:
            self.busy = True
            raise TransientGenerationError("overloaded")
        return super().generate(messages)


def test_after_a_busy_try_a_rewrite_on_two_lines_says_why_it_failed(run, hydrology):
    run("ask", "Hydrology", BASE_FLOW)

    code, out, _ = run("ask", "Hydrology", "--in", "1", LEANING, generator=BusyThenRewritesBadly)

    assert code == 1
    assert rewrite.SEVERAL_LINES in out
    assert "overloaded" not in out
