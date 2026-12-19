from __future__ import annotations

from pathlib import Path

import pytest

from gct.eval.review import load_cases, run_cases
from gct.eval.runner import load_course
from gct.providers.standin import StandInGeneration

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"


def test_every_writing_and_checking_case_holds_on_the_free_stand_in():
    cases = load_cases(SYNTHETIC / "review_questions.jsonl")

    results = run_cases(load_course(SYNTHETIC / "course"), cases, StandInGeneration())

    assert len(cases) == 16
    assert [(each.id, each.problem) for each in results if each.problem] == []


def test_a_case_that_names_no_known_expectation_is_refused(tmp_path: Path):
    path = tmp_path / "cases.jsonl"
    path.write_text(
        '{"id": "x", "kind": "write", "class": "hyd-210", "file": "f.pdf", "page": 1, '
        '"expectation": "remembered"}\n'
    )

    with pytest.raises(ValueError, match="unknown kind or expectation"):
        load_cases(path)
