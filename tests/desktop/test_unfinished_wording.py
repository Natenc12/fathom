"""The window's fallback for a request the helper could not finish is the helper's own text (#359).

The window writes no wording of its own for the library's answers, so when a reply carries no
message, desktop/main-helper.ts falls back to exactly what the helper says in that case.
"""

from __future__ import annotations

import re
from pathlib import Path

from gct.library import helper

ROOT = Path(__file__).resolve().parents[2]
WINDOW = (ROOT / "desktop" / "main-helper.ts").read_text(encoding="utf-8")


def test_the_windows_unfinished_text_is_the_helpers():
    assert re.findall(r'export const unfinished =\s*"([^"]+)";', WINDOW) == [helper.UNFINISHED]
