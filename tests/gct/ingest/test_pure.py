from __future__ import annotations

import ast
from pathlib import Path

import gct.ingest

INGEST = Path(gct.ingest.__file__).parent


def imported_modules(path: Path) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            package = ["gct", "ingest"][: 3 - node.level] if node.level else []
            names.add(".".join([*package, *filter(None, [node.module])]))
    return names


def outside_ingest(names: set[str]) -> set[str]:
    return {
        name
        for name in names
        if name.split(".")[0] == "sqlite3"
        or (name.split(".")[0] == "gct" and not (name + ".").startswith("gct.ingest."))
    }


def test_ingest_reads_no_library_and_no_database() -> None:
    found = {
        path.name: outside_ingest(imported_modules(path)) for path in sorted(INGEST.glob("*.py"))
    }
    assert {name: bad for name, bad in found.items() if bad} == {}


def test_the_check_sees_a_database_or_library_import(tmp_path: Path) -> None:
    module = tmp_path / "planted.py"
    module.write_text(
        "import pathlib, sqlite3\n"
        "from gct.ingest.parse import ParsedUnit\n"
        "from . import chunk\n"
        "from gct.ingestion import x\n"
        "from gct.library.store import Library\n"
        "from ..search import keyword\n"
    )
    assert outside_ingest(imported_modules(module)) == {
        "sqlite3",
        "gct.ingestion",
        "gct.library.store",
        "gct.search",
    }
