"""Code from a pull request runs only on the runner pool that holds no secrets.

The owner's Mac runs two pools of self-hosted runners, each under its own macOS user. Runners keep
their files between jobs, so a job that installs or tests a pull request's code could leave files
behind for the next job on the same user. `factory-mac-pr` runs pull-request code and holds no
secrets. `factory-mac`, the other pool, ran only main's code, for the retired template's reviewer
and merge gate. Every job in ci.yml runs a pull request's code, so every one runs on
`factory-mac-pr`.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"
PULL_REQUEST_POOL = "[self-hosted, factory-mac-pr]"


def runs_on(workflow: str) -> dict[str, str]:
    text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.MULTILINE)
    found = {}
    for name, job in zip(parts[1::2], parts[2::2], strict=True):
        line = re.search(r"^    runs-on: (.+?)\s*$", job, re.MULTILINE)
        assert line, f"{workflow}: job {name} names no runner"
        found[name] = line.group(1)
    return found


def test_ci_runs_the_pull_requests_code_on_the_pull_request_pool():
    jobs = runs_on("ci.yml")
    assert jobs
    assert jobs == {name: PULL_REQUEST_POOL for name in jobs}
