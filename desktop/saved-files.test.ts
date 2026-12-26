import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { keepFile, removeUnfinished, removeUnfinishedNowAndSoon, replaceFile } from "./saved-files.ts";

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

test("every file Fathom saves for itself can be read by this user only, also one that others could read before", (t) => {
	const file = path.join(scratchFolder(t, "saved-files-"), "window.json");
	writeFileSync(file, "{}", { mode: 0o644 });
	replaceFile(file, "{}");
	assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("unfinished copies of Fathom's own files are removed, but no fresh one, no link, no folder and nothing with another name", (t) => {
	const folder = scratchFolder(t, "saved-files-");
	const minute = 60_000;
	const now = Date.now();
	const place = (name: string, age: number, make: (file: string) => void = (file) => { writeFileSync(file, words); }): string => {
		make(path.join(folder, name));
		utimesSync(path.join(folder, name), new Date(now - age), new Date(now - age));
		return name;
	};
	const copy = (of: string): string => `${of}.${randomUUID()}.tmp`;
	const outside = path.join(scratchFolder(t, "saved-files-"), "outside");
	writeFileSync(outside, words);
	utimesSync(outside, new Date(0), new Date(0));
	const kept = [
		place("drafts.json", 9 * minute),
		place(copy("drafts.json"), minute / 2),
		place(copy("another.json"), 9 * minute),
		place(copy("my drafts.json"), 9 * minute),
		place("drafts.json.old.tmp", 9 * minute),
		place(`${copy("drafts.json")}.txt`, 9 * minute),
		place(copy("drafts.json"), 9 * minute, mkdirSync),
		place(copy("drafts.json"), 9 * minute, (file) => { symlinkSync(outside, file); }),
	];
	for (const name of ["drafts.json", "drafts.json", "preload.js"]) {
		place(copy(name), 2 * minute);
	}

	removeUnfinished(folder, [path.join(folder, "drafts.json"), path.join(folder, "preload.js")], now);

	assert.deepEqual(readdirSync(folder).sort(), kept.sort());
	assert.equal(readFileSync(outside, "utf8"), words);
});

test("an unfinished copy that cannot be removed does not keep the others, and a folder that is not there yet stops nothing", (t) => {
	const folder = scratchFolder(t, "saved-files-");
	for (let made = 0; made < 3; made += 1) {
		const file = path.join(folder, `drafts.json.${randomUUID()}.tmp`);
		writeFileSync(file, words);
		utimesSync(file, new Date(0), new Date(0));
	}
	const logged = t.mock.method(console, "error", () => undefined);
	const unlink = fs.unlinkSync;
	let refused = false;
	t.mock.method(fs, "unlinkSync", (file: fs.PathLike) => {
		if (!refused) {
			refused = true;
			throw Object.assign(new Error("EPERM"), { code: "EPERM" });
		}
		unlink(file);
	});
	removeUnfinished(folder, ["drafts.json"]);
	assert.equal(readdirSync(folder).length, 1);
	removeUnfinished(path.join(folder, "not there"), ["drafts.json"]);
	assert.equal(logged.mock.callCount(), 2);
});

test("a copy left just before a restart is removed a little later, and the wait for it keeps nothing running", (t) => {
	const folder = scratchFolder(t, "saved-files-");
	const file = path.join(folder, `drafts.json.${randomUUID()}.tmp`);
	writeFileSync(file, words);
	utimesSync(file, new Date(5_000_000), new Date(5_000_000));
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 5_001_000 });

	removeUnfinishedNowAndSoon(folder, ["drafts.json"]);
	assert.deepEqual(readdirSync(folder), [path.basename(file)]);
	for (let second = 0; second < 100; second += 1) {
		t.mock.timers.tick(1000);
	}

	assert.deepEqual(readdirSync(folder), []);
	t.mock.timers.reset();
	const started = t.mock.method(globalThis, "setTimeout");
	removeUnfinishedNowAndSoon(folder, ["drafts.json"]);
	assert.deepEqual(started.mock.calls.map((call) => call.result?.hasRef()), [false]);
});
