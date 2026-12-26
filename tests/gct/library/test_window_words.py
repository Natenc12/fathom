"""Issue #418: setup needs no typed commands, so nothing the helper sends the window names one.

The window has no Terminal. Each request below meets one of the refusals or notices the helper can
send it, the ones that named a command before included, and every error, notice and file message
in what comes back is read for a command to type, or for a check of the library, which only the
Terminal can run.
"""

from __future__ import annotations

import itertools
import json
import sqlite3
import sys
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest
from reportlab.pdfgen import canvas

import gct.library.cli as cli
from gct.library.helper import Helper
from gct.providers import active
from gct.providers.base import Generation, Message
from gct.providers.claude import (
    MISSING_PROGRAM,
    NOT_SIGNED_IN,
    ClaudeNotInstalledError,
    ClaudeNotSignedInError,
)
from gct.providers.standin import StandInGeneration
from gct.search import keyword

COMMAND_MARKS = ("uv ", "Terminal", "/login", "python -m", "`", "run a check")
LECTURE = [
    "Lecture 4: Worked example, sediment loss",
    "Problem: The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its",
    "storage to sediment each year. How much storage is lost in one year?",
    "Step 1: Write the loss rate as a fraction. 0.5 percent is 0.005.",
    "Step 2: Multiply the storage by the rate. That is 40 million times 0.005.",
    "Step 3: Work out the product. 40 million times 0.005 is 0.2 million.",
    "Answer: The Kell Reservoir loses 0.2 million cubic metres of storage each year.",
]
HYDROLOGY = {"class": "Hydrology"}
EMPTY = {"class": "Medieval Trade"}
QUESTION = "How much storage does the Kell Reservoir lose to sediment?"
Reply = dict[str, object]


def write_pdf(path: Path, lines: Sequence[str]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for row, line in enumerate(lines):
        pdf.drawString(40, 760 - 14 * row, line)
    pdf.showPage()
    pdf.save()
    return path


def write_aes_pdf(path: Path, lines: Sequence[str]) -> Path:
    from pypdf import PdfReader, PdfWriter

    writer = PdfWriter(clone_from=PdfReader(write_pdf(path, lines)))
    writer.encrypt(user_password="", owner_password="prof", algorithm="AES-256")
    with open(path, "wb") as out:
        writer.write(out)
    return path


class Failing:
    model_id = "failing"

    def __init__(self, failure: Exception) -> None:
        self.failure = failure

    def generate(self, messages: Sequence[Message]) -> str:
        raise self.failure


class Window:
    def __init__(self, library: Path) -> None:
        self.model: Callable[[], Generation] = StandInGeneration
        self.written: list[str] = []
        self.helper = Helper(cli._place(str(library)), lambda: self.model(), self.written.append)
        self.numbers = itertools.count(1)
        self.heard: dict[str, list[str]] = {}

    def __call__(self, label: str, op: str, **fields: object) -> Reply:
        before = len(self.written)
        reply = self.do(op, **fields)
        messages = [json.loads(line) for line in self.written[before:]]
        self.heard[label] = [said for message in messages for said in _words(message)]
        return reply

    def do(self, op: str, **fields: object) -> Reply:
        self.helper.handle(json.dumps({"id": next(self.numbers), "op": op, **fields}).encode())
        reply = json.loads(self.written[-1])
        assert reply["type"] == "reply"
        return reply


def unread(*_: object) -> dict[int, int]:
    raise sqlite3.OperationalError("disk I/O error")


def _words(found: object) -> list[str]:
    if isinstance(found, list):
        return [said for each in found for said in _words(each)]
    if not isinstance(found, dict):
        return []
    said = [
        found[key]
        for key in ("error", "notice", "message", "search_problem")
        if isinstance(found.get(key), str)
    ]
    return said + [each for key, value in found.items() for each in _words(value)]


def test_no_error_or_notice_the_helper_sends_the_window_names_a_command(
    tmp_path: Path, no_search_model, monkeypatch, damage, reads_here
):
    import pypdf._encryption as encryption
    from pypdf._crypt_providers import _fallback

    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    window = Window(tmp_path / "library.sqlite3")
    lecture = write_pdf(tmp_path / "lecture-04.pdf", LECTURE)
    locked = write_aes_pdf(tmp_path / "reading.pdf", LECTURE)

    refused = [window("no library", "list")]
    status = window("search model missing", "status")
    assert window.do("add-class", name="Hydrology")["ok"] is True
    assert window.do("delete-class", **HYDROLOGY)["ok"] is True
    refused.append(window("class gone, no classes", "ask", **HYDROLOGY, question=QUESTION))
    assert window.do("add-class", name="Hydrology")["ok"] is True
    assert window.do("add-class", name="Medieval Trade")["ok"] is True
    assert window.do("import", **HYDROLOGY, files=[str(lecture)])["ok"] is True
    refused += [
        window("chat gone, none yet", "show", **HYDROLOGY, number=4),
        window("class gone", "ask", **{"class": "Geology"}, question=QUESTION),
        window("no words", "ask", **HYDROLOGY, question="?!"),
        window("empty class", "ask", **EMPTY, question=QUESTION),
        window("empty class, example", "ask", **EMPTY, question=QUESTION, mode="example"),
        window("empty class, guide", "guide", **EMPTY, question=QUESTION, move="hint", turns=[]),
    ]
    answered = window("answer", "ask", **HYDROLOGY, question=QUESTION)
    example = window("example", "ask", **HYDROLOGY, question=QUESTION, mode="example")
    guided = window("guide", "guide", **HYDROLOGY, question=QUESTION, move="hint", turns=[])
    noticed = [answered, example, guided]
    shown = example["result"]
    assert isinstance(shown, dict)
    saved = {**HYDROLOGY, "conversation": shown["conversation"], "reply": 1}
    refused += [
        window("chat gone", "show", **HYDROLOGY, number=9),
        window("chat gone, follow-up", "ask", **HYDROLOGY, question=QUESTION, conversation=9),
        window(
            "chat gone, check", "check-answer", **HYDROLOGY, conversation=9, reply=1, answer="1"
        ),
    ]
    reads_here()
    for helper in ("CryptAES", "aes_cbc_decrypt", "aes_ecb_decrypt"):
        monkeypatch.setattr(encryption, helper, getattr(_fallback, helper))
    refused.append(window("reader missing", "import", **HYDROLOGY, files=[str(locked)]))

    window.model = lambda: Failing(ClaudeNotInstalledError(MISSING_PROGRAM))
    refused += [
        window("program missing", "ask", **HYDROLOGY, question=QUESTION),
        window("program missing, example", "ask", **HYDROLOGY, question=QUESTION, mode="example"),
        window(
            "program missing, guide", "guide", **HYDROLOGY, question=QUESTION, move="hint", turns=[]
        ),
        window("program missing, check", "check-answer", **saved, answer="0.2 million"),
        window("program missing, review", "review-start", **HYDROLOGY),
        window("program missing, more", "review-more", **HYDROLOGY),
    ]
    window.model = lambda: Failing(ClaudeNotSignedInError(NOT_SIGNED_IN))
    refused += [
        window("signed out", "ask", **HYDROLOGY, question=QUESTION),
        window("signed out, example", "ask", **HYDROLOGY, question=QUESTION, mode="example"),
        window("signed out, guide", "guide", **HYDROLOGY, question=QUESTION, move="hint", turns=[]),
        window("signed out, check", "check-answer", **saved, answer="0.2 million"),
        window("signed out, review", "review-start", **HYDROLOGY),
        window("signed out, more", "review-more", **HYDROLOGY),
    ]
    monkeypatch.setenv(active.PROVIDERS_ENV, active.CLAUDE)
    monkeypatch.setitem(sys.modules, "claude_agent_sdk", None)
    with pytest.raises(cli._Stop) as no_sdk:
        cli.selected_generator()
    monkeypatch.delenv(active.PROVIDERS_ENV)

    def without_the_sdk() -> Generation:
        raise no_sdk.value

    window.model = without_the_sdk
    refused += [
        window("SDK missing", "ask", **HYDROLOGY, question=QUESTION),
        window("SDK missing, review", "review-start", **HYDROLOGY),
    ]

    window.model = StandInGeneration
    with monkeypatch.context() as patched:
        patched.setattr(keyword, "_occurrences", unread)
        refused.append(window("search failed", "ask", **HYDROLOGY, question=QUESTION))
    damage(tmp_path / "library.sqlite3", "passages")
    refused.append(window("library damaged", "ask", **HYDROLOGY, question=QUESTION))

    assert [reply["ok"] for reply in refused] == [False] * len(refused)
    assert [reply["ok"] for reply in noticed] == [True] * len(noticed)
    assert all(isinstance(reply["result"], dict) and reply["result"]["notice"] for reply in noticed)
    assert status["ok"] is True
    assert all(window.heard.values())
    named = {
        label: said
        for label, heard in window.heard.items()
        for said in heard
        if any(mark in said for mark in COMMAND_MARKS)
    }
    assert named == {}
    assert window.heard["library damaged"] == [
        "ERROR: no answer.\n\nThe class could not be searched: the library file is damaged; "
        "restore it from a backup."
    ]


@pytest.fixture(autouse=True)
def no_provider_setting(monkeypatch) -> None:
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)
