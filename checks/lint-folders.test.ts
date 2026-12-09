import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const eslint = new ESLint({
	cwd: repositoryRoot,
	flags: ["unstable_native_nodejs_ts_config"],
});

test("the lint check skips the folders a sandbox makes inside the checkout, and still lints the project's own code", async () => {
	for (const file of [
		".venv/lib/python3.14/site-packages/coverage/htmlfiles/coverage_html.js",
		".work/notes.ts",
		"node_modules/some-package/index.js",
	]) {
		assert.equal(await eslint.isPathIgnored(path.join(repositoryRoot, file)), true, file);
	}
	for (const file of ["checks/scratch.ts", "src/venv.ts", "src/.venv-notes/index.ts"]) {
		assert.equal(await eslint.isPathIgnored(path.join(repositoryRoot, file)), false, file);
	}
});
