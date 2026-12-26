"""Code from a pull request runs on GitHub's own machines, never on the owner's Mac.

The jobs in ci.yml check out and run a pull request's code. A self-hosted runner would run that
code on the owner's Mac, which keeps files between jobs, so each job names a standard GitHub-hosted
runner instead, a fresh machine for each job. `check` runs on Linux, `ubuntu-26.04`, and
`desktop-parts` on Intel Macs, `macos-26-intel`, because GitHub's Apple silicon Macs ran short: jobs
waiting for one were cancelled after 15 minutes with no machine. They stay on Macs for the Python
tests that only run on one: tests/gct/library/test_library_open.py checks two macOS ways of writing
the owner's home folder, other capitals and the firmlink, and skips each one the disk does not have.
`desktop` only says whether every part passed. `check` and `desktop` are the check names main's
branch rule requires, so both jobs have to stay.
"""

from __future__ import annotations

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
    "desktop-parts": "macos-26-intel",
    "desktop": "ubuntu-26.04",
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


@pytest.mark.parametrize(
    ("result", "passes"),
    [("success", True), ("failure", False), ("cancelled", False), ("skipped", False), ("", False)],
)
def test_desktop_passes_only_when_every_part_on_the_macs_passed(result: str, passes: bool):
    """GitHub counts a skipped required check as passed and skips a job whose needs failed, so
    the job has to run whatever happened and fail by itself.
    """
    job = job_texts("ci.yml")["desktop"]
    assert re.search(r"^    needs: desktop-parts$", job, re.MULTILINE)
    assert re.search(r"^    if: always\(\)$", job, re.MULTILINE)
    assert "PARTS: ${{ needs.desktop-parts.result }}\n" in job
    assert "continue-on-error" not in job + job_texts("ci.yml")["desktop-parts"]

    script = "\n".join(line.strip() for line in job.split("        run: |\n", 1)[1].splitlines())
    done = subprocess.run(["bash", "-e", "-c", script], env={"PARTS": result}, check=False)
    assert (done.returncode == 0) is passes


def test_no_part_on_the_macs_can_be_left_without_its_work():
    """A step with a mistyped condition, or a part the matrix leaves out, is skipped and passes."""
    parts = job_texts("ci.yml")["desktop-parts"]
    assert set(re.findall(r"^\s+if: (.+)$", parts, re.MULTILINE)) == {"matrix.part == 'rest'"}
    assert not re.search(r"^\s+(exclude|include):", parts, re.MULTILINE)
    tests = parts.split("- run: node checks/run-tests.ts --part ${{ matrix.part }}\n", 1)[1]
    step = tests.split("\n\n", 1)[0]
    assert "if:" not in step
    assert 'FATHOM_REQUIRE_BROWSER: "1"' in step, "or a Mac without Chrome skips its window checks"
