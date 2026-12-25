"""The window's idea of the usual library is the tutor command's (#342).

desktop/main-helper.ts treats a user as new, and gives the window an empty class list, when
GCT_LIBRARY is unset and the usual library file does not exist. That file and that variable must
be the ones the helper itself uses, or the window would call a user new while the helper reads a
library elsewhere. The usual library is in Fathom's folder, or still in the home folder when it
could not be moved. The window looks at the home folder first: a library being moved at that
moment is then seen in one place or the other.
"""

from __future__ import annotations

import re
from pathlib import Path

from gct.library import cli, usual

ROOT = Path(__file__).resolve().parents[2]
WINDOW = (ROOT / "desktop" / "main-helper.ts").read_text(encoding="utf-8")


def test_the_window_looks_for_the_helpers_usual_library_in_both_its_places():
    found = re.findall(r'path\.join\(homedir\(\), "([^"]+)"\)', WINDOW)
    assert found == [usual.OLD, usual.NEW]
    assert f"~/{usual.NEW}" == cli.DEFAULT_LIBRARY


def test_the_window_reads_the_helpers_library_variable():
    assert re.findall(r'process\.env\["([A-Z_]+)"\]', WINDOW) == [cli.LIBRARY_ENV]
