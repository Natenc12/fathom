"""The owner's Terminal commands for the library (#188): `uv run tutor ...`.

Every file is generated in the test and every answer comes from the free stand-in model or a fake
that fails on purpose. Each ordinary mistake must end in a plain message and exit code 1, never a
stack trace.
"""

from __future__ import annotations

import contextlib
import io
import re
import sqlite3
import subprocess
import sys
import time
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

import gct.library.ask
import gct.library.cli as cli
from gct.grounder.answer import GrounderState
from gct.library import Library
from gct.providers import active
from gct.providers.base import Generation, Message, TransientGenerationError
from gct.providers.claude import INSTALL_HINT, NOT_SIGNED_IN, ClaudeNotSignedInError
from gct.providers.standin import StandInGeneration
from gct.sandbox import sandbox
from gct.search.combined import KEYWORD_ONLY, Found
from gct.search.passages import class_passages

USUAL = "Library/Application Support/Fathom/tutor.sqlite3"
HYDROLOGY_PAGES = [
    "Hydrology studies how water moves over and under the land.",
    "The base flow of a river is the part of its flow fed by groundwater.",
]


def write_pdf(path: Path, pages: list[str | None]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages:
        if text is not None:
            pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    return path


def write_pptx(path: Path, slides: list[str]) -> Path:
    deck = Presentation()
    for text in slides:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1)).text_frame.text = text
    deck.save(str(path))
    return path


class Failing:
    model_id = "failing"

    def __init__(self, failure: Exception) -> None:
        self.failure = failure

    def generate(self, messages: Sequence[Message]) -> str:
        raise self.failure


class Scripted:
    model_id = "scripted"

    def __init__(self, reply: str) -> None:
        self.reply = reply

    def generate(self, messages: Sequence[Message]) -> str:
        return self.reply


def never() -> Generation:
    raise AssertionError("this command must not build a model")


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


@pytest.fixture(autouse=True)
def home(tmp_path: Path, monkeypatch) -> Path:
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)
    return home


def follow_up(pdf: Path, number: int) -> str:
    library = pdf.parent / "tutor.sqlite3"
    return f'uv run tutor ask --library {library} Hydrology --in {number} "..."'


@pytest.fixture
def hydrology(run, tmp_path: Path) -> Path:
    pdf = write_pdf(tmp_path / "lecture-03.pdf", HYDROLOGY_PAGES)
    assert run("add-class", "Hydrology")[0] == 0
    assert run("import", "Hydrology", str(pdf))[0] == 0
    return pdf


def test_add_class_makes_the_library_and_says_what_to_do_next(run, library: Path):
    code, out, err = run("add-class", "Hydrology", generator=never)

    assert (code, err) == (0, "")
    assert out == (
        "This is a new library; it was made just now.\n"
        "Made the class Hydrology. Add files to it with:\n"
        f"  uv run tutor import --library {library} Hydrology FILE\n"
    )
    with Library(library) as opened:
        assert [found.name for found in opened.list_classes()] == ["Hydrology"]


def test_add_class_quotes_a_class_name_with_spaces_in_the_next_command(run, library: Path):
    code, out, _ = run("add-class", "Water Science")

    assert code == 0
    assert f"import --library {library} 'Water Science' FILE" in out


def test_a_second_class_in_the_same_library_does_not_announce_a_new_library(run):
    run("add-class", "Hydrology")

    code, out, _ = run("add-class", "History")

    assert code == 0
    assert "new library" not in out


def test_a_taken_class_name_is_refused_plainly(run):
    run("add-class", "Hydrology")

    assert run("add-class", "Hydrology") == (
        1,
        "",
        "A class called 'Hydrology' already exists; choose another name.\n",
    )


def test_a_blank_class_name_is_refused_plainly(run):
    assert run("add-class", "  ") == (
        1,
        "",
        "Give the class a name with at least one visible character.\n",
    )


@pytest.mark.parametrize(
    "command", [["list"], ["check"], ["import", "X", "a.pdf"], ["ask", "X", "q"]]
)
def test_a_wrong_library_path_is_a_plain_message_and_makes_no_file(run, library: Path, command):
    code, out, err = run(*command, generator=never)

    assert (code, out) == (1, "")
    assert err == (
        f"There is no library at {library}. Check the path, or make a new library with:\n"
        f"  uv run tutor add-class --library {library} CLASS\n"
    )
    assert not library.exists()


def test_a_library_in_a_folder_that_does_not_exist_is_a_plain_message(tmp_path: Path):
    err = io.StringIO()
    missing = tmp_path / "no-such-folder" / "tutor.sqlite3"

    code = cli.main(["add-class", "--library", str(missing), "Hydrology"], generator=never, err=err)

    assert code == 1
    assert err.getvalue() == (
        f"Could not open {missing}, because its folder is missing. If it is on another disk, "
        "connect the disk, then try again.\n"
    )


def test_a_file_that_is_not_a_library_is_refused_and_left_alone(tmp_path: Path):
    pdf = write_pdf(tmp_path / "lecture-03.pdf", HYDROLOGY_PAGES)
    before = pdf.read_bytes()
    err = io.StringIO()

    code = cli.main(["list", "--library", str(pdf)], generator=never, err=err)

    assert code == 1
    assert err.getvalue() == f"{pdf} is not a class library; choose another.\n"
    assert pdf.read_bytes() == before


def test_a_damaged_list_of_classes_is_a_plain_message(run, library: Path, damage):
    run("add-class", "Hydrology")
    damage(library, "classes")

    code, _, err = run("list")

    assert code == 1
    assert err == (
        "The classes could not be listed: the library file is damaged; restore it from a backup.\n"
    )


def test_a_library_open_in_another_window_is_a_plain_message(run, library: Path, monkeypatch):
    run("add-class", "Hydrology")
    monkeypatch.setattr(cli, "Library", lambda path, **_: Library(path, timeout=0.05))
    other = sqlite3.connect(library, isolation_level=None)
    other.execute("BEGIN EXCLUSIVE")
    try:
        code, _, err = run("add-class", "History")
    finally:
        other.execute("ROLLBACK")
        other.close()

    assert code == 1
    assert "another window is using the library; close it and try again" in err


def test_the_library_path_may_start_with_a_tilde(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))

    code = cli.main(
        ["add-class", "--library", "~/tutor.sqlite3", "Hydrology"],
        generator=never,
        out=io.StringIO(),
    )

    assert code == 0
    assert (tmp_path / "tutor.sqlite3").exists()


def test_list_shows_each_class_with_its_files(run, hydrology: Path, tmp_path: Path):
    deck = write_pptx(tmp_path / "week-02.pptx", ["The Ostren League was founded in 1204."])
    run("add-class", "History")
    run("import", "History", str(deck))
    run("add-class", "Art")

    assert run("list", generator=never) == (
        0,
        "Art\n  (no files yet)\n"
        "History\n  week-02.pptx (1 slide)\n"
        "Hydrology\n  lecture-03.pdf (2 pages)\n",
        "",
    )


def test_list_of_an_empty_library_says_how_to_make_a_class(run, library: Path):
    Library(library).close()

    assert run("list") == (
        0,
        "This library has no classes yet. Make one with:\n"
        f"  uv run tutor add-class --library {library} CLASS\n",
        "",
    )


def test_import_prints_the_importers_own_message_and_the_next_step(
    run, library: Path, tmp_path: Path
):
    run("add-class", "Hydrology")
    pdf = write_pdf(tmp_path / "lecture-03.pdf", HYDROLOGY_PAGES)

    assert run("import", "Hydrology", str(pdf), generator=never) == (
        0,
        "Added lecture-03.pdf (2 pages).\n"
        "Ask the class a question with:\n"
        f"  uv run tutor ask --library {library} Hydrology QUESTION\n",
        "",
    )
    assert run("import", "Hydrology", str(pdf)) == (
        0,
        "lecture-03.pdf is already in this class, so nothing was added.\n"
        "Ask the class a question with:\n"
        f"  uv run tutor ask --library {library} Hydrology QUESTION\n",
        "",
    )


def test_a_path_with_no_file_and_a_folder_get_plain_messages(run, tmp_path: Path):
    run("add-class", "Hydrology")
    missing = tmp_path / "lectur-03.pdf"
    folder = tmp_path / "Week 1"
    folder.mkdir()

    assert run("import", "Hydrology", str(missing), str(folder), generator=never) == (
        1,
        f"There is no file at {missing}. Check the file's name and folder, then try again; "
        "you can drag the file from Finder onto Terminal to type its path.\n"
        f"{folder} is a folder, not a file. Add the PDF or PowerPoint files inside it "
        "instead.\n",
        "",
    )


def test_import_of_several_files_reports_each_and_fails_if_any_is_refused(run, tmp_path: Path):
    run("add-class", "Hydrology")
    good = write_pdf(tmp_path / "lecture-03.pdf", HYDROLOGY_PAGES)
    scan = write_pdf(tmp_path / "scan.pdf", [None])
    cut = cut_pdf(tmp_path / "cut.pdf")

    code, out, err = run(
        "import", "Hydrology", str(tmp_path / "lectur-03.pdf"), str(scan), str(cut), str(good)
    )

    assert (code, err) == (1, "")
    assert out.splitlines()[:-2] == [
        f"There is no file at {tmp_path / 'lectur-03.pdf'}. Check the file's name and folder, "
        "then try again; you can drag the file from Finder onto Terminal to type its path.",
        "scan.pdf has no text Fathom can search; it is probably a scan or made only of "
        "pictures. Use a version with text you can select, or run text recognition (OCR) on it "
        "first.",
        "cut.pdf could not be read. It may be damaged, only partly downloaded, or not really a "
        "PDF. Download it again, or open it and save a fresh copy, then add that copy.",
        "Added lecture-03.pdf (2 pages).",
    ]


def test_the_lock_file_powerpoint_leaves_beside_an_open_deck_does_not_stop_the_import(
    run, tmp_path: Path, monkeypatch
):
    run("add-class", "Hydrology")
    write_pptx(tmp_path / "Lecture 3.pptx", ["Recharge is slow under clay."])
    (tmp_path / "~$Lecture 3.pptx").write_bytes(b"\x05Owner" + bytes(159))
    monkeypatch.chdir(tmp_path)

    code, out, err = run("import", "Hydrology", "Lecture 3.pptx", "~$Lecture 3.pptx")

    assert (code, err) == (1, "")
    assert out.startswith("Added Lecture 3.pptx (1 slide).\n~$Lecture 3.pptx could not be read.")


def cut_pdf(path: Path) -> Path:
    whole = write_pdf(path.with_name("whole.pdf"), ["Recharge is slow under clay."]).read_bytes()
    path.write_bytes(whole[: len(whole) // 2])
    return path


def test_a_damaged_pdf_shows_only_the_tutors_message_in_terminal(tmp_path: Path):
    library = tmp_path / "tutor.sqlite3"
    cut = cut_pdf(tmp_path / "cut.pdf")
    tutor = [sys.executable, "-m", "gct.library"]
    subprocess.run([*tutor, "add-class", "--library", str(library), "Hydrology"], check=True)

    finished = subprocess.run(
        [*tutor, "import", "--library", str(library), "Hydrology", str(cut)],
        capture_output=True,
        text=True,
    )

    assert finished.returncode == 1
    assert finished.stderr == ""
    assert finished.stdout.startswith(f"Library: {library}\ncut.pdf could not be read.")


def test_an_unknown_class_names_the_classes_there_are(run, hydrology: Path):
    run("add-class", "History")

    for command in (["import", "Hydrolgy", str(hydrology)], ["ask", "Hydrolgy", "What is it?"]):
        assert run(*command, generator=never) == (
            1,
            "",
            "There is no class called 'Hydrolgy' in this library. "
            "Its classes are: History, Hydrology.\n",
        )


def test_an_unknown_class_in_a_library_with_none_says_how_to_make_it(run, library: Path):
    Library(library).close()

    assert run("ask", "Hydrology", "What is base flow?", generator=never) == (
        1,
        "",
        "There is no class called 'Hydrology'; this library has no classes yet. Make one with:\n"
        f"  uv run tutor add-class --library {library} Hydrology\n",
    )


def test_a_class_name_matches_whatever_its_capitals(run, hydrology: Path):
    code, out, _ = run("ask", "  hydrology ", "What feeds the base flow of a river?")

    assert code == 0
    assert out.startswith("\nGROUNDED:")


def test_an_exact_name_wins_over_one_that_differs_only_in_capitals(
    run, library: Path, tmp_path: Path
):
    Library(library).close()
    with Library(library) as opened:
        opened.create_class("Bio")
        opened.create_class("bio")
    pdf = write_pdf(tmp_path / "cells.pdf", ["Cells divide by mitosis."])

    run("import", "bio", str(pdf))

    with Library(library) as opened:
        counts = {
            found.name: len(opened.list_documents(found.id)) for found in opened.list_classes()
        }
    assert counts == {"Bio": 0, "bio": 1}
    assert run("ask", "BIO", "How do cells divide?", generator=never) == (
        1,
        "",
        "More than one class matches 'BIO': Bio, bio. Copy the one you mean from this list.\n",
    )
    assert run("add-class", "Bio", generator=never) == (
        1,
        "",
        "A class called 'Bio' already exists; choose another name.\n",
    )


def test_ask_prints_the_state_the_answer_and_each_source_with_its_page(
    run, hydrology: Path, search_model
):
    assert run("ask", "Hydrology", "What feeds the base flow of a river?") == (
        0,
        "\nGROUNDED: answered from your files.\n"
        "\n"
        "The base flow of a river is the part of its flow fed by groundwater. [1]\n"
        "\n"
        "Sources:\n"
        "  [1] lecture-03.pdf, page 2\n"
        "\n"
        "Answered by the free stand-in model (standin-quoted-sentence-v1), which does not "
        "really read.\n"
        "\n"
        f"Conversation 1. To ask a follow-up: {follow_up(hydrology, 1)}\n",
        "",
    )


def test_a_source_in_a_powerpoint_is_named_by_its_slide(run, tmp_path: Path):
    deck = write_pptx(
        tmp_path / "week-02.pptx",
        ["Its fleet guarded the amberwool trade.", "The Ostren League was founded in 1204."],
    )
    run("add-class", "History")
    run("import", "History", str(deck))

    code, out, _ = run("ask", "History", "When was the Ostren League founded?")

    assert code == 0
    assert "  [1] week-02.pptx, slide 2\n" in out


def test_ask_says_plainly_when_nothing_in_the_files_matched(run, hydrology: Path, no_search_model):
    assert run("ask", "Hydrology", "Who won the 1966 World Cup?") == (
        0,
        "\nREFUSAL: not answered, because it was not found in your files for this class.\n"
        "\n"
        "Nothing in your files for this class matched this question.\n"
        "\n"
        "This answer used keyword search only, because the search model is not installed. To "
        "turn search by meaning on, run: uv run python -m gct.search.model\n"
        "\n"
        f"Conversation 1. To ask a follow-up: {follow_up(hydrology, 1)}\n",
        "",
    )


def test_a_page_that_is_not_there_is_said_beside_how_to_get_the_model(
    run, hydrology: Path, no_search_model
):
    _, out, _ = run("ask", "Hydrology", "What feeds base flow on page 9 of lecture 3?")

    assert (
        "This answer used keyword search only, because the search model is not installed. "
        "lecture-03.pdf has 2 pages, so it has no page 9. To turn search by meaning on, run: "
        "uv run python -m gct.search.model\n"
    ) in out


class Recording(StandInGeneration):
    def __init__(self) -> None:
        self.sent: list[list[Message]] = []

    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        return super().generate(messages)


def test_needs_the_model_a_question_of_only_filler_words_reaches_the_model_with_passages(
    run, hydrology: Path, search_model
):
    model = Recording()

    code, out, _ = run("ask", "Hydrology", "What is this about?", generator=lambda: model)

    assert code == 0
    assert len(model.sent) == 1
    prompt = "\n".join(message["content"] for message in model.sent[0])
    assert "(lecture-03.pdf, p.1)\n" + HYDROLOGY_PAGES[0] in prompt
    assert out.startswith("\nREFUSAL:")
    assert "Nothing in your files" not in out
    assert KEYWORD_ONLY not in out


def test_with_the_model_missing_a_question_of_only_filler_words_shows_the_fallback_line(
    run, hydrology: Path, no_search_model
):
    model = Recording()

    assert run("ask", "Hydrology", "What is this about?", generator=lambda: model) == (
        0,
        "\nREFUSAL: not answered, because it was not found in your files for this class.\n"
        "\n"
        "Nothing in your files for this class matched this question.\n"
        "\n"
        "This answer used keyword search only, because the search model is not installed. To "
        "turn search by meaning on, run: uv run python -m gct.search.model\n"
        "\n"
        f"Conversation 1. To ask a follow-up: {follow_up(hydrology, 1)}\n",
        "",
    )
    assert model.sent == []


def test_needs_the_model_an_uncovered_question_is_refused_with_no_fallback_line(
    run, hydrology: Path, search_model
):
    code, out, _ = run("ask", "Hydrology", "Who won the 1966 World Cup?")

    assert code == 0
    assert out.startswith("\nREFUSAL:")
    assert "Nothing in your files" not in out
    assert KEYWORD_ONLY not in out


def test_ask_answers_a_question_that_holds_half_a_character(run, hydrology: Path, search_model):
    code, out, err = run("ask", "Hydrology", "What feeds the base flow of a river? \ud83d")

    assert (code, err) == (0, "")
    assert "The base flow of a river is the part of its flow fed by groundwater. [1]" in out
    assert "keyword search only" not in out
    assert "What feeds the base flow of a river? \ufffd" in run("show", "Hydrology", "1")[1]


def test_ask_prints_what_a_partial_answer_leaves_out(run, hydrology: Path):
    reply = "Base flow is fed by groundwater [S1].\nCOVERAGE: gaps: how fast it moves"

    code, out, _ = run(
        "ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply)
    )

    assert code == 0
    assert out.startswith("\nPARTIAL: partly answered from your files;")
    assert "\nNot covered by your files:\n  how fast it moves\n" in out
    assert "  [1] lecture-03.pdf, page " in out


def test_ask_prints_only_a_notice_for_an_answer_whose_sources_cannot_be_checked(
    run, hydrology: Path
):
    """The vision's trust principle: an answer whose citations cannot be checked is not shown."""
    reply = "Base flow is fed by groundwater [S9].\nCOVERAGE: complete"

    code, out, _ = run(
        "ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply)
    )

    assert code == 0
    assert out.startswith(
        "\nINTEGRITY_FLAGGED: not shown, because it could not be checked against your files.\n"
        "\nWhy it could not be checked:\n  cited label(s) [S9] were not in the "
    )
    assert "Base flow is fed by groundwater" not in out
    assert "Sources:" not in out


LONG_PAGE = " ".join(
    f"Base flow is the groundwater that seeps into a river, point {number}." for number in range(40)
)
SOURCE_LINE = re.compile(r"^\[S(?P<ordinal>\d+)\] \((?P<file>[^,]+), p\.(?P<page>\d+)\)$", re.M)


class CitingByPage:
    """Cites a passage of page 3 first and then two passages of page 1, whatever search rank
    labels them, so the printed numbers cannot follow the labels by luck."""

    model_id = "citing-by-page"

    def generate(self, messages: Sequence[Message]) -> str:
        prompt = messages[-1]["content"]
        labels: dict[int, list[str]] = {}
        for found in SOURCE_LINE.finditer(prompt):
            labels.setdefault(int(found["page"]), []).append(f"[S{found['ordinal']}]")
        assert len(labels.get(1, [])) >= 2 and labels.get(3), prompt
        page_three, (first, second) = labels[3][0], sorted(labels[1], reverse=True)[:2]
        return (
            f"**Clay** slows the recharge {page_three}. __Base flow__ is groundwater {first}. "
            f"It keeps rivers running {second}, as does **base flow** {first}.\n"
            "COVERAGE: complete"
        )


def write_long_pdf(path: Path) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in [LONG_PAGE, HYDROLOGY_PAGES[0], "Clay above an aquifer slows the recharge."]:
        words = text.split()
        for line in range(0, len(words), 12):
            pdf.drawString(36, 760 - line, " ".join(words[line : line + 12]))
        pdf.showPage()
    pdf.save()
    return path


NUMBERED_ANSWER = (
    "Clay slows the recharge [1]. Base flow is groundwater [2]. It keeps rivers running [3], as "
    "does base flow [2].\n"
    "\n"
    "Sources:\n"
    "  [1] long-notes.pdf, page 3\n"
    "  [2, 3] long-notes.pdf, page 1\n"
)


def handing_over_both_passages_of_page_one(
    library: Library, class_id: str, question: str, **_: object
) -> Found:
    """Search hands over one passage per page (#334), so this hands over two passages of page 1
    and the one of page 3 directly."""
    passages = class_passages(library, class_id, model=None, dimensions=0)
    chosen = [p for p in passages if p.page_or_slide == 1][:2] + [
        p for p in passages if p.page_or_slide == 3
    ]
    assert [p.page_or_slide for p in chosen] == [1, 1, 3]
    return Found([p.chunk(1.0 / place) for place, p in enumerate(chosen, start=1)])


def test_an_answer_prints_without_bold_marks_with_sources_numbered_and_one_line_per_page(
    run, tmp_path: Path, monkeypatch
):
    run("add-class", "Hydrology")
    run("import", "Hydrology", str(write_long_pdf(tmp_path / "long-notes.pdf")))
    monkeypatch.setattr(gct.library.ask, "find", handing_over_both_passages_of_page_one)

    code, out, _ = run(
        "ask", "Hydrology", "What is base flow and what slows recharge?", generator=CitingByPage
    )

    assert code == 0
    assert f"\nGROUNDED: answered from your files.\n\n{NUMBERED_ANSWER}\nAnswered by" in out
    assert run("show", "Hydrology", "1")[1].count(NUMBERED_ANSWER) == 1


def test_an_answer_with_thousands_of_bold_words_prints_at_once(run, hydrology: Path):
    reply = "**wet** " * 20_000 + "[S1].\nCOVERAGE: complete"
    began = time.process_time()

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert time.process_time() - began < 10
    assert "wet " * 20_000 + "[1]." in out


def test_bold_marks_inside_words_or_without_a_partner_are_left_as_written(run, hydrology: Path):
    reply = "A snake__case__name and 2**10 stay [S1]. One ** alone stays.\nCOVERAGE: complete"

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert "\nA snake__case__name and 2**10 stay [1]. One ** alone stays.\n" in out


@pytest.mark.parametrize(
    "written",
    [
        "math.sqrt(x**2 + y**2)\n(x2-x1)**2 + (y2-y1)**2\n(x+1)**(1/2) + a[0]**-1 + b**0.5 + b**.5",
        "N0 * e**(-k*t) is above 10**-3 and 10**\u22123",
        "2**n + 3**n grows faster than n**2\nx**n + y**n = z**n\ne**-t falls below 10**-3",
        "A = P*(1+r)**n and PV = A/(1+r)**n\nx[0]**n + x[1]**n\n{a}**n + {b}**n",
        "PV = 5*(1+r)**-1 + 5*(1+r)**-2\nx[0]**-1 + x[1]**-1\n{a}**-1 + {b}**-1",
        "f(**kwargs) returns x**2+y**2",
        "The method __init__ runs first",
        "if __name__ == '__main__': main()",
        "`**` raises to a power, and `**` binds tighter than `*`",
        "```\nprint('**' + word + '**')\n```",
        "Base flow comes from _____ and _____",
    ],
)
def test_powers_names_code_and_blanks_in_an_answer_are_printed_as_written(
    run, hydrology: Path, written
):
    reply = f"{written} [S1]\nCOVERAGE: complete"

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert f"\n{written} [1]\n" in out


@pytest.mark.parametrize(
    ("written", "shown"),
    [
        (
            "Use f(**kwargs) to **unpack** it, **not** *args, and call it with **`name`**",
            "Use f(**kwargs) to unpack it, not *args, and call it with `name`",
        ),
        (
            "```python\nprint(2**3)\n```\n**Key point:** `**` raises, `**` binds tighter than `*`",
            "```python\nprint(2**3)\n```\nKey point: `**` raises, `**` binds tighter than `*`",
        ),
        (
            "- **Exponent (`**`)**: raises\n- **`x*2`**: doubles",
            "- Exponent (`**`): raises\n- `x*2`: doubles",
        ),
        ("__Constructor (`__init__`)__: sets up", "Constructor (`__init__`): sets up"),
        ("**Note: k = 10**-3 M** is small", "Note: k = 10**-3 M is small"),
        ("**y = x**(1/2)** or **y = x**.5** is a root", "y = x**(1/2) or y = x**.5 is a root"),
        ("**Rule 10**(b): x**(1/2) and y**(1/2)", "Rule 10(b): x**(1/2) and y**(1/2)"),
        ("**N = N0 * e**(-k*t) = 10**\u22123**", "N = N0 * e**(-k*t) = 10**\u22123"),
        ("**x**2 + y**2 = r**2** is a circle", "x**2 + y**2 = r**2 is a circle"),
    ],
)
def test_bold_around_or_beside_code_and_powers_loses_only_its_own_marks(
    run, hydrology: Path, written, shown
):
    reply = f"{written} [S1]\nCOVERAGE: complete"

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert f"\n{shown} [1]\n" in out


@pytest.mark.parametrize(
    "written",
    [
        "**base flow**s, **Vitamin B**-12, **CO**2, **softmax**(x) and the**key idea**",
        "**T**ransmission **C**ontrol **P**rotocol\n\u4f7f\u7528**Darcy \u5b9a\u5f8b**\u8ba1\u7b97",
        "**F** = m**a**\n**F**(x, y) = x**i** + y**j**\nc1**v**1 + c2**v**2 = c\u2081**v**\u2081",
        "(**A**-2**I**)**x** = **0**\n2**u**-3**v** = c**u**-d**v**\ndet(\u03bb**I**-A) = 0",
        "(**X**\u1d40**X**)\u207b\u00b9**X**\u1d40**y** = z**k\u0302**\n**A****x** = \u03bb**x**",
        "```\na\n```\n**or**\n```\nb\n```\nA stray ` stays.\n__Base flow__ and **it**",
    ],
)
def test_bold_letters_and_words_lose_their_marks_whatever_they_stand_beside(
    run, hydrology: Path, written
):
    reply = f"{written} [S1]\nCOVERAGE: complete"

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert f"\n{written.replace('**', '').replace('__', '')} [1]\n" in out


def test_a_label_written_with_a_leading_zero_is_renumbered_like_the_source_it_names(
    run, hydrology: Path
):
    reply = "Base flow is fed by groundwater [S01], as page 1 says [S1].\nCOVERAGE: complete"

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert "\nBase flow is fed by groundwater [1], as page 1 says [1].\n\nSources:\n  [1] " in out


def test_bold_inside_a_label_is_kept_so_it_never_becomes_a_citation(run, hydrology: Path):
    reply = (
        "Base flow is fed by groundwater [S1]. **Also** [**S1**], [__S1__] and [**S**__1__].\n"
        "COVERAGE: complete"
    )

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert "\nBase flow is fed by groundwater [1]. Also [**S1**], [__S1__] and [S__1__].\n" in out


def test_not_signed_in_to_claude_prints_claudes_own_plain_message(
    run, hydrology: Path, search_model
):
    failing = Failing(ClaudeNotSignedInError(NOT_SIGNED_IN))

    assert run("ask", "Hydrology", "What feeds base flow?", generator=lambda: failing) == (
        1,
        f"\nERROR: no answer.\n\n{NOT_SIGNED_IN}\n",
        "",
    )


def test_a_model_that_keeps_timing_out_prints_its_own_message(run, hydrology: Path, search_model):
    failing = Failing(TransientGenerationError("Claude did not answer within 120 seconds."))

    code, out, _ = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: failing)

    assert code == 1
    assert out == "\nERROR: no answer.\n\nClaude did not answer within 120 seconds.\n"


def test_every_answer_state_has_a_plain_heading():
    assert all(cli.state_heading(state) for state in GrounderState)


def test_the_claude_add_on_not_installed_is_a_plain_message(run, hydrology: Path, monkeypatch):
    monkeypatch.setenv(active.PROVIDERS_ENV, active.CLAUDE)
    monkeypatch.setattr(cli, "sdk_installed", lambda: False)

    assert run("ask", "Hydrology", "What feeds base flow?", generator=cli.selected_generator) == (
        1,
        "",
        f"{INSTALL_HINT}\n",
    )


@pytest.mark.usefixtures("normal_checkout")
@pytest.mark.parametrize("typo", ["cluade", "claud", "open ai"])
def test_a_misspelt_model_choice_points_to_claude_never_the_paid_one(
    run, hydrology: Path, monkeypatch, typo
):
    monkeypatch.setenv(active.PROVIDERS_ENV, typo)

    code, out, err = run("ask", "Hydrology", "x", generator=cli.selected_generator)

    assert (code, out) == (1, "")
    assert err == (
        f"GCT_PROVIDERS is set to {typo!r}, which Fathom does not recognise. To get answers "
        "from Claude on this Mac's login, remove the setting: unset GCT_PROVIDERS. To try "
        "Fathom free with the stand-in model, which does not really read, use "
        "GCT_PROVIDERS=standin.\n"
    )
    assert "openai" not in err.casefold()


@pytest.mark.parametrize("written", ["Claude", " CLAUDE ", "claude"])
def test_a_model_choice_ignores_capitals_and_spaces(built, monkeypatch, written):
    monkeypatch.setenv(active.PROVIDERS_ENV, written)

    cli.selected_generator()

    assert built == ["claude"]


@pytest.mark.parametrize("written", ["openai", "OpenAI"])
def test_openai_is_no_longer_a_choice_and_gets_the_plain_message(
    hydrology: Path, library: Path, monkeypatch, written
):
    monkeypatch.setenv(active.PROVIDERS_ENV, written)
    tutor = Path(sys.executable).parent / "tutor"

    finished = subprocess.run(
        [str(tutor), "ask", "--library", str(library), "Hydrology", "What feeds base flow?"],
        capture_output=True,
        text=True,
    )

    assert finished.returncode == 1
    assert finished.stdout == f"Library: {library}\n"
    to_claude = (
        "remove the setting: unset GCT_PROVIDERS"
        if sandbox() is None
        else "use GCT_PROVIDERS=claude"
    )
    assert finished.stderr == (
        f"GCT_PROVIDERS is set to {written!r}, which Fathom does not recognise. To get "
        f"answers from Claude on this Mac's login, {to_claude}. To try Fathom free with the "
        "stand-in model, which does not really read, use GCT_PROVIDERS=standin.\n"
    )


def test_the_owners_commands_use_the_model_the_environment_selects(monkeypatch):
    monkeypatch.setenv(active.PROVIDERS_ENV, active.STANDIN)
    assert isinstance(cli.selected_generator(), StandInGeneration)

    monkeypatch.setenv(active.PROVIDERS_ENV, active.CLAUDE)
    assert cli.selected_generator().model_id.startswith("claude-agent-sdk:")


def test_check_reports_a_sound_library(run, hydrology: Path):
    assert run("check", generator=never) == (0, "The library is in good order.\n", "")


def test_check_lists_problems_and_fails(run, hydrology: Path, monkeypatch):
    monkeypatch.setattr(Library, "check", lambda self: ["The keyword-search index is damaged."])

    assert run("check") == (
        1,
        "The library has problems:\n  The keyword-search index is damaged.\n",
        "",
    )


def test_stopping_with_control_c_says_stopped(run, hydrology: Path, monkeypatch):
    def interrupted(*_: object, **__: object):
        raise KeyboardInterrupt

    monkeypatch.setattr(cli, "ask", interrupted)

    assert run("ask", "Hydrology", "What feeds base flow?") == (130, "", "Stopped.\n")


def test_the_module_runs_from_terminal_without_a_stack_trace(tmp_path: Path):
    missing = tmp_path / "tutor.sqlite3"

    finished = subprocess.run(
        [sys.executable, "-m", "gct.library", "list", "--library", str(missing)],
        capture_output=True,
        text=True,
    )

    assert finished.returncode == 1
    assert finished.stdout == f"Library: {missing}\n"
    assert finished.stderr.startswith(f"There is no library at {missing}.")
    assert "Traceback" not in finished.stderr


def test_tutor_with_nothing_after_it_lists_what_you_can_do():
    out = io.StringIO()

    assert cli.main([], generator=never, out=out) == 0
    lines = out.getvalue().splitlines()
    assert lines[0].startswith("Your class tutor:")
    for command in ("add-class", "import", "ask", "list", "check"):
        assert any(line.startswith(f"  uv run tutor {command} ") for line in lines)


def run_plain(*argv: str, generator: Callable[[], Generation] = StandInGeneration):
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(list(argv), generator=generator, out=out, err=err)
    return code, out.getvalue(), err.getvalue()


def test_with_no_library_given_the_default_is_tutor_sqlite3_in_fathoms_folder(home: Path):
    code, out, _ = run_plain("add-class", "Hydrology")

    assert code == 0
    assert out == (
        f"Library: {home / USUAL}\n"
        "This is a new library; it was made just now.\n"
        "Made the class Hydrology. Add files to it with:\n"
        "  uv run tutor import Hydrology FILE\n"
    )
    assert (home / USUAL).exists()
    assert not (home / "tutor.sqlite3").exists()


def test_the_library_variable_wins_over_the_default(home: Path, monkeypatch):
    monkeypatch.setenv(cli.LIBRARY_ENV, "~/term.sqlite3")

    code, out, _ = run_plain("add-class", "Hydrology")

    assert code == 0
    assert out.startswith(f"Library: {home / 'term.sqlite3'}\n")
    assert [each.name for each in home.iterdir()] == ["term.sqlite3"]


def test_the_library_flag_wins_over_the_variable(home: Path, tmp_path: Path, monkeypatch):
    monkeypatch.setenv(cli.LIBRARY_ENV, str(home / "term.sqlite3"))
    flagged = tmp_path / "flag.sqlite3"

    code, out, _ = run_plain("add-class", "--library", str(flagged), "Hydrology")

    assert code == 0
    assert out.startswith(f"Library: {flagged}\n")
    assert flagged.exists()
    assert not (home / "term.sqlite3").exists()


def test_a_library_path_naming_no_ones_home_folder_is_a_plain_message(monkeypatch):
    monkeypatch.setenv(cli.LIBRARY_ENV, "~$term.sqlite3")

    from_the_variable = run_plain("list", generator=never)
    from_the_flag = run_plain("list", "--library", "~$flag.sqlite3", generator=never)

    assert (from_the_variable[0], from_the_flag[0]) == (1, 1)
    assert from_the_variable[2].startswith("There is no library at ~$term.sqlite3.")
    assert from_the_flag[2].startswith("There is no library at ~$flag.sqlite3.")


@pytest.mark.parametrize(
    "command", [["list"], ["check"], ["import", "X", "a.pdf"], ["ask", "X", "q"]]
)
def test_only_add_class_makes_the_default_library(home: Path, command):
    code, out, err = run_plain(*command, generator=never)

    assert code == 1
    assert out == f"Library: {home / USUAL}\n"
    assert err.endswith("make a new library with:\n  uv run tutor add-class CLASS\n")
    assert list(home.iterdir()) == []


@pytest.fixture
def built(monkeypatch) -> list[str]:
    seen: list[str] = []
    monkeypatch.setattr(
        "gct.providers.claude.ClaudeGeneration.__init__",
        lambda self, *_, **__: seen.append("claude"),
    )
    return seen


@pytest.mark.usefixtures("normal_checkout")
@pytest.mark.parametrize("unset", [None, "", "  "])
def test_an_empty_model_choice_also_means_claude(built, monkeypatch, unset):
    if unset is not None:
        monkeypatch.setenv(active.PROVIDERS_ENV, unset)

    cli.selected_generator()

    assert built == ["claude"]


def test_a_model_chosen_on_purpose_is_respected(built, monkeypatch):
    monkeypatch.setenv(active.PROVIDERS_ENV, active.STANDIN)

    assert isinstance(cli.selected_generator(), StandInGeneration)
    assert built == []


@pytest.mark.usefixtures("normal_checkout")
def test_with_no_model_chosen_and_claude_not_signed_in_you_get_claudes_message(
    run, hydrology: Path, monkeypatch, search_model
):
    def not_signed_in(self, messages):
        raise ClaudeNotSignedInError(NOT_SIGNED_IN)

    monkeypatch.setattr("gct.providers.claude.ClaudeGeneration.generate", not_signed_in)

    assert run("ask", "Hydrology", "What feeds base flow?", generator=cli.selected_generator) == (
        1,
        f"\nERROR: no answer.\n\n{NOT_SIGNED_IN}\n",
        "",
    )


@pytest.mark.usefixtures("normal_checkout")
def test_with_no_model_chosen_and_no_claude_add_on_you_get_the_install_message(
    run, hydrology: Path, monkeypatch
):
    monkeypatch.setattr(cli, "sdk_installed", lambda: False)

    assert run("ask", "Hydrology", "What feeds base flow?", generator=cli.selected_generator) == (
        1,
        "",
        f"{INSTALL_HINT}\n",
    )


def test_the_tutor_command_is_installed_and_runs(home: Path):
    tutor = Path(sys.executable).parent / "tutor"

    finished = subprocess.run([str(tutor)], capture_output=True, text=True)

    assert finished.returncode == 0
    assert finished.stdout.startswith("Your class tutor:")
    assert finished.stderr == ""


def test_every_help_page_has_an_example():
    for command in ([], ["add-class"], ["list"], ["import"], ["ask"], ["check"]):
        out = io.StringIO()
        with pytest.raises(SystemExit) as done, contextlib.redirect_stdout(out):
            cli.main([*command, "--help"], generator=never)
        assert done.value.code == 0
        assert "Example: uv run tutor" in out.getvalue()


def test_the_library_help_names_both_places_the_library_can_come_from():
    out = io.StringIO()
    with pytest.raises(SystemExit), contextlib.redirect_stdout(out):
        cli.main(["list", "--help"], generator=never)

    told = " ".join(out.getvalue().split())
    assert f"instead of the one GCT_LIBRARY names or ~/{USUAL}" in told


def test_a_question_without_quotes_is_joined_into_one(run, hydrology: Path):
    code, out, _ = run(
        "ask", "Hydrology", "What", "feeds", "the", "base", "flow", "of", "a", "river"
    )

    assert code == 0
    assert out.startswith("\nGROUNDED:")


def test_the_library_flag_may_come_before_the_command(library: Path):
    out = io.StringIO()
    Library(library).close()

    assert cli.main(["--library", str(library), "list"], generator=never, out=out) == 0
    assert out.getvalue().startswith(f"Library: {library}\n")


def usage(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(list(argv), generator=never, out=out, err=err)
    return code, out.getvalue(), err.getvalue()


@pytest.mark.parametrize(
    ("argv", "plain", "example"),
    [
        (
            ["add-class", "Water", "Science"],
            "A class name with spaces needs quotes around it.",
            'uv run tutor add-class "Water Science"',
        ),
        (
            ["aks", "Hydrology", "x"],
            "There is no command called 'aks'. The commands are add-class, import, ask, "
            "conversations, show, list and check; run uv run tutor on its own to see what each "
            "one does.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
        (
            ["ask", "Hydrology"],
            "Say which class to ask, then the question.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
        (
            ["import", "Hydrology"],
            "Say which class, then the file or files to add.",
            "uv run tutor import Hydrology ~/Downloads/notes.pdf",
        ),
        (
            ["add-class"],
            "Say the name of the class to make.",
            'uv run tutor add-class "Water Science"',
        ),
        (["list", "extra"], "The list command takes nothing after it.", "uv run tutor list"),
        (
            ["list", "--libary", "x"],
            "There is no option --libary; the only option is --library PATH.",
            "uv run tutor list",
        ),
        (
            ["--library"],
            "Put the library's path after --library.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
        (
            ["--library", "x"],
            "Say what to do: add-class, import, ask, conversations, show, list or check.",
            'uv run tutor ask Hydrology "What is base flow?"',
        ),
    ],
)
def test_a_wrong_command_line_gets_one_plain_line_and_an_example(argv, plain, example):
    assert usage(*argv) == (2, "", f"{plain}\nFor example: {example}\n")


def test_an_unquoted_class_name_with_spaces_gets_a_hint_about_quotes(run):
    run("add-class", "Water Science")

    code, _, err = run("ask", "Water", "Science", "What", "is", "it", generator=never)

    assert code == 1
    assert err.endswith('A class name with spaces needs quotes around it, like "Water Science".\n')


@pytest.mark.parametrize("question", [[""], ["  "], ["???"], ["?", "!"]])
def test_an_empty_question_says_to_type_one_and_calls_no_model(run, hydrology: Path, question):
    assert run("ask", "Hydrology", *question, generator=never) == (
        1,
        "",
        "Type a question after the class name, for example:\n"
        f"  uv run tutor ask --library {hydrology.parent / 'tutor.sqlite3'} Hydrology "
        "'What is base flow?'\n",
    )


def test_a_class_with_no_files_says_so_and_calls_no_model(run, library: Path):
    run("add-class", "Hydrology")

    assert run("ask", "Hydrology", "What is base flow?", generator=never) == (
        1,
        "",
        "The class Hydrology has no files yet, so there is nothing to answer from. Add one "
        f"with:\n  uv run tutor import --library {library} Hydrology FILE\n",
    )


def test_a_class_name_differing_only_in_capitals_is_refused(run, library: Path):
    run("add-class", "Biology")

    assert run("add-class", "biology") == (
        1,
        "",
        "There is already a class called 'Biology', which reads the same as this name. "
        "Choose another name.\n",
    )
    with Library(library) as opened:
        assert [found.name for found in opened.list_classes()] == ["Biology"]


def test_a_class_is_the_same_however_its_accents_are_stored(run, library: Path):
    run("add-class", "Ge\u0301ologie")

    code, _, err = run("add-class", "g\u00e9ologie")
    assert code == 1
    assert "which reads the same as this name" in err
    assert run("ask", "G\u00e9ologie", "What is a fault?", generator=never)[2].startswith(
        "The class Ge\u0301ologie has no files yet"
    )


def test_a_class_is_the_same_with_a_sharp_s_or_two(run, library: Path):
    run("add-class", "Stra\u00dfe")

    code, _, err = run("add-class", "STRASSE")
    assert code == 1
    assert "which reads the same as this name" in err


@pytest.mark.parametrize(("chosen", "used"), [(None, USUAL), ("~/term.sqlite3", "term.sqlite3")])
def test_the_overview_names_the_library_actually_in_use(home: Path, monkeypatch, chosen, used):
    if chosen is not None:
        monkeypatch.setenv(cli.LIBRARY_ENV, chosen)

    code, out, _ = usage()

    assert code == 0
    assert (
        f"Your library is {home / used}. To use another, add --library PATH or set GCT_LIBRARY."
        in out.splitlines()
    )
    assert list(home.iterdir()) == []


@pytest.mark.usefixtures("normal_checkout")
@pytest.mark.parametrize(
    ("written", "line"),
    [
        (None, "Answers come from Claude on this Mac's login."),
        ("standin", "Answers come from the free stand-in model (GCT_PROVIDERS=standin)"),
        ("OpenAI", "GCT_PROVIDERS is set to 'OpenAI', which Fathom does not recognise."),
        ("cluade", "GCT_PROVIDERS is set to 'cluade', which Fathom does not recognise."),
    ],
)
def test_the_overview_names_the_model_actually_in_use(monkeypatch, written, line):
    if written is not None:
        monkeypatch.setenv(active.PROVIDERS_ENV, written)

    code, out, _ = usage()

    assert code == 0
    assert out.splitlines()[-1].startswith(line)


def test_a_long_gap_is_shortened(run, hydrology: Path):
    long = "how " + "very " * 80 + "fast it moves"
    reply = f"Base flow is fed by groundwater [S1].\nCOVERAGE: gaps: {long}"

    code, out, _ = run(
        "ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply)
    )

    assert code == 0
    gap = out.split("Not covered by your files:\n  ", 1)[1].splitlines()[0]
    assert len(gap) <= cli.LONGEST_GAP
    assert gap.endswith("…")


def test_the_overview_and_the_ask_help_say_why_the_question_needs_quotes():
    why = (
        "Keep the question in quotes. Without them, a question ending in ? gets 'no matches "
        "found' from Terminal before the tutor runs."
    )
    assert why == cli.QUOTES_WHY
    assert why in " ".join(usage()[1].split())
    out = io.StringIO()
    with pytest.raises(SystemExit), contextlib.redirect_stdout(out):
        cli.main(["ask", "--help"], generator=never)
    assert " ".join(why.split()) in " ".join(out.getvalue().split())


def _unrequested_claude(sandbox: Path) -> str:
    return (
        f"This copy of Fathom runs from the git worktree {sandbox}, so it calls Claude only "
        "when asked by name; nothing was asked. Set GCT_PROVIDERS=standin to use the free "
        "stand-in model, or GCT_PROVIDERS=claude to use Claude on this Mac's login on purpose."
    )


@pytest.mark.parametrize("unset", [None, "", "  "])
def test_from_a_sandbox_no_model_choice_builds_no_claude(built, fake_sandbox, monkeypatch, unset):
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)
    if unset is not None:
        monkeypatch.setenv(active.PROVIDERS_ENV, unset)

    with pytest.raises(cli._Stop) as stopped:
        cli.selected_generator()

    assert str(stopped.value) == _unrequested_claude(fake_sandbox)
    assert built == []


def test_from_a_sandbox_ask_with_no_model_chosen_stops_before_any_call_to_claude(
    run, hydrology: Path, fake_sandbox: Path, monkeypatch
):
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)

    def asked(self, messages):
        raise AssertionError("Claude was asked")

    monkeypatch.setattr("gct.providers.claude.ClaudeGeneration.generate", asked)

    code, out, err = run(
        "ask", "Hydrology", "What feeds base flow?", generator=cli.selected_generator
    )

    assert (code, out) == (1, "")
    assert err == f"{_unrequested_claude(fake_sandbox)}\n"
    assert run("conversations", "Hydrology")[1].startswith("Hydrology has no conversations")


@pytest.mark.parametrize("written", ["claude", " Claude "])
def test_from_a_sandbox_claude_chosen_by_name_is_still_selected(
    built, fake_sandbox, monkeypatch, written
):
    monkeypatch.setenv(active.PROVIDERS_ENV, written)

    cli.selected_generator()

    assert built == ["claude"]


def test_from_a_sandbox_the_stand_in_chosen_by_name_is_still_selected(
    built, fake_sandbox, monkeypatch
):
    monkeypatch.setenv(active.PROVIDERS_ENV, active.STANDIN)

    assert isinstance(cli.selected_generator(), StandInGeneration)
    assert built == []


def test_from_a_sandbox_the_overview_says_to_choose_a_model(fake_sandbox, monkeypatch):
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)

    code, out, _ = usage()

    assert code == 0
    assert out.splitlines()[-1] == _unrequested_claude(fake_sandbox)


def test_from_a_sandbox_the_default_library_in_the_owners_home_is_refused(
    fake_sandbox: Path, owner_home: Path, monkeypatch
):
    monkeypatch.setenv("HOME", str(owner_home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    before = sorted(owner_home.rglob("*"))

    code, out, err = usage("add-class", "Hydrology")

    owners = owner_home / USUAL
    assert (code, out) == (1, f"Library: {owners}\n")
    assert err == (
        f"{owners} was not opened: this copy of Fathom runs from the git worktree {fake_sandbox}, "
        f"and that library is in your home folder outside it. Use a library in "
        f"{fake_sandbox / '.work'} instead.\n"
    )
    assert sorted(owner_home.rglob("*")) == before


@pytest.mark.parametrize("typo", ["cluade", "standn"])
def test_from_a_sandbox_a_misspelt_model_choice_gives_the_sandbox_advice(
    run, hydrology: Path, fake_sandbox: Path, monkeypatch, typo
):
    monkeypatch.setenv(active.PROVIDERS_ENV, typo)

    code, out, err = run("ask", "Hydrology", "x", generator=cli.selected_generator)

    assert (code, out) == (1, "")
    assert err == (
        f"GCT_PROVIDERS is set to {typo!r}, which Fathom does not recognise. To get answers "
        "from Claude on this Mac's login, use GCT_PROVIDERS=claude. To try Fathom free with "
        "the stand-in model, which does not really read, use GCT_PROVIDERS=standin.\n"
    )


def test_formulas_are_printed_as_text_a_terminal_can_show_and_code_is_left_as_written(
    run, hydrology: Path
):
    reply = (
        "**Mean** \\(\\bar{x} = \\frac{1}{2}\\) [S1].\n\n\\[ a^{2} \\]\n\n"
        "```\nprint('\\(x\\)')\n```\nand `\\(y\\)`.\nCOVERAGE: complete"
    )

    out = run("ask", "Hydrology", "What feeds base flow?", generator=lambda: Scripted(reply))[1]

    assert "\nMean x\u0304 = 1/2 [1].\n\na^2\n\n```\nprint('\\(x\\)')\n```\nand `\\(y\\)`.\n" in out


def test_bold_around_a_formula_is_stripped_and_stars_inside_one_stay():
    written = r"**The \(x\) rule**, **sum:** \(a^{**} + b^{**}\) and **\(z\)**"

    assert cli._printable(written, {}) == r"The \(x\) rule, sum: \(a^{**} + b^{**}\) and \(z\)"
