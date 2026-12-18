"""Replay recorded replies to the worked-example eval with no model (GRCT-68, finding f8).

The owner records Claude's replies once (`uv run scripts/record_replies.py --suite examples`,
AGENTS.md). Until that file is committed the Claude test skips; the replay path itself is proved
on a recording the stand-in makes in a scratch folder.
"""

from __future__ import annotations

import dataclasses
from pathlib import Path

import pytest

from gct.eval.examples import score_examples
from gct.eval.questions import load_questions
from gct.eval.runner import ReplayMissed, ask_examples, load_course
from gct.providers.claude import DEFAULT_MODEL, ClaudeGeneration
from gct.providers.replay import Recorder, Recording, Replayer, setup_of
from gct.providers.standin import StandInGeneration

EXAMPLES = Path(__file__).resolve().parents[3] / "eval" / "examples"
CLAUDE_REPLIES = EXAMPLES / "replies" / "claude.json"
COURSE = load_course(EXAMPLES / "course")
QUESTIONS = load_questions(EXAMPLES / "questions.jsonl", suite="examples")
pytestmark = pytest.mark.usefixtures("search_model")


def replayed_scores(path: Path, model):
    answers = ask_examples(
        COURSE, QUESTIONS, generator=Replayer(Recording.read(path), setup_of(model))
    )
    return score_examples(QUESTIONS, answers)


@pytest.fixture
def standin_recording(tmp_path):
    recorder = Recorder(StandInGeneration())
    ask_examples(COURSE, QUESTIONS, generator=recorder)
    assert not recorder.failures
    path = tmp_path / "standin.json"
    recorder.recording.write(path)
    return path


def test_the_recorded_claude_replies_replay_and_every_example_question_passes():
    if not CLAUDE_REPLIES.exists():
        pytest.skip(
            "the owner has not recorded Claude's replies to the worked-example eval yet: "
            "`uv run scripts/record_replies.py --suite examples`"
        )

    scores = replayed_scores(CLAUDE_REPLIES, ClaudeGeneration(model=DEFAULT_MODEL))

    assert [(s.question_id, s.problems) for s in scores if not s.passed] == []


def test_a_recording_of_the_stand_in_replays_with_no_model_and_scores_as_the_stand_in_does(
    standin_recording,
):
    live = score_examples(QUESTIONS, ask_examples(COURSE, QUESTIONS, generator=StandInGeneration()))

    replayed = replayed_scores(standin_recording, StandInGeneration())

    assert replayed == live
    assert [score.question_id for score in replayed if score.passed] == [
        "e001",
        "e002",
        "e003",
        "e004",
        "e005",
    ]


def test_a_replay_under_another_model_misses_and_names_the_questions_that_asked_it(
    standin_recording,
):
    other = dataclasses.replace(setup_of(StandInGeneration()), model_id="another-model")
    recording = Recording.read(standin_recording)

    with pytest.raises(ReplayMissed) as missed:
        ask_examples(COURSE, QUESTIONS, generator=Replayer(recording, other))

    asking = sorted(q for q, calls in recording.questions.items() if calls)
    assert asking
    assert sorted({line.split(":")[0] for line in missed.value.misses}) == asking
    assert all("the model changed" in line for line in missed.value.misses)
