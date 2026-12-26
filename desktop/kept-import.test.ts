import assert from "node:assert/strict";
import { existsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { importFile, keepingImportsIn, type KeepingImports } from "./kept-import.ts";
import { stoppedWorking } from "./main-helper.ts";
import type { ClassesView, ImportStep, ImportView, ShownFile } from "./preload-bridge.ts";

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
	assert.equal(await held.left(threeClasses), null);
	held.waiting([]);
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
