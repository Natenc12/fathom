from __future__ import annotations

import contextlib
import itertools
import json
import sqlite3
import time
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

import gct.library.cli as cli
from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError, UnknownPassageError
from gct.library.helper import Helper, _next_label
from gct.providers.base import Generation, Message, TransientGenerationError
from gct.providers.claude import NOT_SIGNED_IN, WINDOW_NOT_SIGNED_IN, ClaudeNotSignedInError
from gct.providers.standin import StandInGeneration
from gct.review import session

Reply = dict[str, object]
Request = Callable[..., Reply]
START = datetime(2026, 12, 18, 12, 0).astimezone()
HYDROLOGY = {"class": "Hydrology"}
GEOLOGY = {"class": "Geology"}


class SignedOut:
    model_id = "signed-out"

    def generate(self, messages: list[Message]) -> str:
        raise ClaudeNotSignedInError(NOT_SIGNED_IN)


class Unwritable:
    model_id = "unwritable"

    def generate(self, messages: list[Message]) -> str:
        return "UNWRITABLE"


OVERLOADED = "Claude returned an error: Overloaded"


class Overloaded:
    model_id = "overloaded"

    def __init__(self) -> None:
        self.busy = True
        self.asked = 0

    def generate(self, messages: list[Message]) -> str:
        self.asked += 1
        if self.busy:
            raise TransientGenerationError(OVERLOADED)
        return StandInGeneration().generate(messages)


class Clock:
    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def chicago(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    with monkeypatch.context() as patched:
        patched.setenv("TZ", "America/Chicago")
        time.tzset()
        yield
    time.tzset()


@pytest.fixture
def start_helper(hydrology_path: Path, clock: Clock) -> Callable[..., Request]:
    def started(generator: Callable[[], Generation] = StandInGeneration) -> Request:
        written: list[str] = []
        helper = Helper(cli._place(str(hydrology_path)), generator, written.append, clock)
        numbers = itertools.count(1)

        def request(op: str, **fields: object) -> Reply:
            helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
            return json.loads(written[-1])

        return request

    return started


def result(reply: Reply) -> dict[str, object]:
    assert reply["ok"] is True, reply
    found = reply["result"]
    assert isinstance(found, dict)
    return found


def overview(request: Request, name: str) -> dict[str, object]:
    [found] = [each for each in result(request("review"))["classes"] if each["name"] == name]  # type: ignore[attr-defined, union-attr]
    return found


def hidden_word(path: Path, question: int) -> str:
    with Library(path) as library:
        [found] = [each for each in library.list_classes() if each.name == "Hydrology"]
        asked = library.review_question(found.id, question)
    shown = set(asked.question.lower().replace(".", " ").split())
    [word] = [w for w in asked.reference.rstrip(".").split() if w.lower() not in shown]
    return word


def test_a_library_with_no_questions_shows_nothing_due_and_each_file_as_an_empty_topic(
    start_helper,
):
    found = overview(start_helper(), "Hydrology")

    assert (found["due"], found["daily"], found["minutes"], found["next"]) == (0, 6, 0, None)
    empty = {"questions": 0, "strength": 0, "due": 0, "week": [0] * 7, "next": None}
    assert [{key: topic[key] for key in ("file", *empty)} for topic in found["topics"]] == [  # type: ignore[attr-defined]
        {"file": "HYD210 Syllabus.pdf", **empty},
        {"file": "Lecture 07 Groundwater.pdf", **empty},
    ]
    assert [day["label"] for day in found["week"]] == [  # type: ignore[attr-defined, union-attr]
        "Fri",
        "Sat",
        "Sun",
        "Mon",
        "Tue",
        "Wed",
        "Thu",
    ]
    assert overview(start_helper(), "Geology")["topics"] == []


def geology_pages(path: Path, count: int) -> None:
    texts = [
        f"Rock type {number}\n\nThe rock of sample {number} was laid down slowly on the floor of "
        "an old and quiet lake. Later floods covered it with a thick bed of river sand."
        for number in range(1, count + 1)
    ]
    units = [
        ParsedUnit(text=text, file="Rocks.pdf", page_or_slide=page)
        for page, text in enumerate(texts, start=1)
    ]
    with Library(path) as library:
        [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
        library.save_document(geology, "Rocks.pdf", b"rocks", count, units)


def never_asked() -> Generation:
    raise AssertionError("reading what is due asked Claude")


@pytest.mark.parametrize(
    ("pages", "due", "minutes", "total", "total_minutes"),
    [
        pytest.param(9, 2, 2, 6, 5, id="new questions fill it up to six"),
        pytest.param(4, 1, 1, 4, 3, id="too few pages left to reach six"),
        pytest.param(2, 2, 2, 2, 2, id="every page already asked about"),
        pytest.param(9, 8, 5, 6, 5, id="more due than one review holds"),
        pytest.param(3, 0, 0, 3, 2, id="nothing due yet"),
        pytest.param(0, 0, 0, 0, 0, id="no files"),
    ],
)
def test_the_overview_gives_the_size_the_review_then_has_without_asking_claude(
    start_helper, hydrology_path, pages, due, minutes, total, total_minutes
):
    if pages:
        geology_pages(hydrology_path, pages)
    request = start_helper()
    for _ in range(due):
        assert result(request("review-more", **GEOLOGY))["question"] is not None

    found = overview(start_helper(never_asked), "Geology")
    started = result(request("review-start", **GEOLOGY))

    assert (found["due"], found["minutes"]) == (due, minutes)
    assert (found["total"], found["total_minutes"]) == (total, total_minutes)
    assert started["total"] == total


def test_questions_missed_yesterday_are_topped_up_with_new_ones_and_the_overview_says_so(
    start_helper, clock
):
    request = start_helper()
    for _ in range(2):
        written = result(request("review-more", **HYDROLOGY))["question"]
        result(request("review-check", **HYDROLOGY, question=written["id"], answer=None))  # type: ignore[index]
    clock.now = START + timedelta(days=1)

    found = overview(request, "Hydrology")
    started = result(request("review-start", **HYDROLOGY))

    assert (found["due"], found["total"], found["total_minutes"]) == (2, 6, 5)
    assert (len(started["questions"]), started["total"]) == (2, 6)  # type: ignore[arg-type]


@pytest.mark.parametrize(("pages", "before", "after"), [(4, 4, 1), (9, 6, 4)])
def test_pages_that_gave_no_question_are_left_out_of_the_size(
    start_helper, hydrology_path, pages, before, after
):
    geology_pages(hydrology_path, pages)
    result(start_helper()("review-more", **GEOLOGY))
    request = start_helper(Unwritable)
    assert overview(request, "Geology")["total"] == before

    refused = result(request("review-more", **GEOLOGY))
    found = overview(request, "Geology")
    started = result(request("review-start", **GEOLOGY))

    assert (refused["question"], found["due"], found["total"]) == (None, 1, after)
    assert started["total"] == after
    assert [topic["left"] for topic in found["topics"]] == [after - 1]  # type: ignore[attr-defined]


def test_a_files_next_review_is_told_when_it_is_more_than_a_week_away(
    start_helper, hydrology_path, clock
):
    request = start_helper()
    [card] = result(request("review-start", **HYDROLOGY))["questions"]  # type: ignore[misc]
    word = hidden_word(hydrology_path, card["id"])
    for days in (3, 7, 14):
        checked = result(request("review-check", **HYDROLOGY, question=card["id"], answer=word))
        assert checked["days"] == days
        found = overview(request, "Hydrology")
        clock.now += timedelta(days=days)

    [topic] = [each for each in found["topics"] if each["questions"] == 1]  # type: ignore[attr-defined]
    due_on = clock.now.date().isoformat()
    assert topic["next"] == {"date": due_on, "label": "in 14 days", "count": 1}
    assert (topic["next"], topic["week"]) == (found["next"], [0] * 7)


def test_new_and_due_questions_identify_the_document_even_after_a_rename(
    start_helper, hydrology_path
):
    geology_pages(hydrology_path, 1)
    request = start_helper()
    with Library(hydrology_path) as library:
        [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
        [document] = library.list_documents(geology)
        text = (
            "Sandstone forms from grains of sand that collect along a shoreline. "
            "Over time the grains are pressed together and minerals bind them into rock."
        )
        page = ParsedUnit(file=document.filename, page_or_slide=1, text=text)
        twin = library.save_document(geology, document.filename, b"sandstone", 1, [page]).document
    [first] = result(request("review-start", **GEOLOGY))["questions"]
    second = result(request("review-more", **GEOLOGY))["question"]
    assert {first["document_id"], second["document_id"]} == {document.id, twin.id}

    with Library(hydrology_path) as library:
        library.rename_document(geology, document.id, "Samples.pdf")
    due = result(start_helper(SignedOut)("review-start", **GEOLOGY))["questions"]
    assert {card["document_id"]: card["file"] for card in due} == {
        document.id: "Samples.pdf",
        twin.id: twin.filename,
    }


def test_a_review_of_one_file_asks_its_due_questions_then_new_ones_and_says_when_none_are_left(
    start_helper, hydrology_path, clock
):
    geology_pages(hydrology_path, 9)
    with Library(hydrology_path) as library:
        [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
        text = "Sandstone forms from grains of sand that collect along a quiet, shallow shoreline."
        page = ParsedUnit(file="Rocks.pdf", page_or_slide=1, text=text)
        library.save_document(geology, "Rocks.pdf", b"sandstone", 1, [page])
    request = start_helper()

    def of(pages: int) -> dict[str, object]:
        topics = overview(request, "Geology")["topics"]
        [found] = [each for each in topics if each["pages"] == pages]  # type: ignore[attr-defined]
        return found

    def scope(pages: int) -> dict[str, object]:
        topic = of(pages)
        return {
            **GEOLOGY,
            "document_id": topic["document_id"],
            "file": topic["file"],
            "first_page": 1,
            "last_page": topic["pages"],
        }

    assert overview(request, "Geology")["minutes_for"] == [0, 1, 2, 2, 3, 4, 5]
    [only] = result(request("review-start", **scope(1)))["questions"]  # type: ignore[misc]
    assert only["document_id"] == of(1)["document_id"]
    assert (of(1)["due"], of(1)["left"], of(9)["due"], of(9)["left"]) == (1, 0, 0, 6)
    result(request("review-check", **GEOLOGY, question=only["id"], answer=None))
    assert (of(1)["due"], of(1)["left"]) == (0, 0)
    tomorrow = {"date": "2026-12-19", "label": "tomorrow", "count": 1}
    assert (of(1)["week"], of(1)["next"]) == ([0, 1, 0, 0, 0, 0, 0], tomorrow)
    assert (of(9)["week"], of(9)["next"]) == ([0] * 7, None)
    nothing = result(request("review-start", **scope(1)))
    assert (nothing["questions"], nothing["again"]) == ([], False)

    first = result(request("review-start", **scope(9)))
    assert (len(first["questions"]), first["total"]) == (1, 6)  # type: ignore[arg-type]
    clock.now = START + timedelta(days=1)
    second = result(request("review-start", **scope(9)))
    assert (second["questions"], second["total"]) == (first["questions"], 6)
    more = result(request("review-more", **scope(9)))["question"]
    assert more["document_id"] == of(9)["document_id"]  # type: ignore[index]


def test_a_review_starts_with_six_questions_and_a_miss_returns_tomorrow(start_helper, clock):
    request = start_helper()

    started = result(request("review-start", **HYDROLOGY))
    cards = started["questions"]

    assert (len(cards), started["total"]) == (1, 6)  # type: ignore[arg-type]
    assert overview(request, "Hydrology")["due"] == 1
    for _ in range(5):
        more = result(request("review-more", **HYDROLOGY))
        cards.append(more["question"])  # type: ignore[attr-defined]
    first, second = cards[0], cards[1]  # type: ignore[index]
    assert first["unit"] == "page"
    assert overview(request, "Hydrology")["due"] == 6
    assert overview(request, "Hydrology")["minutes"] == 5

    missed = result(request("review-check", **HYDROLOGY, question=first["id"], answer=None))
    also = result(request("review-check", **HYDROLOGY, question=second["id"], answer="nonsense"))

    assert (missed["outcome"], missed["days"], also["outcome"]) == ("missed", 1, "missed")
    assert missed["quote"].startswith(("Lecture 7: ", "HYD 210 Syllabus: "))  # type: ignore[attr-defined]
    assert (missed["file"], missed["page_or_slide"]) == (first["file"], first["page_or_slide"])
    assert missed["passage_id"] == first["passage_id"]
    assert first["part"] is None and missed["part"] is None
    found = overview(request, "Hydrology")
    assert (found["due"], found["next"]) == (
        4,
        {"date": "2026-12-19", "label": "tomorrow", "count": 2},
    )

    clock.now = START + timedelta(days=1)
    assert overview(request, "Hydrology")["due"] == 6


@pytest.mark.usefixtures("chicago")
def test_a_question_missed_in_the_evening_is_due_the_next_morning_though_utc_is_a_day_ahead(
    start_helper, clock
):
    friday_at_eight = datetime(2026, 12, 19, 2, 0, tzinfo=UTC)
    clock.now = friday_at_eight
    request = start_helper()
    [card] = result(request("review-start", **HYDROLOGY))["questions"]  # type: ignore[misc]

    missed = result(request("review-check", **HYDROLOGY, question=card["id"], answer=None))

    assert missed["days"] == 1
    evening = overview(request, "Hydrology")
    today, coming = evening["week"][0], evening["next"]  # type: ignore[index]
    assert (evening["due"], coming["label"], coming["count"]) == (0, "tomorrow", 1)
    assert today["label"] == "Fri"
    clock.now = friday_at_eight + timedelta(hours=12)
    assert overview(request, "Hydrology")["due"] == 1


def test_an_answer_that_gets_the_point_is_remembered_and_returns_in_three_days(
    start_helper, hydrology_path
):
    request = start_helper()
    [card] = result(request("review-start", **HYDROLOGY))["questions"][:1]  # type: ignore[index]

    right = result(
        request(
            "review-check",
            **HYDROLOGY,
            question=card["id"],
            answer=hidden_word(hydrology_path, card["id"]),
        )
    )

    assert (right["outcome"], right["days"]) == ("remembered", 3)


def test_the_next_question_a_check_and_an_added_page_each_say_claude_is_signed_out(
    start_helper, hydrology_path
):
    [card] = result(start_helper()("review-start", **HYDROLOGY))["questions"]  # type: ignore[misc]
    with Library(hydrology_path) as library:
        [hydrology] = [each.id for each in library.list_classes() if each.name == "Hydrology"]
        [unasked] = library.passages_to_ask_about(hydrology, 1)
    request = start_helper(SignedOut)

    failed = [
        request("review-more", **HYDROLOGY),
        request("review-check", **HYDROLOGY, question=card["id"], answer="a guess to judge"),
        request("review-add", **HYDROLOGY, passage=unasked.id),
    ]

    assert [(each["ok"], each["error"], each["error_kind"]) for each in failed] == [
        (False, WINDOW_NOT_SIGNED_IN, "claude-signed-out")
    ] * 3
    [first, second] = overview(request, "Hydrology")["topics"]  # type: ignore[misc]
    assert first["questions"] + second["questions"] == 1


def test_a_review_without_a_signed_in_model_says_so_and_saves_nothing(start_helper):
    request = start_helper(SignedOut)

    failed = request("review-start", **HYDROLOGY)

    assert (failed["ok"], failed["error"]) == (False, WINDOW_NOT_SIGNED_IN)
    assert failed["error_kind"] == "claude-signed-out"
    assert overview(request, "Hydrology")["topics"][0]["questions"] == 0  # type: ignore[index]


def test_a_review_begun_while_claude_is_busy_says_so_and_works_once_claude_is_back(start_helper):
    model = Overloaded()
    request = start_helper(lambda: model)

    failed = [request("review-start", **HYDROLOGY) for _ in range(2)]

    assert [(each["ok"], each["error"]) for each in failed] == [(False, OVERLOADED)] * 2
    assert model.asked == 4
    model.busy = False
    started = result(request("review-start", **HYDROLOGY))
    assert (len(started["questions"]), started["total"]) == (1, 6)  # type: ignore[arg-type]


def test_the_next_question_failing_while_claude_is_busy_says_so_and_can_be_written_later(
    start_helper,
):
    model = Overloaded()
    request = start_helper(lambda: model)

    failed = [request("review-more", **HYDROLOGY) for _ in range(2)]

    assert [(each["ok"], each["error"]) for each in failed] == [(False, OVERLOADED)] * 2
    assert model.asked == 4
    model.busy = False
    found = result(request("review-more", **HYDROLOGY))
    assert (found["question"] is not None, found["trouble"]) == (True, None)


def test_a_question_can_be_added_from_a_page_an_answer_cited(start_helper):
    request = start_helper()
    asked = result(
        request("ask", **HYDROLOGY, question="How much is the Tamsk Aquifer recharged each year?")
    )
    passage = asked["citations"][0]["passage_id"]  # type: ignore[index]

    added = result(request("review-add", **HYDROLOGY, passage=passage))
    again = result(request("review-add", **HYDROLOGY, passage=passage))

    assert (added["added"], again["added"]) == (True, False)
    assert overview(request, "Hydrology")["due"] == 1


def test_adding_a_page_already_in_review_says_so_without_asking_claude(start_helper):
    [card] = result(start_helper()("review-start", **HYDROLOGY))["questions"]  # type: ignore[misc]

    again = start_helper(SignedOut)("review-add", **HYDROLOGY, passage=card["passage_id"])

    assert result(again)["added"] is False


def test_a_moved_chat_cannot_add_a_page_of_its_old_class_to_the_new_ones_review(
    start_helper, hydrology_path
):
    request = start_helper()
    asked = result(
        request("ask", **HYDROLOGY, question="How much is the Tamsk Aquifer recharged each year?")
    )
    passage = asked["citations"][0]["passage_id"]  # type: ignore[index]
    result(request("move-conversation", **HYDROLOGY, number=1, to="Geology"))

    refused = start_helper(SignedOut)("review-add", **{"class": "Geology"}, passage=passage)

    assert (refused["ok"], refused["error"]) == (
        False,
        "This page is in another class, so it cannot be added to this class's Review.",
    )
    with Library(hydrology_path) as library:
        [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
        assert library.passage(geology, passage).id == passage
        with pytest.raises(UnknownPassageError):
            library.add_review_question(
                geology,
                passage,
                question="At what rate is the aquifer recharged?",
                reference="About 85 millimetres per year.",
                written_by="s",
                source="answer",
                today=START.date(),
            )
    assert overview(request, "Geology")["due"] == 0
    assert [each["questions"] for each in overview(request, "Hydrology")["topics"]] == [0, 0]  # type: ignore[attr-defined, index]


def test_a_grade_that_was_saved_is_shown_even_if_the_library_cannot_be_read_right_after(
    start_helper, monkeypatch
):
    request = start_helper()
    [card] = result(request("review-start", **HYDROLOGY))["questions"]  # type: ignore[misc]
    read, saved = Library.review_question, Library.record_review
    grades: list[object] = []

    def record(library, *args, **fields):
        kept = saved(library, *args, **fields)
        grades.append(fields["outcome"])
        return kept

    def question(library, *args):
        if grades:
            raise LibraryError("The question could not be read.")
        return read(library, *args)

    monkeypatch.setattr(Library, "record_review", record)
    monkeypatch.setattr(Library, "review_question", question)

    checked = result(request("review-check", **HYDROLOGY, question=card["id"], answer="x"))

    assert (len(grades), checked["file"]) == (1, card["file"])


def test_checking_a_question_that_is_not_in_the_class_is_refused(start_helper):
    refused = start_helper()("review-check", **HYDROLOGY, question=99, answer="x")

    assert refused["ok"] is False
    assert "not in this class" in str(refused["error"])


GONE = "That review question is not in this class; it may have been deleted."


def another_question_with_its_number(path: Path, card: dict[str, object]) -> int:
    with Library(path) as library:
        [found] = [each for each in library.list_classes() if each.name == "Hydrology"]
        library.delete_document(found.id, str(card["document_id"]))
        [passage, *_] = library.passages_to_ask_about(found.id, 1)
        other, _ = library.add_review_question(
            found.id,
            passage.id,
            question="What is the course about?",
            reference="Rivers.",
            written_by="s",
            source="answer",
            today=START.date(),
        )
        return other.id


def attempts(path: Path) -> int:
    with contextlib.closing(sqlite3.connect(path)) as connection:
        return int(connection.execute("SELECT count(*) FROM review_attempts").fetchone()[0])


def test_a_check_names_the_passage_its_question_is_about(start_helper, hydrology_path):
    request = start_helper()
    card = result(request("review-more", **HYDROLOGY))["question"]
    here = {**HYDROLOGY, "question": card["id"], "answer": "a guess"}  # type: ignore[index]
    own = card["passage_id"]  # type: ignore[index]
    assert another_question_with_its_number(hydrology_path, card) == card["id"]  # type: ignore[arg-type, index]

    unasked = Overloaded()

    refused = start_helper(lambda: unasked)("review-check", **here, passage=own)

    assert (refused["ok"], refused["error"], unasked.asked) == (False, GONE, 0)
    assert attempts(hydrology_path) == 0
    result(request("review-check", **here))
    assert attempts(hydrology_path) == 1


def test_a_check_with_its_own_passage_is_graded(start_helper, hydrology_path):
    request = start_helper()
    card = result(request("review-more", **HYDROLOGY))["question"]
    number, own = card["id"], card["passage_id"]  # type: ignore[index]

    graded = result(request("review-check", **HYDROLOGY, question=number, passage=own, answer=None))

    assert (graded["question"], graded["passage_id"]) == (number, own)
    assert attempts(hydrology_path) == 1


@pytest.mark.parametrize("names_the_passage", [True, False])
def test_a_grade_is_not_saved_on_another_question_that_got_the_number_meanwhile(
    start_helper, hydrology_path, names_the_passage
):
    card = result(start_helper()("review-more", **HYDROLOGY))["question"]
    given = {"passage": card["passage_id"]} if names_the_passage else {}  # type: ignore[index]

    class Meanwhile:
        model_id = "meanwhile"

        def generate(self, messages: list[Message]) -> str:
            assert another_question_with_its_number(hydrology_path, card) == card["id"]  # type: ignore[arg-type, index]
            return StandInGeneration().generate(messages)

    refused = start_helper(Meanwhile)(
        "review-check",
        **HYDROLOGY,
        question=card["id"],  # type: ignore[index]
        answer="a guess",
        **given,
    )

    assert (refused["ok"], refused["error"]) == (False, GONE)
    assert attempts(hydrology_path) == 0


def test_the_next_review_names_a_weekday_only_within_the_week():
    today = START.date()
    assert [_next_label(today + timedelta(days=days), today) for days in (0, 1, 3, 6, 7, 30)] == [
        "today",
        "tomorrow",
        "Monday",
        "Thursday",
        "in 7 days",
        "in 30 days",
    ]


def test_a_library_problem_after_a_model_hiccup_is_shown_as_the_library_problem(
    start_helper, monkeypatch
):
    def start(library, class_id, model, written_by, today, declined, unusable=None, scope=None):
        with pytest.raises(ClaudeNotSignedInError):
            model.generate([])
        raise LibraryError("The library is locked by another program.")

    monkeypatch.setattr(session, "start", start)

    failed = start_helper(SignedOut)("review-start", **HYDROLOGY)

    assert (failed["ok"], failed["error"]) == (False, "The library is locked by another program.")


def test_a_class_whose_replies_were_unusable_can_be_reviewed_once_claude_answers_well(start_helper):
    class Recovering(StandInGeneration):
        broken = True

        def generate(self, messages):
            return "" if self.broken else super().generate(messages)

    model = Recovering()
    request = start_helper(lambda: model)
    for _ in range(3):
        nothing = result(request("review-start", **HYDROLOGY))
        assert (nothing["questions"], nothing["again"]) == ([], True)

    model.broken = False
    started = result(request("review-start", **HYDROLOGY))

    assert len(started["questions"]) == 1  # type: ignore[arg-type]
    assert (started["trouble"], started["again"]) == (None, False)


@pytest.mark.parametrize(
    ("op", "found"), [("review-start", "questions"), ("review-more", "question")]
)
def test_pages_that_never_give_a_usable_question_do_not_keep_the_pages_after_them_from_review(
    start_helper, hydrology_path, op, found
):
    class FiveBadPages(StandInGeneration):
        def generate(self, messages):
            bad = any(f"sample {page} " in messages[-1]["content"] for page in range(1, 6))
            return "" if bad else super().generate(messages)

    geology_pages(hydrology_path, 8)
    request = start_helper(FiveBadPages)

    assert not result(request(op, **GEOLOGY))[found]
    assert result(request(op, **GEOLOGY))[found]


RECHARGE_AND_WELLS = {"file": "Lecture 07 Groundwater.pdf", "first_page": 2, "last_page": 3}
SCOPE_REFUSED = (
    "This request needs 'file' as text with 'first_page' and 'last_page' as whole "
    "numbers from 1 up, the first no later than the last, or none of the three."
)
UNFINISHED = (
    "Something went wrong and this was not finished. Try again, and if it keeps happening, quit "
    "Fathom and open it again."
)


def test_quiz_me_on_a_map_topic_reaches_the_helper_as_a_file_and_its_pages(start_helper):
    request = start_helper()

    started = result(request("review-start", **HYDROLOGY, **RECHARGE_AND_WELLS))
    following = result(request("review-more", **HYDROLOGY, **RECHARGE_AND_WELLS))
    finished = result(request("review-more", **HYDROLOGY, **RECHARGE_AND_WELLS))

    [first] = started["questions"]  # type: ignore[misc]
    second = following["question"]
    assert started["total"] == 2
    assert [(each["file"], each["page_or_slide"]) for each in (first, second)] == [  # type: ignore[index]
        ("Lecture 07 Groundwater.pdf", 2),
        ("Lecture 07 Groundwater.pdf", 3),
    ]
    assert (finished["question"], finished["trouble"]) == (None, None)


def test_topic_quiz_ignores_a_namesakes_due_cards_and_pages_even_after_a_rename(
    start_helper, hydrology_path
):
    geology_pages(hydrology_path, 4)
    with Library(hydrology_path) as library:
        [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
        [chosen] = library.list_documents(geology)
        text = (
            "An aquifer holds water in the spaces between grains of rock. "
            "A well can draw that water to the surface."
        )
        pages = [ParsedUnit(file=chosen.filename, page_or_slide=n, text=text) for n in (1, 2, 3)]
        other = library.save_document(geology, chosen.filename, b"aquifers", 3, pages).document
        library.add_review_question(
            geology,
            library.page_passages(geology)[other.id][2],
            question="Where is the water?",
            reference="between grains of rock",
            written_by="stand-in",
            source="pages",
            today=START.date(),
        )
    request = start_helper()
    scope = dict(file=chosen.filename, document_id=chosen.id, first_page=2, last_page=3)
    started = result(request("review-start", **GEOLOGY, **scope))
    [first] = started["questions"]
    assert (first["document_id"], first["page_or_slide"], started["total"]) == (chosen.id, 2, 2)
    with Library(hydrology_path) as library:
        library.rename_document(geology, chosen.id, "Samples.pdf")
    next_card = result(request("review-more", **GEOLOGY, **scope))["question"]
    assert (next_card["document_id"], next_card["page_or_slide"]) == (chosen.id, 3)
    assert result(request("review-more", **GEOLOGY, **scope))["question"] is None
    due = result(request("review-start", **GEOLOGY, **scope))["questions"]
    assert due == [{**first, "file": "Samples.pdf"}, next_card]


def test_topic_quiz_never_falls_back_to_a_filename_for_a_deleted_or_foreign_document(
    start_helper, hydrology_path
):
    geology_pages(hydrology_path, 3)
    with Library(hydrology_path) as library:
        classes = {each.name: each.id for each in library.list_classes()}
        [foreign] = library.list_documents(classes["Geology"])
        hydrology = classes["Hydrology"]
        name = RECHARGE_AND_WELLS["file"]
        page = ParsedUnit(file=name, page_or_slide=1, text="Deleted document")
        deleted = library.save_document(hydrology, name, b"deleted", 1, [page]).document
        library.delete_document(hydrology, deleted.id)
    request = start_helper()
    for document_id in (foreign.id, deleted.id):
        scope = {**RECHARGE_AND_WELLS, "document_id": document_id}
        started = result(request("review-start", **HYDROLOGY, **scope))
        assert (started["questions"], started["total"]) == ([], 0)
        assert result(request("review-more", **HYDROLOGY, **scope))["question"] is None


@pytest.mark.parametrize("op", ["review-start", "review-more"])
def test_topic_quiz_refuses_an_invalid_id_or_an_id_without_a_range(start_helper, op):
    request = start_helper()
    for invalid in (None, False, " ", 12):
        refused = request(op, **HYDROLOGY, **RECHARGE_AND_WELLS, document_id=invalid)
        assert refused["ok"] is False
    assert request(op, **HYDROLOGY, document_id="orphan")["ok"] is False


@pytest.mark.parametrize(
    "scope",
    [
        {"file": "Lecture 07 Groundwater.pdf"},
        {"first_page": 2, "last_page": 3},
        {"file": "Lecture 07 Groundwater.pdf", "first_page": 0, "last_page": 3},
        {"file": "Lecture 07 Groundwater.pdf", "first_page": 3, "last_page": 2},
        {"file": "Lecture 07 Groundwater.pdf", "first_page": "2", "last_page": "3"},
        {"file": "Lecture 07 Groundwater.pdf", "first_page": True, "last_page": 3},
    ],
)
@pytest.mark.parametrize("op", ["review-start", "review-more"])
def test_quiz_me_on_a_map_topic_refuses_a_partial_or_malformed_topic_and_writes_nothing(
    start_helper, capsys, op, scope
):
    request = start_helper()

    refused = request(op, **HYDROLOGY, **scope)

    assert (refused["ok"], refused["error"]) == (False, UNFINISHED)
    assert SCOPE_REFUSED in capsys.readouterr().err
    assert [each["questions"] for each in overview(request, "Hydrology")["topics"]] == [0, 0]  # type: ignore[attr-defined, index]
