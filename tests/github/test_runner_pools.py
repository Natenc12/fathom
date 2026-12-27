"""Code from a pull request runs on GitHub's own machines, never on the owner's Mac.

The jobs in ci.yml check out and run a pull request's code. A self-hosted runner would run that
code on the owner's Mac, which keeps files between jobs, so each job names a standard GitHub-hosted
runner instead, a fresh machine for each job. `check`, `desktop-lint` and a pull request's
`desktop-windows` run on Linux, `ubuntu-26.04`, and `desktop-parts` on Intel Macs,
`macos-26-intel`, because GitHub's Apple silicon Macs ran short: jobs waiting for one were cancelled
after 15 minutes with no machine. A run on main has a share of `desktop-windows` on those Macs too.
`desktop-parts` stays on Macs for the layout, which is measured with the Mac's own fonts, for the
speech helper, and for the Python tests that only run on one: tests/gct/library/test_library_open.py
checks two macOS ways of writing the owner's home folder, other capitals and the firmlink, and skips
each one the disk does not have. `desktop` only says
whether every job behind it passed. `check` and `desktop` are the check names main's branch rule
requires, so both jobs have to stay.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import tomllib
from pathlib import Path

import pytest
from packaging.markers import Marker
from packaging.tags import compatible_tags, cpython_tags, mac_platforms
from packaging.utils import parse_wheel_filename

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"
HOSTED_RUNNERS = {
    "check": "ubuntu-26.04",
    "desktop-lint": "ubuntu-26.04",
    "desktop-windows": "${{ matrix.runner }}",
    "desktop-parts": "macos-26-intel",
    "desktop": "ubuntu-26.04",
}
WINDOW_PARTS_ON_LINUX = {"redraw-1": "ubuntu-26.04", "redraw-2": "ubuntu-26.04"}
WINDOW_PARTS_ON_MAIN = WINDOW_PARTS_ON_LINUX | {
    "others-1": "macos-26-intel",
    "others-2": "macos-26-intel",
}
REQUIRED_CHECKS = {"check", "desktop"}

# What `uv sync` on the desktop job's runner matches a wheel and a dependency marker against:
# macOS 26 on an Intel processor, CPython 3.14 as UV_PYTHON pins it in ci.yml.
INTEL_MAC = list(mac_platforms((26, 0), "x86_64"))
INTEL_MAC_WHEEL_TAGS = {
    *cpython_tags((3, 14), platforms=INTEL_MAC),
    *compatible_tags((3, 14), interpreter="cp314", platforms=INTEL_MAC),
}
INTEL_MAC_MARKERS = {
    "sys_platform": "darwin",
    "platform_system": "Darwin",
    "os_name": "posix",
    "platform_machine": "x86_64",
    "implementation_name": "cpython",
    "platform_python_implementation": "CPython",
    "python_version": "3.14",
    "python_full_version": "3.14.0",
    "extra": "",
}


def job_texts(workflow: str) -> dict[str, str]:
    """Each job's lines in the workflow, by its key, which is unique where a name need not be."""
    text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
    body = text.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2], strict=True))


def jobs_in(workflow: str) -> dict[str, tuple[str, str]]:
    """Each job, by its key, with the check name GitHub reports for it and the runner it names."""
    found = {}
    for key, job in job_texts(workflow).items():
        line = re.search(r"^    runs-on: (.+?)\s*$", job, re.MULTILINE)
        assert line, f"{workflow}: job {key} names no runner"
        # GitHub reports a job's check under its name, or under its key when it has no name, and
        # that check name is what a branch rule requires.
        named = re.search(r"^    name: (.+?)\s*$", job, re.MULTILINE)
        found[key] = (named.group(1) if named else key, line.group(1))
    return found


def locked_packages_with_no_intel_mac_build() -> set[str]:
    """The packages `uv sync --extra dev` installs on an Intel Mac that uv.lock has no wheel for.

    Walks the lock from the project with its dev extra, keeping each dependency whose marker
    holds on an Intel Mac, as uv does, and the project itself, which uv builds, is left out.
    """
    lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    packages = {package["name"]: package for package in lock["package"]}
    project = next(name for name, package in packages.items() if "editable" in package["source"])
    seen = {(project, ("dev",))}
    todo = [(project, ("dev",))]
    while todo:
        name, extras = todo.pop()
        package = packages[name]
        edges = list(package.get("dependencies", []))
        for extra in extras:
            edges += package.get("optional-dependencies", {}).get(extra, [])
        for edge in edges:
            if "marker" in edge and not Marker(edge["marker"]).evaluate(INTEL_MAC_MARKERS):
                continue
            step = (edge["name"], tuple(edge.get("extra", ())))
            if step not in seen:
                seen.add(step)
                todo.append(step)
    installed = {name for name, _ in seen} - {project}
    return {
        name
        for name in installed
        if not any(
            parse_wheel_filename(wheel["url"].rsplit("/", 1)[1])[3] & INTEL_MAC_WHEEL_TAGS
            for wheel in packages[name].get("wheels", [])
        )
    }


def test_ci_runs_every_job_on_its_github_hosted_runner():
    jobs = jobs_in("ci.yml")
    assert REQUIRED_CHECKS <= {check for check, _ in jobs.values()}
    assert {key: runner for key, (_, runner) in jobs.items()} == HOSTED_RUNNERS
    windows = job_texts("ci.yml")["desktop-windows"]
    [(on_main, on_a_pull_request)] = re.findall(
        r"^        include: \$\{\{ fromJSON\(github\.event_name != 'pull_request'"
        r" && '(.+)' \|\| '(.+)'\) \}\}$",
        windows,
        re.MULTILINE,
    )
    for parts, wanted in (
        (on_main, WINDOW_PARTS_ON_MAIN),
        (on_a_pull_request, WINDOW_PARTS_ON_LINUX),
    ):
        assert {each["part"]: each["runner"] for each in json.loads(parts)} == wanted


def test_every_job_checks_its_runner_before_the_code_is_on_the_machine():
    jobs = job_texts("ci.yml")
    for key in jobs.keys() - {"desktop"}:
        steps = re.split(r"^      - ", jobs[key], flags=re.MULTILINE)[1:]
        checkout = next(
            at for at, step in enumerate(steps) if step.startswith("uses: actions/checkout")
        )
        assert checkout == 1, (
            f"ci.yml: {key} has to check its runner in the step before the checkout"
        )
        assert '"$RUNNER_ENVIRONMENT/' in steps[0] and "github-hosted/" in steps[0], key
    assert "uses:" not in jobs["desktop"]


@pytest.mark.parametrize(
    ("event", "ref", "passes"),
    [
        ("workflow_dispatch", "refs/heads/main", True),
        ("workflow_dispatch", "refs/heads/other", False),
        ("pull_request", "refs/pull/1/merge", True),
        ("push", "refs/heads/main", True),
    ],
)
def test_a_run_started_by_hand_passes_only_on_main(event: str, ref: str, passes: bool):
    """It reports the names main's rule requires, but skips the check against a pull request's
    base.
    """
    step = job_texts("ci.yml")["check"].split("        run: |\n", 1)[1].split("\n\n", 1)[0]
    script = "\n".join(line.strip() for line in step.splitlines())
    runner = {"RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64"}
    env = {**os.environ, **runner, "GITHUB_EVENT_NAME": event, "GITHUB_REF": ref}
    done = subprocess.run(["bash", "-e", "-c", script], env=env, check=False, capture_output=True)
    assert (done.returncode == 0) is passes


def test_the_desktop_job_leaves_out_only_the_packages_an_intel_mac_has_no_build_for():
    """A package with no Intel Mac wheel stops the desktop job's install, or makes it build one
    from source; one left out that has a wheel is missing from the tests for no reason.
    """
    sync = re.search(
        r"^\s+run: (uv sync .+?)\s*$", job_texts("ci.yml")["desktop-parts"], re.MULTILINE
    )
    assert sync, "ci.yml: the desktop-parts job has no uv sync step"
    left_out = set(re.findall(r"--no-install-package (\S+)", sync.group(1)))

    assert left_out == locked_packages_with_no_intel_mac_build()


NOT_PASSED = ["failure", "cancelled", "skipped", ""]


@pytest.mark.parametrize(
    ("results", "passes"),
    [
        (("success", "success", "success"), True),
        *[((bad, "success", "success"), False) for bad in NOT_PASSED],
        *[(("success", bad, "success"), False) for bad in NOT_PASSED],
        *[(("success", "success", bad), False) for bad in NOT_PASSED],
    ],
)
def test_desktop_passes_only_when_every_job_behind_it_passed(
    results: tuple[str, str, str], passes: bool
):
    """GitHub counts a skipped required check as passed and skips a job whose needs failed, so
    the job has to run whatever happened and fail by itself.
    """
    jobs = job_texts("ci.yml")
    job = jobs["desktop"]
    behind = {"LINT": "desktop-lint", "WINDOWS": "desktop-windows", "PARTS": "desktop-parts"}
    assert {"check", "desktop", *behind.values()} == set(jobs)
    assert f"    needs: [{', '.join(behind.values())}]\n" in job
    assert re.search(r"^    if: always\(\)$", job, re.MULTILINE)
    for name, key in behind.items():
        assert f"{name}: ${{{{ needs.{key}.result }}}}\n" in job
        assert "continue-on-error" not in job + jobs[key]

    script = "\n".join(line.strip() for line in job.split("        run: |\n", 1)[1].splitlines())
    env = dict(zip(behind, results, strict=True))
    done = subprocess.run(["bash", "-e", "-c", script], env=env, check=False)
    assert (done.returncode == 0) is passes


def test_no_job_behind_desktop_can_be_left_without_its_work():
    """A step with a mistyped condition, or a part the matrix leaves out, is skipped and passes."""
    jobs = job_texts("ci.yml")
    lint, windows, parts = (jobs[f"desktop-{name}"] for name in ("lint", "windows", "parts"))
    assert set(re.findall(r"^\s+if: (.+)$", parts, re.MULTILINE)) == {"matrix.part == 'rest'"}
    assert not re.search(r"^\s+if:", lint + windows, re.MULTILINE)
    assert "- run: npx tsc --noEmit\n" in lint
    assert "- run: npx eslint . --max-warnings 0 --flag" in lint
    assert not re.search(r"^\s+(exclude|include):", parts, re.MULTILINE)
    assert re.findall(r"^    strategy:\n(?: {6}.+\n)+", windows, re.MULTILINE) == [
        "    strategy:\n      fail-fast: false\n      matrix:\n"
        + "".join(re.findall(r"^        include: .+\n", windows, re.MULTILINE))
    ], "the parts are the list above and nothing takes one away"
    for job in (windows, parts):
        tests = job.split("- run: node checks/run-tests.ts --part ${{ matrix.part }}\n", 1)[1]
        step = tests.split("\n\n", 1)[0]
        assert "if:" not in step
        assert 'FATHOM_REQUIRE_BROWSER: "1"' in step, "or a machine without Chrome skips its checks"
        [seconds] = re.findall(r'FATHOM_TEST_LIMIT_SECONDS: "(\d+)"', step)
        [minutes] = re.findall(r"timeout-minutes: (\d+)", step)
        assert int(seconds) < 60 * int(minutes), "or a run that hangs is ended without a word"
