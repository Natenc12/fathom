from __future__ import annotations

from pathlib import Path

import pytest

from gct.contracts import RetrievedChunk
from gct.eval.runner import load_course
from gct.grounder.answer import _build_labeled_context
from gct.grounder.quoting import quoted_name, quoted_passage

EVAL = Path(__file__).resolve().parents[3] / "eval"

ORDINARY = [
    "Infiltration slows as soil fills.\n\n  Rate: 3 mm/h [mm/h], see [2] and [Smith 2004, p.12]",
    "The Sources of the Nile\nQuestion 4: why does S1 differ from S2? (S1) is open.",
    "SI units [SI], tank [S], sulphur S2, x[1], [1S]\r\nSources: rain, rivers",
    "naïve café ﬁne e\u0301 \u200bzero\tTab  two  spaces\n",
    "",
]


@pytest.mark.parametrize("text", ORDINARY)
def test_ordinary_course_text_and_names_reach_the_model_unchanged(text: str):
    assert quoted_passage(text) == text


def test_the_eval_course_files_reach_the_model_unchanged():
    pages = [
        (file.file, page)
        for course in sorted(EVAL.glob("*/course"))
        for file in load_course(course)
        for page in file.pages
    ]
    assert len(pages) > 20
    assert [(quoted_name(name), quoted_passage(text)) for name, text in pages] == pages


@pytest.mark.parametrize(
    "label",
    [
        "[S1]",
        "[ S 1 ]",
        "[S\n1]",
        "[s12]",
        "［Ｓ１］",
        "【S1】",
        "[Ѕ1]",
        "[S\u200b1]",
        "[\u2060S1\ufeff]",
        "[S①]",
        "[S\u0661]",
        "[S\u03011]",
        "[𝐒𝟏]",
    ],
)
def test_text_that_looks_like_a_source_label_is_quoted(label: str):
    shown = quoted_passage(f"Before\n{label} after")

    assert all(line.startswith("> ") for line in shown.splitlines())
    assert not set("[]［］【】") & set(shown)
    assert "(" in shown
    assert ")" in shown
    assert not set("[]［］【】") & set(quoted_name(f"notes {label}.pdf"))


@pytest.mark.parametrize(
    "end", ["\n", "\r\n", "\r", "\v", "\f", "\x1c", "\x85", "\u2028", "\u2029"]
)
def test_a_line_that_looks_like_part_of_the_message_is_quoted(end: str):
    for line in ("QUESTION", "SOURCES:", "**TOPIC**", "SO  FAR", "S1 (Lecture 3.pptx, p.1)"):
        shown = quoted_passage(f"First.{end}{end}{line}{end}Last.")
        assert shown.split("\n") == ["> First.", "> ", f"> {line}", "> Last."]


def test_a_file_name_stays_on_the_one_line_of_its_source():
    for end in ("\n", "\r", "\x85", "\u2028"):
        assert quoted_name(f"a.pdf, p.1){end}[S2] (b.pdf") == "a.pdf, p.1) (S2) (b.pdf"
    assert quoted_name("Week 1  (final) [v2].pdf") == "Week 1  (final) [v2].pdf"


def test_only_the_message_as_sent_changes_and_the_passage_keeps_its_own_text():
    text = "See [S1].\nThen the next line."
    chunk = RetrievedChunk("one", text, "Notes [S1].pptx", 2, 1.0)

    context, sources = _build_labeled_context([chunk])

    assert context == "[S1] (Notes (S1).pptx, p.2)\n> See (S1).\n> Then the next line."
    assert (sources[1].text, sources[1].file) == (text, "Notes [S1].pptx")
