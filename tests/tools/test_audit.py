"""The planted-bug audit, `tools/audit.py` (#202), run on small trees made in a temp folder."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "tools" / "audit.py"
_spec = importlib.util.spec_from_file_location("audit_under_test", SCRIPT)
assert _spec is not None and _spec.loader is not None
audit = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = audit
_spec.loader.exec_module(audit)

CALC = """\
LIMIT = 10


def double(x: int) -> int:
    return x * 2


def is_big(x: int) -> bool:
    return x > LIMIT


def untested(x: int) -> int:
    if x < 0:
        raise ValueError("negative")
    return x
"""
TESTS = {
    "tests/test_double.py": "from gct.calc import double\n\n\ndef test_double():\n"
    "    assert double(2) == 4\n",
    "tests/test_big.py": "from gct.calc import is_big\n\n\ndef test_big():\n"
    "    assert is_big(11)\n    assert not is_big(3)\n",
}
CHILD_TEST = """\
import subprocess
import sys


def test_in_a_child_process():
    code = "from gct.calc import untested; print(untested(1))"
    ran = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert ran.stdout == "1\\n"
"""
PYPROJECT = '[tool.mypy]\nfiles = ["src/gct"]\n'


def make_tree(root: Path, files: dict[str, str]) -> Path:
    for rel, text in files.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    return root


def small_tree(root: Path, extra: dict[str, str] | None = None) -> Path:
    files = {
        "pyproject.toml": PYPROJECT,
        "src/gct/__init__.py": "",
        "src/gct/calc.py": CALC,
        "tools/audit_sql_bugs.json": "[]",
        **TESTS,
    }
    return make_tree(root, files | (extra or {}))


def keys(bugs) -> list[str]:
    return [bug.key for bug in bugs]


def test_the_same_seed_picks_the_same_bugs_and_another_seed_others(tmp_path: Path):
    tree = small_tree(tmp_path)

    first, total = audit.pick(tree, seed=1, count=4)
    again, _ = audit.pick(tree, seed=1, count=4)
    other, _ = audit.pick(tree, seed=2, count=4)

    assert total > 4
    assert keys(first) == keys(again)
    assert [(b.start, b.old, b.new) for b in first] == [(b.start, b.old, b.new) for b in again]
    assert keys(first) != keys(other)


def test_a_bug_is_named_by_its_place_in_the_code_so_an_edit_above_it_keeps_it(tmp_path: Path):
    tree = small_tree(tmp_path / "before")
    edited = small_tree(
        tmp_path / "after", {"src/gct/calc.py": '"""Calc."""\n\nimport os\n\n' + CALC}
    )

    before, _ = audit.pick(tree, seed=7, count=100)
    after, _ = audit.pick(edited, seed=7, count=100)

    assert keys(after) == keys(before)
    assert [b.line for b in after] == [b.line + 4 for b in before]


def test_a_bug_on_a_continuation_line_maps_to_its_statements_first_line(tmp_path: Path):
    code = "def f(a, b):\n    return (\n        a\n        and b\n    )\n"
    tree = make_tree(tmp_path, {"src/gct/m.py": code})

    [swap] = [b for b in audit.find_bugs(tree, "src/gct/m.py") if b.kind == "swap-and-or"]

    assert swap.line == 3
    assert (swap.first, swap.last, swap.module_level) == (2, 5, False)


def test_a_bug_outside_any_function_runs_the_whole_suite_even_if_one_test_imported_it(
    tmp_path: Path,
):
    tree = small_tree(tmp_path)
    bugs = {b.key: b for b in audit.find_bugs(tree, "src/gct/calc.py")}
    limit = bugs["src/gct/calc.py::<module>::number-plus-one#0"]
    doubled = bugs["src/gct/calc.py::double::number-plus-one#0"]
    first_importer = {1: {"tests/test_big.py::test_big"}, 4: {"tests/test_big.py::test_big"}}
    ran = audit.Control(
        tests=3,
        seconds=1.0,
        by_line={"src/gct/calc.py": first_importer | {5: {"tests/test_double.py::test_double"}}},
        at_import={},
    )

    assert ran.choose(limit) is None
    assert ran.choose(doubled) == ["tests/test_double.py::test_double"]


def test_a_line_run_outside_any_test_runs_the_whole_suite(tmp_path: Path):
    tree = small_tree(tmp_path)
    doubled = {b.key: b for b in audit.find_bugs(tree, "src/gct/calc.py")}[
        "src/gct/calc.py::double::number-plus-one#0"
    ]
    ran = audit.Control(
        tests=3,
        seconds=1.0,
        by_line={"src/gct/calc.py": {5: {"tests/test_double.py::test_double"}}},
        at_import={"src/gct/calc.py": {5}},
    )

    assert ran.choose(doubled) is None


def test_an_sql_bug_whose_text_has_changed_stops_the_audit(tmp_path: Path):
    listing = tmp_path / "sql.json"
    listing.write_text(json.dumps([{"id": "gone", "file": "src/gct/calc.py", "old": "SELECT"}]))
    tree = small_tree(tmp_path / "tree")

    with pytest.raises(audit.AuditError, match="SQL bug gone: its text appears 0 times"):
        audit.sql_bugs(tree, listing)


@pytest.fixture
def scratch(tmp_path: Path, monkeypatch) -> Path:
    folder = tmp_path / "scratch"
    folder.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(folder))
    return folder


def test_a_failing_control_run_stops_the_audit_before_any_bug(tmp_path: Path, scratch: Path):
    broken = TESTS["tests/test_big.py"].replace("is_big(11)", "is_big(1)")
    tree = small_tree(tmp_path / "tree", {"tests/test_big.py": broken})
    out = tmp_path / "results.json"

    with pytest.raises(audit.AuditError, match="control run failed") as stopped:
        audit.run_audit(tree, seed=1, count=3, workers=2, full=False, out=out, quiet=True)

    assert "tests/test_big.py::test_big" in str(stopped.value)
    assert not out.exists()
    assert list(scratch.iterdir()) == []
    assert (tree / "src/gct/calc.py").read_text() == CALC


def test_an_audit_records_every_test_that_caught_each_bug(tmp_path: Path, scratch: Path):
    sql = [{"id": "limit", "file": "src/gct/calc.py", "old": "x > LIMIT", "new": "x > 0"}]
    extra = {"tools/audit_sql_bugs.json": json.dumps(sql), "tests/test_child.py": CHILD_TEST}
    (tmp_path / "pyproject.toml").write_text("[tool.pytest.ini_options]\naddopts = ['-x']\n")
    tree = small_tree(tmp_path / "tree", extra)
    out = tmp_path / "results.json"

    results = audit.run_audit(tree, seed=3, count=20, workers=4, full=False, out=out, quiet=True)

    assert audit.load(out) == results
    assert list(scratch.iterdir()) == []
    by_line = {(b["line"], b["source"]): b for b in results["bugs"]}
    generated = {line for line, source in by_line if source == "generated"}
    assert generated == {1, 5, 9, 13, 14, 15}
    assert {line for line, source in by_line if source == "sql"} == {9}
    assert by_line[1, "generated"]["ran"] == "all"
    assert by_line[5, "generated"] | {"ran": 1, "caught": True} == by_line[5, "generated"]
    assert by_line[5, "generated"]["caught_by"] == ["tests/test_double.py::test_double"]
    assert by_line[9, "sql"]["caught_by"] == ["tests/test_big.py::test_big"]
    assert by_line[13, "generated"]["ran"] == 1
    assert by_line[14, "generated"] | {"caught": False, "ran": 0} == by_line[14, "generated"]
    assert by_line[14, "generated"]["note"] == "no test runs this line"
    assert by_line[15, "generated"]["caught_by"] == ["tests/test_child.py::test_in_a_child_process"]

    lost = audit.lost_catches(results, ["tests/test_double.py"])
    assert [(b["line"], b["source"]) for b in lost] == [(5, "generated")]
    assert "Lost catches (1)" in audit.report(results, ["tests/test_double.py"])


def test_the_saved_minutes_count_the_control_run(tmp_path: Path, scratch: Path, monkeypatch):
    clock = {"skew": 0.0}
    real_control, real_monotonic = audit.control, time.monotonic

    def slow_control(*args, **kwargs):
        ran = real_control(*args, **kwargs)
        clock["skew"] += 600
        return ran

    monkeypatch.setattr(audit, "control", slow_control)
    monkeypatch.setattr(audit.time, "monotonic", lambda: real_monotonic() + clock["skew"])
    tree = small_tree(tmp_path / "tree")

    results = audit.run_audit(
        tree, seed=1, count=1, workers=1, full=False, out=tmp_path / "r.json", quiet=True
    )

    assert results["minutes"] >= 10


def test_the_what_if_mode_keeps_a_catch_any_remaining_test_makes():
    def bug(key: str, caught_by: list[str], caught: bool = True) -> dict:
        return {"key": key, "caught": caught, "caught_by": caught_by}

    results = {
        "bugs": [
            bug("only-library", ["tests/gct/library/test_a.py::test_x"]),
            bug("also-elsewhere", ["tests/gct/library/test_a.py::test_x", "tests/tools/t.py::y"]),
            bug("collection-error", ["tests/gct/library/test_b.py"]),
            bug("near-name", ["tests/gct/library_more/test_c.py::test_z"]),
            bug("no-test-named", []),
            bug("missed", [], caught=False),
        ]
    }

    lost = audit.lost_catches(results, ["./tests/gct/library/"])

    assert [b["key"] for b in lost] == ["only-library", "collection-error"]


def test_the_help_says_a_test_deleting_pr_includes_the_lost_catches():
    shown = subprocess.run(
        [sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True, check=True
    )

    assert "deletes tests of code that stays" in shown.stdout
    assert "lost-catch list" in shown.stdout
