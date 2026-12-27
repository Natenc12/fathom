import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, mock, test } from "node:test";
import { runInNewContext } from "node:vm";
import { scratchFolder } from "../checks/scratch.ts";
import { Helper, LibraryCalls, type Outcome } from "./main-helper.ts";
import { pageCalls } from "./main-page.ts";
import type { AskStage, ImportStep, TutorBridge } from "./preload-bridge.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const python = path.join(repositoryRoot, ".venv", "bin", "python");

const baseFlow = "The base flow of a river is the part of its flow fed by groundwater.";
const nothingToSearchWith = "This answer used keyword search only, because the search model is not installed.";
const fromAPicture = /^data:image\/webp;base64,./;

const called = new Set<string>();
const requested = new Set<string>();
const succeeded = new Set<string>();
const lookedFor = new Set<string>();
const found = new Set<string>();
const stops: string[] = [];
let helper: Helper | undefined;
let calls: LibraryCalls;

after(async () => {
	mock.timers.reset();
	await helper?.stop();
});

const folder = scratchFolder({ after }, "real-helper-");

function watched<Value>(place: string, value: Value): Value {
	if (typeof value !== "object" || value === null) {
		return value;
	}
	return new Proxy(value, {
		get: (target, name) => {
			const field: unknown = Reflect.get(target, name);
			if (typeof name !== "string") {
				return field;
			}
			if (Array.isArray(target)) {
				return /^\d+$/.test(name) ? watched(place, field) : field;
			}
			const here = `${place}.${name}`;
			lookedFor.add(here);
			if (name in target) {
				found.add(here);
			}
			return watched(here, field);
		},
	});
}

function tooLate(op: string): Promise<never> {
	return new Promise((_, reject) => {
		AbortSignal.timeout(30_000).addEventListener("abort", () => {
			reject(new Error(`The helper did not answer "${op}" in 30 seconds.`));
		});
	});
}

function watchedHelper(real: Helper): Pick<Helper, "request"> {
	return {
		request: async (fields, onProgress, onSent): Promise<Outcome> => {
			const op = String(fields["op"]);
			requested.add(op);
			const outcome = await Promise.race([
				real.request(fields, (progress) => onProgress?.(watched(`${op} progress`, progress)), onSent),
				tooLate(op),
			]);
			if (!("reply" in outcome)) {
				return outcome;
			}
			if (outcome.reply.ok) {
				succeeded.add(op);
			}
			return { reply: { ...outcome.reply, result: watched(op, outcome.reply.result) } };
		},
	};
}

function recorded(library: LibraryCalls): LibraryCalls {
	return new Proxy(library, {
		get: (target, name) => {
			const member: unknown = Reflect.get(target, name);
			if (typeof member !== "function" || typeof name !== "string") {
				return member;
			}
			called.add(name);
			return member.bind(target) as unknown;
		},
	});
}

function as<View extends { shown: string }, Shown extends View["shown"]>(view: View, shown: Shown): Extract<View, { shown: Shown }> {
	assert.equal(view.shown, shown, JSON.stringify(view));
	return view as Extract<View, { shown: Shown }>;
}

function present<Value>(value: Value | undefined): Value {
	assert.ok(value !== undefined);
	return value;
}

const course = (name: string): string => path.join(folder, name);

before(() => {
	assert.ok(existsSync(python), "These tests run the library helper itself. Run `uv sync --extra dev` first.");
	execFileSync(python, [path.join(repositoryRoot, "tests", "course_files.py"), folder]);
	helper = new Helper(
		{
			command: python,
			args: ["-m", "gct.library.helper"],
			cwd: repositoryRoot,
			env: { ...process.env, GCT_PROVIDERS: "standin", GCT_LIBRARY: course("library.sqlite3"), GCT_MODEL_DIR: course("no-models"), PYTHONDONTWRITEBYTECODE: "1" },
		},
		(message) => stops.push(message),
	);
	mock.timers.enable({ apis: ["setTimeout"] });
	calls = recorded(new LibraryCalls(watchedHelper(helper), () => true));
});

async function fileId(className: string, filename = "notes.pdf"): Promise<string> {
	const { classes } = as(await calls.listClasses(), "classes");
	return present(classes.find((each) => each.name === className)?.files.find((each) => each.filename === filename)).id;
}

async function passageOnPageOne(): Promise<string> {
	const { files } = as(await calls.courseMap("Hydrology"), "map");
	return present(files[0]?.topics[0]?.pages[0]?.passage ?? undefined);
}

test("real helper: before there is a library, the class list is empty for someone new, and the state of search and Claude arrives in words", async () => {
	assert.deepEqual(await calls.listClasses(), { shown: "classes", classes: [] });
	const status = await calls.status();
	assert.match(as(status, "problem").message, /^Fathom cannot search your files by meaning yet/);
	assert.deepEqual(status.claude, { state: "unused" });
	const shown: string[] = [];
	const told: string[] = [];
	await calls.showLibrary((file) => shown.push(file), (message) => told.push(message));
	assert.deepEqual([shown.length, told.length], [0, 1]);
	assert.equal(await calls.libraryFile(60_000), undefined, "there is no file before the first class");
});

test("real helper: classes are made and course files imported page by page, then listed with their lengths and the shape each class keeps", async () => {
	assert.equal(as(await calls.addClass("Hydrology"), "made").pair, 0);
	const made = as(await calls.addClass("History"), "made");
	assert.deepEqual([made.name, made.pair, as(made.classes, "classes").classes.length], ["History", 1, 2]);
	assert.match(as(await calls.addClass("History"), "problem").message, /already/);

	const file = course("notes.pdf");
	const steps: ImportStep[] = [];
	const imported = await calls.importFiles("Hydrology", [file, course("absent.pdf")], (step) => steps.push(step));
	const { files, ...rest } = as(imported, "done");
	assert.deepEqual(rest, { shown: "done", className: "Hydrology", stopped: false });
	assert.deepEqual(files.map((each) => each.imported), [true, false]);
	assert.deepEqual(steps.filter((step) => step.file === file), [
		{ step: "started", file },
		...[1, 2, 3, 4].map((number) => ({ step: "read", file, unit: "page", number, of: 4 })),
		{ step: "ready", file, percent: 50 },
		{ step: "finished", file, imported: true, message: "Added notes.pdf (4 pages).", length: "4 pages", added: await fileId("Hydrology") },
	]);
	assert.equal(steps.filter((step) => step.step === "finished").length, 2);
	let last: ImportStep | undefined;
	as(await calls.importFiles("Hydrology", [course("rivers.pdf")], (step) => {
		last = step;
	}), "done");
	assert.deepEqual([last?.step, last?.step === "finished" && last.partlyRead], ["finished", await fileId("Hydrology", "rivers.pdf")]);
	as(await calls.importFiles("History", [course("slides.pptx")], () => undefined), "done");

	const { classes } = as(await calls.listClasses(), "classes");
	const hydrology = present(classes.find((each) => each.name === "Hydrology"));
	const [notes] = hydrology.files;
	assert.deepEqual(
		{ ...notes, id: "", addedAt: "" },
		{ id: "", filename: "notes.pdf", length: "4 pages", unit: "page", pageCount: 4, addedAt: "", firstPage: baseFlow },
	);
	assert.ok(!Number.isNaN(Date.parse(notes?.addedAt ?? "")));
	assert.deepEqual(classes.find((each) => each.name === "History")?.files.map((each) => [each.length, each.unit]), [["1 slide", "slide"]]);
});

test("real helper: a file whose name another file in the class has gets a number, and says which file had the name", async () => {
	as(await calls.addClass("Rivers"), "made");
	mkdirSync(course("new"));
	copyFileSync(course("rivers.pdf"), course("new/notes.pdf"));
	const ends: Extract<ImportStep, { step: "finished" }>[] = [];
	as(await calls.importFiles("Rivers", [course("notes.pdf"), course("new/notes.pdf")], (step) => {
		if (step.step === "finished") {
			ends.push(step);
		}
	}), "done");
	assert.deepEqual(ends.map((each) => [each.added, each.nameTakenBy]), [[await fileId("Rivers"), undefined], [await fileId("Rivers", "notes (2).pdf"), await fileId("Rivers")]]);
	as(await calls.deleteClass("Rivers"), "done");
});

function busyWindow(library: LibraryCalls): TutorBridge {
	const listeners: [string, (event: unknown, ...values: unknown[]) => void][] = [];
	const sent: [string, unknown[]][] = [];
	const sender = { isDestroyed: () => false, send: (channel: string, ...values: unknown[]) => void sent.push([channel, values]) };
	const catchUp = (): void => {
		for (const [channel, values] of sent.splice(0)) {
			for (const [, listener] of listeners.filter(([on]) => on === channel)) {
				listener({}, ...values);
			}
		}
	};
	const nothing = { begin: () => ({ step: () => undefined, ended: () => undefined }), waiting: () => undefined, refused: () => undefined, classGone: () => undefined, stopping: () => () => undefined, libraryStarted: () => undefined, closing: () => undefined, waitsFor: () => false, left: () => Promise.resolve(null) };
	const questions = { keep: () => undefined, unanswered: () => Promise.resolve(null), keepDrafts: () => Promise.resolve(), drafts: () => ({}), saveDrafts: () => undefined, classGone: () => undefined, wordsGone: () => undefined, heldWords: () => Promise.resolve({}), classRenaming: () => () => undefined, chatLeaving: () => () => undefined, chatMade: () => undefined, fileGone: () => undefined, libraryStarted: () => undefined };
	const appearance = { look: () => ({ choice: "system", shown: "light" }) as const, set: () => ({ choice: "system", shown: "light" }) as const, frame: () => ({ sidebar: 264, panel: 360 }), setFrame: () => undefined };
	const signIn = { start: () => Promise.resolve("cancelled" as const), again: () => Promise.resolve(), cancel: () => Promise.resolve() };
	const page = pageCalls(library, () => Promise.resolve([]), appearance, { start: () => Promise.resolve(), stop: () => Promise.resolve() }, signIn, questions, nothing);
	let exposed: TutorBridge | undefined;
	const electron = {
		contextBridge: {
			exposeInMainWorld: (_name: string, bridge: TutorBridge) => {
				exposed = bridge;
			},
		},
		ipcRenderer: {
			invoke: (channel: string, ...values: unknown[]) => present(page[channel])({ senderFrame: { url: "tutor://app/" }, sender }, ...values).finally(() => setImmediate(catchUp)),
			on: (channel: string, listener: (event: unknown, ...values: unknown[]) => void) => {
				listeners.push([channel, listener]);
			},
		},
		webUtils: { getPathForFile: () => "" },
	};
	runInNewContext(stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, "preload.ts"), "utf8")), { require: () => electron });
	return present(exposed);
}

test("real helper: a window busy drawing hears how every file ended before it hears that the import ended", async () => {
	as(await calls.addClass("Damaged"), "made");
	const damaged = ["damaged.pdf", "damaged-too.pdf"].map(course);
	for (const file of damaged) {
		writeFileSync(file, "not a PDF");
	}
	const window = busyWindow(calls);
	const heard: string[] = [];
	window.onImportProgress((step) => {
		if (step.step === "finished") {
			heard.push(`${path.basename(step.file)} ${step.imported ? "added" : "refused"} in ${String(step.batch)}`);
		}
	});
	const ended = as(await window.importFiles("Damaged", [course("notes.pdf"), ...damaged], 5).finally(() => heard.push("ended")), "done");
	assert.deepEqual(await calls.deleteClass("Damaged"), { shown: "done" });
	assert.deepEqual(ended.files.map((each) => each.imported), [true, false, false]);
	assert.deepEqual(heard, ["notes.pdf added in 5", "damaged.pdf refused in 5", "damaged-too.pdf refused in 5", "ended"]);
	await assert.rejects(window.importFiles("Damaged", "notes.pdf" as unknown as string[], 6));
});

test("real helper: an import stops when asked to, and says which files were left out", async () => {
	as(await calls.addClass("Spare"), "made");
	const chosen = ["notes.pdf", "rivers.pdf", "slides.pptx"].map(course);
	const importing = calls.importFiles("Spare", chosen, () => undefined);
	await Promise.resolve();
	await calls.stopImport();
	const imported = as(await importing, "done");
	assert.deepEqual(await calls.deleteClass("Spare"), { shown: "done" });
	assert.equal(imported.stopped, true);
	assert.deepEqual([imported.files.map((each) => each.file), imported.files.at(-1)?.imported], [chosen, false]);
});

test("real helper: a file of the lot being read can be deleted before the rest are in, and it stays out", async () => {
	as(await calls.addClass("Lot"), "made");
	const ended: string[] = [];
	let deleting: Promise<unknown> = Promise.resolve();
	const importing = calls.importFiles("Lot", [course("notes.pdf"), course("rivers.pdf")], (step) => {
		if (step.step === "finished" && ended.push(step.file) === 1) {
			deleting = fileId("Lot").then((id) => calls.deleteFile("Lot", id)).then((view) => {
				assert.deepEqual(view, { shown: "done" });
			});
		}
	});
	as(await importing, "done");
	await deleting;
	assert.equal(ended.length, 2);
	const { classes } = as(await calls.listClasses(), "classes");
	assert.deepEqual(present(classes.find((each) => each.name === "Lot")).files.map((each) => each.filename), ["rivers.pdf"]);
	assert.deepEqual(await calls.deleteClass("Lot"), { shown: "done" });
});

function manyChanges(className: string): Promise<unknown>[] {
	const names = [...Array.from({ length: 100 }, (_, index) => `${className} ${String(index)}`), className];
	return [calls.addClass(`${className} 0`), ...names.slice(1).map((name, index) => calls.renameClass(names[index] ?? "", name))];
}

test("real helper: a question still waiting behind a change is stopped when asked to, and nothing is saved", async () => {
	const waitsBehind = manyChanges("Stopped");
	const asking = calls.ask("Stopped", "What is base flow?", null);
	await calls.stopAsk();
	as(await asking, "cancelled");
	await Promise.all(waitsBehind);
	assert.deepEqual(as(await calls.listConversations("Stopped"), "conversations").conversations, []);
	assert.deepEqual(await calls.deleteClass("Stopped"), { shown: "done" });
});

test("real helper: an answer arrives with its stages, its citation, the file picked for it and, for a follow-up, how it was understood, and comes back the same from the saved chat", async () => {
	const stages: AskStage[] = [];
	const first = as(await calls.ask("Hydrology", "What is base flow of a river?", null, (stage) => stages.push(stage), undefined, [await fileId("Hydrology")]), "answered");
	assert.deepEqual(stages, [{ stage: "searching" }, { stage: "writing" }, { stage: "checking", citations: 1 }]);
	assert.deepEqual([first.className, first.conversation, first.notice], ["Hydrology", 1, nothingToSearchWith]);
	assert.deepEqual([first.reply.state, first.reply.answer, first.reply.pickedFiles], ["GROUNDED", `${baseFlow} [1]`, ["notes.pdf"]]);
	assert.deepEqual(first.reply.citations, [{ number: 1, passageId: await passageOnPageOne(), file: "notes.pdf", unit: "page", pageOrSlide: 1 }]);

	const second = as(await calls.ask("Hydrology", "How is it fed?", first.conversation), "answered");
	assert.deepEqual([second.conversation, second.reply.understoodAs], [1, "How is base flow of a river fed?"]);

	const { replies } = as(await calls.showConversation("Hydrology", 1), "conversation");
	const toTheSecond = (at: string): string => at.replace(/\.\d+/, "");
	assert.deepEqual(replies, [first.reply, second.reply].map((reply) => ({ ...reply, askedAt: toTheSecond(reply.askedAt) })));
	const { conversations } = as(await calls.listConversations("Hydrology"), "conversations");
	assert.deepEqual(conversations.map(({ number, questions, firstQuestion, title }) => ({ number, questions, firstQuestion, title })), [{ number: 1, questions: 2, firstQuestion: "What is base flow of a river?", title: null }]);
	const { questions } = as(await calls.askedQuestions(), "questions");
	assert.deepEqual(questions, [
		{ className: "Hydrology", conversation: 1, reply: 1, question: "What is base flow of a river?" },
		{ className: "Hydrology", conversation: 1, reply: 2, question: "How is it fed?" },
	]);
});

test("real helper: an answer the library could not save is saved once when it is asked to, as it was shown, and one that is not kept says so", async () => {
	const library = new DatabaseSync(course("library.sqlite3"));
	library.exec("BEGIN IMMEDIATE");
	const asked = as(await calls.ask("Hydrology", "What is base flow of a river?", null, ({ stage }) => {
		if (stage === "checking") {
			library.exec("CREATE TRIGGER full BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'full'); END");
			library.exec("COMMIT");
		}
	}), "unsaved");
	assert.match(asked.message, /not saved/);
	library.exec("DROP TRIGGER full");
	library.close();
	const kept = present(asked.kept);
	const saved = as(await calls.saveAnswer("Hydrology", null, kept), "saved");
	assert.equal(saved.className, "Hydrology");
	const { replies } = as(await calls.showConversation("Hydrology", saved.conversation), "conversation");
	assert.deepEqual(replies, [{ ...asked.reply, askedAt: asked.reply.askedAt.replace(/\.\d+/, "") }]);
	const again = as(await calls.saveAnswer("Hydrology", saved.conversation, kept), "gone");
	assert.equal(again.what, "answer");
	assert.match(again.message, /Ask again/);
	assert.deepEqual(await calls.deleteConversation("Hydrology", saved.conversation), { shown: "done" });
});

test("real helper: the pages that hold a word still being typed come back with their file and page, the open class first, and other words find none", async () => {
	const { pages } = as(await calls.findPages("base fl", "Hydrology", []), "pages");
	const [page] = pages;
	assert.deepEqual([page?.fileId, page?.page], [await fileId("Hydrology"), 1]);
	const words = [...(page?.title ?? []), ...(page?.snippet ?? [])];
	assert.equal(words.join(""), baseFlow);
	assert.ok(words.includes("base") && words.includes("flow"), "the words found are pieces of their own");
	assert.deepEqual(as(await calls.findPages("asdf", undefined, []), "pages").pages, []);
	assert.deepEqual(as(await calls.findPages("base fl", "Hydrology", pages.map(({ fileId }) => fileId)), "pages").pages, []);
});

test("real helper: a refusal, a bracketed number that is no citation and a citation of speaker notes each reach the window as what they are", async () => {
	const { reply: refusal } = as(await calls.ask("Hydrology", "Who won the 1998 election?", null), "answered");
	assert.deepEqual([refusal.state, refusal.nothingMatched, refusal.citations, refusal.gaps.length], ["REFUSAL", true, [], 1]);
	const { reply: elsewhere } = as(await calls.ask("Hydrology", "What is base flow of a river?", null, undefined, undefined, [await fileId("Hydrology", "rivers.pdf")]), "answered");
	assert.deepEqual([elsewhere.state, elsewhere.pickedFiles], ["REFUSAL", ["rivers.pdf"]]);
	const { reply: plain } = as(await calls.ask("Hydrology", "What slows the recharge above an aquifer?", null), "answered");
	assert.deepEqual([plain.answer, plain.plainBrackets], ["As item [2] in the list says, clay above an aquifer slows the recharge. [1]", [0]]);
	const { reply: spoken } = as(await calls.ask("History", "What did amberwool traders pay before every winter voyage?", null), "answered");
	assert.deepEqual(spoken.citations.map(({ file, unit, pageOrSlide, part }) => ({ file, unit, pageOrSlide, part })), [{ file: "slides.pptx", unit: "slide", pageOrSlide: 1, part: "notes" }]);
});

test("real helper: a worked example keeps its cited parts, a practice problem cites nothing, and an answer to one is checked", async () => {
	const topic = "Kell reservoir storage lose each year";
	const before = as(await calls.ask("Hydrology", "What is base flow of a river?", null), "answered");
	const example = as(await calls.ask("Hydrology", topic, before.conversation, undefined, "example"), "answered");
	assert.deepEqual([example.reply.example?.kind, example.reply.example?.steps], ["example", [{ text: "Multiply 8 million by 0.02.", citations: [1] }]]);
	const practice = as(await calls.ask("Hydrology", topic, null, undefined, "practice"), "answered");
	assert.deepEqual([practice.reply.state, practice.reply.example?.kind, practice.reply.example?.answer.citations, practice.reply.citations], ["MADE_UP", "practice", [], []]);
	const elsewhere = as(await calls.ask("Hydrology", topic, null, undefined, "example", [await fileId("Hydrology", "rivers.pdf")]), "answered");
	assert.equal(elsewhere.reply.state, "REFUSAL");
	assert.match(as(await calls.checkAnswer("Hydrology", example.conversation, 1, "0.16"), "problem").message, /not a worked example/);
	assert.deepEqual(await calls.checkAnswer("Hydrology", example.conversation, 2, "0.16"), { shown: "checked", verdict: "correct", feedback: "" });
	const wrong = as(await calls.checkAnswer("Hydrology", example.conversation, 2, "7"), "checked");
	assert.equal(wrong.verdict, "not yet");
	assert.notEqual(wrong.feedback, "");

	const waitsBehind = manyChanges("Tried");
	const checking = calls.checkAnswer("Hydrology", example.conversation, 2, "7");
	await calls.stopCheckAnswer("Hydrology", example.conversation, 2);
	as(await checking, "cancelled");
	await Promise.all(waitsBehind);
	assert.deepEqual(await calls.deleteClass("Tried"), { shown: "done" });
});

test("real helper: Guide me gives a cited hint with choices, goes on from an earlier step, a picked file and the chat it is in, and refuses what the files do not cover", async () => {
	const step = as(await calls.guide("Hydrology", "What feeds the base flow of a river?", "next", []), "hint");
	assert.deepEqual([step.citations.map((each) => each.pageOrSlide), step.choices[0], step.understoodAs], [[1], baseFlow, undefined]);
	const stages: AskStage[] = [];
	const earlier = [{ hint: step.hint, question: step.question, said: step.choices[1] ?? null }];
	const inChat = as(await calls.guide("Hydrology", "How is it fed?", "hint", earlier, (stage) => stages.push(stage), [await fileId("Hydrology")], 1), "hint");
	assert.match(inChat.understoodAs ?? "", /base flow of a river/);
	assert.ok(stages.some(({ stage }) => stage === "writing"));
	as(await calls.guide("Hydrology", "What feeds the base flow of a river?", "next", [], undefined, [await fileId("Hydrology", "rivers.pdf")]), "refusal");
	assert.equal(as(await calls.guide("Hydrology", "Who won the 1998 election?", "next", []), "refusal").gaps.length, 1);
});

test("real helper: a citation opens its page with the cited words, the marked picture and the pages around it, and a passage that is gone says so", async () => {
	const passageId = await passageOnPageOne();
	const documentId = await fileId("Hydrology");
	const { picture, ...source } = as(await calls.openSource("Hydrology", passageId), "source");
	assert.deepEqual(source, { shown: "source", className: "Hydrology", passageId, documentId, file: "notes.pdf", unit: "page", pageOrSlide: 1, pageCount: 4, before: "", marked: baseFlow, after: "" });
	assert.match(picture?.src ?? "", fromAPicture);
	assert.equal(picture?.marks.length, 1);
	assert.deepEqual(await calls.openSource("Hydrology", passageId, true), { ...source, picture: null, wordsOnly: true });
	const pageTwo = as(await calls.pagePicture("Hydrology", passageId, 2), "picture").picture.src;
	assert.match(pageTwo, fromAPicture);
	assert.notEqual(pageTwo, picture.src);
	assert.deepEqual(as(await calls.openSource("Hydrology", "gone"), "missing").passageId, "gone");
	assert.match(as(await calls.openInPreview("Hydrology", "gone", 1), "problem").message, /not in this class/);
	const { picture: read, ...page } = as(await calls.readPage("Hydrology", documentId, 1), "page");
	assert.deepEqual([read?.src, read?.marks], [picture.src, []]);
	assert.deepEqual(page, { shown: "page", className: "Hydrology", id: documentId, file: "notes.pdf", unit: "page", pageOrSlide: 1, pageCount: 4, text: baseFlow });
	const { thumbnails } = as(await calls.thumbnails("Hydrology", "notes.pdf", [1, 2], documentId), "thumbnails");
	assert.deepEqual(thumbnails.map((each) => [each.page, fromAPicture.test(each.src)]), [[1, true], [2, true]]);
	assert.equal(as(await calls.thumbnails("Hydrology", "an earlier name.pdf", [1], documentId), "thumbnails").thumbnails.length, 1);

	const { reply: spoken } = as(await calls.ask("History", "What did amberwool traders pay before every winter voyage?", null), "answered");
	const notes = as(await calls.openSource("History", present(spoken.citations[0]).passageId), "source");
	assert.deepEqual([notes.part, notes.marked], ["notes", "Amberwool traders paid the toll in silver before every winter voyage."]);
});

test("real helper: the pages still to be drawn are drawn, and it says when none are left", async () => {
	let pauses = 0;
	await calls.fillPictures(() => {
		pauses += 1;
		assert.ok(pauses < 100, "The helper never said that nothing was left to draw.");
		return Promise.resolve();
	});
});

test("real helper: the quiet work after a start comes to an end", async () => {
	const quiet = { over: false };
	const working = calls.doQuietWork().then(() => {
		quiet.over = true;
	});
	while (!quiet.over) {
		mock.timers.tick(5000);
		await new Promise((later) => setImmediate(later));
	}
	await working;
});

test("real helper: the Map names each page's passage, a page with no words has none, and a page that names another file's topic links to it", async () => {
	const { files, links } = as(await calls.courseMap("Hydrology"), "map");
	const topics = files[0]?.topics ?? [];
	assert.deepEqual([files[0]?.documentId, topics.map(({ firstPage, lastPage }) => [firstPage, lastPage])], [await fileId("Hydrology"), [[1, 4]]]);
	assert.deepEqual(topics[0]?.pages.map(({ page, passage }) => [page, passage !== null]), [[1, true], [2, true], [3, true], [4, false]]);
	assert.deepEqual(links, [0, topics.length, 3]);
});

test("real helper: Review adds a question from a page, asks it, writes another inside the chosen pages, stops a check when asked to, and grades an answer against the page", async () => {
	const passageId = await passageOnPageOne();
	const documentId = await fileId("Hydrology");
	const beforeAdding = manyChanges("Added");
	const adding = calls.addReview("Hydrology", passageId);
	await calls.stopAddReview("Hydrology", passageId);
	as(await adding, "cancelled");
	await Promise.all(beforeAdding);
	assert.deepEqual(await calls.deleteClass("Added"), { shown: "done" });
	assert.deepEqual(await calls.addReview("Hydrology", passageId), { shown: "added", className: "Hydrology", added: true });
	assert.deepEqual(await calls.addReview("Hydrology", passageId), { shown: "added", className: "Hydrology", added: false });
	const due = present(as(await calls.reviewOverview(), "overview").classes.find((each) => each.name === "Hydrology"));
	assert.deepEqual([due.due, due.week.length, due.topics.map(({ file, questions, due: dueHere, left }) => [file, questions, dueHere, left])], [1, 7, [["notes.pdf", 1, 1, 2], ["rivers.pdf", 0, 0, 0]]]);
	const notes = present(due.topics[0]);
	const alone = as(await calls.startReview("Hydrology", { file: notes.file, firstPage: 1, lastPage: notes.pages, documentId: notes.documentId }), "started");
	assert.deepEqual(alone.cards.map((each) => each.file), ["notes.pdf"]);

	const scope = { file: "notes.pdf", firstPage: 1, lastPage: 3, documentId };
	const started = as(await calls.startReview("Hydrology", scope), "started");
	const card = present(started.cards[0]);
	assert.deepEqual([card.passageId, card.documentId, card.file, card.pageOrSlide, started.trouble], [passageId, documentId, "notes.pdf", 1, null]);
	const more = as(await calls.moreReview("Hydrology", { ...scope, firstPage: 3 }), "more");
	assert.equal(more.card?.pageOrSlide, 3, JSON.stringify(more));

<<<<<<< HEAD
	const waitsBehind = [calls.addClass("Checks"), calls.renameClass("Checks", "Checking"), calls.renameClass("Checking", "Checked")];
	const checking = calls.checkReview("Hydrology", card.id, "groundwater", passageId);
=======
	const waitsBehind = manyChanges("Checked");
	const checking = calls.checkReview("Hydrology", card.id, "groundwater");
>>>>>>> 5542602e (test(helper): give the other three stops the same time to arrive)
	await calls.stopReview("Hydrology", "check");
	as(await checking, "cancelled");
	await Promise.all(waitsBehind);
	assert.deepEqual(await calls.deleteClass("Checked"), { shown: "done" });

	assert.deepEqual(await calls.checkReview("Hydrology", card.id, "groundwater", more.card.passageId), { shown: "problem", message: "That review question is not in this class; it may have been deleted." });
	const graded = as(await calls.checkReview("Hydrology", card.id, "groundwater", passageId), "result");
	assert.deepEqual([graded.question, graded.outcome, graded.quote, graded.passageId], [card.id, "remembered", baseFlow, passageId]);
	assert.equal(as(await calls.checkReview("Hydrology", more.card.id, null, more.card.passageId), "result").outcome, "missed");
	const later = as(await calls.reviewOverview(), "overview").classes.find((each) => each.name === "Hydrology")?.next;
	assert.equal(later?.count, 1, JSON.stringify(later));
	assert.notEqual(later.label, "");

	const { reply: spoken } = as(await calls.ask("History", "What did amberwool traders pay before every winter voyage?", null), "answered");
	as(await calls.addReview("History", present(spoken.citations[0]).passageId), "added");
	const [fromNotes] = as(await calls.startReview("History", null), "started").cards;
	assert.equal(fromNotes?.part, "notes");
	assert.equal(as(await calls.checkReview("History", fromNotes.id, "silver", fromNotes.passageId), "result").part, "notes");
});

test("real helper: chats, files and classes are renamed, moved and deleted, and the list shows what is left", async () => {
	const documentId = await fileId("Hydrology");
	assert.deepEqual(await calls.renameConversation("Hydrology", 1, "Base flow"), { shown: "renamed", name: "Base flow" });
	const there = as(await calls.moveConversation("Hydrology", 1, "History"), "moved");
	assert.equal(there.className, "History");
	assert.deepEqual(await calls.moveConversation("History", there.conversation, "Hydrology", 1), { shown: "moved", className: "Hydrology", conversation: 1 });
	assert.deepEqual(await calls.deleteConversation("Hydrology", 1), { shown: "done" });
	assert.ok(as(await calls.listConversations("Hydrology"), "conversations").conversations.every((each) => each.number !== 1));
	assert.deepEqual(await calls.renameFile("Hydrology", documentId, "week 1.pdf"), { shown: "renamed", name: "week 1.pdf" });
	assert.deepEqual(await calls.deleteFile("Hydrology", await fileId("Hydrology", "rivers.pdf")), { shown: "done" });
	assert.deepEqual(await calls.deleteFile("Hydrology", documentId), { shown: "done" });
	mock.timers.tick(5000);
	assert.deepEqual(await calls.renameClass("Hydrology", "Rivers"), { shown: "renamed", name: "Rivers" });
	assert.deepEqual(await calls.deleteClass("History"), { shown: "done" });
	const { classes } = as(await calls.listClasses(), "classes");
	assert.deepEqual(classes, [{ name: "Rivers", pair: 0, files: [], pagesCited: 0 }]);
	const shown: string[] = [];
	await calls.showLibrary((file) => shown.push(file), assert.fail);
	assert.deepEqual(shown, [course("library.sqlite3")]);
	assert.equal(await calls.libraryFile(60_000), course("library.sqlite3"));
});

test("real helper: every call the window's side can make was made above, each one worked, and the helper never stopped", () => {
	const all = Object.getOwnPropertyNames(LibraryCalls.prototype).filter((name) => name !== "constructor");
	assert.deepEqual([...called].toSorted(), all.toSorted());
	assert.ok(requested.has("pack"));
	assert.deepEqual([...requested.difference(succeeded)], ["preview"]);
	assert.deepEqual(stops, []);
});

test("real helper: every field the window's side looked for in these results is one the helper sends", () => {
	const sentOnlyInOtherCases = ["page-picture.picture.earlier", "page.picture.earlier", "status.second_library"];
	assert.deepEqual([...lookedFor.difference(found)].toSorted(), sentOnlyInOtherCases);
});
