"""Code from a pull request runs on GitHub's own machines, never on the owner's Mac.

Every job in ci.yml checks out and runs a pull request's code. A self-hosted runner would run that
code on the owner's Mac, which keeps files between jobs, so each job names a standard GitHub-hosted
runner instead, a fresh machine for each job. `check` runs on Linux, `ubuntu-26.04`, because
GitHub's Apple silicon Macs ran short and the job waited for one until GitHub dropped it.
`desktop` runs on an Apple silicon Mac, `macos-26`, and so do the Python tests that only run on a
Mac: tests/gct/library/test_library_open.py checks two macOS ways of writing the owner's home
folder, other capitals and the firmlink, and skips each one the disk does not have. `check` and
`desktop` are the check names main's branch rule requires, so both jobs have to stay.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"
HOSTED_RUNNERS = {"check": "ubuntu-26.04", "desktop": "macos-26"}
REQUIRED_CHECKS = {"check", "desktop"}


def jobs_in(workflow: str) -> dict[str, tuple[str, str]]:
    """Each job, by its key, with the check name GitHub reports for it and the runner it names.

    Keyed by job key, which is unique where a name need not be, so every job's runner is checked
    even when two jobs share a name.
    """
    text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.MULTILINE)
    found = {}
    for key, job in zip(parts[1::2], parts[2::2], strict=True):
        line = re.search(r"^    runs-on: (.+?)\s*$", job, re.MULTILINE)
        assert line, f"{workflow}: job {key} names no runner"
        # GitHub reports a job's check under its name, or under its key when it has no name, and
        # that check name is what a branch rule requires.
        named = re.search(r"^    name: (.+?)\s*$", job, re.MULTILINE)
        found[key] = (named.group(1) if named else key, line.group(1))
    return found


def test_ci_runs_every_job_on_its_github_hosted_runner():
    jobs = jobs_in("ci.yml")
    assert REQUIRED_CHECKS <= {check for check, _ in jobs.values()}
    assert {key: runner for key, (_, runner) in jobs.items()} == HOSTED_RUNNERS
