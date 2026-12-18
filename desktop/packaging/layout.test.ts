import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { editionFromArguments, isRuntimeWindowFile, putInPlace, repositoryRoot, runTests } from "./layout.ts";

test("the build makes the app with no arguments, the demo copy with --demo, and nothing else", () => {
	assert.equal(editionFromArguments([]), "app");
	assert.equal(editionFromArguments(["--demo"]), "demo");
	for (const args of [["--demo", "--demo"], ["demo"], ["--app"], ["--demo", "extra"]]) {
		assert.equal(editionFromArguments(args), undefined, args.join(" "));
	}
});

test("the window's runtime code ships, and its tests, test fixtures and the build itself do not", () => {
	for (const file of ["main.ts", "preload.ts", "renderer/index.html", "renderer/workspace.ts"]) {
		assert.equal(isRuntimeWindowFile(file), true, file);
	}
	for (const file of ["install.test.ts", "renderer/workspace.test.ts", "renderer/fixtures/study.ts", "packaging/build-app.ts", "packaging/prove-app.ts", "speech/listen.swift", "speech/Info.plist"]) {
		assert.equal(isRuntimeWindowFile(file), false, file);
	}
});

function appAt(t: TestContext, folder: string, mark: string): string {
	const app = path.join(scratchFolder(t, "layout-"), folder, "Fathom.app");
	mkdirSync(app, { recursive: true });
	writeFileSync(path.join(app, "mark"), mark);
	return app;
}

test("a checked build replaces the earlier one, and leaves nothing of it behind", (t) => {
	const earlier = appAt(t, "dist", "earlier");
	const staged = appAt(t, "staging", "new");

	putInPlace(staged, earlier);

	assert.equal(readFileSync(path.join(earlier, "mark"), "utf8"), "new");
	assert.equal(existsSync(staged), false);
	assert.equal(existsSync(`${staged}.previous`), false);
});

test("when the new build cannot be moved in, the earlier build stays where it was", (t) => {
	const earlier = appAt(t, "dist", "earlier");
	const missing = path.join(scratchFolder(t, "layout-"), "Fathom.app");

	assert.throws(() => {
		putInPlace(missing, earlier);
	});

	assert.equal(readFileSync(path.join(earlier, "mark"), "utf8"), "earlier");
});

test("the app's checks still run, and still fail, when the build itself runs inside a test run", (t) => {
	const failing = path.join(scratchFolder(t, "layout-"), "failing-check.ts");
	writeFileSync(failing, 'import { test } from "node:test";\ntest("a check the app fails", () => {\n\tthrow new Error("the app failed this check");\n});\n');
	assert.ok(process.env["NODE_TEST_CONTEXT"], "this test runs inside node's test runner");

	assert.equal(runTests(repositoryRoot, failing, {}, "ignore"), 1);
});
