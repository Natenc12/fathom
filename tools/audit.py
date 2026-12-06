"""Planted-bug audit (#202): how many small bugs in src/gct do the tests notice?

`run` picks bugs from a fixed seed (flip a comparison, swap and/or, drop a `not`, flip True/False,
add one to a number, return nothing, remove a raise, negate an `if`, delete a call) and adds the
hand-written SQL bugs in tools/audit_sql_bugs.json, which the picker cannot make. It first runs
mypy and the whole suite on the unchanged code in a scratch copy and stops if either fails. Then
it plants each bug in its own fresh copy, runs mypy (no cache) and the tests, and records every
test that failed. By default it runs only the tests that ran the bugged line in the control run,
in the test's own process or in a Python process it started. A bug outside any function, or on a
line that ran outside any test (at import or while pytest collected), runs the whole suite, and
`--full` runs it for every bug. The copies use a throwaway home folder, the free stand-in model
and no network. The baseline for the current tree is tools/audit_baseline.json.

`report` prints saved results: the catch rate per package and the bugs no test caught. With
`--without PATH ...` it answers "what if these tests were deleted?" from the saved results,
without running anything: it lists the catches no remaining test makes.

A pull request that deletes tests of code that stays puts that lost-catch list in its
description, with a reason for each:
    uv run python tools/audit.py report tools/audit_baseline.json --without <deleted tests>

Compare results only on the same bugs (same seed, same tree), never as two percentages.

    uv run python tools/audit.py run                 # 200 bugs, results in .audit/results.json
    uv run python tools/audit.py run --full          # every bug against the whole suite
    uv run python tools/audit.py report --without tests/gct/library
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PACKAGE = Path("src/gct")
SQL_BUGS = HERE / "audit_sql_bugs.json"
RESULTS = Path(".audit/results.json")
DEFAULT_SEED = 202
DEFAULT_COUNT = 200
NOWHERE = "http://127.0.0.1:9"
DROPPED_PREFIXES = ("GCT_", "ANTHROPIC_", "CLAUDE", "COV", "PYTEST_", "MYPY", "XDG_")
DROPPED = {"PYTHONPATH", "PYTHONSTARTUP", "NO_PROXY", "no_proxy"}

SWAP = {
    "==": "!=",
    "!=": "==",
    "<=": "<",
    ">=": ">",
    "<": "<=",
    ">": ">=",
    "is not": "is",
    "is": "is not",
    "not in": "in",
    "in": "not in",
}
OPERATOR = {
    ast.Eq: "==",
    ast.NotEq: "!=",
    ast.Lt: "<",
    ast.LtE: "<=",
    ast.Gt: ">",
    ast.GtE: ">=",
    ast.Is: "is",
    ast.IsNot: "is not",
    ast.In: "in",
    ast.NotIn: "not in",
}
UNRUN_FIELDS = {"annotation", "returns", "type_params"}


class AuditError(Exception):
    pass


@dataclass(frozen=True)
class Bug:
    key: str
    file: str
    line: int
    kind: str
    start: int
    end: int
    old: str
    new: str
    first: int
    last: int
    module_level: bool

    @property
    def package(self) -> str:
        parts = Path(self.file).relative_to(PACKAGE).parts
        return parts[0] if len(parts) > 1 else "gct"


def _header(node: ast.stmt | ast.excepthandler) -> tuple[int, int]:
    first = min([node.lineno, *(d.lineno for d in getattr(node, "decorator_list", []))])
    body = getattr(node, "body", None)
    if isinstance(body, list) and body:
        return first, max(node.lineno, body[0].lineno - 1)
    cases = getattr(node, "cases", None)
    if cases:
        return first, max(node.lineno, cases[0].pattern.lineno - 1)
    return first, node.end_lineno or node.lineno


class _Finder:
    def __init__(self, rel: str, raw: bytes):
        self.rel = rel
        self.raw = raw
        self.starts = [0]
        for line in raw.splitlines(keepends=True):
            self.starts.append(self.starts[-1] + len(line))
        self.found: list[tuple[str, Bug]] = []
        self.statements: list[tuple[int, int, int, int, bool]] = []

    def span(self, node: Any) -> tuple[int, int]:
        start = self.starts[node.lineno - 1] + node.col_offset
        return start, self.starts[node.end_lineno - 1] + node.end_col_offset

    def text(self, start: int, end: int) -> str:
        return self.raw[start:end].decode()

    def walk(self, node: ast.AST, scope: str, lines: tuple[int, int], module_level: bool) -> None:
        if isinstance(node, ast.stmt | ast.excepthandler):
            lines = _header(node)
            end = node.end_lineno or node.lineno
            self.statements.append((node.lineno, end, *lines, module_level))
        self.check(node, scope, lines, module_level)
        defines = isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef)
        for name, value in ast.iter_fields(node):
            if name in UNRUN_FIELDS:
                continue
            inner = defines and name == "body"
            child_scope = f"{scope}.{getattr(node, 'name', '')}".lstrip(".") if inner else scope
            child_module = module_level and not (inner and not isinstance(node, ast.ClassDef))
            for child in value if isinstance(value, list) else [value]:
                if isinstance(child, ast.AST):
                    self.walk(child, child_scope, lines, child_module)

    def add(self, scope, kind, node, start, end, new, lines, module_level) -> None:
        old = self.text(start, end)
        if old != new:
            bug = Bug("", self.rel, node.lineno, kind, start, end, old, new, *lines, module_level)
            self.found.append((scope, bug))

    def check(self, node: ast.AST, scope: str, lines: tuple[int, int], module_level: bool) -> None:
        def add(kind: str, start: int, end: int, new: str) -> None:
            self.add(scope, kind, node, start, end, new, lines, module_level)

        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            name = OPERATOR.get(type(node.ops[0]))
            if name:
                gap_start = self.span(node.left)[1]
                gap = self.text(gap_start, self.span(node.comparators[0])[0])
                pattern = r"(?<!\w)" + r"\s+".join(map(re.escape, name.split())) + r"(?!\w)"
                found = re.search(pattern, gap)
                if found:
                    start = gap_start + len(gap[: found.start()].encode())
                    add("flip-comparison", start, start + len(found.group().encode()), SWAP[name])
        elif isinstance(node, ast.BoolOp):
            word, other = ("and", "or") if isinstance(node.op, ast.And) else ("or", "and")
            gap_start = self.span(node.values[0])[1]
            gap = self.text(gap_start, self.span(node.values[1])[0])
            found = re.search(rf"\b{word}\b", gap)
            if found:
                start = gap_start + len(gap[: found.start()].encode())
                add("swap-and-or", start, start + len(word), other)
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
            add("drop-not", *self.span(node), "(" + self.text(*self.span(node.operand)) + ")")
        elif isinstance(node, ast.Constant) and type(node.value) in (bool, int):
            new = str(not node.value) if type(node.value) is bool else str(node.value + 1)
            kind = "number-plus-one" if type(node.value) is int else f"{node.value}-to-{new}"
            add(kind.lower(), *self.span(node), new)
        elif isinstance(node, ast.Return) and node.value is not None:
            if not (isinstance(node.value, ast.Constant) and node.value.value is None):
                add("return-nothing", *self.span(node), "return None")
        elif isinstance(node, ast.Raise):
            add("remove-raise", *self.span(node), "pass")
        elif isinstance(node, ast.If):
            start, end = self.span(node.test)
            add("negate-if", start, end, f"not ({self.text(start, end)})")
        elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
            add("delete-call", *self.span(node), "pass")

    def statement_at(self, line: int) -> tuple[int, int, bool]:
        holding = [s for s in self.statements if s[0] <= line <= s[1]]
        if not holding:
            raise AuditError(f"{self.rel}:{line} is not inside any statement.")
        _, _, first, last, module_level = min(holding, key=lambda s: s[1] - s[0])
        return first, last, module_level


def _finder(root: Path, rel: str) -> _Finder:
    finder = _Finder(rel, (root / rel).read_bytes())
    finder.walk(ast.parse(finder.raw), "", (1, 1), True)
    return finder


def find_bugs(root: Path, rel: str) -> list[Bug]:
    finder = _finder(root, rel)
    ordinals: Counter[tuple[str, str]] = Counter()
    bugs = []
    for scope, bug in sorted(finder.found, key=lambda f: (f[0], f[1].kind, f[1].start)):
        ordinal = ordinals[scope, bug.kind]
        ordinals[scope, bug.kind] += 1
        key = f"{rel}::{scope or '<module>'}::{bug.kind}#{ordinal}"
        bugs.append(replace(bug, key=key))
    return sorted(bugs, key=lambda b: b.start)


def pick(root: Path, seed: int, count: int) -> tuple[list[Bug], int]:
    files = sorted(p.relative_to(root).as_posix() for p in (root / PACKAGE).rglob("*.py"))
    found = [bug for rel in files for bug in find_bugs(root, rel)]

    def rank(bug: Bug) -> tuple[str, str]:
        return hashlib.sha256(f"{seed}:{bug.key}".encode()).hexdigest(), bug.key

    picked: list[Bug] = []
    taken: set[tuple[str, int]] = set()
    for bug in sorted(found, key=rank):
        if (bug.file, bug.line) not in taken and len(picked) < count:
            taken.add((bug.file, bug.line))
            picked.append(bug)
    return picked, len(found)


def sql_bugs(root: Path, listing: Path = SQL_BUGS) -> list[Bug]:
    bugs = []
    for entry in json.loads(listing.read_text(encoding="utf-8")):
        rel, old = entry["file"], entry["old"].encode()
        raw = (root / rel).read_bytes()
        if raw.count(old) != 1:
            raise AuditError(
                f"SQL bug {entry['id']}: its text appears {raw.count(old)} times in {rel}, not "
                f"once. Update {listing.name} to the code as it is now."
            )
        start = raw.index(old)
        line = raw[:start].count(b"\n") + 1
        first, last, module_level = _finder(root, rel).statement_at(line)
        key = f"sql:{entry['id']}"
        end = start + len(old)
        bugs.append(
            Bug(
                key,
                rel,
                line,
                "sql",
                start,
                end,
                entry["old"],
                entry["new"],
                first,
                last,
                module_level,
            )
        )
    return bugs


def plant(copy: Path, bug: Bug) -> None:
    path = copy / bug.file
    raw = path.read_bytes()
    if raw[bug.start : bug.end].decode() != bug.old:
        raise AuditError(f"{bug.key} no longer matches {bug.file}; was the tree edited mid-run?")
    path.write_bytes(raw[: bug.start] + bug.new.encode() + raw[bug.end :])


def tree_files(root: Path) -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=root,
        capture_output=True,
        check=True,
    ).stdout.decode()
    return [rel for rel in listed.split("\0") if rel and (root / rel).is_file()]


def copy_tree(root: Path, files: list[str], copy: Path) -> Path:
    for rel in files:
        (copy / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(root / rel, copy / rel)
    return copy.resolve()


def child_env(copy: Path) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.upper().startswith(DROPPED_PREFIXES) and name not in DROPPED
    }
    for folder in (".audit-home", ".audit-tmp"):
        (copy / folder).mkdir(exist_ok=True)
    env.update(
        HOME=str(copy / ".audit-home"),
        TMPDIR=str(copy / ".audit-tmp"),
        PYTHONPATH=os.pathsep.join([str(copy / "src"), str(HERE)]),
        PYTHONDONTWRITEBYTECODE="1",
        MYPYPATH=str(copy / "src"),
        GCT_PROVIDERS="standin",
        ANTHROPIC_BASE_URL=NOWHERE,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
        COVERAGE_CORE="ctrace",
    )
    for proxy in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
        env[proxy] = env[proxy.lower()] = NOWHERE
    return env


_live: set[subprocess.Popen] = set()
_live_lock = threading.Lock()
_stopping = threading.Event()


def _run(cmd: list[str], copy: Path, env: dict[str, str], timeout: float) -> int | None:
    with open(copy / ".audit-output", "ab") as log:
        proc = subprocess.Popen(
            cmd, cwd=copy, env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True
        )
        with _live_lock:
            _live.add(proc)
        try:
            if _stopping.is_set():
                raise AuditError("stopped")
            return proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            return None
        finally:
            _kill(proc)
            with _live_lock:
                _live.discard(proc)


def _kill(proc: subprocess.Popen) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError, PermissionError:
        pass
    proc.wait()


def mypy_fails(copy: Path, env: dict[str, str]) -> bool:
    return _run([sys.executable, "-m", "mypy", "--cache-dir", os.devnull], copy, env, 600) != 0


@dataclass
class TestRun:
    exit: int | None
    started: list[str]
    failed: list[str]
    seconds: float


def run_tests(
    copy: Path,
    env: dict[str, str],
    *,
    select: list[str] | None = None,
    coverage_file: Path | None = None,
    timeout: float = 600,
) -> TestRun:
    events = copy / ".audit-events"
    env = dict(env, GCT_AUDIT_OUT=str(events))
    cmd = [sys.executable, "-m"]
    if coverage_file is not None:
        child_rc = copy / ".audit-childrc"
        child_rc.write_text(
            f"[run]\ndata_file = {coverage_file}\nsource = {copy / PACKAGE}\nparallel = true\n"
            "context = child:${GCT_AUDIT_TEST}\n",
            encoding="utf-8",
        )
        cmd += ["coverage", "run", f"--rcfile={os.devnull}", f"--data-file={coverage_file}"]
        cmd += [f"--source={copy / PACKAGE}", "-m"]
        env |= {"GCT_AUDIT_CONTEXTS": "1", "GCT_AUDIT_CHILD_RC": str(child_rc)}
    cmd += ["pytest", "-m", "not live", "-q", "-p", "no:cacheprovider", "-p", "audit_plugin"]
    cmd += [f"--basetemp={copy / '.audit-pytest'}", f"--rootdir={copy}"]
    cmd += ["-c", str(copy / "pyproject.toml")]
    if select is not None:
        listing = copy / ".audit-select"
        listing.write_text("\n".join(select), encoding="utf-8")
        env["GCT_AUDIT_SELECT"] = str(listing)
        cmd += sorted({nodeid.split("::")[0] for nodeid in select})
    started_at = time.monotonic()
    code = _run(cmd, copy, env, timeout)
    run = TestRun(code, [], [], round(time.monotonic() - started_at, 1))
    lines = events.read_text(encoding="utf-8").splitlines() if events.exists() else []
    for record in map(json.loads, lines):
        if "started" in record:
            run.started.append(record["started"])
        elif "failed" in record and record["failed"] not in run.failed:
            run.failed.append(record["failed"])
    return run


@dataclass
class Control:
    tests: int
    seconds: float
    by_line: dict[str, dict[int, set[str]]]
    at_import: dict[str, set[int]]

    def choose(self, bug: Bug) -> list[str] | None:
        if bug.module_level:
            return None
        lines = range(bug.first, bug.last + 1)
        if any(line in self.at_import.get(bug.file, ()) for line in lines):
            return None
        chosen: set[str] = set()
        for line in lines:
            chosen |= self.by_line.get(bug.file, {}).get(line, set())
        return sorted(chosen)

    def add(self, copy: Path, data_file: Path) -> None:
        from coverage import CoverageData

        data = CoverageData(basename=str(data_file))
        data.read()
        for measured in data.measured_files():
            path = Path(measured).resolve()
            if not path.is_relative_to(copy):
                continue
            rel = path.relative_to(copy).as_posix()
            by_line = self.by_line.setdefault(rel, {})
            at_import = self.at_import.setdefault(rel, set())
            for line, contexts in data.contexts_by_lineno(measured).items():
                tests = {c.removeprefix("child:") for c in contexts}
                by_line.setdefault(line, set()).update(tests - {""})
                if "" in tests:
                    at_import.add(line)


def _tail(copy: Path) -> str:
    output = copy / ".audit-output"
    return output.read_text(errors="replace")[-3000:] if output.exists() else ""


def control(root: Path, files: list[str], scratch: Path, full: bool) -> Control:
    copy = copy_tree(root, files, scratch / "control")
    env = child_env(copy)
    if mypy_fails(copy, env):
        raise AuditError("The control run failed: mypy reports errors.\n" + _tail(copy))
    coverage_file = None if full else copy / ".audit-coverage"
    run = run_tests(copy, env, coverage_file=coverage_file, timeout=1800)
    if run.exit != 0 or run.failed or not run.started:
        raise AuditError(
            f"The control run failed (pytest exit {run.exit}, failed: {run.failed or 'none'}); "
            "no bugs were planted. Fix the tree first.\n" + _tail(copy)
        )
    ctl = Control(len(run.started), run.seconds, {}, {})
    if coverage_file is not None:
        for data_file in sorted(copy.glob(coverage_file.name + "*")):
            ctl.add(copy, data_file)
    shutil.rmtree(copy, ignore_errors=True)
    return ctl


def audit_bug(
    bug: Bug,
    number: int,
    root: Path,
    files: list[str],
    scratch: Path,
    ctl: Control,
    select: list[str] | None,
) -> dict[str, Any]:
    copy = copy_tree(root, files, scratch / f"bug-{number}")
    try:
        plant(copy, bug)
        env = child_env(copy)
        mypy = mypy_fails(copy, env)
        result = {"ran": "all" if select is None else len(select), "mypy": mypy}
        if select == []:
            return result | {"caught": False, "caught_by": [], "note": "no test runs this line"}
        run = run_tests(copy, env, select=select, timeout=max(120, 3 * ctl.seconds))
        if run.exit is None:
            hung = run.started[-1:]
            return result | {"caught": True, "caught_by": hung, "note": "timed out"}
        if run.exit == 5:
            raise AuditError(f"{bug.key}: pytest ran no tests.\n" + _tail(copy))
        note = "" if run.exit == 0 or run.failed else f"pytest exit {run.exit}, no test named"
        return result | {"caught": run.exit != 0, "caught_by": sorted(run.failed), "note": note}
    finally:
        shutil.rmtree(copy, ignore_errors=True)


def _git(root: Path, *args: str) -> str:
    done = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True)
    return done.stdout.strip()


def run_audit(
    root: Path, seed: int, count: int, workers: int, full: bool, out: Path, quiet: bool = False
) -> dict[str, Any]:
    started = time.monotonic()
    root = root.resolve()
    picked, candidates = pick(root, seed, count)
    bugs = picked + sql_bugs(root, root / "tools" / SQL_BUGS.name)
    files = tree_files(root)
    scratch = Path(tempfile.mkdtemp(prefix="gct-audit-")).resolve()
    say = (lambda *_: None) if quiet else print
    try:
        mode = "the whole suite" if full else "the tests that run the bugged line"
        say(f"Control run: mypy and the whole suite on the unchanged code ({len(files)} files)...")
        ctl = control(root, files, scratch, full)
        say(f"Control passed: {ctl.tests} tests in {ctl.seconds:.0f} s, mypy clean.")
        say(f"Planting {len(bugs)} bugs, {workers} at a time, each against {mode}.")
        results: list[dict[str, Any]] = [{} for _ in bugs]
        plans = [None if full else ctl.choose(bug) for bug in bugs]
        longest_first = sorted(
            range(len(bugs)), key=lambda n: -ctl.tests if plans[n] is None else -len(plans[n])
        )

        def one(number: int) -> None:
            bug = bugs[number]
            t0 = time.monotonic()
            outcome = audit_bug(bug, number, root, files, scratch, ctl, plans[number])
            source = "sql" if bug.kind == "sql" else "generated"
            results[number] = {
                "key": bug.key,
                "source": source,
                "package": bug.package,
                "file": bug.file,
                "line": bug.line,
                "kind": bug.kind,
                "old": bug.old,
                "new": bug.new,
                **outcome,
                "seconds": round(time.monotonic() - t0, 1),
            }
            verdict = "caught  " if outcome["caught"] else "SURVIVED"
            done = sum(1 for r in results if r)
            say(f"[{done:>3}/{len(bugs)}] {verdict} {_where(results[number])}")

        pool = ThreadPoolExecutor(max_workers=workers)
        try:
            for future in [pool.submit(one, n) for n in longest_first]:
                future.result()
        except BaseException:
            _stop_all()
            raise
        finally:
            pool.shutdown(wait=True, cancel_futures=True)
            _stopping.clear()
        saved = {
            "commit": _git(root, "rev-parse", "HEAD"),
            "uncommitted_changes": bool(_git(root, "status", "--porcelain")),
            "python": sys.version.split()[0],
            "seed": seed,
            "count": count,
            "candidates": candidates,
            "mode": "full" if full else "covered",
            "control": {"tests": ctl.tests, "seconds": ctl.seconds},
            "minutes": round((time.monotonic() - started) / 60, 1),
            "bugs": results,
        }
        save(saved, out)
        return saved
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def _stop_all() -> None:
    _stopping.set()
    with _live_lock:
        running = list(_live)
    for proc in running:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError, PermissionError:
            pass


def save(results: dict[str, Any], out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    tests = sorted({test for bug in results["bugs"] for test in bug["caught_by"]})
    number = {test: n for n, test in enumerate(tests)}
    head = {k: v for k, v in results.items() if k != "bugs"} | {"tests": tests}
    lines = [json.dumps(head, indent=1)[:-2] + ',\n "bugs": [']
    for bug in results["bugs"]:
        lines.append(json.dumps(bug | {"caught_by": [number[t] for t in bug["caught_by"]]}) + ",")
    lines[-1] = lines[-1].rstrip(",")
    out.write_text("\n".join(lines) + "\n ]\n}\n", encoding="utf-8")


def load(path: Path) -> dict[str, Any]:
    saved = json.loads(path.read_text(encoding="utf-8"))
    tests = saved.pop("tests")
    for bug in saved["bugs"]:
        bug["caught_by"] = [tests[n] for n in bug["caught_by"]]
    return saved


def _short(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= 50 else flat[:47] + "..."


def _where(bug: dict[str, Any]) -> str:
    change = f"`{_short(bug['old'])}` -> `{_short(bug['new'])}`"
    return f"{bug['file']}:{bug['line']}  {bug['kind']}  {change}"


def _under(nodeid: str, paths: list[str]) -> bool:
    return any(nodeid == p or nodeid.startswith((p + "/", p + "::", p + "[")) for p in paths if p)


def lost_catches(results: dict[str, Any], without: list[str]) -> list[dict[str, Any]]:
    paths = [p.removeprefix("./").rstrip("/") for p in without]
    return [
        bug
        for bug in results["bugs"]
        if bug["caught"] and bug["caught_by"] and all(_under(t, paths) for t in bug["caught_by"])
    ]


def report(results: dict[str, Any], without: list[str] | None = None) -> str:
    bugs = results["bugs"]
    lost = {bug["key"] for bug in lost_catches(results, without)} if without else set()

    def caught(bug: dict[str, Any]) -> bool:
        return bug["caught"] and bug["key"] not in lost

    def rate(group: list[dict[str, Any]]) -> str:
        n = sum(map(caught, group))
        return f"{n} of {len(group)} ({100 * n / len(group):.0f}%)" if group else "none"

    mode = "the whole suite" if results["mode"] == "full" else "the tests that run each line"
    out = [
        f"Commit {results['commit'][:7]}"
        + (" with uncommitted changes" if results.get("uncommitted_changes") else "")
        + f", seed {results['seed']}, {mode}. Control: {results['control']['tests']} tests "
        "passed, mypy clean.",
    ]
    generated = [b for b in bugs if b["source"] == "generated"]
    sql = [b for b in bugs if b["source"] == "sql"]
    if without:
        out.append(f"What if these tests were deleted: {', '.join(without)}")
    out.append("Caught by the tests:")
    for package in sorted({b["package"] for b in generated}):
        out.append(f"  {package:<12}{rate([b for b in generated if b['package'] == package])}")
    out.append(f"  {'all':<12}{rate(generated)}")
    out.append(f"  {'SQL bugs':<12}{rate(sql)}")
    missed = [b for b in bugs if not caught(b)]
    out.append(
        f"mypy catches {sum(b['mypy'] for b in missed)} of the {len(missed)} the tests miss."
    )
    if without:
        gone = [b for b in bugs if b["key"] in lost]
        out.append(f"\nLost catches ({len(gone)}): caught before, missed without those tests")
        for bug in gone:
            still = "  (mypy still catches it)" if bug["mypy"] else ""
            out.append(f"  {_where(bug)}{still}")
            out.append(f"      caught only by: {', '.join(bug['caught_by'])}")
    else:
        out.append(f"\nBugs no test caught ({len(missed)}):")
        for bug in missed:
            notes = [n for n in (bug.get("note"), "mypy catches it" if bug["mypy"] else "") if n]
            out.append(f"  {_where(bug)}" + (f"  ({'; '.join(notes)})" if notes else ""))
    return "\n".join(out)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="tools/audit.py", description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="plant the bugs and save which tests caught each")
    run.add_argument("--seed", type=int, default=DEFAULT_SEED)
    run.add_argument("--count", type=int, default=DEFAULT_COUNT, help="bugs to pick (+ SQL list)")
    run.add_argument(
        "--workers", type=int, default=os.cpu_count() or 1, help="default: one per CPU core"
    )
    run.add_argument("--full", action="store_true", help="run the whole suite for every bug")
    run.add_argument("--out", type=Path, default=None, help=f"default: {RESULTS}")
    run.add_argument("--repo", type=Path, default=ROOT, help="the tree to audit")
    show = commands.add_parser("report", help="print saved results; --without for what-if")
    show.add_argument("results", type=Path, nargs="?", default=ROOT / RESULTS)
    show.add_argument("--without", nargs="+", metavar="PATH", help="test files or folders")
    args = parser.parse_args(argv)
    signal.signal(signal.SIGINT, signal.default_int_handler)
    try:
        if args.command == "run":
            out = args.out or args.repo / RESULTS
            results = run_audit(args.repo, args.seed, args.count, args.workers, args.full, out)
            print(f"\nSaved to {out} after {results['minutes']} minutes.\n")
        else:
            results = load(args.results)
        print(report(results, getattr(args, "without", None)))
    except AuditError as exc:
        print(f"AUDIT STOPPED: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
