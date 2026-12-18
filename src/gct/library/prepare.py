from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from gct.library.store import Library, LibraryError
from gct.search.model import ModelError, load

PROBE = "What is base flow?"


def prepare(path: Path) -> dict[str, object]:
    with Library(path) as library:
        classes = len(library.list_classes())
    dimensions = int(load().embed([PROBE]).shape[1])
    return {"ok": True, "classes": classes, "dimensions": dimensions}


def main(argv: Sequence[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m gct.library.prepare",
        description="Open the library at PATH, making an empty one if there is none, and check "
        "that the search model runs. Prints one JSON line.",
    )
    parser.add_argument("--library", metavar="PATH", required=True)
    arguments = parser.parse_args(list(argv))
    try:
        reply = prepare(Path(arguments.library))
    except (LibraryError, ModelError) as error:
        reply = {"ok": False, "error": str(error)}
    print(json.dumps(reply))
    return 0 if reply["ok"] is True else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
