from __future__ import annotations

import ast
from pathlib import Path

import gct.providers

PROVIDERS = Path(gct.providers.__file__).parent


def imported_modules(path: Path) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            package = ["gct", "providers"][: 3 - node.level] if node.level else []
            module = ".".join([*package, *filter(None, [node.module])])
            names.add(module)
            names.update(f"{module}.{alias.name}" for alias in node.names)
    return names


def grounder_imports(names: set[str]) -> set[str]:
    return {name for name in names if (name + ".").startswith("gct.grounder.")}


def test_no_provider_imports_the_grounder_that_owns_the_prompt_and_the_citations() -> None:
    found = {
        path.name: grounder_imports(imported_modules(path))
        for path in sorted(PROVIDERS.glob("*.py"))
    }
    assert {name: bad for name, bad in found.items() if bad} == {}


def test_the_check_sees_every_way_of_importing_the_grounder(tmp_path: Path) -> None:
    module = tmp_path / "planted.py"
    module.write_text(
        "import gct.grounder.answer\n"
        "from gct import grounder\n"
        "from ..grounder import answer\n"
        "from . import base\n"
        "from gct.grounderly import x\n"
        "from gct.providers.base import Message\n"
    )
    assert grounder_imports(imported_modules(module)) == {
        "gct.grounder.answer",
        "gct.grounder",
    }
