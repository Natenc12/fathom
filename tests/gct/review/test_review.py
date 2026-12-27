from __future__ import annotations

import sqlite3
from collections.abc import Callable
from contextlib import closing
from datetime import UTC, date, datetime, timedelta

import pytest
from old_library import undo_version_13

from gct.ingest.parse import ParsedUnit
from gct.library import (
    Library,
    ReviewOverview,
    ReviewQuestion,
    ReviewScope,
    UnknownReviewQuestionError,
    schema,
)
from gct.providers.base import Message, TransientGenerationError
from gct.providers.standin import StandInGeneration
from gct.review import session
from gct.review.check import Checked, Unchecked, check
from gct.review.schedule import DAILY_QUESTIONS, after_missed, after_remembered, estimated_minutes
from gct.review.write import Unwritten, Written, judged, write

PAGE = (
    "Lecture 7: Recharge\n\nRecharge is the share of rainfall that reaches the water table "
    "after plants and evaporation have taken their part.\n\nThe Tamsk Aquifer is recharged at "
    "about 85 millimetres per year."
)
SENTENCE = "The Tamsk Aquifer is recharged at about 85 millimetres per year."
TODAY = date(2026, 12, 18)
NOON = datetime(2026, 12, 18, 12, 0, tzinfo=UTC)


class Scripted:
    model_id = "scripted"

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.asked = 0

    def generate(self, messages: list[Message]) -> str:
        self.asked += 1
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def hydrology_overview(library: Library) -> ReviewOverview:
    [found] = [each for each in library.review_overviews(TODAY) if each.class_name == "Hydrology"]
    return found


def blanked_word(asked: ReviewQuestion) -> str:
    shown = set(asked.question.lower().replace(".", " ").split())
    [hidden] = [word for word in asked.reference.rstrip(".").split() if word.lower() not in shown]
    return hidden


def test_a_remembered_question_comes_back_later_and_a_missed_one_tomorrow():
    assert after_remembered(0, TODAY) == (1, TODAY + timedelta(days=3))
    assert after_remembered(1, TODAY) == (2, TODAY + timedelta(days=7))
    assert after_remembered(4, TODAY) == (5, TODAY + timedelta(days=60))
    assert after_remembered(9, TODAY) == (10, TODAY + timedelta(days=60))
    assert after_missed(TODAY) == (0, TODAY + timedelta(days=1))


def test_a_days_six_questions_are_about_five_minutes():
    assert [estimated_minutes(count) for count in (0, 1, 3, 6)] == [0, 1, 2, 5]


def test_a_written_question_must_copy_its_answer_from_the_page():
    good = f"QUESTION: At what rate is the aquifer recharged?\nANSWER: {SENTENCE}"
    assert judged(good, PAGE) == Written("At what rate is the aquifer recharged?", SENTENCE)
    invented = "QUESTION: How deep is it?\nANSWER: The aquifer is 300 metres deep."
    assert judged(invented, PAGE) == Unwritten(
        "the answer was not copied word for word from the page"
    )
    giveaway = f"QUESTION: True or false: {SENTENCE}\nANSWER: {SENTENCE}"
    assert judged(giveaway, PAGE) == Unwritten("the question already contained its whole answer")
    assert isinstance(judged("A question about recharge.", PAGE), Unwritten)
    assert judged("UNWRITABLE", PAGE) == Unwritten("the passage holds nothing worth asking")


TWO_LINES = "The Vell aquifer is recharged at\n    85 mm per year.\nIt is confined."


def test_an_answer_copied_across_two_lines_of_the_page_is_kept_whole():
    across = (
        "QUESTION: How fast is the aquifer recharged?\nANSWER: recharged at\n    85 mm per year."
    )
    assert judged(across, TWO_LINES) == Written(
        "How fast is the aquifer recharged?", "recharged at 85 mm per year."
    )
    with_a_remark = f"QUESTION: At what rate?\nANSWER: {SENTENCE}\nI copied this from the page."
    assert judged(with_a_remark, PAGE) == Written("At what rate?", SENTENCE)


def test_a_quote_copied_across_two_lines_of_the_page_is_kept_whole():
    across = Scripted("VERDICT: missed\nQUOTE: recharged at\n    85 mm per year.")
    assert check(TWO_LINES, "Q?", "It is confined.", "12 mm", across) == Checked(
        "missed", "recharged at 85 mm per year."
    )


def test_writing_retries_a_busy_model_once_and_then_says_why_it_stopped():
    good = f"QUESTION: At what rate?\nANSWER: {SENTENCE}"
    assert write(PAGE, Scripted(TransientGenerationError("busy"), good)) == Written(
        "At what rate?", SENTENCE
    )
    stuck = Scripted(TransientGenerationError("busy"), TransientGenerationError("still busy"))
    assert write(PAGE, stuck) == Unwritten("still busy", busy=True)
    back = Scripted(TransientGenerationError("busy"), "A question about recharge.")
    answered = write(PAGE, back)
    assert isinstance(answered, Unwritten)
    assert not answered.busy


def test_writing_asks_again_after_a_broken_reply_but_not_after_a_declined_page():
    good = f"QUESTION: At what rate?\nANSWER: {SENTENCE}"
    broken = Scripted("A question about recharge.", good)
    assert write(PAGE, broken) == Written("At what rate?", SENTENCE)
    assert broken.asked == 2
    declining = Scripted("UNWRITABLE", good)
    assert write(PAGE, declining) == Unwritten("the passage holds nothing worth asking")
    assert declining.asked == 1


def test_the_stand_in_writes_a_question_that_quotes_a_sentence_of_the_page():
    written = write(PAGE, StandInGeneration())
    assert isinstance(written, Written)
    assert written.question.startswith("Fill in the missing word: ")
    assert "_____" in written.question
    assert written.reference in " ".join(PAGE.split())


def test_the_stand_in_writes_nothing_for_a_page_without_a_sentence():
    assert write("Table 3\n\n12  14  19  22", StandInGeneration()) == Unwritten(
        "the passage holds nothing worth asking"
    )


def test_a_blank_answer_is_missed_without_asking_the_model():
    model = Scripted()
    assert check(PAGE, "Q?", SENTENCE, "   ", model) == Checked("missed", SENTENCE)
    assert model.asked == 0


def test_the_check_quotes_the_page_and_falls_back_to_the_answer_when_the_quote_is_not_there():
    quoted = Scripted(f"VERDICT: remembered\nQUOTE: {SENTENCE}")
    assert check(PAGE, "Q?", SENTENCE, "85 mm", quoted) == Checked("remembered", SENTENCE)
    invented = Scripted("VERDICT: missed\nQUOTE: The aquifer is 300 metres deep.")
    assert check(PAGE, "Q?", SENTENCE, "300", invented) == Checked("missed", SENTENCE)
    unclear = Scripted("VERDICT: maybe\nQUOTE: x", "Probably remembered.")
    assert isinstance(check(PAGE, "Q?", SENTENCE, "85", unclear), Unchecked)


def test_a_session_starts_with_one_written_question_and_writes_the_rest_one_at_a_time(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    started = session.start(library, class_id, StandInGeneration(), "stand-in", TODAY)

    assert len(started.questions) == 1
    assert started.total == DAILY_QUESTIONS
    assert started.trouble is None

    questions = list(started.questions)
    second = session.more(library, class_id, StandInGeneration(), "stand-in", TODAY)
    assert second.question is not None
    assert second.question.file != started.questions[0].file
    questions.append(second.question)
    for _ in range(DAILY_QUESTIONS - 2):
        found = session.more(library, class_id, StandInGeneration(), "stand-in", TODAY)
        assert found.question is not None
        questions.append(found.question)

    assert len(questions) == DAILY_QUESTIONS
    assert {each.file for each in questions} == {
        "Lecture 07 Groundwater.pdf",
        "HYD210 Syllabus.pdf",
    }
    for each in questions:
        page = [
            p.text
            for p in library.document_pages(
                class_id, library.passage(class_id, each.passage_id).document_id
            )
            if p.page_or_slide == each.page_or_slide
        ]
        assert each.reference in " ".join(page[0].split())

    again = session.start(library, class_id, StandInGeneration(), "stand-in", TODAY)
    assert [each.id for each in again.questions] == [each.id for each in questions]


def test_a_class_without_files_has_nothing_to_review(tmp_path):
    with Library(tmp_path / "tutor.sqlite3") as library:
        empty = library.create_class("Geology")
        started = session.start(library, empty.id, StandInGeneration(), "stand-in", TODAY)
    assert (started.questions, started.total, started.trouble) == ([], 0, None)


def test_when_nothing_can_be_written_the_session_says_why(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    refusing = Scripted(*["UNWRITABLE"] * 40)
    started = session.start(library, class_id, refusing, "scripted", TODAY)
    assert started.questions == []
    assert started.trouble == "the passage holds nothing worth asking"


def test_answering_reschedules_and_the_overview_counts_what_is_due(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    session.start(library, class_id, StandInGeneration(), "stand-in", TODAY)
    for _ in range(DAILY_QUESTIONS - 1):
        session.more(library, class_id, StandInGeneration(), "stand-in", TODAY)
    started = session.start(library, class_id, StandInGeneration(), "stand-in", TODAY)
    [first, second, *rest] = started.questions
    assert hydrology_overview(library).due == len(started.questions) == DAILY_QUESTIONS

    remembered = session.answer(
        library,
        class_id,
        first.id,
        blanked_word(first),
        StandInGeneration(),
        NOON,
    )
    missed = session.answer(library, class_id, second.id, "", StandInGeneration(), NOON)

    assert (remembered.outcome, remembered.streak, remembered.due_on) == (
        "remembered",
        1,
        date(2026, 12, 21),
    )
    assert (missed.outcome, missed.streak, missed.due_on) == ("missed", 0, date(2026, 12, 19))
    assert missed.quote == second.reference
    overview = hydrology_overview(library)
    assert overview.due == len(rest)
    assert [count for _, count in overview.week] == [len(rest), 1, 0, 1, 0, 0, 0]
    assert (overview.next_on, overview.next_count) == (date(2026, 12, 19), 1)
    assert [topic.questions for topic in overview.topics] == [3, 3]
    assert max(topic.strength for topic in overview.topics) == 0

    tomorrow = library.due_review_questions(class_id, date(2026, 12, 19), 10)
    assert second.id in [each.id for each in tomorrow]


def test_every_checked_answer_is_kept_with_its_result_and_time(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    word = blanked_word(only)
    session.answer(library, class_id, only.id, f"  {word} ", StandInGeneration(), NOON)
    later = datetime.fromisoformat("2026-12-21T06:00:00-06:00")
    session.answer(library, class_id, only.id, "", StandInGeneration(), later)

    kept = sqlite3.connect(library.path)
    attempts = kept.execute(
        "SELECT question_id, outcome, given, answered_at FROM review_attempts ORDER BY id"
    ).fetchall()
    kept.close()

    assert [(*attempt, datetime.fromisoformat(at)) for *attempt, at in attempts] == [
        (only.id, "remembered", word, NOON),
        (only.id, "missed", "", later),
    ]
    assert all(at.endswith("+00:00") for *_, at in attempts)


def test_a_result_for_a_question_of_another_class_is_refused_and_changes_nothing(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]

    with pytest.raises(UnknownReviewQuestionError):
        library.record_review(
            geology,
            only.id,
            only.passage_id,
            after=None,
            outcome="remembered",
            given="85",
            answered_at=NOON,
            streak=1,
            due_on=date(2026, 12, 21),
        )

    assert library.review_question(class_id, only.id) == only


def test_a_review_starts_with_no_more_questions_than_the_days_share(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    for _ in range(3):
        session.more(library, class_id, StandInGeneration(), "s", TODAY)
    assert hydrology_overview(library).due == 3

    started = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=2)

    assert (len(started.questions), started.total) == (2, 2)


def test_an_answer_that_could_not_be_checked_changes_nothing(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    garbled = Scripted("no", "still no")

    result = session.answer(library, class_id, only.id, "something", garbled, NOON)

    assert isinstance(result, Unchecked)
    assert library.review_question(class_id, only.id).due_on == TODAY


def test_a_question_is_kept_once_per_page(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    unasked = Scripted()

    again = session.add(library, class_id, only.passage_id, unasked, "s", "answer", TODAY)

    assert unasked.asked == 0
    assert again.created is False
    assert again.question is not None and again.question.id == only.id
    assert library.add_review_question(
        class_id,
        only.passage_id,
        question="At what rate?",
        reference=SENTENCE,
        written_by="s",
        source="answer",
        today=TODAY,
    ) == (only, False)
    added = session.add(
        library,
        class_id,
        library.passages_to_ask_about(class_id, 1)[0].id,
        StandInGeneration(),
        "s",
        "answer",
        TODAY,
    )
    assert added.created is True


def test_a_question_already_saved_about_a_page_of_another_class_is_neither_asked_nor_counted(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    page = library.passages_to_ask_about(class_id, 1)[0]
    [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
    misplaced = sqlite3.connect(library.path)
    with misplaced:
        misplaced.execute(
            "INSERT INTO review_questions (class_id, passage_id, question, reference, written_by, "
            "source, created_on, due_on, streak) SELECT ?, id, 'At what rate?', ?, 's', 'answer', "
            "?, ?, 3 FROM passages WHERE stable_id = ?",
            (geology, SENTENCE, TODAY.isoformat(), TODAY.isoformat(), page.id),
        )
    misplaced.close()

    assert library.due_review_questions(geology, TODAY, 10) == []
    assert library.due_review_questions(class_id, TODAY, 10) == []
    for each in library.review_overviews(TODAY):
        assert (each.due, each.next_on) == (0, None)
        assert all((topic.questions, topic.strength) == (0, 0) for topic in each.topics)


def test_answering_an_unknown_question_is_refused(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    with pytest.raises(UnknownReviewQuestionError):
        session.answer(library, class_id, 999, "x", StandInGeneration(), NOON)


def test_a_version_6_library_gains_review_and_keeps_its_classes(
    tmp_path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "tutor.sqlite3"
    with monkeypatch.context() as before_review:
        before_review.setattr(schema, "VERSION", 6)
        before_review.setattr(
            schema,
            "STATEMENTS",
            tuple(
                s
                for s in schema.STATEMENTS
                if s
                not in (
                    *schema.REVIEW,
                    schema.WORKED_EXAMPLES,
                    schema.DOCUMENT_ADDED,
                    schema.CONVERSATION_TITLES,
                    schema.MESSAGE_FILES,
                    *schema.SLIDE_PASSAGES,
                    schema.MADE_UP_CITES_NOTHING,
                )
            ),
        )
        before_review.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            old.create_class("Hydrology")
    undo_version_13(path)

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (6, schema.VERSION)
        assert [each.name for each in upgraded.list_classes()] == ["Hydrology"]
        assert upgraded.check() == []
        assert upgraded.review_overviews(TODAY)[0].due == 0


def test_more_says_why_when_no_further_question_can_be_written(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    found = session.more(library, class_id, Scripted(*["UNWRITABLE"] * 40), "scripted", TODAY)
    assert found.question is None
    assert found.trouble == "the passage holds nothing worth asking"


class Recording:
    model_id = "recording"

    def __init__(self) -> None:
        self.seen: list[str] = []

    def generate(self, messages: list[Message]) -> str:
        self.seen.append(str(messages[-1]["content"]))
        return "UNWRITABLE"


def test_a_passage_the_writer_declined_is_not_sent_again_in_later_writes(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    declined: set[str] = set()
    first = Recording()
    session.more(library, class_id, first, "recording", TODAY, declined)
    second = Recording()
    session.more(library, class_id, second, "recording", TODAY, declined)

    assert first.seen
    assert not set(first.seen) & set(second.seen)


def test_a_passage_claude_was_too_busy_for_is_not_counted_as_declined(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    declined: set[str] = set()
    busy = Scripted("UNWRITABLE", *[TransientGenerationError("busy")] * 40)

    with pytest.raises(TransientGenerationError, match="busy"):
        session.start(library, class_id, busy, "scripted", TODAY, declined)

    assert busy.asked == 3
    assert len(declined) == 1


def test_numbered_files_are_shown_and_first_asked_about_by_number(
    hydrology: tuple[Library, str],
):
    library, _ = hydrology
    [geology] = [each.id for each in library.list_classes() if each.name == "Geology"]
    for name in ("Week 10.pdf", "week 2.pdf", "Week 1.pdf"):
        units = [ParsedUnit(f"{PAGE}\n{name}, page {page}", name, page) for page in (1, 2)]
        library.save_document(geology, name, name.encode(), 2, units)

    in_order = ["Week 1.pdf", "week 2.pdf", "Week 10.pdf"]
    [overview] = [each for each in library.review_overviews(TODAY) if each.class_id == geology]
    assert [topic.file for topic in overview.topics] == in_order
    assert [
        (each.filename, each.page_or_slide) for each in library.passages_to_ask_about(geology, 6)
    ] == [(name, page) for page in (1, 2) for name in in_order]


class Unusable(Recording):
    def generate(self, messages: list[Message]) -> str:
        super().generate(messages)
        return "Sorry, here is a thought."


def test_a_page_with_an_unusable_reply_is_tried_again_after_the_pages_not_tried_yet(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    pages = len(library.passages_to_ask_about(class_id, 100))
    declined: set[str] = set()
    unusable: list[str] = []
    model = Unusable()
    rounds = []
    for _ in range(4):
        before = len(model.seen)
        found = session.more(library, class_id, model, "scripted", TODAY, declined, unusable)
        assert (found.question, found.again) == (None, True)
        rounds.append(list(dict.fromkeys(model.seen[before:])))

    tried = [page for each in rounds for page in each]
    assert len(set(tried[:pages])) == pages
    assert tried[pages : 2 * pages] == tried[:pages][: len(tried) - pages]
    assert declined == set()
    assert session.size(library, class_id, 0, declined) == min(pages, 6)


def test_a_class_with_nothing_worth_asking_is_not_offered_again(hydrology: tuple[Library, str]):
    library, class_id = hydrology
    declined: set[str] = set()
    pages = len(library.passages_to_ask_about(class_id, 100))
    seen = []
    while len(declined) < pages:
        found = session.more(library, class_id, Recording(), "recording", TODAY, declined)
        seen.append(found.again)
    assert seen == [True] * (len(seen) - 1) + [False]
    finished = session.start(library, class_id, Recording(), "recording", TODAY, declined)
    assert (finished.questions, finished.trouble, finished.again) == ([], None, False)


GROUNDWATER = "Lecture 07 Groundwater.pdf"
RECHARGE_AND_WELLS = ReviewScope(GROUNDWATER, 2, 3)


def test_a_topic_with_nothing_worth_asking_is_not_offered_again_though_the_class_has_more_pages(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    declined: set[str] = set()
    topic = session.start(
        library, class_id, Recording(), "recording", TODAY, declined, scope=RECHARGE_AND_WELLS
    )
    assert (topic.questions, topic.again) == ([], False)
    assert library.passages_left_to_ask_about(class_id, 1, declined) == 1


def test_quiz_me_on_a_map_topic_asks_only_from_the_topics_pages(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    whole_class = session.start(library, class_id, StandInGeneration(), "stand-in", TODAY)
    [elsewhere] = whole_class.questions
    assert (elsewhere.file, elsewhere.page_or_slide) == ("HYD210 Syllabus.pdf", 1)

    topic = session.start(
        library, class_id, StandInGeneration(), "stand-in", TODAY, scope=RECHARGE_AND_WELLS
    )

    [written] = topic.questions
    assert (written.file, written.page_or_slide) == (GROUNDWATER, 2)
    assert (topic.total, topic.trouble) == (2, None)

    again = session.start(
        library, class_id, StandInGeneration(), "stand-in", TODAY, scope=RECHARGE_AND_WELLS
    )
    assert [each.id for each in again.questions] == [written.id]


def test_quiz_me_on_a_map_topic_ends_when_its_pages_are_used_up_though_other_pages_are_left(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    topic = session.start(
        library, class_id, StandInGeneration(), "stand-in", TODAY, scope=RECHARGE_AND_WELLS
    )
    following = session.more(
        library, class_id, StandInGeneration(), "stand-in", TODAY, scope=RECHARGE_AND_WELLS
    )
    finished = session.more(
        library, class_id, StandInGeneration(), "stand-in", TODAY, scope=RECHARGE_AND_WELLS
    )

    assert following.question is not None
    assert [(each.file, each.page_or_slide) for each in [*topic.questions, following.question]] == [
        (GROUNDWATER, 2),
        (GROUNDWATER, 3),
    ]
    assert (finished.question, finished.trouble) == (None, None)
    assert session.more(library, class_id, StandInGeneration(), "stand-in", TODAY).question


class AnsweredMeanwhile:
    model_id = "answered-meanwhile"

    def __init__(self, verdict: str, meanwhile: Callable[[], object]) -> None:
        self.verdict = verdict
        self.meanwhile = meanwhile

    def generate(self, messages: list[Message]) -> str:
        self.meanwhile()
        return f"VERDICT: {self.verdict}\nQUOTE: none"


def attempts(library: Library) -> list[tuple[str, str]]:
    with closing(sqlite3.connect(library.path)) as connection:
        return connection.execute(
            "SELECT outcome, given FROM review_attempts ORDER BY id"
        ).fetchall()


@pytest.mark.parametrize(
    ("first", "late", "streak", "days"),
    [
        ("remembered", "missed", 1, 3),
        ("missed", "remembered", 0, 1),
        ("missed", "missed", 0, 1),
    ],
)
def test_two_checks_at_once_count_once_and_both_tell_the_grade_saved_first(
    hydrology: tuple[Library, str], first: str, late: str, streak: int, days: int
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    shown: list[object] = []

    def reopened() -> None:
        with Library(library.path) as other:
            quick = Scripted(f"VERDICT: {first}\nQUOTE: none")
            shown.append(session.answer(other, class_id, only.id, "sand", quick, NOON))

    before_the_quit = AnsweredMeanwhile(late, reopened)
    told = session.answer(library, class_id, only.id, "sand", before_the_quit, NOON)

    assert shown == [told]
    assert isinstance(told, session.Result)
    due_on = TODAY + timedelta(days=days)
    assert (told.outcome, told.streak, told.due_on) == (first, streak, due_on)
    saved = library.review_question(class_id, only.id)
    assert (saved.streak, saved.due_on) == (streak, due_on)
    assert attempts(library) == [(first, "sand")]


@pytest.mark.parametrize(
    ("first", "again"),
    [("missed", " sand "), ("missed", ""), ("remembered", "sand"), ("remembered", "sandstone")],
)
def test_an_answer_whose_check_finished_after_the_quit_is_not_checked_again(
    hydrology: tuple[Library, str], first: str, again: str
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    given = again.strip() if first == "missed" else "sand"
    saved = session.answer(
        library, class_id, only.id, given, Scripted(f"VERDICT: {first}\nQUOTE: none"), NOON
    )
    unasked = Scripted()

    told = session.answer(library, class_id, only.id, again, unasked, NOON + timedelta(minutes=1))

    assert unasked.asked == 0
    assert told == saved
    assert attempts(library) == [(first, given)]


def test_a_corrected_answer_counts_when_the_check_from_before_the_quit_saves_a_miss_first(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    remembered = Scripted("VERDICT: remembered\nQUOTE: none")
    session.answer(library, class_id, only.id, "sand", remembered, NOON)
    later = NOON + timedelta(days=4)

    def missed_first() -> None:
        with Library(library.path) as other:
            missed = Scripted("VERDICT: missed\nQUOTE: none")
            session.answer(other, class_id, only.id, "clay", missed, later)

    checked = AnsweredMeanwhile("remembered", missed_first)
    told = session.answer(library, class_id, only.id, "sand", checked, later)

    assert isinstance(told, session.Result)
    due_on = later.date() + timedelta(days=3)
    assert (told.outcome, told.streak, told.due_on) == ("remembered", 1, due_on)
    saved = library.review_question(class_id, only.id)
    assert (saved.streak, saved.due_on) == (1, due_on)
    assert attempts(library)[1:] == [("missed", "clay"), ("remembered", "sand")]


@pytest.mark.parametrize("before", [True, False])
def test_a_grade_saved_just_before_or_after_the_last_one_is_read_is_never_written_over(
    hydrology: tuple[Library, str], monkeypatch: pytest.MonkeyPatch, before: bool
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    read = library.last_review_attempt
    reads: list[int] = []

    def elsewhere(given: str, outcome: str) -> None:
        with Library(library.path) as other:
            verdict = Scripted(f"VERDICT: {outcome}\nQUOTE: none")
            session.answer(other, class_id, only.id, given, verdict, NOON)

    def once_more(question_id: int):
        reads.append(question_id)
        if len(reads) == 3 and before:
            elsewhere("sandstone", "remembered")
        found = read(question_id)
        if len(reads) == 3 and not before:
            elsewhere("sandstone", "remembered")
        return found

    checked = AnsweredMeanwhile("missed", lambda: elsewhere("clay", "missed"))
    monkeypatch.setattr(library, "last_review_attempt", once_more)
    told = session.answer(library, class_id, only.id, "silt", checked, NOON)

    assert isinstance(told, session.Result)
    assert (told.outcome, told.streak) == ("remembered", 1)
    assert library.review_question(class_id, only.id).streak == 1
    assert attempts(library) == [("missed", "clay"), ("remembered", "sandstone")]


def test_a_new_try_after_a_miss_and_the_same_answer_on_another_day_each_count(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    [only] = session.start(library, class_id, StandInGeneration(), "s", TODAY, daily=1).questions
    missed, remembered = "VERDICT: missed\nQUOTE: none", "VERDICT: remembered\nQUOTE: none"
    tries = [
        ("clay", missed, 0),
        ("silt", missed, 0),
        ("silt", missed, 1),
        ("sand", remembered, 1),
        ("sand", remembered, 4),
    ]

    for given, verdict, days in tries:
        now = NOON + timedelta(days=days)
        session.answer(library, class_id, only.id, given, Scripted(verdict), now)

    assert attempts(library) == [
        ("missed", "clay"),
        ("missed", "silt"),
        ("missed", "silt"),
        ("remembered", "sand"),
        ("remembered", "sand"),
    ]
    saved = library.review_question(class_id, only.id)
    assert (saved.streak, saved.due_on) == (2, TODAY + timedelta(days=11))
