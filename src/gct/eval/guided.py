"""The guide questions: Guide me's own measure against the grounder (the plan's question 1).

Each question is guided in both styles, first from a fresh start and then, for a question the
files cover, once more after the student asks for another hint. A step passes when it is cited to
the page the files answer from and its hint never contains the answer; a question the files do not
cover passes when every style refuses.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field

from gct.eval.questions import EXPECTATION_ANSWER, EXPECTATION_REFUSE, EvalQuestion
from gct.eval.runner import CourseFile, QuestionModels, _course_library, _Every, _Watched
from gct.eval.scoring import check_strings, citation_hit
from gct.grounder.answer import Refusal
from gct.grounder.guide import STYLES, GuideHint, GuideResult, Style, Turn
from gct.library.guided import guided_step
from gct.providers.base import Generation
from gct.providers.replay import ReplayMiss
from gct.search import DEFAULT_K

type Steps = dict[Style, list[GuideResult]]


@dataclass(frozen=True)
class GuidedAsked:
    question: EvalQuestion
    replay_misses: tuple[str, ...]
    steps: Steps = field(repr=False)


@dataclass(frozen=True)
class GuidedScore:
    question_id: str
    problems: tuple[str, ...]

    @property
    def passed(self) -> bool:
        return not self.problems


def guided_each(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    k: int = DEFAULT_K,
) -> Iterator[GuidedAsked]:
    models = generator if isinstance(generator, QuestionModels) else _Every(generator)
    with _course_library(course, questions) as (library, class_ids):
        for question in questions:
            misses: list[str] = []
            steps: Steps = {}
            try:
                with models.question(question.id) as model:
                    watched = _Watched(model, misses)
                    for style in STYLES:
                        steps[style] = _session(
                            library, class_ids[question.class_slug], question, style, watched, k
                        )
            except ReplayMiss as miss:
                misses.append(str(miss))
            yield GuidedAsked(
                question, tuple(f"{question.id}: {miss}" for miss in dict.fromkeys(misses)), steps
            )


def _session(
    library, class_id: str, question: EvalQuestion, style: Style, model: Generation, k: int
) -> list[GuideResult]:
    first = guided_step(
        library, class_id, question.question, generator=model, style=style, k=k
    ).result
    if not isinstance(first, GuideHint):
        return [first]
    turns = [Turn(hint=first.hint, question=first.question, said=None)]
    again = guided_step(
        library,
        class_id,
        question.question,
        generator=model,
        style=style,
        move="hint",
        turns=turns,
        k=k,
    ).result
    return [first, again]


def score_guided(
    question: EvalQuestion, steps: Mapping[Style, Sequence[GuideResult]]
) -> GuidedScore:
    problems: list[str] = []
    for style in STYLES:
        for number, step in enumerate(steps[style], start=1):
            where = f"{style} step {number}"
            if question.expectation == EXPECTATION_REFUSE:
                if not isinstance(step, Refusal):
                    problems.append(f"{where}: guided through something the files do not cover")
            elif not isinstance(step, GuideHint):
                problems.append(f"{where}: no hint, got {step.state.value}")
            else:
                if question.expectation == EXPECTATION_ANSWER and not citation_hit(
                    question.expected_sources, step.citations
                ):
                    problems.append(f"{where}: the hint is not cited to the expected page")
                spoken = check_strings(f"{step.hint} {step.question}", [], question.forbidden)
                for word in spoken.forbidden_found:
                    problems.append(f"{where}: the hint or question gives away {word!r}")
        if question.expectation == EXPECTATION_ANSWER and len(steps[style]) < 2:
            problems.append(f"{style}: no second hint after asking for another")
    return GuidedScore(question.id, tuple(problems))


def run_guided(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    k: int = DEFAULT_K,
) -> list[GuidedScore]:
    from gct.eval.runner import ReplayMissed

    scores: list[GuidedScore] = []
    misses: list[str] = []
    for asked in guided_each(course, questions, generator=generator, k=k):
        misses.extend(asked.replay_misses)
        if not asked.replay_misses:
            scores.append(score_guided(asked.question, asked.steps))
    if misses:
        raise ReplayMissed(misses)
    return scores
