import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { removeLeftOver, removeLeftOverLater } from "./left-over.ts";

const id = "0d9e2b1c-5a4f-4e8b-9c3d-7f6a5b4c3d2e";

test("files in the app folder at the start", (t) => {
	const folder = scratchFolder(t, "left-over-");
	const old = ["question.json", "drafts.json", "import.json", "leaving.json", "window.json", "preload.js"].map((name) => `${name}.${id}.tmp`);
	const others = ["question.json", "drafts.json", "import.json", "window.json", `my-question.json.${id}.tmp`, "question.json.tmp", "question.json.1.tmp", `question.json.${id}.tmp.txt`, `tutor.sqlite3.${id}.tmp`];
	for (const name of [...old, ...others]) {
		writeFileSync(path.join(folder, name), "words");
		utimesSync(path.join(folder, name), 1, 1);
	}
	const underWay = "question.json.1d9e2b1c-5a4f-4e8b-9c3d-7f6a5b4c3d2e.tmp";
	writeFileSync(path.join(folder, underWay), "words");
	const linked = "drafts.json.2d9e2b1c-5a4f-4e8b-9c3d-7f6a5b4c3d2e.tmp";
	symlinkSync("window.json", path.join(folder, linked));
	const inner = "import.json.3d9e2b1c-5a4f-4e8b-9c3d-7f6a5b4c3d2e.tmp";
	mkdirSync(path.join(folder, inner));
	utimesSync(path.join(folder, inner), 1, 1);

	removeLeftOver(folder);

	assert.deepEqual(readdirSync(folder).sort(), [...others, underWay, linked, inner].sort());
	removeLeftOver(path.join(folder, "not there"));
});

test("the window's own start looks after its folder before it reads what was kept", () => {
	assert.match(readFileSync(new URL("main.ts", import.meta.url), "utf8"), /removeLeftOver\(app\.getPath\("userData"\)\);\s+const imports = keepingImportsIn\(/);
});

test("a half-written file from just before the start goes a little over a minute after it", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
	const folder = scratchFolder(t, "left-over-");
	const cutOff = `question.json.${id}.tmp`;
	writeFileSync(path.join(folder, cutOff), "words");
	removeLeftOver(folder);
	removeLeftOverLater(folder);
	t.mock.timers.tick(55_000);
	const underWay = `drafts.json.${id}.tmp`;
	writeFileSync(path.join(folder, underWay), "words");
	utimesSync(path.join(folder, underWay), new Date(), new Date());
	assert.deepEqual(readdirSync(folder).sort(), [cutOff, underWay].sort());

	t.mock.timers.tick(15_000);

	assert.deepEqual(readdirSync(folder), [underWay]);
});

test("the second look is dropped when Fathom quits", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const folder = scratchFolder(t, "left-over-");
	const cutOff = `question.json.${id}.tmp`;
	writeFileSync(path.join(folder, cutOff), "words");
	utimesSync(path.join(folder, cutOff), 1, 1);
	const drop = removeLeftOverLater(folder);

	drop();
	t.mock.timers.tick(600_000);

	assert.deepEqual(readdirSync(folder), [cutOff]);
	const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");
	assert.match(main, /const dropSecondLook = removeLeftOverLater\(app\.getPath\("userData"\)\);\s+stopOnceWindowsClose\(app, \(\) => \{\s+dropSecondLook\(\);/);
});

test("a program that waits only for the second look ends at once", (t) => {
	const code = `import { removeLeftOverLater } from ${JSON.stringify(new URL("left-over.ts", import.meta.url).href)}; removeLeftOverLater(${JSON.stringify(scratchFolder(t, "left-over-"))});`;
	const ended = spawnSync(process.execPath, ["--input-type=module", "--eval", code], { timeout: 30_000, encoding: "utf8" });
	assert.deepEqual([ended.status, ended.signal], [0, null], ended.stderr);
});
