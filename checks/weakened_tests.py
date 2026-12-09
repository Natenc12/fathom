"""The Python half of checks/weakened-tests.ts: finds pytest tests, makes broken versions of
Python code, and, loaded into pytest with `-p weakened_tests`, serves stand-in files and records
outcomes and the lines run."""

from __future__ import annotations

import ast
import atexit
import json
import os
import re
import sys
from pathlib import Path

SWAPS = "SWAPPED_FILES"
OUTCOMES = "WEAKENED_TESTS_OUTCOMES"
COVERAGE = "WEAKENED_TESTS_COVERAGE"
TREE = "WEAKENED_TESTS_TREE"

COMPARE_SWAPS = {
    ast.Eq: ["!="],
    ast.NotEq: ["=="],
    ast.Lt: ["<=", ">="],
    ast.LtE: ["<", ">"],
    ast.Gt: [">=", "<="],
    ast.GtE: [">", "<"],
    ast.In: ["not in"],
    ast.NotIn: ["in"],
    ast.Is: ["is not"],
    ast.IsNot: ["is"],
}
BINARY_SWAPS = {ast.Add: "-", ast.Sub: "+", ast.Mult: "/", ast.Div: "*"}
METHOD_SWAPS = {
    "startswith": ["endswith"],
    "endswith": ["startswith"],
    "find": ["rfind"],
    "rfind": ["find"],
    "index": ["rindex"],
    "rindex": ["index"],
    "lstrip": ["rstrip"],
    "rstrip": ["lstrip"],
}
DROPPABLE_METHODS = {"strip", "lstrip", "rstrip", "lower", "upper", "casefold"}
BUILTIN_SWAPS = {"any": "all", "all": "any", "min": "max", "max": "min"}


def tests_in(text: str) -> list[dict]:
    found = []

    def add(node: ast.FunctionDef | ast.AsyncFunctionDef, prefix: str) -> None:
        first = min([decorator.lineno for decorator in node.decorator_list] + [node.lineno])
        found.append({"name": prefix + node.name, "firstLine": first, "lastLine": node.end_lineno})

    for node in ast.parse(text).body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and node.name.startswith(
            "test"
        ):
            add(node, "")
        elif isinstance(node, ast.ClassDef) and node.name.startswith("Test"):
            for item in node.body:
                if isinstance(
                    item, ast.FunctionDef | ast.AsyncFunctionDef
                ) and item.name.startswith("test"):
                    add(item, f"{node.name}::")
    return found


def annotations(tree: ast.AST) -> set[int]:
    skipped: set[int] = set()
    for node in ast.walk(tree):
        held = []
        if isinstance(node, ast.arg | ast.AnnAssign):
            held.append(node.annotation)
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            held.append(node.returns)
        for annotation in held:
            if annotation is not None:
                skipped.update(id(inner) for inner in ast.walk(annotation))
    return skipped


def docstrings(tree: ast.AST) -> set[int]:
    found = set()
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(body, list) and body and isinstance(body[0], ast.Expr):
            if isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
                found.add(id(body[0].value))
    return found


def replacements(node: ast.AST, segment, in_format_string: bool) -> list[tuple[ast.AST, str]]:
    if isinstance(node, ast.Compare) and len(node.ops) == 1:
        left, right = segment(node.left), segment(node.comparators[0])
        found = [
            (node, f"{left} {swap} {right}") for swap in COMPARE_SWAPS.get(type(node.ops[0]), [])
        ]
        if isinstance(node.ops[0], ast.Eq):
            found += [
                (node, f"str({left}).startswith(str({right}))"),
                (node, f"str({left}).endswith(str({right}))"),
                (node, f"str({right}) in str({left})"),
            ]
        return found
    if isinstance(node, ast.BoolOp):
        joiner = " or " if isinstance(node.op, ast.And) else " and "
        return [(node, joiner.join(f"({segment(value)})" for value in node.values))]
    if isinstance(node, ast.BinOp) and type(node.op) in BINARY_SWAPS:
        return [
            (node, f"({segment(node.left)}) {BINARY_SWAPS[type(node.op)]} ({segment(node.right)})")
        ]
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
        return [(node, f"({segment(node.operand)})")]
    if isinstance(node, ast.Constant) and not in_format_string:
        if isinstance(node.value, bool):
            return [(node, str(not node.value))]
        if isinstance(node.value, int | float):
            return [(node, "1" if node.value == 0 else "0"), (node, str(node.value + 1))]
        if isinstance(node.value, str) and node.value != "":
            return [(node, '""')]
        return []
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        method = node.func.attr
        found = [
            (node.func, f"{segment(node.func.value)}.{swap}")
            for swap in METHOD_SWAPS.get(method, [])
        ]
        if method in DROPPABLE_METHODS and not node.args:
            found.append((node, f"({segment(node.func.value)})"))
        return found
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in BUILTIN_SWAPS
    ):
        return [(node.func, BUILTIN_SWAPS[node.func.id])]
    if isinstance(node, ast.If | ast.IfExp):
        return [(node.test, "True"), (node.test, "False")]
    if isinstance(node, ast.Expr):
        call = node.value.value if isinstance(node.value, ast.Await) else node.value
        return [(node, "pass")] if isinstance(call, ast.Call) else []
    if (
        isinstance(node, ast.List | ast.Set | ast.Tuple)
        and node.elts
        and isinstance(getattr(node, "ctx", ast.Load()), ast.Load)
    ):
        empty = {ast.List: "[]", ast.Set: "set()", ast.Tuple: "()"}[type(node)]
        return [(node, empty)]
    if isinstance(node, ast.Dict) and node.keys:
        return [(node, "{}")] + [(value, "None") for value in node.values]
    if isinstance(node, ast.keyword):
        return [(node.value, "None")]
    return []


def mutations_of(text: str, lines: set[int]) -> list[dict]:
    tree = ast.parse(text)
    source_lines = text.splitlines(keepends=True)
    skipped = annotations(tree) | docstrings(tree)
    in_format_strings = {
        id(inner)
        for node in ast.walk(tree)
        if isinstance(node, ast.JoinedStr)
        for inner in ast.walk(node)
    }

    def segment(node: ast.AST) -> str:
        return ast.get_source_segment(text, node) or ""

    def column(line: int, offset: int) -> int:
        return len(source_lines[line - 1].encode()[:offset].decode(errors="ignore"))

    found = []
    for node in ast.walk(tree):
        if id(node) in skipped or isinstance(node, ast.Import | ast.ImportFrom):
            continue
        for target, replacement in replacements(node, segment, id(node) in in_format_strings):
            line = getattr(target, "lineno", None)
            if line is None or target.end_lineno != line or line not in lines:
                continue
            found.append(
                {
                    "line": line,
                    "startColumn": column(line, target.col_offset),
                    "endColumn": column(line, target.end_col_offset),
                    "replacement": replacement,
                }
            )
    return sorted(found, key=lambda each: (each["line"], each["startColumn"]))


def serve_stand_ins() -> None:
    manifest = os.environ.get(SWAPS, "")
    if manifest == "":
        return
    swaps = {
        os.path.realpath(file): stand_in
        for file, stand_in in json.loads(Path(manifest).read_text()).items()
    }
    if not swaps:
        return
    import importlib.machinery

    read = importlib.machinery.SourceFileLoader.get_data

    def get_data(self, path):
        stand_in = swaps.get(os.path.realpath(path))
        return Path(stand_in).read_bytes() if stand_in is not None else read(self, path)

    importlib.machinery.SourceFileLoader.get_data = get_data


def record_lines_run() -> None:
    destination = os.environ.get(COVERAGE, "")
    if destination == "":
        return
    tree = os.path.realpath(os.environ.get(TREE, os.getcwd())) + os.sep
    hits: dict[str, dict[int, int]] = {}
    inside: dict[str, str | None] = {}

    def file_in_tree(name: str) -> str | None:
        if name not in inside:
            real = os.path.realpath(name)
            relative = real[len(tree) :] if real.startswith(tree) else None
            if relative is not None and (
                relative.startswith(".venv") or "site-packages" in relative
            ):
                relative = None
            inside[name] = relative
        return inside[name]

    def count(name: str, line: int) -> bool:
        relative = file_in_tree(name)
        if relative is None:
            return False
        lines = hits.setdefault(relative, {})
        lines[line] = lines.get(line, 0) + 1
        return True

    monitoring = getattr(sys, "monitoring", None)
    if monitoring is not None:
        tool = monitoring.COVERAGE_ID
        monitoring.use_tool_id(tool, "weakened-tests")

        def on_line(code, line):
            return None if count(code.co_filename, line) else monitoring.DISABLE

        monitoring.register_callback(tool, monitoring.events.LINE, on_line)
        monitoring.set_events(tool, monitoring.events.LINE)
    else:

        def trace(frame, event, _argument):
            if event == "call":
                return trace if file_in_tree(frame.f_code.co_filename) is not None else None
            if event == "line":
                count(frame.f_code.co_filename, frame.f_lineno)
            return trace

        import threading

        threading.settrace(trace)
        sys.settrace(trace)

    def write() -> None:
        if monitoring is not None:
            monitoring.set_events(monitoring.COVERAGE_ID, 0)
        sys.settrace(None)
        with open(destination, "w") as out:
            for file, lines in sorted(hits.items()):
                out.write(f"SF:{file}\n")
                out.writelines(f"DA:{line},{times}\n" for line, times in sorted(lines.items()))
                out.write("end_of_record\n")

    atexit.register(write)


def test_name(nodeid: str) -> str:
    return re.sub(r"\[.*\]$", "", nodeid.split("::", 1)[-1])


def pytest_runtest_logreport(report) -> None:
    destination = os.environ.get(OUTCOMES, "")
    if destination == "" or not (report.when == "call" or report.failed or report.skipped):
        return
    name = test_name(report.nodeid)
    with open(destination, "a") as out:
        out.write(
            json.dumps({"name": name, "passed": report.passed and report.when == "call"}) + "\n"
        )


def pytest_deselected(items) -> None:
    destination = os.environ.get(OUTCOMES, "")
    if destination == "":
        return
    with open(destination, "a") as out:
        for item in items:
            out.write(json.dumps({"name": test_name(item.nodeid), "keptOut": True}) + "\n")


if __name__ == "__main__":
    question = json.load(sys.stdin)
    if sys.argv[1:] == ["tests"]:
        json.dump(tests_in(question["text"]), sys.stdout)
    elif sys.argv[1:] == ["mutations"]:
        json.dump(mutations_of(question["text"], set(question["lines"])), sys.stdout)
    else:
        raise SystemExit(
            "usage: weakened_tests.py tests|mutations, with the question as JSON on stdin"
        )
else:
    serve_stand_ins()
    record_lines_run()
