"""The pytest plugin `tools/audit.py` loads into every test run it starts (`-p audit_plugin`).

It writes one JSON line per event to the file named by GCT_AUDIT_OUT: each test that starts, each
test or test file that fails, and at the end the session's exit status. With GCT_AUDIT_SELECT it
runs only the tests listed in that file. With GCT_AUDIT_CONTEXTS=1 (the coverage control run) it
names coverage's context after the running test, and points any Python process a test starts at
the coverage settings in GCT_AUDIT_CHILD_RC, which name that process's context after the test too.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

_CONTEXTS = os.environ.get("GCT_AUDIT_CONTEXTS") == "1"


def _write(record: dict) -> None:
    with open(os.environ["GCT_AUDIT_OUT"], "a", encoding="utf-8") as out:
        out.write(json.dumps(record) + "\n")


def pytest_configure(config: pytest.Config) -> None:
    if _CONTEXTS:
        os.environ["COVERAGE_PROCESS_START"] = os.environ["GCT_AUDIT_CHILD_RC"]


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    listed = os.environ.get("GCT_AUDIT_SELECT")
    if not listed:
        return
    wanted = set(Path(listed).read_text(encoding="utf-8").splitlines())
    dropped = [item for item in items if item.nodeid not in wanted]
    if dropped:
        config.hook.pytest_deselected(items=dropped)
        items[:] = [item for item in items if item.nodeid in wanted]


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_protocol(item: pytest.Item, nextitem: pytest.Item | None):
    _write({"started": item.nodeid})
    cov = None
    if _CONTEXTS:
        import coverage

        cov = coverage.Coverage.current()
        cov.switch_context(item.nodeid)
        os.environ["GCT_AUDIT_TEST"] = item.nodeid
    try:
        yield
    finally:
        if cov is not None:
            cov.switch_context("")
            del os.environ["GCT_AUDIT_TEST"]


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    if report.failed:
        _write({"failed": report.nodeid})


def pytest_collectreport(report: pytest.CollectReport) -> None:
    if report.failed:
        _write({"failed": report.nodeid})


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    _write({"exit": int(exitstatus)})
