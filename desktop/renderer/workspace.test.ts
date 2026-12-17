import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { test } from "node:test";
import type { ImportProgress, SavedReply } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { opening, update, view } from "./workspace.ts";
import type * as Served from "./workspace.ts";
import type { Message, Node, Request, Workspace } from "./workspace.ts";

type Child = Node | string;

function texts(node: Child): string {
	return typeof node === "string" ? node : node.children.map(texts).join("");
}

function nodes(node: Child, wanted: (each: Node) => boolean): Node[] {
	if (typeof node === "string") {
		return [];
	}
	return [...(wanted(node) ? [node] : []), ...node.children.flatMap((child) => nodes(child, wanted))];
}

function withClass(node: Node, name: string): Node[] {
	return nodes(node, (each) => (each.attrs["class"] ?? "").split(" ").includes(name));
}

function only(found: Node[]): Node {
	assert.equal(found.length, 1, `expected one node, found ${String(found.length)}`);
	const [first] = found;
	assert.ok(first);
	return first;
}

function button(node: Node, words: string): Node {
	return only(nodes(node, (each) => each.tag === "button" && texts(each) === words));
}

function clicked(node: Node): Message {
	assert.ok(node.click, `${texts(node)} does nothing when clicked`);
	return node.click;
}

function sent(form: Node, fields: Record<string, string>): Message {
	assert.ok(form.submit, "the form sends nothing");
	return form.submit(fields);
}

function run(start: Workspace, ...messages: Message[]): { workspace: Workspace; requests: Request[] } {
	let workspace = start;
	const requests: Request[] = [];
	for (const message of messages) {
		const step = update(workspace, message);
		workspace = step.workspace;
		if (step.request !== undefined) {
			requests.push(step.request);
		}
	}
	return { workspace, requests };
}

function cites(node: Node): Node[] {
	return withClass(node, "cite");
}

const loaded = run(opening, { kind: "classes", view: given.library }).workspace;
const inHydrology = run(loaded, clicked(button(view(loaded), given.hydrology))).workspace;

function afterAnswers(...replies: SavedReply[]): Workspace {
	return run(inHydrology, ...replies.map((reply): Message => ({ kind: "asked", view: given.answered(reply) }))).workspace;
}

test("C: a student picks a class and sees that class's material and an invitation to ask, and no other class's", () => {
	const before = view(loaded);
	assert.match(texts(before), /Pick a class/);
	assert.deepEqual(nodes(only(withClass(before, "classes")), (each) => each.tag === "li").map(texts), [
		"Hydrology",
		"Medieval Trade",
		"Cell Biology",
	]);

	const shown = view(inHydrology);
	assert.equal(button(shown, "Hydrology").attrs["aria-current"], "true");
	assert.equal(button(shown, "Cell Biology").attrs["aria-current"], undefined);
	const material = texts(only(withClass(shown, "materials")));
	assert.match(material, /watershed-notes\.pdf\s*12 pages/);
	assert.match(material, /groundwater-week-5\.pptx\s*18 slides/);
	assert.doesNotMatch(material, /cell-structure/);
	assert.match(texts(shown), /Ask anything about your materials/);
});

test("C empty and working states: the library opening, an empty library, and a class with no material each say what to do", () => {
	assert.match(texts(view(opening)), /Opening your library…/);

	const empty = run(opening, { kind: "classes", view: given.emptyLibrary }).workspace;
	assert.match(texts(view(empty)), /Make your first class/);
	const form = only(withClass(view(empty), "make"));
	assert.deepEqual(run(empty, sent(form, { name: "  Soil Science  " })).requests, [
		{ call: "addClass", name: "Soil Science" },
	]);
	assert.deepEqual(run(empty, sent(form, { name: "   " })).requests, []);
	const made = run(empty, {
		kind: "made",
		view: { shown: "made", name: "Soil Science", classes: { shown: "classes", classes: [{ name: "Soil Science", files: [] }] } },
	}).workspace;
	assert.equal(button(view(made), "Soil Science").attrs["aria-current"], "true");
	assert.match(texts(view(made)), /No material yet/);

	const medieval = run(loaded, clicked(button(view(loaded), "Medieval Trade"))).workspace;
	assert.match(texts(only(withClass(view(medieval), "materials"))), /No material yet/);
});

test("C add material: chosen files are imported into the chosen class, cancelling the choice ends the wait, each file shows its reading progress, and a mixed import says which failed and why", () => {
	const asked = run(inHydrology, clicked(button(view(inHydrology), "Add material")));
	assert.deepEqual(asked.requests, [{ call: "chooseFiles" }]);
	assert.match(texts(view(asked.workspace)), /Choose PDF or PowerPoint files to add…/);

	const paths = ["/Users/student/Course files/rivers-lab.pdf", "/Users/student/Course files/field-photos.pptx"];
	assert.deepEqual(run(asked.workspace, { kind: "chose", paths }).requests, [
		{ call: "importFiles", className: "Hydrology", paths, batch: 1 },
	]);
	const cancelled = run(asked.workspace, { kind: "chose", paths: [] });
	assert.deepEqual(cancelled.requests, []);
	assert.doesNotMatch(texts(view(cancelled.workspace)), /Choose PDF or PowerPoint files/);
	assert.match(texts(only(withClass(view(cancelled.workspace), "materials"))), /watershed-notes\.pdf/);

	const reading = run(asked.workspace, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress })), {
		kind: "progress",
		progress: { batch: 7, step: "started", file: "/Users/student/Course files/other-class.pdf" },
	}).workspace;
	assert.deepEqual(withClass(view(reading), "importing").map(texts), [
		"rivers-lab.pdfReading page 2 of 6",
		"field-photos.pptxStarting…",
	]);

	const ended = run(reading, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })));
	assert.equal(texts(only(withClass(view(ended.workspace), "added"))), "rivers-lab.pdfAdded · 6 pages");
	assert.match(texts(only(withClass(view(ended.workspace), "failed"))), /^field-photos\.pptxfield-photos\.pptx has no text the tutor can search/);

	const done = run(ended.workspace, { kind: "imported", view: given.mixedImportDone });
	assert.match(texts(view(done.workspace)), /1 of 2 files added\./);
	assert.deepEqual(done.requests, [{ call: "listClasses" }]);

	const refused = run(asked.workspace, { kind: "imported", view: { shown: "problem", message: "The library file is locked by another program." } });
	assert.match(texts(view(refused.workspace)), /The library file is locked by another program\./);
});

test("re-added file, the owner's choice on review: a file already in the class shows the tutor's words, not Added, and is not counted as added", () => {
	const notes = "/Users/student/Course files/watershed-notes.pdf";
	const lab = "/Users/student/Course files/rivers-lab.pdf";
	const alreadyIn = "watershed-notes.pdf is already in this class, so nothing was added.";
	const asked = run(inHydrology, clicked(button(view(inHydrology), "Add material"))).workspace;
	const progress: ImportProgress[] = [
		{ batch: 1, step: "started", file: notes },
		{ batch: 1, step: "finished", file: notes, imported: true, message: alreadyIn, length: null },
		{ batch: 1, step: "started", file: lab },
		{ batch: 1, step: "finished", file: lab, imported: true, message: "Imported rivers-lab.pdf (6 pages).", length: "6 pages" },
	];
	const ended = run(asked, ...progress.map((each): Message => ({ kind: "progress", progress: each }))).workspace;
	assert.deepEqual(withClass(view(ended), "added").map(texts), ["rivers-lab.pdfAdded · 6 pages"]);
	assert.deepEqual(withClass(view(ended), "unchanged").map(texts), [`watershed-notes.pdf${alreadyIn}`]);

	const done = run(ended, {
		kind: "imported",
		view: {
			shown: "done",
			className: given.hydrology,
			files: [
				{ file: notes, imported: true, message: alreadyIn },
				{ file: lab, imported: true, message: "Imported rivers-lab.pdf (6 pages)." },
			],
		},
	}).workspace;
	assert.match(texts(view(done)), /1 of 2 files added\./);
	assert.deepEqual(withClass(view(done), "unchanged").map(texts), [`watershed-notes.pdf${alreadyIn}`]);
});

test("C refused class name:the store's refusal shows beside Make class, not as an alert over the class, and clears on the next make or pick", () => {
	const message = "A class called Hydrology already exists; choose another name.";
	const form = only(withClass(view(inHydrology), "make"));
	const refused = run(inHydrology, sent(form, { name: "Hydrology" }), { kind: "made", view: { shown: "problem", message } }).workspace;
	const shown = view(refused);
	assert.match(texts(only(withClass(shown, "classes"))), /A class called Hydrology already exists; choose another name\./);
	assert.doesNotMatch(texts(only(withClass(shown, "conversation"))), /already exists/);

	const madeAgain = run(refused, sent(only(withClass(shown, "make")), { name: "Soil Science" }));
	assert.deepEqual(madeAgain.requests, [{ call: "addClass", name: "Soil Science" }]);
	assert.doesNotMatch(texts(view(madeAgain.workspace)), /already exists/);
	assert.doesNotMatch(texts(view(run(refused, clicked(button(shown, "Medieval Trade"))).workspace)), /already exists/);

	const stopped = run(inHydrology, { kind: "made", view: { shown: "stopped", message: "The tutor stopped. Quit the app and open it again." } }).workspace;
	assert.match(texts(only(withClass(view(stopped), "conversation"))), /The tutor stopped\./);
});

test("C late ask failure: a failed answer that arrives with no question waiting leaves no alert behind", () => {
	const late = run(inHydrology, { kind: "asked", view: given.askProblem }).workspace;
	assert.deepEqual(nodes(view(late), (each) => each.attrs["role"] === "alert"), []);
});

test("C one import at a time: while a file choice or import is unfinished, Add material is disabled in every class, pressing it again starts nothing, and the running import keeps its progress", () => {
	const add = (now: Workspace): Message => clicked(button(view(now), "Add material"));
	const choosing = run(inHydrology, add(inHydrology)).workspace;
	assert.equal(button(view(choosing), "Add material").attrs["disabled"], "");
	assert.deepEqual(run(choosing, add(choosing)).requests, []);

	const paths = [...new Set(given.mixedImport.map((progress) => progress.file))];
	const reading = run(choosing, { kind: "chose", paths }, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	const medieval = run(reading, clicked(button(view(reading), "Medieval Trade"))).workspace;
	assert.equal(button(view(medieval), "Add material").attrs["disabled"], "");
	const pressedAgain = run(medieval, add(medieval));
	assert.deepEqual(pressedAgain.requests, []);
	const backInHydrology = run(pressedAgain.workspace, clicked(button(view(medieval), given.hydrology))).workspace;
	assert.deepEqual(withClass(view(backInHydrology), "importing").map(texts), [
		"rivers-lab.pdfReading page 2 of 6",
		"field-photos.pptxStarting…",
	]);

	const done = run(
		backInHydrology,
		...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })),
		{ kind: "imported", view: given.mixedImportDone },
	).workspace;
	assert.equal(button(view(done), "Add material").attrs["disabled"], undefined);
	assert.deepEqual(run(done, add(done)).requests, [{ call: "chooseFiles" }]);
});

test("C ask: the question shows at once with a working reply, the class and conversation go with it, and only citation numbers the answer has become links", () => {
	const form = only(withClass(view(inHydrology), "ask"));
	const asking = run(inHydrology, sent(form, { question: "  What is base flow?  " }));
	assert.deepEqual(asking.requests, [{ call: "ask", className: "Hydrology", question: "What is base flow?", conversation: null }]);
	const waiting = view(asking.workspace);
	assert.match(texts(waiting), /What is base flow\?Looking through your materials…/);
	assert.equal(button(waiting, "Ask").attrs["disabled"], "");
	assert.deepEqual(run(inHydrology, sent(form, { question: "  " })).requests, []);

	const first = run(asking.workspace, { kind: "asked", view: given.answered(given.grounded, 4) }).workspace;
	const answeredView = view(first);
	assert.doesNotMatch(texts(answeredView), /Looking through your materials/);
	assert.deepEqual(cites(answeredView).map((each) => each.attrs["aria-label"]), [
		"Source 1: watershed-notes.pdf, page 3",
		"Source 2: groundwater-week-5.pptx, slide 7",
	]);

	const followUp = run(first, sent(only(withClass(answeredView, "ask")), { question: "How is it measured?" }));
	assert.deepEqual(followUp.requests, [{ call: "ask", className: "Hydrology", question: "How is it measured?", conversation: 4 }]);

	const partly = view(run(followUp.workspace, { kind: "asked", view: given.answered(given.partial, 4) }).workspace);
	const second = only(nodes(partly, (each) => each.attrs["data-reply"] === "1"));
	assert.deepEqual(cites(second).map(texts), ["1"]);
	assert.match(texts(second), /Your notes also mention a tracer method \[3\]\./);
});

test("C answer paragraphs: an answer the helper sends in two paragraphs shows as two paragraphs, each keeping its citation links", () => {
	const answer = only(nodes(view(afterAnswers(given.twoParagraphs)), (each) => each.tag === "article"));
	const paragraphs = withClass(answer, "text");
	assert.deepEqual(paragraphs.map(texts), [
		"Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt 1.",
		"Quick flow is the fast response to a storm: it rises and falls within hours or days 1. Between storms, groundwater keeps the river running 2.",
	]);
	assert.deepEqual(paragraphs.map((paragraph) => cites(paragraph).map((each) => each.attrs["aria-label"])), [
		["Source 1: watershed-notes.pdf, page 3"],
		["Source 1: watershed-notes.pdf, page 3", "Source 2: groundwater-week-5.pptx, slide 7"],
	]);
});

test("C partial, refusal and unchecked states: each kind of answer shows the helper's heading and the terminal's sentences, as the window writes no answer wording of its own", () => {
	const shown = view(afterAnswers(given.grounded, given.partial, given.refusal, given.flagged));
	const [grounded, partly, refused, unchecked] = nodes(shown, (each) => each.tag === "article");
	assert.ok(grounded && partly && refused && unchecked);
	const label = (answer: Node): string => texts(only(withClass(answer, "label")));

	assert.equal(label(grounded), "answered from your files.");

	assert.equal(label(partly), "partly answered from your files; some of the question is not covered.");
	assert.match(texts(partly), /Understood as: How is base flow measured\?/);
	assert.match(texts(partly), /Not covered by your files:Which instruments are used to measure base flow in the field\./);

	assert.equal(texts(refused), "not answered, because your files for this class do not cover it.Nothing in your files for this class matched this question.");
	assert.deepEqual(cites(refused), []);

	assert.equal(label(unchecked), "the answer's sources could not be checked, so do not rely on it.");
	assert.match(texts(unchecked), /Why it could not be checked:cited label\(s\) S4 were not in the 3 sources provided/);


	const unsaved = view(run(inHydrology, { kind: "asked", view: given.notSaved }).workspace);
	assert.match(texts(unsaved), /Search by meaning is off, so keyword search was used\./);
	assert.match(texts(unsaved), /The answer could not be saved to your library\./);
});

test("C failed ask: the helper's failure block shows once, in its own paragraphs, with no heading of the window's own", () => {
	const failedAsk = run(inHydrology, sent(only(withClass(view(inHydrology), "ask")), { question: "What is base flow?" }), {
		kind: "asked",
		view: given.askProblem,
	}).workspace;
	const shown = view(failedAsk);
	const failed = only(nodes(shown, (each) => each.tag === "article"));
	assert.deepEqual(failed.children.map(texts), [
		"ERROR: no answer.",
		"Claude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, sign in with /login, then try again.",
		"Search by meaning is off because the search model is not installed, so keyword search was used. To turn it on, run: uv run python -m gct.search.model",
	]);
	assert.equal(texts(only(withClass(shown, "replies"))).split("no answer.").length, 2);
	assert.equal(button(shown, "Ask").attrs["disabled"], undefined);
});

test("C open exact evidence: a citation opens its page beside the answer, by class and passage id, with line numbers, line breaks kept and the passage marked", () => {
	const answered = afterAnswers(given.grounded);
	const opened = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "1"))));
	assert.deepEqual(opened.requests, [{ call: "openSource", className: "Hydrology", passageId: "p-7f3a91" }]);
	const waiting = view(opened.workspace);
	assert.match(waiting.attrs["class"] ?? "", /\breading\b/);
	assert.match(texts(only(withClass(waiting, "evidence"))), /Opening page 3…/);
	assert.equal(nodes(waiting, (each) => each.tag === "article").length, 1);
	assert.equal(cites(waiting)[0]?.attrs["aria-pressed"], "true");

	const shown = only(withClass(view(run(opened.workspace, { kind: "source", view: given.page3 }).workspace), "evidence"));
	assert.equal(texts(only(withClass(shown, "where"))), "Hydrology · page 3 of 12 · lines 4–6");
	const rows = withClass(shown, "row");
	assert.deepEqual(rows.map((row) => texts(only(withClass(row, "n")))), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
	assert.deepEqual(rows.map((row) => texts(only(withClass(row, "t")))), [
		"3  Stream flow and its parts",
		"",
		"A hydrograph shows a stream's discharge over time.",
		"Base flow is the part of stream flow that comes from",
		"groundwater seeping into the channel, not from recent",
		"rain or snowmelt.",
		"",
		"Quick flow is the fast response to a storm:",
		"it rises and falls within hours or days.",
	]);
	assert.deepEqual(withClass(shown, "marked").map((row) => texts(only(withClass(row, "n")))), ["4", "5", "6"]);
	assert.equal(
		nodes(shown, (each) => each.tag === "mark").map(texts).join("\n"),
		"Base flow is the part of stream flow that comes from\ngroundwater seeping into the channel, not from recent\nrain or snowmelt.",
	);

	const slide = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "2"))), {
		kind: "source",
		view: given.slide7Source,
	}).workspace;
	assert.equal(texts(only(withClass(view(slide), "where"))), "Hydrology · slide 7 of 18 · lines 1–3");
});

test("C return to the conversation: going back closes the source and keeps the class, conversation and the citation to return to", () => {
	const answered = afterAnswers(given.grounded);
	const reading = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "2"))), {
		kind: "source",
		view: given.slide7Source,
	}).workspace;
	const back = run(reading, clicked(button(view(reading), "Back to conversation"))).workspace;
	const shown = view(back);
	assert.doesNotMatch(shown.attrs["class"] ?? "", /\breading\b/);
	assert.deepEqual(withClass(shown, "evidence"), []);
	assert.equal(button(shown, "Hydrology").attrs["aria-current"], "true");
	assert.deepEqual(cites(shown).map((each) => each.attrs["data-return"]), [undefined, "true"]);
	const followUp = run(back, sent(only(withClass(shown, "ask")), { question: "Where does it come from?" }));
	assert.deepEqual(followUp.requests, [{ call: "ask", className: "Hydrology", question: "Where does it come from?", conversation: 4 }]);
});

test("C missing source: a citation whose passage is gone says so and still names the file and page it was cited from", () => {
	const answered = afterAnswers(given.partial);
	const opened = run(answered, clicked(only(cites(view(answered)))), { kind: "source", view: given.page9Missing }).workspace;
	const shown = texts(only(withClass(view(opened), "evidence")));
	assert.match(shown, /This passage is no longer in Hydrology\./);
	assert.match(shown, /Cited from watershed-notes\.pdf, page 9\./);
	button(view(opened), "Back to conversation");

	const trouble = run(answered, clicked(only(cites(view(answered)))), {
		kind: "source",
		view: { shown: "stopped", message: "The tutor lost touch with your library. Quit the app and open it again." },
	}).workspace;
	assert.match(texts(only(withClass(view(trouble), "evidence"))), /The tutor lost touch with your library\./);
});

test("C exact evidence: a source that arrives for a citation no longer open is not shown", () => {
	const answered = afterAnswers(given.grounded);
	const [first, second] = cites(view(answered));
	assert.ok(first && second);
	const late = run(answered, clicked(first), clicked(second), { kind: "source", view: given.page3 }).workspace;
	const shown = texts(only(withClass(view(late), "evidence")));
	assert.match(shown, /Opening slide 7…/);
	assert.doesNotMatch(shown, /Stream flow and its parts/);
});

test("C failed state: the tutor stopping, or the library not opening, shows its message", () => {
	const stopped = run(inHydrology, { kind: "stopped", message: "The tutor could not start properly. Quit the app and open it again." }).workspace;
	assert.match(texts(view(stopped)), /The tutor could not start properly\./);
	const problem = run(opening, { kind: "classes", view: { shown: "problem", message: "The library file could not be opened." } }).workspace;
	assert.match(texts(view(problem)), /The library file could not be opened\./);
});

test("served module path: workspace.ts loads on its own once its types are stripped, as the app serves /workspace.ts", async () => {
	const source = readFileSync(path.join(import.meta.dirname, "workspace.ts"), "utf8");
	const served = (await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`)) as typeof Served;
	assert.match(texts(served.view(served.opening)), /Opening your library…/);
});
