import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { usedBeforeIn } from "./library-before.ts";
import { isNewUserWithNoLibrary, LibraryCalls, type Outcome } from "./main-helper.ts";
import { readLook, writeLook } from "./window-state.ts";

const refused: Outcome = { reply: { ok: false, result: null, error: "There is no library at /somewhere. Make a class to start a new one." } };
const listed: Outcome = { reply: { ok: true, result: { classes: [] }, error: null } };

function student(t: TestContext): { folder: string; home: string; library: string } {
	const home = scratchFolder(t, "library-before-");
	const { HOME: realHome, GCT_LIBRARY: named } = process.env;
	t.after(() => {
		process.env["HOME"] = realHome;
		process.env["GCT_LIBRARY"] = named ?? "";
	});
	process.env["HOME"] = home;
	process.env["GCT_LIBRARY"] = "";
	const folder = path.join(home, "Library/Application Support/Fathom");
	mkdirSync(folder, { recursive: true });
	return { folder, home, library: path.join(folder, "tutor.sqlite3") };
}

function opened(folder: string, outcome: Outcome, library = ""): Promise<unknown> {
	return new LibraryCalls({ request: () => Promise.resolve(outcome) }, isNewUserWithNoLibrary, usedBeforeIn(folder, library)).listClasses();
}

const gone = (library: string): unknown => ({
	shown: "problem",
	message: `The library Fathom used last isn’t there any more. Fathom looked for it at ${library}. If you moved it, put it back there and try again. If you make a class now, Fathom starts a new, empty library.`,
});
const asNew = { shown: "classes", classes: [] };

test("a library that was open at an earlier start and is gone is said to be gone, with where Fathom looked, and nothing is made or moved", async (t) => {
	const { folder, library } = student(t);
	writeLook(folder, "dark");
	writeFileSync(library, "");
	assert.deepEqual(await opened(folder, listed), asNew);
	assert.equal(readLook(folder), "dark");
	rmSync(library);
	const before = readdirSync(folder);

	assert.deepEqual(await opened(folder, refused), gone(library));
	assert.deepEqual(await opened(folder, refused), gone(library));
	assert.deepEqual(readdirSync(folder), before);
});

test("someone who opened Fathom before and never made a class is still shown how to make the first one", async (t) => {
	const { folder } = student(t);
	writeLook(folder, "dark");

	assert.deepEqual(await opened(folder, refused), asNew);
	assert.deepEqual(await opened(folder, refused), asNew);
});

for (const [kept, where, text] of [
	["words not sent", "drafts.json", '{"":{"Hydrology":"What is"}}'],
	["a question that waited", "question.json", '{"":{"className":"Hydrology"}}'],
	["files still to be added", "import.json", '{"":{"className":"Hydrology"}}'],
	["a copy from before an upgrade", "tutor.before-upgrade-to-v9.sqlite3", ""],
	["a copy from before an upgrade in the home folder", "../../../tutor.before-upgrade-to-v9-2.sqlite3", ""],
] as const) {
	test(`${kept} shows that there was a library, also when no earlier start noted it`, async (t) => {
		const { folder, library } = student(t);
		writeFileSync(path.join(folder, where), text);

		assert.deepEqual(await opened(folder, refused), gone(library));
	});
}

test("what was kept for a library named in the settings says nothing about the usual one", async (t) => {
	const { folder } = student(t);
	writeFileSync(path.join(folder, "drafts.json"), '{"/a/term.sqlite3":{"Hydrology":"What is"}}');
	writeFileSync(path.join(folder, "question.json"), "not JSON");
	await opened(folder, listed, "/a/term.sqlite3");

	assert.deepEqual(await opened(folder, refused), asNew);
	assert.equal(readFileSync(path.join(folder, "question.json"), "utf8"), "not JSON");
});

test("a library that goes while Fathom is open is said to be gone too", async (t) => {
	const { folder, library } = student(t);
	const answers = [listed, refused];
	const calls = new LibraryCalls({ request: () => Promise.resolve(answers.shift() ?? refused) }, isNewUserWithNoLibrary, usedBeforeIn(folder, ""));

	assert.deepEqual(await calls.listClasses(), asNew);
	assert.deepEqual(await calls.listClasses(), gone(library));
});

test("the window's own start tells its library calls whether there was a library before, for the library it opens", () => {
	const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");
	assert.match(main, /const library = setup\.helper\.env\["GCT_LIBRARY"\]\?\.trim\(\) \?\? "";\s+const libraryCalls = new LibraryCalls\(helper, setup\.isNewUser, usedBeforeIn\(app\.getPath\("userData"\), library\)\);/);
});
