import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "./scratch.ts";
import { findWeakenedTests, mostBrokenVersions, typeScript } from "./weakened-tests.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const ciWorkflow = readFileSync(path.join(repositoryRoot, ".github", "workflows", "ci.yml"), "utf8");

const thisProjectsSettings = path.join(repositoryRoot, "checks", "weakened-tests.json");

interface Step {
	id: string | undefined;
	env: [string, string][];
	script: string | undefined;
}

function jobInCi(name: string): string {
	const parts = (ciWorkflow.split("\njobs:\n")[1] ?? "").split(/^ {2}([A-Za-z0-9_-]+):\n/m);
	const at = parts.findIndex((part, index) => index % 2 === 1 && part === name);
	assert.notEqual(at, -1, `ci.yml has no ${name} job`);
	return parts[at + 1] ?? "";
}

function theCheckStep(): { env: [string, string][]; script: string } {
	const steps: Step[] = (jobInCi("weakened-tests").split("\n    steps:\n")[1] ?? "")
		.split(/^ {6}- /m)
		.slice(1)
		.map((text) => {
			const block = `        ${text}`;
			const envBlock = /^ {8}env:\n((?: {10}.+\n)+)/m.exec(block)?.[1] ?? "";
			const runBlock = /^ {8}run: \|\n((?: {10}.*\n)+)/m.exec(block)?.[1];
			return {
				id: /^ {8}id: (.+)$/m.exec(block)?.[1],
				env: [...envBlock.matchAll(/^ {10}([A-Z_]+): (.+)$/gm)].map(([, name, value]): [string, string] => [name ?? "", value ?? ""]),
				script: runBlock === undefined ? /^ {8}run: (.+)$/m.exec(block)?.[1] : runBlock.replace(/^ {10}/gm, ""),
			};
		});
	const [step, ...others] = steps.filter((each) => each.id === "weakened-tests");
	if (step?.script === undefined || others.length > 0) {
		assert.fail("ci.yml's weakened-tests job must have exactly one step with the id weakened-tests, and that step must run the check.");
	}
	return { env: step.env, script: step.script };
}

function filledIn(value: string, context: ReadonlyMap<string, string>): string {
	return value.replace(/\$\{\{ ([^}]+) \}\}/g, (_, expression: string) => {
		const known = context.get(expression);
		assert.ok(known !== undefined, `the test cannot fill in \${{ ${expression} }} for ci.yml`);
		return known;
	});
}

function git(folder: string, ...args: string[]): string {
	return execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], {
		cwd: folder,
		encoding: "utf8",
	}).trim();
}

function withFiles(folder: string, files: Record<string, string | null>): void {
	for (const [file, text] of Object.entries(files)) {
		if (text === null) {
			git(folder, "rm", "--quiet", file);
		} else {
			mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
			writeFileSync(path.join(folder, file), text);
		}
	}
}

interface MergedRun {
	passed: boolean;
	output: string;
}

function checksOnTheMergedChange(t: TestContext, main: Record<string, string>, change: Record<string, string | null>): MergedRun {
	const root = scratchFolder(t, "weakened-tests-");
	const origin = path.join(root, "origin");
	const checkout = path.join(root, "checkout");
	const temp = path.join(root, "temp");
	mkdirSync(origin);
	mkdirSync(temp);
	git(origin, "init", "--quiet", "--initial-branch=main");
	mkdirSync(path.join(origin, "tests"));
	cpSync(path.join(repositoryRoot, "checks"), path.join(origin, "checks"), { recursive: true, filter: (source) => source !== thisProjectsSettings });
	withFiles(origin, { ".gitignore": "node_modules/\n.venv/\n", ...main });
	if ("pyproject.toml" in main) {
		execFileSync("uv", ["lock", "--quiet"], { cwd: origin });
	}
	git(origin, "add", ".");
	git(origin, "commit", "--quiet", "-m", "main");
	git(origin, "switch", "--quiet", "-c", "change");
	withFiles(origin, change);
	git(origin, "add", "--all");
	git(origin, "commit", "--quiet", "-m", "change");
	const head = git(origin, "rev-parse", "HEAD");
	git(origin, "switch", "--quiet", "main");
	git(root, "clone", "--quiet", origin, checkout);
	git(checkout, "merge", "--quiet", "--no-ff", "--no-edit", head);
	symlinkSync(path.join(repositoryRoot, "node_modules"), path.join(checkout, "node_modules"));

	const step = theCheckStep();
	const context = new Map([["runner.temp", temp]]);
	const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT"));
	const ran = spawnSync("bash", ["-e", "-c", step.script], {
		cwd: checkout,
		encoding: "utf8",
		env: {
			...environment,
			...Object.fromEntries(step.env.map(([name, value]) => [name, filledIn(value, context)])),
		},
	});
	return { passed: ran.status === 0, output: `${ran.stdout}${ran.stderr}` };
}

const form = `export interface Form {
	age: number;
}

export function canVote(form: Form): boolean {
	return form.age >= 18;
}

export function verdict(form: Form): string {
	return canVote(form) ? "can vote" : "cannot vote";
}
`;

const ageTest = "a person can vote from their eighteenth birthday";

const verdictTest = "the verdict says whether the person can vote";

const formTests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { canVote, verdict } from "./form.ts";

test("${ageTest}", () => {
	assert.equal(canVote({ age: 18 }), true);
	assert.equal(canVote({ age: 17 }), false);
});

test("${verdictTest}", () => {
	assert.equal(verdict({ age: 18 }), "can vote");
	assert.equal(verdict({ age: 17 }), "cannot vote");
});
`;

const onMain = { "form.ts": form, "form.test.ts": formTests };

test("the checks on a change merged with main fail when it changes a test's example data so the test stops catching a broken version it caught on main", (t) => {
	const weakened = formTests.replace("{ age: 18 }), true", "{ age: 30 }), true").replace("{ age: 17 }), false", "{ age: 5 }), false");
	assert.notEqual(weakened, formTests);

	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": weakened });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}"\\n  caught on main, missed now: form\\.ts:6 `), run.output);
	assert.doesNotMatch(run.output, new RegExp(`"${verdictTest}"`), run.output);
});

test("a change that adds a field every form now needs, and fills it in in the tests, passes those checks, and they say each changed test still catches what it caught on main", (t) => {
	const needsNewGoal = form
		.replace("\tage: number;\n", "\tage: number;\n\tnewGoal: string | null;\n")
		.replace("\treturn form.age >= 18;", '\tif (form.newGoal === undefined) {\n\t\tthrow new TypeError("Every form needs newGoal.");\n\t}\n\treturn form.age >= 18;');
	const filledInTests = formTests.replaceAll(/\{ age: (\d+) \}/g, "{ age: $1, newGoal: null }");
	assert.notEqual(filledInTests, formTests);

	const run = checksOnTheMergedChange(t, onMain, { "form.ts": needsNewGoal, "form.test.ts": filledInTests });

	assert.equal(run.passed, true, run.output);
	assert.match(run.output, /These changed tests still catch every broken version they caught on main:/, run.output);
	for (const name of [ageTest, verdictTest]) {
		assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${name}" \\([1-9]\\d* caught on main\\)`), run.output);
	}
});

test("a change that renames an expected value in the code and in its test passes those checks", (t) => {
	const renamed = form.replace('"can vote" : "cannot vote"', '"may vote" : "may not vote"');
	const renamedTests = formTests.replace('"can vote");', '"may vote");').replace('"cannot vote");', '"may not vote");');
	assert.notEqual(renamedTests, formTests);

	const run = checksOnTheMergedChange(t, onMain, { "form.ts": renamed, "form.test.ts": renamedTests });

	assert.equal(run.passed, true, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${verdictTest}" \\([1-9]\\d* caught on main\\)`), run.output);
});

test("the checks fail when a change breaks the test on main with a field every form now needs and also weakens its example data", (t) => {
	const needsNewGoal = form
		.replace("\tage: number;\n", "\tage: number;\n\tnewGoal: string | null;\n")
		.replace("\treturn form.age >= 18;", '\tif (form.newGoal === undefined) {\n\t\tthrow new TypeError("Every form needs newGoal.");\n\t}\n\treturn form.age >= 18;');
	const filledInAndWeakened = formTests
		.replace("{ age: 18 }), true", "{ age: 30 }), true")
		.replace("{ age: 17 }), false", "{ age: 5 }), false")
		.replaceAll(/\{ age: (\d+) \}/g, "{ age: $1, newGoal: null }");

	const run = checksOnTheMergedChange(t, onMain, { "form.ts": needsNewGoal, "form.test.ts": filledInAndWeakened });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}"\\n  caught on main, missed now: form\\.ts:10 `), run.output);
	assert.doesNotMatch(run.output, new RegExp(`- form\\.test\\.ts: "${verdictTest}"\\n`), run.output);
});

test("the checks fail when a change renames a test on main and weakens its example data", (t) => {
	const renamedAndWeakened = formTests
		.replace(`test("${ageTest}"`, 'test("adults can vote"')
		.replace("{ age: 18 }), true", "{ age: 30 }), true")
		.replace("{ age: 17 }), false", "{ age: 5 }), false");

	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": renamedAndWeakened });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}" \\(now "adults can vote"\\)\\n  caught on main, missed now: form\\.ts:6 `), run.output);
});

test("the checks fail when a change marks a test on main to be skipped", (t) => {
	const skipped = formTests.replace(`test("${ageTest}", () => {`, `test("${ageTest}", { skip: true }, () => {`);
	assert.notEqual(skipped, formTests);

	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": skipped });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}" does not pass as this change leaves it`), run.output);
});

const pythonForm = `def can_vote(form):
    return form["age"] >= 18


def verdict(form):
    return "can vote" if can_vote(form) else "cannot vote"
`;

const pythonAgeTest = "test_a_person_can_vote_from_their_eighteenth_birthday";

const pythonVerdictTest = "test_the_verdict_says_whether_the_person_can_vote";

const pythonFormTests = `from form import can_vote, verdict


def ${pythonAgeTest}():
    assert can_vote({"age": 18}) is True
    assert can_vote({"age": 17}) is False


def ${pythonVerdictTest}():
    assert verdict({"age": 18}) == "can vote"
    assert verdict({"age": 17}) == "cannot vote"
`;

const pythonProject = `[project]
name = "voting"
version = "0.0.0"
requires-python = ">=3.10"

[project.optional-dependencies]
dev = ["pytest==8.3.4"]
`;

const pythonOnMain = { "pyproject.toml": pythonProject, "form.py": pythonForm, "tests/test_form.py": pythonFormTests };

test("the same checks fail when a change weakens the example data of a pytest test on main", (t) => {
	const weakened = pythonFormTests.replace('{"age": 18}) is True', '{"age": 30}) is True').replace('{"age": 17}) is False', '{"age": 5}) is False');
	assert.notEqual(weakened, pythonFormTests);

	const run = checksOnTheMergedChange(t, pythonOnMain, { "tests/test_form.py": weakened });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
	assert.doesNotMatch(run.output, new RegExp(`"${pythonVerdictTest}"`), run.output);
});

test("the same checks still run, and still fail, when the Python code the tests run holds a set", (t) => {
	const withASet = { ...pythonOnMain, "form.py": `${pythonForm}\n\nKNOWN_FIELDS = {"age", "new_goal"}\n` };

	const run = checksOnTheMergedChange(t, withASet, { "tests/test_form.py": weakenedPythonAges(pythonFormTests) });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
});

test("a change that adds a field every form now needs to Python code, and fills it in in its pytest tests, passes the same checks, and they say each changed test still catches what it caught on main", (t) => {
	const needsNewGoal = pythonForm.replace(
		'    return form["age"] >= 18',
		'    if "new_goal" not in form:\n        raise KeyError("every form needs new_goal")\n    return form["age"] >= 18',
	);
	const filledInTests = pythonFormTests.replaceAll(/\{"age": (\d+)\}/g, '{"age": $1, "new_goal": None}');
	assert.notEqual(filledInTests, pythonFormTests);

	const run = checksOnTheMergedChange(t, pythonOnMain, { "form.py": needsNewGoal, "tests/test_form.py": filledInTests });

	assert.equal(run.passed, true, run.output);
	for (const name of [pythonAgeTest, pythonVerdictTest]) {
		assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${name}" \\([1-9]\\d* caught on main\\)`), run.output);
	}
});

function weakenedAges(tests: string): string {
	return tests.replace("{ age: 18 }), true", "{ age: 30 }), true").replace("{ age: 17 }), false", "{ age: 5 }), false");
}

function weakenedPythonAges(tests: string): string {
	return tests.replace('{"age": 18}) is True', '{"age": 30}) is True').replace('{"age": 17}) is False', '{"age": 5}) is False');
}

test("the checks fail when a change deletes a whole test file on main", (t) => {
	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": null });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, /- form\.test\.ts: this change deletes the whole test file, and with it 2 tests on main/, run.output);
});

test("the checks fail when a change moves a test file on main to another folder and weakens a test in it", (t) => {
	const moved = weakenedAges(formTests).replace('from "./form.ts"', 'from "../form.ts"');
	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": null, "tests/voting.test.ts": moved });

	assert.equal(run.passed, false, run.output);
	assert.match(
		run.output,
		new RegExp(`- form\\.test\\.ts \\(now tests/voting\\.test\\.ts\\): "${ageTest}"\\n  caught on main, missed now: form\\.ts:6 `),
		run.output,
	);
});

test("a change that only moves a test file on main passes the checks, and they say its tests still catch what they caught on main", (t) => {
	const run = checksOnTheMergedChange(t, onMain, { "form.test.ts": null, "voting.test.ts": formTests });

	assert.equal(run.passed, true, run.output);
	for (const name of [ageTest, verdictTest]) {
		assert.match(run.output, new RegExp(`- form\\.test\\.ts \\(now voting\\.test\\.ts\\): "${name}" \\([1-9]\\d* caught on main\\)`), run.output);
	}
});

test("the same checks fail when a change deletes a whole pytest file on main", (t) => {
	const run = checksOnTheMergedChange(t, pythonOnMain, { "tests/test_form.py": null });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, /- tests\/test_form\.py: this change deletes the whole test file, and with it 2 tests on main/, run.output);
});

test("the same checks fail when a change moves a pytest file on main and weakens a test in it", (t) => {
	const run = checksOnTheMergedChange(t, pythonOnMain, {
		"tests/test_form.py": null,
		"tests/test_voting.py": weakenedPythonAges(pythonFormTests),
	});

	assert.equal(run.passed, false, run.output);
	assert.match(
		run.output,
		new RegExp(`- tests/test_form\\.py \\(now tests/test_voting\\.py\\): "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `),
		run.output,
	);
});

test("the checks fail when a change moves the code a test on main runs to another file and weakens the test", (t) => {
	const moved = weakenedAges(formTests).replace('from "./form.ts"', 'from "./voting.ts"');
	const run = checksOnTheMergedChange(t, onMain, { "form.ts": null, "voting.ts": form, "form.test.ts": moved });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}"\\n  caught on main, missed now: voting\\.ts:6 `), run.output);
});

const liveTest = "test_the_model_agrees_a_person_can_vote_from_their_eighteenth_birthday";

const liveTests = `import os

import pytest
from form import can_vote


@pytest.mark.live
def ${liveTest}():
    with open(os.environ["PAID_MODEL_CALLS"], "a") as calls:
        calls.write("called\\n")
    assert can_vote({"age": 18}) is True
    assert can_vote({"age": 17}) is False
`;

const pythonProjectWithLiveTests = `${pythonProject}
[tool.pytest.ini_options]
addopts = ["--strict-markers"]
markers = ["live: calls a paid model"]
`;

test("a project can keep its paid-model tests out of the same checks: they never run, and a change to one passes with a plain note that it was not checked", (t) => {
	const calls = path.join(scratchFolder(t, "paid-model-calls-"), "calls");
	process.env["PAID_MODEL_CALLS"] = calls;
	t.after(() => {
		delete process.env["PAID_MODEL_CALLS"];
	});
	const main = {
		...pythonOnMain,
		"pyproject.toml": pythonProjectWithLiveTests,
		"tests/test_model.py": liveTests,
		"checks/weakened-tests.json": JSON.stringify({ pytestArguments: ["-m", "not live"] }),
	};

	const run = checksOnTheMergedChange(t, main, { "tests/test_model.py": weakenedPythonAges(liveTests) });

	assert.equal(existsSync(calls), false, "a paid-model test ran");
	assert.equal(run.passed, true, run.output);
	assert.match(
		run.output,
		new RegExp(`These changed tests were not checked: on main and as this change leaves them, pytest leaves them out of its run \\(main's checks/weakened-tests\\.json gives it \\["-m","not live"\\]\\)[^\\n]*\\n- tests/test_model\\.py: "${liveTest}"`),
		run.output,
	);
});

const modelTests = `import os
from pathlib import Path

import pytest
from form import can_vote


def ${pythonAgeTest}():
    model = Path(os.environ.get("VOTING_MODEL_DIR", "no-model")) / "voting-age"
    if not model.exists():
        pytest.skip("needs the voting model")
    assert can_vote({"age": 18}) is True
    assert can_vote({"age": 17}) is False
`;

test("a project can give the same checks the environment and setup its tests need, so a weakened test that needs a fetched model is still found", (t) => {
	const main = {
		...pythonOnMain,
		".gitignore": "node_modules/\n.venv/\n.model/\n",
		"tests/test_form.py": modelTests,
		"checks/weakened-tests.json": JSON.stringify({
			environment: { VOTING_MODEL_DIR: ".model" },
			setup: 'mkdir -p "$VOTING_MODEL_DIR" && echo 18 > "$VOTING_MODEL_DIR/voting-age"',
		}),
	};

	const run = checksOnTheMergedChange(t, main, { "tests/test_form.py": weakenedPythonAges(modelTests) });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
});

const keepsLiveTestsOut = JSON.stringify({ pytestArguments: ["-m", "not live"] });

const pythonOnMainWithLiveTests = { ...pythonOnMain, "pyproject.toml": pythonProjectWithLiveTests, "checks/weakened-tests.json": keepsLiveTestsOut };

test("the same checks fail when a change marks a test on main as a paid-model test, which the project keeps out of the checks, and weakens it", (t) => {
	const markedLive = weakenedPythonAges(pythonFormTests)
		.replace("from form import", "import pytest\nfrom form import")
		.replace(`def ${pythonAgeTest}`, `@pytest.mark.live\ndef ${pythonAgeTest}`);

	const run = checksOnTheMergedChange(t, pythonOnMainWithLiveTests, { "tests/test_form.py": markedLive });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}" is kept out of this check as this change leaves it, but was not on main`), run.output);
});

test("the same checks fail when a change keeps a test on main out of pytest's run in its own settings and weakens it", (t) => {
	const run = checksOnTheMergedChange(t, pythonOnMain, {
		"tests/test_form.py": weakenedPythonAges(pythonFormTests),
		"pyproject.toml": `${pythonProject}\n[tool.pytest.ini_options]\naddopts = ["--deselect", "tests/test_form.py::${pythonAgeTest}"]\n`,
	});

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}" is kept out of this check as this change leaves it, but was not on main`), run.output);
});

test("the same checks take their settings from main, so a change cannot keep the test it weakens out of them", (t) => {
	const run = checksOnTheMergedChange(t, pythonOnMain, {
		"tests/test_form.py": weakenedPythonAges(pythonFormTests),
		"checks/weakened-tests.json": JSON.stringify({ pytestArguments: ["-k", `not ${pythonAgeTest}`] }),
	});

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
});

test("the same checks fail when a change weakens a test on main and keeps only one of its cases out of them", (t) => {
	const partlyLive = pythonFormTests
		.replace("from form import", "import pytest\nfrom form import")
		.replace(
			`def ${pythonAgeTest}():\n    assert can_vote({"age": 18}) is True\n    assert can_vote({"age": 17}) is False`,
			`@pytest.mark.parametrize("age", [30, pytest.param(18, marks=pytest.mark.live)])\ndef ${pythonAgeTest}(age):\n    assert can_vote({"age": age}) is True\n    assert can_vote({"age": 5}) is False`,
		);
	assert.notEqual(partlyLive, pythonFormTests);

	const run = checksOnTheMergedChange(t, pythonOnMainWithLiveTests, { "tests/test_form.py": partlyLive });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
});

test("the environment and setup a project gives the same checks also hold for the tests on main, so a weakened test is found when the code it runs moves too", (t) => {
	const main = {
		...pythonOnMain,
		".gitignore": "node_modules/\n.venv/\n.model/\n",
		"tests/test_form.py": modelTests,
		"checks/weakened-tests.json": JSON.stringify({
			environment: { VOTING_MODEL_DIR: ".model" },
			setup: 'mkdir -p "$VOTING_MODEL_DIR" && echo 18 > "$VOTING_MODEL_DIR/voting-age"',
		}),
	};

	const run = checksOnTheMergedChange(t, main, {
		"form.py": null,
		"voting.py": pythonForm,
		"tests/test_form.py": weakenedPythonAges(modelTests).replace("from form import", "from voting import"),
	});

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: voting\\.py:2 `), run.output);
});

test("the same checks fail when a change moves the code a test on main runs and rewrites it past what git pairs, so that test has nothing to compare", (t) => {
	const rewritten = `# Voting rules.\n\n\nVOTING_AGE = 18\n\n\ndef is_adult(age):\n    return age >= VOTING_AGE\n\n\ndef can_vote(form):\n    age = form["age"]\n    return is_adult(age)\n\n\ndef verdict(form):\n    if can_vote(form):\n        return "can vote"\n    return "cannot vote"\n`;

	const run = checksOnTheMergedChange(t, pythonOnMain, {
		"form.py": null,
		"voting.py": rewritten,
		"tests/test_form.py": weakenedPythonAges(pythonFormTests).replace("from form import", "from voting import"),
	});

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}" ran form\\.py on main, which this change removes without git pairing it with a new path`), run.output);
});

test("the checks fail when a change moves the code a test on main runs to a path with a space and an accent, edits it, and weakens the test", (t) => {
	const moved = weakenedAges(formTests).replace('from "./form.ts"', 'from "./my vóting.ts"');

	const run = checksOnTheMergedChange(t, onMain, { "form.ts": null, "my vóting.ts": `// Who can vote.\n${form}`, "form.test.ts": moved });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- form\\.test\\.ts: "${ageTest}"\\n  caught on main, missed now: my vóting\\.ts:7 `), run.output);
});

const slowWhileTrying = `import os
import time


def pytest_sessionstart(session):
    if "WEAKENED_TESTS_COVERAGE" not in os.environ:
        time.sleep(8)
`;

test("the same checks fail when a change weakens a pytest test on main, even if the tests run far slower while broken versions are tried than when the checks timed them", (t) => {
	const run = checksOnTheMergedChange(t, { ...pythonOnMain, "conftest.py": slowWhileTrying }, { "tests/test_form.py": weakenedPythonAges(pythonFormTests) });

	assert.equal(run.passed, false, run.output);
	assert.match(run.output, new RegExp(`- tests/test_form\\.py: "${pythonAgeTest}"\\n  caught on main, missed now: form\\.py:2 `), run.output);
});

test("the checks never try to run Playwright spec files, which need the built app: the reviewer watches them instead", () => {
	for (const file of ["desktop/window.spec.ts", "web/total.spec.tsx", "web/total.spec.js", "web/total.spec.mjs"]) {
		assert.equal(typeScript.isTestFile(file), false, file);
	}
	assert.equal(typeScript.isTestFile("web/total.test.ts"), true);
});

function changeInFolder(t: TestContext, main: Record<string, string>, change: Record<string, string | null>): string {
	const folder = scratchFolder(t, "weakened-tests-");
	git(folder, "init", "--quiet", "--initial-branch=main");
	withFiles(folder, { ".gitignore": "node_modules/\n", ...main });
	git(folder, "add", ".");
	git(folder, "commit", "--quiet", "-m", "main");
	withFiles(folder, change);
	return folder;
}

function edited(tests: string, name: string): string {
	return tests.replace(`test("${name}", () => {`, `test("${name}", () => {\n\t// Edited.`);
}

const slowedDown = (tests: string): string => tests.replace('from "./form.ts";\n', 'from "./form.ts";\n\nawait new Promise((resolve) => setTimeout(resolve, 4_000));\n');

test("the check tries at most 50 broken versions, as a small backstop to the reviewer", () => {
	assert.equal(mostBrokenVersions, 50);
});

test("a weakened test the check has no time to confirm passes it, with a plain note that time ran out, because running out of time never blocks", async (t) => {
	const slow = slowedDown(formTests);
	const folder = changeInFolder(t, { "form.ts": form, "form.test.ts": slow }, { "form.test.ts": weakenedAges(slow) });

	const findings = await findWeakenedTests(folder, "main", { budget: 2_000 });

	assert.deepEqual(findings.weakened, []);
	assert.deepEqual(findings.blocked, []);
	assert.ok(
		findings.notes.some((note) =>
			note.startsWith("The check ran out of its 2 seconds after trying 0 of 0 broken versions (and 1 of 1 test files were not checked). Nothing is blocked for running out of time"),
		),
		findings.notes.join("\n"),
	);
});

test("a change that deletes a test on main still fails the check when the check has no time to try any broken version", async (t) => {
	const deletedAndEdited = edited(formTests, verdictTest).replace(/test\("a person can vote[^]*?\n\}\);\n\n/, "");
	assert.doesNotMatch(deletedAndEdited, new RegExp(ageTest));
	const folder = changeInFolder(t, onMain, { "form.test.ts": deletedAndEdited });

	const findings = await findWeakenedTests(folder, "main", { budget: 0 });

	assert.deepEqual(findings.blocked, [`form.test.ts: "${ageTest}" is gone, and no new test in its file takes its place. Deleting a test on main is the owner's decision.`]);
	assert.ok(findings.notes.some((note) => note.includes("(and 1 of 1 test files were not checked)")), findings.notes.join("\n"));
});

const lengths = `export function isLong(text: string): boolean {
	return text.length > 3;
}
`;

const slowWhileTryingTests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { isLong } from "./lengths.ts";

test("long words are long", async () => {
	if (!process.execArgv.includes("--experimental-test-coverage")) {
		await new Promise((resolve) => setTimeout(resolve, 60_000));
	}
	assert.equal(isLong("words"), true);
	assert.equal(isLong("a"), false);
});
`;

test("a weakened test the check confirms before its time runs out still fails it, even when other broken versions are left untried", async (t) => {
	const folder = changeInFolder(
		t,
		{ ...onMain, "lengths.ts": lengths, "lengths.test.ts": slowWhileTryingTests },
		{
			"form.ts": form.replace("return form.age >= 18;", "return form.age >= 18; // Adults."),
			"form.test.ts": weakenedAges(formTests),
			"lengths.test.ts": slowWhileTryingTests.replace('assert.equal(isLong("a"), false);', 'assert.equal(isLong("a"), false); // Edited.'),
		},
	);

	const findings = await findWeakenedTests(folder, "main", { budget: 20_000 });

	assert.deepEqual(
		findings.weakened.map((weakened) => [weakened.file, weakened.test.name]),
		[["form.test.ts", ageTest]],
	);
	assert.deepEqual(findings.blocked, []);
	assert.ok(
		findings.notes.some((note) => /^The check ran out of its 20 seconds after trying \d+ of \d+ broken versions\. Nothing is blocked/.test(note)),
		findings.notes.join("\n"),
	);
});

const formAndLengthsTests = `import assert from "node:assert/strict";
import { test } from "node:test";
import { canVote } from "./form.ts";
import { isLong } from "./lengths.ts";

if (!process.execArgv.includes("--experimental-test-coverage")) {
	await new Promise((resolve) => setTimeout(resolve, 60_000));
}

test("${ageTest}", () => {
	assert.equal(canVote({ age: 18 }), true);
	assert.equal(canVote({ age: 17 }), false);
	assert.equal(isLong("words"), true);
});
`;

test("a change that moves code a test on main runs, past what git pairs, does not fail the check when time runs out before any broken version is tried", async (t) => {
	const rewritten = `// Voting rules.\n\nconst votingAge = 18;\n\nexport function isAdult(age: number): boolean {\n\treturn age >= votingAge;\n}\n\nexport function canVote(form: { age: number }): boolean {\n\tconst { age } = form;\n\treturn isAdult(age);\n}\n`;
	const folder = changeInFolder(
		t,
		{ "form.ts": form, "lengths.ts": lengths, "form.test.ts": formAndLengthsTests },
		{ "form.ts": null, "voting.ts": rewritten, "form.test.ts": formAndLengthsTests.replace('from "./form.ts"', 'from "./voting.ts"') },
	);

	const findings = await findWeakenedTests(folder, "main", { budget: 5_000 });

	assert.deepEqual(findings.blocked, []);
	assert.ok(
		findings.notes.some((note) => note.startsWith("The check ran out of its 5 seconds after trying 0 of ")),
		findings.notes.join("\n"),
	);
});

function meetsTheOther(own: string, other: string): string {
	return `import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { canVote } from "./form.ts";

test("${own} is planned beside ${other}", async () => {
	const markers = process.env["PLANNING_MARKERS"] ?? "";
	if (process.execArgv.includes("--experimental-test-coverage")) {
		writeFileSync(path.join(markers, "${own}"), "");
		for (let waited = 0; waited < 300 && !existsSync(path.join(markers, "${other}")); waited += 1) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		if (existsSync(path.join(markers, "${other}"))) {
			writeFileSync(path.join(markers, "${own} saw ${other}"), "");
		}
	}
	assert.equal(canVote({ age: 18 }), true);
});
`;
}

test("the check plans its changed test files side by side, not one after another", async (t) => {
	const markers = scratchFolder(t, "planning-markers-");
	process.env["PLANNING_MARKERS"] = markers;
	t.after(() => {
		delete process.env["PLANNING_MARKERS"];
	});
	const first = meetsTheOther("first", "second");
	const second = meetsTheOther("second", "first");
	const folder = changeInFolder(
		t,
		{ "form.ts": form, "first.test.ts": first, "second.test.ts": second },
		{ "first.test.ts": first.replace("const markers", "// Edited.\n\tconst markers"), "second.test.ts": second.replace("const markers", "// Edited.\n\tconst markers") },
	);

	const findings = await findWeakenedTests(folder, "main");

	assert.deepEqual(findings.blocked, []);
	assert.equal(existsSync(path.join(markers, "first saw second")), true, "the first test file was planned alone");
	assert.equal(existsSync(path.join(markers, "second saw first")), true, "the second test file was planned alone");
});
