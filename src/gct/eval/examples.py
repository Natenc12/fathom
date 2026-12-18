from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from gct.contracts import ExampleAsked
from gct.eval.questions import EXPECTATION_ANSWER, EXPECTATION_REFUSE, EvalQuestion
from gct.eval.scoring import check_strings, citation_hit
from gct.grounder.answer import Refusal
from gct.grounder.example import Worked


@dataclass(frozen=True)
class ExampleScore:
    question_id: str
    expectation: str
    problems: tuple[str, ...]

    @property
    def passed(self) -> bool:
        return not self.problems


def _worked_problems(question: EvalQuestion, worked: Worked) -> list[str]:
    parts = {"the problem": worked.problem, "the answer": worked.answer}
    parts |= {f"step {n}": step for n, step in enumerate(worked.steps, start=1)}
    problems = [f"{name} has no citation" for name, part in parts.items() if not part.citations]
    if citation_hit(question.expected_sources, worked.citations) is False:
        problems.append("no citation points at the expected page")
    text = " ".join(part.text for part in parts.values())
    strings = check_strings(text, question.required, question.forbidden)
    problems += [f"the example never says {word!r}" for word in strings.missing_required]
    problems += [f"the example says {word!r}" for word in strings.forbidden_found]
    return problems


def score_examples(
    questions: Sequence[EvalQuestion], answers: Mapping[str, ExampleAsked]
) -> list[ExampleScore]:
    scores: list[ExampleScore] = []
    for question in questions:
        result = answers[question.id].result
        problems: list[str] = []
        if question.expectation == EXPECTATION_ANSWER:
            if isinstance(result, Worked):
                problems = _worked_problems(question, result)
            else:
                problems = [f"expected a worked example, got {result.state.value}"]
        elif question.expectation == EXPECTATION_REFUSE:
            if not isinstance(result, Refusal):
                problems = [f"expected a refusal, got {result.state.value}"]
        else:
            problems = [f"the example mode has no {question.expectation!r} expectation"]
        scores.append(ExampleScore(question.id, question.expectation, tuple(problems)))
    return scores
