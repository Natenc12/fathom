"""The Python suite reaches the template's merge gate as check runs named `check`.

The gate (review/gate.ts) merges a pull request by itself only when every check run with the name
review/github.ts gives has passed on its newest commit. It sees only check runs that exist. A job
that waits on another job (`needs:`) gets its check run only when it starts, so until then the gate
cannot see it and may merge without it. So every job in ci.yml carries that name and waits on none.
"""

from __future__ import annotations

import re
from fnmatch import fnmatch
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


def test_ci_has_jobs():
    assert jobs()


def test_every_job_carries_the_name_the_gate_reads():
    misnamed = {key: display_name(job) for key, job in jobs().items()}
    assert misnamed == {key: gate_check_name() for key in misnamed}


def test_no_job_waits_on_another():
    waiting = [key for key, job in jobs().items() if re.search(r"^    needs:", job, re.MULTILINE)]
    assert waiting == []


def run_lines(job: str) -> list[str]:
    lines = job.split("\n")
    found: list[str] = []
    for at, line in enumerate(lines):
        step = re.match(r"^( *)(?:- )?run: ?(.*)$", line)
        if not step:
            continue
        indent, value = len(step.group(1)), step.group(2).strip()
        if value[:1] not in ("|", ">"):
            found.append(value)
            continue
        for following in lines[at + 1 :]:
            if following.strip() and len(following) - len(following.lstrip()) <= indent:
                break
            found.append(following.strip())
    return [re.sub(r"(^|\s)#.*$", "", each).strip() for each in found]


def test_every_desktop_window_test_is_run_by_a_job():
    specs = sorted(found.relative_to(ROOT).as_posix() for found in ROOT.glob("desktop/*.spec.ts"))
    runners = [
        line for job in jobs().values() for line in run_lines(job) if "checks/run-tests.ts" in line
    ]
    run = {each.strip("\"'") for line in runners for each in re.findall(r"desktop/\S+", line)}
    assert [spec for spec in specs if not any(fnmatch(spec, each) for each in run)] == []
