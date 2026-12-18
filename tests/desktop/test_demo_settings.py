"""The demo app starts its helper with the tutor's own setting names and modules.

desktop/install.ts gives the demo's helper fixed settings: the stand-in provider, the demo's own
library and the app's own search model. Each name must be the one the tutor reads, or the demo
would quietly fall back to the usual library, the usual model folder or Claude.
"""

from __future__ import annotations

import importlib.util
import re
from pathlib import Path

from gct.library import cli
from gct.providers import active
from gct.search import model

ROOT = Path(__file__).resolve().parents[2]
INSTALL = (ROOT / "desktop" / "install.ts").read_text(encoding="utf-8")


def _constant(name: str) -> list[str]:
    return re.findall(rf'export const {name} = "([^"]+)";', INSTALL)


def _demo_settings() -> str:
    found = re.search(r"export function demoEnvironment\(.*?\n\}\n", INSTALL, re.DOTALL)
    assert found is not None
    return found.group(0)


def test_the_demo_sets_the_tutors_own_provider_library_and_model_settings():
    settings = _demo_settings()

    assert re.findall(r"^\t\t(\[?\w+\]?):", settings, re.MULTILINE) == [
        "HOME",
        "TMPDIR",
        "PATH",
        active.PROVIDERS_ENV,
        cli.LIBRARY_ENV,
        "[modelFolderVariable]",
    ]
    assert _constant("modelFolderVariable") == [model.MODEL_DIR_ENV]
    assert re.findall(rf'{active.PROVIDERS_ENV}: "(\w+)"', settings) == [active.STANDIN]


def test_the_demo_starts_modules_the_tutor_has():
    for name in ("helperModule", "prepareModule"):
        [module] = _constant(name)
        assert importlib.util.find_spec(module) is not None, module
