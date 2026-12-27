"""Fixtures shared across every test package.

Home to the `live_*` fixtures, which build a REAL model provider, and to the hook that marks any
test taking one as `live`. pytest only exposes a conftest to its own directory and below, so
fixtures every suite may need live at the root.
"""

from __future__ import annotations

import os

import pytest


def pytest_configure(config):
    """Pin the search model's folder before any test moves HOME, and keep its library quiet.

    The merge check sets `GCT_MODEL_DIR=~/.cache/gct-models`, and many tests point HOME at a
    temporary folder. Left as written, `~` would then name the temporary home, and the model would
    be "missing" in exactly the tests that need it.
    """
    from gct.search import model

    os.environ[model.MODEL_DIR_ENV] = str(model.default_root().absolute())
    os.environ[model.NO_REPORTS_ENV] = "1"


def pytest_collection_modifyitems(items):
    """Apply the `live` marker to every test that requests a `live_*` fixture.

    The marker is DERIVED from the dependency, never hand-declared — the promise the marker's
    own registration text made (pyproject.toml; epic #9's pass-2 flag). Hand-declared, `live`
    fails in two directions at once: a real-model test that FORGETS the mark runs in CI, which
    has no Claude login (red for the wrong reason), and one that carries it silently leaves CI
    coverage. Deriving from the fixture leaves no second copy to drift. The prefix is
    the convention: constructing a REAL provider client is what makes a test paid, so every such
    fixture lives in this file and is named `live_*`. The edge this cannot cover: a test that
    builds a real client inline, without taking such a fixture, gets no mark. Take the fixture
    and it stays true.
    """
    for item in items:
        fixturenames = getattr(item, "fixturenames", ())
        if any(name.startswith("live_") for name in fixturenames):
            item.add_marker("live")


@pytest.fixture(autouse=True)
def made_up_home(request, tmp_path_factory, monkeypatch):
    """A made-up home folder for every test that does not call Claude for real.

    Opening the usual library moves it into Fathom's folder and later deletes its old upgrade
    copies, so a test run from the owner's own checkout must never find the owner's own. A `live`
    test keeps the real home, because the Claude login it needs is kept there.
    """
    if "live" not in request.keywords:
        monkeypatch.setenv("HOME", str(tmp_path_factory.mktemp("home")))


@pytest.fixture
def live_claude_generator():
    """The REAL Claude provider, on this Mac's own Claude login. Taking it makes a test `live`.

    No key and no money: it draws from the owner's Claude plan limits instead. Skips without the
    Claude Agent SDK installed (`uv sync --extra claude`).
    """
    pytest.importorskip("claude_agent_sdk", reason="the Claude Agent SDK is not installed")
    from gct.providers.claude import ClaudeGeneration

    return ClaudeGeneration()


@pytest.fixture
def search_model():
    """The pinned search model (#281), loaded as the tutor loads it.

    Skips without it locally; with `GCT_REQUIRE_MODEL=1`, as the merge check sets, a missing model
    fails instead. Tests whose results depend on search by meaning take it, so they never quietly
    run on the keyword-only fallback.
    """
    from gct.search import meaning, model

    try:
        return meaning.load_model()
    except model.ModelMissingError:
        if os.environ.get("GCT_REQUIRE_MODEL") == "1":
            raise
        pytest.skip("needs the search model: run `uv run python -m gct.search.model` first")


@pytest.fixture
def no_search_model(tmp_path_factory, monkeypatch):
    """Point the tutor at an empty model folder, so search by meaning is off (#282)."""
    monkeypatch.setenv("GCT_MODEL_DIR", str(tmp_path_factory.mktemp("no-search-model")))


@pytest.fixture
def owner_home(tmp_path, monkeypatch):
    """A made-up real home folder, so a test never looks in the owner's own (#320)."""
    home = tmp_path / "owner"
    home.mkdir()
    monkeypatch.setattr("gct.sandbox.real_home", lambda: home)
    return home


def _checkout(home, monkeypatch, *, worktree: bool):
    checkout = home / "repos" / ("t320" if worktree else "fathom")
    package = checkout / "src" / "gct"
    package.mkdir(parents=True)
    if worktree:
        (checkout / ".git").write_text("gitdir: /elsewhere/.git/worktrees/t320\n")
    else:
        (checkout / ".git").mkdir()
    monkeypatch.setattr("gct.sandbox._CODE", package / "sandbox.py")
    return checkout


@pytest.fixture
def fake_sandbox(owner_home, monkeypatch):
    """The tutor's code runs from a git worktree under `owner_home`."""
    return _checkout(owner_home, monkeypatch, worktree=True)


@pytest.fixture
def normal_checkout(owner_home, monkeypatch):
    """The tutor's code runs from a normal checkout (a `.git` folder) under `owner_home`."""
    return _checkout(owner_home, monkeypatch, worktree=False)
