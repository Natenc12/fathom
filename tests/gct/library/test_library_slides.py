"""Ruling 5 (vision line 4, #419): a slide's own text is one whole passage, and its speaker notes
are a passage of their own, labelled as notes.

The deck is made up: a short title slide, a slide with notes, a slide too long for one 250-word
passage, a long slide with notes, a short summary and a picture slide that has only notes. It is
written as a real PowerPoint file and read by the tutor's own reader. Libraries from before
version 11 are made by importing it today and putting back the passages that version saved:
every slide's stored text, notes included, cut into 250-word passages overlapping by 40.
"""

from __future__ import annotations

import hashlib
import io
import itertools
import json
import shutil
import sqlite3
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest
from old_library import undo_version_13
from pptx import Presentation
from pptx.util import Inches

import gct.library.cli as cli
import gct.library.store
from gct.grounder.answer import GrounderState
from gct.ingest.chunk import chunk_units
from gct.ingest.parse import ParsedUnit
from gct.library import Exchange, Library, SavedCitation, UpgradeError, schema
from gct.library.helper import Helper
from gct.providers.standin import StandInGeneration
from gct.search import model
from gct.search.combined import find
from gct.search.passages import class_passages

TITLE = ["Lecture 07 Groundwater", "Hydrology 210, spring term"]
AQUIFERS = [
    "Aquifers",
    "An aquifer is rock or sediment that holds water and lets it move.",
    "A confined aquifer sits between two layers that water cannot pass.",
    "An unconfined aquifer is open to the surface through the soil above it.",
]
AQUIFER_NOTES = (
    "Ask the class which kind of aquifer the town of Edrin draws from. It is the unconfined one "
    "under the river terrace, which is why its wells fall quickly in a dry summer. The confined "
    "aquifer lies deeper, under the Marl clay, and the county keeps it in reserve for drought "
    "years. Point out on the map that the clay thins towards the north, where the two aquifers "
    "almost meet."
)
RECHARGE_SENTENCES = [
    "Recharge is the water that crosses the water table and joins the aquifer.",
    "Most recharge in the valley arrives in late winter, when the soil is already wet.",
    "Rain on dry summer soil is mostly held near the surface and returned by plants.",
    "Sandy soils pass water downward faster than clay soils of the same thickness.",
    "A perched water table forms where a thin clay lens holds water above the main aquifer.",
    "Streams that lose water through their beds add recharge along their whole length.",
    "Irrigation returns can raise the water table under farmed land by several metres.",
    "Paved ground sends rain to drains, so cities often recharge less than fields.",
    "Infiltration basins hold storm water long enough for it to soak into the ground.",
    "The chloride method compares salt in rain with salt in the soil water below roots.",
    "A rise in a well after rain shows recharge only if the well is open to the aquifer.",
    "Lysimeters weigh a block of soil to measure the water that drains through it.",
    "Tracer tests add a harmless dye and time its arrival in a downstream well.",
    "Recharge estimates from different methods often differ by a factor of two.",
    "Long records smooth out the wet and dry years that skew a short study.",
    "Snowmelt gives slow, steady recharge where the ground beneath stays unfrozen.",
    "Frozen ground sheds meltwater to streams instead of letting it soak in.",
    "Forest litter slows runoff and gives rain more time to infiltrate.",
    "Overgrazed slopes form a crust that turns most rain into surface runoff.",
    "Karst limestone takes recharge through open fissures within hours of a storm.",
    "Fractured granite stores little water but can carry it quickly along joints.",
    "Recharge areas are protected because spills there reach drinking water first.",
    "Maps of recharge areas guide where new houses and fuel stores may be built.",
    "Pumping more than the recharge lowers the water table year after year.",
    "Safe yield is an old idea that ignores the streams fed by the same aquifer.",
    "Base flow falls when pumping intercepts water that would have reached a river.",
    "The county now limits new wells near the river during dry summers.",
]
WELL_SENTENCES = [
    "Wells",
    "A well is screened where it meets the aquifer it is meant to draw from.",
    "The screen keeps sand out while letting water flow freely into the casing.",
    "A cone of depression forms around a pumping well as the water table falls.",
    "Two wells close together share one widened cone and each yields less.",
    "Drawdown is the drop in water level caused by pumping at a steady rate.",
    "A pumping test measures drawdown over time to estimate how fast water moves.",
    "Transmissivity says how much water the full thickness of the aquifer can pass.",
    "Storativity says how much water the aquifer releases as its head falls.",
    "Old farm wells were often dug by hand and lined with stone or brick.",
    "Shallow dug wells fail first when the water table drops in a dry summer.",
    "Drilled wells reach deeper water and are sealed at the top against runoff.",
    "A sanitary seal stops surface water running down the outside of the casing.",
    "Abandoned wells must be filled with grout so they do not carry pollution down.",
    "Artesian wells flow without a pump because the confined water is under pressure.",
    "The Marl clay keeps the deep aquifer under pressure across most of the county.",
    "Water levels in monitoring wells are read by hand or by a logger every hour.",
    "A logger record shows daily swings where nearby wells pump only in the day.",
    "Wells near the coast can draw in salt water if they are pumped too hard.",
]
WELL_NOTES = (
    "Bring the logger chart from the Edrin terrace well. The daily swing is the dairy pumping "
    "each morning and evening, and the slow fall across August is the dry summer. Ask which "
    "line on the chart is the confined aquifer: it barely moves, because the Marl clay "
    "separates it from the shallow pumping. Then show the September record, where the first "
    "autumn rain lifts the shallow well within a day but the deep well not at all. Finish by "
    "asking what a new irrigation well on the terrace would do to the town wells nearby, and "
    "let the class work out that the cones of depression would meet and both would yield less."
)
SUMMARY = ["Summary", "Recharge, storage and discharge balance over a year."]
MAP_NOTES = (
    "This slide is the county map. Trace the river terrace with the pointer and show where the "
    "Marl clay ends to the north."
)
DECK = "Lecture 07 Groundwater.pptx"
SLIDES: list[tuple[list[str], str]] = [
    (TITLE, ""),
    (AQUIFERS, AQUIFER_NOTES),
    (["Recharge", *RECHARGE_SENTENCES], ""),
    (WELL_SENTENCES, WELL_NOTES),
    (SUMMARY, ""),
    ([], MAP_NOTES),
]
DUE = date(2027, 1, 4)
STREAK = 3
OLD_SIZE, OLD_OVERLAP = 250, 40


def words(lines: Sequence[str]) -> list[str]:
    return " ".join(lines).split()


def write_deck(path: Path) -> Path:
    deck = Presentation()
    for lines, notes in SLIDES:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        if lines:
            box = slide.shapes.add_textbox(Inches(0.5), Inches(0.5), Inches(9), Inches(6))
            box.text_frame.text = "\n".join(lines)
        if notes:
            slide.notes_slide.notes_text_frame.text = notes
    deck.save(str(path))
    return path


def helper_for(library: Path) -> Callable[..., dict[str, object]]:
    written: list[str] = []
    helper = Helper(cli._place(str(library)), StandInGeneration, written.append)
    numbers = itertools.count(1)

    def request(op: str, **fields: object) -> dict[str, object]:
        helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        reply = json.loads(written[-1])
        assert reply["ok"] is True, reply["error"]
        found = reply["result"]
        assert isinstance(found, dict)
        return found

    return request


@pytest.fixture(autouse=True)
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    return home


@pytest.fixture
def deck(tmp_path: Path) -> Path:
    return write_deck(tmp_path / DECK)


@pytest.fixture
def imported(tmp_path: Path, deck: Path) -> Path:
    """A library at today's version with the deck imported into Hydrology."""
    path = tmp_path / "course.sqlite3"
    request = helper_for(path)
    request("add-class", name="Hydrology")
    request("import", **{"class": "Hydrology"}, files=[str(deck)])
    return path


def hydrology(library: Library) -> str:
    [found] = [each for each in library.list_classes() if each.name == "Hydrology"]
    return found.id


def rows(path: Path, sql: str, *values: object) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql, values).fetchall()
    finally:
        connection.close()


def slide_passages(path: Path, slide: int) -> list[tuple[str, str, bool, bool]]:
    """(id, text, marked as notes, marked earlier) for one slide's passages, in stored order."""
    return [
        (str(stable_id), str(text), bool(notes), bool(earlier))
        for stable_id, text, notes, earlier in rows(
            path,
            "SELECT stable_id, text, "
            "id IN (SELECT passage_id FROM notes_passages), "
            "id IN (SELECT passage_id FROM earlier_passages) "
            "FROM passages WHERE page_or_slide = ? ORDER BY ordinal",
            slide,
        )
    ]


def old_id(class_id: str, sha256: str, page: int, ordinal: int, text: str) -> str:
    """The id every version gives a passage: the class, the file, the page, its place, its text."""
    identity = json.dumps([class_id, sha256, page, ordinal, text], ensure_ascii=True)
    return hashlib.sha256(identity.encode("ascii")).hexdigest()


def rewind(path: Path, version: int) -> None:
    """Make the library what version 9 or 10 saved for the same file: the old cut, no marks."""
    undo_version_13(path)
    connection = sqlite3.connect(path, isolation_level=None)
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        connection.execute("BEGIN")
        for document_id, class_id, sha256, filename in connection.execute(
            "SELECT id, class_id, sha256, filename FROM documents"
        ).fetchall():
            connection.execute("DELETE FROM passages WHERE document_id = ?", (document_id,))
            for page, text in connection.execute(
                "SELECT page_or_slide, text FROM pages WHERE document_id = ?", (document_id,)
            ).fetchall():
                unit = ParsedUnit(text, filename, page)
                cut = chunk_units([unit], size=OLD_SIZE, overlap=OLD_OVERLAP)
                for ordinal, chunk in enumerate(cut):
                    on_one_line = " ".join(chunk.text.split())
                    connection.execute(
                        "INSERT INTO passages (stable_id, document_id, page_or_slide, ordinal, "
                        "text, search_text) VALUES (?, ?, ?, ?, ?, ?)",
                        (
                            old_id(class_id, sha256, page, ordinal, on_one_line),
                            document_id,
                            page,
                            ordinal,
                            on_one_line,
                            on_one_line,
                        ),
                    )
        connection.execute("DROP TRIGGER made_up_cites_nothing")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        if version < 10:
            connection.execute("DROP TABLE message_files")
        connection.execute(f"PRAGMA user_version = {version}")
        connection.execute("COMMIT")
    finally:
        connection.close()


def old_library(imported: Path, version: int) -> tuple[str, str]:
    """The deck as version 9 or 10 saved it, with a chat citing the second, mixed passage of the
    long slide with notes, and a review card on the mixed passage of the aquifer slide.

    Returns the two passage ids."""
    rewind(imported, version)
    [(cited,)] = rows(
        imported, "SELECT stable_id FROM passages WHERE page_or_slide = 4 AND ordinal = 1"
    )
    [(carded, carded_row)] = rows(
        imported, "SELECT stable_id, id FROM passages WHERE page_or_slide = 2"
    )
    [(class_id,)] = rows(imported, "SELECT id FROM classes")
    connection = sqlite3.connect(imported, isolation_level=None)
    try:
        connection.execute(
            "INSERT INTO review_questions (class_id, passage_id, question, reference, written_by, "
            "source, created_on, due_on, streak) VALUES (?, ?, ?, ?, ?, 'pages', ?, ?, ?)",
            (
                class_id,
                carded_row,
                "Which aquifer does the town of Edrin draw from?",
                "the unconfined one under the river terrace",
                StandInGeneration.model_id,
                "2026-12-01",
                DUE.isoformat(),
                STREAK,
            ),
        )
        connection.execute(
            "INSERT INTO conversations (class_id, number) VALUES (?, 1)", (class_id,)
        )
        connection.execute(
            "INSERT INTO messages (conversation_id, position, asked_at, question, state, answer, "
            "nothing_matched, gaps, unchecked_because, answered_by) VALUES (1, 1, "
            "'2026-12-01T09:00:00+00:00', 'Why does the deep well not rise after rain?', "
            "'GROUNDED', 'The Marl clay separates it from the shallow pumping. [S1]', 0, '[]', "
            "'[]', ?)",
            (StandInGeneration.model_id,),
        )
        connection.execute(
            "INSERT INTO citations (message_id, ordinal, label, file, page_or_slide, passage_id) "
            "VALUES (1, 1, 'S1', ?, 4, ?)",
            (DECK, cited),
        )
    finally:
        connection.close()
    return str(cited), str(carded)


class Counting:
    """A stand-in search model: each word adds to one of its numbers."""

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in text.lower().split():
                result[row, hashlib.sha256(word.encode()).digest()[0]] += 1.0
            result[row] /= max(float(np.linalg.norm(result[row])), 1e-12)
        return result


def missing() -> Counting:
    raise model.ModelMissingError("The search model is not at /nowhere.")


LOADERS = pytest.mark.parametrize(
    "load_model", [missing, Counting], ids=["keyword fallback", "with a model"]
)


def test_a_long_slide_stays_one_passage_with_every_word(imported: Path):
    """Ruling 5: a slide's own text is always one whole passage, however long."""
    long_slide = slide_passages(imported, 3)

    assert len(words(["Recharge", *RECHARGE_SENTENCES])) > OLD_SIZE
    assert [text.split() for _, text, _, _ in long_slide] == [
        words(["Recharge", *RECHARGE_SENTENCES])
    ]
    assert [(notes, earlier) for _, _, notes, earlier in long_slide] == [(False, False)]


def test_speaker_notes_are_their_own_passage_marked_as_notes(imported: Path):
    """Ruling 5: notes are a passage of their own, starting with their heading so Claude reads
    them as notes, and marked as notes; a slide with only notes has only that passage."""
    aquifers = slide_passages(imported, 2)
    wells = slide_passages(imported, 4)
    map_slide = slide_passages(imported, 6)

    assert [(text, notes) for _, text, notes, _ in aquifers] == [
        ("\n".join(AQUIFERS), False),
        (f"Speaker notes:\n{AQUIFER_NOTES}", True),
    ]
    assert [(text, notes) for _, text, notes, _ in wells] == [
        ("\n".join(WELL_SENTENCES), False),
        (f"Speaker notes:\n{WELL_NOTES}", True),
    ]
    assert [(text, notes) for _, text, notes, _ in map_slide] == [
        (f"Speaker notes:\n{MAP_NOTES}", True)
    ]


def test_the_stored_slide_text_still_holds_the_notes_under_their_heading(imported: Path):
    """Ruling 5 changes the passages, not the words stored for each slide at import."""
    assert rows(imported, "SELECT text FROM pages WHERE page_or_slide = 2") == [
        ("\n".join(AQUIFERS) + "\n\nSpeaker notes:\n" + AQUIFER_NOTES,)
    ]
    assert rows(imported, "SELECT text FROM pages WHERE page_or_slide = 6") == [
        ("Speaker notes:\n" + MAP_NOTES,)
    ]


def test_answers_saved_chats_and_the_source_say_slide_text_or_notes(imported: Path):
    """Ruling 5: a cited passage says whether it is the slide's text or its notes, and opened
    notes are marked from the first word after their heading."""
    request = helper_for(imported)
    asked = request(
        "ask", **{"class": "Hydrology"}, question="Which aquifer does the town of Edrin draw from?"
    )
    shown = request("show", **{"class": "Hydrology"}, number=1)
    citations = asked["citations"]
    assert isinstance(citations, list)
    exchanges = shown["exchanges"]
    assert isinstance(exchanges, list)
    marked_as = {
        stable_id: "notes" if notes else "slide"
        for slide in range(1, 7)
        for stable_id, _, notes, _ in slide_passages(imported, slide)
    }
    [notes_id] = [each[0] for each in slide_passages(imported, 2) if each[2]]
    [slide_id] = [each[0] for each in slide_passages(imported, 2) if not each[2]]
    notes = request("source", **{"class": "Hydrology"}, passage=notes_id)
    slide = request("source", **{"class": "Hydrology"}, passage=slide_id)

    assert notes_id in [each["passage_id"] for each in citations]
    assert [each["part"] for each in citations] == [
        marked_as[each["passage_id"]] for each in citations
    ]
    assert [each["citations"] for each in exchanges] == [citations]
    assert (notes["part"], notes["page_or_slide"]) == ("notes", 2)
    assert notes["before"] == "\n".join(AQUIFERS) + "\n\nSpeaker notes:\n"
    assert notes["marked"] == AQUIFER_NOTES
    assert notes["after"] == ""
    assert (slide["part"], slide["before"], slide["marked"]) == ("slide", "", "\n".join(AQUIFERS))
    assert slide["after"] == "\n\nSpeaker notes:\n" + AQUIFER_NOTES


def test_review_keeps_the_slide_and_its_notes_distinct_through_grading(imported: Path):
    request = helper_for(imported)
    scope = {"class": "Hydrology", "file": DECK, "first_page": 4, "last_page": 4}
    cards = request("review-start", **scope)["questions"]
    assert isinstance(cards, list)
    [slide] = cards
    notes = request("review-more", **scope)["question"]
    assert isinstance(notes, dict)
    assert [(card["page_or_slide"], card["part"]) for card in (slide, notes)] == [
        (4, "slide"),
        (4, "notes"),
    ]
    assert slide["passage_id"] != notes["passage_id"]
    for card in (slide, notes):
        checked = request(
            "review-check", **{"class": "Hydrology"}, question=card["id"], answer=None
        )
        assert (checked["part"], checked["passage_id"]) == (card["part"], card["passage_id"])


@pytest.mark.parametrize("version", [9, 10])
def test_an_older_library_upgrades_with_a_copy_and_keeps_its_chats_and_review_cards(
    imported: Path, version: int
):
    """Ruling 5: the library update re-cuts every deck, keeps a copy first, and keeps every saved
    citation and review card working."""
    cited, carded = old_library(imported, version)
    stored = rows(imported, "SELECT text FROM pages WHERE page_or_slide = 4")[0][0]
    assert isinstance(stored, str)
    before = imported.read_bytes()
    old_ids = {each for (each,) in rows(imported, "SELECT stable_id FROM passages")}

    with Library(imported) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (
            version,
            schema.VERSION,
        )
        copy = library.upgraded.copy
        assert library.check() == []
        [card] = library.due_review_questions(hydrology(library), DUE, 10)

    assert copy.read_bytes() == before
    assert rows(imported, "PRAGMA user_version") == [(schema.VERSION,)]
    assert old_ids <= {each for (each,) in rows(imported, "SELECT stable_id FROM passages")}
    request = helper_for(imported)
    exchanges = request("show", **{"class": "Hydrology"}, number=1)["exchanges"]
    assert isinstance(exchanges, list)
    opened = request("source", **{"class": "Hydrology"}, passage=cited)
    stride = OLD_SIZE - OLD_OVERLAP
    assert [[(c["passage_id"], c["part"]) for c in each["citations"]] for each in exchanges] == [
        [(cited, None)]
    ]
    assert opened["part"] is None
    assert str(opened["before"]).split() == stored.split()[:stride]
    assert str(opened["marked"]).split() == stored.split()[stride:]
    assert opened["after"] == ""
    assert (card.passage_id, card.due_on, card.streak) == (carded, DUE, STREAK)
    assert card.part is None
    reviewed = request("source", **{"class": "Hydrology"}, passage=carded)
    assert str(reviewed["marked"]).split() == words(AQUIFERS) + ["Speaker", "notes:"] + (
        AQUIFER_NOTES.split()
    )


def test_unchanged_slides_keep_their_passages_and_changed_ones_keep_the_old_as_earlier(
    imported: Path,
):
    """Ruling 5: a slide whose passage comes out the same keeps it, id and all; a changed slide
    gets new passages and keeps its old ones, marked earlier."""
    old_library(imported, 10)
    before = {
        slide: rows(
            imported,
            "SELECT stable_id, text FROM passages WHERE page_or_slide = ? ORDER BY ordinal",
            slide,
        )
        for slide in range(1, 7)
    }

    Library(imported).close()

    after = {
        slide: [
            (stable_id, " ".join(text.split()), notes, earlier)
            for stable_id, text, notes, earlier in slide_passages(imported, slide)
        ]
        for slide in range(1, 7)
    }
    assert [len(before[slide]) for slide in range(1, 7)] == [1, 1, 2, 2, 1, 1]
    for unchanged in (1, 5):
        assert after[unchanged] == [(*before[unchanged][0], False, False)]
    for changed in (2, 3, 4, 6):
        kept, new = after[changed][: len(before[changed])], after[changed][len(before[changed]) :]
        assert [(stable_id, text) for stable_id, text, _, _ in kept] == before[changed]
        assert [earlier for _, _, _, earlier in kept] == [True] * len(kept)
        assert new and [earlier for _, _, _, earlier in new] == [False] * len(new)


def test_every_passage_of_an_upgraded_deck_shows_the_lines_of_its_slide(imported: Path):
    """An earlier passage, which a chat may still cite, gets the slide's lines like a new one."""
    old_library(imported, 10)
    Library(imported).close()

    aquifers = [(text, earlier) for _, text, _, earlier in slide_passages(imported, 2)]
    [(first, _), (second, _), *_] = [
        (text, earlier) for _, text, _, earlier in slide_passages(imported, 4) if earlier
    ]

    assert aquifers == [
        ("\n".join([*AQUIFERS, "Speaker notes:", AQUIFER_NOTES]), True),
        ("\n".join(AQUIFERS), False),
        (f"Speaker notes:\n{AQUIFER_NOTES}", False),
    ]
    assert first.startswith("\n".join(WELL_SENTENCES[:3]))
    assert "\nSpeaker notes:\nBring the logger chart" in second


def test_a_recut_deck_has_the_current_passages_a_fresh_import_gives(
    imported: Path, deck: Path, tmp_path: Path
):
    """Ruling 5: the update cuts a deck exactly as importing the same file today would."""
    old_library(imported, 10)
    with Library(imported) as library:
        class_id = hydrology(library)
        recut = [
            (each.stable_id, each.text)
            for each in class_passages(library, class_id, model=None, dimensions=0)
        ]
    again = tmp_path / "again.sqlite3"
    shutil.copy(imported, again)
    request = helper_for(again)
    request(
        "delete-file", **{"class": "Hydrology"}, file=rows(again, "SELECT id FROM documents")[0][0]
    )
    request("import", **{"class": "Hydrology"}, files=[str(deck)])
    with Library(again) as library:
        fresh = [
            (each.stable_id, each.text)
            for each in class_passages(library, class_id, model=None, dimensions=0)
        ]

    assert len(recut) == 8
    assert recut == fresh


@LOADERS
def test_search_never_returns_an_earlier_passage(imported: Path, load_model):
    """Ruling 5: earlier passages stay for old chats and review cards, out of search."""
    old_library(imported, 10)
    earlier: set[str] = set()
    found: set[str] = set()
    with Library(imported) as library:
        class_id = hydrology(library)
        earlier = {
            str(each)
            for (each,) in rows(
                imported,
                "SELECT stable_id FROM passages "
                "WHERE id IN (SELECT passage_id FROM earlier_passages)",
            )
        }
        for line in [*AQUIFERS, AQUIFER_NOTES, *RECHARGE_SENTENCES, *WELL_SENTENCES, WELL_NOTES]:
            for each in find(library, class_id, line, k=10, load_model=load_model).passages:
                found.add(each.chunk_id)

    assert len(earlier) == 6
    assert found
    assert not found & earlier
    if load_model is Counting:
        assert rows(
            imported,
            "SELECT count(*) FROM passage_vectors "
            "WHERE passage_id IN (SELECT passage_id FROM earlier_passages)",
        ) == [(0,)]


def test_review_skips_earlier_passages_and_a_slide_asked_about_before_the_update(imported: Path):
    """Ruling 5: review never writes a near-copy of a question it already asked on a slide."""
    old_library(imported, 10)
    with Library(imported) as library:
        askable = library.passages_to_ask_about(hydrology(library), 100)

    current = {
        str(each)
        for (each,) in rows(
            imported,
            "SELECT stable_id FROM passages "
            "WHERE id NOT IN (SELECT passage_id FROM earlier_passages)",
        )
    }
    assert [(each.page_or_slide, each.part) for each in askable] == [
        (3, "slide"),
        (4, "slide"),
        (4, "notes"),
        (6, "notes"),
    ]
    assert {each.id for each in askable} <= current


def test_the_course_map_points_each_slide_at_its_current_slide_text(imported: Path):
    """Ruling 5: the map opens a slide's own text, never an earlier passage or its notes first."""
    old_library(imported, 10)
    with Library(imported) as library:
        pages = library.page_passages(hydrology(library))

    [linked] = pages.values()
    current = {
        slide: [
            (stable_id, notes)
            for stable_id, _, notes, earlier in slide_passages(imported, slide)
            if not earlier
        ]
        for slide in range(1, 7)
    }
    assert linked == {slide: found[0][0] for slide, found in current.items()}
    assert [notes for found in current.values() for _, notes in found[:1]] == [False] * 5 + [True]


@LOADERS
def test_a_slides_text_and_its_notes_can_both_reach_claude(imported: Path, load_model):
    """Ruling 5: one-per-page counts a slide's text and its notes as two places, so both can be
    handed over, as they could when they shared a passage."""
    with Library(imported) as library:
        found = find(
            library,
            hydrology(library),
            "Which aquifer is confined under the Marl clay?",
            k=5,
            load_model=load_model,
        ).passages

    assert {(each.page_or_slide, each.part) for each in found} >= {(2, "slide"), (2, "notes")}


def test_an_update_that_fails_while_recutting_leaves_the_library_as_it_was(
    imported: Path, monkeypatch: pytest.MonkeyPatch
):
    """Ruling 5: the re-cut runs inside the copy-first, all-or-nothing update."""
    old_library(imported, 10)
    before = imported.read_bytes()
    siblings = sorted(each.name for each in imported.parent.iterdir())
    real = gct.library.store.cut_slide

    def full_after_the_first_slides(stored: str):
        if stored.startswith("Wells"):
            raise sqlite3.OperationalError("database or disk is full")
        return real(stored)

    monkeypatch.setattr(gct.library.store, "cut_slide", full_after_the_first_slides)
    with pytest.raises(UpgradeError, match="the disk is full"):
        Library(imported)

    assert imported.read_bytes() == before
    assert sorted(each.name for each in imported.parent.iterdir()) == siblings
    assert rows(imported, "PRAGMA user_version") == [(10,)]


def test_a_pdf_in_the_same_library_keeps_its_passages_through_the_update(
    imported: Path, tmp_path: Path
):
    """Ruling 5 is about slides: a PDF page keeps its 250-word passages and their ids."""
    pdf_words = " ".join(RECHARGE_SENTENCES * 2)
    with Library(imported) as library:
        library.save_document(
            hydrology(library),
            "Reader chapter 4.pdf",
            b"%PDF-1.7 made-up reader chapter",
            1,
            [ParsedUnit(pdf_words, "Reader chapter 4.pdf", 1)],
        )
    old_library(imported, 10)
    before = rows(
        imported,
        "SELECT passages.* FROM passages JOIN documents ON documents.id = passages.document_id "
        "WHERE documents.filename LIKE '%.pdf' ORDER BY passages.id",
    )

    Library(imported).close()

    assert len(before) > 1
    assert (
        rows(
            imported,
            "SELECT passages.* FROM passages JOIN documents ON documents.id = passages.document_id "
            "WHERE documents.filename LIKE '%.pdf' ORDER BY passages.id",
        )
        == before
    )
    assert rows(
        imported,
        "SELECT count(*) FROM passages JOIN documents ON documents.id = passages.document_id "
        "WHERE documents.filename LIKE '%.pdf' AND passages.id IN "
        "(SELECT passage_id FROM earlier_passages UNION SELECT passage_id FROM notes_passages)",
    ) == [(0,)]


def test_a_saved_answer_citing_a_slide_today_says_slide_text(imported: Path):
    """Ruling 5: a saved chat names the part of the slide each citation points at."""
    with Library(imported) as library:
        class_id = hydrology(library)
        [slide_id] = [each[0] for each in slide_passages(imported, 3)]
        [_, notes_id] = [each[0] for each in slide_passages(imported, 4)]
        library.save_exchange(
            class_id,
            Exchange(
                asked_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
                question="How is recharge measured?",
                state=GrounderState.GROUNDED,
                answer="Lysimeters weigh soil. [S1] Loggers read every hour. [S2]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(
                    SavedCitation("S1", DECK, 3, slide_id),
                    SavedCitation("S2", DECK, 4, notes_id),
                ),
                answered_by=StandInGeneration.model_id,
            ),
            conversation=None,
        )
        [saved] = library.conversation(class_id, 1)

    assert [each.part for each in saved.citations] == ["slide", "notes"]


def test_source_lists_separate_a_slides_notes_from_its_visible_text(imported: Path):
    slide, notes = slide_passages(imported, 2)
    with Library(imported) as library:
        library.save_exchange(
            hydrology(library),
            Exchange(
                asked_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
                question="What does the deck say about the aquifer?",
                state=GrounderState.GROUNDED,
                answer="From the notes [S2]. From the slide [S1]. The notes again [S2].",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(
                    SavedCitation("S1", DECK, 2, slide[0]),
                    SavedCitation("S2", DECK, 2, notes[0]),
                ),
                answered_by=StandInGeneration.model_id,
            ),
            conversation=None,
        )

    out = io.StringIO()
    args = ["--library", str(imported), "show", "Hydrology", "1"]
    assert cli.main(args, generator=StandInGeneration, out=out) == 0
    assert "From the notes [1]. From the slide [2]. The notes again [1]." in out.getvalue()
    assert f"  [1] {DECK}, slide 2 · speaker notes\n  [2] {DECK}, slide 2\n" in out.getvalue()

    [reply] = helper_for(imported)("show", **{"class": "Hydrology"}, number=1)["exchanges"]
    assert [(source["numbers"], source["part"]) for source in reply["sources"]] == [
        ([1], "notes"),
        ([2], "slide"),
    ]
    assert [(source["number"], source["part"]) for source in reply["citations"]] == [
        (1, "notes"),
        (2, "slide"),
    ]
