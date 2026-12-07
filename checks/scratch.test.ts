import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";
import { inScratchFolder, scratchFolder } from "./scratch.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

test("a test's scratch folder is gone once the test ends, whether the test is plain or async", async (t) => {
	let plain = "";
	let waited = "";

	await t.test("plain", (inner) => {
		plain = scratchFolder(inner);
		writeFileSync(path.join(plain, "left.txt"), "something\n");
		assert.ok(existsSync(plain));
	});
	await t.test("async", async (inner) => {
		waited = scratchFolder(inner);
		await Promise.resolve();
		writeFileSync(path.join(waited, "left.txt"), "something\n");
		assert.ok(existsSync(waited));
	});

	assert.equal(existsSync(plain), false);
	assert.equal(existsSync(waited), false);
});

test("a scratch folder made outside a test is gone once the work ends, even when the work fails", () => {
	const returned = inScratchFolder("scratch-", (folder) => {
		writeFileSync(path.join(folder, "left.txt"), "something\n");
		return folder;
	});
	let thrown = "";
	assert.throws(() =>
		inScratchFolder("scratch-", (folder) => {
			thrown = folder;
			throw new Error("the work failed");
		}),
	);

	assert.equal(existsSync(returned), false);
	assert.ok(thrown !== "");
	assert.equal(existsSync(thrown), false);
});

const ways = {
	"a named import": `import { mkdtempSync } from "node:fs";\nmkdtempSync("x-");\n`,
	"an import without the node prefix": `import { mkdtempSync } from "fs";\nmkdtempSync("x-");\n`,
	"the promise version": `import { mkdtemp } from "node:fs/promises";\nawait mkdtemp("x-");\n`,
	"a default import": `import fs from "node:fs";\nfs.mkdtempSync("x-");\n`,
	"a namespace import": `import * as fs from "node:fs";\nfs.mkdtempSync("x-");\n`,
	"a dynamic import": `const { mkdtempSync } = await import("node:fs");\nmkdtempSync("x-");\n`,
};

const tempFolderRules = new Set(["no-restricted-imports", "no-restricted-properties"]);

async function tempFolderProblems(code: string, file: string): Promise<number> {
	const eslint = new ESLint({
		cwd: repositoryRoot,
		flags: ["unstable_native_nodejs_ts_config"],
	});
	const [result] = await eslint.lintText(`${code}export {};\n`, {
		filePath: path.join(repositoryRoot, file),
	});
	assert.ok(result !== undefined);
	assert.deepEqual(result.messages.filter((message) => message.fatal === true), []);
	return result.messages.filter((message) => tempFolderRules.has(message.ruleId ?? "")).length;
}

test("the lint check fails on every way of making a temp folder except the scratch helper", async () => {
	for (const [way, code] of Object.entries(ways)) {
		assert.ok((await tempFolderProblems(code, "checks/scratch.test.ts")) > 0, way);
	}
	assert.equal(
		await tempFolderProblems(ways["a named import"], "checks/scratch.ts"),
		0,
	);
});
