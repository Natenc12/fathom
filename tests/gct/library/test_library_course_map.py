"""The course map: files in course order, topics from headings in page order, progress from
questions asked, and a link only where one file names another file's topic."""

from __future__ import annotations

import base64
import io
import itertools
import json
import os
import sqlite3
import stat
import sys
import tempfile
import time
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from types import FrameType
from typing import NamedTuple

import pytest
from PIL import Image
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.library import cli, course_map, pictures, previews
from gct.library.course_map import CourseMap, MapFile, MapPage
from gct.library.helper import Helper
from gct.library.store import Exchange, Library, SavedCitation
from gct.providers import active
from gct.providers.standin import StandInGeneration

Reply = dict[str, object]

INFILTRATION = [
    "Infiltration basics\nWater enters the soil surface through pores. Rates fall as soil wets.",
    "Infiltration basics (cont.)\nThe Horton curve shows capacity decaying toward a constant rate.",
    "INFILTRATION BASICS (Continued)\nGreen-Ampt assumes a sharp wetting front.",
    "Soil water storage\nField capacity is the water held after free drainage.",
    "A sketch of the profile with no heading, just a figure caption that runs on and on and on.",
    "Summary\nInfiltration is controlled by soil, cover and rainfall intensity.",
]
RUNOFF = [
    "Opening remarks that end in a full stop.\nWelcome to the course.",
    "Runoff generation\nRunoff happens when rainfall exceeds infiltration capacity. "
    "See Soil water storage for the antecedent state.",
    "Hydrographs\nA hydrograph plots discharge against time at one gauge.",
    "Hydrographs (cont.)\nThe unit hydrograph is the response to one unit of rain.",
]


def pages(*texts: str) -> list[MapPage]:
    return [MapPage(number, text, f"p{number}") for number, text in enumerate(texts, start=1)]


def two_files() -> list[MapFile]:
    return [
        MapFile("1-infiltration.pdf", pages(*INFILTRATION)),
        MapFile("2-runoff-and-hydrographs.pdf", pages(*RUNOFF)),
    ]


def titles(built: CourseMap, file: int) -> list[tuple[str, int, int]]:
    return [(each.title, each.first_page, each.last_page) for each in built.files[file][1]]


def test_topics_follow_headings_in_page_order_and_repeated_headings_stay_one_topic():
    built = course_map.build(two_files(), set())

    assert [name for name, _ in built.files] == [
        "1-infiltration.pdf",
        "2-runoff-and-hydrographs.pdf",
    ]
    assert titles(built, 0) == [
        ("Infiltration basics", 1, 3),
        ("Soil water storage", 4, 5),
        ("Summary", 6, 6),
    ]
    assert [each.id for each in built.files[0][1]] == [
        "1-infiltration.pdf#1",
        "1-infiltration.pdf#4",
        "1-infiltration.pdf#6",
    ]
    assert [each.id for each in built.files[1][1]] == [
        "2-runoff-and-hydrographs.pdf#1",
        "2-runoff-and-hydrographs.pdf#2",
        "2-runoff-and-hydrographs.pdf#3",
    ]


def test_topic_ids_do_not_move_when_a_file_that_sorts_earlier_is_added():
    before = course_map.build(two_files(), set())
    earlier = [MapFile("0-syllabus.pdf", pages("Course rules\nBody text here."))]
    after = course_map.build([*earlier, *two_files()], set())

    def ids(built: CourseMap, name: str) -> list[str]:
        return [each.id for file, topics in built.files if file == name for each in topics]

    assert ids(after, "1-infiltration.pdf") == ids(before, "1-infiltration.pdf")
    assert ids(after, "2-runoff-and-hydrographs.pdf") == ids(before, "2-runoff-and-hydrographs.pdf")
    assert [(each.source, each.target) for each in after.links] == [
        (each.source, each.target) for each in before.links
    ]


def test_a_page_with_no_heading_belongs_to_the_topic_before_it_and_leading_ones_open_the_file():
    built = course_map.build(two_files(), set())

    assert titles(built, 1) == [
        ("Opening pages", 1, 1),
        ("Runoff generation", 2, 2),
        ("Hydrographs", 3, 4),
    ]
    [_, soil, _] = built.files[0][1]
    assert [(each.page, each.passage) for each in soil.pages] == [(4, "p4"), (5, "p5")]


@pytest.mark.parametrize(
    "line",
    [
        "ab",
        "x" * 71,
        "one two three four five six seven eight nine ten",
        "12345",
        "Page 4",
        "4 of 20",
        "Ends with a stop.",
        "Ends with a colon:",
        "Ends with a comma,",
        "-- 42 --",
    ],
)
def test_a_first_line_that_cannot_be_a_heading_is_not_one(line: str):
    assert course_map.heading(f"{line}\nBody text follows here.") is None


def test_a_first_non_empty_line_is_the_heading_and_continued_marks_are_dropped():
    assert course_map.heading("\n  \n  Unit hydrograph (CONT.)  \nBody") == "Unit hydrograph"
    assert course_map.heading("Nine words are allowed in a heading here ok") == (
        "Nine words are allowed in a heading here ok"
    )


def test_a_first_line_with_wide_gaps_is_read_at_once():
    began = time.process_time()

    assert course_map.heading(f"Flow{' ' * 60_000}(cont.)") == "Flow"
    assert course_map.heading(f"Flow{' ' * 60_000}net") is None

    assert time.process_time() - began < 2


def test_a_page_without_a_passage_keeps_a_null_passage():
    built = course_map.build([MapFile("a.pdf", [MapPage(1, "Heading one\nText", None)])], set())

    [topic] = built.files[0][1]
    assert [(each.page, each.passage) for each in topic.pages] == [(1, None)]


def test_a_link_goes_from_the_page_that_names_another_files_topic():
    built = course_map.build(two_files(), set())

    assert [(each.source, each.target, each.page) for each in built.links] == [
        ("2-runoff-and-hydrographs.pdf#2", "1-infiltration.pdf#4", 2)
    ]


def test_a_topic_named_inside_its_own_file_makes_no_link():
    inside = [
        MapFile(
            "all.pdf",
            pages(
                "Soil water storage\nField capacity.",
                "Runoff generation\nSee Soil water storage again.",
            ),
        ),
        MapFile("other.pdf", pages("Channel routing\nNothing relevant here.")),
    ]

    assert course_map.build(inside, set()).links == ()


@pytest.mark.parametrize(
    "weak",
    [
        "Summary",
        "Introduction",
        "Opening pages",
        "Soil",
        "Rain",
        "Thank you",
        "Learning objectives",
        "Practice problems",
        "Key terms",
        "Examples",
        "Homework",
        "Announcements",
        "Background",
        "Motivation",
    ],
)
def test_weak_titles_are_never_linked(weak: str):
    files = [
        MapFile(
            "a.pdf",
            pages(
                "Lecture one\nThe lecture covers soil, rain, an introduction, opening pages, "
                "a summary and more. Thank you for the learning objectives, practice problems, "
                "key terms, examples, homework, announcements, background and motivation."
            ),
        ),
        MapFile("b.pdf", pages(f"{weak}\nBody text.")),
    ]

    assert course_map.build(files, set()).links == ()


def test_a_long_single_word_and_a_whole_phrase_are_linked_but_part_of_a_word_is_not():
    files = [
        MapFile(
            "a.pdf", pages("Lecture one\nThe unit hydrographs differ; evapotranspiration matters.")
        ),
        MapFile(
            "b.pdf",
            pages("Evapotranspiration\nBody.", "Unit hydrograph\nBody."),
        ),
    ]

    [link] = course_map.build(files, set()).links
    assert (link.source, link.target, link.page) == ("a.pdf#1", "b.pdf#1", 1)


def test_each_pair_of_topics_has_one_link_at_the_first_page_naming_it():
    files = [
        MapFile(
            "a.pdf",
            pages(
                "Lecture one\nIntro.",
                "Lecture one (cont.)\nSoil water storage.",
                "x\nSoil water storage",
            ),
        ),
        MapFile("b.pdf", pages("Soil water storage\nBody.")),
    ]

    assert [
        (each.source, each.target, each.page) for each in course_map.build(files, set()).links
    ] == [("a.pdf#1", "b.pdf#1", 2)]


def test_links_come_in_map_order_at_the_first_page_naming_each_whole_title():
    files = [
        MapFile(
            "a.pdf",
            pages(
                "Lecture one\nWater storage in soil, then the Unit hydrograph.",
                "Lecture one (cont.)\nThe unit hydrograph again, one-by-one-by-one-by-one-by-one "
                "mixing, and soil water storage",
            ),
        ),
        MapFile("d.pdf", pages("Soil water storage\nBody.", "Soil water\nBody.")),
        MapFile(
            "c.pdf",
            pages(
                "One-by-one-by-one-by-one-by-one mixing\nBody.",
                "Hydrograph\nBody.",
                "Soil water storage\nBody.",
            ),
        ),
    ]

    assert [
        (each.source, each.target, each.page) for each in course_map.build(files, set()).links
    ] == [
        ("a.pdf#1", "d.pdf#1", 2),
        ("a.pdf#1", "d.pdf#2", 2),
        ("a.pdf#1", "c.pdf#1", 2),
        ("a.pdf#1", "c.pdf#2", 1),
        ("a.pdf#1", "c.pdf#3", 2),
        ("d.pdf#1", "c.pdf#3", 1),
        ("c.pdf#3", "d.pdf#1", 3),
        ("c.pdf#3", "d.pdf#2", 3),
    ]


def test_a_class_twice_the_size_takes_about_twice_the_steps_to_map():
    def steps(slides: int) -> int:
        """Python lines, calls and returns: the same count on any machine, unlike a time."""
        files = [
            MapFile(
                f"{deck}.pdf",
                pages(*(f"Topic {deck} number {n}\nBody text." for n in range(slides))),
            )
            for deck in range(4)
        ]
        count = 0

        def counting(frame: FrameType, event: str, arg: object):
            nonlocal count
            count += 1
            return counting

        before = sys.gettrace()
        sys.settrace(counting)
        try:
            course_map.build(files, set())
        finally:
            sys.settrace(before)
        return count

    assert steps(80) < 3 * steps(40)


def test_progress_counts_cited_pages_and_distinct_questions_per_topic():
    cited = {
        ("1-infiltration.pdf", 1, 10),
        ("1-infiltration.pdf", 2, 10),
        ("1-infiltration.pdf", 2, 11),
        ("1-infiltration.pdf", 6, 12),
        ("2-runoff-and-hydrographs.pdf", 1, 10),
        ("elsewhere.pdf", 1, 13),
    }
    built = course_map.build(two_files(), cited)

    counts = [[(each.pages_cited, each.questions) for each in topics] for _, topics in built.files]
    assert counts == [[(2, 2), (0, 0), (1, 1)], [(1, 1), (0, 0), (0, 0)]]


# The same map through the helper, on a real library with real saved answers.


def write_pdf(path: Path, pages_text: Sequence[str]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages_text:
        for row, line in enumerate(text.splitlines()):
            pdf.drawString(72, 720 - 16 * row, line)
        pdf.showPage()
    pdf.save()
    return path


class Opened(NamedTuple):
    data: bytes
    name: str
    in_preview: bool
    writable: bool


@pytest.fixture
def opened() -> list[Opened]:
    return []


@pytest.fixture
def helper(tmp_path: Path, monkeypatch, opened: list[Opened]) -> Callable[..., Reply]:
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    monkeypatch.setenv(active.PROVIDERS_ENV, active.STANDIN)
    written: list[str] = []

    def stand_in_for_the_mac(path: Path, in_preview: bool) -> None:
        if path.name.startswith("refused-"):
            raise OSError("the Mac would not open it")
        writable = path.stat().st_mode & (stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH) != 0
        opened.append(Opened(path.read_bytes(), path.name, in_preview, writable))

    running = Helper(
        cli._place(str(tmp_path / "map.sqlite3")),
        StandInGeneration,
        written.append,
        opener=stand_in_for_the_mac,
    )
    numbers = itertools.count(1)

    def request(op: str, **fields: object) -> Reply:
        running.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        return json.loads(written[-1])

    return request


@pytest.fixture
def hydrology(helper: Callable[..., Reply], tmp_path: Path) -> Path:
    first = write_pdf(tmp_path / "1-infiltration.pdf", INFILTRATION)
    second = write_pdf(tmp_path / "2-runoff-and-hydrographs.pdf", RUNOFF)
    assert helper("add-class", name="Hydrology")["ok"] is True
    assert helper("import", **{"class": "Hydrology"}, files=[str(second), str(first)])["ok"]
    return tmp_path / "map.sqlite3"


def ask(
    library: Path,
    citations: list[tuple[str, int]],
    question: str,
    state: GrounderState = GrounderState.GROUNDED,
) -> None:
    with Library(library) as opened:
        [found] = opened.list_classes()
        passages = {}
        for document in opened.list_documents(found.id):
            for page, stable in opened.page_passages(found.id)[document.id].items():
                passages[(document.filename, page)] = stable
        opened.save_exchange(
            found.id,
            Exchange(
                asked_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
                question=question,
                state=state,
                answer="An answer. " + " ".join(f"[S{n}]" for n in range(1, len(citations) + 1)),
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=tuple(
                    SavedCitation(f"S{n}", file, page, passages[(file, page)])
                    for n, (file, page) in enumerate(citations, start=1)
                ),
                answered_by=StandInGeneration.model_id,
            ),
            conversation=None,
        )


def passage_on(library: Path, filename: str, page: int) -> str:
    with Library(library) as opened:
        [found] = opened.list_classes()
        [document] = [d for d in opened.list_documents(found.id) if d.filename == filename]
        return opened.page_passages(found.id)[document.id][page]


def mapped(helper: Callable[..., Reply]) -> dict[str, object]:
    reply = helper("map", **{"class": "Hydrology"})
    assert reply["ok"] is True, reply["error"]
    found = reply["result"]
    assert isinstance(found, dict)
    return found


def linked(found: dict[str, object]) -> list[tuple[str, str, int]]:
    files, links = found["files"], found["links"]
    assert isinstance(files, list)
    assert isinstance(links, list)
    topics = [topic["id"] for each in files for topic in each["topics"]]
    return [
        (topics[source], topics[target], page)
        for source, target, page in zip(links[::3], links[1::3], links[2::3], strict=True)
    ]


def test_the_map_lists_files_in_course_order_with_topics_and_passages(
    helper: Callable[..., Reply], hydrology: Path
):
    found = mapped(helper)

    files = found["files"]
    assert isinstance(files, list)
    assert [(each["filename"], each["unit"], each["page_count"]) for each in files] == [
        ("1-infiltration.pdf", "page", 6),
        ("2-runoff-and-hydrographs.pdf", "page", 4),
    ]
    assert [
        [(t["id"], t["title"], t["first_page"], t["last_page"]) for t in each["topics"]]
        for each in files
    ] == [
        [
            ("1-infiltration.pdf#1", "Infiltration basics", 1, 3),
            ("1-infiltration.pdf#4", "Soil water storage", 4, 5),
            ("1-infiltration.pdf#6", "Summary", 6, 6),
        ],
        [
            ("2-runoff-and-hydrographs.pdf#1", "Opening pages", 1, 1),
            ("2-runoff-and-hydrographs.pdf#2", "Runoff generation", 2, 2),
            ("2-runoff-and-hydrographs.pdf#3", "Hydrographs", 3, 4),
        ],
    ]
    with sqlite3.connect(hydrology) as raw:
        expected = dict(
            raw.execute(
                "SELECT p.page_or_slide, p.stable_id FROM passages p"
                " JOIN documents d ON d.id = p.document_id"
                " WHERE d.filename = ? AND p.ordinal = 0",
                ("1-infiltration.pdf",),
            )
        )
    first_topic = files[0]["topics"][0]
    assert first_topic["pages"] == [
        {"page": number, "passage": expected[number]} for number in (1, 2, 3)
    ]
    assert found["class"] == "Hydrology"
    assert linked(found) == [("2-runoff-and-hydrographs.pdf#2", "1-infiltration.pdf#4", 2)]


def test_the_map_counts_pages_and_questions_from_saved_answers(
    helper: Callable[..., Reply], hydrology: Path
):
    before = mapped(helper)
    ask(hydrology, [("1-infiltration.pdf", 1), ("1-infiltration.pdf", 3)], "What is infiltration?")
    ask(hydrology, [("1-infiltration.pdf", 2)], "What is the Horton curve?")
    ask(hydrology, [("2-runoff-and-hydrographs.pdf", 3)], "What is a hydrograph?")

    found = mapped(helper)

    def progress(result: dict[str, object]) -> list[list[tuple[int, int]]]:
        files = result["files"]
        assert isinstance(files, list)
        return [[(t["pages_cited"], t["questions"]) for t in each["topics"]] for each in files]

    assert progress(before) == [[(0, 0)] * 3, [(0, 0)] * 3]
    assert progress(found) == [[(3, 2), (0, 0), (0, 0)], [(0, 0), (0, 0), (1, 1)]]


def test_the_map_counts_partly_answered_answers_but_not_unchecked_ones(
    helper: Callable[..., Reply], hydrology: Path
):
    ask(hydrology, [("1-infiltration.pdf", 1)], "What is infiltration?")
    ask(hydrology, [("1-infiltration.pdf", 6)], "What controls it?", GrounderState.PARTIAL)
    ask(
        hydrology,
        [("1-infiltration.pdf", 4), ("2-runoff-and-hydrographs.pdf", 3)],
        "What is field capacity?",
        GrounderState.INTEGRITY_FLAGGED,
    )

    files = mapped(helper)["files"]

    assert isinstance(files, list)
    assert [[(t["pages_cited"], t["questions"]) for t in each["topics"]] for each in files] == [
        [(1, 1), (0, 0), (1, 1)],
        [(0, 0), (0, 0), (0, 0)],
    ]


def test_the_map_reads_the_pages_again_only_when_the_files_of_the_class_change(
    helper: Callable[..., Reply], hydrology: Path, tmp_path: Path, monkeypatch
):
    """Reading 4,800 pages and looking for each topic in them took a second, after every answer."""
    read: list[str] = []
    pages = Library.document_pages

    def counted(library: Library, class_id: str, document_id: str):
        read.append(document_id)
        return pages(library, class_id, document_id)

    monkeypatch.setattr(Library, "document_pages", counted)

    def reads() -> int:
        read.clear()
        shown = mapped(helper)
        found = len(read)
        written: list[str] = []
        Helper(cli._place(str(hydrology)), StandInGeneration, written.append).handle(
            json.dumps({"id": 1, "op": "map", "class": "Hydrology"}).encode()
        )
        assert shown == json.loads(written[-1])["result"], "it says what a new helper says"
        return found

    def change(op: str, **fields: object) -> None:
        reply = helper(op, **{"class": "Hydrology"}, **fields)
        assert reply["ok"] is True, reply["error"]

    def document(filename: str) -> str:
        files = mapped(helper)["files"]
        assert isinstance(files, list)
        [found] = [each["document_id"] for each in files if each["filename"] == filename]
        return found

    assert [reads(), reads()] == [2, 0]
    ask(hydrology, [("1-infiltration.pdf", 1)], "What is infiltration?")
    assert reads() == 0

    change("import", files=[str(write_pdf(tmp_path / "3-soil.pdf", ["Soil water storage\nMore."]))])
    assert reads() == 3
    change("rename-file", file=document("3-soil.pdf"), name="3-ground.pdf")
    assert reads() == 3
    change("rename-file", file=document("3-ground.pdf"), name="0-ground.pdf")
    assert reads() == 3
    files = mapped(helper)["files"]
    assert isinstance(files, list)
    assert [(each["filename"], each["topics"][0]["title"]) for each in files] == [
        ("0-ground.pdf", "Soil water storage"),
        ("1-infiltration.pdf", "Infiltration basics"),
        ("2-runoff-and-hydrographs.pdf", "Opening pages"),
    ], "the files move with their topics"
    change("delete-file", file=document("0-ground.pdf"))
    assert reads() == 2

    assert helper("add-class", name="Botany")["ok"] is True
    assert helper("map", **{"class": "Botany"})["result"] == {
        "class": "Botany",
        "files": [],
        "links": [],
    }
    assert reads() == 2

    monkeypatch.setattr(Library, "page_passages", lambda *_: {})
    assert reads() == 2, "the passage behind each page is part of what is kept"


def test_two_maps_asked_for_at_once_keep_their_own_topics(
    helper: Callable[..., Reply], hydrology: Path, tmp_path: Path, monkeypatch
):
    """The helper can work on two at the same time, on two threads."""
    assert helper("add-class", name="Botany")["ok"] is True
    leaves = write_pdf(tmp_path / "leaves.pdf", ["Leaf structure\nStomata open in light."])
    assert helper("import", **{"class": "Botany"}, files=[str(leaves)])["ok"] is True
    alone = mapped(helper)
    passages = Library.page_passages

    class OtherMapMeanwhile(dict[str, dict[int, str]]):
        def __eq__(self, other: object) -> bool:
            same = dict(self) == other
            monkeypatch.setattr(Library, "page_passages", passages)
            botany = helper("map", **{"class": "Botany"})["result"]
            assert [each["filename"] for each in botany["files"]] == ["leaves.pdf"]
            return same

        __hash__ = None

    monkeypatch.setattr(
        Library, "page_passages", lambda *given: OtherMapMeanwhile(passages(*given))
    )
    assert mapped(helper) == alone


def test_a_file_without_words_added_again_is_not_shown_as_the_one_before(
    helper: Callable[..., Reply], hydrology: Path, tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(Library, "page_passages", lambda *_: {})

    def first_file() -> tuple[str, int]:
        files = mapped(helper)["files"]
        assert isinstance(files, list)
        return files[0]["document_id"], sum(len(topic["pages"]) for topic in files[0]["topics"])

    before, counted = first_file()
    assert counted == 6
    (tmp_path / "again").mkdir()
    shorter = write_pdf(tmp_path / "again" / "1-infiltration.pdf", INFILTRATION[:2])
    assert helper("delete-file", **{"class": "Hydrology"}, file=before)["ok"] is True
    assert helper("import", **{"class": "Hydrology"}, files=[str(shorter)])["ok"] is True
    assert first_file()[1] == 2


def test_a_class_with_no_files_has_an_empty_map_and_an_unknown_class_is_refused(
    helper: Callable[..., Reply],
):
    assert helper("add-class", name="Hydrology")["ok"] is True
    assert mapped(helper) == {"class": "Hydrology", "files": [], "links": []}
    refused = helper("map", **{"class": "Botany"})
    assert refused["ok"] is False
    assert "Botany" in str(refused["error"])


def thumbnails(helper: Callable[..., Reply], **fields: object) -> Reply:
    return helper("thumbnails", **{"class": "Hydrology"}, **fields)


@pytest.fixture
def namesakes(tmp_path: Path) -> tuple[str, str, str]:
    with Library(tmp_path / "map.sqlite3") as library:
        hydro = library.create_class("Hydrology")

        def save(name: str, text: str) -> str:
            page = ParsedUnit(file=name, page_or_slide=1, text=text)
            return library.save_document(hydro.id, name, text.encode(), 1, [page]).document.id

        first = save("Lecture.pdf", "Infiltration\nSee Aquifers for more.")
        second = save("Lecture.pdf", "Aquifers\nWater can be stored underground.")
        third = save(f"Lecture.pdf#{first}", "Hydrographs\nSee Infiltration for more.")
    return first, second, third


def test_legacy_namesakes_have_distinct_topic_ids_and_links_to_the_right_document(
    helper, namesakes
):
    first, second, third = namesakes
    found = mapped(helper)
    files = found["files"]
    assert isinstance(files, list)
    topics = {each["topics"][0]["title"]: each["topics"][0]["id"] for each in files}
    assert len(set(topics.values())) == 3
    assert topics["Hydrographs"] == f"Lecture.pdf#{first}#1"
    assert {each["topics"][0]["title"]: each["document_id"] for each in files} == {
        "Infiltration": first,
        "Aquifers": second,
        "Hydrographs": third,
    }
    assert linked(found) == [
        (topics["Infiltration"], topics["Aquifers"], 1),
        (topics["Hydrographs"], topics["Infiltration"], 1),
    ]


def test_legacy_namesakes_draw_the_selected_file_even_after_a_rename(
    helper, namesakes, tmp_path, monkeypatch
):
    first, second, _ = namesakes
    seen = []

    def draw(library, document_id, filename, page):
        seen.append((document_id, filename, page))

    monkeypatch.setattr(pictures, "ensure_page", draw)
    fields = {"file": "Lecture.pdf", "pages": [1]}
    for document_id in (first, second):
        assert thumbnails(helper, **fields, document_id=document_id)["ok"]
    with Library(tmp_path / "map.sqlite3") as library:
        [hydro] = library.list_classes()
        library.rename_document(hydro.id, second, "Wells.pdf")
    assert thumbnails(helper, **fields, document_id=second)["ok"]
    assert seen == [(first, "Lecture.pdf", 1), (second, "Lecture.pdf", 1), (second, "Wells.pdf", 1)]


def test_thumbnails_never_use_a_namesake_for_a_deleted_foreign_or_invalid_id(
    helper, namesakes, tmp_path
):
    first, _, _ = namesakes
    with Library(tmp_path / "map.sqlite3") as library:
        [hydro] = library.list_classes()
        library.delete_document(hydro.id, first)
        other = library.create_class("Geology")
        page = ParsedUnit(file="Lecture.pdf", page_or_slide=1, text="A different class.")
        foreign = library.save_document(other.id, page.file, b"other", 1, [page]).document
    for invalid in (first, foreign.id, None, False, " ", 12):
        reply = thumbnails(helper, file="Lecture.pdf", pages=[1], document_id=invalid)
        assert reply["ok"] is False


def test_thumbnails_are_small_webp_pictures_of_the_asked_pages(
    helper: Callable[..., Reply], hydrology: Path
):
    reply = thumbnails(helper, file="1-infiltration.pdf", pages=[2, 1])

    assert reply["ok"] is True, reply["error"]
    result = reply["result"]
    assert isinstance(result, dict)
    drawn = result["thumbnails"]
    assert isinstance(drawn, list)
    assert [each["page"] for each in drawn] == [2, 1]
    for each in drawn:
        picture = Image.open(io.BytesIO(base64.b64decode(each["data"])))
        assert picture.format == "WEBP"
        assert (picture.width, picture.height) == (each["width"], each["height"])
        assert each["width"] == 240
        assert each["height"] == 311  # a Letter page, 612 by 792 points


def test_a_page_that_cannot_be_drawn_is_left_out_and_the_rest_still_come(
    helper: Callable[..., Reply], hydrology: Path
):
    reply = thumbnails(helper, file="1-infiltration.pdf", pages=[1, 99])

    assert reply["ok"] is True
    result = reply["result"]
    assert isinstance(result, dict)
    assert [each["page"] for each in result["thumbnails"]] == [1]


def test_thumbnails_refuse_too_many_pages_and_an_unknown_file(
    helper: Callable[..., Reply], hydrology: Path
):
    too_many = thumbnails(helper, file="1-infiltration.pdf", pages=list(range(1, 26)))
    unknown = thumbnails(helper, file="nothing.pdf", pages=[1])
    most = thumbnails(helper, file="1-infiltration.pdf", pages=list(range(1, 7)) * 4)

    assert too_many["ok"] is False
    assert unknown["ok"] is False
    assert "That file is no longer in this class" in str(unknown["error"])
    assert most["ok"] is True


def test_a_long_page_with_several_passages_maps_to_its_first_passage(
    helper: Callable[..., Reply], tmp_path: Path
):
    lines = [
        f"Gauge {n} on the Tamar read {n % 5 + 1}.{n % 10} metres at dawn." for n in range(1, 51)
    ]
    write_pdf(tmp_path / "gauges.pdf", ["Gauge readings\n" + "\n".join(lines)])
    assert helper("add-class", name="Hydrology")["ok"] is True
    assert helper("import", **{"class": "Hydrology"}, files=[str(tmp_path / "gauges.pdf")])["ok"]

    found = mapped(helper)

    with Library(tmp_path / "map.sqlite3") as opened:
        [hydro] = opened.list_classes()
        [document] = opened.list_documents(hydro.id)
        with opened._connection as connection:
            rows = connection.execute(
                "SELECT stable_id FROM passages WHERE document_id = ? ORDER BY ordinal",
                (document.id,),
            ).fetchall()
    assert len(rows) > 1
    files = found["files"]
    assert isinstance(files, list)
    assert files[0]["topics"][0]["pages"] == [{"page": 1, "passage": rows[0][0]}]


def test_a_raised_or_circled_digit_in_a_file_name_does_not_stop_the_sorting():
    names = ["Lecture 10.pdf", "①2.pdf", "10²3.pdf", "Lecture 2.pdf"]

    assert sorted(names, key=course_map.natural_key) == [
        "10²3.pdf",
        "Lecture 2.pdf",
        "Lecture 10.pdf",
        "①2.pdf",
    ]


def test_numbered_files_come_in_natural_order_not_text_order(
    helper: Callable[..., Reply], tmp_path: Path
):
    assert helper("add-class", name="Hydrology")["ok"] is True
    names = ["Lecture 10.pdf", "Lecture 2.pdf", "Lecture 1.pdf"]
    files = [str(write_pdf(tmp_path / name, [f"{name[:-4]} topic\nBody text."])) for name in names]
    assert helper("import", **{"class": "Hydrology"}, files=files)["ok"] is True

    found = mapped(helper)

    files_out = found["files"]
    assert isinstance(files_out, list)
    assert [each["filename"] for each in files_out] == [
        "Lecture 1.pdf",
        "Lecture 2.pdf",
        "Lecture 10.pdf",
    ]


def test_a_new_version_under_the_same_name_has_its_own_name_pages_and_topics(
    helper: Callable[..., Reply], tmp_path: Path
):
    versions = {"last year": INFILTRATION[:2], "this year": RUNOFF[:3]}
    assert helper("add-class", name="Hydrology")["ok"] is True
    for folder, texts in versions.items():
        (tmp_path / folder).mkdir()
        file = str(write_pdf(tmp_path / folder / "Lecture 5.pdf", texts))
        assert helper("import", **{"class": "Hydrology"}, files=[file])["ok"] is True

    files = mapped(helper)["files"]

    assert isinstance(files, list)
    assert {each["filename"]: each["page_count"] for each in files} == {
        "Lecture 5.pdf": 2,
        "Lecture 5 (2).pdf": 3,
    }
    topics = [topic["id"] for each in files for topic in each["topics"]]
    assert len(set(topics)) == len(topics)
    for each in files:
        reply = thumbnails(helper, file=each["filename"], pages=[1, 2, 3])
        result = reply["result"]
        assert isinstance(result, dict)
        drawn = [picture["page"] for picture in result["thumbnails"]]
        assert drawn == list(range(1, each["page_count"] + 1))


def test_a_whole_page_picture_comes_with_no_marks_for_any_page_of_the_file(
    helper: Callable[..., Reply], hydrology: Path
):
    cited = passage_on(hydrology, "1-infiltration.pdf", 1)
    reply = helper("page-picture", **{"class": "Hydrology"}, passage=cited, page=2)

    assert reply["ok"] is True, reply["error"]
    result = reply["result"]
    assert isinstance(result, dict)
    assert result["page_or_slide"] == 2
    picture = result["picture"]
    assert picture["marks"] == []
    drawn = Image.open(io.BytesIO(base64.b64decode(picture["data"])))
    assert drawn.format == "WEBP"
    assert (drawn.width, drawn.height) == (picture["width"], picture["height"])
    assert drawn.width == 1000


def test_a_page_picture_for_a_page_the_file_lacks_is_refused_calmly(
    helper: Callable[..., Reply], hydrology: Path
):
    cited = passage_on(hydrology, "1-infiltration.pdf", 1)
    reply = helper("page-picture", **{"class": "Hydrology"}, passage=cited, page=99)

    assert reply["ok"] is False
    assert reply["error"] == "That page could not be drawn."


def test_open_in_preview_hands_over_a_read_only_copy_of_the_whole_original_pdf(
    helper: Callable[..., Reply], hydrology: Path, opened: list[Opened]
):
    cited = passage_on(hydrology, "1-infiltration.pdf", 1)
    reply = helper("preview", **{"class": "Hydrology"}, passage=cited, page=3)

    assert reply["ok"] is True, reply["error"]
    assert [(each.name, each.in_preview, each.writable) for each in opened] == [
        ("1-infiltration.pdf", True, False)
    ]
    assert opened[0].data == (hydrology.parent / "1-infiltration.pdf").read_bytes()
    [copy] = hydrology.parent.glob("fathom-preview-*/1-infiltration.pdf")
    assert stat.S_IMODE(copy.stat().st_mode) == 0o400
    assert copy.read_bytes() == opened[0].data


def test_starting_clears_only_preview_copies_that_are_ones_own_and_over_a_day_old(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    hours = {
        "fathom-preview-old_copy": 25,
        "fathom-preview-new_copy": 23,
        "fathom-preview-designs2026": 48,
        "fathom-preview-shared00": 48,
        "elsewhere": 48,
    }
    for name in hours:
        (tmp_path / name).mkdir(mode=0o700)
        (tmp_path / name / "notes.pdf").write_bytes(b"%PDF")
        (tmp_path / name / "notes.pdf").chmod(0o400)
    (tmp_path / "fathom-preview-shared00").chmod(0o755)
    (tmp_path / "fathom-preview-linked00").symlink_to(tmp_path / "elsewhere")
    (tmp_path / "fathom-preview-one_file").write_bytes(b"%PDF")
    (tmp_path / "fathom-preview-one_file").chmod(0o700)
    names = {each.name for each in tmp_path.iterdir()}
    for name in names:
        then = time.time() - hours.get(name, 48) * 60 * 60
        os.utime(tmp_path / name, (then, then), follow_symlinks=False)

    Helper(cli._place(str(tmp_path / "x.sqlite3")), StandInGeneration, print).serve(io.BytesIO())

    assert {each.name for each in tmp_path.iterdir()} == names - {"fathom-preview-old_copy"}
    assert (tmp_path / "elsewhere" / "notes.pdf").exists()


def test_preview_copies_of_another_account_are_left_and_a_missing_folder_stops_nothing(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    copy = previews.new_folder()
    os.utime(copy, (0, 0))
    with monkeypatch.context() as someone_else:
        someone_else.setattr(os, "getuid", lambda: copy.stat().st_uid + 1)
        previews.clear_old()
    assert copy.exists()

    previews.clear_old()
    assert not copy.exists()

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "gone"))
    previews.clear_old()


def test_an_interrupted_preview_write_removes_the_partial_copy_and_keeps_the_original(
    helper: Callable[..., Reply], hydrology: Path, opened: list[Opened], monkeypatch
):
    original = hydrology.parent / "1-infiltration.pdf"
    expected = original.read_bytes()
    cited = passage_on(hydrology, original.name, 1)
    write = Path.write_bytes

    def interrupted(path: Path, data: bytes) -> int:
        if not path.parent.name.startswith("fathom-preview-"):
            return write(path, data)
        write(path, data[:10])
        raise OSError(f"No space left for {path}")

    with monkeypatch.context() as disk:
        disk.setattr(Path, "write_bytes", interrupted)
        reply = helper("preview", **{"class": "Hydrology"}, passage=cited, page=1)

    assert not list(hydrology.parent.glob("fathom-preview-*"))
    assert (reply["ok"], reply["error"]) == (False, "The file could not be opened in Preview.")
    assert opened == []
    assert original.read_bytes() == expected
    assert helper("preview", **{"class": "Hydrology"}, passage=cited, page=1)["ok"]
    assert opened[0].data == expected


def test_open_in_preview_for_a_passage_not_in_the_class_is_refused(
    helper: Callable[..., Reply], hydrology: Path, opened: list[Opened]
):
    reply = helper("preview", **{"class": "Hydrology"}, passage="nope", page=1)

    assert reply["ok"] is False
    assert reply["error"] == "That passage is not in this class; it may have been deleted."
    assert opened == []


def shows_the_file(
    helper: Callable[..., Reply], opened: list[Opened], class_name: str, passage: str, file: Path
) -> None:
    here = {"class": class_name, "passage": passage}
    source = helper("source", **here)["result"]
    assert isinstance(source, dict)
    drawn = helper("page-picture", **here, page=source["page_or_slide"])
    preview = helper("preview", **here, page=1)

    assert drawn["ok"] is True, drawn["error"]
    assert isinstance(drawn["result"], dict)
    assert drawn["result"]["picture"]["data"] == source["picture"]["data"]
    assert preview["ok"] is True, preview["error"]
    assert (opened[-1].name, opened[-1].data) == (source["file"], file.read_bytes())


def test_page_pictures_and_preview_come_from_the_cited_file_when_two_share_its_name(
    helper: Callable[..., Reply], tmp_path: Path, opened: list[Opened]
):
    assert helper("add-class", name="Hydrology")["ok"] is True
    cited: list[tuple[str, Path]] = []
    with Library(tmp_path / "map.sqlite3") as library:
        [hydro] = library.list_classes()
        for name, texts in [("old", INFILTRATION[:2]), ("new", INFILTRATION[3:])]:
            file = write_pdf(tmp_path / f"{name}.pdf", texts)
            units = [ParsedUnit(text, "syllabus.pdf", n) for n, text in enumerate(texts, 1)]
            saved = library.save_document(
                hydro.id, "syllabus.pdf", file.read_bytes(), len(texts), units
            ).document
            cited.append((library.page_passages(hydro.id)[saved.id][1], file))

    for passage, file in cited:
        shows_the_file(helper, opened, "Hydrology", passage, file)
    newest, _ = cited[1]
    last = helper("page-picture", **{"class": "Hydrology"}, passage=newest, page=3)
    assert last["ok"] is True, last["error"]


def test_a_moved_chat_still_opens_its_source_without_crediting_a_same_named_file(
    helper: Callable[..., Reply], hydrology: Path, tmp_path: Path, opened: list[Opened]
):
    ask(hydrology, [("1-infiltration.pdf", 2)], "How does capacity decay?")
    cited = passage_on(hydrology, "1-infiltration.pdf", 2)
    assert helper("add-class", name="Geology")["ok"] is True
    assert helper("move-conversation", **{"class": "Hydrology"}, number=1, to="Geology")["ok"]

    shows_the_file(helper, opened, "Geology", cited, tmp_path / "1-infiltration.pdf")

    (tmp_path / "geology").mkdir()
    own = write_pdf(tmp_path / "geology" / "1-infiltration.pdf", RUNOFF)
    assert helper("import", **{"class": "Geology"}, files=[str(own)])["ok"] is True
    shows_the_file(helper, opened, "Geology", cited, tmp_path / "1-infiltration.pdf")

    with Library(hydrology) as library:
        geology = next(each for each in library.list_classes() if each.name == "Geology")
        assert library.cited_page_counts(library.document_covers())[geology.id] == 0
        documents = library.list_documents(geology.id)
        assert library.cited_document_pages(geology.id, documents) == set()


def test_the_mac_opener_that_exits_with_a_failure_is_reported_so_the_reader_can_say_so(
    tmp_path: Path, monkeypatch
):
    import subprocess

    from gct.library import helper as helper_module

    ran: list[list[str]] = []

    options: list[dict[str, object]] = []

    def failing(command: list[str], **kwargs: object) -> subprocess.CompletedProcess[bytes]:
        ran.append(command)
        options.append(kwargs)
        return subprocess.CompletedProcess(command, 1)

    monkeypatch.setattr(helper_module.subprocess, "run", failing)

    with pytest.raises(OSError):
        helper_module._open_on_the_mac(tmp_path / "a.pdf", True)

    assert ran == [["/usr/bin/open", "-a", "Preview", str(tmp_path / "a.pdf")]]
    assert options[0]["stdin"] == subprocess.DEVNULL
    assert options[0]["stdout"] == subprocess.DEVNULL


def test_a_file_the_mac_will_not_open_is_reported_and_only_a_pdf_is_said_to_need_preview(
    helper: Callable[..., Reply], tmp_path: Path
):
    from pptx import Presentation

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    slide.shapes.add_textbox(0, 0, 3000000, 500000).text_frame.text = "Aquifers"
    slides = tmp_path / "refused-slides.pptx"
    deck.save(str(slides))
    notes = write_pdf(tmp_path / "refused-notes.pdf", INFILTRATION)
    assert helper("add-class", name="Hydrology")["ok"] is True
    assert helper("import", **{"class": "Hydrology"}, files=[str(slides), str(notes)])["ok"]

    library = tmp_path / "map.sqlite3"
    deck_cited = passage_on(library, "refused-slides.pptx", 1)
    pdf_cited = passage_on(library, "refused-notes.pdf", 1)
    deck_reply = helper("preview", **{"class": "Hydrology"}, passage=deck_cited, page=1)
    pdf_reply = helper("preview", **{"class": "Hydrology"}, passage=pdf_cited, page=1)

    assert (deck_reply["ok"], deck_reply["error"]) == (False, "The file could not be opened.")
    assert (pdf_reply["ok"], pdf_reply["error"]) == (
        False,
        "The file could not be opened in Preview.",
    )
    assert not list(tmp_path.glob("fathom-preview-*"))
