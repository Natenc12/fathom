import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { scratchFolder } from "../../checks/scratch.ts";
import { appFolder } from "../install.ts";
import type { servePage as Serve } from "../main-page.ts";
import { copyFormulaLibrary, editionFromArguments, isRuntimeWindowFile, putInPlace, repositoryRoot, runTests, windowCode } from "./layout.ts";

test("the build makes the app with no arguments, and nothing else", () => {
	assert.equal(editionFromArguments([]), "app");
	for (const args of [["--demo"], ["--app"], ["app"], ["--demo", "extra"]]) {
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

test("the app's window finds the library that draws formulas beside its own code, where the build puts it", async (t) => {
	const resources = scratchFolder(t, "layout-");
	for (const file of windowCode(repositoryRoot)) {
		const copy = path.join(resources, appFolder, file);
		mkdirSync(path.dirname(copy), { recursive: true });
		copyFileSync(path.join(repositoryRoot, "desktop", file), copy);
	}
	copyFormulaLibrary(repositoryRoot, resources);

	const { servePage } = (await import(pathToFileURL(path.join(resources, appFolder, "main-page.ts")).href)) as { servePage: typeof Serve };
	const answer = servePage(new Request("tutor://app/node_modules/temml/dist/temml.mjs"));
	assert.equal(answer.status, 200);
	assert.equal(await answer.text(), readFileSync(path.join(repositoryRoot, "node_modules/temml/dist/temml.mjs"), "utf8"));
	assert.match(readFileSync(path.join(resources, "node_modules/temml/LICENSE"), "utf8"), /MIT License/);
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
