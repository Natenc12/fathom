import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync, truncateSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { scratchFolder } from "../checks/scratch.ts";
import { keepingImportsIn, type KeepingImports } from "./kept-import.ts";
import { keepingIn, type Keeping } from "./kept-question.ts";
import { chosenFiles, Helper, isNewUserWithNoLibrary, libraryGone, LibraryCalls, noLibraryYet, stopOnceWindowsClose, stoppedWorking, unfinished, type Outcome } from "./main-helper.ts";
import { notOurPage, pageCalls, type PageEvent } from "./main-page.ts";
import { bridgeName, channels, type AskStage, type DoneView, type Frame, type GuideView, type ImportProgress, type ImportStep, type KeptQuestions, type LookChoice, type LookView, type SavedReply } from "./preload-bridge.ts";

type Progress = Record<string, unknown>;

interface Sent {
	fields: Record<string, unknown>;
	progress: (progress: Progress) => void;
	answer: (outcome: Outcome) => void;
}

const noSignIn = { start: () => Promise.resolve("cancelled" as const), again: () => Promise.resolve(), cancel: () => Promise.resolve() };
const noQuestions: Keeping = { keep: () => undefined, unanswered: () => Promise.resolve(null), keepDrafts: () => Promise.resolve(), drafts: () => ({}), saveDrafts: () => undefined, classGone: () => undefined, libraryStarted: () => undefined, wordsGone: () => undefined, fileGone: () => undefined, heldWords: () => Promise.resolve({}), classRenaming: () => () => undefined, chatLeaving: () => () => undefined, chatMade: () => undefined };
const noImports: KeepingImports = { begin: () => ({ step: () => undefined, ended: () => undefined }), waiting: () => undefined, refused: () => undefined, classGone: () => undefined, libraryStarted: () => undefined, stopping: () => () => undefined, closing: () => undefined, waitsFor: () => false, left: () => Promise.resolve(null) };
const noFrame = { frame: (): Frame => ({ sidebar: 264, panel: 360 }), setFrame: (): void => undefined };

class StandInHelper {
	readonly sent: Sent[] = [];
	readonly #answerAtOnce: Outcome | undefined;

	constructor(answerAtOnce?: Outcome) {
		this.#answerAtOnce = answerAtOnce;
	}

	request(fields: Record<string, unknown>, onProgress?: (progress: Progress) => void, onSent?: (id: number) => void) {
		return new Promise<Outcome>((answer) => {
			onSent?.(this.sent.length + 100);
			this.sent.push({ fields, progress: onProgress ?? (() => undefined), answer });
			if (this.#answerAtOnce !== undefined) {
				answer(this.#answerAtOnce);
			}
		});
	}

	ops(): unknown[] {
		return this.sent.map((each) => each.fields["op"]);
	}

	answer(position: number, ok: boolean, result: unknown, error: string | null = null): void {
		this.sent[position]?.answer({ reply: { ok, result, error } });
	}
}

const listed = {
	classes: [
		{
			name: "Hydrology",
			files: [
				{ id: "d1", filename: "hydrology-notes.pdf", page_count: 4, unit: "page", length: "4 pages", added_at: "2026-12-17T22:51:40+00:00", first_page: "Hydrology notes. Base flow." },
				{ id: "d2", filename: "one-slide.pptx", page_count: 1, unit: "slide", length: "1 slide", added_at: null, first_page: "" },
			],
			pair: 6,
			pages_cited: 3,
		},
	],
};

const shownClasses = {
	shown: "classes",
	classes: [
		{
			name: "Hydrology",
			files: [
				{ id: "d1", filename: "hydrology-notes.pdf", length: "4 pages", pageCount: 4, unit: "page", addedAt: "2026-12-17T22:51:40+00:00", firstPage: "Hydrology notes. Base flow." },
				{ id: "d2", filename: "one-slide.pptx", length: "1 slide", pageCount: 1, unit: "slide", addedAt: null, firstPage: "" },
			],
			pair: 6,
			pagesCited: 3,
		},
	],
};

const keywordOnly =
	"This answer used keyword search only, because the search model is not installed.";
const standIn = "the free stand-in model (standin-quoted-sentence-v1), which does not really read";
const baseFlowPassage = "05e0f7aa5da581dd9b27dc987e682ae5c019645ee23bcbaaa1b9bb16ff308f9f";
const runoffTopic = { file: "watershed-notes.pdf", firstPage: 9, lastPage: 12 };
const firstGaugePassage = "922857d8038d25034e42995968158c518e64036e63e10f559aa7e9b603697373";
const middleGaugePassage = "e9600a5fd4ef7f8ca300ac10675c88a807adbe9cab330c5da91b931199db3514";

const baseFlowExchange = {
	question: "What is base flow?",
	asked_at: "2026-12-17T22:51:40.835070+00:00",
	understood_as: null,
	state: "GROUNDED",
	heading: "answered from your files.",
	nothing_matched: false,
	answer: "The base flow of a river is the part of its flow fed by groundwater. [1]",
	citations: [
		{ number: 1, label: "S1", passage_id: baseFlowPassage, file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2 },
	],
	unchecked_because: [],
	sources: [{ numbers: [1], file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2 }],
	gaps: [],
	answered_by: standIn,
};

const baseFlowReply: SavedReply = {
	question: "What is base flow?",
	askedAt: "2026-12-17T22:51:40.835070+00:00",
	understoodAs: null,
	state: "GROUNDED",
	heading: "answered from your files.",
	nothingMatched: false,
	answer: "The base flow of a river is the part of its flow fed by groundwater. [1]",
	citations: [{ number: 1, passageId: baseFlowPassage, file: "hydrology-notes.pdf", unit: "page", pageOrSlide: 2 }],
	gaps: [],
	uncheckedBecause: [],
	example: null,
};

const settled = () => new Promise((resolve) => setImmediate(resolve));

test("making a class writes it and a fresh list to the helper together, and answers with both", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const made = calls.addClass("Hydrology");

	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[{ op: "add-class", name: "Hydrology" }, { op: "list" }],
	);
	helper.answer(0, true, { class: "Hydrology", pair: 6, new_library: false });
	helper.answer(1, true, listed);
	assert.deepEqual(await made, { shown: "made", name: "Hydrology", pair: 6, classes: shownClasses });
	const listing = calls.listClasses();
	helper.answer(2, true, listed);
	assert.deepEqual(await listing, shownClasses);
});

test("a list the helper cannot give is an empty list for a new user, and the helper's own words for someone with a library", async () => {
	const missing =
		"There is no library at /Users/someone/tutor.sqlite3. Make a class to start a new one.";
	const refused: Outcome = { reply: { ok: false, result: null, error: missing } };

	const forNewUser = await new LibraryCalls(new StandInHelper(refused), () => true).listClasses();
	const forExistingUser = await new LibraryCalls(new StandInHelper(refused), () => false).listClasses();
	const afterFirstClass = await new LibraryCalls(new StandInHelper({ reply: { ok: true, result: listed, error: null } }), () => true).listClasses();

	assert.deepEqual(forNewUser, { shown: "classes", classes: [] });
	assert.deepEqual(afterFirstClass, shownClasses);
	assert.deepEqual(forExistingUser, { shown: "problem", message: missing });
});

test("the status call asks the helper once, says ready when nothing is wrong, and shows the helper's words when search is not ready or the helper stopped", async () => {
	const ready = new StandInHelper();
	const check = new LibraryCalls(ready, () => false).status();
	ready.answer(0, true, { search_problem: null, claude: null });
	assert.deepEqual(await check, { shown: "ready", claude: { state: "unused" } });
	assert.deepEqual(ready.sent.map((each) => each.fields), [{ op: "status" }]);

	const noSearch = "Fathom cannot search your files by meaning yet, because its search model is missing or damaged. Questions may miss pages until it is back.";
	const notReady: Outcome = { reply: { ok: true, result: { search_problem: noSearch, claude: null }, error: null } };
	assert.deepEqual(await new LibraryCalls(new StandInHelper(notReady)).status(), { shown: "problem", message: noSearch, claude: { state: "unused" } });

	const refused: Outcome = { reply: { ok: false, result: null, error: "The helper could not check." } };
	assert.deepEqual(await new LibraryCalls(new StandInHelper(refused)).status(), { shown: "problem", message: "The helper could not check.", claude: { state: "unknown" } });
	assert.deepEqual(await new LibraryCalls(new StandInHelper({ stopped: stoppedWorking })).status(), { shown: "stopped", message: stoppedWorking, claude: { state: "unknown" } });
});

test("the status call passes on the helper's words about a second library, alone and after a search problem", async () => {
	const second = "There are two Fathom libraries on this Mac.";
	const said = async (search_problem: string | null): Promise<unknown> => {
		const reply: Outcome = { reply: { ok: true, result: { search_problem, claude: null, second_library: second }, error: null } };
		return new LibraryCalls(new StandInHelper(reply)).status();
	};

	assert.deepEqual(await said(null), { shown: "problem", message: second, claude: { state: "unused" } });
	assert.deepEqual(await said("No search."), { shown: "problem", message: `No search. ${second}`, claude: { state: "unused" } });
});

test("sign-in to Claude (issue #418's plan): the status call passes on Claude's sign-in state, keeping the email and plan when ready and calling anything it cannot read unknown", async () => {
	const said = async (claude: unknown): Promise<unknown> => {
		const reply: Outcome = { reply: { ok: true, result: { search_problem: null, claude }, error: null } };
		return (await new LibraryCalls(new StandInHelper(reply)).status()).claude;
	};

	assert.deepEqual(await said({ state: "ready", email: "you@example.com", plan: "max" }), { state: "ready", email: "you@example.com", plan: "max" });
	assert.deepEqual(await said({ state: "ready", email: null, plan: null }), { state: "ready", email: null, plan: null });
	assert.deepEqual(await said({ state: "ready", email: null, plan: null, address: "claude.school.example" }), { state: "ready", email: null, plan: null, address: "claude.school.example" });
	assert.deepEqual(await said({ state: "ready", email: null, plan: null, address: 5 }), { state: "ready", email: null, plan: null });
	assert.deepEqual(await said({ state: "signed-out" }), { state: "signed-out" });
	assert.deepEqual(await said({ state: "unknown" }), { state: "unknown" });
	assert.deepEqual(await said({ state: "logged-in" }), { state: "unknown" });
	assert.deepEqual(await said(undefined), { state: "unknown" });
	assert.deepEqual(await said(null), { state: "unused" });
});

test("sign-in to Claude (issue #418's plan): a helper failure marked as Claude being signed out reaches the window in the window's own words, and any other failure keeps the helper's words", async () => {
	const terminalWords = "Claude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, sign in with /login, then try again.";
	const standInProcess = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id, op } = JSON.parse(line);
			const reply = op === "guide" && id === 1
				? { type: "reply", ok: false, result: {}, error: "Not found yet.", error_kind: "not-found-yet" }
				: op === "guide"
				? { type: "reply", ok: false, result: null, error: "Claude stopped before it finished." }
				: { type: "reply", ok: false, result: null, error: "ERROR: no answer.\\n\\n" + ${JSON.stringify(terminalWords)}, error_kind: "claude-signed-out" };
			process.stdout.write(JSON.stringify({ id, ...reply }) + "\\n");
		});
	`;
	const helper = new Helper({ command: process.execPath, args: ["-e", standInProcess], cwd: import.meta.dirname, env: process.env }, () => undefined);
	try {
		const calls = new LibraryCalls(helper);
		assert.deepEqual(await calls.guide("Hydrology", "What is base flow?", "next", []), { shown: "problem", message: "Not found yet.", notYet: true });
		const why = "Claude isn’t signed in on this Mac, or its sign-in has expired.";
		const signedOut = { shown: "problem", message: `Fathom couldn’t answer: ${why}`, signedOut: true };
		const inReview = (what: string): unknown => ({ shown: "problem", message: `${what}: ${why} Sign in to Claude, then try again.`, signedOut: true });

		assert.deepEqual(await calls.ask("Hydrology", "What is base flow?", null, () => undefined), signedOut);
		assert.deepEqual(await calls.checkAnswer("Hydrology", 1, 0, "0.2 million"), inReview("Your answer was not checked"));
		assert.deepEqual(await calls.checkReview("Hydrology", 1, "groundwater", baseFlowPassage), inReview("Your answer was not checked"));
		assert.deepEqual(await calls.startReview("Hydrology", null), inReview("Review did not start"));
		assert.deepEqual(await calls.moreReview("Hydrology", null), inReview("No more questions were written"));
		assert.deepEqual(await calls.addReview("Hydrology", "p-1"), inReview("Nothing was added to Review"));
		assert.deepEqual(await calls.guide("Hydrology", "What is base flow?", "next", [], () => undefined), { shown: "problem", message: "Claude stopped before it finished." });
	} finally {
		await helper.stop();
	}
});

test("a class the library refuses comes back with the helper's own words", async () => {
	const helper = new StandInHelper();
	const refusal =
		"There is already a class called 'Hydrology', which reads the same as this name. Choose another name.";

	const made = new LibraryCalls(helper).addClass("hydrology");
	helper.answer(0, false, {}, refusal);
	helper.answer(1, true, listed);

	assert.deepEqual(await made, { shown: "problem", message: refusal });
});

test("an import passes on each step the helper reports, refusals in the helper's own words, and only pages and slides as units", async () => {
	const helper = new StandInHelper();
	const steps: ImportStep[] = [];
	const refusal = "notes.txt is not a PDF or PowerPoint (.pptx) file. Save or export it as a PDF, then add that copy.";

	const imported = new LibraryCalls(helper).importFiles("Hydrology", ["/a.pdf", "/notes.txt"], (step) => {
		steps.push(step);
	});
	await settled();
	const [sent] = helper.sent;
	assert.ok(sent);
	assert.deepEqual(sent.fields, { op: "import", class: "Hydrology", files: ["/a.pdf", "/notes.txt"] });
	const progress = { id: 1, type: "progress" };
	sent.progress({ ...progress, step: "started", file: "/a.pdf" });
	sent.progress({ ...progress, step: "read", file: "/a.pdf", unit: "page", number: 1, of: 4 });
	sent.progress({ ...progress, step: "read", file: "/a.pdf", unit: "chapter", number: 2, of: 4 });
	sent.progress({ ...progress, step: "ready", file: "/a.pdf", percent: 40 });
	sent.progress({ ...progress, step: "ready", file: "/a.pdf", percent: "most" });
	sent.progress({ ...progress, step: "finished", file: "/a.pdf", imported: true, message: "Added a.pdf (4 pages).", length: "4 pages" });
	sent.progress({ ...progress, step: "finished", file: "/notes.txt", imported: false, message: refusal, length: null });
	helper.answer(
		0,
		false,
		{
			class: "Hydrology",
			files: [
				{ file: "/a.pdf", imported: true, message: "Added a.pdf (4 pages)." },
				{ file: "/notes.txt", imported: false, message: refusal },
			],
		},
		refusal,
	);

	assert.equal((await imported).shown, "done");
	assert.deepEqual(steps, [
		{ step: "started", file: "/a.pdf" },
		{ step: "read", file: "/a.pdf", unit: "page", number: 1, of: 4 },
		{ step: "ready", file: "/a.pdf", percent: 40 },
		{ step: "finished", file: "/a.pdf", imported: true, message: "Added a.pdf (4 pages).", length: "4 pages" },
		{ step: "finished", file: "/notes.txt", imported: false, message: refusal, length: null },
	]);
});

test("an import passes on which saved file was only partly read, and nothing else in that field", async () => {
	const helper = new StandInHelper();
	const steps: ImportStep[] = [];
	const message = "Added reader (2).pdf (41 pages). Search cannot find 40 of its pages.";
	const imported = new LibraryCalls(helper).importFiles("Hydrology", ["/reader.pdf"], (step) => {
		steps.push(step);
	});
	await settled();
	const finished = { step: "finished", file: "/reader.pdf", imported: true, message, length: "41 pages" } as const;
	helper.sent[0]?.progress({ id: 1, type: "progress", ...finished, partly_read: "d-77e1" });
	helper.sent[0]?.progress({ id: 1, type: "progress", ...finished, partly_read: true });
	helper.answer(0, true, { class: "Hydrology", files: [{ file: "/reader.pdf", imported: true, message }] });

	assert.equal((await imported).shown, "done");
	assert.deepEqual(steps, [{ ...finished, partlyRead: "d-77e1" }, finished]);
});

test("an import passes on the id of each file it saved and of the one that had its name, and nothing else in those fields", async () => {
	const helper = new StandInHelper();
	const steps: ImportStep[] = [];
	const imported = new LibraryCalls(helper).importFiles("Hydrology", ["/notes.pdf"], (step) => {
		steps.push(step);
	});
	await settled();
	const finished = { step: "finished", file: "/notes.pdf", imported: true, message: "Added notes (2).pdf (4 pages).", length: "4 pages" } as const;
	helper.sent[0]?.progress({ id: 1, type: "progress", ...finished, added: "d-2", name_taken_by: "d-1" });
	helper.sent[0]?.progress({ id: 1, type: "progress", ...finished, added: 2, name_taken_by: 1 });
	helper.answer(0, true, { class: "Hydrology", files: [{ file: "/notes.pdf", imported: true, message: "" }] });

	assert.equal((await imported).shown, "done");
	assert.deepEqual(steps, [{ ...finished, added: "d-2", nameTakenBy: "d-1" }, finished]);
});

test("Stop names the question that is running, an ask or a guide step, and sends nothing once it is answered", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	await calls.stopAsk();
	assert.deepEqual(helper.ops(), []);

	const asked = calls.ask("Hydrology", "What is base flow?", null);
	void calls.stopAsk();
	assert.deepEqual(helper.sent[1]?.fields, { op: "stop-ask", target: 100 });
	helper.sent[0]?.answer({ reply: { ok: false, result: {}, error: "Stopped.", cancelled: true } });
	assert.deepEqual(await asked, { shown: "cancelled" });
	await calls.stopAsk();
	assert.deepEqual(helper.ops(), ["ask", "stop-ask"]);

	const guided = calls.guide("Hydrology", "What is base flow?", "next", []);
	void calls.stopAsk();
	assert.deepEqual(helper.sent[3]?.fields, { op: "stop-ask", target: 102 });
	helper.sent[2]?.answer({ reply: { ok: false, result: {}, error: "Stopped.", cancelled: true } });
	assert.deepEqual(await guided, { shown: "cancelled" });
});

test("a stop in Review names the work of that class that is running, and sends nothing for work that is done", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const checked = calls.checkReview("Hydrology", 3, "slow part", baseFlowPassage);
	void calls.startReview("Geology", null);
	void calls.moreReview("Hydrology", null);
	for (const [className, work] of [["Hydrology", "check"], ["Geology", "start"], ["Hydrology", "more"], ["Geology", "check"]] as const) {
		void calls.stopReview(className, work);
	}
	assert.deepEqual(helper.sent.slice(3).map((each) => each.fields), [100, 101, 102].map((target) => ({ op: "stop-ask", target })));
	helper.sent[0]?.answer({ reply: { ok: false, result: {}, error: "Stopped.", cancelled: true } });
	assert.deepEqual(await checked, { shown: "cancelled" });
	await calls.stopReview("Hydrology", "check");
	assert.equal(helper.sent.length, 6);
});

test("a check of an example's answer and a question being added to Review are each stopped by their own name, and nothing is sent once they have ended", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const work = [calls.checkAnswer("Hydrology", 1, 2, "7"), calls.checkAnswer("Hydrology", 1, 3, "8"), calls.addReview("Hydrology", "p1"), calls.addReview("Hydrology", "p2"), calls.checkReview("Hydrology", 3, "slow part", baseFlowPassage)];
	const stops = [() => calls.stopCheckAnswer("Hydrology", 1, 2), () => calls.stopCheckAnswer("Hydrology", 1, 3), () => calls.stopAddReview("Hydrology", "p1"), () => calls.stopAddReview("Hydrology", "p2")];
	for (const stop of stops) {
		void stop();
	}
	assert.deepEqual(helper.sent.slice(5).map((each) => each.fields), [100, 101, 102, 103].map((target) => ({ op: "stop-ask", target })));
	for (const each of helper.sent.slice(0, 5)) {
		each.answer({ reply: { ok: false, result: {}, error: "Stopped.", cancelled: true } });
	}
	assert.deepEqual(await Promise.all(work), work.map(() => ({ shown: "cancelled" })));
	for (const stop of stops) {
		await stop();
	}
	assert.equal(helper.sent.length, 9);
});

test("a stop the helper refuses fails, so the window can offer it again, and one it takes, or that dies with the helper, does not", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	void calls.ask("Hydrology", "What is base flow?", null);
	void calls.checkReview("Hydrology", 3, "slow part", baseFlowPassage);
	void calls.checkAnswer("Hydrology", 1, 2, "7");
	void calls.addReview("Hydrology", "p1");
	void calls.importFiles("Hydrology", ["/a.pdf"], () => undefined);
	await settled();
	for (const stop of [() => calls.stopAsk(), () => calls.stopReview("Hydrology", "check"), () => calls.stopCheckAnswer("Hydrology", 1, 2), () => calls.stopAddReview("Hydrology", "p1"), () => calls.stopImport()]) {
		const refused = stop();
		helper.sent.at(-1)?.answer({ reply: { ok: false, result: {}, error: "Something went wrong." } });
		await assert.rejects(refused, /Something went wrong/);
		for (const taken of [{ reply: { ok: true, result: { stopping: true }, error: null } }, { reply: { ok: true, result: { stopping: false }, error: null } }, { stopped: "The helper stopped." }]) {
			const pressed = stop();
			helper.sent.at(-1)?.answer(taken);
			await pressed;
		}
	}
});

test("the helper's word for a stopped question reaches the window as cancelled, not as a problem", async () => {
	const standInProcess = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id } = JSON.parse(line);
			process.stdout.write(JSON.stringify({ id, type: "reply", ok: false, result: {}, error: "Stopped.", error_kind: "stopped" }) + "\\n");
		});
	`;
	const helper = new Helper({ command: process.execPath, args: ["-e", standInProcess], cwd: import.meta.dirname, env: process.env }, () => undefined);
	try {
		assert.deepEqual(await new LibraryCalls(helper).ask("Hydrology", "What is base flow?", null), { shown: "cancelled" });
	} finally {
		await helper.stop();
	}
});

test("an import with a refused file comes back done with each file's outcome, not as a problem", async () => {
	const helper = new StandInHelper();
	const missing = "/Users/student/Desktop/missing.pdf";
	const refusal = `There is no file at ${missing}. It may have been moved, renamed or deleted since you chose it; add it again from where it is now.`;

	const imported = new LibraryCalls(helper).importFiles(
		"Hydrology",
		["/Users/student/Desktop/hydrology-notes.pdf", "/Users/student/Desktop/field-trip.pptx", missing],
		() => undefined,
	);
	await settled();
	helper.answer(
		0,
		false,
		{
			class: "Hydrology",
			files: [
				{ file: "/Users/student/Desktop/hydrology-notes.pdf", imported: true, message: "Added hydrology-notes.pdf (4 pages)." },
				{ file: "/Users/student/Desktop/field-trip.pptx", imported: true, message: "Added field-trip.pptx (2 slides)." },
				{ file: missing, imported: false, message: refusal },
			],
		},
		refusal,
	);

	assert.deepEqual(await imported, {
		shown: "done",
		className: "Hydrology",
		stopped: false,
		files: [
			{ file: "/Users/student/Desktop/hydrology-notes.pdf", imported: true, message: "Added hydrology-notes.pdf (4 pages)." },
			{ file: "/Users/student/Desktop/field-trip.pptx", imported: true, message: "Added field-trip.pptx (2 slides)." },
			{ file: missing, imported: false, message: refusal },
		],
	});
});

test("an import into a class the library cannot find comes back with the helper's own words", async () => {
	const helper = new StandInHelper();
	const refusal = "The class Geology no longer exists. It may have been renamed or deleted.";

	const imported = new LibraryCalls(helper).importFiles("Geology", ["/a.pdf"], () => undefined);
	await settled();
	helper.answer(0, false, {}, refusal);

	assert.deepEqual(await imported, { shown: "problem", message: refusal });
});

test("a second import, in any class, waits until the first ends, and nothing slips between a class and its list", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const first = calls.importFiles("Hydrology", ["/a.pdf"], () => undefined);
	const second = calls.importFiles("Geology", ["/b.pdf"], () => undefined);
	await settled();
	assert.deepEqual(helper.ops(), ["import"]);

	void calls.addClass("Botany");
	helper.answer(0, true, { class: "Hydrology", files: [{ file: "/a.pdf", imported: true, message: "Added a.pdf (1 page)." }] });
	assert.deepEqual(await first, {
		shown: "done",
		className: "Hydrology",
		stopped: false,
		files: [{ file: "/a.pdf", imported: true, message: "Added a.pdf (1 page)." }],
	});
	await settled();

	assert.deepEqual(helper.ops(), ["import", "add-class", "list", "import"]);
	assert.equal(helper.sent[3]?.fields["class"], "Geology");
	helper.answer(3, true, { class: "Geology", files: [{ file: "/b.pdf", imported: true, message: "Added b.pdf (1 page)." }] });
	assert.deepEqual(await second, {
		shown: "done",
		className: "Geology",
		stopped: false,
		files: [{ file: "/b.pdf", imported: true, message: "Added b.pdf (1 page)." }],
	});
});

test("the helper process's progress lines reach the request they belong to, before its reply", async () => {
	const standInProcess = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id } = JSON.parse(line);
			const say = (message) => process.stdout.write(JSON.stringify({ id, ...message }) + "\\n");
			say({ type: "progress", step: "started", file: "/a.pdf" });
			say({ type: "progress", step: "finished", file: "/a.pdf", imported: true, message: "Added a.pdf (1 page).", length: "1 page" });
			say({ type: "reply", ok: true, result: { class: "Hydrology", files: [{ file: "/a.pdf", imported: true, message: "Added a.pdf (1 page)." }] }, error: null });
		});
	`;
	const helper = new Helper(
		{ command: process.execPath, args: ["-e", standInProcess], cwd: import.meta.dirname, env: process.env },
		() => undefined,
	);
	const steps: ImportStep[] = [];
	try {
		const imported = await new LibraryCalls(helper).importFiles("Hydrology", ["/a.pdf"], (step) => {
			steps.push(step);
		});
		assert.deepEqual(imported, {
			shown: "done",
			className: "Hydrology",
			stopped: false,
			files: [{ file: "/a.pdf", imported: true, message: "Added a.pdf (1 page)." }],
		});
		assert.deepEqual(steps, [
			{ step: "started", file: "/a.pdf" },
			{ step: "finished", file: "/a.pdf", imported: true, message: "Added a.pdf (1 page).", length: "1 page" },
		]);
	} finally {
		await helper.stop();
	}
});

test("Show library in Finder shows the file the helper uses, and says so when there is none or the helper has stopped", async () => {
	const file = "/Users/someone/Library/Application Support/Fathom/tutor.sqlite3";
	const missing = `Fathom does not have permission to open ${file}.`;
	const seen: string[] = [];
	const asked = async (outcome: Outcome, isNewUser = true, usedBefore = false): Promise<void> => {
		const helper = new StandInHelper(outcome);
		await new LibraryCalls(helper, () => isNewUser, { was: () => usedBefore, note: () => undefined }).showLibrary((shown) => seen.push(`shown ${shown}`), (message) => seen.push(message));
		assert.deepEqual(helper.ops(), ["library-file"]);
	};

	await asked({ reply: { ok: true, result: { file, exists: true }, error: null } });
	await asked({ reply: { ok: true, result: { file, exists: false, missing }, error: null } });
	await asked({ reply: { ok: true, result: { file, exists: false, missing }, error: null } }, false);
	await asked({ reply: { ok: true, result: { file, exists: false, missing }, error: null } }, true, true);
	await asked({ reply: { ok: true, result: { file, exists: false, missing: 7 }, error: null } }, false);
	await asked({ stopped: stoppedWorking });

	assert.deepEqual(seen, [`shown ${file}`, noLibraryYet, missing, libraryGone(file), `There is no library at ${file}.`, stoppedWorking]);
});

test("the library's file is known when it is there, and not waited for when the helper is slow, stopped or finds none", async () => {
	const file = "/Users/someone/tutor.sqlite3";
	const known = (outcome: Outcome): Promise<string | undefined> => new LibraryCalls(new StandInHelper(outcome)).libraryFile();
	assert.equal(await known({ reply: { ok: true, result: { file, exists: true }, error: null } }), file);
	assert.equal(await known({ reply: { ok: true, result: { file, exists: false }, error: null } }), undefined);
	assert.equal(await known({ stopped: stoppedWorking }), undefined);
	const silent = { request: () => new Promise<Outcome>(() => undefined) };
	assert.equal(await new LibraryCalls(silent).libraryFile(5), undefined);
});

test("someone is new only with no library in Fathom's folder, none in the home folder and none named", (t) => {
	const home = scratchFolder(t, "usual-library-");
	const old = path.join(home, "tutor.sqlite3");
	const moved = path.join(home, "Library/Application Support/Fathom/tutor.sqlite3");
	const { HOME: realHome, GCT_LIBRARY: named } = process.env;
	t.after(() => {
		process.env["HOME"] = realHome;
		process.env["GCT_LIBRARY"] = named ?? "";
	});
	process.env["HOME"] = home;
	process.env["GCT_LIBRARY"] = "";

	assert.equal(isNewUserWithNoLibrary(), true);
	symlinkSync(path.join(home, "a disk that is not connected"), old);
	assert.equal(isNewUserWithNoLibrary(), false);
	mkdirSync(path.dirname(moved), { recursive: true });
	renameSync(old, path.join(home, "aside"));
	writeFileSync(moved, "");
	assert.equal(isNewUserWithNoLibrary(), false);
	process.env["HOME"] = path.join(home, "Library");
	assert.equal(isNewUserWithNoLibrary(), true);
	process.env["GCT_LIBRARY"] = "~/term.sqlite3";
	assert.equal(isNewUserWithNoLibrary(), false);
	process.env["GCT_LIBRARY"] = "";
	const unreadable = path.join(home, "unreadable");
	mkdirSync(unreadable);
	symlinkSync("Library", path.join(unreadable, "Library"));
	process.env["HOME"] = unreadable;
	assert.equal(isNewUserWithNoLibrary(), false, "a folder that cannot be looked into may hold a library");
});

test("the helper process gets exactly the settings it is given, none of the window's own", async () => {
	const standInProcess = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id } = JSON.parse(line);
			process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: process.env, error: null }) + "\\n");
		});
	`;
	const given = { GCT_PROVIDERS: "standin", GCT_LIBRARY: "/Users/someone/tutor.sqlite3" };
	const helper = new Helper({ command: process.execPath, args: ["-e", standInProcess], cwd: import.meta.dirname, env: given }, () => undefined);
	try {
		const answer = await helper.request({ op: "list" });
		const seen = "reply" in answer ? Object.entries(answer.reply.result as Record<string, string>) : [];

		assert.deepEqual(Object.fromEntries(seen.filter(([name]) => name !== "__CF_USER_TEXT_ENCODING")), given);
	} finally {
		await helper.stop();
	}
});

test("on quit the helper stops only after the window has closed, so a delete the window sends as it closes is done", async () => {
	const standInProcess = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id } = JSON.parse(line);
			process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: {}, error: null }) + "\\n");
		});
	`;
	const helper = new Helper({ command: process.execPath, args: ["-e", standInProcess], cwd: import.meta.dirname, env: process.env }, () => undefined);
	const library = new LibraryCalls(helper);
	const events = new EventEmitter();
	const goesAhead = (event: string): boolean => {
		let ahead = true;
		events.emit(event, {
			preventDefault: () => {
				ahead = false;
			},
		});
		return ahead;
	};
	const steps: string[] = [];
	let deleted: Promise<DoneView> | undefined;
	await new Promise<void>((ended) => {
		const quit = (): void => {
			if (!goesAhead("before-quit")) {
				return;
			}
			deleted ??= library.deleteFile("Hydrology", "d1");
			if (goesAhead("will-quit")) {
				steps.push("quit");
				ended();
			}
		};
		stopOnceWindowsClose({ on: (event, listener) => events.on(event, listener), quit }, async () => {
			await helper.stop();
			steps.push("helper stopped");
		});
		quit();
	});

	assert.deepEqual(await deleted, { shown: "done" });
	assert.deepEqual(steps, ["helper stopped", "quit"]);
});

test("the file picker asks for one or more PDF and PowerPoint files, and a cancel chooses none", async (t) => {
	const asked: unknown[] = [];
	const picked = await chosenFiles((options) => {
		asked.push(options);
		return Promise.resolve({ canceled: false, filePaths: ["/a.pdf", "/b.pptx"] });
	});
	const cancelled = await chosenFiles(() => Promise.resolve({ canceled: true, filePaths: ["/a.pdf"] }));

	assert.deepEqual(picked, ["/a.pdf", "/b.pptx"]);
	assert.deepEqual(cancelled, []);
	const folder = scratchFolder(t, "fathom-chosen-");
	const sized = Object.entries({ "atlas.pdf": 30_000_000, "rocks.pdf": 40, "book.pdf": 9_000_000, "sand.pdf": 20 }).map(([name, size]) => {
		const file = path.join(folder, name);
		writeFileSync(file, "");
		truncateSync(file, size);
		return file;
	});
	const inOrder = await chosenFiles(() => Promise.resolve({ canceled: false, filePaths: [...sized, path.join(folder, "gone.pdf")] }));
	assert.deepEqual(inOrder.map((file) => path.basename(file)), ["rocks.pdf", "sand.pdf", "gone.pdf", "book.pdf", "atlas.pdf"]);
	assert.deepEqual(asked, [
		{
			properties: ["openFile", "multiSelections"],
			filters: [{ name: "PDF and PowerPoint", extensions: ["pdf", "pptx"] }],
		},
	]);
});

test("the preload gives the page only the fifty-three named calls, each on its own channel", async () => {
	const exposed: Record<string, Record<string, (...args: unknown[]) => unknown>> = {};
	const invoked: unknown[][] = [];
	const listened: Record<string, (event: unknown, value: unknown) => void> = {};
	const electron = {
		contextBridge: {
			exposeInMainWorld: (name: string, value: Record<string, (...args: unknown[]) => unknown>) => {
				exposed[name] = value;
			},
		},
		ipcRenderer: {
			invoke: (...args: unknown[]) => {
				invoked.push(args);
				return Promise.resolve("answered");
			},
			on: (channel: string, listener: (event: unknown, value: unknown) => void) => {
				listened[channel] = listener;
			},
		},
		webUtils: { getPathForFile: (file: unknown) => (file === "made in the page" ? "" : `/files/${String(file)}`) },
	};
	const source = stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, "preload.ts"), "utf8"));
	runInNewContext(source, { require: (name: string) => (name === "electron" ? electron : undefined) });

	assert.deepEqual(Object.keys(exposed), [bridgeName]);
	const bridge = exposed[bridgeName] ?? {};
	assert.deepEqual(Object.keys(bridge).sort(), [
		"addClass",
		"addReview",
		"ask",
		"askedQuestions",
		"cancelSignIn",
		"checkAnswer",
		"checkReview",
		"chooseFiles",
		"courseMap",
		"deleteClass",
		"deleteConversation",
		"deleteFile",
		"findPages",
		"frame",
		"guide",
		"heldWords",
		"importFiles",
		"keepDrafts",
		"keepQuestion",
		"keptDrafts",
		"keptQuestion",
		"leftImport",
		"listClasses",
		"listConversations",
		"look",
		"moreReview",
		"moveConversation",
		"noteRefused",
		"noteWaiting",
		"onAskStage",
		"onCommand",
		"onHeard",
		"onHelperStopped",
		"onImportProgress",
		"openInPreview",
		"openSource",
		"pagePicture",
		"pathsOfDropped",
		"readPage",
		"renameClass",
		"renameConversation",
		"renameFile",
		"reviewOverview",
		"saveAnswer",
		"setFrame",
		"setLook",
		"showConversation",
		"signIn",
		"signInAgain",
		"startListening",
		"startReview",
		"status",
		"stopAddReview",
		"stopAsk",
		"stopCheckAnswer",
		"stopImport",
		"stopListening",
		"stopReview",
		"thumbnails",
	]);
	assert.deepEqual([...(bridge["pathsOfDropped"]?.(["a.pdf", "made in the page", "b.pptx"]) as string[])], ["/files/a.pdf", "/files/b.pptx"]);
	assert.equal(await bridge["listClasses"]?.(), "answered");
	await bridge["addClass"]?.("Hydrology");
	await bridge["chooseFiles"]?.();
	const imported = bridge["importFiles"]?.("Hydrology", ["/a.pdf"], 7);
	listened[channels.importTold]?.({ sender: "main" }, 7);
	assert.equal(await imported, "answered");
	await bridge["listConversations"]?.("Hydrology");
	await bridge["askedQuestions"]?.();
	await bridge["findPages"]?.("krebs", "Hydrology", ["f2"]);
	await bridge["findPages"]?.("krebs", undefined, []);
	await bridge["ask"]?.("Hydrology", "What is base flow?", null);
	await bridge["ask"]?.("Hydrology", "sediment loss", 1, "example");
	await bridge["ask"]?.("Hydrology", "base flow", null, undefined, ["d1"]);
	await bridge["saveAnswer"]?.("Hydrology", null, "u1");
	await bridge["keepQuestion"]?.(null);
	await bridge["keptQuestion"]?.();
	await bridge["keepDrafts"]?.({ Hydrology: "What is ba" });
	await bridge["keptDrafts"]?.();
	await bridge["heldWords"]?.();
	await bridge["leftImport"]?.();
	await bridge["noteWaiting"]?.([{ className: "Geology", paths: ["/b.pdf"] }]);
	await bridge["noteRefused"]?.([{ className: "Geology", files: [{ file: "scan.pdf", message: "A scan." }] }]);
	await bridge["checkAnswer"]?.("Hydrology", 1, 2, "0.2 million");
	await bridge["guide"]?.("Hydrology", "What is base flow?", "next", []);
	await bridge["guide"]?.("Hydrology", "How is it measured?", "next", [], undefined, 1);
	await bridge["guide"]?.("Hydrology", "How is it measured?", "next", [], ["d1"], 1);
	await bridge["showConversation"]?.("Hydrology", 1);
	await bridge["openSource"]?.("Hydrology", baseFlowPassage);
	await bridge["openSource"]?.("Hydrology", baseFlowPassage, true);
	await bridge["pagePicture"]?.("Hydrology", baseFlowPassage, 4);
	await bridge["openInPreview"]?.("Hydrology", baseFlowPassage, 3);
	await bridge["courseMap"]?.("Hydrology");
	await bridge["thumbnails"]?.("Hydrology", "watershed-notes.pdf", [3, 4]);
	await bridge["thumbnails"]?.("Hydrology", "watershed-notes.pdf", [3, 4], "d2");
	await bridge["reviewOverview"]?.();
	await bridge["startReview"]?.("Hydrology", null);
	await bridge["moreReview"]?.("Hydrology", runoffTopic);
	await bridge["startReview"]?.("Hydrology", { ...runoffTopic, documentId: "d2" });
	await bridge["moreReview"]?.("Hydrology", { ...runoffTopic, documentId: "d2" });
	await bridge["checkReview"]?.("Hydrology", 3, "Water that seeps into streams.", baseFlowPassage);
	await bridge["checkReview"]?.("Hydrology", 4, null, baseFlowPassage);
	await bridge["addReview"]?.("Hydrology", baseFlowPassage);
	await bridge["status"]?.();
	await bridge["signIn"]?.();
	await bridge["signInAgain"]?.();
	await bridge["cancelSignIn"]?.();
	await bridge["look"]?.();
	await bridge["setLook"]?.("dark");
	await bridge["frame"]?.();
	await bridge["setFrame"]?.({ sidebar: 264, panel: 360 });
	await bridge["startListening"]?.();
	await bridge["stopListening"]?.();
	await bridge["stopImport"]?.();
	await bridge["stopAsk"]?.();
	await bridge["stopReview"]?.("Hydrology", "check");
	await bridge["stopCheckAnswer"]?.("Hydrology", 1, 2);
	await bridge["stopAddReview"]?.("Hydrology", baseFlowPassage);
	await bridge["renameClass"]?.("Hydrology", "Rivers");
	await bridge["deleteClass"]?.("Hydrology");
	await bridge["deleteFile"]?.("Hydrology", "d1");
	await bridge["readPage"]?.("Hydrology", "d1", 2);
	await bridge["renameConversation"]?.("Hydrology", 1, "Base flow");
	await bridge["deleteConversation"]?.("Hydrology", 1);
	await bridge["moveConversation"]?.("Hydrology", 1, "Geology");
	await bridge["moveConversation"]?.("Geology", 4, "Hydrology", 1);
	await bridge["renameFile"]?.("Hydrology", "d1", "week1.pdf");
	assert.deepEqual(invoked, [
		["tutor:list-classes"],
		["tutor:add-class", "Hydrology"],
		["tutor:choose-files"],
		["tutor:import-files", "Hydrology", ["/a.pdf"], 7],
		["tutor:list-conversations", "Hydrology"],
		["tutor:asked-questions"],
		["tutor:find-pages", "krebs", "Hydrology", ["f2"]],
		["tutor:find-pages", "krebs", null, []],
		["tutor:ask", "Hydrology", "What is base flow?", null],
		["tutor:ask", "Hydrology", "sediment loss", 1, "example"],
		["tutor:ask", "Hydrology", "base flow", null, null, ["d1"]],
		["tutor:save-answer", "Hydrology", null, "u1"],
		["tutor:keep-question", null],
		["tutor:kept-question"],
		["tutor:keep-drafts", { Hydrology: "What is ba" }],
		["tutor:kept-drafts"],
		[channels.heldWords],
		["tutor:left-import"],
		["tutor:note-waiting", [{ className: "Geology", paths: ["/b.pdf"] }]],
		["tutor:note-refused", [{ className: "Geology", files: [{ file: "scan.pdf", message: "A scan." }] }]],
		["tutor:check-answer", "Hydrology", 1, 2, "0.2 million"],
		["tutor:guide", "Hydrology", "What is base flow?", "next", []],
		["tutor:guide", "Hydrology", "How is it measured?", "next", [], null, 1],
		["tutor:guide", "Hydrology", "How is it measured?", "next", [], ["d1"], 1],
		["tutor:show-conversation", "Hydrology", 1],
		["tutor:open-source", "Hydrology", baseFlowPassage],
		["tutor:open-source", "Hydrology", baseFlowPassage, true],
		["tutor:page-picture", "Hydrology", baseFlowPassage, 4],
		["tutor:open-in-preview", "Hydrology", baseFlowPassage, 3],
		["tutor:course-map", "Hydrology"],
		["tutor:thumbnails", "Hydrology", "watershed-notes.pdf", [3, 4]],
		["tutor:thumbnails", "Hydrology", "watershed-notes.pdf", [3, 4], "d2"],
		["tutor:review-overview"],
		["tutor:start-review", "Hydrology", null],
		["tutor:more-review", "Hydrology", runoffTopic],
		["tutor:start-review", "Hydrology", { ...runoffTopic, documentId: "d2" }],
		["tutor:more-review", "Hydrology", { ...runoffTopic, documentId: "d2" }],
		["tutor:check-review", "Hydrology", 3, "Water that seeps into streams.", baseFlowPassage],
		["tutor:check-review", "Hydrology", 4, null, baseFlowPassage],
		["tutor:add-review", "Hydrology", baseFlowPassage],
		["tutor:status"],
		["tutor:sign-in"],
		["tutor:sign-in-again"],
		["tutor:cancel-sign-in"],
		["tutor:look"],
		["tutor:set-look", "dark"],
		["tutor:frame"],
		["tutor:set-frame", { sidebar: 264, panel: 360 }],
		["tutor:start-listening"],
		["tutor:stop-listening"],
		["tutor:stop-import"],
		["tutor:stop-ask"],
		["tutor:stop-review", "Hydrology", "check"],
		["tutor:stop-check-answer", "Hydrology", 1, 2],
		["tutor:stop-add-review", "Hydrology", baseFlowPassage],
		["tutor:rename-class", "Hydrology", "Rivers"],
		["tutor:delete-class", "Hydrology"],
		["tutor:delete-file", "Hydrology", "d1"],
		["tutor:read-page", "Hydrology", "d1", 2],
		["tutor:rename-conversation", "Hydrology", 1, "Base flow"],
		["tutor:delete-conversation", "Hydrology", 1],
		["tutor:move-conversation", "Hydrology", 1, "Geology"],
		["tutor:move-conversation", "Geology", 4, "Hydrology", 1],
		["tutor:rename-file", "Hydrology", "d1", "week1.pdf"],
	]);
	const heard: unknown[] = [];
	bridge["onImportProgress"]?.((progress: unknown) => heard.push(progress));
	bridge["onAskStage"]?.((stage: unknown) => heard.push(stage));
	bridge["onHelperStopped"]?.((message: unknown) => heard.push(message));
	bridge["onCommand"]?.((name: unknown) => heard.push(name));
	bridge["onHeard"]?.((what: unknown) => heard.push(what));
	listened[channels.heard]?.({ sender: "main" }, { heard: "level", level: 0.5 });
	listened[channels.command]?.({ sender: "main" }, "new-chat");
	listened[channels.command]?.({ sender: "main" }, 7);
	listened[channels.importProgress]?.({ sender: "main" }, { step: "started", file: "/a.pdf", batch: 7 });
	listened[channels.askStage]?.({ sender: "main" }, { stage: "writing" });
	listened[channels.helperStopped]?.({ sender: "main" }, "Fathom lost touch with your library.");
	assert.deepEqual(heard, [
		{ heard: "level", level: 0.5 },
		"new-chat",
		{ step: "started", file: "/a.pdf", batch: 7 },
		{ stage: "writing" },
		"Fathom lost touch with your library.",
	]);
});

type Bridge = Record<string, (...args: unknown[]) => unknown>;

function preloaded(invoke: (...args: unknown[]) => Promise<unknown>): { bridge: Bridge; hear: (channel: string, value: unknown) => void } {
	const exposed: Bridge[] = [];
	const listened = new Map<string, (event: unknown, value: unknown) => void>();
	const electron = {
		contextBridge: { exposeInMainWorld: (_name: string, value: Bridge) => exposed.push(value) },
		ipcRenderer: { invoke, on: (channel: string, listener: (event: unknown, value: unknown) => void) => listened.set(channel, listener) },
	};
	runInNewContext(stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, "preload.ts"), "utf8")), { require: () => electron });
	const [bridge] = exposed;
	assert.ok(bridge);
	const hear = (channel: string, value: unknown): void => {
		listened.get(channel)?.({ sender: "main" }, value);
	};
	return { bridge, hear };
}

test("the preload says an import ended only once the page was told its own last step, also when the helper has already answered, and not once another import was", async () => {
	const { bridge, hear } = preloaded(() => Promise.resolve("answered"));
	const happened: string[] = [];
	bridge["onImportProgress"]?.((progress: { file: string }) => happened.push(progress.file));
	const importing = (file: string, batch: number): void => {
		void (bridge["importFiles"]?.("Hydrology", [file], batch) as Promise<unknown>).then(() => happened.push(`${file} ended`));
	};
	const settle = (): Promise<void> => new Promise((resolve) => {
		setImmediate(resolve);
	});

	importing("/a.pdf", 7);
	importing("/b.pdf", 8);
	await settle();
	assert.deepEqual(happened, []);
	hear(channels.importProgress, { file: "/b.pdf", batch: 8 });
	hear(channels.importTold, 8);
	await settle();
	assert.deepEqual(happened, ["/b.pdf", "/b.pdf ended"]);
	hear(channels.importProgress, { file: "/a.pdf", batch: 7 });
	hear(channels.importTold, 7);
	await settle();
	assert.deepEqual(happened, ["/b.pdf", "/b.pdf ended", "/a.pdf", "/a.pdf ended"]);
});

test("the preload passes on the files a guide was asked about when the guide has no chat yet", async () => {
	const invoked: unknown[][] = [];
	const { bridge } = preloaded((...args) => {
		invoked.push(args);
		return Promise.resolve("answered");
	});
	await bridge["guide"]?.("Hydrology", "What is base flow?", "next", [], ["d1"]);
	await bridge["guide"]?.("Hydrology", "What is base flow?", "next", [], ["d2", "d1"]);
	assert.deepEqual(invoked, [
		["tutor:guide", "Hydrology", "What is base flow?", "next", [], ["d1"]],
		["tutor:guide", "Hydrology", "What is base flow?", "next", [], ["d2", "d1"]],
	]);
});

test("an ask passes on each stage the helper reports, the checking stage with its citation count, and ignores anything else", async () => {
	const helper = new StandInHelper();
	const stages: AskStage[] = [];

	const asked = new LibraryCalls(helper).ask("Hydrology", "What is base flow?", null, (stage) => stages.push(stage));
	await settled();
	const [sent] = helper.sent;
	assert.ok(sent);
	const progress = { id: 1, type: "progress", step: "ask" };
	sent.progress({ ...progress, stage: "reading", citations: null });
	sent.progress({ ...progress, stage: "searching", citations: null });
	sent.progress({ ...progress, stage: "writing", citations: null });
	sent.progress({ ...progress, stage: "checking", citations: 2 });
	sent.progress({ ...progress, stage: "checking", citations: "two" });
	sent.progress({ ...progress, stage: "daydreaming", citations: null });
	for (const sign of ["thinking", "writing", "busy", "unreached", "retrying", "bored"]) {
		sent.progress({ id: 1, type: "progress", step: "claude", sign });
	}
	sent.progress({ id: 1, type: "progress", step: "started", file: "/a.pdf" });
	helper.answer(0, false, {}, "ERROR: no answer.");
	await asked;

	assert.deepEqual(stages, [{ stage: "reading" }, { stage: "searching" }, { stage: "writing" }, { stage: "checking", citations: 2 }, ...(["thinking", "writing", "busy", "unreached", "retrying"] as const).map((sign) => ({ stage: "claude", sign }) as const)]);
});

test("an answered ask comes back with its class, conversation, notice and numbered citations with passage IDs", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const asked = calls.ask("Hydrology", "What is base flow?", null);
	void calls.ask("Hydrology", "How is it measured?", 1);
	helper.answer(0, true, { conversation: 1, class: "Hydrology", notice: keywordOnly, ...baseFlowExchange });

	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[
			{ op: "ask", class: "Hydrology", question: "What is base flow?", conversation: null },
			{ op: "ask", class: "Hydrology", question: "How is it measured?", conversation: 1 },
		],
	);
	assert.deepEqual(await asked, {
		shown: "answered",
		className: "Hydrology",
		conversation: 1,
		notice: keywordOnly,
		reply: baseFlowReply,
	});
});

test("a worked example is asked with its mode, and comes back with its parts and the citation numbers the helper gave each", async () => {
	const helper = new StandInHelper();
	const example = {
		kind: "example",
		problem: { text: "A reservoir holds 40 million cubic metres.", citations: [1] },
		steps: [{ text: "Write 0.5 percent as 0.005.", citations: [1] }],
		answer: { text: "0.2 million.", citations: [1] },
	};

	const asked = new LibraryCalls(helper).ask("Hydrology", "sediment", null, undefined, "example");
	helper.answer(0, true, { conversation: 1, class: "Hydrology", notice: null, ...baseFlowExchange, example });

	assert.deepEqual(helper.sent[0]?.fields, { op: "ask", class: "Hydrology", question: "sediment", conversation: null, mode: "example" });
	const view = await asked;
	assert.ok(view.shown === "answered");
	assert.deepEqual(view.reply.example, example);
});

test("a practice problem (#417) the helper saved under its own MADE_UP label comes back as an answer, not as a broken reply", async () => {
	const helper = new StandInHelper();
	const practice = {
		kind: "practice",
		problem: { text: "A lake holds 60 million cubic metres and loses 0.5 percent of its storage each year. How much is lost?", citations: [] },
		steps: [{ text: "Multiply 60 million by 0.005.", citations: [] }],
		answer: { text: "0.3 million cubic metres each year.", citations: [] },
	};

	const asked = new LibraryCalls(helper).ask("Hydrology", "sediment", 1, undefined, "practice");
	helper.answer(0, true, { conversation: 1, class: "Hydrology", notice: null, ...baseFlowExchange, state: "MADE_UP", heading: "Made up by Claude, not from your files", answer: practice.problem.text, citations: [], sources: [], example: practice });

	const view = await asked;
	assert.ok(view.shown === "answered");
	assert.equal(view.reply.state, "MADE_UP");
	assert.equal(view.reply.heading, "Made up by Claude, not from your files");
	assert.deepEqual(view.reply.example, practice);
});

test("checking an answer names the class, chat, reply and answer, and returns the verdict with its nudge, or the helper's words when it fails", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const right = calls.checkAnswer("Hydrology", 1, 2, "0.2 million");
	const wrong = calls.checkAnswer("Hydrology", 1, 2, "2 million");
	const broken = calls.checkAnswer("Hydrology", 1, 2, "x");
	helper.answer(0, true, { verdict: "correct", feedback: "" });
	helper.answer(1, true, { verdict: "not yet", feedback: "Look at step 2 again." });
	helper.answer(2, false, {}, "Fathom could not check that.");

	assert.deepEqual(helper.sent[0]?.fields, { op: "check-answer", class: "Hydrology", conversation: 1, reply: 2, answer: "0.2 million" });
	assert.deepEqual(await right, { shown: "checked", verdict: "correct", feedback: "" });
	assert.deepEqual(await wrong, { shown: "checked", verdict: "not yet", feedback: "Look at step 2 again." });
	assert.deepEqual(await broken, { shown: "problem", message: "Fathom could not check that." });
});

test("an answer the library could not save comes back unsaved, with the reply and the helper's words", async () => {
	const helper = new StandInHelper();
	const notSaved = "The question and its answer were not saved: the disk is full.";

	const asked = new LibraryCalls(helper).ask("Hydrology", "What is base flow?", null);
	helper.answer(0, false, { class: "Hydrology", notice: null, ...baseFlowExchange }, notSaved);

	assert.deepEqual(await asked, {
		shown: "unsaved",
		className: "Hydrology",
		notice: null,
		reply: baseFlowReply,
		message: notSaved,
	});
});

test("an unsaved answer is saved by the name the helper gave it, and never by its words, and an answer or a chat that is gone says which", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const asked = calls.ask("Hydrology", "What is base flow?", null);
	helper.answer(0, false, { class: "Hydrology", notice: null, ...baseFlowExchange, unsaved: "u1" }, "Not saved.");
	assert.partialDeepStrictEqual(await asked, { shown: "unsaved", message: "Not saved.", kept: "u1" });

	const saves = [null, 1, 1, 1].map((conversation) => calls.saveAnswer("Hydrology", conversation, "u1"));
	assert.deepEqual(helper.sent.slice(1, 3).map((each) => each.fields), [
		{ op: "save-answer", class: "Hydrology", conversation: null, answer: "u1" },
		{ op: "save-answer", class: "Hydrology", conversation: 1, answer: "u1" },
	]);
	helper.answer(1, true, { class: "Rivers", conversation: 4 });
	helper.answer(2, false, null, "The disk is full.");
	helper.sent[3]?.answer({ reply: { ok: false, result: null, error: "Ask again.", gone: "answer" } });
	helper.sent[4]?.answer({ reply: { ok: false, result: null, error: "That chat is gone.", gone: "chat" } });
	assert.deepEqual(await Promise.all(saves), [
		{ shown: "saved", className: "Rivers", conversation: 4 },
		{ shown: "problem", message: "The disk is full." },
		{ shown: "gone", what: "answer", message: "Ask again." },
		{ shown: "gone", what: "chat", message: "That chat is gone." },
	]);
});

test("a chat that a saved answer starts takes on the words kept for its new chat, and a chat it only joins does not", async () => {
	const made: string[] = [];
	const helper = new StandInHelper({ reply: { ok: true, result: { class: "Hydrology", conversation: 4 }, error: null } });
	const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, { ...noQuestions, chatMade: (chat) => made.push(chat) }, noImports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	await page[channels.saveAnswer]?.(event, "Hydrology", 4, "u1");
	assert.deepEqual(made, []);
	await page[channels.saveAnswer]?.(event, "Hydrology", null, "u2");
	assert.deepEqual(made, ["Hydrology\u00004"]);
});

test("a failed ask comes back as a problem in the helper's exact words", async () => {
	const helper = new StandInHelper();
	const failure =
		"ERROR: no answer.\n\nClaude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, sign in with /login, then try again.\n\n" +
		keywordOnly;

	const asked = new LibraryCalls(helper).ask("Hydrology", "What is base flow?", null);
	helper.answer(0, false, {}, failure);

	assert.deepEqual(await asked, { shown: "problem", message: failure });
});

test("a class's conversations come back numbered, with when each started, its count of questions and its first question", async () => {
	const helper = new StandInHelper();

	const listing = new LibraryCalls(helper).listConversations("Hydrology");
	helper.answer(0, true, {
		class: "Hydrology",
		conversations: [
			{ number: 1, started_at: "2026-12-17T22:51:40+00:00", questions: 2, first_question: "What is base flow?", last_asked_at: "2026-12-17T23:10:00+00:00", title: "Base flow" },
		],
	});

	assert.deepEqual(helper.sent[0]?.fields, { op: "conversations", class: "Hydrology" });
	assert.deepEqual(await listing, {
		shown: "conversations",
		className: "Hydrology",
		conversations: [{ number: 1, startedAt: "2026-12-17T22:51:40+00:00", questions: 2, firstQuestion: "What is base flow?", title: "Base flow", lastAskedAt: "2026-12-17T23:10:00+00:00" }],
	});
});

test("the questions asked in every class come back with the class, the chat and which reply each has", async () => {
	const helper = new StandInHelper();

	const reading = new LibraryCalls(helper).askedQuestions();
	helper.answer(0, true, { questions: [{ class: "Hydrology", conversation: 1, reply: 2, question: "And recharge?" }] });

	assert.deepEqual(helper.sent[0]?.fields, { op: "questions" });
	assert.deepEqual(await reading, { shown: "questions", questions: [{ className: "Hydrology", conversation: 1, reply: 2, question: "And recharge?" }] });
});

test("the pages that hold the typed words come back with their file, their title and their words in pieces, and a reply that is not whole is refused", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const page = { file: "d1", page_or_slide: 4, title: ["", "Krebs", " cycle"], snippet: ["The ", "Krebs", " cycle takes place\u2026"] };

	const finding = [calls.findPages("krebs", "Hydrology", ["f2"]), calls.findPages("krebs ".repeat(12_000), undefined, [])];
	helper.answer(0, true, { pages: [page] });
	helper.answer(1, true, { pages: [] });
	assert.deepEqual(helper.sent.map((each) => each.fields), [{ op: "find-pages", query: "krebs", class: "Hydrology", without: ["f2"] }, { op: "find-pages", query: "krebs ".repeat(50), without: [] }]);
	assert.deepEqual(await Promise.all(finding), [
		{ shown: "pages", pages: [{ fileId: "d1", page: 4, title: page.title, snippet: page.snippet }] },
		{ shown: "pages", pages: [] },
	]);

	const wrong = [{ pages: [{ ...page, file: 7 }] }, { pages: [{ ...page, page_or_slide: "4" }] }, { pages: [{ ...page, title: "Krebs cycle" }] }, { pages: [{ ...page, snippet: [null] }] }, {}];
	for (const [at, result] of wrong.entries()) {
		const view = calls.findPages("krebs", undefined, []);
		helper.answer(at + 2, true, result);
		assert.equal((await view).shown, "problem", JSON.stringify(result));
	}
});

test("a shown conversation keeps each reply's citations, two on one page each with its own passage", async () => {
	const helper = new StandInHelper();
	const gauge = (number: number, passage: string) => ({
		number,
		label: `S${String(number)}`,
		passage_id: passage,
		file: "gauge-log.pdf",
		unit: "page",
		page_or_slide: 1,
	});
	const saved = (question: string, answer: string, citations: ReturnType<typeof gauge>[]) => ({
		...baseFlowExchange,
		question,
		answer,
		citations,
		sources: [{ numbers: citations.map((each) => each.number), file: "gauge-log.pdf", unit: "page", page_or_slide: 1 }],
	});
	const cited = (number: number, passageId: string) => ({ number, passageId, file: "gauge-log.pdf", unit: "page", pageOrSlide: 1 });
	const first = "Gauge 0 on the Tamar read 1.0 metres at dawn. [1]";
	const both = "Gauge 0 on the Tamar read 1.0 metres at dawn. [1] Gauge 21 on the Tamar read 2.1 metres at dawn. [2]";

	const shown = new LibraryCalls(helper).showConversation("Rivers", 1);
	helper.answer(0, true, {
		class: "Rivers",
		conversation: 1,
		exchanges: [
			saved("What did gauge 0 read?", first, [gauge(1, firstGaugePassage)]),
			saved("And gauge 21?", both, [gauge(1, firstGaugePassage), gauge(2, middleGaugePassage)]),
		],
	});

	assert.deepEqual(helper.sent[0]?.fields, { op: "show", class: "Rivers", number: 1 });
	assert.deepEqual(await shown, {
		shown: "conversation",
		className: "Rivers",
		conversation: 1,
		replies: [
			{ ...baseFlowReply, question: "What did gauge 0 read?", answer: first, citations: [cited(1, firstGaugePassage)] },
			{
				...baseFlowReply,
				question: "And gauge 21?",
				answer: both,
				citations: [cited(1, firstGaugePassage), cited(2, middleGaugePassage)],
			},
		],
	});
});

test("a shown conversation keeps the files each answer was limited to, and an older answer names none (AS-11)", async () => {
	const helper = new StandInHelper();
	const shown = new LibraryCalls(helper).showConversation("Hydrology", 1);
	helper.answer(0, true, {
		class: "Hydrology",
		conversation: 1,
		exchanges: [
			{ ...baseFlowExchange, picked_files: ["hydrology-notes.pdf", "groundwater-slides.pptx"] },
			{ ...baseFlowExchange, picked_files: [] },
		],
	});
	const view = await shown;
	assert.equal(view.shown, "conversation");
	assert.deepEqual(view.replies.map((each) => each.pickedFiles), [["hydrology-notes.pdf", "groundwater-slides.pptx"], undefined]);
});

test("review calls ask the helper for the overview, a session, a check and an added question, and keep its words when it refuses", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const card = { id: 3, question: "Fill in the missing word: Base flow is the _____ part of streamflow.", file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2, passage_id: baseFlowPassage };

	const overview = calls.reviewOverview();
	helper.answer(0, true, {
		classes: [
			{
				name: "Hydrology",
				due: 2,
				minutes: 2,
				total: 6,
				total_minutes: 5,
				daily: 6,
				week: [{ date: "2026-12-18", label: "Fri", count: 2 }],
				next: { date: "2026-12-19", label: "tomorrow", count: 1 },
				minutes_for: [0, 1],
				topics: [{ document_id: "d-1", file: "hydrology-notes.pdf", pages: 12, questions: 3, strength: 2, due: 2, left: 3, week: [2], next: null }],
			},
		],
	});
	assert.deepEqual(await overview, {
		shown: "overview",
		classes: [
			{
				name: "Hydrology",
				due: 2,
				minutes: 2,
				total: 6,
				totalMinutes: 5,
				daily: 6,
				week: [{ date: "2026-12-18", label: "Fri", count: 2 }],
				next: { date: "2026-12-19", label: "tomorrow", count: 1 },
				minutesFor: [0, 1],
				topics: [{ documentId: "d-1", file: "hydrology-notes.pdf", pages: 12, questions: 3, strength: 2, due: 2, left: 3, week: [2], next: null }],
			},
		],
	});

	const started = calls.startReview("Hydrology", null);
	helper.answer(1, true, { class: "Hydrology", questions: [card], total: 6, trouble: null });
	assert.deepEqual(await started, {
		shown: "started",
		className: "Hydrology",
		cards: [{ id: 3, question: card.question, file: "hydrology-notes.pdf", unit: "page", pageOrSlide: 2, passageId: baseFlowPassage }],
		total: 6,
		trouble: null,
	});

	const more = calls.moreReview("Hydrology", null);
	helper.answer(2, true, { class: "Hydrology", question: { ...card, document_id: "d-notes" }, trouble: null });
	assert.deepEqual(await more, {
		shown: "more",
		className: "Hydrology",
		card: { id: 3, question: card.question, documentId: "d-notes", file: "hydrology-notes.pdf", unit: "page", pageOrSlide: 2, passageId: baseFlowPassage },
		trouble: null,
	});
	const none = calls.moreReview("Hydrology", null);
	helper.answer(3, true, { class: "Hydrology", question: null, trouble: "the passage holds nothing worth asking" });
	assert.deepEqual(await none, { shown: "more", className: "Hydrology", card: null, trouble: "the passage holds nothing worth asking" });

	const checked = calls.checkReview("Hydrology", 3, "slow part", baseFlowPassage);
	helper.answer(4, true, { class: "Hydrology", question: 3, outcome: "missed", quote: "Base flow is the slow part.", file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2, passage_id: baseFlowPassage, days: 1 });
	assert.deepEqual(await checked, {
		shown: "result",
		className: "Hydrology",
		question: 3,
		outcome: "missed",
		quote: "Base flow is the slow part.",
		file: "hydrology-notes.pdf",
		unit: "page",
		pageOrSlide: 2,
		passageId: baseFlowPassage,
		days: 1,
	});

	const added = calls.addReview("Hydrology", baseFlowPassage);
	helper.answer(5, true, { class: "Hydrology", added: false });
	assert.deepEqual(await added, { shown: "added", className: "Hydrology", added: false });
	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[
			{ op: "review" },
			{ op: "review-start", class: "Hydrology" },
			{ op: "review-more", class: "Hydrology" },
			{ op: "review-more", class: "Hydrology" },
			{ op: "review-check", class: "Hydrology", question: 3, passage: baseFlowPassage, answer: "slow part" },
			{ op: "review-add", class: "Hydrology", passage: baseFlowPassage },
		],
	);

	const refused = calls.startReview("Hydrology", null);
	helper.answer(6, false, null, "Fathom could not write questions.");
	assert.deepEqual(await refused, { shown: "problem", message: "Fathom could not write questions." });
});

test("a review with no question says whether it is worth trying again", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const reason = "the question was empty or too long";
	const started = calls.startReview("Hydrology", null);
	helper.answer(0, true, { class: "Hydrology", questions: [], total: 0, trouble: reason, again: true });
	assert.deepEqual(await started, { shown: "started", className: "Hydrology", cards: [], total: 0, trouble: reason, again: true });
	const more = calls.moreReview("Hydrology", null);
	helper.answer(1, true, { class: "Hydrology", question: null, trouble: reason, again: true });
	assert.deepEqual(await more, { shown: "more", className: "Hydrology", card: null, trouble: reason, again: true });
	const finished = calls.moreReview("Hydrology", null);
	helper.answer(2, true, { class: "Hydrology", question: null, trouble: null, again: false });
	assert.deepEqual(await finished, { shown: "more", className: "Hydrology", card: null, trouble: null });
});

test("Review keeps the speaker notes label on the question and its result", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const source = { file: "groundwater.pptx", unit: "slide", page_or_slide: 4, passage_id: "p-notes", part: "notes" };
	const more = calls.moreReview("Hydrology", null);
	helper.answer(0, true, { class: "Hydrology", question: { id: 3, question: "Which well?", ...source }, trouble: null });
	const next = await more;
	assert.equal(next.shown, "more");
	assert.equal(next.card?.part, "notes");

	const check = calls.checkReview("Hydrology", 3, null, baseFlowPassage);
	helper.answer(1, true, { class: "Hydrology", question: 3, outcome: "missed", quote: "The Edrin well.", ...source, days: 1 });
	const graded = await check;
	assert.equal(graded.shown, "result");
	assert.equal(graded.part, "notes");
});

test("a page read from a file comes with its picture when the helper sends one, and without it when there is none yet", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const page = { class: "Hydrology", id: "d1", file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2, page_count: 4, text: "Base flow." };
	const pictured = calls.readPage("Hydrology", "d1", 2);
	const plain = calls.readPage("Hydrology", "d1", 2);
	helper.answer(0, true, { ...page, picture: { mime: "image/webp", width: 1000, height: 1294, data: "UEFHRQ==", marks: [] } });
	helper.answer(1, true, page);
	const shown = { shown: "page", className: "Hydrology", id: "d1", file: "hydrology-notes.pdf", unit: "page", pageOrSlide: 2, pageCount: 4, text: "Base flow." };
	assert.deepEqual(await pictured, { ...shown, picture: { src: "data:image/webp;base64,UEFHRQ==", width: 1000, height: 1294, marks: [] } });
	assert.deepEqual(await plain, shown);
});

test("an opened source comes back split around its passage; a missing one keeps the helper's words", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const missing = "That passage is not in this class; it may have been deleted.";
	const page = {
		class: "Hydrology",
		passage: baseFlowPassage,
		file: "hydrology-notes.pdf",
		unit: "page",
		page_or_slide: 2,
		page_count: 4,
		before: "Rivers keep flowing in dry weeks. ",
		marked: "The base flow of a river\nis the part of its flow fed by groundwater.",
		after: " Gauges record it after rain ends.\n",
	};

	const opened = calls.openSource("Hydrology", baseFlowPassage);
	const gone = calls.openSource("Rivers", baseFlowPassage);
	helper.answer(0, true, page);
	helper.answer(1, false, { class: "Rivers", passage: baseFlowPassage, missing: true }, missing);

	assert.deepEqual(helper.sent[0]?.fields, { op: "source", class: "Hydrology", passage: baseFlowPassage });
	assert.deepEqual(await opened, {
		shown: "source",
		className: "Hydrology",
		passageId: baseFlowPassage,
		file: "hydrology-notes.pdf",
		unit: "page",
		pageOrSlide: 2,
		pageCount: 4,
		before: "Rivers keep flowing in dry weeks. ",
		marked: "The base flow of a river\nis the part of its flow fed by groundwater.",
		after: " Gauges record it after rain ends.\n",
		picture: null,
	});
	const identified = calls.openSource("Hydrology", baseFlowPassage);
	helper.answer(2, true, { ...page, document_id: "d-2" });
	assert.deepEqual(await identified, { ...await opened, documentId: "d-2" });
	const wordsOnly = calls.openSource("Hydrology", baseFlowPassage, true);
	assert.deepEqual(helper.sent[3]?.fields, { op: "source", class: "Hydrology", passage: baseFlowPassage, words_only: true });
	helper.answer(3, true, { ...page, words_only: true });
	assert.deepEqual(await wordsOnly, { ...await opened, wordsOnly: true });
	assert.deepEqual(await gone, { shown: "missing", className: "Rivers", passageId: baseFlowPassage, message: missing });
});

test("speaker notes (ruling 5, vision line 4, #419): citations and an opened source keep the part the helper names, slide text or speaker notes, and a passage from before the library update, which the helper names no part, keeps none", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const deck = "Lecture 07 Groundwater.pptx";
	const notesPassage = "e47f80bf098e78da091e41ecfdb19b2bdc125248406007d94f71a14c29c96e67";
	const slidePassage = "3bb3ea500194ba2cfbda1e2ddfde6b7e01d4bbf6fb4392e3f1cc08979c0b9151";
	const earlierPassage = "82da739713e9231b04cf80eb1bdd4d74a8e7f56ef80fe403463d1a76badc2e48";
	const cite = (number: number, passage: string, slide: number, part: string | null) => ({ number, label: `S${String(number)}`, passage_id: passage, file: deck, unit: "slide", page_or_slide: slide, part });
	const answer = "Edrin draws from the unconfined aquifer. [1] It is open to the surface. [2] Both lie under the town. [3]";
	const aquifers = "Aquifers\nAn aquifer is rock or sediment that holds water and lets it move.";
	const notes = "Ask the class which kind of aquifer the town of Edrin draws from.";
	const source = { class: "Hydrology", file: deck, unit: "slide", page_or_slide: 2, page_count: 5, picture: null };

	const shown = calls.showConversation("Hydrology", 1);
	const openedNotes = calls.openSource("Hydrology", notesPassage);
	const openedSlide = calls.openSource("Hydrology", slidePassage);
	const openedEarlier = calls.openSource("Hydrology", earlierPassage);
	helper.answer(0, true, {
		class: "Hydrology",
		conversation: 1,
		exchanges: [{ ...baseFlowExchange, answer, citations: [cite(1, notesPassage, 2, "notes"), cite(2, slidePassage, 2, "slide"), cite(3, earlierPassage, 2, null)], sources: [{ numbers: [1, 2, 3], file: deck, unit: "slide", page_or_slide: 2 }] }],
	});
	helper.answer(1, true, { ...source, passage: notesPassage, part: "notes", before: `${aquifers}\n\nSpeaker notes:\n`, marked: notes, after: "" });
	helper.answer(2, true, { ...source, passage: slidePassage, part: "slide", before: "", marked: aquifers, after: `\n\nSpeaker notes:\n${notes}` });
	helper.answer(3, true, { ...source, passage: earlierPassage, part: null, before: "", marked: `${aquifers}\n\nSpeaker notes:\n${notes}`, after: "" });

	const onSlide = (number: number, passageId: string, pageOrSlide: number) => ({ number, passageId, file: deck, unit: "slide", pageOrSlide });
	assert.deepEqual(await shown, {
		shown: "conversation",
		className: "Hydrology",
		conversation: 1,
		replies: [{ ...baseFlowReply, answer, citations: [{ ...onSlide(1, notesPassage, 2), part: "notes" }, { ...onSlide(2, slidePassage, 2), part: "slide" }, onSlide(3, earlierPassage, 2)] }],
	});
	const opened = { shown: "source", className: "Hydrology", file: deck, unit: "slide", pageOrSlide: 2, pageCount: 5, picture: null };
	assert.deepEqual(await openedNotes, { ...opened, passageId: notesPassage, part: "notes", before: `${aquifers}\n\nSpeaker notes:\n`, marked: notes, after: "" });
	assert.deepEqual(await openedSlide, { ...opened, passageId: slidePassage, part: "slide", before: "", marked: aquifers, after: `\n\nSpeaker notes:\n${notes}` });
	assert.deepEqual(await openedEarlier, { ...opened, passageId: earlierPassage, before: "", marked: `${aquifers}\n\nSpeaker notes:\n${notes}`, after: "" });
});

test("an opened source carries its page picture and the boxes marking the passage", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const page = {
		class: "Hydrology",
		passage: baseFlowPassage,
		file: "hydrology-notes.pdf",
		unit: "page",
		page_or_slide: 2,
		page_count: 4,
		before: "",
		marked: "The base flow of a river",
		after: "",
	};
	const picture = { mime: "image/webp", width: 1000, height: 1294, data: "UklGRhoAAABXRUJQ", marks: [[0.1, 0.2, 0.8, 0.25]] };

	const good = calls.openSource("Hydrology", baseFlowPassage);
	const drawnEarlier = calls.openSource("Hydrology", baseFlowPassage);
	helper.answer(0, true, { ...page, picture });
	helper.answer(1, true, { ...page, picture: { ...picture, earlier: true } });

	const shown = await good;
	assert.equal(shown.shown, "source");
	const earlier = await drawnEarlier;
	assert.deepEqual(earlier, { ...shown, picture: { ...shown.picture, earlier: true } });
	assert.deepEqual(shown.picture, {
		src: "data:image/webp;base64,UklGRhoAAABXRUJQ",
		width: 1000,
		height: 1294,
		marks: [{ left: 0.1, top: 0.2, right: 0.8, bottom: 0.25 }],
	});
});

test("stepping the reader asks the helper for one page's picture, with no marks, and Open in Preview asks it to open the file at a page; a failed answer is the helper's words", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const picture = { mime: "image/webp", width: 1000, height: 1294, data: "UklGRhoAAABXRUJQ", marks: [] };

	const drawn = calls.pagePicture("Hydrology", baseFlowPassage, 4);
	const opened = calls.openInPreview("Hydrology", baseFlowPassage, 3);
	const refused = calls.pagePicture("Hydrology", baseFlowPassage, 99);
	helper.answer(0, true, { class: "Hydrology", file: "hydrology-notes.pdf", page_or_slide: 4, picture });
	helper.answer(1, true, { class: "Hydrology", file: "hydrology-notes.pdf", page_or_slide: 3 });
	helper.answer(2, false, {}, "That page could not be drawn.");

	assert.deepEqual(helper.sent.map((each) => each.fields), [
		{ op: "page-picture", class: "Hydrology", passage: baseFlowPassage, page: 4 },
		{ op: "preview", class: "Hydrology", passage: baseFlowPassage, page: 3 },
		{ op: "page-picture", class: "Hydrology", passage: baseFlowPassage, page: 99 },
	]);
	assert.deepEqual(await drawn, {
		shown: "picture",
		picture: { src: "data:image/webp;base64,UklGRhoAAABXRUJQ", width: 1000, height: 1294, marks: [] },
	});
	assert.deepEqual(await opened, { shown: "done" });
	assert.deepEqual(await refused, { shown: "problem", message: "That page could not be drawn." });
});

test("a library from before page pictures is filled one step at a time until none remain, and filling stops quietly when the helper cannot", async () => {
	const now = (): Promise<void> => Promise.resolve();
	const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
	const withClassesListed = async (ok: boolean): Promise<{ helper: StandInHelper; calls: LibraryCalls }> => {
		const helper = new StandInHelper();
		const calls = new LibraryCalls(helper);
		const classes = calls.listClasses();
		helper.answer(0, ok, { classes: [] }, ok ? undefined : "There is no library yet.");
		await classes;
		return { helper, calls };
	};

	const { helper, calls } = await withClassesListed(true);
	const filled = calls.fillPictures(now);
	await settled();
	assert.deepEqual(helper.ops(), ["list", "pictures"]);
	helper.answer(1, true, { remaining: 2 });
	await settled();
	helper.answer(2, true, { remaining: 1 });
	await settled();
	helper.answer(3, true, { remaining: 0 });
	await filled;
	assert.deepEqual(helper.ops(), ["list", "pictures", "pictures", "pictures"]);

	const { helper: failing, calls: failingCalls } = await withClassesListed(false);
	const stopped = failingCalls.fillPictures(now);
	await settled();
	failing.answer(1, false, {}, "There is no library yet.");
	await stopped;
	assert.deepEqual(failing.ops(), ["list", "pictures"]);
});

test("no page picture is asked for until the window has its classes, because the helper answers nothing else until its first request is done and one page can take minutes to draw", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

	void calls.fillPictures();
	await settled();
	assert.deepEqual(helper.ops(), []);
	const classes = calls.listClasses();
	await settled();
	assert.deepEqual(helper.ops(), ["list"]);
	helper.answer(0, true, { classes: [] });
	await classes;
	await settled();
	assert.deepEqual(helper.ops(), ["list", "pictures"]);
});

test("a delete is answered at once, and only five seconds later is the library file asked to give the space back, again after each put-off until none is left", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const deletes = [
		(calls: LibraryCalls) => calls.deleteClass("Hydrology"),
		(calls: LibraryCalls) => calls.deleteFile("Hydrology", "d1"),
	];
	for (const remove of deletes) {
		const helper = new StandInHelper();
		const sent = async (): Promise<unknown[]> => {
			await settled();
			return helper.ops().slice(1);
		};

		const deleted = remove(new LibraryCalls(helper));
		helper.answer(0, true, { class: "Hydrology" });
		assert.deepEqual(await deleted, { shown: "done" });
		t.mock.timers.tick(4999);
		assert.deepEqual(await sent(), []);
		t.mock.timers.tick(1);
		assert.deepEqual(await sent(), ["pack"]);

		helper.answer(1, true, { remaining: 1 });
		assert.deepEqual(await sent(), ["pack"]);
		t.mock.timers.tick(5000);
		assert.deepEqual(await sent(), ["pack", "pack"]);

		helper.answer(2, true, { remaining: 0 });
		await settled();
		t.mock.timers.tick(5000);
		assert.deepEqual(await sent(), ["pack", "pack"]);
	}
});

test("after a start, once the pages are drawn, the space of a delete that a quit left in the file is given back", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const helper = new StandInHelper();
	const step = async (ms: number): Promise<unknown[]> => {
		await settled();
		t.mock.timers.tick(ms);
		await settled();
		return helper.ops();
	};
	const calls = new LibraryCalls(helper);
	const listed = calls.listClasses();
	const done = calls.doQuietWork();
	helper.answer(0, true, { classes: [] });
	await listed;
	await settled();
	helper.answer(1, true, { remaining: 1 });
	assert.deepEqual(await step(50), ["list", "pictures", "pictures"]);
	helper.answer(2, true, { remaining: 0 });
	assert.deepEqual(await step(4999), ["list", "pictures", "pictures"]);
	assert.deepEqual(await step(1), ["list", "pictures", "pictures", "pack"]);
	helper.answer(3, true, { remaining: 0 });
	await done;
	assert.deepEqual(await step(5000), ["list", "pictures", "pictures", "pack"]);
});

test("a delete that was refused asks for no space back, and a refused try to give it back is the last one and is not shown", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const refusing = new StandInHelper();
	const refused = new LibraryCalls(refusing).deleteFile("Hydrology", "d1");
	refusing.answer(0, false, {}, "That file is no longer in this class.");
	assert.equal((await refused).shown, "problem");
	t.mock.timers.tick(5000);
	await settled();
	assert.deepEqual(refusing.ops(), ["delete-file"]);

	const full = new StandInHelper();
	const deleted = new LibraryCalls(full).deleteFile("Hydrology", "d1");
	full.answer(0, true, { class: "Hydrology", file: "d1" });
	assert.deepEqual(await deleted, { shown: "done" });
	t.mock.timers.tick(5000);
	await settled();
	full.answer(1, false, {}, "The library file was not packed: the disk is full; free some space and try again.");
	await settled();
	t.mock.timers.tick(5000);
	await settled();
	assert.deepEqual(full.ops(), ["delete-file", "pack"]);
});

for (const action of ["save", "clear", "restore"] as const) {
	test(`a failed question ${action} rejects the page call without passing on private storage details`, async () => {
		const page: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
		const unused = { look: (): LookView => ({ choice: "dark", shown: "dark" }), set: (): LookView => ({ choice: "dark", shown: "dark" }), ...noFrame };
		const waiting = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [] };
		const failure = new Error(`EIO at /Users/student/question.json while saving ${waiting.question}`);
		const questions: Keeping = {
			keep: () => {
				throw failure;
			},
			unanswered: () => Promise.reject(failure),
			keepDrafts: () => Promise.reject(failure),
			drafts: () => {
				throw failure;
			},
			saveDrafts: () => undefined,
			classGone: () => undefined,
			libraryStarted: () => undefined,
			wordsGone: () => undefined,
			heldWords: () => Promise.resolve({}),
			classRenaming: () => () => undefined,
			chatLeaving: () => () => undefined,
			chatMade: () => undefined,
			fileGone: () => undefined,
		};
		const calls = pageCalls(new LibraryCalls(new StandInHelper()), () => Promise.resolve([]), unused, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, noImports);
		const call = calls[action === "restore" ? channels.keptQuestion : channels.keepQuestion];
		assert.ok(call);
		const result = action === "restore" ? call(page) : call(page, action === "clear" ? null : waiting);
		await assert.rejects(result, { message: "Fathom couldn’t access the saved question." });
		if (action !== "clear") {
			const drafts = action === "restore" ? calls[channels.keptDrafts]?.(page) : calls[channels.keepDrafts]?.(page, { Hydrology: "What is ba" });
			await assert.rejects(drafts ?? Promise.resolve(), { message: "Fathom couldn’t access the saved question." });
		}
	});
}

test("the page's import calls tell the kept names what is added, what waits, each step, how it ended and that Stop was pressed", async () => {
	const helper = new StandInHelper();
	const told: unknown[] = [];
	const imports: KeepingImports = {
		begin: (className, files) => {
			told.push(["begin", className, files]);
			return { step: (step) => told.push(step.step), ended: (view) => told.push(["ended", view.shown]) };
		},
		waiting: (lots) => {
			told.push(["waiting", lots]);
		},
		stopping: () => {
			told.push("stopping");
			return () => told.push("goes on");
		},
		closing: () => undefined,
		refused: () => undefined,
		classGone: () => undefined,
		libraryStarted: () => undefined,
		waitsFor: () => false,
		left: () => Promise.resolve(null),
	};
	const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, imports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	const adding = page[channels.importFiles]?.(event, "Hydrology", ["/a.pdf"], 1);
	await new Promise((resolve) => setImmediate(resolve));
	helper.sent[0]?.progress({ step: "started", file: "a.pdf" });
	await page[channels.noteWaiting]?.(event, [{ className: "Geology", paths: ["/b.pdf"] }]);
	void page[channels.stopImport]?.(event);
	helper.answer(0, false, null, "No.");
	await adding;
	assert.deepEqual(told, [["begin", "Hydrology", ["/a.pdf"]], "started", ["waiting", [{ className: "Geology", paths: ["/b.pdf"] }]], "stopping", ["ended", "problem"]]);
	told.splice(0);
	const going = page[channels.importFiles]?.(event, "Hydrology", ["/a.pdf"], 2);
	await new Promise((resolve) => setImmediate(resolve));
	const refused = page[channels.stopImport]?.(event);
	await new Promise((resolve) => setImmediate(resolve));
	const [again, stop] = [helper.sent.length - 2, helper.sent.length - 1];
	assert.deepEqual(helper.ops().slice(again), ["import", "stop-import"]);
	helper.answer(stop, false, null, "No.");
	await assert.rejects(refused ?? Promise.resolve());
	assert.deepEqual(told, [["begin", "Hydrology", ["/a.pdf"]], "stopping", "goes on"]);
	helper.answer(again, false, null, "No.");
	await going;
});

test("the page can ask for a source's words alone, and nothing else in that place", async () => {
	const helper = new StandInHelper();
	const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, noImports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	const open = page[channels.openSource];
	assert.ok(open);
	void open(event, "Hydrology", baseFlowPassage);
	void open(event, "Hydrology", baseFlowPassage, true);
	assert.deepEqual(helper.sent.map(({ fields }) => fields), [
		{ op: "source", class: "Hydrology", passage: baseFlowPassage },
		{ op: "source", class: "Hydrology", passage: baseFlowPassage, words_only: true },
	]);
	for (const wrong of [false, "yes", 1, null]) {
		const refused = open(event, "Hydrology", baseFlowPassage, wrong);
		assert.equal(helper.sent.length, 2, `${String(wrong)} went to the helper`);
		await assert.rejects(refused, /needs/, String(wrong));
	}
});

test("the page's class calls tell the kept questions and the kept files of a rename and a delete once the helper has done them, and not of one it refused", async () => {
	const helper = new StandInHelper();
	const gone: unknown[] = [];
	const goneFiles: unknown[] = [];
	const questions: Keeping = { ...noQuestions, classGone: (...names) => gone.push(names) };
	const imports: KeepingImports = { ...noImports, classGone: (...names) => goneFiles.push(names) };
	const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, imports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	const calls = [page[channels.renameClass]?.(event, "Hydrology", " Rivers "), page[channels.deleteClass]?.(event, "Rivers"), page[channels.renameClass]?.(event, "Biology", "Rivers"), page[channels.deleteClass]?.(event, "Biology")];
	assert.deepEqual(gone, []);
	helper.answer(0, true, { class: "Rivers" });
	helper.answer(1, true, {});
	helper.answer(2, false, null, "No.");
	helper.answer(3, false, null, "No.");
	await Promise.all(calls.map((call) => Promise.resolve(call)));
	assert.deepEqual(gone, [["Hydrology", "Rivers"], ["Rivers"]]);
	assert.deepEqual(goneFiles, gone);
});

test("the first class of a library is told to the kept files and the page", async () => {
	for (const newLibrary of [true, false]) {
		const helper = new StandInHelper();
		const told: string[] = [];
		const questions: Keeping = { ...noQuestions, libraryStarted: () => told.push("questions") };
		const imports: KeepingImports = { ...noImports, libraryStarted: () => told.push("imports") };
		const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, imports);
		const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
		const refused = page[channels.addClass]?.(event, " ");
		helper.answer(0, false, null, "No.");
		helper.answer(1, true, listed);
		await refused;
		assert.deepEqual(told, []);
		const made = page[channels.addClass]?.(event, "Hydrology");
		helper.answer(2, true, { class: "Hydrology", pair: 6, new_library: newLibrary });
		helper.answer(3, true, listed);
		assert.deepEqual(await made, { shown: "made", name: "Hydrology", pair: 6, classes: shownClasses, ...(newLibrary ? { newLibrary } : {}) });
		assert.deepEqual(told, newLibrary ? ["questions", "imports"] : []);
	}
});

test("a delete answered as Fathom closes: words and a question go with a class or chat that was deleted, and stay with one the library could not delete", async (t) => {
	const chat = "Hydrology\u00001\u00000";
	const words = { Hydrology: "What is ba", [chat]: "groundwater", "Hydrology\u00001\u0000box": "It seeps", "Hydrology\u0000?7\u0000d1": "rain", Biology: "What is a cell" };
	const asked = { className: "Hydrology", conversation: 1, question: "What is base flow?", mode: "answer" as const, files: [] };
	const no: Outcome = { reply: { ok: false, result: null, error: "The disk is full." } };
	const yes: Outcome = { reply: { ok: true, result: {}, error: null } };
	for (const [channel, answer, left] of [
		[channels.deleteClass, yes, { Biology: "What is a cell" }],
		[channels.deleteConversation, yes, { Hydrology: "What is ba", "Hydrology\u0000?7\u0000d1": "rain", Biology: "What is a cell" }],
		[channels.deleteClass, no, words],
		[channels.deleteConversation, no, words],
		[channels.deleteClass, { stopped: stoppedWorking }, words],
	] as const) {
		const folder = path.join(scratchFolder(t, "delete-at-close-"), "app");
		const questions = keepingIn(folder, "");
		questions.keep(asked);
		void questions.keepDrafts(words);
		const helper = new StandInHelper();
		const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, noImports);
		const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
		const deleted = channel === channels.deleteClass ? page[channel]?.(event, "Hydrology") : page[channel]?.(event, "Hydrology", 1);
		questions.saveDrafts();
		helper.sent[0]?.answer(answer);
		await deleted;
		assert.deepEqual(keepingIn(folder, "").drafts(), left);
		const kept = JSON.parse(readFileSync(path.join(folder, "drafts.json"), "utf8")) as unknown;
		assert.deepEqual(kept, { "": left });
		assert.equal(existsSync(path.join(folder, "question.json")), answer !== yes);
	}
});

test("a chat delete whose answer never came: at the next start its question and words come back only if the chat is still there", async (t) => {
	const words = { Hydrology: "What is ba", "Hydrology\u00001\u00000": "groundwater", "Hydrology\u00001\u0000box": "It seeps" };
	const asked = { className: "Hydrology", conversation: 1, question: "What is base flow?", mode: "answer" as const, files: [] };
	for (const gone of [true, false]) {
		const folder = path.join(scratchFolder(t, "delete-unanswered-"), "app");
		const start = (helper: StandInHelper): { page: ReturnType<typeof pageCalls>; questions: Keeping } => {
			const questions = keepingIn(folder, "");
			return { questions, page: pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, noImports) };
		};
		const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
		const helper = new StandInHelper();
		const { page, questions } = start(helper);
		questions.keep(asked);
		void questions.keepDrafts(words);
		const deleted = page[channels.deleteConversation]?.(event, "Hydrology", 1);
		questions.saveDrafts();
		helper.sent[0]?.answer({ stopped: stoppedWorking });
		await deleted;
		const chats = gone ? [] : [{ number: 1, started_at: "2026-12-22T09:15:30+00:00", questions: 1, first_question: "What is runoff?", title: null, last_asked_at: "2026-12-22T09:15:30+00:00" }];
		const { page: next } = start(new StandInHelper({ reply: { ok: true, result: { class: "Hydrology", conversations: chats }, error: null } }));
		assert.deepEqual(await next[channels.keptDrafts]?.(event), { Hydrology: "What is ba" });
		assert.equal(((await next[channels.keptQuestion]?.(event)) as KeptQuestions | null)?.question, gone ? undefined : asked.question);
		assert.deepEqual(await next[channels.heldWords]?.(event), gone ? {} : { "Hydrology\u00001\u00000": "groundwater", "Hydrology\u00001\u0000box": "It seeps" });
		assert.equal(existsSync(path.join(folder, "leaving.json")), false);
		assert.equal(existsSync(path.join(folder, "question.json")), !gone);
		assert.equal(readFileSync(path.join(folder, "drafts.json"), "utf8").includes("It seeps"), !gone);
	}
});

test("a class rename whose answer never came: at the next start its words, picked files, question and guide are under the name the class has, and a rename the library refused is not looked up", async (t) => {
	const asked = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer" as const, files: [], stopped: true as const };
	const words = { Hydrology: { words: "What is ba", files: ["d1"] }, "Hydrology\u00001\u00000": "groundwater", Biology: "What is a cell" };
	const refused: Outcome = { reply: { ok: false, result: null, error: "That name is taken." } };
	for (const [name, answer] of [["Rivers", { stopped: stoppedWorking }], ["Hydrology", { stopped: stoppedWorking }], ["Hydrology", refused]] as const) {
		const folder = path.join(scratchFolder(t, "rename-unanswered-"), "app");
		const start = (helper: StandInHelper): { page: ReturnType<typeof pageCalls>; questions: Keeping } => {
			const questions = keepingIn(folder, "");
			return { questions, page: pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, noImports) };
		};
		const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
		const helper = new StandInHelper();
		const { page, questions } = start(helper);
		questions.keep(asked);
		void questions.keepDrafts(words);
		const renamed = page[channels.renameClass]?.(event, "Hydrology", " Rivers ");
		questions.saveDrafts();
		helper.sent[0]?.answer(answer);
		await renamed;
		assert.equal(existsSync(path.join(folder, "leaving.json")), answer !== refused);
		const { page: next } = start(new StandInHelper({ reply: { ok: true, result: { classes: [name, "Biology"].map((each) => ({ name: each, pair: 0, files: [], pages_cited: 0 })) }, error: null } }));
		const first = (await next[channels.keptDrafts]?.(event)) as Record<string, unknown>;
		assert.deepEqual(first, answer === refused ? words : { Biology: "What is a cell" });
		const held = (await next[channels.heldWords]?.(event)) as Record<string, unknown>;
		assert.deepEqual({ ...first, ...held }, { [name]: words.Hydrology, [`${name}\u00001\u00000`]: "groundwater", Biology: "What is a cell" });
		assert.partialDeepStrictEqual(JSON.parse(readFileSync(path.join(folder, "question.json"), "utf8")), { "": { className: name } });
	}
});

test("a class just made is told to the kept files under its name, so nothing kept for one deleted before is taken for its own", async (t) => {
	const folder = path.join(scratchFolder(t, "made-again-"), "app");
	const before = keepingIn(folder, "");
	const kept = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer" as const, files: [] };
	const elsewhere = { ...kept, className: "Biology", question: "What is a cell?" };
	before.keep({ ...kept, others: [elsewhere, { ...kept, conversation: 1, question: "What is runoff?", stopped: true }] });
	void before.keepDrafts({ Hydrology: "What is ba", Biology: "What is a cell" });
	before.saveDrafts();
	keepingImportsIn(folder, "").waiting([{ className: "Hydrology", paths: ["/a/one.pdf"] }, { className: "Biology", paths: ["/a/two.pdf"] }]);
	const [questions, imports] = [keepingIn(folder, ""), keepingImportsIn(folder, "")];
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const page = pageCalls(calls, () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, imports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	const made = page[channels.addClass]?.(event, "Hydrology");
	helper.answer(0, true, { class: "Hydrology", pair: 6, new_library: false });
	helper.answer(1, true, listed);
	await made;
	assert.deepEqual(questions.drafts(), { Biology: "What is a cell" });
	assert.partialDeepStrictEqual(JSON.parse(readFileSync(path.join(folder, "question.json"), "utf8")), { "": elsewhere });
	assert.doesNotMatch(readFileSync(path.join(folder, "question.json"), "utf8"), /Hydrology/);
	assert.doesNotMatch(readFileSync(path.join(folder, "import.json"), "utf8"), /one\.pdf|Hydrology/, "the name is off before the window asks for the files");
	const both = { classes: [...listed.classes, { name: "Biology", files: [], pair: 1, pages_cited: 0 }] };
	assert.deepEqual(await imports.left(new LibraryCalls(new StandInHelper({ reply: { ok: true, result: both, error: null } }))), { className: "Biology", files: ["two.pdf"] });
});

test("typed answers are told of a chat that was moved or deleted, a file that was deleted and a question that was graded once the helper has done it, and not of one it refused", async () => {
	const helper = new StandInHelper();
	const gone: unknown[] = [];
	const questions: Keeping = { ...noQuestions, wordsGone: (...words) => gone.push(words), fileGone: (...file) => gone.push(file) };
	const page = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, questions, noImports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => true, send: () => undefined } };
	const each = (): (Promise<unknown> | undefined)[] => [page[channels.moveConversation]?.(event, "Hydrology", 1, "Biology"), page[channels.deleteConversation]?.(event, "Hydrology", 2), page[channels.checkReview]?.(event, "Hydrology", 3, "soil", "p"), page[channels.deleteFile]?.(event, "Hydrology", "d1")];
	const calls = [...each(), ...each()];
	helper.answer(0, true, { class: "Biology", conversation: 4 });
	helper.answer(1, true, {});
	helper.answer(2, true, { class: "Hydrology", question: 3, outcome: "missed", quote: "Soil.", file: "a.pdf", unit: "page", page_or_slide: 1, passage_id: "p", days: 1 });
	helper.answer(3, true, {});
	for (const at of [4, 5, 6, 7]) {
		helper.answer(at, false, null, "No.");
	}
	for (const call of calls) {
		await call;
	}
	assert.deepEqual(gone, [["Hydrology\u00001", "Biology\u00004"], ["Hydrology\u00002"], ["Hydrology", "d1"], ["Hydrology\u0000?3"]]);
});

test("every page call is refused from any other page or with malformed arguments, and import progress goes back to the calling page with its batch", async () => {
	const helper = new StandInHelper({ stopped: stoppedWorking });
	const toPage: unknown[][] = [];
	const from = (url: string | null): PageEvent => ({
		senderFrame: url === null ? null : { url },
		sender: {
			isDestroyed: () => false,
			send: (channel: string, told: ImportProgress | AskStage | number) => {
				toPage.push([channel, told]);
			},
		},
	});
	const voiced: string[] = [];
	const looks: LookChoice[] = [];
	const frames: Frame[] = [];
	const appearance = {
		look: (): LookView => ({ choice: "dark", shown: "dark" }),
		set: (choice: LookChoice): LookView => {
			looks.push(choice);
			return { choice, shown: choice === "light" ? "light" : "dark" };
		},
		frame: (): Frame => ({ sidebar: 300, panel: 420 }),
		setFrame: (frame: Frame): void => {
			frames.push(frame);
		},
	};
	const signIns: string[] = [];
	const waiting = { className: "Hydrology", conversation: 1, question: "What is base flow?", mode: "guide", files: ["watershed-notes.pdf"] } as const;
	const kept: unknown[] = [];
	const calls = pageCalls(
		new LibraryCalls(helper),
		() => Promise.resolve(["/a.pdf"]),
		appearance,
		{
			start: () => {
				voiced.push("start");
				return Promise.resolve();
			},
			stop: () => {
				voiced.push("stop");
				return Promise.resolve();
			},
		},
		{
			start: () => {
				signIns.push("start");
				return Promise.resolve("cancelled");
			},
			again: () => {
				signIns.push("again");
				return Promise.resolve();
			},
			cancel: () => {
				signIns.push("cancel");
				return Promise.resolve();
			},
		},
		{
			keep: (question) => {
				kept.push(question);
			},
			unanswered: () => {
				kept.push("asked for");
				return Promise.resolve(null);
			},
			keepDrafts: (drafts) => {
				kept.push(drafts);
				return Promise.resolve();
			},
			drafts: () => {
				kept.push("drafts asked for");
				return {};
			},
			saveDrafts: () => undefined,
			classGone: () => undefined,
			libraryStarted: () => undefined,
			wordsGone: () => undefined,
			heldWords: () => Promise.resolve({}),
			classRenaming: () => () => undefined,
			chatLeaving: () => () => undefined,
			chatMade: () => undefined,
			fileGone: () => undefined,
		},
		noImports,
	);
	const wellFormed: Record<string, unknown[]> = {
		[channels.listClasses]: [],
		[channels.addClass]: ["Hydrology"],
		[channels.chooseFiles]: [],
		[channels.importFiles]: ["Hydrology", ["/a.pdf"], 7],
		[channels.listConversations]: ["Hydrology"],
		[channels.askedQuestions]: [],
		[channels.findPages]: ["krebs", null, ["f2"]],
		[channels.ask]: ["Hydrology", "sediment loss", 1, "example"],
		[channels.keepQuestion]: [waiting],
		[channels.keptQuestion]: [],
		[channels.keepDrafts]: [{ Hydrology: "What is ba" }],
		[channels.keptDrafts]: [],
		[channels.heldWords]: [],
		[channels.leftImport]: [],
		[channels.noteWaiting]: [[{ className: "Geology", paths: ["/b.pdf"] }]],
		[channels.noteRefused]: [[{ className: "Geology", files: [{ file: "scan.pdf", message: "A scan." }] }]],
		[channels.checkAnswer]: ["Hydrology", 1, 2, "0.2 million"],
		[channels.guide]: ["Hydrology", "What is base flow?", "next", []],
		[channels.showConversation]: ["Hydrology", 1],
		[channels.openSource]: ["Hydrology", baseFlowPassage],
		[channels.pagePicture]: ["Hydrology", baseFlowPassage, 4],
		[channels.openInPreview]: ["Hydrology", baseFlowPassage, 3],
		[channels.courseMap]: ["Hydrology"],
		[channels.thumbnails]: ["Hydrology", "watershed-notes.pdf", [3, 4]],
		[channels.reviewOverview]: [],
		[channels.startReview]: ["Hydrology", null],
		[channels.moreReview]: ["Hydrology", runoffTopic],
		[channels.checkReview]: ["Hydrology", 3, null, baseFlowPassage],
		[channels.addReview]: ["Hydrology", baseFlowPassage],
		[channels.stopAddReview]: ["Hydrology", baseFlowPassage],
		[channels.status]: [],
		[channels.signIn]: [],
		[channels.signInAgain]: [],
		[channels.cancelSignIn]: [],
		[channels.look]: [],
		[channels.setLook]: ["light"],
		[channels.frame]: [],
		[channels.setFrame]: [{ sidebar: 220, panel: 520 }],
		[channels.startListening]: [],
		[channels.stopListening]: [],
		[channels.stopImport]: [],
		[channels.stopAsk]: [],
		[channels.saveAnswer]: ["Hydrology", 1, "u1"],
		[channels.stopReview]: ["Hydrology", "check"],
		[channels.stopCheckAnswer]: ["Hydrology", 1, 2],
		[channels.renameClass]: ["Hydrology", "Rivers"],
		[channels.deleteClass]: ["Hydrology"],
		[channels.deleteFile]: ["Hydrology", "d1"],
		[channels.renameFile]: ["Hydrology", "d1", "week1.pdf"],
		[channels.readPage]: ["Hydrology", "d1", 2],
		[channels.renameConversation]: ["Hydrology", 1, "Base flow"],
		[channels.deleteConversation]: ["Hydrology", 1],
		[channels.moveConversation]: ["Hydrology", 1, "Geology"],
	};
	const malformed: Record<string, unknown[]> = {
		[channels.addClass]: [7],
		[channels.importFiles]: ["Hydrology", "/a.pdf", 7],
		[channels.listConversations]: [null],
		[channels.findPages]: ["krebs", null, [7]],
		[channels.ask]: ["Hydrology", "sediment loss", 1, "quiz"],
		[channels.keepQuestion]: [{ ...waiting, files: [7] }],
		[channels.keepDrafts]: [{ Hydrology: 7 }],
		[channels.noteWaiting]: [[{ className: "Geology", paths: "/b.pdf" }]],
		[channels.noteRefused]: [[{ className: "Geology", files: [{ file: "scan.pdf" }] }]],
		[channels.checkAnswer]: ["Hydrology", 1, 0.5, "0.2 million"],
		[channels.guide]: ["Hydrology", "What is base flow?", "gentle", "next", []],
		[channels.showConversation]: ["Hydrology", 1.5],
		[channels.openSource]: ["Hydrology", 7],
		[channels.pagePicture]: ["Hydrology", baseFlowPassage, 0],
		[channels.openInPreview]: ["Hydrology", 7, 3],
		[channels.courseMap]: [null],
		[channels.thumbnails]: ["Hydrology", "watershed-notes.pdf", [3, "4"]],
		[channels.setLook]: ["purple"],
		[channels.setFrame]: [{ sidebar: 219, panel: 360 }],
		[channels.startReview]: [4, null],
		[channels.moreReview]: [null, null],
		[channels.checkReview]: ["Hydrology", "3", null, baseFlowPassage],
		[channels.addReview]: ["Hydrology", 7],
		[channels.saveAnswer]: ["Hydrology", "1", "u1"],
		[channels.stopReview]: ["Hydrology", "ask"],
		[channels.stopCheckAnswer]: ["Hydrology", 1, 0.5],
		[channels.stopAddReview]: ["Hydrology", 7],
		[channels.renameClass]: ["Hydrology", 7],
		[channels.deleteClass]: [7],
		[channels.deleteFile]: ["Hydrology", 7],
		[channels.readPage]: ["Hydrology", "d1", 1.5],
		[channels.renameConversation]: ["Hydrology", "1", "Base flow"],
		[channels.deleteConversation]: ["Hydrology", null],
		[channels.moveConversation]: ["Hydrology", 1, 7],
		[channels.renameFile]: ["Hydrology", "d1", 7],
	};

	assert.deepEqual(Object.keys(calls).sort(), Object.keys(wellFormed).sort());
	for (const [channel, call] of Object.entries(calls)) {
		const args = wellFormed[channel] ?? [];
		for (const url of ["https://example.com/", "tutor://other/", "file:///Users/student/page.html", null]) {
			await assert.rejects(call(from(url), ...args), { message: notOurPage }, `${channel} from ${String(url)}`);
		}
		const wrong = malformed[channel];
		if (wrong !== undefined) {
			await assert.rejects(call(from("tutor://app/"), ...wrong), /needs/, `${channel} with ${JSON.stringify(wrong)}`);
		}
	}
	const plainAsk = calls[channels.ask];
	assert.ok(plainAsk);
	await assert.rejects(plainAsk(from("tutor://app/"), "Hydrology", "What is base flow?", "1"), /needs/, "a text conversation number");
	const checkReview = calls[channels.checkReview];
	assert.ok(checkReview);
	await assert.rejects(checkReview(from("tutor://app/"), "Hydrology", 3, null), /needs/, "a review question without its passage");
	assert.deepEqual(helper.ops(), []);
	assert.deepEqual(looks, []);
	const setFrame = calls[channels.setFrame];
	assert.ok(setFrame);
	for (const wrong of [undefined, null, 264, {}, { sidebar: 264 }, { panel: 360 }, { sidebar: "264", panel: 360 }, { sidebar: 361, panel: 360 }, { sidebar: Number.NaN, panel: 360 }, { sidebar: 264, panel: 299 }, { sidebar: 264, panel: 521 }, { sidebar: 264, panel: "360" }, { sidebar: 264, panel: 360, sidebarHidden: "yes" }, { sidebar: 264, panel: 360, sidebarHidden: null }]) {
		await assert.rejects(setFrame(from("tutor://app/"), wrong), /needs a width for each, inside its limits/, `saved ${JSON.stringify(wrong)}`);
	}
	assert.deepEqual(frames, []);
	assert.deepEqual(voiced, []);
	assert.deepEqual(signIns, []);
	const keepQuestion = calls[channels.keepQuestion];
	assert.ok(keepQuestion);
	for (const wrong of [undefined, "What is base flow?", { ...waiting, className: 7 }, { ...waiting, conversation: "1" }, { ...waiting, question: null }, { ...waiting, mode: "quiz" }, { ...waiting, chatGone: "yes" }, { ...waiting, stopped: "yes" }, { ...waiting, failed: "yes" }]) {
		await assert.rejects(keepQuestion(from("tutor://app/"), wrong), /needs/, `kept ${JSON.stringify(wrong)}`);
	}
	assert.deepEqual(kept, []);

	for (const [channel, call] of Object.entries(calls)) {
		void call(from("tutor://app/"), ...(wellFormed[channel] ?? []));
	}
	void plainAsk(from("tutor://app/"), "Hydrology", "What is base flow?", null);
	void keepQuestion(from("tutor://app/"), null);
	void setFrame(from("tutor://app/"), { sidebar: 264, panel: 360, sidebarHidden: true });
	await settled();
	assert.deepEqual(kept, [waiting, "asked for", { Hydrology: "What is ba" }, "drafts asked for", null]);
	assert.deepEqual(looks, ["light"]);
	assert.deepEqual(frames, [{ sidebar: 220, panel: 520 }, { sidebar: 264, panel: 360, sidebarHidden: true }]);
	assert.deepEqual(await calls[channels.frame]?.(from("tutor://app/")), { sidebar: 300, panel: 420 });
	assert.deepEqual(voiced, ["start", "stop"]);
	assert.deepEqual(signIns, ["start", "again", "cancel"]);
	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[
			{ op: "list" },
			{ op: "add-class", name: "Hydrology" },
			{ op: "list" },
			{ op: "rename-class", class: "Hydrology", name: "Rivers" },
			{ op: "delete-class", class: "Hydrology" },
			{ op: "delete-file", class: "Hydrology", file: "d1" },
			{ op: "rename-file", class: "Hydrology", file: "d1", name: "week1.pdf" },
			{ op: "page", class: "Hydrology", file: "d1", number: 2 },
			{ op: "rename-conversation", class: "Hydrology", number: 1, name: "Base flow" },
			{ op: "delete-conversation", class: "Hydrology", number: 1 },
			{ op: "move-conversation", class: "Hydrology", number: 1, to: "Geology" },
			{ op: "conversations", class: "Hydrology" },
			{ op: "questions" },
			{ op: "find-pages", query: "krebs", without: ["f2"] },
			{ op: "ask", class: "Hydrology", question: "sediment loss", conversation: 1, mode: "example" },
			{ op: "save-answer", class: "Hydrology", conversation: 1, answer: "u1" },
			{ op: "stop-ask", target: 114 },
			{ op: "check-answer", class: "Hydrology", conversation: 1, reply: 2, answer: "0.2 million" },
			{ op: "guide", class: "Hydrology", question: "What is base flow?", move: "next", turns: [] },
			{ op: "show", class: "Hydrology", number: 1 },
			{ op: "source", class: "Hydrology", passage: baseFlowPassage },
			{ op: "page-picture", class: "Hydrology", passage: baseFlowPassage, page: 4 },
			{ op: "preview", class: "Hydrology", passage: baseFlowPassage, page: 3 },
			{ op: "map", class: "Hydrology" },
			{ op: "thumbnails", class: "Hydrology", file: "watershed-notes.pdf", pages: [3, 4] },
			{ op: "review" },
			{ op: "review-start", class: "Hydrology" },
			{ op: "review-more", class: "Hydrology", file: "watershed-notes.pdf", first_page: 9, last_page: 12 },
			{ op: "review-check", class: "Hydrology", question: 3, passage: baseFlowPassage, answer: null },
			{ op: "stop-ask", target: 128 },
			{ op: "stop-ask", target: 117 },
			{ op: "review-add", class: "Hydrology", passage: baseFlowPassage },
			{ op: "stop-ask", target: 131 },
			{ op: "status" },
			{ op: "ask", class: "Hydrology", question: "What is base flow?", conversation: null },
			{ op: "import", class: "Hydrology", files: ["/a.pdf"] },
		],
	);
	helper.sent[35]?.progress({ id: 36, type: "progress", step: "started", file: "/a.pdf" });
	helper.sent[14]?.progress({ id: 15, type: "progress", step: "ask", stage: "writing", citations: null });
	assert.deepEqual(toPage, [
		[channels.importTold, 7],
		[channels.importProgress, { step: "started", file: "/a.pdf", batch: 7 }],
		[channels.askStage, { stage: "writing" }],
	]);
});

const baseFlowHint = {
	class: "Hydrology",
	notice: null,
	shown: "hint",
	hint: "Reread the passage on groundwater [1].",
	citations: [{ number: 1, label: "S1", passage_id: "p-7f3a91", file: "watershed-notes.pdf", unit: "page", page_or_slide: 3 }],
	question: "Where does base flow come from?",
	choices: ["Groundwater", "Rain"],
	answered_by: "the free stand-in model",
	gaps: [],
	unchecked_because: [],
};

function topicCalls(library: LibraryCalls) {
	const page: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
	const unused = { look: (): LookView => ({ choice: "dark", shown: "dark" }), set: (): LookView => ({ choice: "dark", shown: "dark" }), ...noFrame };
	const calls = pageCalls(library, () => Promise.resolve([]), unused, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, noImports);
	const thumbnails = calls[channels.thumbnails];
	const start = calls[channels.startReview];
	const more = calls[channels.moreReview];
	assert.ok(thumbnails && start && more);
	return { page, thumbnails, start, more };
}

test("Quiz me on a map topic (goal): Review's start and next-question calls reach the helper only with a file and whole page numbers from 1, the first no later than the last", async () => {
	const helper = new StandInHelper({ stopped: stoppedWorking });
	const { page, start, more } = topicCalls(new LibraryCalls(helper));
	const wrong: unknown[] = [
		undefined,
		"watershed-notes.pdf",
		{ file: "watershed-notes.pdf", firstPage: 9 },
		{ file: 7, firstPage: 9, lastPage: 12 },
		{ file: "watershed-notes.pdf", firstPage: 9.5, lastPage: 12 },
		{ file: "watershed-notes.pdf", firstPage: "9", lastPage: 12 },
		{ file: "watershed-notes.pdf", firstPage: 12, lastPage: 9 },
		{ file: "watershed-notes.pdf", firstPage: 0, lastPage: 12 },
	];
	for (const scope of wrong) {
		await assert.rejects(start(page, "Hydrology", scope), { message: "A review needs a class name, and a file with its first and last page or null." }, `start with ${JSON.stringify(scope)}`);
		await assert.rejects(more(page, "Hydrology", scope), { message: "A review needs a class name, and a file with its first and last page or null." }, `more with ${JSON.stringify(scope)}`);
	}
	assert.deepEqual(helper.ops(), []);

	void start(page, "Hydrology", { file: "watershed-notes.pdf", firstPage: 12, lastPage: 12 });
	await settled();
	assert.deepEqual(helper.sent.map((each) => each.fields), [{ op: "review-start", class: "Hydrology", file: "watershed-notes.pdf", first_page: 12, last_page: 12 }]);
});

test("a guide step goes to the helper with its move and earlier steps, reports the same stages as an ask, and comes back as a cited hint with its question and choices", async () => {
	const helper = new StandInHelper();
	const stages: AskStage[] = [];
	const turns = [{ hint: "Look at page 3 [1].", question: "Which source?", said: null }];

	const step = new LibraryCalls(helper).guide("Hydrology", "What is base flow?", "hint", turns, (stage) => stages.push(stage));

	assert.deepEqual(helper.sent.map((each) => each.fields), [
		{ op: "guide", class: "Hydrology", question: "What is base flow?", move: "hint", turns },
	]);
	helper.sent[0]?.progress({ id: 1, type: "progress", step: "ask", stage: "checking", citations: 1 });
	helper.answer(0, true, baseFlowHint);
	assert.deepEqual(stages, [{ stage: "checking", citations: 1 }]);
	assert.deepEqual(await step, {
		shown: "hint",
		className: "Hydrology",
		notice: null,
		hint: "Reread the passage on groundwater [1].",
		citations: [{ number: 1, passageId: "p-7f3a91", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3 }],
		question: "Where does base flow come from?",
		choices: ["Groundwater", "Rain"],
	});
});

test("an answer and a hint bring the window which bracketed numbers are their own words", async () => {
	const answering = (fields: Record<string, unknown>): LibraryCalls => new LibraryCalls(new StandInHelper({ reply: { ok: true, result: { conversation: 1, class: "Hydrology", notice: null, ...fields }, error: null } }));
	const asked = await answering({ ...baseFlowExchange, answer: "flows[1] is base flow [1].", plain_brackets: [0] }).ask("Hydrology", "What is base flow?", null);
	assert.deepEqual(asked, { shown: "answered", className: "Hydrology", conversation: 1, notice: null, reply: { ...baseFlowReply, answer: "flows[1] is base flow [1].", plainBrackets: [0] } });

	const hint = await answering({ ...baseFlowHint, hint: "See flows[1] [1].", plain_brackets: [0] }).guide("Hydrology", "What is base flow?", "next", []);
	assert.ok(hint.shown === "hint");
	assert.deepEqual([hint.hint, hint.plainBrackets], ["See flows[1] [1].", [0]]);
});

test("a guide step the files do not cover comes back as a refusal with its gaps, an unchecked one with its reasons, and a failed one as the helper's words", async () => {
	const refusal = new LibraryCalls(new StandInHelper({ reply: { ok: true, result: { class: "Hydrology", notice: null, shown: "refusal", gaps: ["volcanoes"], unchecked_because: [] }, error: null } }));
	assert.deepEqual(await refusal.guide("Hydrology", "Why do volcanoes erupt?", "next", []), { shown: "refusal", className: "Hydrology", notice: null, gaps: ["volcanoes"] });

	const unchecked = new LibraryCalls(new StandInHelper({ reply: { ok: true, result: { class: "Hydrology", notice: null, shown: "unchecked", gaps: [], unchecked_because: ["the hint carries no citation label"] }, error: null } }));
	assert.deepEqual(await unchecked.guide("Hydrology", "What is base flow?", "next", []), { shown: "unchecked", className: "Hydrology", notice: null, reasons: ["the hint carries no citation label"] });

	const failure = new LibraryCalls(new StandInHelper({ reply: { ok: false, result: null, error: "Claude is busy." } }));
	assert.deepEqual(await failure.guide("Hydrology", "What is base flow?", "next", []), { shown: "problem", message: "Claude is busy." });
});

test("a guide step brings the full question it was understood as, whether it is a hint, a refusal or unchecked", async () => {
	const understoodAs = "How is base flow measured?";
	const guided = (result: Record<string, unknown>): Promise<GuideView> =>
		new LibraryCalls(new StandInHelper({ reply: { ok: true, result, error: null } })).guide("Hydrology", "How is it measured?", "next", [], undefined, undefined, 1);
	const shapes = [baseFlowHint, { ...baseFlowHint, shown: "refusal", gaps: ["gauges"] }, { ...baseFlowHint, shown: "unchecked", unchecked_because: ["the step has no hint"] }];
	for (const shape of shapes) {
		const { shown } = shape;
		const full = await guided({ ...shape, understood_as: understoodAs });
		assert.deepEqual([full.shown, "understoodAs" in full && full.understoodAs], [shown, understoodAs]);
		const asTyped = await guided({ ...shape, understood_as: null });
		assert.deepEqual([asTyped.shown, "understoodAs" in asTyped], [shown, false]);
	}
});

test("the course map turns the helper's topics and links into what the window shows, and keeps the helper's words when the class is gone", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const topic = { id: "0-0", title: "Watershed basics", first_page: 1, last_page: 2, pages: [{ page: 1, passage: "p-a1" }, { page: 2, passage: null }], pages_cited: 1, questions: 2 };
	const map = {
		class: "Hydrology",
		files: [{ filename: "hydrology-notes.pdf", unit: "page", page_count: 4, topics: [topic] }],
		links: [0, 0, 2],
	};

	const good = calls.courseMap("Hydrology");
	const gone = calls.courseMap("Rivers");
	helper.answer(0, true, map);
	helper.answer(1, false, undefined, "The class Rivers no longer exists. It may have been renamed or deleted.");

	assert.deepEqual(helper.sent[0]?.fields, { op: "map", class: "Hydrology" });
	assert.deepEqual(await good, {
		shown: "map",
		className: "Hydrology",
		files: [
			{
				filename: "hydrology-notes.pdf",
				unit: "page",
				pageCount: 4,
				topics: [{ id: "0-0", title: "Watershed basics", firstPage: 1, lastPage: 2, pages: [{ page: 1, passage: "p-a1" }, { page: 2, passage: null }], pagesCited: 1, questions: 2 }],
			},
		],
		links: [0, 0, 2],
	});
	for (const links of [[0, 0], [0, 1, 2], [1, 0, 2], [-1, 0, 2], [0, 0, 0], [0, 0, 1.5], [0, 0, "2"], [{ from: "0-0", to: "0-0", page: 2 }], undefined]) {
		const wrong = calls.courseMap("Hydrology");
		helper.answer(helper.sent.length - 1, true, { ...map, links });
		assert.deepEqual(await wrong, { shown: "problem", message: unfinished }, JSON.stringify(links));
	}
	assert.deepEqual(await gone, { shown: "problem", message: "The class Rivers no longer exists. It may have been renamed or deleted." });
});

test("Map keeps same-name files distinct through page pictures and both topic quiz calls", async () => {
	const helper = new StandInHelper();
	const library = new LibraryCalls(helper);
	const { page, thumbnails, start, more } = topicCalls(library);
	const file = runoffTopic.file;
	const map = library.courseMap("Hydrology");
	helper.answer(0, true, { class: "Hydrology", files: ["d1", "d2"].map((document_id) => ({ document_id, filename: file, unit: "page", page_count: 12, topics: [] })), links: [] });
	const shown = await map;
	assert.equal(shown.shown, "map");
	assert.deepEqual(shown.files.map((each) => each.documentId), ["d1", "d2"]);
	const documentId = shown.files[1]?.documentId;
	assert.ok(documentId);
	const scope = { ...runoffTopic, documentId };
	const first = thumbnails(page, "Hydrology", file, [9], "d1");
	const second = thumbnails(page, "Hydrology", file, [9], documentId);
	const started = start(page, "Hydrology", scope);
	const next = more(page, "Hydrology", scope);
	assert.deepEqual(helper.sent.slice(1).map((each) => each.fields), [
		{ op: "thumbnails", class: "Hydrology", file, pages: [9], document_id: "d1" },
		{ op: "thumbnails", class: "Hydrology", file, pages: [9], document_id: "d2" },
		{ op: "review-start", class: "Hydrology", file, first_page: 9, last_page: 12, document_id: "d2" },
		{ op: "review-more", class: "Hydrology", file, first_page: 9, last_page: 12, document_id: "d2" },
	]);
	helper.answer(2, true, { thumbnails: [{ page: 9, width: 160, height: 120, data: "AAAA" }] });
	helper.answer(1, true, { thumbnails: [] });
	helper.answer(3, true, { class: "Hydrology", questions: [], total: 0, trouble: null });
	helper.answer(4, true, { class: "Hydrology", question: null, trouble: null });
	assert.deepEqual(await second, {
		shown: "thumbnails",
		className: "Hydrology",
		file,
		documentId: "d2",
		thumbnails: [{ page: 9, width: 160, height: 120, src: "data:image/webp;base64,AAAA" }],
	});
	assert.deepEqual(await first, { shown: "thumbnails", className: "Hydrology", file, documentId: "d1", thumbnails: [] });
	assert.deepEqual(await started, { shown: "started", className: "Hydrology", cards: [], total: 0, trouble: null });
	assert.deepEqual(await next, { shown: "more", className: "Hydrology", card: null, trouble: null });
});

test("an invalid document ID cannot turn a Map request or reply into a filename-only match", async () => {
	const helper = new StandInHelper({ stopped: stoppedWorking });
	const { page, thumbnails, start, more } = topicCalls(new LibraryCalls(helper));
	for (const documentId of [null, 7, "", "   "]) {
		const scope = { ...runoffTopic, documentId };
		await assert.rejects(thumbnails(page, "Hydrology", scope.file, [9], documentId), /needs/);
		await assert.rejects(start(page, "Hydrology", scope), /needs/);
		await assert.rejects(more(page, "Hydrology", scope), /needs/);
		const file = { document_id: documentId, filename: scope.file, unit: "page", page_count: 12, topics: [] };
		const reply = { ok: true, result: { class: "Hydrology", files: [file], links: [] }, error: null };
		assert.deepEqual(await new LibraryCalls(new StandInHelper({ reply })).courseMap("Hydrology"), { shown: "problem", message: unfinished });
	}
	assert.deepEqual(helper.ops(), []);
});

test("page pictures for a topic come back as WebP data the window can draw", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const shown = calls.thumbnails("Hydrology", "hydrology-notes.pdf", [1, 2]);
	helper.answer(0, true, { thumbnails: [{ page: 1, width: 160, height: 120, data: "AAAA" }] });

	assert.deepEqual(helper.sent[0]?.fields, { op: "thumbnails", class: "Hydrology", file: "hydrology-notes.pdf", pages: [1, 2] });
	assert.deepEqual(await shown, {
		shown: "thumbnails",
		className: "Hydrology",
		file: "hydrology-notes.pdf",
		thumbnails: [{ page: 1, width: 160, height: 120, src: "data:image/webp;base64,AAAA" }],
	});
});

test("moving a chat back passes the original number as want only when asked, a whole number only is accepted, and a rename of a file answers with the new filename", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);
	const page = pageCalls(calls, () => Promise.resolve([]), { look: () => ({ choice: "system", shown: "light" }), set: (choice) => ({ choice, shown: "light" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, noImports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
	const move = page[channels.moveConversation];
	assert.ok(move);
	for (const want of [1.5, "1"]) {
		const refused = assert.rejects(move(event, "Geology", 4, "Hydrology", want), /needs/);
		await settled();
		helper.sent[0]?.answer({ reply: { ok: false, result: null, error: "reached the helper" } });
		await refused;
	}
	assert.deepEqual(helper.ops(), []);

	const back = calls.moveConversation("Geology", 4, "Hydrology", 1);
	const plain = calls.moveConversation("Hydrology", 1, "Geology");
	assert.deepEqual(helper.sent.map((each) => each.fields), [
		{ op: "move-conversation", class: "Geology", number: 4, to: "Hydrology", want: 1 },
		{ op: "move-conversation", class: "Hydrology", number: 1, to: "Geology" },
	]);
	helper.answer(0, true, { class: "Hydrology", conversation: 1 });
	helper.answer(1, true, { class: "Geology", conversation: 4 });
	assert.deepEqual(await back, { shown: "moved", className: "Hydrology", conversation: 1 });
	assert.deepEqual(await plain, { shown: "moved", className: "Geology", conversation: 4 });

	const renamed = calls.renameFile("Hydrology", "d1", "week1.pdf");
	helper.answer(2, true, { class: "Hydrology", file: "d1", name: "week1.pdf" });
	assert.deepEqual(await renamed, { shown: "renamed", name: "week1.pdf" });
	const refused = calls.renameFile("Hydrology", "d1", "x.pdf");
	helper.answer(3, false, null, "A file is already called x.pdf.");
	assert.deepEqual(await refused, { shown: "problem", message: "A file is already called x.pdf." });
});

test("a question or a guided step in a class whose files still wait for their turn tells the helper so, and one in another class does not", async () => {
	const helper = new StandInHelper({ stopped: stoppedWorking });
	const imports: KeepingImports = { ...noImports, waitsFor: (className) => className === "Hydrology" };
	const calls = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: (): LookView => ({ choice: "dark", shown: "dark" }), set: (choice: LookChoice): LookView => ({ choice, shown: "dark" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, imports);
	const event: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };
	for (const className of ["Hydrology", "Geology"]) {
		void calls[channels.ask]?.(event, className, "What is base flow?", null, "example");
		void calls[channels.guide]?.(event, className, "What is base flow?", "next", []);
	}
	await settled();
	assert.deepEqual(helper.sent.map(({ fields }) => [fields["op"], fields["class"], fields["files_waiting"]]), [["ask", "Hydrology", true], ["guide", "Hydrology", true], ["ask", "Geology", undefined], ["guide", "Geology", undefined]]);
});

test("asking about picked files (AS-11): the file IDs go to the helper as files, a question with none sends no files field, and a file list that is not text is refused", async () => {
	const helper = new StandInHelper({ stopped: stoppedWorking });
	const from = (url: string): PageEvent => ({ senderFrame: { url }, sender: { isDestroyed: () => false, send: () => undefined } });
	const calls = pageCalls(new LibraryCalls(helper), () => Promise.resolve([]), { look: (): LookView => ({ choice: "dark", shown: "dark" }), set: (choice: LookChoice): LookView => ({ choice, shown: "dark" }), ...noFrame }, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, noSignIn, noQuestions, noImports);
	const ask = calls[channels.ask];
	assert.ok(ask);

	void ask(from("tutor://app/"), "Hydrology", "What is base flow?", null, null, ["d-1c0a"]);
	void ask(from("tutor://app/"), "Hydrology", "sediment loss", 1, "example", ["d-1c0a", "d-9f42"]);
	void ask(from("tutor://app/"), "Hydrology", "What is base flow?", null);
	await settled();
	await assert.rejects(ask(from("tutor://app/"), "Hydrology", "What is base flow?", null, null, [7]), /needs/);

	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[
			{ op: "ask", class: "Hydrology", question: "What is base flow?", conversation: null, files: ["d-1c0a"] },
			{ op: "ask", class: "Hydrology", question: "sediment loss", conversation: 1, mode: "example", files: ["d-1c0a", "d-9f42"] },
			{ op: "ask", class: "Hydrology", question: "What is base flow?", conversation: null },
		],
	);

	const guide = calls[channels.guide];
	assert.ok(guide);
	void guide(from("tutor://app/"), "Hydrology", "What is base flow?", "next", [], ["d-1c0a"]);
	await settled();
	assert.deepEqual(helper.sent.at(-1)?.fields, { op: "guide", class: "Hydrology", question: "What is base flow?", move: "next", turns: [], files: ["d-1c0a"] });
	await assert.rejects(guide(from("tutor://app/"), "Hydrology", "What is base flow?", "next", [], [7]), /needs/);

	void guide(from("tutor://app/"), "Hydrology", "How is it measured?", "next", [], null, 1);
	void guide(from("tutor://app/"), "Hydrology", "How is it measured?", "next", [], ["d-1c0a"], 1);
	await settled();
	const inChat = { op: "guide", class: "Hydrology", question: "How is it measured?", move: "next", turns: [], conversation: 1 };
	assert.deepEqual(helper.sent.slice(-2).map((each) => each.fields), [inChat, { ...inChat, files: ["d-1c0a"] }]);
	await assert.rejects(guide(from("tutor://app/"), "Hydrology", "How is it measured?", "next", [], null, "1"), /needs/, "a text conversation number");
});

type WrongValues = Record<string, readonly unknown[]>;

interface BrokenReplies {
	what: string;
	answer: (result: unknown) => Promise<unknown>;
	good: Record<string, unknown>;
	accepted: Record<string, unknown>;
	problem?: unknown;
	refused: WrongValues;
	dropped?: Record<string, WrongValues>;
}

const missing = undefined;
const notRecord = [null, 7, []];
const notText = [missing, null, 7];
const notTextOrNull = [missing, 7];
const notWhole = [missing, null, "4", 1.5];
const notUnit = [missing, null, "chapter"];
const notList = [missing, null, "none"];
const notFlag = [missing, null, "yes"];
const notPart = [missing, null, "chapter"];
const notDocumentId = [null, 7, "", "   "];
const notBase64 = [missing, null, 7, "not base64!", 'x" onerror="alert(1)'];
const notFraction = [null, "0.5", -0.1, 1.4];

function within(at: string, wrong: WrongValues): WrongValues {
	const nested = (path: string): string => (path === "" ? at : `${at}.${path}`);
	return Object.fromEntries(Object.entries(wrong).map(([paths, values]) => [paths.split(" ").map(nested).join(" "), values]));
}

function changed(whole: unknown, path: string, wrong: unknown): unknown {
	if (path === "") {
		return wrong;
	}
	const [first = "", ...rest] = path.split(".");
	assert.ok(typeof whole === "object" && whole !== null && first in whole, `the good reply has no ${path}`);
	const fields = Object.entries(whole)
		.map(([key, value]: [string, unknown]) => [key, key === first ? changed(value, rest.join("."), wrong) : value] as const)
		.filter(([key, value]) => key !== first || value !== missing);
	return Array.isArray(whole) ? fields.map(([, value]) => value) : Object.fromEntries(fields);
}

function replying(call: (calls: LibraryCalls) => Promise<unknown>, error: string | null = null): BrokenReplies["answer"] {
	return (result) => call(new LibraryCalls(new StandInHelper({ reply: { ok: error === null, result, error } }), () => false));
}

const plainProblem = { shown: "problem", message: unfinished };
const goneWords = "That passage is not in this class; it may have been deleted.";
const place = { file: "groundwater.pptx", unit: "slide", page_or_slide: 4, passage_id: "p-notes", part: "notes" };
const placeRefused = { "file passage_id": notText, unit: notUnit, page_or_slide: notWhole };
const citationRefused = { "": notRecord, number: notWhole, ...placeRefused };
const examplePartRefused = { "": notRecord, text: notText, citations: notList, "citations.0": [null, "1", 1.5] };
const textsRefused = { "": notList, "0": [null, 7] };
const plainBracketsRefused = { "": [null, "none"], "0": [null, "0", 1.5] };
const picture = { mime: "image/webp", width: 1000, height: 1294, data: "UklGRhoAAABXRUJQ", marks: [[0.1, 0.2, 0.8, 0.25]], earlier: true };
const pictureRefused = {
	"": [missing, ...notRecord],
	mime: [missing, "text/html"],
	data: notBase64,
	"width height": notWhole,
	marks: notList,
	"marks.0": [null, 7, [0.1, 0.2, 0.8], [0.1, 0.2, 0.8, 0.25, 0.9]],
	"marks.0.0": [...notFraction, 0.8],
	"marks.0.1": [...notFraction, 0.25],
	"marks.0.2 marks.0.3": notFraction,
};
const exampleStep = { text: "Write 0.5 percent as 0.005.", citations: [1] };
const fullExchange = {
	...baseFlowExchange,
	citations: [{ number: 1, ...place }],
	gaps: ["volcanoes"],
	unchecked_because: ["the answer carries no citation label"],
	plain_brackets: [0],
	picked_files: ["hydrology-notes.pdf"],
	example: { kind: "example", problem: exampleStep, steps: [exampleStep], answer: exampleStep },
};
const exchangeRefused = {
	"question asked_at heading answer": notText,
	understood_as: notTextOrNull,
	state: [missing, null, "ERROR"],
	nothing_matched: notFlag,
	citations: notList,
	...within("citations.0", citationRefused),
	...within("gaps", textsRefused),
	...within("unchecked_because", textsRefused),
	...within("plain_brackets", plainBracketsRefused),
	picked_files: [null, "none"],
	"picked_files.0": [null, 7],
	example: [7, []],
	"example.kind": [missing, null, "poem"],
	"example.steps": notList,
	"example.problem example.answer": [missing],
	...within("example.problem", examplePartRefused),
	...within("example.steps.0", examplePartRefused),
	...within("example.answer", examplePartRefused),
};
const guideRefused = { class: notText, notice: notTextOrNull, understood_as: [7], shown: [missing, null, "poem"] };
const guided = replying((calls) => calls.guide("Hydrology", "What is base flow?", "next", []));
const reviewCard = { id: 3, question: "Which well?", document_id: "d-notes", ...place };
const reviewCardRefused = { id: notWhole, question: notText, ...placeRefused };

const brokenReplies: BrokenReplies[] = [
	{
		what: "list of classes",
		answer: replying((calls) => calls.listClasses()),
		good: listed,
		accepted: { shown: "classes" },
		problem: { shown: "problem", message: "Something went wrong and your classes could not be listed. Quit Fathom and open it again." },
		refused: {
			classes: notList,
			...within("classes.0", { "": notRecord, name: notText, "pair pages_cited": notWhole, files: notList }),
			...within("classes.0.files.0", { "": notRecord, "id filename length first_page": notText, unit: notUnit, page_count: notWhole, added_at: notTextOrNull }),
		},
	},
	{
		what: "new class",
		answer: replying((calls) => calls.addClass("Hydrology")),
		good: { class: "Hydrology", pair: 6, new_library: true, ...listed },
		accepted: { shown: "made" },
		refused: { class: notText, pair: notWhole },
		dropped: { new_library: { new_library: notFlag } },
	},
	{
		what: "finished import",
		answer: replying((calls) => calls.importFiles("Hydrology", ["/a.pdf"], () => undefined)),
		good: { class: "Hydrology", files: [{ file: "/a.pdf", imported: true, message: "Imported a.pdf (4 pages)." }], stopped: true },
		accepted: { shown: "done", stopped: true },
		refused: { class: notText, files: notList, ...within("files.0", { "": notRecord, "file message": notText, imported: notFlag }) },
		dropped: { stopped: { stopped: notFlag } },
	},
	{
		what: "renamed class",
		answer: replying((calls) => calls.renameClass("Hydrology", "Rivers")),
		good: { class: "Rivers" },
		accepted: { shown: "renamed" },
		refused: { class: notText },
	},
	{
		what: "renamed file",
		answer: replying((calls) => calls.renameFile("Hydrology", "d1", "week1.pdf")),
		good: { name: "week1.pdf" },
		accepted: { shown: "renamed" },
		refused: { name: notText },
	},
	{
		what: "renamed chat",
		answer: replying((calls) => calls.renameConversation("Hydrology", 1, "Base flow")),
		good: { name: "Base flow" },
		accepted: { shown: "renamed" },
		refused: { name: notText },
	},
	{
		what: "file opened in Preview",
		answer: replying((calls) => calls.openInPreview("Hydrology", baseFlowPassage, 3)),
		good: {},
		accepted: { shown: "done" },
		refused: {},
	},
	{
		what: "moved chat",
		answer: replying((calls) => calls.moveConversation("Hydrology", 1, "Geology")),
		good: { class: "Geology", conversation: 4 },
		accepted: { shown: "moved" },
		refused: { class: notText, conversation: notWhole },
	},
	{
		what: "page of a file",
		answer: replying((calls) => calls.readPage("Hydrology", "d1", 2)),
		good: { class: "Hydrology", id: "d1", file: "hydrology-notes.pdf", unit: "page", page_or_slide: 2, page_count: 4, text: "Base flow.", picture },
		accepted: { shown: "page" },
		refused: { "class id file text": notText, unit: notUnit, "page_or_slide page_count": notWhole },
		dropped: { picture: within("picture", pictureRefused), "picture.earlier": { "picture.earlier": notFlag } },
	},
	{
		what: "list of chats",
		answer: replying((calls) => calls.listConversations("Hydrology")),
		good: { class: "Hydrology", conversations: [{ number: 1, started_at: "2026-12-17T22:51:40+00:00", questions: 2, first_question: "What is base flow?", title: "Base flow", last_asked_at: "2026-12-17T23:10:00+00:00" }] },
		accepted: { shown: "conversations" },
		refused: {
			class: notText,
			conversations: notList,
			...within("conversations.0", { "": notRecord, "number questions": notWhole, "started_at first_question last_asked_at": notText, title: notTextOrNull }),
		},
	},
	{
		what: "list of asked questions",
		answer: replying((calls) => calls.askedQuestions()),
		good: { questions: [{ class: "Hydrology", conversation: 1, reply: 2, question: "What is base flow?" }] },
		accepted: { shown: "questions" },
		refused: { questions: notList, ...within("questions.0", { "": notRecord, "class question": notText, "conversation reply": notWhole }) },
	},
	{
		what: "list of pages found by Search",
		answer: replying((calls) => calls.findPages("base flow", undefined, [])),
		good: { pages: [{ file: "d-notes", page_or_slide: 2, title: ["The ", "base flow"], snippet: ["of a river"] }] },
		accepted: { shown: "pages" },
		refused: { pages: notList, ...within("pages.0", { "": notRecord, file: notText, page_or_slide: notWhole, ...within("title", textsRefused), ...within("snippet", textsRefused) }) },
	},
	{
		what: "answered question",
		answer: replying((calls) => calls.ask("Hydrology", "What is base flow?", null)),
		good: { class: "Hydrology", conversation: 1, notice: null, ...fullExchange },
		accepted: { shown: "answered" },
		refused: { class: notText, conversation: notWhole, notice: notTextOrNull, ...exchangeRefused },
		dropped: { example: { example: [null] } },
	},
	{
		what: "shown chat",
		answer: replying((calls) => calls.showConversation("Hydrology", 1)),
		good: { class: "Hydrology", conversation: 1, exchanges: [fullExchange] },
		accepted: { shown: "conversation" },
		refused: { class: notText, conversation: notWhole, exchanges: notList, ...within("exchanges.0", { "": notRecord, ...exchangeRefused }) },
		dropped: { "exchanges.0.citations.0.part": { "exchanges.0.citations.0.part": notPart } },
	},
	{
		what: "checked answer",
		answer: replying((calls) => calls.checkAnswer("Hydrology", 1, 2, "2 million")),
		good: { verdict: "not yet", feedback: "Look at step 2 again." },
		accepted: { shown: "checked" },
		refused: { verdict: [missing, null, "maybe"], feedback: notText },
	},
	{
		what: "guide's hint",
		answer: guided,
		good: { ...baseFlowHint, understood_as: "What is base flow?", plain_brackets: [0] },
		accepted: { shown: "hint" },
		refused: {
			...guideRefused,
			"hint question": notText,
			citations: notList,
			...within("citations.0", citationRefused),
			...within("choices", textsRefused),
			...within("plain_brackets", plainBracketsRefused),
		},
	},
	{
		what: "guide's refusal",
		answer: guided,
		good: { class: "Hydrology", notice: null, understood_as: "Why do volcanoes erupt?", shown: "refusal", gaps: ["volcanoes"] },
		accepted: { shown: "refusal" },
		refused: { ...guideRefused, ...within("gaps", textsRefused) },
	},
	{
		what: "guide's unchecked step",
		answer: guided,
		good: { class: "Hydrology", notice: null, understood_as: "What is base flow?", shown: "unchecked", unchecked_because: ["the step has no hint"] },
		accepted: { shown: "unchecked" },
		refused: { ...guideRefused, ...within("unchecked_because", textsRefused) },
	},
	{
		what: "opened source",
		answer: replying((calls) => calls.openSource("Hydrology", baseFlowPassage)),
		good: { class: "Hydrology", passage: baseFlowPassage, document_id: "d-2", file: "groundwater.pptx", unit: "slide", page_or_slide: 2, page_count: 4, words_only: true, part: "notes", before: "Rivers. ", marked: "Base flow.", after: " Rain.", picture },
		accepted: { shown: "source" },
		refused: { "class passage file before marked after": notText, document_id: notDocumentId, unit: notUnit, "page_or_slide page_count": notWhole },
		dropped: { words_only: { words_only: notFlag }, part: { part: notPart }, picture: within("picture", pictureRefused), "picture.earlier": { "picture.earlier": notFlag } },
	},
	{
		what: "missing source",
		answer: replying((calls) => calls.openSource("Hydrology", baseFlowPassage), goneWords),
		good: { class: "Hydrology", passage: baseFlowPassage, missing: true },
		accepted: { shown: "missing" },
		problem: { shown: "problem", message: goneWords },
		refused: { "class passage": notText, missing: notFlag },
	},
	{
		what: "picture of a page",
		answer: replying((calls) => calls.pagePicture("Hydrology", baseFlowPassage, 4)),
		good: { picture },
		accepted: { shown: "picture" },
		refused: within("picture", pictureRefused),
	},
	{
		what: "course map",
		answer: replying((calls) => calls.courseMap("Hydrology")),
		good: {
			class: "Hydrology",
			files: [
				{
					filename: "hydrology-notes.pdf",
					document_id: "d1",
					unit: "page",
					page_count: 4,
					topics: [{ id: "0-0", title: "Watershed basics", first_page: 1, last_page: 2, pages: [{ page: 1, passage: "p-a1" }], pages_cited: 1, questions: 2 }],
				},
			],
			links: [0, 0, 2],
		},
		accepted: { shown: "map" },
		refused: {
			class: notText,
			"files links": notList,
			...within("files.0", { "": notRecord, filename: notText, document_id: notDocumentId, unit: notUnit, page_count: notWhole, topics: notList }),
			...within("files.0.topics.0", { "": notRecord, "id title": notText, "first_page last_page pages_cited questions": notWhole, pages: notList }),
			...within("files.0.topics.0.pages.0", { "": notRecord, page: notWhole, passage: notTextOrNull }),
			"links.0 links.1": [null, "0", 0.5, -1, 1],
			"links.2": [missing, null, "2", 1.5, 0],
		},
	},
	{
		what: "set of page thumbnails",
		answer: replying((calls) => calls.thumbnails("Hydrology", "hydrology-notes.pdf", [1])),
		good: { thumbnails: [{ page: 1, width: 160, height: 120, data: "AAAA" }] },
		accepted: { shown: "thumbnails" },
		refused: { thumbnails: notList, ...within("thumbnails.0", { "": notRecord, "page width height": notWhole, data: notBase64 }) },
	},
	{
		what: "Review overview",
		answer: replying((calls) => calls.reviewOverview()),
		good: {
			classes: [
				{
					name: "Hydrology",
					due: 2,
					minutes: 2,
					total: 6,
					total_minutes: 5,
					daily: 6,
					week: [{ date: "2026-12-18", label: "Fri", count: 2 }],
					next: { date: "2026-12-19", label: "tomorrow", count: 1 },
					minutes_for: [0, 1, 2],
					topics: [{ document_id: "d-notes", file: "hydrology-notes.pdf", pages: 4, questions: 3, strength: 2, due: 1, left: 2, week: [1, 0], next: { date: "2026-12-19", label: "tomorrow", count: 1 } }],
				},
				{ name: "Rivers", due: 0, minutes: 0, total: 0, total_minutes: 0, daily: 6, week: [], next: null, minutes_for: [], topics: [] },
			],
		},
		accepted: { shown: "overview" },
		refused: {
			classes: notList,
			...within("classes.0", { "": notRecord, name: notText, "due minutes total total_minutes daily": notWhole, "week topics minutes_for": notList, "minutes_for.0": [null, "1", 1.5], next: [missing, 7, []] }),
			...within("classes.0.week.0", { "": notRecord, "date label": notText, count: notWhole }),
			...within("classes.0.next", { "date label": notText, count: notWhole }),
			...within("classes.0.topics.0", { "": notRecord, document_id: [missing, ...notDocumentId], file: notText, "pages questions strength due left": notWhole, week: notList, "week.0": [null, "1", 1.5], next: [missing, 7, []] }),
			...within("classes.0.topics.0.next", { "date label": notText, count: notWhole }),
		},
	},
	{
		what: "started Review",
		answer: replying((calls) => calls.startReview("Hydrology", null)),
		good: { class: "Hydrology", questions: [reviewCard], total: 6, trouble: null, again: true },
		accepted: { shown: "started" },
		refused: { class: notText, questions: notList, total: notWhole, trouble: notTextOrNull, ...within("questions.0", { "": notRecord, ...reviewCardRefused }) },
		dropped: { again: { again: notFlag } },
	},
	{
		what: "next Review question",
		answer: replying((calls) => calls.moreReview("Hydrology", null)),
		good: { class: "Hydrology", question: reviewCard, trouble: null, again: true },
		accepted: { shown: "more" },
		refused: { class: notText, question: [missing, 7, []], trouble: notTextOrNull, ...within("question", reviewCardRefused) },
		dropped: { again: { again: notFlag }, "question.part": { "question.part": notPart }, "question.document_id": { "question.document_id": notText } },
	},
	{
		what: "Review result",
		answer: replying((calls) => calls.checkReview("Hydrology", 3, "slow part", baseFlowPassage)),
		good: { class: "Hydrology", question: 3, outcome: "remembered", quote: "The Edrin well.", ...place, days: 1 },
		accepted: { shown: "result" },
		refused: { "class quote": notText, "question days": notWhole, outcome: [missing, null, "maybe"], ...placeRefused },
		dropped: { part: { part: notPart } },
	},
	{
		what: "question added to Review",
		answer: replying((calls) => calls.addReview("Hydrology", baseFlowPassage)),
		good: { class: "Hydrology", added: true },
		accepted: { shown: "added" },
		refused: { class: notText, added: notFlag },
	},
	{
		what: "status",
		answer: replying((calls) => calls.status()),
		good: { search_problem: "No search.", second_library: "Two libraries.", claude: { state: "ready", email: "you@example.com", plan: "max", address: "claude.school.example" } },
		accepted: { shown: "problem", message: "No search. Two libraries." },
		problem: { shown: "ready", claude: { state: "unknown" } },
		refused: {},
		dropped: {
			search_problem: { search_problem: notText },
			second_library: { second_library: notText },
			claude: { claude: [7, []], "claude.state": [missing, null, "logged-in"] },
			"claude.email": { "claude.email": notText },
			"claude.plan": { "claude.plan": notText },
			"claude.address": { "claude.address": notText },
		},
	},
];

async function stepPassedOn(progress: unknown): Promise<unknown> {
	const helper = new StandInHelper();
	const steps: ImportStep[] = [];
	void new LibraryCalls(helper).importFiles("Hydrology", ["/a.pdf"], (step) => steps.push(step));
	await settled();
	assert.ok(typeof progress === "object");
	helper.sent[0]?.progress({ ...progress });
	return steps[0];
}

async function stagePassedOn(progress: unknown): Promise<unknown> {
	const helper = new StandInHelper();
	const stages: AskStage[] = [];
	void new LibraryCalls(helper).ask("Hydrology", "What is base flow?", null, (stage) => stages.push(stage));
	await settled();
	assert.ok(typeof progress === "object");
	helper.sent[0]?.progress({ ...progress });
	return stages[0];
}

const notStep = [missing, null, "paused"];

const brokenProgress: BrokenReplies[] = [
	{
		what: "started import step",
		answer: stepPassedOn,
		good: { step: "started", file: "/a.pdf" },
		accepted: { step: "started" },
		refused: { step: notStep, file: notText },
	},
	{
		what: "reading import step",
		answer: stepPassedOn,
		good: { step: "read", file: "/a.pdf", unit: "page", number: 1, of: 4 },
		accepted: { step: "read" },
		refused: { step: notStep, file: notText, unit: notUnit, "number of": notWhole },
	},
	{
		what: "finished import step",
		answer: stepPassedOn,
		good: { step: "finished", file: "/a.pdf", imported: true, message: "Imported a.pdf.", length: "4 pages", partly_read: "d-77e1" },
		accepted: { step: "finished" },
		refused: { step: notStep, "file message": notText, imported: notFlag, length: notTextOrNull },
		dropped: { partly_read: { partly_read: [...notText, true] } },
	},
	{
		what: "searching stage",
		answer: stagePassedOn,
		good: { step: "ask", stage: "searching", citations: null },
		accepted: { stage: "searching" },
		refused: { step: notStep, stage: [missing, null, "daydreaming"] },
	},
	{
		what: "checking stage",
		answer: stagePassedOn,
		good: { step: "ask", stage: "checking", citations: 2 },
		accepted: { stage: "checking", citations: 2 },
		refused: { step: notStep, stage: [missing, null, "daydreaming"], citations: [missing, "two", 1.5] },
	},
	{
		what: "checking stage before its citations are counted",
		answer: stagePassedOn,
		good: { step: "ask", stage: "checking", citations: null },
		accepted: { stage: "checking", citations: null },
		refused: { citations: [missing, "two", 1.5] },
	},
];

function fieldTest({ what, answer, good, accepted, refused, dropped = {} }: BrokenReplies, problem: unknown): void {
	test(`a broken reply, one field at a time: ${what}`, async () => {
		const shown = await answer(good);
		assert.partialDeepStrictEqual(shown, accepted, "the good reply is accepted");
		const check = async (wrongValues: WrongValues, expected: unknown): Promise<void> => {
			for (const [paths, values] of Object.entries(wrongValues)) {
				for (const path of paths.split(" ")) {
					for (const wrong of values) {
						assert.deepEqual(await answer(changed(good, path, wrong)), expected, `${path || "the whole reply"} as ${wrong === missing ? "missing" : JSON.stringify(wrong)}`);
					}
				}
			}
		};
		await check(refused, problem);
		for (const [gone, wrongValues] of Object.entries(dropped)) {
			const without = await answer(changed(good, gone, missing));
			assert.partialDeepStrictEqual(without, "shown" in accepted ? { shown: accepted["shown"] } : accepted, `still accepted without ${gone}`);
			assert.notDeepEqual(without, shown, `${gone} is shown when it is right`);
			await check(wrongValues, without);
		}
	});
}

for (const each of brokenReplies) {
	fieldTest({ ...each, refused: { "": notRecord, ...each.refused } }, each.problem ?? plainProblem);
}

for (const each of brokenProgress) {
	fieldTest(each, undefined);
}

test("a complete reply the helper marks as failed, without saying why, is still a problem", async () => {
	const calls = new LibraryCalls(new StandInHelper({ reply: { ok: false, result: { conversation: 1, class: "Hydrology", notice: null, ...fullExchange, exchanges: [], passage: baseFlowPassage, missing: true, ...listed }, error: null } }), () => false);

	assert.deepEqual(await calls.ask("Hydrology", "What is base flow?", null), plainProblem);
	assert.deepEqual(await calls.showConversation("Hydrology", 1), plainProblem);
	assert.deepEqual(await calls.openSource("Hydrology", baseFlowPassage), plainProblem);
	assert.equal((await calls.listClasses()).shown, "problem");
});
