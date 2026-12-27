import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { importFile, keepingImportsIn, type KeepingImports } from "./kept-import.ts";
import { stoppedWorking } from "./main-helper.ts";
import type { ClassesView, ImportStep, ImportView, ShownFile, WaitingFiles } from "./preload-bridge.ts";

const paths = ["/Users/someone/one.pdf", "/Users/someone/two.pdf", "/Users/someone/three.pptx"];
const done: Extract<ImportView, { shown: "done" }> = { shown: "done", className: "Hydrology", files: [], stopped: false };

function finished(file: string, imported: boolean, length = imported ? "1 page" : null): ImportStep {
	return { step: "finished", file, imported, message: "", length };
}

const heldNoted = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const longAgo = "2026-01-01T00:00:00+00:00";

function holding(...filenames: string[]): Parameters<KeepingImports["left"]>[0] {
	return holdingFrom(new Date().toISOString(), ...filenames);
}

function holdingFrom(addedAt: string, ...filenames: string[]): Parameters<KeepingImports["left"]>[0] {
	const files = filenames.map((filename): ShownFile => ({ id: filename, filename, unit: "page", pageCount: 1, length: "1 page", addedAt, firstPage: "" }));
	const view: ClassesView = { shown: "classes", classes: [{ name: "Hydrology", pair: 0, files, pagesCited: 0 }] };
	return { listClasses: () => Promise.resolve(view) };
}

function appFolder(t: TestContext): string {
	return path.join(scratchFolder(t, "kept-import-"), "app");
}

test("files not yet added when Fathom quits are named once at the next start, without those that went in or were refused before", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", ["/a/refused.pdf", ...paths], holding());
	kept.step({ step: "started", file: "refused.pdf" });
	kept.step(finished("refused.pdf", false));
	kept.step(finished("one.pdf", true));
	imports.closing();
	kept.step(finished("two.pdf", false));
	kept.step(finished("three.pptx", false));
	kept.ended({ ...done, stopped: true });

	const next = keepingImportsIn(folder, "");
	assert.deepEqual(await next.left(holding("one.pdf")), { className: "Hydrology", files: ["two.pdf", "three.pptx"] });
	assert.equal(await next.left(holding("one.pdf")), null);
	assert.equal(existsSync(importFile(folder)), false);
});

test("a file that still went in while Fathom was quitting is not named", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	imports.closing();
	kept.step(finished("one.pdf", true));
	kept.step(finished("two.pdf", false));
	assert.deepEqual(await keepingImportsIn(folder, "").left(holding()), { className: "Hydrology", files: ["two.pdf", "three.pptx"] });
});

test("an import that ended while Fathom was open, also with Stop, leaves nothing to say", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	for (const stopped of [false, true]) {
		imports.begin("Hydrology", paths, holding()).ended({ ...done, stopped });
		assert.equal(await keepingImportsIn(folder, "").left(holding()), null);
	}
});

test("a file that was not added is named though the class holds one of the same name", async (t) => {
	const folder = appFolder(t);
	const twice = keepingImportsIn(folder, "");
	const kept = twice.begin("Hydrology", ["/week-1/notes.pdf", "/week-2/notes.pdf"], holding());
	kept.step(finished("notes.pdf", true));
	twice.closing();
	kept.step(finished("notes.pdf", false));
	assert.deepEqual((await keepingImportsIn(folder, "").left(holding("notes.pdf")))?.files, ["notes.pdf"]);

	keepingImportsIn(folder, "").begin("Hydrology", ["/new/week-6.pdf"], holdingFrom(longAgo, "week-6.pdf"));
	await heldNoted();
	assert.deepEqual((await keepingImportsIn(folder, "").left(holdingFrom(longAgo, "week-6.pdf")))?.files, ["week-6.pdf"]);

	keepingImportsIn(folder, "").begin("Hydrology", ["/new/week-6.pdf"], holdingFrom(longAgo, "week-6.pdf"));
	await heldNoted();
	const added = await holding("week-6 (2).pdf").listClasses();
	assert.equal(await keepingImportsIn(folder, "").left({ listClasses: () => Promise.resolve(added) }), null, "a file that went in under a free name was named");
});

test("files the student stopped are not named when Fathom quits before the import has ended", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	imports.stopping();
	imports.closing();
	kept.step(finished("one.pdf", false));
	kept.ended({ ...done, stopped: true });
	assert.equal(await keepingImportsIn(folder, "").left(holding()), null);
});

test("files the student stopped are not named either when the stop is refused only as Fathom closes", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.begin("Hydrology", paths, holding());
	const goesOn = imports.stopping();
	imports.closing();
	goesOn();
	assert.equal(await keepingImportsIn(folder, "").left(holding()), null);
});

test("a file the class already held is not counted as new, so one that went in as Fathom crashed is not named", async (t) => {
	const folder = appFolder(t);
	const kept = keepingImportsIn(folder, "").begin("Hydrology", paths, holdingFrom(longAgo, "one.pdf"));
	await heldNoted();
	kept.step(finished("one.pdf", true, null));
	const first = await holdingFrom(longAgo, "one.pdf").listClasses();
	const second = await holding("two.pdf").listClasses();
	assert.ok(first.shown === "classes" && second.shown === "classes");
	const [before, after] = [first.classes[0], second.classes[0]];
	assert.ok(before && after);
	const both: ClassesView = { shown: "classes", classes: [{ ...before, files: [...before.files, ...after.files] }] };
	assert.deepEqual((await keepingImportsIn(folder, "").left({ listClasses: () => Promise.resolve(both) }))?.files, ["three.pptx"]);
});

test("a page that loads again while files are being added is told nothing, and the names are still kept", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.begin("Hydrology", paths, holding());
	assert.equal(await imports.left(holding()), null);
	assert.equal((await keepingImportsIn(folder, "").left(holding()))?.files.length, 3);
});

test("the end of an import that was stopped does not lose the names of the next one", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const first = imports.begin("Hydrology", ["/a/first.pdf"], holding());
	imports.stopping();
	imports.begin("Hydrology", paths, holding());
	first.ended({ ...done, stopped: true });
	assert.equal((await keepingImportsIn(folder, "").left(holding()))?.files.length, 3);
});

test("adding files again after the helper died does not lose the names of those it left", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.begin("Hydrology", paths, holding()).ended({ shown: "stopped", message: stoppedWorking });
	imports.begin("Geology", ["/b/rocks.pdf"], holding()).ended({ shown: "stopped", message: stoppedWorking });
	imports.stopping();
	assert.deepEqual(await keepingImportsIn(folder, "").left(holding()), { className: "Hydrology", files: ["one.pdf", "two.pdf", "three.pptx"] });
});

test("files left by a crash or a helper that died are named, but not one the class holds, nor any of a class that is gone", async (t) => {
	const folder = appFolder(t);
	const begin = (): void => {
		keepingImportsIn(folder, "").begin("Hydrology", paths, holding()).ended({ shown: "stopped", message: stoppedWorking });
	};
	begin();
	await heldNoted();
	assert.deepEqual(await keepingImportsIn(folder, "").left(holding("one.pdf")), { className: "Hydrology", files: ["two.pdf", "three.pptx"] });
	begin();
	assert.equal(await keepingImportsIn(folder, "").left({ listClasses: () => Promise.resolve({ shown: "classes", classes: [] }) }), null);
	begin();
	assert.equal(await keepingImportsIn(folder, "").left({ listClasses: () => Promise.resolve({ shown: "problem", message: "Busy." }) }), null);
	assert.equal((await keepingImportsIn(folder, "").left(holding()))?.files.length, 3, "the names were lost though the classes could not be read");
});

test("the names are kept apart for each library, without their folders and for this user only, and a damaged or unwritable file stops nothing", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "/one.sqlite3").begin("Hydrology", paths, holding());
	keepingImportsIn(folder, "/two.sqlite3").begin("Hydrology", ["/b/other.pdf"], holding());
	assert.equal(statSync(importFile(folder)).mode & 0o777, 0o600);
	assert.deepEqual((await keepingImportsIn(folder, "/two.sqlite3").left(holding()))?.files, ["other.pdf"]);
	assert.deepEqual((await keepingImportsIn(folder, "/one.sqlite3").left(holding()))?.files, ["one.pdf", "two.pdf", "three.pptx"]);

	keepingImportsIn(folder, "").begin("Hydrology", paths, holding());
	writeFileSync(importFile(folder), "{");
	assert.equal(await keepingImportsIn(folder, "").left(holding()), null);

	const blocked = path.join(scratchFolder(t, "kept-import-"), "file");
	writeFileSync(blocked, "");
	const logged = t.mock.method(console, "error", () => undefined);
	keepingImportsIn(blocked, "").begin("Hydrology", paths, holding()).step(finished("one.pdf", true));
	assert.ok(logged.mock.callCount() > 0);
});

const threeClasses: Parameters<KeepingImports["left"]>[0] = {
	listClasses: () => Promise.resolve({ shown: "classes", classes: ["Hydrology", "Geology", "Biology"].map((name) => ({ name, pair: 0, files: [], pagesCited: 0 })) }),
};
const rocks = { className: "Geology", paths: ["/b/rocks.pdf", "/b/ores.pdf"] };
const cells = { className: "Biology", paths: ["/c/cells.pdf"] };

test("files that waited behind others when Fathom quit are named too, each with its class, but not those of a class that is gone", async (t) => {
	const folder = appFolder(t);
	const quit = (): void => {
		const imports = keepingImportsIn(folder, "");
		const kept = imports.begin("Hydrology", paths, holding());
		imports.waiting([rocks, cells]);
		kept.step(finished("one.pdf", true));
		imports.closing();
		imports.waiting([]);
		imports.begin("Geology", rocks.paths, holding());
		kept.ended({ ...done, stopped: true });
	};
	const waiting = [{ className: "Geology", files: ["rocks.pdf", "ores.pdf"] }, { className: "Biology", files: ["cells.pdf"] }];
	quit();
	assert.deepEqual(await keepingImportsIn(folder, "").left(threeClasses), { className: "Hydrology", files: ["two.pdf", "three.pptx"], waiting });
	assert.equal(existsSync(importFile(folder)), false);
	quit();
	assert.deepEqual(await keepingImportsIn(folder, "").left(holding("one.pdf")), { className: "Hydrology", files: ["two.pdf", "three.pptx"] });
});

test("files still waiting when the ones before them were in, or with nothing being read, are named after a quit; not after Stop or once none waits", async (t) => {
	const folder = appFolder(t);
	const left = (): ReturnType<KeepingImports["left"]> => keepingImportsIn(folder, "").left(threeClasses);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	imports.waiting([cells]);
	kept.ended(done);
	assert.equal(await imports.left(threeClasses), null, "a page that loads again was told of files that wait");
	assert.deepEqual(await left(), { className: "Biology", files: ["cells.pdf"] });

	const held = keepingImportsIn(folder, "");
	held.waiting([cells]);
	assert.deepEqual(["Biology", "Hydrology"].map((each) => held.waitsFor(each)), [true, false]);
	assert.equal(await held.left(threeClasses), null);
	held.waiting([]);
	assert.equal(held.waitsFor("Biology"), false);
	assert.equal(await left(), null);

	const stopped = keepingImportsIn(folder, "");
	stopped.begin("Hydrology", paths, holding());
	stopped.waiting([cells]);
	stopped.stopping();
	assert.equal(await left(), null);

	const died = keepingImportsIn(folder, "");
	const dying = died.begin("Hydrology", paths, holding());
	died.waiting([cells]);
	dying.ended({ shown: "stopped", message: stoppedWorking });
	died.waiting([]);
	assert.deepEqual((await left())?.waiting, [{ className: "Biology", files: ["cells.pdf"] }]);
});

test("lots of one class that follow each other within a second keep their own files apart: every file not added is named, also when it is the only one", async (t) => {
	const folder = appFolder(t);
	const second = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
	const three = ["one.pdf", "two.pdf", "three.pptx"];
	for (const next of [["/b/last.pdf"], ["/b/four.pdf", "/b/five.pdf"]]) {
		const imports = keepingImportsIn(folder, "");
		const first = imports.begin("Hydrology", paths, holding());
		await heldNoted();
		for (const name of three) {
			first.step(finished(name, true));
		}
		first.ended(done);
		imports.begin("Hydrology", next, holdingFrom(second, ...three));
		await heldNoted();
		assert.deepEqual((await keepingImportsIn(folder, "").left(holdingFrom(second, ...three)))?.files, next.map((each) => path.basename(each)));
	}
	const imports = keepingImportsIn(folder, "");
	imports.begin("Hydrology", ["/b/four.pdf", "/b/five.pdf"], holdingFrom(second, ...three));
	await heldNoted();
	assert.deepEqual((await keepingImportsIn(folder, "").left(holdingFrom(second, ...three, "four.pdf")))?.files, ["five.pdf"], "a file that went in just before a crash is named");
});

test("after a Stop that did not get through, the files that go on are noted again as they now are, unless they have ended or others have begun", async (t) => {
	const folder = appFolder(t);
	const left = async (): Promise<string[] | undefined> => (await keepingImportsIn(folder, "").left(holding("one.pdf")))?.files;
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	await heldNoted();
	const goesOn = imports.stopping();
	kept.step(finished("one.pdf", true));
	assert.equal(existsSync(importFile(folder)), false);
	goesOn();
	assert.deepEqual(await left(), ["two.pdf", "three.pptx"]);
	const late = imports.stopping();
	kept.ended(done);
	late();
	assert.equal(await left(), undefined);
	const first = imports.begin("Hydrology", paths, holding());
	const later = imports.stopping();
	first.ended({ ...done, stopped: true });
	imports.begin("Hydrology", ["/b/new.pdf"], holding("one.pdf"));
	later();
	assert.deepEqual(await left(), ["new.pdf"]);
});

test("files left by a quit are still told when others begin before the window has asked", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "").begin("Hydrology", paths, holding());
	const next = keepingImportsIn(folder, "");
	const asked = next.left(holding());
	next.begin("Hydrology", ["/b/new.pdf"], holding());
	assert.deepEqual((await asked)?.files, ["one.pdf", "two.pdf", "three.pptx"]);
	assert.deepEqual((await keepingImportsIn(folder, "").left(holding()))?.files, ["new.pdf"], "the note of the new files went with the old one");
});

const lot = (className: string, ...paths: string[]): WaitingFiles => ({ className, paths });

async function leftIn(folder: string, library: Parameters<KeepingImports["left"]>[0]): Promise<{ className: string; files: string[] }[] | null> {
	const left = await keepingImportsIn(folder, "").left(library);
	if (left === null) {
		return null;
	}
	const lots = [left, ...(left.waiting ?? [])];
	return [...new Set(lots.map((each) => each.className))].map((className) => ({ className, files: lots.filter((each) => each.className === className).flatMap((each) => each.files) }));
}

function classes(...names: string[]): Parameters<KeepingImports["left"]>[0] {
	return { listClasses: () => Promise.resolve({ shown: "classes", classes: names.map((name) => ({ name, pair: 0, files: [], pagesCited: 0 })) }) };
}

test("files still waiting are named once with those being read, together for each class, by name only and also after a crash", async (t) => {
	for (const closes of [true, false]) {
		const folder = appFolder(t);
		const imports = keepingImportsIn(folder, "");
		const kept = imports.begin("Hydrology", paths, holding());
		imports.waiting([lot("Geology", "/b/rocks.pdf", "/b/faults.pdf"), lot("Hydrology", "/c/four.pdf"), lot("Gone", "/d/gone.pdf")]);
		kept.step(finished("one.pdf", true));
		if (closes) {
			imports.closing();
			kept.step(finished("two.pdf", false));
			kept.step(finished("three.pptx", false));
			kept.ended({ ...done, stopped: true });
		}
		assert.doesNotMatch(readFileSync(importFile(folder), "utf8"), /\/[a-zA-Z]/);
		assert.equal(statSync(importFile(folder)).mode & 0o777, 0o600);
		const all = classes("Geology", "Hydrology", "Biology");
		assert.deepEqual(await leftIn(folder, all), [
			{ className: "Hydrology", files: ["two.pdf", "three.pptx", "four.pdf"] },
			{ className: "Geology", files: ["rocks.pdf", "faults.pdf"] },
		]);
		assert.equal(await leftIn(folder, all), null);
		assert.equal(existsSync(importFile(folder)), false);
	}
});

test("a lot whose turn comes is named once, whether Fathom dies before it begins, as it begins or after, and not once it was added", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const named = async (): Promise<unknown> => {
		const saved = readFileSync(importFile(folder), "utf8");
		const left = await leftIn(folder, classes("Hydrology", "Geology"));
		writeFileSync(importFile(folder), saved);
		return left;
	};
	const rocks = [{ className: "Geology", files: ["rocks.pdf"] }];
	const first = imports.begin("Hydrology", ["/a/one.pdf"], holding());
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	first.step(finished("one.pdf", true));
	first.ended(done);
	assert.deepEqual(await named(), rocks);
	const second = imports.begin("Geology", ["/b/rocks.pdf"], holding());
	assert.deepEqual(await named(), rocks);
	imports.waiting([]);
	assert.deepEqual(await named(), rocks);
	second.step(finished("rocks.pdf", true));
	assert.equal(existsSync(importFile(folder)), false);
});

test("a lot that begins takes only itself off those that wait", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.waiting([lot("Geology", "/b/rocks.pdf"), lot("Biology", "/c/cells.pdf")]);
	imports.begin("Geology", ["/b/rocks.pdf"], holding());
	assert.deepEqual(await leftIn(folder, classes("Geology", "Biology")), [{ className: "Geology", files: ["rocks.pdf"] }, { className: "Biology", files: ["cells.pdf"] }]);
});

test("a second lot for a class loses no name to files the lot before it added in the same second, also when that one was stopped", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-01T10:00:05.200Z") });
	const inThatSecond = "2026-01-01T10:00:05+00:00";
	for (const stops of [false, true]) {
		const folder = appFolder(t);
		const imports = keepingImportsIn(folder, "");
		const first = imports.begin("Hydrology", ["/a/one.pdf"], holding());
		if (stops) {
			imports.stopping();
		}
		first.step(finished("one.pdf", true));
		first.ended({ ...done, stopped: stops });
		imports.begin("Hydrology", ["/a/two.pdf", "/a/three.pdf"], holdingFrom(inThatSecond, "one.pdf", "one (2).pdf"));
		await heldNoted();
		const saved = readFileSync(importFile(folder), "utf8");
		assert.deepEqual(await leftIn(folder, holdingFrom(inThatSecond, "one.pdf")), [{ className: "Hydrology", files: ["two.pdf", "three.pdf"] }]);
		writeFileSync(importFile(folder), saved);
		assert.deepEqual(await leftIn(folder, holdingFrom(inThatSecond, "one.pdf", "two.pdf")), [{ className: "Hydrology", files: ["three.pdf"] }]);
		writeFileSync(importFile(folder), saved);
		const slowlyFinished = await holdingFrom(longAgo, "one.pdf").listClasses();
		const quick = await holdingFrom(inThatSecond, "two.pdf").listClasses();
		assert.ok(slowlyFinished.shown === "classes" && quick.shown === "classes");
		const files = [...slowlyFinished.classes, ...quick.classes].flatMap((each) => each.files);
		const both: ClassesView = { shown: "classes", classes: [{ name: "Hydrology", pair: 0, files, pagesCited: 0 }] };
		assert.deepEqual(await leftIn(folder, { listClasses: () => Promise.resolve(both) }), [{ className: "Hydrology", files: ["three.pdf"] }], "a file saved well before its import ended was counted");
		writeFileSync(importFile(folder), saved);
		assert.deepEqual(await leftIn(folder, holdingFrom(inThatSecond, "one (2).pdf")), [{ className: "Hydrology", files: ["two.pdf", "three.pdf"] }], "a file that went in under a free name was taken for one of the next lot");
		t.mock.timers.setTime(Date.now() + 1000);
		imports.begin("Hydrology", ["/c/one.pdf", "/a/five.pdf"], holdingFrom(inThatSecond, "one.pdf", "two.pdf"));
		await heldNoted();
		assert.deepEqual(await leftIn(folder, holdingFrom(new Date().toISOString(), "one (2).pdf")), [{ className: "Hydrology", files: ["five.pdf"] }], "files added before that second were counted");
		t.mock.timers.setTime(Date.parse("2026-01-01T10:00:05.200Z"));
	}
});

test("files added while a stopped lot was still ending are named when the helper dies then", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	imports.stopping();
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	kept.ended({ shown: "stopped", message: stoppedWorking });
	imports.waiting([]);
	assert.deepEqual(await leftIn(folder, classes("Hydrology", "Geology")), [{ className: "Geology", files: ["rocks.pdf"] }]);
});

test("Stop leaves nothing to say about the files that waited, also when nothing was being read", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.begin("Hydrology", paths, holding());
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	imports.stopping();
	assert.equal(existsSync(importFile(folder)), false);
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	assert.deepEqual(await leftIn(folder, classes("Geology")), [{ className: "Geology", files: ["rocks.pdf"] }]);
	imports.waiting([]);
	assert.equal(existsSync(importFile(folder)), false);
});

test("files that wait follow a renamed class and go with a deleted one, also when a new class takes its name", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.waiting([lot("Hydrology", "/a/one.pdf"), lot("Geology", "/b/rocks.pdf")]);
	assert.equal(await imports.left(classes("Geology")), null, "files that still wait were called left behind");
	imports.classGone("Hydrology", "Rivers");
	imports.classGone("Geology");
	assert.deepEqual(await leftIn(folder, classes("Hydrology", "Rivers", "Geology")), [{ className: "Rivers", files: ["one.pdf"] }]);
});

test("the files that waited when the helper died are still named, though the window has given up on them", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", ["/a/one.pdf"], holding());
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	kept.ended({ shown: "stopped", message: stoppedWorking });
	imports.waiting([]);
	assert.deepEqual(await leftIn(folder, classes("Hydrology", "Geology")), [{ className: "Hydrology", files: ["one.pdf"] }, { className: "Geology", files: ["rocks.pdf"] }]);
});

test("names kept before files that wait were kept too are still told, and a damaged list of them stops nothing", async (t) => {
	const folder = appFolder(t);
	mkdirSync(folder);
	const before = { className: "Hydrology", files: ["one.pdf"], began: Date.now(), added: 0 };
	writeFileSync(importFile(folder), JSON.stringify({ "": before }));
	assert.deepEqual(await leftIn(folder, holding()), [{ className: "Hydrology", files: ["one.pdf"] }]);
	for (const waiting of [7, null, [null], [{ className: "Hydrology", files: [7] }]]) {
		writeFileSync(importFile(folder), JSON.stringify({ "": { ...before, waiting } }));
		assert.deepEqual(await leftIn(folder, holding()), [{ className: "Hydrology", files: ["one.pdf"] }]);
	}
});

test("files added while the classes are still being read at the start are kept, and the notice from last time does not erase them", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "").begin("Hydrology", ["/a/old.pdf"], holding());
	const imports = keepingImportsIn(folder, "");
	const left = imports.left(classes("Hydrology", "Geology"));
	imports.begin("Hydrology", ["/a/new.pdf"], holding());
	imports.waiting([lot("Geology", "/b/rocks.pdf")]);
	await left;
	assert.deepEqual(await leftIn(folder, classes("Hydrology", "Geology")), [{ className: "Hydrology", files: ["new.pdf"] }, { className: "Geology", files: ["rocks.pdf"] }]);
});

test("files still to be added: the first class of a library", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "").waiting([lot("Hydrology", "/a/one.pdf")]);
	const imports = keepingImportsIn(folder, "");
	imports.libraryStarted();
	assert.equal(existsSync(importFile(folder)), false);
	assert.equal(await imports.left(classes("Hydrology")), null);
	imports.waiting([lot("Hydrology", "/a/two.pdf")]);
	imports.libraryStarted();
	assert.deepEqual(await leftIn(folder, classes("Hydrology")), [{ className: "Hydrology", files: ["two.pdf"] }]);
});

test("files still to be added: the first class of a library, made while the classes are being listed", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "").waiting([lot("Hydrology", "/a/one.pdf")]);
	const imports = keepingImportsIn(folder, "");
	const left = imports.left(classes("Hydrology"));
	imports.libraryStarted();
	assert.equal(await left, null);
	assert.equal(existsSync(importFile(folder)), false);
});

const isAScan = "scan.pdf is probably a scan.";
const scans = { className: "Geology", files: [{ file: "scan.pdf", message: isAScan }] };
const locked = { className: "Hydrology", files: [{ file: "locked.pdf", message: "locked.pdf is password-protected." }] };
const starts = (folder: string, library = ""): Promise<Awaited<ReturnType<KeepingImports["left"]>>> => keepingImportsIn(folder, library).left(threeClasses);

test("refused files are kept with their reasons over every start until the window says they are off, and beside files still being added", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.refused([{ ...scans, files: [{ file: "/Users/someone/scan.pdf", message: isAScan }] }, locked]);
	assert.equal(statSync(importFile(folder)).mode & 0o777, 0o600);
	assert.ok(!readFileSync(importFile(folder), "utf8").includes("/Users/"));
	for (let start = 0; start < 3; start += 1) {
		assert.deepEqual(await starts(folder), { className: "", files: [], refused: [scans, locked] });
	}
	const going = keepingImportsIn(folder, "");
	going.begin("Hydrology", paths, holding());
	assert.deepEqual(await keepingImportsIn(folder, "").left(threeClasses), { className: "Hydrology", files: ["one.pdf", "two.pdf", "three.pptx"], refused: [scans, locked] }, "a start where files were added before the window asked lost the refused ones");
	const next = keepingImportsIn(folder, "");
	await next.left(threeClasses);
	next.refused([locked]);
	next.begin("Geology", ["/b/rocks.pdf"], holding()).ended({ shown: "done", className: "Geology", files: [], stopped: false });
	assert.deepEqual((await starts(folder))?.refused, [locked]);
	const last = keepingImportsIn(folder, "");
	await last.left(threeClasses);
	last.refused([]);
	assert.equal(existsSync(importFile(folder)), false);
});

test("refused files are still there at the next start when the classes could not be read at this one", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "").refused([locked]);
	const busy = keepingImportsIn(folder, "");
	assert.equal(await busy.left({ listClasses: () => Promise.resolve({ shown: "problem", message: "Busy." }) }), null);
	busy.refused([scans]);
	assert.deepEqual((await starts(folder))?.refused, [locked, scans]);
});

test("refused files follow a renamed class, go with a deleted one also after the window has closed, and go with the library before a new one", async (t) => {
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	imports.refused([scans, locked]);
	imports.classGone("Geology", "Biology");
	assert.deepEqual((await starts(folder))?.refused, [{ ...scans, className: "Biology" }, locked]);
	const early = keepingImportsIn(folder, "");
	early.classGone("Biology", "Geology");
	assert.deepEqual((await starts(folder))?.refused, [scans, locked]);
	const closed = keepingImportsIn(folder, "");
	await closed.left(threeClasses);
	closed.closing();
	closed.classGone("Hydrology");
	assert.deepEqual((await starts(folder))?.refused, [scans]);
	const gone = keepingImportsIn(folder, "");
	assert.equal(await gone.left(holding()), null, "refused files of a class that is gone came back");
	assert.equal(existsSync(importFile(folder)), false);
	keepingImportsIn(folder, "").refused([scans]);
	keepingImportsIn(folder, "").libraryStarted();
	assert.equal(existsSync(importFile(folder)), false);
});

test("refused files are kept apart for each library, and a damaged one, or a damaged import beside them, costs only itself", async (t) => {
	const folder = appFolder(t);
	keepingImportsIn(folder, "/one.sqlite3").refused([scans]);
	keepingImportsIn(folder, "/two.sqlite3").refused([locked]);
	assert.deepEqual((await starts(folder, "/one.sqlite3"))?.refused, [scans]);
	assert.deepEqual((await starts(folder, "/two.sqlite3"))?.refused, [locked]);
	const damaged = [7, { className: "Biology" }, { className: "Geology", files: [{ file: 7, message: isAScan }, ...scans.files] }, { className: "Biology", files: [null] }];
	writeFileSync(importFile(folder), JSON.stringify({ "": { className: "Hydrology", files: ["one.pdf"], added: 0, refused: damaged } }));
	assert.deepEqual(await starts(folder), { className: "Hydrology", files: ["one.pdf"], refused: [scans] });
	writeFileSync(importFile(folder), JSON.stringify({ "": { className: 7, refused: [locked] } }));
	assert.deepEqual(await starts(folder), { className: "", files: [], refused: [locked] });
	writeFileSync(importFile(folder), JSON.stringify({ "": { className: "Hydrology", files: ["one.pdf"], added: 0, refused: "scan.pdf" } }));
	assert.deepEqual(await starts(folder), { className: "Hydrology", files: ["one.pdf"] });
});

test("the files being added when their class is renamed are named under its new name after a quit, also when the rename is done as Fathom closes, and go with a deleted class", async (t) => {
	for (const closed of [false, true]) {
		const folder = appFolder(t);
		const imports = keepingImportsIn(folder, "");
		const kept = imports.begin("Hydrology", paths, holding());
		await heldNoted();
		kept.step(finished("one.pdf", true));
		if (closed) {
			imports.closing();
			kept.step(finished("two.pdf", false));
		}
		imports.classGone("Geology", "Rocks");
		imports.classGone("Hydrology", "Rivers");
		if (!closed) {
			imports.closing();
			kept.step(finished("two.pdf", false));
		}
		const file = { id: "one.pdf", filename: "one.pdf", unit: "page" as const, pageCount: 1, length: "1 page", addedAt: longAgo, firstPage: "" };
		const view: ClassesView = { shown: "classes", classes: [{ name: "Rivers", pair: 0, files: [file], pagesCited: 0 }] };
		assert.deepEqual(await keepingImportsIn(folder, "").left({ listClasses: () => Promise.resolve(view) }), { className: "Rivers", files: ["two.pdf", "three.pptx"] });
	}
	const folder = appFolder(t);
	const imports = keepingImportsIn(folder, "");
	const kept = imports.begin("Hydrology", paths, holding());
	imports.closing();
	imports.classGone("Hydrology");
	kept.step(finished("one.pdf", false));
	assert.equal(existsSync(importFile(folder)), false);
});
