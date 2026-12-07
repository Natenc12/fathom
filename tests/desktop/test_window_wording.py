"""The window's fallback for an unfinished request is the helper's own text (#345).

desktop/main-helper.ts shows this text when a reply says a request failed but carries no message.
The window writes no wording of its own for a failure, so the two copies must stay the same.
"""

from __future__ import annotations

import re
from pathlib import Path

from gct.library import helper

ROOT = Path(__file__).resolve().parents[2]
WINDOW = (ROOT / "desktop" / "main-helper.ts").read_text(encoding="utf-8")


def test_the_windows_unfinished_text_is_the_helpers():
    found = re.findall(r'const unfinished =\s*"([^"]+)";', WINDOW)
    assert found == [helper.UNFINISHED]
