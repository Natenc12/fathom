import assert from "node:assert/strict";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "./scratch.ts";
import { codeFolders, missingCodeFiles, namedCodeFiles } from "./architecture-docs.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

function scratchRepository(t: TestContext): string {
	const root = scratchFolder(t, "architecture-docs-");
	cpSync(path.join(repositoryRoot, "docs/architecture"), path.join(root, "docs/architecture"), {
		recursive: true,
	});
	mkdirSync(path.join(root, "design/components"), { recursive: true });
	cpSync(
		path.join(repositoryRoot, "design/components/grounder.md"),
		path.join(root, "design/components/grounder.md"),
	);
	for (const folder of codeFolders) {
		const source = path.join(repositoryRoot, folder);
		if (folder === "eval") {
			cpSync(source, path.join(root, folder), { recursive: true });
		} else {
			symlinkSync(source, path.join(root, folder), "dir");
		}
	}
	return root;
}

test("every code file the architecture docs and the grounder page name exists", () => {
	const { checked, missing } = missingCodeFiles(repositoryRoot);
	assert.ok(checked > 0, "the docs should name at least one code file");
	assert.deepEqual(missing, []);
});

test("a named code file that does not exist fails, naming the doc and the file", (t) => {
	const root = scratchRepository(t);
	writeFileSync(
		path.join(root, "docs/architecture/components/window.md"),
		"The window reads `src/gct/does_not_exist.py` for its data.\n",
	);
	assert.deepEqual(missingCodeFiles(root).missing, [
		{
			document: "docs/architecture/components/window.md",
			file: "src/gct/does_not_exist.py",
		},
	]);
});

test("a stale path in the grounder page fails the check", (t) => {
	const root = scratchRepository(t);
	writeFileSync(
		path.join(root, "design/components/grounder.md"),
		"Reads `src/gct/search/gone.py` today.\n",
	);
	assert.deepEqual(missingCodeFiles(root).missing, [
		{ document: "design/components/grounder.md", file: "src/gct/search/gone.py" },
	]);
});

test("decision notes, eval findings and history folders are not read", (t) => {
	const root = scratchRepository(t);
	mkdirSync(path.join(root, "design/decisions"), { recursive: true });
	writeFileSync(
		path.join(root, "design/decisions/0099-stale.md"),
		"Names `src/gct/gone_for_decisions.py`.\n",
	);
	writeFileSync(
		path.join(root, "eval/FINDINGS.md"),
		"Measured on `src/gct/gone_in_findings.py`.\n",
	);
	mkdirSync(path.join(root, "docs/architecture/history"), { recursive: true });
	writeFileSync(
		path.join(root, "docs/architecture/history/old.md"),
		"Names `src/gct/gone_in_history.py`.\n",
	);
	assert.deepEqual(missingCodeFiles(root).missing, []);
});

test("a path is read only when it starts from a code folder and ends in a code extension", () => {
	assert.deepEqual(
		namedCodeFiles(
			"See `design/requirements.md`, the `docs/vision.md`, `src/gct/search/combined.py`, " +
				"and `desktop/renderer/page.ts` but not `src/gct/search/combined.pyc`.",
		),
		["src/gct/search/combined.py", "desktop/renderer/page.ts"],
	);
});
