import assert from "node:assert/strict";
import fs, { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { keepFile } from "./saved-files.ts";

const words = "the page's own calls, as this version of Fathom has them";

function fillTheDisk(t: TestContext): { restore: () => void } {
	const write = fs.writeFileSync;
	return t.mock.method(fs, "writeFileSync", (file: fs.PathOrFileDescriptor, text: string) => {
		write(file, text.slice(0, 5));
		throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
	}).mock;
}

test("a file that is missing, from an older version or half written is written whole, in a folder made for it", (t) => {
	const folder = path.join(scratchFolder(t, "saved-files-"), "app");
	const file = path.join(folder, "preload.js");
	keepFile(file, words);
	assert.equal(readFileSync(file, "utf8"), words);
	for (const older of ["an older version", words.slice(0, 5), ""]) {
		writeFileSync(file, older);
		keepFile(file, words);
		assert.equal(readFileSync(file, "utf8"), words);
	}
	assert.deepEqual(readdirSync(folder), ["preload.js"]);
});

test("a file that already holds the same text is left alone, so a full disk does not matter", (t) => {
	const file = path.join(scratchFolder(t, "saved-files-"), "preload.js");
	keepFile(file, words);
	const { ino, mtimeMs } = statSync(file);
	const disk = fillTheDisk(t);
	keepFile(file, words);
	disk.restore();
	assert.equal(readFileSync(file, "utf8"), words);
	assert.deepEqual([statSync(file).ino, statSync(file).mtimeMs], [ino, mtimeMs]);
});

test("a disk that fills up part way through a write says so, keeps the older file whole and leaves nothing half written behind", (t) => {
	const folder = scratchFolder(t, "saved-files-");
	mkdirSync(path.join(folder, "new"));
	writeFileSync(path.join(folder, "preload.js"), "an older version");
	const disk = fillTheDisk(t);
	for (const file of ["preload.js", "new/preload.js"]) {
		assert.throws(() => {
			keepFile(path.join(folder, file), words);
		}, { code: "ENOSPC" });
	}
	disk.restore();
	assert.equal(readFileSync(path.join(folder, "preload.js"), "utf8"), "an older version");
	assert.deepEqual(readdirSync(folder).sort(), ["new", "preload.js"]);
	assert.deepEqual(readdirSync(path.join(folder, "new")), []);
});
