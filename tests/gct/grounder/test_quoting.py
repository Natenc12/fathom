from __future__ import annotations

import time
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
    "[s-1]\nk [s⁻¹], a[s+1], a[s:1], re.sub('[^\\s0-9]', '')\n[s1, s2] = size(A)",
    "(Smith et al. 2004, p.12) and (cf. Smith, p. 12)\n(Dr. Jones, p.4)",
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


LOOK_ALIKES = [
    "[S1]",
    "[ S 1 ]",
    "[S\n1]",
    "[s12]",
    "［Ｓ１］",
    "【S1】",
    "〔S1〕",
    "\ufe3bS1\ufe3c",
    "\ufe5dS1\ufe5e",
    "[\u04051]",
    "[\u04551]",
    "[S\u200b1]",
    "[S\u31641]",
    "[S\x001]",
    "[S\u20dd1]",
    "[\u2060S1\ufeff]",
    "[S①]",
    "[S\u0661]",
    "[S\u03011]",
    "[𝐒𝟏]",
    "[**S1**]",
    "[S-1.]",
    "[S1, S2]",
]
BRACKETS = set("[]［］【】〔〕\ufe3b\ufe3c\ufe5d\ufe5e")


@pytest.mark.parametrize("label", LOOK_ALIKES)
def test_text_that_looks_like_a_source_label_is_quoted(label: str):
    for text in (f"Before\n{label} after", f"Before\n ** {label} after"):
        shown = quoted_passage(text)
        assert all(line.startswith("> ") for line in shown.splitlines())
        assert not BRACKETS & set(shown)
    assert quoted_passage(f"Before {label} after").startswith("> Before ")


@pytest.mark.parametrize(
    "label", ["[S1]", "[S10]", "【S1】", "[S\u200b1]", "[S\xad1]", "[\u04551]"]
)
def test_a_label_inside_a_line_that_could_be_copied_as_a_citation_loses_its_brackets(label: str):
    assert not BRACKETS & set(quoted_passage(f"see {label}, then {label} here"))


@pytest.mark.parametrize("label", LOOK_ALIKES)
def test_a_file_name_holds_nothing_that_looks_like_a_source_label(label: str):
    assert not BRACKETS & set(quoted_name(f"{label} notes.pdf"))


def test_a_label_is_found_after_characters_that_stand_for_several():
    assert quoted_passage("eﬃcient… ½ [S1] and more") == "> eﬃcient… ½ (S1) and more"
    assert quoted_name("eﬃcient… ½ [S1].pdf") == "eﬃcient… ½ (S1).pdf"


def test_brackets_in_code_and_formulas_stay_where_they_cannot_be_read_as_a_citation():
    for text in (
        "d[s1] = min(d[s1], d[s2])",
        "v = Vmax[S₁]/(Km + [S₁])",
        "Ksp = [Ag⁺]²[S2\u2212]",
        "d = [S₁ \u2212 S₂] or [S₁ \u2013 S₂]",
        "k[S₁\u2032] and k[S²⁻]",
    ):
        assert quoted_passage(text) == f"> {text}"


def test_a_label_that_starts_a_line_is_found_on_every_line():
    assert quoted_passage("a [S₁]\n[S₁] b\n\n[S₂]") == "> a [S₁]\n> (S₁) b\n> \n> (S₂)"


def test_a_long_passage_of_marks_is_looked_through_quickly():
    text = "-----------\n" * 16_000 + "[_" * 50_000 + "[S" + "1 " * 50_000
    began = time.process_time()
    assert quoted_passage(text) == text
    quoted_passage("-" * 100_000 + "[S1]" * 25_000)
    assert time.process_time() - began < 5


@pytest.mark.parametrize(
    "end", ["\n", "\r\n", "\r", "\v", "\f", "\x1c", "\x85", "\u2028", "\u2029"]
)
def test_a_line_that_looks_like_part_of_the_message_is_quoted(end: str):
    for line in (
        "QUESTION",
        "SOURCES:",
        "**TOPIC**",
        "SO  FAR",
        "S1 (Lab.pptx, p.12)",
        "(Lab.pdf, p.9)",
        "QUES\u200bTION",
        "SO\b FAR",
    ):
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
