"""The Python suite reaches the template's merge gate through one job in ci.yml.

The gate (review/gate.ts) merges a pull request by itself only when every check run with the name
review/github.ts gives passes. The template's check.yml makes one for the node checks; ci.yml must
make the other, or the gate merges without the Python suite having passed.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CI = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
GATE_SOURCE = (ROOT / "review" / "github.ts").read_text(encoding="utf-8")


def gate_check_name() -> str:
    found = re.search(r'^export const checkName = "([^"]+)";$', GATE_SOURCE, re.MULTILINE)
    assert found, "review/github.ts no longer names the check the gate reads"
    return found.group(1)


def jobs() -> dict[str, str]:
    body = CI.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2], strict=True))


def display_name(job: str) -> str | None:
    found = re.search(r"^    name: ([^#\n]+?)\s*(#.*)?$", job, re.MULTILINE)
    return found.group(1) if found else None


def gate_job() -> tuple[str, str]:
    named = [(key, job) for key, job in jobs().items() if display_name(job) == gate_check_name()]
    assert len(named) == 1, f"ci.yml needs exactly one job named {gate_check_name()!r}: {named}"
    return named[0]


def test_one_job_carries_the_name_the_gate_reads():
    gate_job()


def test_that_job_needs_every_other_job():
    key, job = gate_job()
    found = re.search(r"^    needs: \[([^\]]*)\]$", job, re.MULTILINE)
    assert found, "the gate's job must list what it needs as `needs: [...]`"
    needs = {name.strip() for name in found.group(1).split(",") if name.strip()}
    assert needs == set(jobs()) - {key}


def test_that_job_reports_even_when_a_job_it_needs_fails():
    _, job = gate_job()
    assert re.search(r"^    if: always\(\)$", job, re.MULTILINE)
    assert '.result == "success"' in job
