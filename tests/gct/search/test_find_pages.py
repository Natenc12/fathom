"""Finding pages of the course files as the words are typed in Search.

A page is found when it holds the words, the last of them perhaps unfinished, or when it is really
close in meaning. Nothing is written, no question leaves the Mac, and without the search model the
words alone still find pages.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import unicodedata
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest

from gct.ingest.parse import NOTES_HEADING, ParsedUnit
from gct.library import Library, adding
from gct.search import meaning, model, pages
from gct.search.pages import (
    CLOSE_IN_MEANING,
    MOST_PAGES,
    MOST_WORDS,
    NEAR_THE_CLOSEST,
    PageFinder,
    _folded,
)

SLIDES = [
    "Respiration\n\nReleases energy from glucose.",
    f"Overview\n\nFour stages.\n\n{NOTES_HEADING}\nSay that the Krebs cycle comes third.",
    "Krebs cycle\n\nThe Krebs cycle takes place in the matrix. Each turn makes one ATP.",
    "Enzymes\n\nAn enzyme lowers the activation energy.",
]


class Turned:
    def __init__(self, likeness: dict[str, float]) -> None:
        self.likeness = likeness

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            cosine = next((c for words, c in self.likeness.items() if words in text), 0.0)
            result[row, :2] = (cosine, np.sqrt(1 - cosine**2))
        return result


def missing() -> meaning.Embeds:
    raise model.ModelMissingError("The search model is not at /nowhere.")


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


def add(library: Library, class_name: str, filename: str, pages: Sequence[str]) -> str:
    known = {each.name: each.id for each in library.list_classes()}
    class_id = known.get(class_name) or library.create_class(class_name).id
    units = [ParsedUnit(text, filename, number) for number, text in enumerate(pages, start=1)]
    saved = library.save_document(
        class_id, filename, f"{class_name}{filename}".encode(), len(pages), units
    )
    assert saved.document is not None
    return saved.document.id


def words_only(library: Library, query: str, here: str | None = None) -> list[tuple[str, int]]:
    names = {
        document.id: document.filename
        for each in library.list_classes()
        for document in library.list_documents(each.id)
    }
    found = PageFinder(missing).find(library, query, here)
    return [(names[each.document_id], each.page) for each in found]


@pytest.mark.parametrize("query", ["kreb", "KREBS", "krebs cycle", "What is the Krebs cycle?"])
def test_a_page_is_found_by_its_words_with_the_title_first_and_notes_as_their_slide(
    library: Library, query: str
):
    add(library, "Biology", "Lecture 3.pptx", SLIDES)

    assert words_only(library, query) == [("Lecture 3.pptx", 3), ("Lecture 3.pptx", 2)]


def test_only_the_word_still_being_typed_may_be_unfinished(library: Library):
    add(library, "Biology", "Lecture 3.pptx", SLIDES)

    assert words_only(library, "krebs cyc") == words_only(library, "krebs cycle")
    assert words_only(library, "cyc krebs") == []
    assert words_only(library, "cyc ") == []
    assert words_only(library, "krebs enzyme") == [], "a page has all of the words"
    assert words_only(library, "enzymes ") == [("Lecture 3.pptx", 4)]


@pytest.mark.parametrize("query", ["", " ", "?", "the", "what is", "asdf", "%", '"'])
def test_what_no_page_holds_finds_nothing(library: Library, query: str):
    add(library, "Biology", "Lecture 3.pptx", SLIDES)

    assert words_only(library, query) == []


def test_the_open_class_comes_first_among_equals_and_a_title_before_it(library: Library):
    body, title = "Notes\n\nOsmosis moves water.", "Osmosis\n\nWater moves."
    add(library, "Biology", "a.pdf", [body])
    add(library, "Chemistry", "b.pdf", [body])
    add(library, "Botany", "c.pdf", [title])

    assert words_only(library, "osmosis", "Chemistry") == [("c.pdf", 1), ("b.pdf", 1), ("a.pdf", 1)]
    assert words_only(library, "osmosis", "biology") == [("c.pdf", 1), ("a.pdf", 1), ("b.pdf", 1)]


def test_a_finished_word_comes_before_a_longer_word_that_starts_with_it(library: Library):
    add(library, "Biology", "a.pdf", ["Generals\n\nGenerals and more generals.", "One gene here."])

    assert words_only(library, "gene") == [("a.pdf", 2), ("a.pdf", 1)]


def test_a_word_inside_a_run_without_spaces_is_marked_alone_and_the_line_starts_before_it(
    library: Library,
):
    add(library, "历史", "a.pdf", [f"{'古' * 80}贸易路线{'城' * 80}"])

    (found,) = PageFinder(missing).find(library, "贸易")
    assert found.snippet == [f"…{'古' * 30}", "贸易", f"路线{'城' * 56}…"]


@pytest.mark.parametrize("query", ["披萨", "بيتزا", "пицца", "披萨 pizza", "x", "42"])
def test_words_the_model_cannot_read_are_not_looked_for_by_meaning(library: Library, query: str):
    embedder = Turned({"": 1.0})
    add(library, "Biology", "a.pdf", SLIDES)
    meaning.prepare(library, library.list_classes()[0].id, embedder)
    finder = PageFinder(lambda: embedder)

    assert finder.find(library, query) == []
    assert finder.find(library, "pizza") != []


def test_one_file_takes_half_the_places_only_while_other_files_have_pages(library: Library):
    add(library, "Biology", "book.pdf", ["Osmosis\n\nOsmosis moves water."] * 9)
    assert words_only(library, "osmosis") == [("book.pdf", page) for page in range(1, 7)]

    add(library, "Biology", "notes.pdf", ["Then osmosis.", "Osmosis too."])
    found = words_only(library, "osmosis")
    assert found[:3] == [("book.pdf", page) for page in range(1, 4)]
    assert sorted(found[3:]) == [("book.pdf", 4), ("notes.pdf", 1), ("notes.pdf", 2)]

    embedder = Turned({"Osmosis\n": 0.9, "Osmosis moves": 0.9, "Then": 0.85, "sugar": 1.0})
    meaning.prepare(library, library.list_classes()[0].id, embedder)
    names = {
        each.id: each.filename for each in library.list_documents(library.list_classes()[0].id)
    }
    close = PageFinder(lambda: embedder).find(library, "sugar")
    assert [names[each.document_id] for each in close].count("notes.pdf") == 1


def test_files_left_out_give_their_places_to_others(library: Library):
    book = add(library, "Biology", "book.pdf", ["ATP and more ATP."] * 9)
    notes = add(library, "Chemistry", "notes.pdf", ["ATP."])
    embedder = Turned({"ATP and": 0.9, "ATP.": 0.85, "sugar": 1.0})
    for each in library.list_classes():
        meaning.prepare(library, each.id, embedder)
    finder = PageFinder(lambda: embedder)

    for query in ("atp", "sugar"):
        assert [each.document_id for each in finder.find(library, query, None, [book])] == [notes]
        assert book in {each.document_id for each in finder.find(library, query)}


def test_a_long_paste_is_looked_for_by_its_first_words(library: Library):
    first = " ".join(f"word{number}" for number in range(MOST_WORDS))
    add(library, "Biology", "a.pdf", [first])
    page = " ".join(f"w{number}" for number in range(MOST_WORDS + 1))
    add(library, "Biology", "b.pdf", [page])

    assert words_only(library, f"{first} {'more words ' * 12_000}") == [("a.pdf", 1)]
    assert words_only(library, f"{page.rpartition(' ')[0]} elsewhere") == [("b.pdf", 1)]
    assert words_only(library, "e" * 100_000) == []
    assert words_only(library, "\ud800") == []


def test_six_pages_are_the_most(library: Library):
    add(library, "Biology", "a.pdf", [f"Page {number} on osmosis." for number in range(1, 10)])

    assert len(words_only(library, "osmosis")) == MOST_PAGES


@pytest.mark.parametrize(
    ("written", "query"),
    [
        ("Un re\u0301sume\u0301 du cours", "resume"),
        ("Un résumé du cours", "résumé"),
        ("Un resume du cours", "résum"),
        ("Las membranas celulares", "membranas"),
        ("The \ufb01rst law", "first"),
        ("دورة كريبس في الخلية", "كريبس"),
        ("دورة كريبس في الخلية", "كري"),
        ("كْرِيبْس", "كريبس"),
        ("唐朝的贸易路线。", "贸易"),
        ("細胞の呼吸はミトコンドリアで行われる", "ミトコンドリア"),
        ("การสังเคราะห์ด้วยแสงของพืช", "ด้วยแสง"),
        ("复制DNA需要酶", "dna 复制"),
        ("कोशिका जीवन की इकाई है", "जीवन"),
    ],
)
def test_accents_joined_letters_and_other_scripts_are_found(
    library: Library, written: str, query: str
):
    add(library, "Biology", "a.pdf", [written])

    assert words_only(library, query) == [("a.pdf", 1)]


LETTER_FORMS = json.loads(Path(__file__).with_name("letter_forms.json").read_text("utf-8"))


@pytest.mark.parametrize("spellings", LETTER_FORMS["same"], ids=lambda row: row[0])
def test_a_word_is_found_and_marked_whole_however_its_letters_are_typed(
    library: Library, spellings: list[str]
):
    folded, *written = spellings
    pages = [f"{each} أمثلة\n\nWeek 2 {each} here" for each in written]
    ids = [add(library, "Biology", f"{at}.pdf", [page]) for at, page in enumerate(pages)]
    finder = PageFinder(missing)

    for each in written:
        assert _folded(each) == folded
    for typed in spellings:
        for query in (typed, f"{typed} امثله"):
            found = {page.document_id: page for page in finder.find(library, query)}
            assert found.keys() == set(ids), query
            for document_id, each in zip(ids, written, strict=True):
                parts = [unicodedata.normalize("NFC", part) for part in re.split(r"[ -]", each)]
                assert found[document_id].title[1::2][: len(parts)] == parts
                assert [*found[document_id].snippet[1::2]] == parts


@pytest.mark.parametrize(("written", "typed"), LETTER_FORMS["different"])
def test_words_with_other_letters_stay_apart(library: Library, written: str, typed: str):
    add(library, "Biology", "a.pdf", [written])

    assert words_only(library, typed) == []


@pytest.mark.parametrize("query", ["خلية", "الخليه", "خلية كبيرة"])
def test_an_arabic_word_is_found_behind_its_article_or_a_letter_joined_to_it(
    library: Library, query: str
):
    add(library, "Biology", "a.pdf", ["والخلية كبيرة", "بالخلية كبيرة", "الكلية كبيرة"])

    assert words_only(library, query) == [("a.pdf", 1), ("a.pdf", 2)]


def test_a_word_that_only_ends_in_the_typed_one_comes_last(library: Library):
    add(library, "Biology", "a.pdf", ["فكرة جديدة", "الكرة جديدة", "وكرة جديدة", "تذكرة جديدة"])

    assert words_only(library, "كرة") == [("a.pdf", 2), ("a.pdf", 1), ("a.pdf", 3)]
    assert words_only(library, "كرة جديدة") == [("a.pdf", 2), ("a.pdf", 1), ("a.pdf", 3)]


def test_a_title_with_the_word_behind_a_lone_letter_is_not_a_title_with_the_word(
    library: Library,
):
    titles = ["فكرة اللعبة\n\nكرة صغيرة", "الكرة الأرضية\n\nكوكب", "كرة القدم الحديثة\n\nلعبة"]
    add(library, "Biology", "a.pdf", titles)

    found = words_only(library, "كرة")
    assert found[-1] == ("a.pdf", 1) and len(found) == 3


@pytest.mark.parametrize(("written", "typed"), [("بچشم", "چشم"), ("بگل", "گل")])
def test_letters_are_not_looked_behind_in_a_word_only_persian_or_urdu_can_write(
    library: Library, written: str, typed: str
):
    add(library, "Biology", "a.pdf", [f"{written} اینجا"])

    assert words_only(library, typed) == []


@pytest.mark.parametrize("query", ["дыхание клетки", "श्वसन कोशिका", "دورة كريبس"])
def test_every_finished_word_of_another_script_is_found(library: Library, query: str):
    add(library, "Biology", "a.pdf", [f"{query} 3"])

    assert words_only(library, query) == [("a.pdf", 1)]


@pytest.mark.parametrize(
    ("written", "query", "marked"),
    [
        ("שלום עולם רב", "שלום עולם", ["שלום", "עולם"]),
        ("Η χημική ενέργεια", "χημική ενέργεια ", ["χημική", "ενέργεια"]),
        ("세포 호흡 자료", "세포 호흡?", ["세포", "호흡"]),
        ("The β-sheet folds", "β-sheet", ["β", "sheet"]),
        ("Straße Übung zwei", "Straße Übung ", ["Straße", "Übung"]),
        ("Here ΔG falls", "ΔG", ["ΔG"]),
        ("Here ΔG falls", "ΔG falls?", ["ΔG", "falls"]),
        ("smørrebrød i Łódź", "smørrebrød łódź", ["smørrebrød", "Łódź"]),
    ],
)
def test_words_with_letters_that_are_not_a_to_z_are_found_together_and_finished(
    library: Library, written: str, query: str, marked: list[str]
):
    add(library, "Biology", "a.pdf", [f"Notes\n\n{written}."])

    (found,) = PageFinder(missing).find(library, query)
    assert found.snippet[1::2] == marked


@pytest.mark.parametrize(
    ("query", "marked"),
    [
        ("KM", ["K_(M)", "K_(M)"]),
        ("km cell", ["K_(M)", "K_(M)", "cell"]),
        ("K M", ["K", "M", "k", "K", "M"]),
        ("K_(M)", ["K_(M)", "K_(M)"]),
        ("Ecel", ["E_(cell)"]),
        ("kcat/KM", ["K_(M)", "k_(cat)", "K_(M)"]),
        ("ΔGf", ["ΔG_(f)"]),
        ("ΔG", ["ΔG"]),
        ("10^23", ["10^(23)"]),
        ("H2O", ["H_(2)O"]),
    ],
)
def test_a_variable_is_found_and_marked_whole_with_and_without_its_script(
    library: Library, query: str, marked: list[str]
):
    page = "About K_(M)\n\nThe k_(cat)/K_(M), E_(cell), ΔG_(f) is 10^(23) H_(2)O^(1,2)."
    add(library, "Biology", "a.pdf", [page, "Other\n\nkilo and more."])

    (found,) = PageFinder(missing).find(library, query)
    assert "".join(found.title) == "About K_(M)"
    assert "".join(found.snippet) == page.partition("\n\n")[2]
    assert [*found.title[1::2], *found.snippet[1::2]] == marked


@pytest.mark.parametrize(
    ("written", "query"),
    [
        ("SO_(4)", "SO4"),
        ("C_(6)H_(12)O_(6)", "C6H12O6"),
        ("H_(2)SO_(4)", "H2SO4"),
        ("C_(2)H_(5)OH", "c2h5oh"),
        ("Na_(2)CO_(3)", "Na2CO"),
        ("k_(1)k_(2)", "k1k2"),
    ],
)
def test_a_formula_with_several_scripts_is_found_and_marked_whole(
    library: Library, written: str, query: str
):
    add(library, "Chemistry", "a.pdf", [f"Formulas\n\nHere {written} is made."])

    (found,) = PageFinder(missing).find(library, query)
    assert found.snippet == ["Here ", written, " is made."]


def test_a_formula_with_a_charge_above_its_subscript_is_found_without_the_charge(library: Library):
    add(library, "Chemistry", "a.pdf", ["Ions\n\nHere SO_(4)^(2-) and Ca^(2+) meet."])

    (found,) = PageFinder(missing).find(library, "SO4")
    assert found.snippet == ["Here ", "SO_(4)", "^(2-) and Ca^(2+) meet."]


@pytest.mark.parametrize(
    ("query", "marked"),
    [
        ("transpiration", ["transpira- tion"]),
        ("transpirat", ["transpira- tion"]),
        ("tion", ["tion"]),
        ("base-pair", ["base", "pair"]),
        ("base pair rule", ["base", "pair", "rule"]),
        ("well known", ["well", "known"]),
    ],
)
def test_a_word_broken_at_the_end_of_a_line_is_found_whole_and_by_its_halves(
    library: Library, query: str, marked: list[str]
):
    page = "Water\n\nPlants lose it by transpira- \ntion. The base-\npair rule is well-known."
    add(library, "Biology", "a.pdf", [page])

    (found,) = PageFinder(missing).find(library, query)
    assert found.snippet[1::2] == marked
    assert words_only(library, "wellknown") == []


def test_pages_of_a_file_still_being_added_are_left_out_until_it_is_in(library: Library):
    kept = add(library, "Biology", "a.pdf", ["Osmosis."] * 3)
    class_id = library.list_classes()[0].id
    finder = PageFinder(missing)
    with adding.new_document() as document_id:
        units = [ParsedUnit("Osmosis.", "b.pdf", number) for number in range(1, 5)]
        library.save_document(class_id, "b.pdf", b"b", 4, units, document_id=document_id)
        assert {each.document_id for each in finder.find(library, "osmosis")} == {kept}
    found = {each.document_id for each in finder.find(library, "osmosis")}
    assert found == {kept, document_id}


def test_the_words_found_are_pieces_of_their_own_in_one_short_line(library: Library):
    long = " ".join(f"filler{number}" for number in range(40))
    add(library, "Biology", "a.pdf", [f"Krebs\tcycle\n\n{long}\nThe Krebs   cycle\nturns. {long}"])

    (found,) = PageFinder(missing).find(library, "krebs cycle")
    assert found.title == ["", "Krebs", " ", "cycle", ""]
    line = "".join(found.snippet)
    assert found.snippet[1::2] == ["Krebs", "cycle"]
    assert len(line) <= 92
    assert "The Krebs cycle turns. filler0" in line
    assert line.startswith("…filler") and line.endswith("…")
    assert set(line.strip("…").split()) <= set(f"{long} The Krebs cycle turns.".split())


def test_the_line_shown_for_a_page_that_holds_the_words_very_many_times_is_picked_in_one_pass(
    library: Library, monkeypatch: pytest.MonkeyPatch
):
    looked_at = 0

    class Counted(list[tuple[int, int, int]]):
        def __iter__(self) -> Iterator[tuple[int, int, int]]:
            nonlocal looked_at
            for each in super().__iter__():
                looked_at += 1
                yield each

    hits = pages._hits
    monkeypatch.setattr(pages, "_hits", lambda line, held: Counted(hits(line, held)))
    add(library, "Biology", "a.pdf", [f"Rivers\n\n{'water ' * 500}water flow {'flow ' * 500}"])

    (found,) = PageFinder(missing).find(library, "water flow")
    assert found.snippet[1::2].count("flow") > 0
    assert looked_at < 5000


def test_a_page_is_found_by_meaning_only_when_it_is_really_close(library: Library):
    close = CLOSE_IN_MEANING + NEAR_THE_CLOSEST + 0.05
    pages = {
        "Best of all.": close,
        "Nearly as good.": close - NEAR_THE_CLOSEST + 0.01,
        "Further off.": CLOSE_IN_MEANING + 0.01,
        "Not close.": CLOSE_IN_MEANING - 0.01,
    }
    embedder = Turned({**pages, "sugar": 1.0})
    file = add(library, "Biology", "a.pdf", list(pages))
    finder = PageFinder(lambda: embedder)

    assert finder.find(library, "sugar") == [], "nothing is prepared for it, and nothing is written"
    meaning.prepare(library, library.list_classes()[0].id, embedder)

    found = finder.find(library, "sugar")
    assert [(each.document_id, each.page) for each in found] == [(file, 1), (file, 2)]
    assert found[0].snippet == ["Best of all."], "the words of the page, with none marked"


def test_finding_pages_leaves_the_library_as_it_was_and_sees_what_changes(library: Library):
    file = add(library, "Biology", "a.pdf", ["Osmosis moves water."])
    before = hashlib.sha256(library.path.read_bytes()).hexdigest()
    finder = PageFinder(lambda: Turned({}))
    assert [each.document_id for each in finder.find(library, "osmosis")] == [file]
    assert hashlib.sha256(library.path.read_bytes()).hexdigest() == before

    second = add(library, "Biology", "b.pdf", ["Osmosis again."])
    assert {each.document_id for each in finder.find(library, "osmosis")} == {file, second}
    library.delete_document(library.list_classes()[0].id, file)
    assert [each.document_id for each in finder.find(library, "osmosis")] == [second]


def test_pages_are_read_a_few_files_at_a_time_and_made_ready_while_the_library_is_free(
    library: Library, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pages, "PAGES_READ_AT_ONCE", 2, raising=False)
    files = [add(library, "Biology", f"{at}.pdf", ["Osmosis."]) for at in range(6)]
    read_at_once: list[int] = []
    in_hand = 0
    is_open = False
    snapshot, folded = pages._snapshot, pages._folded_page

    @contextmanager
    def watched(library: Library) -> Iterator[sqlite3.Connection]:
        nonlocal in_hand, is_open
        read_at_once.append(in_hand)
        in_hand, is_open = 0, True
        with snapshot(library) as connection:
            yield connection
        is_open = False

    def counted(document_id: str, number: int, text: str) -> pages._Page:
        nonlocal in_hand
        assert not is_open, "the library is free while a page is made ready"
        in_hand += 1
        return folded(document_id, number, text)

    monkeypatch.setattr(pages, "_snapshot", watched)
    monkeypatch.setattr(pages, "_folded_page", counted)

    found = PageFinder(missing).find(library, "osmosis")
    assert {each.document_id for each in found} == set(files)
    assert max(read_at_once) == 2 and sum(read_at_once) == 6


def test_a_file_deleted_renamed_or_added_while_pages_are_read_is_found_as_it_is_now(
    library: Library, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pages, "PAGES_READ_AT_ONCE", 1, raising=False)
    files = [add(library, "Biology", f"{at}.pdf", ["Osmosis."]) for at in range(4)]
    class_id = library.list_classes()[0].id
    folded = pages._folded_page
    ready: list[str] = []
    expected: set[str] = set()

    def meanwhile(document_id: str, number: int, text: str) -> pages._Page:
        page = folded(document_id, number, text)
        ready.append(document_id)
        if len(ready) == 2:
            waiting = next(each for each in files if each not in ready)
            for gone in (ready[0], document_id, waiting):
                library.delete_document(class_id, gone)
            library.rename_class(class_id, "Botany")
            expected.update({*files} - {*ready, waiting})
            expected.add(add(library, "Botany", "new.pdf", ["Osmosis again."]))
            expected.add(add(library, "Chemistry", "other.pdf", ["Osmosis."]))
            left_out.append(add(library, "Chemistry", "left out.pdf", ["Osmosis."]))
        return page

    left_out: list[str] = []
    monkeypatch.setattr(pages, "_folded_page", meanwhile)
    finder = PageFinder(missing)

    found = [each.document_id for each in finder.find(library, "osmosis", "botany", left_out)]
    assert set(found) == expected and len(found) == 3
    assert finder._pages.keys().isdisjoint({*files} - expected)
    last = library.list_documents(library.list_classes()[1].id)
    assert found[-1] in {each.id for each in last}, "the open class goes by its name now"


def test_a_file_deleted_just_before_its_lines_are_read_is_not_shown(
    library: Library, monkeypatch: pytest.MonkeyPatch
):
    kept, gone = (add(library, "Biology", f"{at}.pdf", ["Osmosis."]) for at in range(2))
    in_order = pages._in_order

    def then_deleted(
        held: Sequence[pages._Word], words: Sequence[str], files: Mapping[str, bool]
    ) -> list[pages._Page]:
        library.delete_document(library.list_classes()[0].id, gone)
        return in_order(held, words, files)

    monkeypatch.setattr(pages, "_in_order", then_deleted)

    found = PageFinder(missing).find(library, "osmosis")
    assert [each.document_id for each in found] == [kept]


def test_a_file_deleted_while_the_search_model_loads_is_not_shown(library: Library):
    file = add(library, "Biology", "a.pdf", ["Osmosis moves water."])

    def load() -> meaning.Embeds:
        library.delete_document(library.list_classes()[0].id, file)
        return Turned({})

    assert PageFinder(load).find(library, "osmosis") == []


def test_the_search_model_is_loaded_only_when_few_pages_hold_the_words(library: Library):
    add(library, "Biology", "a.pdf", ["Osmosis moves water."] * 3)
    loads: list[str] = []

    def load() -> meaning.Embeds:
        loads.append("loaded")
        return Turned({})

    finder = PageFinder(load)
    for query in ("", "o", "osmosis", "osmosis wat"):
        finder.find(library, query)
    assert loads == []
    assert finder.find(library, "asdf") == []
    assert loads == ["loaded"]


def test_pages_close_in_meaning_fill_the_places_below_the_few_that_hold_the_words(
    library: Library,
):
    pages = ["Copying dna by hand.", "Helicase unwinds it.", "Strands part.", "Not close."]
    embedder = Turned({"Copying": 0.5, "Helicase": 0.9, "Strands": 0.85, "dna": 1.0})
    add(library, "Biology", "a.pdf", pages)
    meaning.prepare(library, library.list_classes()[0].id, embedder)

    assert words_only(library, "copying dna") == [("a.pdf", 1)]
    found = PageFinder(lambda: Turned({"copying dna": 1.0})).find(library, "copying dna")
    assert [each.page for each in found] == [1, 2, 3]


def test_a_search_model_that_did_not_load_is_tried_again(library: Library):
    embedder = Turned({"": 1.0})
    add(library, "Biology", "a.pdf", ["Osmosis moves water."])
    meaning.prepare(library, library.list_classes()[0].id, embedder)
    loads = iter([missing, lambda: embedder])
    finder = PageFinder(lambda: next(loads)())

    assert finder.find(library, "sugar") == []
    assert len(finder.find(library, "sugar")) == 1


def test_needs_the_model_a_phrase_in_other_words_finds_its_page_and_noise_finds_none(
    library: Library, search_model: model.Embedder
):
    add(library, "Biology", "a.pdf", SLIDES)
    add(
        library,
        "Biology",
        "b.pdf",
        ["Enzymes are proteins that speed up chemical reactions by lowering activation energy."],
    )
    meaning.prepare(library, library.list_classes()[0].id, search_model)
    finder = PageFinder(lambda: search_model)

    found = finder.find(library, "what makes a biochemical process faster")
    assert "".join(found[0].snippet).startswith("Enzymes are proteins")
    for noise in ("asdf", "qwerty", "pizza", "taylor swift"):
        assert finder.find(library, noise) == []
