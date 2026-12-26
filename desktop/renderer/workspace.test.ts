import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { CheckView, ClassesView, ConversationSummary, ConversationsView, FoundPage, GuideHint, GuideView, ImportProgress, ImportStep, KeptQuestion, MapFile, MapLink, PageView, ReviewCard, SavedReply, ShownFile, SourcePicture, KeptQuestions, RefusedFiles } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { askedWords, view } from "./view.ts";
import type { Node } from "./view.ts";
import { aimedFiles, withWords, askingElsewhere, failedHere, heldByAttention, cannotAsk, boxOf, draftOf, unsentWords, guideHere, noFiles, opening, paletteResults, refusalReason, sitsAt, unanswered, update, wantsWords, classNamed, noticesOf, copyText, filesOf, paletteSelected, draftsToKeep, fromKept, talkOf, chosenTopic, mapOf, chatsOf, questionsToKeep } from "./workspace.ts";
import type { Message, Request, Target, Workspace } from "./workspace.ts";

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

function labelled(node: Node, label: string): Node {
	return only(nodes(node, (each) => each.attrs["aria-label"] === label));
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
		requests.push(...(step.requests ?? []));
	}
	return { workspace, requests };
}

function cites(node: Node): Node[] {
	return withClass(node, "cite");
}

function classRow(node: Node, name: string): Node {
	return only(withClass(node, "class-toggle").filter((each) => texts(only(withClass(each, "label"))) === name));
}

function arrow(node: Node, name: string): Node {
	return only(withClass(node, "class-fold").filter((each) => each.attrs["aria-label"]?.endsWith(` chats in ${name}`)));
}

function chatsInReach(now: Workspace): string[] {
	return withClass(view(now), "chat-item").filter((each) => each.attrs["inert"] === undefined).map(texts);
}

function pick(now: Workspace, name: string): { workspace: Workspace; requests: Request[] } {
	return run(now, clicked(classRow(view(now), name)));
}

function inBox(now: Workspace): string {
	return boxOf(now, now.chosen);
}

function ask(now: Workspace, question: string): { workspace: Workspace; requests: Request[] } {
	return run(now, sent(only(withClass(view(now), "composer")), { question }));
}

function addFiles(now: Workspace): { workspace: Workspace; requests: Request[] } {
	const onFiles = run(now, { kind: "tab", tab: "files" }).workspace;
	return run(onFiles, clicked(addButton(view(onFiles))));
}

function addButton(node: Node): Node {
	return only(withClass(node, "quiet-button").filter((each) => texts(each) === "Add files"));
}

function addingToHydrology(now: Workspace): Workspace {
	const paths = [...new Set(given.mixedImport.map((progress) => progress.file))];
	return run(now, { kind: "add" }, { kind: "chose", paths }, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
}

function sendButton(now: Workspace): Node {
	return only(withClass(view(now), "send"));
}

const loaded = run(opening, { kind: "classes", view: given.library }).workspace;
const inHydrology = pick(loaded, given.hydrology).workspace;

function afterAnswers(...replies: SavedReply[]): Workspace {
	return run(inHydrology, ...replies.map((reply): Message => ({ kind: "asked", view: given.answered(reply) }))).workspace;
}

function lastTicket(requests: Request[]): number {
	const withTicket = requests.filter((request): request is Request & { ticket: number } => "ticket" in request && request.call !== "courseMap");
	const last = withTicket.at(-1);
	assert.ok(last, "the step asked for nothing with a ticket");
	return last.ticket;
}

function past(node: Node, number: number, className: string = given.hydrology): Node {
	return only(withClass(node, "chat-row").filter((each) => each.click?.kind === "chat" && each.click.conversation === number && each.click.className === className));
}

function questions(node: Node): string[] {
	return withClass(only(withClass(node, "replies")), "question").map(texts);
}

function listed(start: Workspace, className: string, ticket: number, shown: ConversationsView): Workspace {
	return run(start, { kind: "listed", className, ticket, view: shown }).workspace;
}

function reopen(start: Workspace, number: number): { workspace: Workspace; requests: Request[] } {
	return run(start, clicked(past(view(start), number)));
}

function showsChat(now: Workspace, className: string, number: number): boolean {
	return withClass(view(now), "chat-row").some((each) => each.click?.kind === "chat" && each.click.className === className && each.click.conversation === number);
}

function summaries(shown: ConversationsView): ConversationSummary[] {
	assert.ok(shown.shown === "conversations", "the fixture is not a list of conversations");
	return shown.conversations;
}

const listedHydrology = listed(inHydrology, given.hydrology, 1, given.hydrologyConversations);

function inConversation1(): Workspace {
	const opening = reopen(listedHydrology, 1);
	return run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: given.hydrologyConversation1 }).workspace;
}

test("sidebar (brief, approved design): the arrow after a class's name shows and hides its chats, only a class with chats has one, and nothing in the window is a status line while the library is healthy", () => {
	const before = view(loaded);
	assert.deepEqual(withClass(before, "class-toggle").map(texts), ["Hydrology", "Medieval Trade", "Cell Biology"]);
	assert.deepEqual(withClass(before, "class-fold"), []);
	assert.deepEqual(nodes(before, (each) => (each.attrs["role"] === "status" || each.attrs["role"] === "alert") && texts(each) !== ""), []);

	const shown = view(listedHydrology);
	assert.deepEqual(withClass(shown, "class-fold").map((each) => [each.attrs["aria-label"], each.attrs["aria-expanded"]]), [["Hide chats in Hydrology", "true"]]);
	assert.deepEqual(withClass(shown, "chat-row").map(texts), [given.flagged.question, given.twoParagraphs.question, given.grounded.question]);
	const names = withClass(only(withClass(shown, "tree")), "label");
	assert.deepEqual(names.map((each) => each.attrs["title"]), names.map(texts), "a name that is cut off does not show whole on hover");
	assert.deepEqual(nodes(shown, (each) => each.tag === "button").flatMap((each) => each.children.flatMap((child) => nodes(child, ({ tag }) => tag === "button"))), [], "a button lies inside a button");

	const folded = run(listedHydrology, clicked(arrow(shown, "Hydrology"))).workspace;
	assert.deepEqual([arrow(view(folded), "Hydrology").attrs["aria-label"], arrow(view(folded), "Hydrology").attrs["aria-expanded"]], ["Show chats in Hydrology", "false"]);
	const reopened = run(folded, clicked(arrow(view(folded), "Hydrology"))).workspace;
	assert.equal(arrow(view(reopened), "Hydrology").attrs["aria-expanded"], "true");
});

test("sidebar: a folded class's chats are out of the keyboard's reach, and an open class's are not", () => {
	const both = listed(run(listedHydrology, { kind: "launch" }).workspace, given.cellBiology, 3, { shown: "conversations", className: given.cellBiology, conversations: summaries(given.hydrologyConversations) });
	const reach = (now: Workspace): unknown[] => withClass(view(now), "class").map((each) => [each.attrs["data-open"], withClass(each, "chat-item").map((item) => item.attrs["inert"])]);
	assert.deepEqual(reach(both), [["true", [undefined, undefined, undefined]], ["false", []], ["false", ["", "", ""]]]);
	const swapped = run(both, clicked(arrow(view(both), "Hydrology")), clicked(arrow(view(both), given.cellBiology))).workspace;
	assert.deepEqual(reach(swapped), [["false", ["", "", ""]], ["false", []], ["true", [undefined, undefined, undefined]]]);
});

test("sidebar (approved design): the arrow never changes the page, and folding the class you are in keeps only the open chat on show, or none where no chat is open", () => {
	const opened = inConversation1();
	const folded = run(opened, clicked(arrow(view(opened), given.hydrology)));
	assert.deepEqual(folded.requests, []);
	assert.deepEqual({ ...folded.workspace, expanded: opened.expanded }, opened);
	assert.deepEqual(chatsInReach(folded.workspace), [given.grounded.question]);

	const again = run(folded.workspace, clicked(past(view(folded.workspace), 1))).workspace;
	assert.deepEqual(chatsInReach(again), [given.grounded.question], "a click on the open chat unfolds the class");
	for (const tab of ["files", "review", "map"] as const) {
		assert.deepEqual(chatsInReach(run(folded.workspace, { kind: "tab", tab }).workspace), [], tab);
	}
	assert.deepEqual(chatsInReach(run(folded.workspace, { kind: "home" }).workspace), []);
	assert.equal(chatsInReach(run(folded.workspace, { kind: "home" }, { kind: "chat", className: given.hydrology, conversation: 1 }).workspace).length, 3, "opening a chat from another page leaves its class folded");

	const elsewhere = run(folded.workspace, { kind: "home" }).workspace;
	assert.equal(run(elsewhere, clicked(arrow(view(elsewhere), given.hydrology))).workspace.chosen, undefined);
	const back = pick(elsewhere, given.hydrology).workspace;
	assert.equal(arrow(view(back), given.hydrology).attrs["aria-expanded"], "true", "opening a class leaves it folded");
	assert.deepEqual(questions(view(back)), questions(view(opened)), "opening a class brings back another chat than its last one");
});

test("unfolding a class whose chats were never read asks for them", () => {
	const unfolded = run(loaded, { kind: "fold", className: given.hydrology });
	assert.deepEqual(unfolded.requests, [{ call: "listConversations", className: given.hydrology, ticket: 1 }]);
	assert.equal(unfolded.workspace.chosen, undefined);
});

test("sidebar (approved design): the name of the class you are in goes to its new chat page, and to the question on its way there while one is", () => {
	const opened = inConversation1();
	const fresh = pick(opened, given.hydrology).workspace;
	assert.deepEqual([fresh.chosen, fresh.tab, questions(view(fresh))], [given.hydrology, "ask", []]);
	assert.equal(withClass(view(fresh), "empty").length, 1);
	assert.deepEqual(chatsInReach(fresh).length, 3, "going to the new chat page folds the class");

	const asking = run(ask(opened, "Where is the gauge?").workspace, { kind: "tab", tab: "files" }).workspace;
	const back = pick(asking, given.hydrology);
	assert.deepEqual([back.requests, back.workspace.tab, back.workspace.asking], [[], "ask", asking.asking]);
	assert.equal(questions(view(back.workspace)).at(-1), "Where is the gauge?");
});

test("sidebar (approved design): exactly one of Home and the class you are in lies on the page's panel, also while a class is named, a chat renamed or a delete can be undone", () => {
	const panels = (now: Workspace): string[] => withClass(view(now), "joined").length === 1 ? ["home-place", "tree-place"].filter((place) => withClass(only(withClass(view(now), place)), "joined").length === 1) : ["not one"];
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	assert.deepEqual([opening, loaded, run(loaded, { kind: "making", open: true }).workspace, run(listedHydrology, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace].flatMap(panels), Array.from({ length: 4 }, () => "home-place"));
	assert.deepEqual([listedHydrology, run(listedHydrology, { kind: "making", open: true }).workspace, run(listedHydrology, { kind: "rename-start", target: chat }).workspace, run(listedHydrology, { kind: "remove", target: chat }).workspace].flatMap(panels), Array.from({ length: 4 }, () => "tree-place"));
	assert.deepEqual(withClass(view(listedHydrology), "class").map((each) => each.attrs["data-chosen"]), ["true", undefined, undefined]);
});

test("sidebar (brief): the plus beside a class starts a new chat in that class, even from another class, and asks for its chats once", () => {
	const cell = run(inHydrology, clicked(labelled(view(inHydrology), "New chat in Cell Biology")));
	assert.deepEqual(cell.requests, [{ call: "listConversations", className: given.cellBiology, ticket: 2 }]);
	assert.equal(cell.workspace.chosen, given.cellBiology);
	assert.equal(cell.workspace.tab, "ask");
	assert.deepEqual(questions(view(cell.workspace)), []);

	const again = run(cell.workspace, clicked(labelled(view(cell.workspace), "New chat in Cell Biology")));
	assert.deepEqual(again.requests, []);
});

test("home (brief): with no class chosen the window is Home, which lists the classes as cards and picks one from its card", () => {
	assert.match(texts(view(opening)), /Opening your library…/);
	const home = view(loaded);
	assert.equal(only(withClass(home, "nav-row")).attrs["aria-current"], "page");
	assert.deepEqual(withClass(home, "class-card").map(texts), ["Hydrology2 files · 12 pages · 18 slides", "Medieval TradeNo files yet", "Cell Biology1 file · 20 pages", "New class"]);
	const card = only(withClass(home, "class-card").filter((each) => texts(each).startsWith("Cell Biology")));
	assert.equal(run(loaded, clicked(only(withClass(card, "card-open")))).workspace.chosen, given.cellBiology);

	const away = run(inHydrology, clicked(only(withClass(view(inHydrology), "nav-row"))));
	assert.equal(away.workspace.chosen, undefined);
	assert.equal(only(withClass(view(away.workspace), "nav-row")).attrs["aria-current"], "page");

	const empty = run(opening, { kind: "classes", view: given.emptyLibrary }).workspace;
	assert.match(texts(view(empty)), /Make your first class/);
});

test("class creation (brief): the plus in the sidebar opens a name field, a name is sent trimmed, a blank name sends nothing and the made class opens", () => {
	const making = run(loaded, clicked(labelled(view(loaded), "New class"))).workspace;
	const form = only(withClass(view(making), "make"));
	assert.deepEqual(run(making, sent(form, { name: "  Soil Science  " })).requests, [{ call: "addClass", name: "Soil Science" }]);
	assert.deepEqual(run(making, sent(form, { name: "   " })).requests, []);

	const made = run(making, {
		kind: "made",
		view: { shown: "made", name: "Soil Science", pair: 3, classes: { shown: "classes", classes: [{ name: "Soil Science", pair: 3, pagesCited: 0, files: [] }] } },
	}).workspace;
	assert.equal(made.chosen, "Soil Science");
	assert.deepEqual(withClass(view(made), "make"), []);
	assert.equal(texts(only(withClass(view(made), "empty"))), "Soil Science has no files yetAdd the PDF and PowerPoint files for this class. Fathom answers only from them.Add files");
});

const baltic = "/Users/someone/baltic-towns.pdf";

function onAsk(now: Workspace, className = "Medieval Trade"): { block: string; boxes: number; oldChat: { box: string | undefined; off: boolean } } {
	const fresh = run(pick(now, className).workspace, { kind: "tab", tab: "ask" }).workspace;
	const old = run(fresh, { kind: "chat", className, conversation: 1 });
	const chat = run(old.workspace, { kind: "shown", className, ticket: lastTicket(old.requests), view: given.hydrologyConversation1 }).workspace;
	const box = questionBox(chat);
	return { block: texts(only(withClass(view(fresh), "empty"))), boxes: withClass(view(fresh), "composer").length, oldChat: { box: box.attrs["placeholder"], off: box.attrs["disabled"] === "" } };
}

function questionBox(now: Workspace): Node {
	return only(nodes(view(now), (each) => each.tag === "textarea"));
}

function addingTheFirst(): Workspace {
	const picking = addFiles(pick(loaded, "Medieval Trade").workspace).workspace;
	return run(picking, { kind: "chose", paths: [baltic] }, { kind: "progress", progress: { batch: 1, step: "read", file: baltic, unit: "page", number: 2, of: 12 } }).workspace;
}

const nothingAddedYet = {
	block: "Medieval Trade has no files yetAdd the PDF and PowerPoint files for this class. Fathom answers only from them.Add files",
	boxes: 0,
	oldChat: { box: "Add a file first, then ask about Medieval Trade", off: true },
};
const addingNow = {
	block: "Adding files…Once this finishes, you can ask about what was added. The Files tab shows how far it is.",
	boxes: 0,
	oldChat: { box: "You can ask once adding finishes", off: true },
};

test("first files on Ask: while a class's first files are being added it says so and when asking opens, and not to add a file first; choosing files, or adding them to another class, changes nothing", () => {
	assert.deepEqual(onAsk(addFiles(pick(loaded, "Medieval Trade").workspace).workspace), nothingAddedYet);
	assert.deepEqual(onAsk(addingTheFirst()), addingNow);

	const elsewhere = run(addFiles(inHydrology).workspace, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	assert.deepEqual(onAsk(elsewhere), nothingAddedYet);
	assert.equal(onAsk(elsewhere, given.hydrology).block, "Ask about Hydrology2 files · 12 pages · 18 slides");
});

test("first files on Ask: after Stop it says Stopping, not Adding files, until the adding has ended", () => {
	const stopping = run(addingTheFirst(), { kind: "stop" }).workspace;
	assert.deepEqual(onAsk(stopping), { ...addingNow, block: addingNow.block.replace("Adding files…", "Stopping…") });
});

test("first files on Ask: when the adding ends with nothing added, it asks for a file again", () => {
	const message = "baltic-towns.pdf cannot be opened.";
	const adding = run(addingTheFirst(), { kind: "progress", progress: { batch: 1, step: "finished", file: baltic, imported: false, message, length: null } }).workspace;
	assert.deepEqual(onAsk(adding), addingNow);
	const ended = run(adding, { kind: "imported", view: { shown: "done", className: "Medieval Trade", files: [{ file: baltic, imported: false, message }], stopped: false } }, { kind: "classes", view: given.library }).workspace;
	assert.deepEqual(onAsk(ended), nothingAddedYet);
	assert.equal(button(only(withClass(view(run(ended, { kind: "tab", tab: "ask" }).workspace), "empty")), "Add files").attrs["disabled"], undefined);
});

function addingOnItsPage(): Workspace {
	const medieval = pick(loaded, "Medieval Trade").workspace;
	return run(medieval, clicked(button(only(withClass(view(medieval), "empty")), "Add files")), { kind: "chose", paths: [baltic] }).workspace;
}

function balticEnds(step: Partial<Extract<ImportStep, { step: "finished" }>> = {}, stopped = false): Message[] {
	const finished = { step: "finished", file: baltic, imported: true, message: "", length: "12 pages", ...step } as const;
	return [{ kind: "progress", progress: { batch: 1, ...finished } }, { kind: "imported", view: { shown: "done", className: "Medieval Trade", files: [finished], stopped } }];
}

test("several files added to a class with no files: the first one in is listed at once, so a question can be asked while the rest are read, and no file has two cards", () => {
	const paths = ["/Users/student/watershed-notes.pdf", "/Users/student/tides.pdf", "/Users/student/rocks.pdf"] as const;
	const medieval = pick(loaded, "Medieval Trade").workspace;
	const adding = run(medieval, clicked(button(only(withClass(view(medieval), "empty")), "Add files")), { kind: "chose", paths: [...paths] }).workspace;
	const isIn = (file: string, length: string | null = "12 pages"): Message => ({ kind: "progress", progress: { batch: 1, step: "finished", file, imported: true, message: "", length } });
	const listing = (files: ShownFile[]): ClassesView => ({ shown: "classes", classes: (given.library.shown === "classes" ? given.library.classes : []).map((each) => (each.name === "Medieval Trade" ? { ...each, files } : each)) });
	const asksForList = (step: { requests: Request[] }): boolean => step.requests.some((each) => each.call === "listClasses");
	const cards = (now: Workspace): string[] => withClass(view(run(now, { kind: "tab", tab: "files" }).workspace), "file-name").map(texts);
	assert.equal(texts(only(withClass(view(adding), "empty"))), "Adding files…Once the first file is in, you can ask while the rest are added. The Files tab shows how far it is.");
	assert.equal(asksForList(run(adding, isIn(paths[0], null))), false, "a file that added nothing");

	const first = run(adding, isIn(paths[0]));
	assert.equal(asksForList(first), true);
	assert.deepEqual(cards(first.workspace), ["watershed-notes.pdf", "tides.pdf", "rocks.pdf"]);
	const ready = run(first.workspace, { kind: "classes", ticket: classTicket(first.requests), view: listing([notesNow]) }).workspace;
	assert.equal(texts(only(withClass(view(ready), "empty"))), "Ask about Medieval Trade1 file · 12 pages");
	assert.equal(questionBox(ready).attrs["disabled"], undefined);
	assert.deepEqual(cards(ready), ["watershed-notes.pdf", "tides.pdf", "rocks.pdf"]);

	const early = run(ready, { kind: "classes", view: listing([notesNow, { ...notesNow, id: "d-tides", filename: "tides.pdf" }]) }, isIn(paths[1])).workspace;
	assert.deepEqual(cards(early), ["watershed-notes.pdf", "tides.pdf", "rocks.pdf"], "the list can come just before the word that a file is in");

	const second = run(ready, isIn(paths[1]));
	assert.equal(asksForList(second), false);
	assert.deepEqual(cards(second.workspace), ["watershed-notes.pdf", "tides.pdf", "rocks.pdf"]);
	const deleted = run(second.workspace, { kind: "classes", view: listing([]) }).workspace;
	assert.deepEqual(cards(deleted), ["tides.pdf", "rocks.pdf"], "a file deleted meanwhile does not come back as added");

	const renamed = { ...notesNow, id: "d-second", filename: "tides (2).pdf" };
	const taken = run(ready, { kind: "progress", progress: { batch: 1, step: "finished", file: paths[1], imported: true, message: "Added tides (2).pdf (3 pages).", length: "3 pages" } }).workspace;
	const made = run(taken, { kind: "made", view: { shown: "made", name: "Botany", pair: 3, classes: listing([notesNow, renamed]) } }, { kind: "pick", className: "Medieval Trade" }).workspace;
	assert.deepEqual(cards(made), ["watershed-notes.pdf", "tides (2).pdf", "rocks.pdf"], "the list that comes with a new class counts too");

	const partly = { step: "finished", file: paths[2], imported: true, message: "Added rocks.pdf (4 pages). Answers cannot use 2 of its pages.", length: "4 pages", partlyRead: "d-third" } as const;
	const ended = run(second.workspace, { kind: "progress", progress: { batch: 1, ...partly } }, { kind: "imported", view: { shown: "done", className: "Medieval Trade", files: [partly], stopped: false } }).workspace;
	assert.equal(ended.tab, "ask");
	assert.deepEqual(toastWords(ended), ["\u201crocks.pdf\u201d has pages Fathom cannot search. See Files in Medieval Trade."]);
});

test("first files on Ask: added from the page of a class with no files, by its button or by a drop, they leave the person there; it says Adding files until the class lists them, then asks about the class or holds the question that came back, and from any other page adding goes to Files", () => {
	const medieval = pick(loaded, "Medieval Trade").workspace;
	const page = (now: Workspace): string => `${now.tab}: ${withClass(view(now), "empty").map(texts).join("")}`;
	const adding = `ask: ${addingNow.block}`;
	const classes = given.library.shown === "classes" ? given.library.classes : [];
	const listed: Message = { kind: "classes", view: { shown: "classes", classes: classes.map((each) => (each.name === "Medieval Trade" ? { ...each, files: [notesNow] } : each)) } };
	for (const started of [addingOnItsPage(), run(medieval, { kind: "drop", paths: [baltic] }).workspace]) {
		const ended = run(started, ...balticEnds()).workspace;
		assert.deepEqual([started, ended].map(page), [adding, adding]);
		const done: Workspace = run(ended, listed).workspace;
		assert.equal(page(done), "ask: Ask about Medieval Trade1 file \u00b7 12 pages");
		assert.equal(questionBox(done).attrs["disabled"], undefined);
	}
	const old = run(medieval, { kind: "chat", className: "Medieval Trade", conversation: 1 });
	const itsReplies = (step: { requests: Request[] }): Message => ({ kind: "shown", className: "Medieval Trade", ticket: lastTicket(step.requests), view: given.hydrologyConversation1 });
	const oldChat = run(old.workspace, itsReplies(old)).workspace;
	const itsQuestion: KeptQuestion = { ...leftByQuit, className: "Medieval Trade" };
	const again = broughtBack({ ...itsQuestion, conversation: 1 });
	for (const back of [broughtBack(itsQuestion).workspace, run(again.workspace, itsReplies(again)).workspace]) {
		for (const added of [run(back, { kind: "add" }, { kind: "chose", paths: [baltic] }), run(back, { kind: "drop", paths: [baltic] })]) {
			const done: Workspace = run(added.workspace, ...balticEnds(), listed).workspace;
			assert.deepEqual([added.workspace.tab, done.tab, inBox(done)], ["ask", "ask", itsQuestion.question], "a question that came back, in a new chat or an old one, stays on screen and waits in the box");
			assert.equal(questionBox(done).attrs["disabled"], undefined);
		}
	}
	for (const from of [run(medieval, { kind: "tab", tab: "review" }).workspace, oldChat, inHydrology]) {
		assert.equal(run(from, { kind: "add" }, { kind: "chose", paths: [baltic] }).workspace.tab, "files");
		assert.equal(run(from, { kind: "drop", paths: [baltic] }).workspace.tab, "files");
	}
	assert.equal(run(medieval, { kind: "add" }, { kind: "pick", className: given.hydrology }, { kind: "chose", paths: [baltic] }).workspace.tab, "ask", "files chosen for a class the person has left do not open Files in another");
});

test("first files on Ask: a file not added or only partly read, an adding that was stopped or failed, or a class list that cannot be read after it, opens Files, which says so, but only from that page, and the name being typed for a new class stays", () => {
	const failed = balticEnds({ imported: false, message: "baltic-towns.pdf cannot be opened.", length: null });
	const unread: Message[] = [...balticEnds(), { kind: "classes", view: { shown: "problem", message: "The library file is locked by another program." } }];
	const ends: Record<string, Message[]> = {
		"not added": failed,
		"nothing new in it": balticEnds({ length: null }),
		"partly read": balticEnds({ partlyRead: "d-1" }),
		stopped: balticEnds({}, true),
		"the adding failed": [{ kind: "imported", view: { shown: "problem", message: "The disk is full." } }],
		"added, but the class list cannot be read": unread,
	};
	for (const [end, messages] of Object.entries(ends)) {
		assert.equal(run(addingOnItsPage(), ...messages).workspace.tab, "files", end);
	}
	assert.match(texts(view(run(addingOnItsPage(), ...failed).workspace)), /0 of 1 file added\..*baltic-towns\.pdf cannot be opened\./);
	const onFiles = run(addingOnItsPage(), ...unread).workspace;
	assert.match(texts(view(onFiles)), /1 of 1 file added\./);
	assert.doesNotMatch(texts(view(run(onFiles, { kind: "tab", tab: "ask" }).workspace)), /Adding files/, "a class list that cannot be read ends the wait too");

	const place = ({ chosen, tab, making }: Workspace): unknown[] => [chosen, tab, making];
	for (const end of [failed, unread]) {
		const after = (meanwhile: Message): Workspace => run(addingOnItsPage(), meanwhile, ...end).workspace;
		assert.deepEqual(place(after({ kind: "tab", tab: "review" })), ["Medieval Trade", "review", false]);
		assert.deepEqual(place(after({ kind: "pick", className: given.hydrology })), [given.hydrology, "ask", false]);
		assert.deepEqual(place(after({ kind: "home" })), [undefined, "ask", false]);
		assert.deepEqual(place(after({ kind: "making", open: true })), ["Medieval Trade", "files", true]);
	}
});

test("empty class on Ask (issue #418): it says what to add, its Add files button adds files as the + menu does, and there is no message box until a file is in", () => {
	const empty = pick(loaded, "Medieval Trade").workspace;
	const shown = view(empty);
	const block = only(withClass(shown, "empty"));
	assert.equal(texts(block), "Medieval Trade has no files yetAdd the PDF and PowerPoint files for this class. Fathom answers only from them.Add files");
	assert.deepEqual(withClass(shown, "composer"), []);

	const old = run(empty, { kind: "chat", className: "Medieval Trade", conversation: 1 });
	const chat = run(old.workspace, { kind: "shown", className: "Medieval Trade", ticket: lastTicket(old.requests), view: given.hydrologyConversation1 }).workspace;
	const box = questionBox(chat);
	assert.equal(box.attrs["placeholder"], "Add a file first, then ask about Medieval Trade");
	assert.equal(box.attrs["disabled"], "");
	assert.equal(sendButton(chat).attrs["disabled"], "");
	assert.deepEqual(ask(chat, "Why did the Hanseatic League decline?").requests, []);

	const menu = run(chat, clicked(labelled(view(chat), "Add or choose files"))).workspace;
	const fromMenu = only(withClass(view(menu), "menu-item").filter((each) => texts(each).startsWith("Add files")));
	assert.equal(fromMenu.attrs["disabled"], undefined);
	const fromButton = run(empty, clicked(button(block, "Add files")));
	assert.deepEqual(fromButton.requests, [{ call: "chooseFiles" }]);
	assert.deepEqual(fromButton.workspace.importing, run(menu, clicked(fromMenu)).workspace.importing);
	assert.equal(button(only(withClass(view(fromButton.workspace), "empty")), "Add files").attrs["disabled"], "");

	const hansa = { id: "d-7e10", filename: "hanseatic-league.pdf", length: "12 pages", unit: "page" as const, pageCount: 12, addedAt: "2026-12-16T15:00:00+00:00", firstPage: "The Hanseatic League Lecture 9 Merchant towns of the Baltic joined to protect their trade." };
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const classes = listed.map((each) => (each.name === "Medieval Trade" ? { ...each, files: [hansa] } : each));
	const filed = run(empty, { kind: "classes", view: { shown: "classes", classes } }).workspace;
	const ready = questionBox(filed);
	assert.equal(ready.attrs["disabled"], undefined);
	assert.equal(ready.attrs["placeholder"], "What are the main ideas in hanseatic league?");
	assert.deepEqual(withClass(view(filed), "empty-lead"), []);
	assert.deepEqual(ask(filed, "Why did the Hanseatic League decline?").requests.map((each) => each.call), ["ask"]);
	assert.equal(only(nodes(view(inHydrology), (each) => each.tag === "textarea")).attrs["disabled"], undefined);
	assert.equal(noFiles(opening, "Medieval Trade"), false);
});

test("new chat page: the box sits under the title only until the chat has something in it, and the line under the title opens Files", () => {
	const inTheMiddle = (now: Workspace): boolean => withClass(view(now), "begin").length === 1;
	assert.equal(inTheMiddle(inHydrology), true);
	assert.equal(inTheMiddle(inConversation1()), false);
	assert.equal(run(inHydrology, clicked(only(withClass(view(inHydrology), "holds")))).workspace.tab, "files");

	const asked = ask(inHydrology, "What is base flow?").workspace;
	const refused = run(asked, { kind: "asked", view: given.askProblem }).workspace;
	const opened = reopen(listedHydrology, 1).workspace;
	for (const now of [asked, refused, opened, broughtBack(leftByQuit).workspace]) {
		assert.equal(inTheMiddle(now), false);
		assert.equal(withClass(view(now), "composer").length, 1);
	}
	assert.equal(inTheMiddle(pick(loaded, "Medieval Trade").workspace), true);
});

test("New class closes an open row menu, so the menu does not cover the name field or keep the cursor from it", () => {
	const menu = run(inHydrology, { kind: "menu", target: { kind: "class", name: given.hydrology }, x: 10, y: 10 }).workspace;
	const making = run(menu, { kind: "making", open: true }).workspace;
	assert.equal(making.making, true);
	assert.deepEqual(withClass(view(making), "popup"), []);
});

test("refused class name: the store's refusal shows beside the name field, not as an alert over the class, and clears on the next make or pick", () => {
	const message = "A class called Hydrology already exists; choose another name.";
	const making = run(inHydrology, { kind: "making", open: true }).workspace;
	const refused = run(making, sent(only(withClass(view(making), "make")), { name: "Hydrology" }), { kind: "made", view: { shown: "problem", message } }).workspace;
	assert.equal(texts(only(withClass(view(refused), "refused"))), message);
	assert.deepEqual(withClass(view(refused), "banner"), []);

	const madeAgain = run(refused, sent(only(withClass(view(refused), "make")), { name: "Soil Science" }));
	assert.doesNotMatch(texts(view(madeAgain.workspace)), /already exists/);
	assert.doesNotMatch(texts(view(pick(refused, "Medieval Trade").workspace)), /already exists/);

	const stopped = run(inHydrology, { kind: "made", view: { shown: "stopped", message: "The tutor stopped. Quit the app and open it again." } }).workspace;
	assert.match(texts(only(withClass(view(stopped), "banner"))), /The tutor stopped\./);
});

test("refused class name, field closed: a refusal that comes back after Esc, or after a citation, a file, another tab, another class or Home was opened, shows in a passing notice", () => {
	const message = "A class called 'Hydrology' already exists; choose another name.";
	const answered = afterAnswers(given.grounded);
	const asked = run(answered, { kind: "making", open: true }, { kind: "make", name: "Hydrology" }).workspace;
	const refused: Message = { kind: "made", view: { shown: "problem", message } };
	const beside = run(asked, refused).workspace;
	assert.equal(texts(only(withClass(view(beside), "refused"))), message);
	assert.equal(beside.toast, undefined);
	const elsewhere: Record<string, Message[]> = {
		"a citation": [{ kind: "open", reply: 0, citation: given.grounded.citations[0] ?? assert.fail("the answer cites nothing") }],
		"another tab": [{ kind: "tab", tab: "files" }],
		"a file": [{ kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 1 }],
		"another class": [{ kind: "pick", className: "Medieval Trade" }],
		Home: [{ kind: "home" }],
		Esc: [{ kind: "making", open: false }],
	};
	for (const [what, messages] of Object.entries(elsewhere)) {
		const shown = view(run(asked, ...messages, refused).workspace);
		assert.deepEqual(withClass(shown, "toast-text").map(texts), [message], what);
		assert.deepEqual(withClass(shown, "make"), [], what);
	}
});

test("class list problem (old intent): a library that cannot list its classes shows the helper's words on Home, apart from the search warning", () => {
	const words = "There is no library at /Users/someone/Fathom Data/library.sqlite3.";
	const broken = run(opening, { kind: "classes", view: { shown: "problem", message: words } }).workspace;
	const withSearch = run(broken, { kind: "status", view: { shown: "problem", message: "Search is not ready.", claude: { state: "unused" } } }).workspace;
	assert.deepEqual(withClass(view(withSearch), "trouble").map(texts), [words]);
	assert.deepEqual(withClass(view(withSearch), "banner").map(texts), ["Search is not ready."]);
});

test("a library that is busy when Fathom opens: what was left from last time is asked for once its classes are shown, and only once", () => {
	const busy = run(opening, { kind: "classes", ticket: opening.classTicket, view: { shown: "problem", message: "Another window is using the library." } }, { kind: "launch" });
	assert.deepEqual(busy.requests, []);
	assert.deepEqual(withClass(view(busy.workspace), "trouble").map(texts), ["Another window is using the library."]);

	const again = run(busy.workspace, clicked(button(view(busy.workspace), "Try again")));
	assert.deepEqual(again.requests, [{ call: "listClasses", ticket: again.workspace.classTicket }]);
	assert.equal(texts(only(withClass(view(again.workspace), "home"))), texts(only(withClass(view(busy.workspace), "home"))), "the page keeps still while it tries");
	assert.equal(button(view(again.workspace), "Try again").attrs["disabled"], "");
	const stillBusy = run(again.workspace, { kind: "classes", ticket: again.workspace.classTicket, view: { shown: "problem", message: "It is still busy." } }).workspace;
	assert.deepEqual(withClass(view(stillBusy), "trouble").map(texts), ["It is still busy."]);
	assert.equal(button(view(stillBusy), "Try again").attrs["disabled"], undefined);
	assert.deepEqual(run(busy.workspace, { kind: "focused" }).requests, again.requests, "coming back to the window tries again too");
	assert.deepEqual(run(again.workspace, { kind: "focused" }).requests, [], "it is already trying");

	const open = run(again.workspace, { kind: "classes", ticket: again.workspace.classTicket, view: given.library });
	assert.ok(open.requests.some((each) => each.call === "reviewOverview"), "the reviews that are due stay unknown");
	const begun = run(open.workspace, { kind: "launch" });
	assert.deepEqual(begun.requests[0], { call: "keptQuestion" });
	assert.deepEqual(run(begun.workspace, { kind: "launch" }).requests, []);
	assert.deepEqual(run(open.workspace, { kind: "focused" }).requests, []);
	const stopped = run(opening, { kind: "classes", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	assert.equal(texts(view(stopped)).includes("Try again"), false, "trying again cannot help once the helper has stopped");
});

test("a class made before the library could be shown: what was left from last time still comes back, once, and a library that is not there yet can be started", () => {
	const missing: Message = { kind: "classes", ticket: opening.classTicket, view: { shown: "problem", message: "There is no library here. Make a class to start a new one." } };
	const making = run(opening, missing, { kind: "making", open: true });
	assert.equal(making.workspace.making, true);
	assert.deepEqual(making.requests, [{ call: "listClasses", ticket: making.workspace.classTicket }]);
	assert.ok(only(withClass(view(making.workspace), "make")));

	const made = run(making.workspace, { kind: "made", view: { shown: "made", name: "Medieval Trade", pair: 1, classes: given.library } }).workspace;
	assert.equal(made.chosen, "Medieval Trade");
	const begun = run(made, { kind: "launch" });
	assert.deepEqual(begun.requests[0], { call: "keptQuestion" });
	assert.deepEqual(run(begun.workspace, { kind: "launch" }).requests, []);
	assert.equal(run(begun.workspace, { kind: "kept", question: null }).workspace.chosen, "Medieval Trade");
	const back = broughtBack(leftByQuit, begun.workspace).workspace;
	assert.equal(back.chosen, given.hydrology);
	assert.equal(draftOf(back, given.hydrology), "What is base flow?");
	const typing = run(begun.workspace, { kind: "draft", question: "What is" }).workspace;
	const beside = broughtBack(leftByQuit, typing).workspace;
	assert.deepEqual([beside.chosen, draftOf(beside, "Medieval Trade")], ["Medieval Trade", "What is"], "words typed in the new class are not left behind");
	assert.deepEqual(unanswered(beside), leftByQuit);
	const newChat = beside.failedAsks[0]?.newChat ?? 0;
	assert.equal(askAgainButtons(run(beside, { kind: "unsaved-chat", className: given.hydrology, newChat }).workspace).length, 1);
	const elsewhere = run(begun.workspace, { kind: "tab", tab: "review" }).workspace;
	assert.deepEqual([broughtBack(leftByQuit, elsewhere).workspace.chosen, elsewhere.tab], ["Medieval Trade", "review"], "the person stays where they are");

	const stopped: KeptQuestion = { ...leftByQuit, stopped: true };
	const besideStopped = broughtBack(stopped, typing).workspace;
	assert.deepEqual(withClass(view(besideStopped), "toast-text").map(texts), ["You stopped your question in Hydrology. Go back to it to try again."]);
	assert.deepEqual(unanswered(besideStopped), stopped);
	const visited = run(besideStopped, { kind: "unsaved-chat", className: given.hydrology, newChat: besideStopped.failedAsks[0]?.newChat ?? 0 }).workspace;
	assert.equal(visited.toast, undefined, "the notice stays after the question is on screen");

	const unlisted = run(making.workspace, { kind: "made", view: { shown: "made", name: "Medieval Trade", pair: 1, classes: { shown: "problem", message: "Busy" } } }, { kind: "launch" });
	assert.equal(unlisted.requests.some((each) => each.call === "keptQuestion"), false);
	const listedLater = run(unlisted.workspace, { kind: "focused" }).workspace;
	const later = run(listedLater, { kind: "classes", ticket: listedLater.classTicket, view: given.library }, { kind: "launch" }).workspace;
	assert.equal(broughtBack(leftByQuit, later).workspace.chosen, given.hydrology);
});

test("class list refresh: when a later list fails, the classes and files stay on show, and a passing notice says why, or the banner when the tutor stopped", () => {
	const before = run(inHydrology, { kind: "tab", tab: "files" }).workspace;
	const onShow = (now: Workspace): string[] => [texts(only(withClass(view(now), "tree"))), ...withClass(view(now), "file-name").map(texts)];
	assert.match(onShow(before).join(" "), /Medieval Trade.*watershed-notes\.pdf/);

	const problem = run(before, { kind: "classes", view: { shown: "problem", message: "The library is busy." } });
	assert.deepEqual(onShow(problem.workspace), onShow(before));
	assert.equal(texts(only(withClass(view(problem.workspace), "toast"))), "The library is busy.");
	assert.deepEqual(withClass(view(problem.workspace), "banner"), []);
	assert.deepEqual(problem.requests.map((each) => each.call), ["hold"], "the notice never goes away");

	const stopped = run(before, { kind: "classes", view: { shown: "stopped", message: "The tutor stopped." } });
	assert.deepEqual(onShow(stopped.workspace), onShow(before));
	assert.equal(texts(only(withClass(view(stopped.workspace), "banner"))), "The tutor stopped.");
	assert.deepEqual(stopped.requests, []);
});

test("class list refresh: a class made while the list fails opens beside the classes already on show, and the notice says why", () => {
	const made = run(inHydrology, { kind: "made", view: { shown: "made", name: "Soil Science", pair: 3, classes: { shown: "problem", message: "The library is busy." } } });
	assert.equal(made.workspace.chosen, "Soil Science");
	assert.deepEqual(withClass(view(made.workspace), "class-toggle").map((each) => texts(only(withClass(each, "label")))), ["Hydrology", "Medieval Trade", "Cell Biology", "Soil Science"]);
	assert.equal(classMarks(view(made.workspace))["Soil Science"], "circle rgb(168, 98, 42), #e0a06a", "not the shape and colour saved with it");
	assert.equal(texts(only(withClass(view(made.workspace), "toast"))), "The library is busy.");
	assert.deepEqual(made.requests.map((each) => each.call), ["hold", "listConversations"]);
});

test("header (brief): the four pages are icons in one order, each with its name and shortcut only in a tooltip and for a screen reader, and Review's also with the questions due", () => {
	const tabs = (now: Workspace): Node[] => withClass(view(now), "tab");
	const says = (now: Workspace, name: string): (string | undefined)[] => tabs(now).map((each) => each.attrs[name]);
	assert.deepEqual(says(inHydrology, "aria-label"), ["Ask", "Review", "Map", "Files"]);
	assert.deepEqual(says(inHydrology, "data-tip"), ["Ask  ⌘1", "Review  ⌘2", "Map  ⌘3", "Files  ⌘4"]);
	assert.deepEqual(says(inHydrology, "aria-selected"), ["true", "false", "false", "false"]);
	const due = run(inHydrology, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ name: given.hydrology, due: 6, daily: 6, minutes: 5, total: 6, totalMinutes: 5, topics: [], week: [], next: null, minutesFor: [] }] } } }).workspace;
	assert.deepEqual(says(due, "aria-label"), ["Ask", "Review, 6 due", "Map", "Files"]);
	assert.deepEqual(says(due, "data-tip"), ["Ask  ⌘1", "Review \u00b7 6 due  ⌘2", "Map  ⌘3", "Files  ⌘4"]);
	assert.deepEqual(tabs(due).map(texts), ["", "", "", ""], "the bar itself shows no word, number or dot");

	const onFiles = run(inHydrology, clicked(tabs(inHydrology)[3] ?? assert.fail("there is no fourth page"))).workspace;
	assert.deepEqual(says(onFiles, "aria-selected"), ["false", "false", "false", "true"]);
	assert.equal(only(withClass(view(onFiles), "files-screen")).attrs["aria-label"], "Files");
	assert.deepEqual(tabs(loaded), []);
	assert.deepEqual(run(loaded, { kind: "tab", tab: "files" }).workspace, loaded);
});

test("header: an open chat's title is a button that opens the chat row's menu, one not saved yet is only its question, and a new chat, the other pages and Home have none", () => {
	const crumb = (now: Workspace): string => texts(only(withClass(view(now), "crumb")));
	const title = (now: Workspace): Node => only(withClass(view(now), "chat-name"));
	const open = inConversation1();
	const button = title(open);
	assert.deepEqual([button.tag, button.attrs["aria-haspopup"], button.attrs["title"], texts(button)], ["button", "menu", "What is base flow?", "What is base flow?"]);
	const item = only(withClass(view(open), "chat-item").filter((each) => texts(each) === "What is base flow?"));
	const at = { x: 276, y: 38 };
	const pressed = button.clickAt?.(at) ?? assert.fail("the title opens nothing");
	assert.deepEqual(pressed, only(withClass(item, "more")).clickAt?.(at), "the title and the chat's row open the same menu");
	assert.match(only(withClass(view(run(open, pressed).workspace), "popup")).attrs["style"] ?? "", /^left: min\(276px.*top: min\(38px/);

	const asking = ask(inHydrology, "How do I read a rating curve?").workspace;
	assert.deepEqual([title(asking).tag, title(asking).clickAt, texts(title(asking))], ["span", undefined, "How do I read a rating curve?"]);
	assert.equal(title(afterAnswers(given.grounded)).tag, "span", "a chat that is not in the list yet has nothing to rename");

	for (const now of [inHydrology, listedHydrology, ...(["review", "map", "files"] as const).map((tab) => run(open, { kind: "tab", tab }).workspace)]) {
		assert.equal(crumb(now), "", "the class name is in the class list");
		assert.equal(crumb(sidebarHidden(now)), "Hydrology", "with the class list hidden, only the class name");
	}
	assert.equal(crumb(loaded), "");
});

test("menu commands (brief): each command the Mac menu sends does its page action, and text that is not a command does nothing", () => {
	const command = (now: Workspace, name: string): Workspace => run(now, { kind: "command", command: name }).workspace;
	assert.equal(command(inHydrology, "tab-files").tab, "files");
	assert.equal(command(command(inHydrology, "tab-files"), "tab-ask").tab, "ask");
	const searchOpen = command(inHydrology, "search");
	assert.deepEqual([searchOpen.palette?.query, paletteSelected(searchOpen)], ["", 0]);
	assert.equal(command(inHydrology, "home").chosen, undefined);
	assert.equal(view(command(inHydrology, "toggle-sidebar")).attrs["data-sidebar"], "closed");
	assert.equal(command(inHydrology, "new-class").making, true);
	assert.deepEqual(run(inHydrology, { kind: "command", command: "add-files" }).requests, [{ call: "chooseFiles" }]);
	assert.equal(command(inHydrology, "tab-map").tab, "map");
	assert.equal(command(inHydrology, "tab-review").tab, "review");
	for (const unknown of ["toString", "rm -rf", ""]) {
		assert.equal(command(inHydrology, unknown), inHydrology, unknown);
	}
});

test("menu commands: Search chosen again while it is open keeps the list and the row that go with the typed words, and starts empty once it was closed", () => {
	const search = { kind: "command", command: "search" } satisfies Message;
	const typed = run(inHydrology, search, { kind: "typed", query: "class" }, { kind: "move", step: 1 }).workspace;
	const again = run(typed, search).workspace;
	assert.deepEqual([again.palette?.query, paletteSelected(again)], ["class", 1]);
	assert.deepEqual(paletteResults(again), paletteResults(typed));
	const reopened = run(again, { kind: "search", open: false }, search).workspace;
	assert.deepEqual([reopened.palette?.query, paletteSelected(reopened)], ["", 0]);
});

test("menu commands without a class (issue 887): with none made they say to make one first and open its name field, with none open they say to open one, each said once", () => {
	const home = run(inHydrology, { kind: "home" }).workspace;
	const none = run(opening, { kind: "classes", view: given.emptyLibrary }).workspace;
	const hidden = { ...none, frame: { ...none.frame, sidebarHidden: true } };
	for (const command of ["new-chat", "add-files", "tab-ask", "tab-files", "tab-review", "tab-map", "focus-question"]) {
		const making = run(hidden, { kind: "command", command }).workspace;
		assert.deepEqual([making.toast?.text, making.announcement, making.making, making.frame.sidebarHidden], ["Make a class first.", "Make a class first.", true, false], command);
		const again = run(making, { kind: "command", command }).workspace;
		assert.deepEqual([noticesOf(again).length, again.making, again.announcement === making.announcement], [1, true, false], `${command} again`);
		const open = run(home, { kind: "command", command }).workspace;
		assert.deepEqual([open.toast?.text, open.announcement, open.making, open.chosen], ["Open a class first.", "Open a class first.", false, undefined], command);
		const unread = run(opening, { kind: "classes", view: { shown: "problem", message: "The library is busy." } }, { kind: "command", command }).workspace;
		assert.deepEqual([unread.toast?.text, unread.making], ["The library is busy.", false], command);
		assert.equal(run(opening, { kind: "command", command }).workspace.toast, undefined, `${command} while the library opens`);
		assert.equal(run(inHydrology, { kind: "command", command }).workspace.toast, undefined, `${command} in a class`);
	}
});

test("Return in an empty message box and Check on an empty answer say what is missing (issue 887), and nothing while Fathom is busy", () => {
	const missing = (from: Workspace, message: Message): (string | undefined)[] => {
		const { workspace, requests } = run(from, message);
		assert.deepEqual(requests.filter((each) => each.call !== "hold"), []);
		return [workspace.toast?.text, workspace.announcement];
	};
	const twice = (words: string): string[] => [words, words];
	const send: Message = { kind: "send", question: "  " };
	assert.deepEqual(missing(inHydrology, send), twice("Type a question first."));
	assert.deepEqual(missing(run(inHydrology, { kind: "mode", mode: "example" }).workspace, send), twice("Name a topic first."));
	const guiding = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const quiet = { ...guiding, announcement: "" };
	assert.deepEqual(missing(quiet, send), twice("Type your answer first."));
	assert.deepEqual(missing(quiet, { kind: "say", text: "" }), twice("Type your answer first."));
	const example = { ...run(afterAnswers(given.solvedExample), { kind: "workOut", reply: 0 }).workspace, announcement: "" };
	assert.deepEqual(missing(example, { kind: "check", reply: 0, answer: " " }), twice("Type your answer first."));
	const checking = run(example, { kind: "check", reply: 0, answer: "3" }).workspace;
	assert.equal(run(checking, { kind: "check", reply: 0, answer: "" }).workspace.toast, undefined);
	assert.equal(run(askingInConversation1(), send).workspace.toast, undefined);
	assert.deepEqual(missing(reviewing(2), { kind: "review", message: { kind: "answer", answer: " " } }), twice("Type your answer first."));
	const reviewed = run(reviewing(2), { kind: "review", message: { kind: "answer", answer: "soil" } }, { kind: "review", message: { kind: "answer", answer: "" } }).workspace;
	assert.equal(reviewed.toast, undefined);
	const told = run(inHydrology, send).workspace;
	const goesOn: Message[] = [{ kind: "draft", question: "W" }, { kind: "tab", tab: "review" }, { kind: "pick", className: given.cellBiology }, { kind: "home" }];
	for (const next of goesOn) {
		const { toast, announcement } = run(told, next).workspace;
		assert.deepEqual([toast, announcement], [undefined, ""], `${next.kind} takes the words away`);
	}
	assert.equal(run(run(example, { kind: "check", reply: 0, answer: "" }).workspace, { kind: "tried", reply: 0, answer: "3" }).workspace.toast, undefined);
	assert.equal(run(reviewing(2), { kind: "review", message: { kind: "answer", answer: null } }).workspace.toast, undefined, "I don't know");
});

test("menu commands: every command closes an open row menu, and one with nothing to do leaves the window as it was", () => {
	const menu = run(inHydrology, { kind: "menu", target: { kind: "class", name: given.hydrology }, x: 10, y: 10 }).workspace;
	for (const command of ["home", "search", "new-chat", "new-class", "add-files", "tab-ask", "tab-files", "tab-review", "tab-map", "focus-question", "toggle-sidebar", "back"]) {
		assert.deepEqual(withClass(view(run(menu, { kind: "command", command }).workspace), "popup"), [], command);
	}
	assert.equal(run(inHydrology, { kind: "command", command: "back" }).workspace, inHydrology);
});

test("search (brief): Cmd-K lists actions, classes and chats, typing narrows them, the arrows move and choosing opens the match, and Escape closes it", () => {
	const open = run(listedHydrology, { kind: "search", open: true }).workspace;
	const labels = (now: Workspace): string[] => withClass(view(now), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option").map((item) => texts(only(withClass(item, "label")))));
	assert.deepEqual(labels(open).slice(0, 9), ["Ask Hydrology", "Home", "New class", "New chat", "Add files", "Ask", "Review", "Map", "Files"]);

	const chatFound = run(open, { kind: "typed", query: "losing" }).workspace;
	assert.deepEqual(labels(chatFound), [given.flagged.question, "Ask Hydrology: \u201closing\u201d"]);

	const typed = run(open, { kind: "typed", query: "cell" }).workspace;
	assert.deepEqual(labels(typed), ["Cell Biology", "cell-structure.pdf", "Ask Hydrology: \u201ccell\u201d"]);
	const chosen = run(typed, { kind: "choose" });
	assert.equal(chosen.workspace.chosen, given.cellBiology);
	assert.equal(chosen.workspace.palette, undefined);

	const moved = run(open, { kind: "move", step: 1 }, { kind: "move", step: 1 }, { kind: "choose" });
	assert.equal(moved.workspace.making, true);
	const hidden = run(open, { kind: "typed", query: "sidebar" }, { kind: "choose" });
	assert.equal(view(hidden.workspace).attrs["data-sidebar"], "closed");

	const chat = run(listedHydrology, { kind: "search", open: true }, { kind: "typed", query: "losing" }, { kind: "choose" });
	assert.deepEqual(chat.requests, [
		{ call: "listConversations", className: "Medieval Trade", ticket: 2 },
		{ call: "listConversations", className: given.cellBiology, ticket: 3 },
		{ call: "askedQuestions" },
		{ call: "findPages", query: "", className: given.hydrology, without: [], look: 0 },
		{ call: "pauseInTyping", query: "losing" },
		{ call: "restAfterTyping", typed: 1 },
		{ call: "showConversation", className: given.hydrology, conversation: 3, ticket: 4 },
	]);
	const searched = run(loaded, { kind: "search", open: true });
	assert.deepEqual(
		searched.requests.map((request) => request.call === "listConversations" && request.className),
		[given.hydrology, "Medieval Trade", given.cellBiology, false, false],
	);

	assert.equal(run(open, { kind: "search", open: false }).workspace.palette, undefined);
	const waiting = searching(opening, "zzzzqq");
	assert.match(texts(view(waiting)), /Looking through your questions/);
	assert.equal(run(waiting, { kind: "choose" }).workspace.palette?.query, "zzzzqq");
	const none = run(waiting, { kind: "questionsRead", view: { shown: "questions", questions: [] } }).workspace;
	assert.match(texts(view(none)), /Nothing matches/);
	assert.equal(run(none, { kind: "choose" }).workspace.palette, undefined);
});

const asked = (conversation: number, reply: number, question: string, className: string = given.hydrology) => ({ className, conversation, reply, question });
const saved = (...questions: ReturnType<typeof asked>[]): Message => ({ kind: "questionsRead", view: { shown: "questions", questions } });
const searchFor = (query: string, ...questions: ReturnType<typeof asked>[]): Workspace => run(listedHydrology, { kind: "search", open: true }, saved(...questions), { kind: "typed", query }).workspace;
const chatFirst = (now: Workspace, conversation: number): string => summaries(now.lists[given.hydrology]?.view ?? given.hydrologyConversations).find((each) => each.number === conversation)?.firstQuestion ?? "";
const kindsFound = (now: Workspace): string[] => paletteResults(now).map(({ label, message }) => `${message.kind}: ${label}`);

test("search: a question asked later in a saved chat is found, with its chat and class, and choosing it opens that chat at the question", () => {
	const now = searchFor("tides", asked(2, 1, chatFirst(listedHydrology, 2)), asked(2, 3, "Do tides change the water table?"), asked(9, 2, "Tides in a chat that is gone"));
	assert.deepEqual(kindsFound(now).slice(0, 2), ["question: Do tides change the water table?", "askIn: Ask Hydrology: \u201ctides\u201d"]);
	const [row] = nodes(only(withClass(view(now), "palette")), (each) => each.attrs["role"] === "option");
	assert.ok(row);
	const chat = chatFirst(now, 2);
	assert.equal(texts(only(withClass(row, "in-chat"))), `in \u201c${chat}\u201d`);
	assert.equal(texts(only(nodes(row, (each) => each.tag === "small"))), "Hydrology");
	assert.equal(row.attrs["aria-label"], `Do tides change the water table?, asked in the chat \u201c${chat}\u201d, Hydrology`);

	const opening = run(now, clicked(row));
	assert.equal(opening.workspace.palette, undefined);
	assert.deepEqual(opening.requests, [{ call: "showConversation", className: given.hydrology, conversation: 2, ticket: lastTicket(opening.requests) }]);
	const shown = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation: 2, replies: [given.grounded, given.partial, given.refusal] } }).workspace;
	assert.equal(shown.talks[given.hydrology]?.goTo?.reply, 3);
});

test("search: a chat's title comes before a question asked later, a question with the title's own words has no second row, and one chat fills three rows at most", () => {
	const title = chatFirst(listedHydrology, 1);
	const word = "base flow";
	const later = [2, 3, 4, 5, 6].map((reply) => asked(1, reply, `Base flow again, part ${String(reply)}`));
	const now = searchFor(word, asked(1, 1, title), ...later, asked(1, 7, title), asked(1, 8, "Base flow again, part 6"), asked(2, 2, "And base flow in winter?"));
	assert.match(title.toLowerCase(), /base flow/);
	assert.deepEqual(kindsFound(now).filter((each) => /^(chat|question)/.test(each)), [
		"chat: How is base flow different from quick flow?",
		`chat: ${title}`,
		"question: Base flow again, part 6",
		"question: Base flow again, part 5",
		"question: Base flow again, part 4",
		"question: And base flow in winter?",
	]);
	const [again] = paletteResults(now).filter(({ message }) => message.kind === "question");
	assert.deepEqual(again?.message, { kind: "question", className: given.hydrology, conversation: 1, reply: 8 }, "of the same words asked twice, the last one");
	const renamed = run(now, { kind: "search", open: false }, { kind: "rename-start", target: { kind: "chat", className: given.hydrology, conversation: 1 } }, { kind: "rename", name: "Winter" }, { kind: "search", open: true }, saved(asked(1, 1, title)), { kind: "typed", query: word }).workspace;
	assert.ok(kindsFound(renamed).includes(`question: ${title}`), "a chat with a name of its own is found by its first question");
});

test("search: typing a question that was asked before in the open class offers it before asking it again, and no other question does", () => {
	const now = searchFor("Do tides change the water table?", asked(2, 3, "do tides change the water table?"));
	assert.equal(paletteSelected(now), 0);
	assert.equal(kindsFound(now)[0], "question: do tides change the water table?");
	const elsewhere = searchFor("Do tides change the water table?", asked(1, 3, "do tides change the water table?", given.cellBiology));
	assert.match(kindsFound(elsewhere)[0] ?? "", /^askIn/);
});

test("search: questions that come after the first words were typed never change what Return opens, and are found from the next letter on when they would push that row out", () => {
	const chosen = (now: Workspace): string | undefined => kindsFound(now)[paletteSelected(now)];
	const typed = (query: string, steps = 0): Workspace => run(searching(listedHydrology, query), ...Array.from({ length: steps }, (): Message => ({ kind: "move", step: 1 }))).workspace;
	const tides = "Do tides change the water table?";
	for (const [before, questions] of [
		[typed("tides"), [asked(2, 3, tides)]],
		[typed(tides), [asked(2, 3, tides)]],
		[typed("losing", 1), [asked(2, 3, "Is it losing water?")]],
		[typed("hydrology"), Array.from({ length: 30 }, (_, at) => asked((at % 3) + 1, at + 2, `Hydrology question ${String(at)}`))],
	] as const) {
		const after = run(before, saved(...questions)).workspace;
		assert.ok(chosen(before) !== undefined);
		assert.equal(chosen(after), chosen(before));
	}
	assert.deepEqual(kindsFound(run(typed("tides"), saved(asked(2, 3, tides))).workspace), [`question: ${tides}`, "askIn: Ask Hydrology: \u201ctides\u201d"], "a question that leaves the row in the list is shown at once");
	const files = Array.from({ length: 12 }, (_, at): ShownFile => ({ ...notesNow, id: `d-${String(at)}`, filename: `week-${String(at)}.pdf` }));
	assert.ok(given.library.shown === "classes");
	const classes = given.library.classes.map((each) => (each.name === given.hydrology ? { ...each, files } : each));
	const many = run(listedHydrology, { kind: "classes", view: { ...given.library, classes } }).workspace;
	const last = run(searching(many, "week hydrology"), ...Array.from({ length: 10 }, (): Message => ({ kind: "move", step: 1 }))).workspace;
	const pushed = [asked(1, 2, "week one of hydrology"), asked(2, 2, "week two of hydrology")];
	const after = run(last, saved(...pushed)).workspace;
	assert.ok(chosen(last) !== undefined);
	assert.equal(chosen(after), chosen(last));
	assert.ok(kindsFound(run(after, { kind: "typed", query: "week hydrolog" }).workspace).some((each) => each.startsWith("question")));
});

const pageOf = (fileId: string, page: number, title: string[], ...snippet: string[]): FoundPage => ({ fileId, page, title, snippet });
const pagesFor = (query: string, ...pages: FoundPage[]): Message => ({ kind: "pagesFound", query, look: 0, view: { shown: "pages", pages } });
const typedIn = (from: Workspace, query: string): Workspace => run(from, { kind: "search", open: true }, saved(), { kind: "typed", query }).workspace;
const firstFile = (now: Workspace, className: string): ShownFile => {
	const [file] = filesOf(now, className);
	assert.ok(file);
	return file;
};
const pagesShown = (now: Workspace): Message[] => paletteResults(now).flatMap(({ page, message }) => (page === undefined ? [] : [message]));
const liveIn = (now: Workspace): string => texts(only(nodes(only(withClass(view(now), "palette")), (each) => each.attrs["aria-live"] === "polite")));

test("search: pages of the files are asked for once typing pauses, from the second letter on, and never for a class of no files", () => {
	const open = run(listedHydrology, { kind: "search", open: true }).workspace;
	assert.deepEqual(run(open, { kind: "typed", query: "k" }).requests, []);
	const typed = run(open, { kind: "typed", query: "kre" });
	assert.deepEqual(typed.requests, [{ call: "pauseInTyping", query: "kre" }, { call: "restAfterTyping", typed: 1 }]);
	assert.deepEqual(run(open, { kind: "typed", query: "\u9176" }).requests.map((each) => each.call), ["pauseInTyping", "restAfterTyping"], "one character can be a word in Chinese");
	const on = run(typed.workspace, { kind: "typed", query: "krebs" }).workspace;
	assert.deepEqual(run(on, { kind: "typingPaused", query: "kre" }).requests, [], "it waits for the last letter");
	assert.deepEqual(run(on, { kind: "typingPaused", query: "krebs" }).requests, [{ call: "findPages", query: "krebs", className: given.hydrology, without: [], look: 0 }]);
	assert.deepEqual(run(run(on, { kind: "search", open: false }).workspace, { kind: "typingPaused", query: "krebs" }).requests, []);
	const home = run(listedHydrology, { kind: "home" }, { kind: "search", open: true }, { kind: "typed", query: "krebs" }, { kind: "typingPaused", query: "krebs" });
	assert.deepEqual(home.requests.at(-1), { call: "findPages", query: "krebs", without: [], look: 0 });
	assert.ok(given.library.shown === "classes");
	const bare = run(listedHydrology, { kind: "classes", view: { ...given.library, classes: given.library.classes.map((each) => ({ ...each, files: [] })) } }).workspace;
	const asks = run(bare, { kind: "search", open: true }, { kind: "typed", query: "krebs" });
	assert.ok(asks.requests.every((each) => each.call !== "findPages" && each.call !== "pauseInTyping"));
});

test("search: pages stand below every other row under their own heading, with the words found marked and a name a screen reader can say", () => {
	const now = typedIn(listedHydrology, "krebs");
	const here = firstFile(now, given.hydrology);
	const there = firstFile(now, given.cellBiology);
	const before = paletteResults(now);
	const after = run(now, pagesFor("krebs", pageOf(here.id, 4, ["", "Krebs", " cycle"], "The ", "Krebs", " cycle <b>takes</b> place\u2026"), pageOf(there.id, 2, [], "\u2026before the ", "Krebs", " cycle"))).workspace;
	assert.deepEqual(paletteResults(after).slice(0, before.length), before);
	assert.equal(paletteSelected(after), paletteSelected(now));
	const list = only(nodes(view(after), (each) => each.attrs["id"] === "palette-results"));
	const items = nodes(list, (each) => each.tag === "li");
	assert.deepEqual(items.map((each) => each.attrs["role"]), [...before.map(() => "option"), "presentation", "option", "option"]);
	assert.equal(texts(items[before.length] ?? list), "In your files");
	const [first, second] = items.slice(-2);
	assert.ok(first && second);
	assert.equal(first.attrs["aria-label"], `Krebs cycle, ${here.filename}, ${here.unit} 4, The Krebs cycle <b>takes</b> place\u2026`);
	assert.equal(second.attrs["aria-label"], `\u2026before the Krebs cycle, ${there.filename}, ${there.unit} 2, ${given.cellBiology}`);
	assert.deepEqual(nodes(first, (each) => each.tag === "mark").map(texts), ["Krebs", "Krebs"]);
	assert.match(texts(first), /cycle <b>takes<\/b> place/, "the page's words are text, whatever they hold");
	assert.deepEqual(nodes(first, (each) => each.tag === "b"), []);
	assert.deepEqual([first, second].map((each) => nodes(each, (one) => one.tag === "small").map(texts)), [[], [given.cellBiology]]);
});

test("search: a page chosen with Return or a click opens its file there, from the class, from Home, from another class and from another tab", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const from = [listedHydrology, run(listedHydrology, { kind: "home" }).workspace, run(listedHydrology, { kind: "pick", className: given.cellBiology }).workspace, run(listedHydrology, { kind: "tab", tab: "map" }).workspace];
	for (const start of from) {
		const now = run(typedIn(start, "krebs"), pagesFor("krebs", pageOf(file.id, 2, ["", "Krebs", " cycle"]))).workspace;
		const at = paletteResults(now).findIndex(({ page }) => page !== undefined);
		const byKey = run(now, { kind: "move", step: -1 }, { kind: "choose" });
		const byClick = run(now, { kind: "choose", at });
		for (const { workspace, requests } of [byKey, byClick]) {
			assert.deepEqual([workspace.palette, workspace.chosen, workspace.tab, workspace.viewing?.id, workspace.viewing?.page, workspace.lastPages[file.id]], [undefined, given.hydrology, "files", file.id, 2, 2]);
			assert.deepEqual(requests.filter((each) => each.call === "readPage").map(({ page }) => page), [2]);
		}
	}
});

test("search: the pages of the last reply stay as they are until the next one, a reply for older words changes nothing, and a picked page stays picked", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const krebs = pageOf(file.id, 2, ["", "Kre", "bs cycle"], "One turn releases carbon dioxide");
	const other = pageOf(file.id, 1, ["Overview"], "Then the ", "Kre", "bs cycle");
	const now = run(typedIn(listedHydrology, "kre"), pagesFor("kre", krebs, other)).workspace;
	let grown = now;
	for (const query of ["kre ", "kre is", "what is the kre", "osmosis"]) {
		grown = run(grown, { kind: "typed", query }).workspace;
		assert.deepEqual(pagesShown(grown), pagesShown(now), query);
	}
	assert.deepEqual(pagesShown(run(grown, pagesFor("osmosis")).workspace), []);
	for (const query of ["k", ""]) {
		assert.deepEqual(pagesShown(run(now, { kind: "typed", query }, { kind: "typed", query: "osmosis" }).workspace), [], "an emptied box starts anew");
	}
	const top = run(typedIn(askingInConversation1(), "zzk"), pagesFor("zzk", krebs), { kind: "typed", query: "zzkx" }).workspace;
	assert.deepEqual([paletteSelected(top), run(top, { kind: "choose" }).workspace], [-1, top], "Return waits for the pages of the newer words");
	const opened = run(top, { kind: "move", step: 1 }, { kind: "choose" }).workspace;
	assert.deepEqual([opened.viewing?.id, opened.viewing?.page], [file.id, 2], "a page the student moved to opens at once");
	assert.equal(run(grown, pagesFor("kre", other)).workspace, grown);
	const picked = run(now, { kind: "move", step: -1 }).workspace;
	const row = (each: Workspace): Message | undefined => paletteResults(each)[paletteSelected(each)]?.message;
	assert.deepEqual(row(picked), { kind: "open-file", className: given.hydrology, id: file.id, page: 1 });
	assert.deepEqual(row(run(picked, pagesFor("kre", other, krebs)).workspace), row(picked));
});

test("search: pages of a file or class whose delete waits for its Undo are not shown, and are back with the Undo", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const now = run(typedIn(listedHydrology, "krebs"), pagesFor("krebs", pageOf(file.id, 2, ["", "Krebs"]), pageOf("no such file", 1, ["", "Krebs"]))).workspace;
	assert.equal(pagesShown(now).length, 1);
	for (const target of [{ kind: "file", className: given.hydrology, id: file.id, filename: file.filename }, { kind: "class", name: given.hydrology }] as const) {
		const gone = run(now, { kind: "remove", target }).workspace;
		assert.deepEqual(pagesShown(gone), []);
	}
	const renamed = run(now, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(pagesShown(renamed), [{ kind: "open-file", className: "Rivers", id: file.id, page: 2 }]);
});

test("search: that nothing was found is said once, and not before the files were looked through", () => {
	const waits = askingInConversation1();
	const now = typedIn(waits, "zzzzqq");
	assert.deepEqual(paletteResults(now), []);
	assert.match(texts(view(now)), /Looking through your files\u2026/);
	assert.equal(liveIn(now), "");
	assert.equal(run(now, { kind: "choose" }).workspace, now, "Return waits for the files");
	const none = run(now, pagesFor("zzzzqq")).workspace;
	assert.match(texts(view(none)), /Nothing matches/);
	assert.equal(liveIn(none), "Nothing matches");
	const more = run(none, { kind: "typed", query: "zzzzqqq" }).workspace;
	assert.equal(liveIn(more), "Nothing matches", "it stays as it was, so it is not said again");
	assert.doesNotMatch(texts(only(nodes(view(more), (each) => each.attrs["id"] === "palette-results"))), /Nothing matches/);
	assert.equal(liveIn(run(more, pagesFor("zzzzqqq")).workspace), "Nothing matches");
	const found = run(more, pagesFor("zzzzqqq", pageOf(firstFile(waits, given.hydrology).id, 1, [], "zzzzqqq"))).workspace;
	assert.equal(liveIn(found), "");
	const failed = run(now, { kind: "pagesFound", query: "zzzzqq", look: 0, view: { shown: "problem", message: "The class could not be searched." } }).workspace;
	assert.deepEqual([liveIn(failed), failed.toast], ["Nothing matches", undefined]);
});

test("search: files whose delete waits for its Undo are left out of what is asked for, and an open Search looks again when files come or go", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const target = { kind: "file", className: given.hydrology, id: file.id, filename: file.filename } as const;
	const looks = ({ requests }: { requests: Request[] }): Request[] => requests.filter((each) => each.call === "findPages");
	const deleted = run(listedHydrology, { kind: "remove", target }).workspace;
	const asked = run(typedIn(deleted, "atp"), { kind: "typingPaused", query: "atp" });
	assert.deepEqual(looks(asked), [{ call: "findPages", query: "atp", className: given.hydrology, without: [file.id], look: 0 }]);
	const none = run(asked.workspace, pagesFor("atp")).workspace;
	const undone = run(none, { kind: "undo" });
	assert.deepEqual(looks(undone), [{ call: "findPages", query: "atp", className: given.hydrology, without: [], look: 1 }]);
	const found = pageOf(file.id, 2, ["", "ATP"]);
	assert.equal(run(undone.workspace, pagesFor("atp", found)).workspace, undone.workspace, "a reply from before the files changed");
	assert.equal(pagesShown(run(undone.workspace, { ...pagesFor("atp", found), look: 1 } as Message).workspace).length, 1);
	assert.ok(given.library.shown === "classes");
	const more = { ...given.library, classes: given.library.classes.map((each) => (each.name === given.hydrology ? { ...each, files: [...each.files, { ...file, id: "new file", filename: "Rocks.pdf" }] } : each)) };
	const searching = run(typedIn(listedHydrology, "obsidian"), pagesFor("obsidian")).workspace;
	const added = run(searching, { kind: "classes", view: more });
	assert.deepEqual(looks(added), [{ call: "findPages", query: "obsidian", className: given.hydrology, without: [], look: 1 }]);
	assert.deepEqual(looks(run(added.workspace, { kind: "classes", view: { ...more } })), [], "the same files are not looked through again");
	assert.deepEqual(looks(run(typedIn(listedHydrology, "o"), { kind: "classes", view: more })), []);
});

test("search: a reply for newer words highlights its first page, and never moves the highlight from a page the student moved to", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const [first, second] = [1, 2].map((page) => pageOf(file.id, page, ["", "Zzkrebs", ` ${String(page)}`]));
	assert.ok(first && second);
	const now = run(typedIn(askingInConversation1(), "zzk"), pagesFor("zzk", first)).workspace;
	assert.equal(paletteSelected(now), 0);
	const more = run(now, { kind: "typed", query: "zzkr" }).workspace;
	assert.equal(paletteSelected(run(more, pagesFor("zzkr", second)).workspace), 0);
	const moved = run(more, { kind: "move", step: 1 }).workspace;
	assert.equal(paletteSelected(run(moved, pagesFor("zzkr", second, first)).workspace), 1);
	const gone = run(moved, pagesFor("zzkr", second)).workspace;
	assert.equal(paletteSelected(gone), -1);
	assert.equal(run(gone, { kind: "choose" }).workspace, gone);
	assert.equal(paletteSelected(run(gone, { kind: "move", step: 1 }).workspace), 0);
});

test("search: how many pages came is said once, when typing has rested, and never over words said a moment ago", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const pages = [1, 2].map((page) => pageOf(file.id, page, ["", "Krebs"]));
	const quiet = typedIn({ ...listedHydrology, announcement: "" }, "krebs");
	const now = run(quiet, pagesFor("krebs", ...pages)).workspace;
	assert.equal(now.announcement, "", "not while the next letter may come");
	const told = run(now, { kind: "typingRested", typed: 1, at: 0 }).workspace;
	assert.equal(told.announcement, "2 pages in your files");
	assert.equal(run(told, { kind: "typingRested", typed: 1, at: 0 }).workspace.announcement, told.announcement);
	const more = run(told, { kind: "typed", query: "krebs " }).workspace;
	assert.equal(more.announcement, "");
	assert.equal(run(more, pagesFor("krebs ", ...pages), { kind: "typingRested", typed: 1, at: 0 }).workspace.announcement, "", "a rest before the last letter");
	assert.deepEqual(run(quiet, { kind: "typingRested", typed: 1, at: 0 }).requests, [{ call: "restAfterTyping", typed: 1 }], "the pages are not in yet");
	assert.equal(run(quiet, pagesFor("krebs"), { kind: "typingRested", typed: 1, at: 0 }).workspace.announcement, "");
	assert.equal(run(told, { kind: "search", open: false }).workspace.announcement, "");

	const answered = { ...now, announcement: "Answer ready, 3 sources.", announcedAt: 10_000 };
	const rested = (at: number): Message => ({ kind: "typingRested", typed: 1, at });
	const waits = run(answered, rested(11_500));
	assert.equal(waits.workspace.announcement, answered.announcement);
	assert.deepEqual(waits.requests, [{ call: "restAfterTyping", typed: 1, wait: 2500 }], "four seconds from when they were said");
	assert.equal(run(answered, rested(14_000)).workspace.announcement, "2 pages in your files");

	const again = run(now, { kind: "search", open: false }, { kind: "search", open: true }, { kind: "typed", query: "krebs" }, pagesFor("krebs", ...pages)).workspace;
	assert.equal(run(again, rested(0)).workspace, again, "a rest from the Search that was closed");
	assert.equal(run(again, { ...rested(0), typed: 2 } as Message).workspace.announcement, "2 pages in your files");
});

test("search: which files to leave out is worked out in one pass over them", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	let reads = 0;
	const files = Array.from({ length: 1000 }, (_, at) => ({
		...file,
		get id() {
			reads += 1;
			return `file ${String(at)}`;
		},
	}));
	assert.ok(given.library.shown === "classes");
	const many: Workspace = { ...listedHydrology, classes: { ...given.library, classes: given.library.classes.map((each) => ({ ...each, files: each.name === given.hydrology ? files : [] })) } };
	const typed = typedIn(many, "krebs");
	reads = 0;
	assert.deepEqual(run(typed, { kind: "typingPaused", query: "krebs" }).requests, [{ call: "findPages", query: "krebs", className: given.hydrology, without: [], look: 0 }]);
	assert.ok(reads < 20 * files.length, `${String(reads)} reads`);
});

test("search: a question keeps Ask first, with the pages below", () => {
	const file = firstFile(listedHydrology, given.hydrology);
	const now = run(typedIn(listedHydrology, "What is the Krebs cycle?"), pagesFor("What is the Krebs cycle?", pageOf(file.id, 2, ["", "Krebs", " ", "cycle"]))).workspace;
	assert.deepEqual(paletteResults(now).map(({ message }) => message.kind).filter((each, at, all) => all.indexOf(each) === at), ["askIn", "open-file"]);
	assert.equal(paletteSelected(now), 0);
});

test("search from Home with fifteen classes: questions asked in chats take the three places under the Ask rows, and Enter opens a chat only when the very question typed was asked there", () => {
	assert.ok(given.library.shown === "classes");
	const [filled] = given.library.classes;
	assert.ok(filled);
	const names = [given.hydrology, ...Array.from({ length: 14 }, (_, at) => `Class ${String(at)}`)];
	const shelf: ClassesView = { ...given.library, classes: names.map((name) => ({ ...filled, name })) };
	const home = run(listedHydrology, { kind: "home" }, { kind: "classes", view: shelf }).workspace;
	const tides = [asked(1, 2, "What slows tides?"), asked(2, 3, "Why do tides change?"), asked(2, 4, "Tides at night?"), asked(3, 2, "Tides again?")];
	const at = (query: string, ...questions: ReturnType<typeof asked>[]): Workspace => run(home, { kind: "search", open: true }, saved(...questions), { kind: "typed", query }).workspace;
	const kinds = (now: Workspace): string[] => paletteResults(now).map(({ message }) => message.kind);

	const waits = at("tides?", ...tides);
	assert.deepEqual(kinds(waits), [...names.map(() => "askIn"), "question", "question", "question"]);
	assert.equal(paletteSelected(waits), -1);
	const pressed = run(waits, { kind: "choose" });
	assert.deepEqual([pressed.workspace, pressed.requests], [waits, []]);

	for (const query of ["why do tides change?", "Why do tides change?"]) {
		const again = at(query, ...tides);
		assert.equal(paletteSelected(again), 0);
		assert.deepEqual(kinds(again).slice(0, 2), ["question", "askIn"]);
		const opened = run(again, { kind: "choose" });
		assert.deepEqual(opened.requests.map(({ call }) => call), ["showConversation"], "it opens the chat and asks nothing");
	}
	assert.equal(paletteSelected(at("ما سبب المد؟", asked(2, 3, "ما سبب المد؟"))), 0);
	assert.equal(paletteSelected(at("ما سبب المد؟", asked(2, 3, "ما سبب المد والجزر؟"))), -1);

	const waiting = run(home, { kind: "search", open: true }, { kind: "typed", query: "Why do tides change?" }).workspace;
	const late = run(waiting, saved(...tides)).workspace;
	assert.deepEqual([paletteSelected(waiting), paletteSelected(late)], [-1, -1], "questions that come late do not make Enter open a chat");
	assert.deepEqual(run(late, { kind: "choose" }).requests, []);
	assert.equal(paletteSelected(run(late, { kind: "typed", query: "Why do tides change? " }).workspace), 0);
});

test("search: while an answer is on its way, a question found in its chat is gone to, and one found in another chat of the class opens that chat there", () => {
	const asking = askingInConversation1();
	const chooses = (from: Workspace, conversation: number): ReturnType<typeof run> => {
		const now = run(from, { kind: "search", open: true }, saved(asked(1, 2, "Do tides change it?"), asked(2, 2, "Do tides reach clay?")), { kind: "typed", query: "tides" }).workspace;
		return run(now, { kind: "choose", at: paletteResults(now).findIndex(({ message }) => message.kind === "question" && message.conversation === conversation) });
	};
	const { reading } = readingPictured().workspace;
	assert.ok(reading);
	const beside = chooses({ ...asking, reading }, 1).workspace;
	assert.deepEqual([beside.reading, withClass(view(beside), "source-panel")], [undefined, []], "an open source closes, so the question is not read beside it");
	for (const from of [asking, run(asking, { kind: "tab", tab: "files" }).workspace, run(asking, { kind: "home" }).workspace]) {
		const { workspace: here, requests } = chooses(from, 1);
		assert.deepEqual([here.chosen, here.tab, here.palette, here.toast, here.asking], [given.hydrology, "ask", undefined, undefined, asking.asking]);
		assert.equal(here.talks[given.hydrology]?.goTo?.reply, 2);
		assert.equal(here.talks[given.hydrology].replies, asking.talks[given.hydrology]?.replies);
		assert.ok(requests.every((each) => each.call !== "showConversation"));
		const { workspace: other, requests: loads } = chooses(from, 2);
		assert.deepEqual([other.toast, other.palette, other.tab, other.chosen, talkOf(other, given.hydrology).conversation, talkOf(other, given.hydrology).goTo?.reply], [undefined, undefined, "ask", given.hydrology, 2, 2]);
		assert.deepEqual(loads.flatMap((each) => (each.call === "showConversation" ? [each.conversation] : [])), [2]);
		const back = chooses(other, 1);
		assert.deepEqual([talkOf(back.workspace, given.hydrology).goTo?.reply, talkOf(back.workspace, given.hydrology).replies, back.requests.filter((each) => each.call === "showConversation")], [2, asking.talks[given.hydrology]?.replies, []]);
	}
});

test("search: a chat that did not load still goes to the question found in it once it opens, and another chat does not", () => {
	const chosen = run(searchFor("tides", asked(2, 3, "Do tides change it?")), { kind: "choose" });
	const failed = run(chosen.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(chosen.requests), view: { shown: "problem", message: "It could not be read." } }).workspace;
	const goTo = failed.talks[given.hydrology]?.goTo;
	assert.equal(goTo?.reply, 3);
	assert.equal(run(failed, { kind: "chat", className: given.hydrology, conversation: 2 }).workspace.talks[given.hydrology]?.goTo, goTo);
	assert.equal(run(failed, { kind: "chat", className: given.hydrology, conversation: 1 }).workspace.talks[given.hydrology]?.goTo, undefined);
});

test("search: questions stay found when their class is renamed or their chat is moved while Search is open", () => {
	const open = run(listedHydrology, { kind: "search", open: true }, saved(asked(2, 3, "Do tides change it?")), { kind: "typed", query: "tides" }).workspace;
	const relisted = (now: Workspace, className: string, view: ConversationsView): Workspace => run(now, { kind: "listed", className, ticket: now.lists[className]?.newest ?? 0, view }).workspace;
	assert.ok(given.library.shown === "classes" && given.hydrologyConversations.shown === "conversations");
	const [chat] = given.hydrologyConversations.conversations.filter((each) => each.number === 2);
	assert.ok(chat);
	const renamed = run(open, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(renamed.palette?.questions, [asked(2, 3, "Do tides change it?", "Rivers")]);
	const moving = run(open, { kind: "moved", from: given.hydrology, number: 2, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	const there = relisted(moving, given.cellBiology, { ...given.hydrologyConversations, className: given.cellBiology, conversations: [{ ...chat, number: 7 }] });
	assert.deepEqual(paletteResults(there).filter(({ message }) => message.kind === "question").map(({ message }) => message), [{ kind: "question", className: given.cellBiology, conversation: 7, reply: 3 }]);
});

test("search: the saved questions are read once each time Search opens and let go when it closes, and a read that fails is told and leaves the rest of Search", () => {
	const open = run(listedHydrology, { kind: "search", open: true });
	const reads = (requests: Request[]): number => requests.filter((each) => each.call === "askedQuestions").length;
	assert.equal(reads(open.requests), 1);
	assert.equal(reads(run(open.workspace, { kind: "search", open: true }).requests), 0);
	const closed = run(open.workspace, saved(asked(2, 3, "Do tides change it?")), { kind: "search", open: false }).workspace;
	assert.equal(closed.palette, undefined);
	assert.equal(run(closed, saved(asked(2, 3, "Do tides change it?"))).workspace, closed);
	const failed = run(open.workspace, { kind: "questionsRead", view: { shown: "problem", message: "The questions could not be read." } }, { kind: "typed", query: "losing" }).workspace;
	assert.equal(failed.toast?.text, "The questions could not be read.");
	assert.match(kindsFound(failed)[0] ?? "", /^chat/);
});

test("search (review): drawing, moving and choosing share one list of twelve, so Up from the top lands on a row that is shown", () => {
	const open = run(listedHydrology, { kind: "search", open: true }).workspace;
	assert.equal(paletteResults(open).length, 12);
	const up = run(open, { kind: "move", step: -1 }).workspace;
	assert.equal(paletteSelected(up), 11);
	const rows = withClass(view(up), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option"));
	assert.equal(rows.length, 12);
	assert.equal(rows[11]?.attrs["aria-selected"], "true");
});

test("search: the field names the selected row to a screen reader as the arrows move it, and names none when nothing matches", () => {
	const named = (now: Workspace): (string | undefined)[] => {
		const palette = only(withClass(view(now), "palette"));
		return [only(nodes(palette, (each) => each.tag === "input")).attrs["aria-activedescendant"], ...nodes(palette, (each) => each.attrs["aria-selected"] === "true").map((each) => each.attrs["id"])];
	};
	const open = run(listedHydrology, { kind: "search", open: true }).workspace;
	assert.deepEqual(named(open), ["palette-option-0", "palette-option-0"]);
	assert.deepEqual(named(run(open, { kind: "move", step: 1 }).workspace), ["palette-option-1", "palette-option-1"]);
	assert.deepEqual(named(searching(opening, "zzzzqq")), [undefined]);
});

test("files tab (brief): Add files imports into the chosen class, cancelling the choice ends the wait, each file shows its reading progress, and a mixed import says which failed and why", () => {
	const asked = addFiles(inHydrology);
	assert.deepEqual(asked.requests, [{ call: "chooseFiles" }]);
	assert.match(texts(view(asked.workspace)), /Choose PDF or PowerPoint files to add…/);

	const paths = ["/Users/student/Course files/rivers-lab.pdf", "/Users/student/Course files/field-photos.pptx"];
	assert.deepEqual(run(asked.workspace, { kind: "chose", paths }).requests, [{ call: "importFiles", className: "Hydrology", paths, batch: 1 }]);
	const cancelled = run(asked.workspace, { kind: "chose", paths: [] });
	assert.deepEqual(cancelled.requests, []);
	assert.doesNotMatch(texts(view(cancelled.workspace)), /Choose PDF or PowerPoint files/);
	assert.match(texts(only(withClass(view(cancelled.workspace), "shelf"))), /watershed-notes\.pdf/);

	const adding = run(asked.workspace, { kind: "chose", paths }).workspace;
	const reading = run(adding, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress })), {
		kind: "progress",
		progress: { batch: 7, step: "started", file: "/Users/student/Course files/other-class.pdf" },
	}).workspace;
	assert.deepEqual(withClass(view(reading), "loading").map(texts), ["rivers-lab.pdfReading page 2 of 6", "field-photos.pptxStarting…"]);
	assert.deepEqual(withClass(view(reading), "fill").map((each) => each.attrs["style"]), ["width: 33%", "width: 0%"]);

	const ended = run(reading, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })));
	assert.equal(texts(only(withClass(view(ended.workspace), "added"))), "rivers-lab.pdfAdded");
	assert.match(texts(only(withClass(view(ended.workspace), "failed"))), /^PPTfield-photos\.pptxfield-photos\.pptx has no text Fathom can search/);
	for (const [name, badge] of [["notes.txt", "TXT"], ["Essay.DOCX", "DOCX"], ["scan.pdf", "PDF"], ["Reading", "FILE"], ["Lecture v1.2", "FILE"], ["essay.pages", "FILE"]] as const) {
		const refused = run(asked.workspace, { kind: "chose", paths: [`/Users/student/${name}`] }, { kind: "progress", progress: { batch: 1, step: "finished", file: `/Users/student/${name}`, imported: false, message: "Not added.", length: null } });
		assert.equal(texts(only(withClass(view(refused.workspace), "failed"))), `${badge}${name}Not added.`, "a file that was not added shows its own kind, not PDF");
	}
	const done = run(ended.workspace, { kind: "imported", view: given.mixedImportDone });
	assert.match(texts(view(done.workspace)), /1 of 2 files added\./);
	assert.deepEqual(done.requests, [{ call: "listClasses", ticket: 1 }, { call: "reviewOverview" }]);

	const refused = run(adding, { kind: "imported", view: { shown: "problem", message: "The library file is locked by another program." } });
	assert.match(texts(view(refused.workspace)), /The library file is locked by another program\./);
});

test("files being added: the Files heading counts through the files chosen or dropped, beside what the class already holds, until the adding ends", () => {
	const [towns, ports, slides] = ["/Users/someone/baltic-towns.pdf", "/Users/someone/ports.pdf", "/Users/someone/week-2.pptx"] as const;
	const heading = (now: Workspace, className: string): string => texts(only(withClass(view(run(pick(now, className).workspace, { kind: "tab", tab: "files" }).workspace), "files-title")));
	const started = (file: string): Message => ({ kind: "progress", progress: { batch: 1, step: "started", file } });
	const ended = (file: string, imported: boolean): Message => ({ kind: "progress", progress: { batch: 1, step: "finished", file, imported, message: "", length: imported ? "6 pages" : null } });

	const first = run(addFiles(pick(loaded, "Medieval Trade").workspace).workspace, { kind: "chose", paths: [towns, ports, slides] }, started(towns)).workspace;
	assert.equal(heading(first, "Medieval Trade"), "FilesAdding 1 of 3 files");
	assert.equal(heading(first, given.hydrology), "Files2 files · 12 pages · 18 slides", "another class's heading keeps to its own files");
	assert.equal(heading(run(first, ended(towns, true)).workspace, "Medieval Trade"), "FilesAdding 1 of 3 files", "a file that is in does not bring back No files yet");
	const third = run(first, ended(towns, true), started(ports), ended(ports, false), started(slides)).workspace;
	assert.equal(heading(third, "Medieval Trade"), "FilesAdding 3 of 3 files", "a refused file counts as one gone through");

	const stopping = run(third, { kind: "stop" }).workspace;
	assert.equal(heading(stopping, "Medieval Trade"), "FilesStopping…");
	const files = [{ file: towns, imported: true, message: "" }, { file: ports, imported: false, message: "" }, { file: slides, imported: false, message: "" }];
	const stopped = run(stopping, { kind: "imported", view: { shown: "done", stopped: true, className: "Medieval Trade", files } }).workspace;
	assert.match(heading(stopped, "Medieval Trade"), /Stopped\. 1 of 3 files added\.$/);
	assert.doesNotMatch(heading(stopped, "Medieval Trade"), /Adding/);

	const dropped = run(inHydrology, { kind: "drop", paths: [towns, "/Users/someone/notes.txt", slides] }, started(towns)).workspace;
	assert.equal(heading(dropped, given.hydrology), "Files2 files · 12 pages · 18 slides · Adding 1 of 2 files", "a dropped file that cannot be added is not counted");
});

test("a file whose last page is read says it is getting ready, then how far it is, until it is in", () => {
	const lab = "/Users/student/Course files/rivers-lab.pdf";
	const read = (number: number): Message => ({ kind: "progress", progress: { batch: 1, step: "read", file: lab, unit: "page", number, of: 6 } });
	const shown = (now: Workspace): { says: string; bar: Record<string, string> } => {
		const card = only(withClass(view(now), "loading"));
		return { says: texts(card), bar: only(withClass(card, "fill")).attrs };
	};
	const almost = run(addFiles(inHydrology).workspace, { kind: "chose", paths: [lab] }, read(5)).workspace;
	assert.deepEqual(shown(almost), { says: "rivers-lab.pdfReading page 5 of 6", bar: { class: "fill", style: "width: 83%" } });
	const read6 = run(almost, read(6)).workspace;
	assert.deepEqual(shown(read6), { says: "rivers-lab.pdfGetting it ready…", bar: { class: "fill moving" } });
	const ready = run(read6, { kind: "progress", progress: { batch: 1, step: "ready", file: lab, percent: 40 } }).workspace;
	assert.deepEqual(shown(ready), { says: "rivers-lab.pdfGetting it ready, 40%", bar: { class: "fill", style: "width: 40%" } });
	assert.deepEqual(nodes(view(ready), (node) => node.attrs["role"] === "status" || node.attrs["aria-live"] !== undefined).filter((node) => texts(node).includes("40%")), [], "a screen reader isn't told each new percent");
	assert.equal(ready.announcement, read6.announcement);
});

test("the bar of files being added gives reading the first half of a file and making it ready the second, and never goes back", () => {
	const paths = ["/a/one.pdf", "/a/two.pdf"];
	const steps: ImportStep[] = paths.flatMap((file): ImportStep[] => [
		{ step: "started", file },
		...[1, 2, 3, 4].map((number): ImportStep => ({ step: "read", file, unit: "page", number, of: 4 })),
		...[0, 50, 100].map((percent): ImportStep => ({ step: "ready", file, percent })),
		{ step: "finished", file, imported: true, message: "", length: "4 pages" },
	]);
	let now = run(dropping(loaded, given.hydrology, ...paths).workspace, { kind: "home" }).workspace;
	const widths = steps.map((step) => {
		now = run(now, { kind: "progress", progress: { batch: 1, ...step } }).workspace;
		return Number(/\d+/.exec(only(withClass(only(withClass(view(now), "adding")), "fill")).attrs["style"] ?? "")?.[0]);
	});
	assert.deepEqual(widths, [0, 6, 13, 19, 25, 25, 38, 50, 50, 50, 56, 63, 69, 75, 75, 88, 100, 100]);
});

test("re-added file: a file already in the class shows the tutor's words, not Added, and is not counted as added", () => {
	const notes = "/Users/student/Course files/watershed-notes.pdf";
	const lab = "/Users/student/Course files/rivers-lab.pdf";
	const alreadyIn = "watershed-notes.pdf is already in this class, so nothing was added.";
	const asked = run(addFiles(inHydrology).workspace, { kind: "chose", paths: [notes, lab] }).workspace;
	const progress: ImportProgress[] = [
		{ batch: 1, step: "started", file: notes },
		{ batch: 1, step: "finished", file: notes, imported: true, message: alreadyIn, length: null },
		{ batch: 1, step: "started", file: lab },
		{ batch: 1, step: "finished", file: lab, imported: true, message: "Added rivers-lab.pdf (6 pages).", length: "6 pages" },
	];
	const ended = run(asked, ...progress.map((each): Message => ({ kind: "progress", progress: each }))).workspace;
	assert.deepEqual(withClass(view(ended), "added").map(texts), ["rivers-lab.pdfAdded"]);
	assert.deepEqual(withClass(view(ended), "unchanged").map(texts), [`PDFwatershed-notes.pdf${alreadyIn}`]);

	const done = run(ended, {
		kind: "imported",
		view: {
			shown: "done",
			stopped: false,
			className: given.hydrology,
			files: [
				{ file: notes, imported: true, message: alreadyIn },
				{ file: lab, imported: true, message: "Added rivers-lab.pdf (6 pages)." },
			],
		},
	}).workspace;
	assert.match(texts(view(done)), /1 of 2 files added\./);
});

test("partly scanned file: the tutor's words about the pages it cannot search show under the name the file has in the class, above the class's files and under the refusal the files were added from, until the file is deleted", () => {
	const reader = "/Users/student/Course files/course-reader.pdf";
	const lab = "/Users/student/Course files/rivers-lab.pdf";
	const partly = "Added course-reader (2).pdf (41 pages). Answers cannot use 40 of its pages: scans and pictures have no text Fathom can search.";
	const saved = { id: "d-77e1", filename: "course-reader (2).pdf", length: "41 pages", unit: "page", pageCount: 41, addedAt: null, firstPage: "Course reader" } as const;
	const withSaved = given.library.shown === "classes" ? given.library.classes.map((each) => (each.name === given.hydrology ? { ...each, files: [...each.files, saved] } : each)) : [];
	const ends = (batch: number): Message[] => [
		{ kind: "progress", progress: { batch, step: "finished", file: reader, imported: true, message: partly, length: "41 pages", partlyRead: saved.id } },
		{ kind: "progress", progress: { batch, step: "finished", file: lab, imported: true, message: "Added rivers-lab.pdf (6 pages).", length: "6 pages" } },
		{ kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [{ file: reader, imported: true, message: partly }, { file: lab, imported: true, message: "Added rivers-lab.pdf (6 pages)." }] } },
		{ kind: "classes", view: { shown: "classes", classes: withSaved } },
	];
	const row = `PDFcourse-reader (2).pdf${partly}`;

	const added = run(addFiles(inHydrology).workspace, { kind: "chose", paths: [reader, lab] }, ...ends(1)).workspace;
	const files = view(added);
	assert.match(texts(files), /2 of 2 files added\./);
	assert.deepEqual(withClass(files, "file").map(texts), [row]);
	assert.ok(texts(files).indexOf(row) < texts(files).indexOf(texts(only(withClass(files, "shelf")))), "the row leads, so a class with many files does not push it out of view");
	const medieval = view(run(pick(added, "Medieval Trade").workspace, { kind: "tab", tab: "files" }).workspace);
	assert.equal(withClass(medieval, "shelf").length, 1);
	assert.deepEqual(withClass(medieval, "file"), []);

	const renamed = run(added, { kind: "renamed-file", className: given.hydrology, id: saved.id, view: { shown: "renamed", name: "week 3.pdf" } }).workspace;
	assert.deepEqual(withClass(view(renamed), "file").map(texts), [`PDFweek 3.pdf${partly}`]);
	const deleted = run(added, { kind: "remove", target: { kind: "file", className: given.hydrology, id: saved.id, filename: saved.filename } }).workspace;
	assert.deepEqual(withClass(view(deleted), "file"), [], "a deleted file's row stayed on the Files screen");
	assert.deepEqual(withClass(view(run(deleted, { kind: "undo" }).workspace), "file").map(texts), [row]);
	const gone = run(deleted, { kind: "expired", id: deleted.ticket }, { kind: "removed", id: deleted.ticket, view: { shown: "done" } }, { kind: "classes", view: given.library }).workspace;
	assert.deepEqual(withClass(view(gone), "file"), []);

	const [button] = nodes(view(afterAnswers(given.refusal)), (each) => each.tag === "button" && texts(each) === "Add files that cover it");
	assert.ok(button);
	const chat = view(run(afterAnswers(given.refusal), clicked(button), { kind: "chose", paths: [reader, lab] }, ...ends(1)).workspace);
	const refused = only(nodes(chat, (each) => each.tag === "article"));
	assert.match(texts(refused), /2 of 2 files added\./);
	assert.deepEqual(withClass(refused, "file").map(texts), [row]);
});

test("Files: why a file was not added, or why adding stopped, stands above the file cards, so a class with many files does not push it out of view", () => {
	const lab = "/Users/student/Course files/rivers-lab.pdf";
	const why = "rivers-lab.pdf cannot be opened.";
	const above = (words: string, ...ends: Message[]): void => {
		const files = view(run(addFiles(inHydrology).workspace, { kind: "chose", paths: [lab] }, ...ends).workspace);
		const shelf = texts(files).indexOf(texts(only(withClass(files, "shelf"))));
		assert.ok(texts(files).includes(words) && texts(files).indexOf(words) < shelf, words);
	};
	above(
		why,
		{ kind: "progress", progress: { batch: 1, step: "finished", file: lab, imported: false, message: why, length: null } },
		{ kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [{ file: lab, imported: false, message: why }] } },
	);
	above("The library is busy.", { kind: "imported", view: { shown: "problem", message: "The library is busy." } });
});

test("one import at a time: while files are being chosen Add files is off in every class, and files chosen while others are read wait their turn, which starts when those are in and leaves the running import its progress", () => {
	const choosing = addFiles(inHydrology).workspace;
	assert.equal(addButton(view(choosing)).attrs["disabled"], "");
	assert.equal(addButton(view(run(pick(choosing, "Medieval Trade").workspace, { kind: "tab", tab: "files" }).workspace)).attrs["disabled"], "");
	assert.deepEqual(run(choosing, { kind: "add" }).requests, []);

	const paths = [...new Set(given.mixedImport.map((progress) => progress.file))];
	const reading = run(choosing, { kind: "chose", paths }, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	const medieval = run(pick(reading, "Medieval Trade").workspace, { kind: "tab", tab: "files" }).workspace;
	const pressed = run(medieval, clicked(addButton(view(medieval))));
	assert.deepEqual(pressed.requests, [{ call: "chooseFiles" }]);
	const waiting = run(pressed.workspace, { kind: "chose", paths: ["/a/baltic-towns.pdf"] });
	assert.deepEqual(waiting.requests, [{ call: "noteWaiting", waiting: [{ className: "Medieval Trade", paths: ["/a/baltic-towns.pdf"] }] }], "a second import was sent while the first was running");
	assert.deepEqual(withClass(view(waiting.workspace), "queued").map(texts), ["baltic-towns.pdfWaiting"]);
	const backInHydrology = run(pick(waiting.workspace, given.hydrology).workspace, { kind: "tab", tab: "files" }).workspace;
	assert.deepEqual(withClass(view(backInHydrology), "loading").map(texts), ["rivers-lab.pdfReading page 2 of 6", "field-photos.pptxStarting…"]);

	const done = run(backInHydrology, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })), { kind: "imported", view: given.mixedImportDone });
	assert.deepEqual(done.requests.filter((each) => each.call === "importFiles"), [{ call: "importFiles", className: "Medieval Trade", paths: ["/a/baltic-towns.pdf"], batch: 2 }]);
	assert.match(texts(view(done.workspace)), /1 of 2 files added\./);
});

function dropping(now: Workspace, className: string, ...paths: string[]): { workspace: Workspace; requests: Request[] } {
	return run(pick(now, className).workspace, { kind: "drop", paths });
}

function sentImports(requests: Request[]): Request[] {
	return requests.filter((each) => each.call === "importFiles" || each.call === "stopImport");
}

function finishedStep(batch: number, file: string, imported = true): Message {
	return { kind: "progress", progress: { batch, step: "finished", file, imported, message: imported ? "Imported." : `${file} cannot be opened.`, length: imported ? "6 pages" : null } };
}

function endOf(className: string, files: string[], stopped = false): Message {
	return { kind: "imported", view: { shown: "done", stopped, className, files: files.map((file) => ({ file, imported: !stopped, message: "" })) } };
}

const filesPage = (now: Workspace, className: string): Node => view(run(pick(now, className).workspace, { kind: "tab", tab: "files" }).workspace);
const filesTitle = (now: Workspace, className: string): string => texts(only(withClass(filesPage(now, className), "files-title")));
const linesOf = (now: Workspace): string[] => withClass(view(now), "adding").map(texts);

test("files added while an answer is written say in every place that they wait for it, are said to be added once they are, and Stop is there meanwhile (issue 915)", () => {
	const answering = run(ask(inHydrology, "What is base flow?").workspace, { kind: "stage", stage: { stage: "writing" } }).workspace;
	const waiting = dropping(answering, "Medieval Trade", "/a/towns.pdf", "/a/ports.pdf");
	assert.deepEqual(sentImports(waiting.requests).map((each) => each.call), ["importFiles"]);
	const now = waiting.workspace;
	assert.equal(spoken(now), "2 files waiting for an answer to finish before going into Medieval Trade.");
	assert.equal(filesTitle(now, "Medieval Trade"), "Files2 files waiting for an answer to finish");
	assert.deepEqual(withClass(filesPage(now, "Medieval Trade"), "queued").map(texts), ["towns.pdfWaiting for an answer", "ports.pdfWaiting for an answer"]);
	assert.equal(nodes(filesPage(now, "Medieval Trade"), (each) => each.tag === "button" && texts(each) === "Stop adding").length, 1);
	assert.deepEqual(linesOf(pick(now, given.hydrology).workspace), ["Files for Medieval Trade2 files waiting for an answerStop"]);
	assert.match(texts(view(run(now, { kind: "tab", tab: "ask" }).workspace)), /Your files are waitingThey are added once the answer is finished\. Then you can ask about them here\./);
	const more = dropping(now, "Medieval Trade", "/a/guilds.pdf").workspace;
	assert.equal(filesTitle(more, "Medieval Trade"), "Files2 files waiting for an answer to finish \u00b7 1 more waiting");
	assert.deepEqual(linesOf(pick(more, given.hydrology).workspace), ["Files for Medieval Trade2 files waiting for an answer \u00b7 1 moreStop"]);

	const answered = run(now, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.equal(filesTitle(answered, "Medieval Trade"), "FilesAdding 1 of 2 files");
	assert.match(answered.announcement, /Adding 2 files to Medieval Trade\./);
	const reading = run(now, { kind: "progress", progress: { batch: 1, step: "started", file: "/a/towns.pdf" } }).workspace;
	assert.equal(filesTitle(reading, "Medieval Trade"), "FilesAdding 1 of 2 files");
	assert.equal(filesTitle(run(now, { kind: "stop" }).workspace, "Medieval Trade"), "FilesStopping\u2026");

	const checking = run(pick(loaded, given.hydrology).workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }).workspace;
	assert.equal(filesTitle(dropping(checking, "Medieval Trade", "/a/towns.pdf").workspace, "Medieval Trade"), "Files1 file waiting for Review to finish");
	const hint = { ...answering, asking: answering.asking && { ...answering.asking, guide: 1 } };
	assert.equal(filesTitle(dropping(hint, "Medieval Trade", "/a/towns.pdf").workspace, "Medieval Trade"), "Files1 file waiting for a hint to finish");

	const refusal = afterAnswers(given.refusal);
	const covering = run(run(refusal, clicked(button(view(refusal), "Add files that cover it"))).workspace, { kind: "chose", paths: ["/a/floods.pdf"] }).workspace;
	const behind: Workspace = { ...covering, asking: answering.asking && { ...answering.asking, className: "Medieval Trade" } };
	assert.equal(texts(only(withClass(view(behind), "import-here"))), "Waiting for an answer to finish\u2026Stop adding");
});

test("a review that waits for an answer or for files says so instead of that questions are being written, and Cancel stops it (issue 915)", () => {
	const begin: Message = { kind: "review", message: { kind: "begin", className: given.hydrology } };
	const onReview = (now: Workspace): Node => only(withClass(view(run(pick(now, given.hydrology).workspace, { kind: "tab", tab: "review" }).workspace), "review-session"));
	const answering = run(ask(inHydrology, "What is base flow?").workspace, { kind: "stage", stage: { stage: "writing" } }).workspace;
	const waiting = run(answering, begin).workspace;
	assert.equal(texts(onReview(waiting)), "Waiting for an answer to finish\u2026Cancel");
	assert.equal(texts(onReview(run(waiting, { kind: "asked", view: given.answered(given.grounded) }).workspace)), "Writing questions from your pages\u2026Stop writing");
	const adding = run(dropping(loaded, "Medieval Trade", "/a/towns.pdf").workspace, { kind: "progress", progress: { batch: 1, step: "started", file: "/a/towns.pdf" } }).workspace;
	assert.equal(texts(onReview(run(adding, begin).workspace)), "Waiting for the files being added to Medieval Trade\u2026Cancel");
	assert.equal(texts(onReview(run(loaded, begin).workspace)), "Writing questions from your pages\u2026Stop writing");

	const cancelled = run(waiting, clicked(button(onReview(waiting), "Cancel")));
	assert.equal(cancelled.workspace.review.session, undefined);
	assert.deepEqual(cancelled.requests.filter((each) => each.call === "stopReview"), [{ call: "stopReview", className: given.hydrology, work: "start" }]);
	const stop = cancelled.requests.find((each) => each.call === "stopReview") ?? assert.fail("nothing was stopped");
	const refused = run(cancelled.workspace, { kind: "stopRefused", request: stop }).workspace;
	assert.deepEqual([refused.toast?.text, texts(onReview(refused))], ["Fathom could not stop the review in Hydrology. Try again.", "Waiting for an answer to finish\u2026Cancel"]);
	const begun = run(refused, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.deepEqual([begun.toast?.text, texts(onReview(begun))], ["Fathom could not stop the review in Hydrology. Try again.", "Writing questions from your pages\u2026Stop writing"], "the words name no button, since its name has changed");
	const late: Message = { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "problem", message: "This was stopped before it was finished, and nothing was saved." } } };
	assert.equal(run(cancelled.workspace, late).workspace.review.session, undefined);
	assert.equal(run(cancelled.workspace, late).workspace.toast, undefined);
});

test("files dropped while others are read wait their turn, each for the class it was dropped on, show as waiting there, and one already on its way is not added twice", () => {
	const first = dropping(loaded, given.hydrology, "/a/one.pdf", "/a/two.pdf");
	const second = dropping(first.workspace, "Medieval Trade", "/a/towns.pdf", "/a/notes.txt");
	const third = dropping(second.workspace, given.hydrology, "/a/three.pdf", "/a/two.pdf");
	assert.deepEqual([second, third].flatMap((each) => sentImports(each.requests)), []);
	assert.equal(second.workspace.toast?.text, "Skipped 1 file that is not PDF or PowerPoint.");
	assert.equal(third.workspace.toast?.text, "\u201ctwo.pdf\u201d is already being added.");

	const reading = run(third.workspace, { kind: "progress", progress: { batch: 1, step: "started", file: "/a/one.pdf" } }).workspace;
	assert.deepEqual(withClass(filesPage(reading, given.hydrology), "queued").map(texts), ["two.pdfWaiting", "three.pdfWaiting"]);
	assert.match(filesTitle(reading, given.hydrology), /Adding 1 of 2 files \u00b7 1 more waiting$/);
	assert.deepEqual(withClass(filesPage(reading, "Medieval Trade"), "queued").map(texts), ["towns.pdfWaiting"]);
	assert.equal(filesTitle(reading, "Medieval Trade"), "Files1 file waiting to be added");

	const next = run(reading, endOf(given.hydrology, ["/a/one.pdf", "/a/two.pdf"]));
	assert.deepEqual(sentImports(next.requests), [{ call: "importFiles", className: "Medieval Trade", paths: ["/a/towns.pdf"], batch: 2 }]);
	const last = run(next.workspace, endOf("Medieval Trade", ["/a/towns.pdf"]));
	assert.deepEqual(sentImports(last.requests), [{ call: "importFiles", className: given.hydrology, paths: ["/a/three.pdf"], batch: 3 }]);
	assert.match(filesTitle(run(last.workspace, endOf(given.hydrology, ["/a/three.pdf"])).workspace, given.hydrology), /3 of 3 files added\.$/);
});

test("a file that could not be added still says why once the files that waited behind it are being added, also when its last step arrives after its import has ended", () => {
	const files = ["/a/one.pdf", "/a/broken.pdf"];
	const waiting = dropping(dropping(loaded, given.hydrology, ...files).workspace, given.hydrology, "/a/three.pdf").workspace;
	const end: Message = { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: files.map((file, at) => ({ file, imported: at === 0, message: "" })) } };
	const refused = finishedStep(1, "/a/broken.pdf", false);
	for (const order of [[refused, end], [end, refused]]) {
		const next = run(waiting, finishedStep(1, "/a/one.pdf"), ...order).workspace;
		assert.deepEqual(withClass(filesPage(next, given.hydrology), "failed").map(texts), ["PDFbroken.pdf/a/broken.pdf cannot be opened."]);
		const done = run(next, finishedStep(2, "/a/three.pdf"), endOf(given.hydrology, ["/a/three.pdf"])).workspace;
		assert.equal(withClass(filesPage(done, given.hydrology), "failed").length, 1);
		assert.match(filesTitle(done, given.hydrology), /2 of 3 files added\.$/);
	}
});

test("Stop ends the files being added and all that wait, says so with what stays, and files added after it still get their turn", () => {
	const adding = dropping(dropping(loaded, given.hydrology, "/a/one.pdf", "/a/two.pdf").workspace, "Medieval Trade", "/a/towns.pdf", "/a/ports.pdf").workspace;
	const button = only(withClass(view(adding), "act"));
	assert.equal(button.attrs["aria-label"], "Stop adding files to Hydrology, and 2 waiting files");
	const stopping = run(adding, clicked(button), { kind: "stop" });
	assert.deepEqual(sentImports(stopping.requests), [{ call: "stopImport" }]);
	const end: Message = { kind: "imported", view: { shown: "done", stopped: true, className: given.hydrology, files: [{ file: "/a/one.pdf", imported: true, message: "" }, { file: "/a/two.pdf", imported: false, message: "" }] } };
	const ended = run(stopping.workspace, end);
	assert.deepEqual(sentImports(ended.requests), []);
	assert.equal(ended.workspace.toast?.text, "Stopped. The file already added stays, and 3 were not added.");
	assert.match(filesTitle(ended.workspace, given.hydrology), /Stopped\. 1 of 2 files added\.$/);
	assert.match(filesTitle(ended.workspace, "Medieval Trade"), /Stopped\. 0 of 2 files added\.$/);

	const again = dropping(stopping.workspace, "Medieval Trade", "/a/towns.pdf");
	assert.deepEqual(sentImports(again.requests), []);
	assert.deepEqual(sentImports(run(again.workspace, end).requests), [{ call: "importFiles", className: "Medieval Trade", paths: ["/a/towns.pdf"], batch: 3 }]);
	const stoppedTwice = run(again.workspace, { kind: "stop" }, end);
	assert.deepEqual(sentImports(stoppedTwice.requests), []);

	const alone = dropping(loaded, given.hydrology, "/a/one.pdf", "/a/two.pdf").workspace;
	assert.equal(run(alone, { kind: "stop" }, end).workspace.toast, undefined, "the Files page of the class says it already");
});

test("a file that failed or was stopped and is added again is no longer listed or counted as not added, whether its lot has ended or is still being read", () => {
	const files = ["/a/one.pdf", "/a/broken.pdf"];
	const failed = [finishedStep(1, "/a/one.pdf"), finishedStep(1, "/a/broken.pdf", false)];
	const end: Message = { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: files.map((file, at) => ({ file, imported: at === 0, message: "" })) } };
	const start = dropping(dropping(loaded, given.hydrology, ...files).workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const again: Message = { kind: "drop", paths: ["/a/broken.pdf"] };
	const back: Message = { kind: "pick", className: given.hydrology };
	for (const [order, messages] of Object.entries({ "its lot had ended": [...failed, end, back, again], "its lot was being read": [...failed, back, again, end] })) {
		const queued = run(start, ...messages);
		assert.deepEqual(queued.workspace.queue.map((each) => each.paths), [["/a/broken.pdf"]], `${order}: a file already gone through can be added again`);
		assert.deepEqual(withClass(filesPage(queued.workspace, given.hydrology), "failed").map(texts), [], order);
		for (const { workspace } of [queued, run(start, ...messages.slice(0, messages.indexOf(again) + 1))]) {
			assert.equal(withClass(filesPage(workspace, given.hydrology), "queued").length, 1, `${order}: it waits once`);
		}
		const done = run(queued.workspace, endOf("Medieval Trade", ["/a/towns.pdf"]), finishedStep(3, "/a/broken.pdf"), endOf(given.hydrology, ["/a/broken.pdf"])).workspace;
		assert.deepEqual(withClass(filesPage(done, given.hydrology), "failed").map(texts), [], order);
		assert.match(filesTitle(done, given.hydrology), /\u00b7 2 of 2 files added\.$/, order);
	}

	const stopping = run(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, { kind: "stop" }).workspace;
	const same = dropping(stopping, given.hydrology, "/a/one.pdf").workspace;
	assert.equal(same.toast, undefined, "a file being stopped was called already being added");
	const next = run(same, endOf(given.hydrology, ["/a/one.pdf"], true));
	assert.deepEqual(sentImports(next.requests), [{ call: "importFiles", className: given.hydrology, paths: ["/a/one.pdf"], batch: 2 }]);
	assert.match(filesTitle(run(next.workspace, endOf(given.hydrology, ["/a/one.pdf"])).workspace, given.hydrology), /\u00b7 1 of 1 file added\.$/);
});

test("a file chooser that fails to open leaves the files being read and those waiting as they are, and files can be added again", () => {
	const reading = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const failed = run(reading, { kind: "add" }, { kind: "chooserFailed" });
	assert.deepEqual([failed.workspace.importing, failed.workspace.queue, failed.workspace.choosing], [reading.importing, reading.queue, undefined]);
	assert.deepEqual(sentImports(failed.requests), []);
	assert.deepEqual(run(failed.workspace, { kind: "add" }).requests, [{ call: "chooseFiles" }]);
});

test("files only held back by a rename or a delete that can be undone can be stopped from their class's Files page, where nothing says it twice", () => {
	const waiting = dropping({ ...loaded, changing: [{ renamed: given.hydrology }] }, given.hydrology, "/a/one.pdf").workspace;
	const page = filesPage(waiting, given.hydrology);
	assert.deepEqual(withClass(page, "adding"), []);
	const stop = only(withClass(page, "quiet-button").filter((each) => texts(each) === "Stop adding"));
	assert.equal(stop.attrs["aria-label"], "Stop adding 1 waiting file");
	const stopped = run(waiting, clicked(stop));
	assert.deepEqual([sentImports(stopped.requests), stopped.workspace.queue], [[], []]);
	assert.match(filesTitle(stopped.workspace, given.hydrology), /Stopped\. 0 of 1 file added\.$/);
	assert.equal(withClass(filesPage(waiting, "Medieval Trade"), "adding").length, 1);
});

test("Add files that cover it, pressed again while its files are read and then cancelled or given the same file, keeps their progress and Stop under the answer", () => {
	const asked = afterAnswers(given.refusal);
	const cover = (now: Workspace): Message => clicked(only(nodes(view(now), (each) => each.tag === "button" && texts(each) === "Add files that cover it")));
	const article = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.tag === "article")));
	const reading = run(asked, cover(asked), { kind: "chose", paths: ["/a/flow.pdf"] }).workspace;
	const choosing = run(reading, cover(reading)).workspace;
	assert.match(article(choosing), /Choose PDF or PowerPoint files to add/);
	for (const paths of [[], ["/a/flow.pdf"]]) {
		assert.match(article(run(choosing, { kind: "chose", paths }).workspace), /Adding files: 0 of 1 read\u2026Stop adding$/);
	}
});

test("files waiting for a class go to its new name, wait while its delete can be undone, come back with Undo and go with the class, and a file being deleted from it goes first", () => {
	const waiting = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const end = endOf(given.hydrology, ["/a/one.pdf"]);
	const target = { kind: "class", name: "Medieval Trade" } as const;

	const renaming = run(waiting, { kind: "rename-start", target }, { kind: "rename", name: "Trade" }, end);
	assert.deepEqual(sentImports(renaming.requests), []);
	const renamed = run(renaming.workspace, { kind: "renamed-class", name: "Medieval Trade", view: { shown: "renamed", name: "Trade" } });
	assert.deepEqual(sentImports(renamed.requests), [{ call: "importFiles", className: "Trade", paths: ["/a/towns.pdf"], batch: 2 }]);

	const refused = finishedStep(1, "/a/ports.pdf", false);
	const earlier = run(dropping(dropping(loaded, "Medieval Trade", "/a/ports.pdf").workspace, given.hydrology, "/a/one.pdf").workspace, refused, endOf("Medieval Trade", ["/a/ports.pdf"]), { kind: "renamed-class", name: "Medieval Trade", view: { shown: "renamed", name: "Trade" } }).workspace;
	assert.equal(withClass(filesPage(earlier, "Trade"), "failed").length, 1, "what was not added is no longer listed under the new name");

	const removed = run(waiting, { kind: "remove", target }).workspace;
	assert.equal(removed.toast?.text, "Deleted Medieval Trade. Its waiting file will not be added.");
	const held = run(removed, end);
	assert.deepEqual(sentImports(held.requests), []);
	assert.deepEqual(linesOf(held.workspace), []);
	assert.equal(sentImports(run(held.workspace, { kind: "undo" }).requests).length, 1);
	const id = removed.ticket;
	const gone = run(held.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } });
	assert.deepEqual([sentImports(gone.requests), gone.workspace.queue], [[], []]);

	const own = dropping(dropping(loaded, "Medieval Trade", "/a/towns.pdf").workspace, given.hydrology, "/a/watershed-notes.pdf").workspace;
	const file = run(own, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } }).workspace;
	const undoable = run(file, endOf("Medieval Trade", ["/a/towns.pdf"]));
	assert.deepEqual(sentImports(undoable.requests), [], "the file was added again before its delete, which would then take it away");
	assert.deepEqual(run(undoable.workspace, { kind: "expired", id: file.ticket }).requests.map((each) => each.call), ["noteWaiting", "deleteFile", "importFiles"]);
});

test("when the tutor stops, files that were waiting are not sent and their class says why; after an import that was refused the next ones go on", () => {
	const waiting = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const lost = run(waiting, { kind: "imported", view: { shown: "stopped", message: "The tutor stopped working." } });
	assert.deepEqual(sentImports(lost.requests), []);
	assert.match(texts(filesPage(lost.workspace, "Medieval Trade")), /The tutor stopped working\./);
	const refused = run(waiting, { kind: "imported", view: { shown: "problem", message: "The disk is full." } });
	assert.equal(sentImports(refused.requests).length, 1);
	assert.match(texts(filesPage(refused.workspace, given.hydrology)), /The disk is full\./);
});

test("from any page one line says which class files are being added to, how far and what waits, with Stop, but not on that class's Files page, and a screen reader hears of each import once, not of every page", () => {
	const adding = dropping(dropping(loaded, given.hydrology, "/a/one.pdf", "/a/two.pdf").workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const line = ["Adding to Hydrology1 of 2 files \u00b7 1 waitingStop"];
	const inClass = pick(adding, given.hydrology).workspace;
	for (const place of [adding, run(adding, { kind: "home" }).workspace, run(inClass, { kind: "tab", tab: "map" }).workspace, run(adding, { kind: "sidebar" }).workspace]) {
		assert.deepEqual(linesOf(place), line);
	}
	assert.deepEqual(linesOf(run(inClass, { kind: "tab", tab: "files" }).workspace), []);
	assert.equal(spoken(loaded), "");
	const page = (number: number): Message => ({ kind: "progress", progress: { batch: 1, step: "read", file: "/a/one.pdf", unit: "page", number, of: 6 } });
	const first = dropping(loaded, given.hydrology, "/a/one.pdf", "/a/two.pdf").workspace;
	assert.equal(spoken(first), "Adding 2 files to Hydrology.");
	assert.equal(spoken(adding), "1 file waiting to be added to Medieval Trade.");
	for (const now of [run(adding, page(1)).workspace, run(adding, page(6)).workspace]) {
		assert.equal(now.announcement, adding.announcement);
	}
	const loadingCard = only(withClass(filesPage(run(adding, page(3)).workspace, given.hydrology), "loading"));
	assert.deepEqual(nodes(loadingCard, (each) => each.attrs["role"] === "status"), []);
});

test("files added under an unanswered question while others are read say there that they wait, then how far they are and how many are in", () => {
	const asked = dropping(afterAnswers(given.refusal), given.cellBiology, "/a/cells.pdf").workspace;
	const refusal = pick(asked, given.hydrology).workspace;
	const [button] = nodes(view(refusal), (each) => each.tag === "button" && texts(each) === "Add files that cover it");
	assert.ok(button);
	const words = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.tag === "article")));
	const waiting = run(refusal, clicked(button), { kind: "chose", paths: ["/a/flow.pdf"] }).workspace;
	assert.match(words(waiting), /Waiting for other files to be added first/);
	const reading = run(waiting, endOf(given.cellBiology, ["/a/cells.pdf"])).workspace;
	assert.match(words(reading), /Adding files: 0 of 1 read/);
	assert.match(words(run(reading, finishedStep(2, "/a/flow.pdf"), endOf(given.hydrology, ["/a/flow.pdf"])).workspace), /1 of 1 file added\./);
});

test("a class with no files whose files are waiting says so on Ask, and a class made while files are read is asked for at once and never shows as waiting", () => {
	const adding = dropping(loaded, given.hydrology, "/a/one.pdf").workspace;
	const waiting = dropping(adding, "Medieval Trade", "/a/towns.pdf").workspace;
	assert.match(texts(only(withClass(view(waiting), "empty"))), /^Your files are waiting/);
	for (const start of [waiting, loaded]) {
		const made = run(start, { kind: "making", open: true }, { kind: "make", name: "Soil Science" }, { kind: "making", open: false });
		assert.deepEqual(made.requests.filter((each) => each.call === "addClass"), [{ call: "addClass", name: "Soil Science" }]);
		assert.deepEqual(withClass(view(made.workspace), "coming"), []);
	}
});

test("an import that ended says so only in the class it was for: another class's Files tab shows no count and no error", () => {
	const filesTab = (now: Workspace, className: string): Node => view(run(pick(now, className).workspace, { kind: "tab", tab: "files" }).workspace);
	const adding = run(addFiles(inHydrology).workspace, { kind: "chose", paths: ["/a/rivers-lab.pdf", "/a/field-photos.pptx"] }).workspace;

	const done = run(adding, { kind: "imported", view: given.mixedImportDone }).workspace;
	assert.equal(texts(only(withClass(filesTab(done, "Medieval Trade"), "files-title"))), "FilesNo files yet");
	assert.match(texts(only(withClass(filesTab(done, given.hydrology), "files-title"))), /1 of 2 files added\.$/);

	const failed = run(adding, { kind: "imported", view: { shown: "problem", message: "The disk is full." } }).workspace;
	assert.doesNotMatch(texts(filesTab(failed, "Medieval Trade")), /The disk is full\./);
	assert.match(texts(filesTab(failed, given.hydrology)), /The disk is full\./);
});

test("ask: the waiting line names the stage the helper reports, counts its citations, says it is still working after a long wait, and ignores stages once nothing is waiting", () => {
	const waitingLine = (workspace: Workspace): string => texts(only(withClass(view(workspace), "waiting")));
	const asking = ask(inHydrology, "What is base flow?").workspace;
	assert.equal(waitingLine(asking), "Looking through your 2 files…");

	assert.equal(waitingLine(run(asking, { kind: "stage", stage: { stage: "reading" } }).workspace), "Reading your follow-up…");
	const writing = run(asking, { kind: "stage", stage: { stage: "writing" } }).workspace;
	assert.equal(waitingLine(writing), "Writing the answer…");
	const checking = run(writing, { kind: "stage", stage: { stage: "checking", citations: 2 } }).workspace;
	assert.equal(waitingLine(checking), "Checking 2 citations…");
	assert.equal(waitingLine(run(writing, { kind: "stage", stage: { stage: "checking", citations: 1 } }).workspace), "Checking 1 citation…");
	assert.equal(waitingLine(run(writing, { kind: "stage", stage: { stage: "checking", citations: 0 } }).workspace), "Checking the answer…");
	const retried = run(checking, { kind: "stage", stage: { stage: "writing" } }).workspace;
	assert.equal(waitingLine(retried), "Writing the answer…");

	const late = run(checking, { kind: "late" }).workspace;
	assert.equal(waitingLine(late), "Still working…");
	assert.equal(waitingLine(run(late, { kind: "stage", stage: { stage: "writing" } }).workspace), "Still working…");

	const answered = run(checking, { kind: "asked", view: given.answered(given.grounded, 4) }).workspace;
	assert.equal(run(answered, { kind: "stage", stage: { stage: "writing" } }).workspace, answered);
	assert.equal(run(answered, { kind: "late" }).workspace, answered);
});

test("ask: a question sent while files are being added says it waits until the tutor starts it, in each way of asking and from another class", () => {
	const waitingLine = (workspace: Workspace): string => texts(only(withClass(view(workspace), "waiting")));
	const adding = run(addingToHydrology(afterAnswers(given.solvedExample)), { kind: "tab", tab: "ask" }).workspace;
	const inMode = (mode: "example" | "guide"): Workspace => ask(run(adding, { kind: "mode", mode }).workspace, "What is base flow?").workspace;
	const waiting = {
		"Answer now": ask(adding, "What is base flow?").workspace,
		"Worked example": inMode("example"),
		"Guide me": inMode("guide"),
		"a practice problem": run(adding, { kind: "practice", reply: 0 }).workspace,
		"another class": ask(pick(adding, given.cellBiology).workspace, "What is a cell wall?").workspace,
	};
	const words = "Waiting for something else to finish…";
	const begins: Message = { kind: "stage", stage: { stage: "searching" } };
	for (const [way, asked] of Object.entries(waiting)) {
		assert.equal(waitingLine(asked), words, way);
		assert.equal(waitingLine(run(asked, { kind: "late" }).workspace), words, way);
		assert.match(waitingLine(run(asked, begins).workspace), /^Looking through your \d files?…$/, way);
		assert.equal(waitingLine(run(asked, { kind: "late" }, begins).workspace), "Still working…", way);
	}
	const asked = waiting["Answer now"];
	assert.equal(waitingLine(run(asked, { kind: "imported", view: given.mixedImportDone }).workspace), "Looking through your 2 files…");
	assert.equal(waitingLine(run(asked, begins, { kind: "asked", view: given.askProblem }, { kind: "askAgain" }).workspace), words);

	const choosing = run(ask(inHydrology, "What is base flow?").workspace, { kind: "add" }, { kind: "tab", tab: "ask" }).workspace;
	assert.equal(waitingLine(choosing), "Looking through your 2 files…");
});

test("class creation while files are being added: the class is made at once and opens if the field is still open, also when the files are in first, but joins the list and leaves the student in the class they are in if it was closed", () => {
	const library = given.library.shown === "classes" ? given.library.classes : [];
	const made: Message = { kind: "made", view: { shown: "made", name: "Soil Science", pair: 3, classes: { shown: "classes", classes: [...library, { name: "Soil Science", pair: 3, pagesCited: 0, files: [] }] } } };
	const done: Message = { kind: "imported", view: given.mixedImportDone };
	const naming: Message[] = [{ kind: "making", open: true }, { kind: "make", name: "Soil Science" }];
	const sent = run(addingToHydrology(inHydrology), ...naming);
	assert.deepEqual(sent.requests.filter((each) => each.call === "addClass"), [{ call: "addClass", name: "Soil Science" }]);
	const asked = sent.workspace;
	assert.equal(texts(only(withClass(view(asked), "make"))), "");
	const early = run(asked, made).workspace;
	assert.deepEqual([early.chosen, early.importing?.result, early.toast], ["Soil Science", undefined, undefined]);
	assert.equal(run(early, done).workspace.chosen, "Soil Science");
	const waited = run(asked, done, made).workspace;
	assert.equal(waited.chosen, "Soil Science");
	assert.deepEqual(withClass(view(waited), "make"), []);
	const ticket = classTicket(run(asked, done).requests);
	const afterList = run(waited, { kind: "classes", ticket, view: given.library }).workspace;
	assert.equal(afterList.importing?.listing, false);
	assert.equal(texts(classRow(view(afterList), "Soil Science")), "Soil Science");

	const elsewhere: Record<string, Message[]> = {
		"on Files": [{ kind: "making", open: false }],
		"on the map": [{ kind: "making", open: false }, { kind: "tab", tab: "map" }],
		"in another class": [{ kind: "pick", className: given.cellBiology }],
	};
	for (const [where, moves] of Object.entries(elsewhere)) {
		const left: Workspace = run(asked, ...moves, done).workspace;
		const after: Workspace = run(left, made).workspace;
		assert.deepEqual([after.chosen, after.tab], [left.chosen, left.tab], where);
		assert.equal(texts(classRow(view(after), "Soil Science")), "Soil Science", where);
	}
	assert.equal(run(asked, { kind: "home" }, done, made).workspace.chosen, "Soil Science");
});

test("ask: the question shows at once with a waiting line, the class and conversation go with it, and only citation numbers the answer has become links, a number with no source staying as written, space included (review: gap-before-number)", () => {
	const asking = ask(inHydrology, "  What is base flow?  ");
	assert.deepEqual(asking.requests, [{ call: "ask", className: "Hydrology", question: "What is base flow?", conversation: null }]);
	const waiting = view(asking.workspace);
	assert.match(texts(waiting), /What is base flow\?Looking through your 2 files…/);
	assert.equal(only(withClass(waiting, "waiting")).attrs["data-enter-delay"], "200");
	assert.equal(withClass(waiting, "send").length, 0, "Stop has Send's place");
	assert.deepEqual(ask(inHydrology, "  ").requests.map((each) => each.call), ["hold"], "only the notice's clock");

	const first = run(asking.workspace, { kind: "asked", view: given.answered(given.grounded, 4) });
	const answeredView = view(first.workspace);
	assert.doesNotMatch(texts(answeredView), /Looking through/);
	assert.deepEqual(cites(answeredView).map((each) => each.attrs["aria-label"]), [
		"Source 1: watershed-notes.pdf, page 3",
		"Source 2: groundwater-week-5.pptx, slide 7",
	]);
	assert.deepEqual(first.requests, [
		{ call: "listConversations", className: "Hydrology", ticket: 2 },
		{ call: "courseMap", className: "Hydrology", ticket: 1 },
		{ call: "peekSource", className: "Hydrology", passageId: "p-7f3a91" },
		{ call: "peekSource", className: "Hydrology", passageId: "p-c20e44" },
	]);

	const followUp = ask(first.workspace, "How is it measured?");
	assert.deepEqual(followUp.requests, [{ call: "ask", className: "Hydrology", question: "How is it measured?", conversation: 4 }]);

	const partly = view(run(followUp.workspace, { kind: "asked", view: given.answered(given.partial, 4) }).workspace);
	const second = only(nodes(partly, (each) => each.attrs["data-reply"] === "1"));
	assert.deepEqual(cites(second).map(texts), ["1"]);
	assert.match(texts(second), /Your notes also mention a tracer method \[3\]\./);
});

test("citations: a bracketed number in the answer's own words, such as scores[1], stays as written, and only its citations become source buttons", () => {
	const reply: SavedReply = { ...given.grounded, answer: "The second item is scores[1] and the third is scores[2] [1].\n\nLane [2] agrees [2].", plainBrackets: [0, 1, 3] };
	const paragraphs = withClass(view(afterAnswers(reply)), "text");
	const words = (paragraph: Node): string => paragraph.children.map((child) => (typeof child === "string" ? child : `<${texts(only(withClass(child, "cite")))}>`)).join("");
	assert.deepEqual(paragraphs.map(words), ["The second item is scores[1] and the third is scores[2]<1>.", "Lane [2] agrees<2>."]);
	const [copy] = run(afterAnswers(reply), { kind: "copy", reply: 0 }).requests;
	assert.ok(copy?.call === "copy" && copy.text.startsWith(reply.answer));
});

test("answer paragraphs: an answer the helper sends in two paragraphs shows as two paragraphs, each keeping its citation links", () => {
	const answer = only(nodes(view(afterAnswers(given.twoParagraphs)), (each) => each.tag === "article"));
	const paragraphs = withClass(answer, "text");
	const [first, second] = paragraphs;
	assert.ok(first && second);
	const words = (paragraph: Node): string => paragraph.children.map((child) => (typeof child === "string" ? child : texts(only(withClass(child, "cite"))))).join("");
	assert.deepEqual(paragraphs.map(words), [
		"Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt1.",
		"Quick flow is the fast response to a storm: it rises and falls within hours or days1. Between storms, groundwater keeps the river running2.",
	]);
	assert.deepEqual(paragraphs.map((paragraph) => cites(paragraph).map((each) => each.attrs["aria-label"])), [
		["Source 1: watershed-notes.pdf, page 3"],
		["Source 1: watershed-notes.pdf, page 3", "Source 2: groundwater-week-5.pptx, slide 7"],
	]);
});

test("an answer with a wide gap in it is drawn at once, with every word and source", () => {
	const gap = " ".repeat(100_000);
	const now = afterAnswers({ ...given.grounded, answer: `Base flow${gap}is groundwater${gap}[1].` });
	const began = performance.now();
	const [paragraph] = withClass(view(now), "text");
	assert.ok(performance.now() - began < 2000);
	assert.ok(paragraph);
	assert.equal(readable(paragraph), `Base flow${gap}is groundwater1.`);
});

test("code and lists in an answer (goal): they are drawn as a named code block and real lists, a citation in an item, in code or on the closing ``` line is still a source button, scores[1] in code is not, and Copy gives the answer as written", () => {
	const answer = "The loop [1]:\n\n```python\ntotal = scores[1]\nfor x in scores:\n    total += x [2]\n``` [1]\n\n2. Skip bad readings [2].\n   - broken gauge\n   - frozen gauge [1]\n3. Add the rest.";
	const reply: SavedReply = { ...given.grounded, answer, plainBrackets: [1] };
	const now = afterAnswers(reply);
	const shown = view(now);
	const block = only(withClass(shown, "code"));
	assert.deepEqual([block.tag, block.attrs["role"], block.attrs["aria-label"]], ["pre", "group", "Code"]);
	const code = only(nodes(block, (each) => each.tag === "code"));
	assert.equal(readable(code), "total = scores[1]\nfor x in scores:\n    total += x2");
	assert.deepEqual(cites(code).map((each) => each.attrs["aria-label"]), ["Source 2: groundwater-week-5.pptx, slide 7"]);

	const [numbered, bullets] = withClass(shown, "points");
	assert.ok(numbered && bullets);
	assert.deepEqual([numbered.tag, bullets.tag], ["ol", "ul"]);
	assert.deepEqual(numbered.children.map((each) => (typeof each === "string" ? each : [each.tag, each.attrs["value"]])), [["li", "2"], ["li", "3"]]);
	assert.deepEqual(bullets.children.map(readable), ["broken gauge", "frozen gauge1"]);
	assert.deepEqual(cites(numbered).map(texts), ["2", "1"]);
	assert.deepEqual(withClass(shown, "text").map(readable), ["The loop1:", "1", "Skip bad readings2.", "broken gauge", "frozen gauge1", "Add the rest."]);

	const [copy] = run(now, { kind: "copy", reply: 0 }).requests;
	assert.ok(copy?.call === "copy" && copy.text.startsWith(`${answer}\n\nSources:`));
});

test("partial, refusal and unchecked states: a partly answered reply shows the window's Partly answered line in place of a heading (AS-06), a refusal uses the window's own words (AS-12), and an unchecked reply shows only a Not checked notice (the vision's trust principle)", () => {
	const shown = view(afterAnswers(given.grounded, given.partial, given.refusal, given.flagged));
	const [grounded, partly, refused, unchecked] = nodes(shown, (each) => each.tag === "article");
	assert.ok(grounded && partly && refused && unchecked);
	assert.deepEqual(grounded.children.map(texts).filter((words) => words.includes("answered from your files")), []);
	assert.deepEqual(partly.children.map(texts).filter((words) => words.includes("answered from your files")), []);
	assert.equal(texts(only(withClass(partly, "partly-line"))), "Partly answered");
	assert.doesNotMatch(texts(partly), /Understood as/);
	assert.equal(texts(refused), "Not answeredYour files for this class do not cover this. Nothing in them matched the question.Add files that cover it");
	assert.deepEqual(cites(refused), []);
	assert.equal(texts(unchecked), "Not checkedThis answer could not be checked against your files, so it is not shown. Your files may still cover it. Try asking again.Ask again", "the helper's reasons are not drawn");

	const unsaved = view(run(inHydrology, { kind: "asked", view: given.notSaved }).workspace);
	assert.match(texts(unsaved), /This answer used keyword search only, because the search model is not installed\./);
	assert.match(texts(unsaved), /The answer could not be saved to your library\./);
});

test("a file that was refused while its class was not open is named in a notice, and cancelling the file picker keeps the list of refused files", () => {
	const refusal = { imported: false, message: "It cannot be opened.", length: null } as const;
	const ends = (...files: string[]): Message[] => [
		...files.map((file): Message => ({ kind: "progress", progress: { batch: 1, step: "finished", file, ...refusal } })),
		{ kind: "imported", view: { shown: "done", className: given.hydrology, files: files.map((file) => ({ file, imported: false, message: refusal.message })), stopped: false } },
	];
	const choosing = addFiles(inHydrology).workspace;
	const adding = run(choosing, { kind: "chose", paths: ["/a/broken.pdf", "/a/torn.pdf"] }).workspace;
	const words = (now: Workspace): string | undefined => now.toast?.text;

	const elsewhere = pick(adding, given.cellBiology).workspace;
	assert.equal(words(run(elsewhere, ...ends("/a/broken.pdf")).workspace), `\u201cbroken.pdf\u201d was not added to ${given.hydrology}. See Files in that class.`);
	assert.equal(words(run(elsewhere, ...ends("/a/broken.pdf", "/a/torn.pdf")).workspace), `2 files were not added to ${given.hydrology}. See Files in that class.`);
	assert.equal(words(run(elsewhere, { kind: "imported", view: { shown: "problem", message: "The library is busy." } }).workspace), `Not every file was added to ${given.hydrology}. See Files in that class.`);
	assert.equal(words(run(run(adding, { kind: "tab", tab: "ask" }).workspace, ...ends("/a/broken.pdf")).workspace), `\u201cbroken.pdf\u201d was not added to ${given.hydrology}. See Files in that class.`);
	const seen = run(adding, ...ends("/a/broken.pdf")).workspace;
	assert.equal(words(seen), undefined, "the list of files already names it");

	const again = addFiles(seen).workspace;
	for (const left of [{ kind: "chose", paths: [] }, { kind: "chooserFailed" }] satisfies Message[]) {
		assert.match(texts(view(run(again, left).workspace)), /broken\.pdf.*It cannot be opened\./, left.kind);
	}
	const other = run(pick(seen, given.cellBiology).workspace, { kind: "tab", tab: "files" }).workspace;
	const cancelled = run(addFiles(other).workspace, { kind: "chose", paths: [] }).workspace;
	const back = run(pick(cancelled, given.hydrology).workspace, { kind: "tab", tab: "files" }).workspace;
	assert.match(texts(view(back)), /broken\.pdf/);
	assert.ok(addFiles(back).requests.some((each) => each.call === "chooseFiles"));
	const next = run(addFiles(back).workspace, { kind: "chose", paths: ["/a/good.pdf"] }).workspace;
	assert.match(texts(view(next)), /broken\.pdf/, "a file that was not added stays listed while another is added");
	const repaired = run(addFiles(back).workspace, { kind: "chose", paths: ["/a/broken.pdf"] }).workspace;
	assert.equal(withClass(view(repaired), "failed").length, 0);
	const renamed = run(addFiles(back).workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } }, { kind: "chose", paths: [] }).workspace;
	assert.match(texts(view(renamed)), /broken\.pdf/);

	const refusedAnswer = afterAnswers(given.refusal);
	const cover = (now: Workspace): Workspace => run(now, clicked(button(view(now), "Add files that cover it"))).workspace;
	const fromReply = run(cover(refusedAnswer), { kind: "chose", paths: ["/a/broken.pdf"] }).workspace;
	const beside = run(fromReply, ...ends("/a/broken.pdf")).workspace;
	assert.equal(words(beside), undefined);
	assert.match(texts(view(beside)), /0 of 1 file added\./);
	assert.match(texts(view(run(cover(beside), { kind: "chose", paths: [] }).workspace)), /0 of 1 file added\./, "cancelling took the result away from beside the refusal");
	const newChat = run(fromReply, { kind: "fresh", className: given.hydrology }, ...ends("/a/broken.pdf")).workspace;
	assert.equal(words(newChat), `\u201cbroken.pdf\u201d was not added to ${given.hydrology}. See Files in that class.`, "nothing on screen says that the file was refused");

	const empty = run(addFiles(pick(loaded, "Medieval Trade").workspace).workspace, { kind: "chose", paths: ["/a/broken.pdf"] }, ...ends("/a/broken.pdf"));
	const listedMeanwhile = run(addFiles(empty.workspace).workspace, { kind: "classes", ticket: empty.workspace.classTicket, view: given.library }, { kind: "chose", paths: [] }, { kind: "tab", tab: "ask" }).workspace;
	assert.doesNotMatch(texts(view(listedMeanwhile)), /Adding files/);
});

test("not answered: the red line offers Add files that cover it, which opens the same file picker as the Files screen (AS-12)", () => {
	const shown = view(afterAnswers(given.refusal));
	const [refused] = nodes(shown, (each) => each.tag === "article");
	assert.ok(refused);
	const [button] = nodes(refused, (each) => each.tag === "button");
	assert.ok(button);
	assert.equal(texts(button), "Add files that cover it");
	const picking = run(afterAnswers(given.refusal), clicked(button));
	assert.deepEqual(picking.requests, [{ call: "chooseFiles" }]);
	assert.equal(picking.workspace.tab, "ask", "the person stays in the chat while the picker is open");
	assert.match(texts(only(nodes(view(picking.workspace), (each) => each.tag === "article" && texts(each).includes("Not answered")))), /Choose PDF or PowerPoint files to add…/);
	const cancelled = run(picking.workspace, { kind: "chose", paths: [] }).workspace;
	assert.equal(cancelled.tab, "ask");
	assert.doesNotMatch(texts(view(cancelled)), /Choose PDF or PowerPoint files/);
	const paths = ["/Users/student/Course files/rivers-lab.pdf", "/Users/student/Course files/field-photos.pptx"];
	const chosen = run(picking.workspace, { kind: "chose", paths });
	assert.deepEqual(chosen.requests, [{ call: "importFiles", className: "Hydrology", paths, batch: 1 }]);
	assert.equal(chosen.workspace.tab, "ask", "choosing files from the refusal keeps the person in the chat, where the + menu's Add files opens the Files screen");
	const refusalLine = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.tag === "article" && texts(each).includes("Not answered"))));
	assert.match(refusalLine(chosen.workspace), /Adding files: 0 of 2 read…Stop adding/, "once files are chosen the line counts both, before the helper reports any");
	const [firstStarted] = given.mixedImport;
	assert.ok(firstStarted);
	assert.match(refusalLine(run(chosen.workspace, { kind: "progress", progress: firstStarted }).workspace), /Adding files: 0 of 2 read…/, "the helper announces one file at a time, so the total comes from the files chosen, not the files announced");
	const reading = run(chosen.workspace, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	assert.equal(reading.tab, "ask");
	assert.match(texts(only(nodes(view(reading), (each) => each.tag === "article" && texts(each).includes("Not answered")))), /Adding files: 0 of 2 read…Stop adding/);
	const done = run(reading, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })), { kind: "imported", view: given.mixedImportDone }).workspace;
	assert.equal(done.tab, "ask");
	assert.match(texts(only(nodes(view(done), (each) => each.tag === "article" && texts(each).includes("Not answered")))), /1 of 2 files added\./);

	const retrieved = { ...given.refusal, nothingMatched: false, answer: "The sources do not say who first described it." };
	const [declined] = nodes(view(afterAnswers(retrieved)), (each) => each.tag === "article");
	assert.ok(declined);
	assert.equal(texts(declined), "Not answeredYour files for this class do not cover this.Add files that cover it", "a refusal after files were retrieved says only that the files do not cover it, as search did find passages");

	const gap = "Which scientist first named the water cycle.";
	const [withGap] = nodes(view(afterAnswers({ ...retrieved, gaps: [gap] })), (each) => each.tag === "article");
	assert.ok(withGap);
	assert.equal(texts(withGap), "Not answeredYour files for this class do not cover this.Add files that cover it", "the model's gap list is not shown on a full refusal");
	const [internal] = nodes(view(afterAnswers({ ...given.refusal, gaps: ["no course material was retrieved for this question"] })), (each) => each.tag === "article");
	assert.ok(internal);
	assert.equal(texts(internal), "Not answeredYour files for this class do not cover this. Nothing in them matched the question.Add files that cover it", "when nothing matched, the design's two sentences show and the helper's internal gap does not");
});

test("not checked (the owner's ruling, issue 415): Ask again sends the same question again in the same chat, in the mode the message box shows, Guide me on the question as it was understood, keeps the notice and the draft, and waits while a question is being answered", () => {
	const shown = run(afterAnswers(given.grounded, given.flagged), { kind: "draft", question: "half a thought" }).workspace;
	const again = (now: Workspace): Node => button(only(withClass(view(now), "state-integrity_flagged")), "Ask again");

	const asked = run(shown, clicked(again(shown)));
	assert.deepEqual(asked.requests, [{ call: "ask", className: "Hydrology", question: "What is a losing stream?", conversation: 4 }]);
	assert.equal(inBox(asked.workspace), "half a thought");
	assert.equal(again(asked.workspace).attrs["disabled"], "", "a second question cannot start while one is being answered");
	assert.deepEqual(run(asked.workspace, clicked(again(asked.workspace))).requests, []);

	const checked = { ...given.grounded, question: "What is a losing stream?", answer: "A losing stream gives water to the ground beneath its bed [1].", citations: [given.notesPage3] };
	const answered = run(asked.workspace, { kind: "asked", view: given.answered(checked) }).workspace;
	assert.deepEqual(questions(view(answered)), ["What is base flow?", "What is a losing stream?", "What is a losing stream?"]);
	assert.equal(withClass(view(answered), "not-checked").length, 1, "the notice stays above the new reply");

	const inExample = run(shown, { kind: "mode", mode: "example" }).workspace;
	assert.deepEqual(run(inExample, clicked(again(inExample))).requests, [{ call: "ask", className: "Hydrology", question: "What is a losing stream?", conversation: 4, mode: "example" }]);
	const inGuide = run(shown, { kind: "mode", mode: "guide" }).workspace;
	assert.deepEqual(run(inGuide, clicked(again(inGuide))).requests, [{ call: "guide", className: "Hydrology", question: "What is a losing stream?", move: "next", turns: [] }]);

	const followUp = afterAnswers(given.grounded, { ...given.flagged, question: "How is it measured?", understoodAs: "How is base flow measured?" });
	assert.deepEqual(run(followUp, clicked(again(followUp))).requests, [{ call: "ask", className: "Hydrology", question: "How is it measured?", conversation: 4 }]);
	const followUpInGuide = run(followUp, { kind: "mode", mode: "guide" }).workspace;
	assert.deepEqual(run(followUpInGuide, clicked(again(followUpInGuide))).requests, [{ call: "guide", className: "Hydrology", question: "How is base flow measured?", move: "next", turns: [] }], "a guide has no chat, so it starts on the question as understood, like Guide me through this");
});

test("not answered: the import status shows under the refusal whose button was pressed, not under the newest reply", () => {
	const shown = afterAnswers(given.refusal, given.grounded, given.refusal);
	const articles = (now: Workspace): Node[] => nodes(view(now), (each) => each.tag === "article");
	const [older, , newer] = articles(shown);
	assert.ok(older && newer);
	const [olderButton] = nodes(older, (each) => each.tag === "button" && texts(each) === "Add files that cover it");
	assert.ok(olderButton);

	const picking = run(shown, clicked(olderButton)).workspace;
	assert.match(texts(articles(picking)[0] ?? older), /Choose PDF or PowerPoint files to add…/);
	assert.doesNotMatch(texts(articles(picking)[2] ?? newer), /Choose PDF or PowerPoint files/);

	const paths = ["/Users/student/Course files/rivers-lab.pdf", "/Users/student/Course files/field-photos.pptx"];
	const importing = run(picking, { kind: "chose", paths }, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	assert.match(texts(articles(importing)[0] ?? older), /Adding files: 0 of 2 read…Stop adding/);
	assert.doesNotMatch(texts(articles(importing)[2] ?? newer), /Adding files/);

	const finished = run(importing, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })), { kind: "imported", view: given.mixedImportDone }).workspace;
	assert.match(texts(articles(finished)[0] ?? older), /1 of 2 files added\./);
	assert.doesNotMatch(texts(articles(finished)[2] ?? newer), /files added/);
});

test("not answered: the import status shows only in the chat it was started in, not where the same question was refused in another chat", () => {
	const paths = ["/Users/student/Course files/rivers-lab.pdf"];
	const loadedChat = (now: Workspace, conversation: number): Workspace => {
		const opened = run(now, { kind: "chat", className: given.hydrology, conversation });
		return run(opened.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opened.requests), view: { shown: "conversation", className: given.hydrology, conversation, replies: [given.refusal] } }).workspace;
	};
	for (const [from, to] of [[4, 1], [1, 4]] as const) {
		const picking = run(loadedChat(inHydrology, from), { kind: "addHere", reply: 0, question: given.refusal.question }).workspace;
		const adding = run(picking, { kind: "chose", paths }).workspace;
		const done = run(adding, { kind: "imported", view: given.mixedImportDone }).workspace;
		for (const [now, line] of [[picking, /Choose PDF or PowerPoint files/], [adding, /Adding files/], [done, /files? added/]] as const) {
			assert.match(texts(view(now)), line);
			const elsewhere = loadedChat(now, to);
			assert.match(texts(view(elsewhere)), /Not answered/);
			assert.doesNotMatch(texts(only(withClass(view(elsewhere), "replies"))), line);
			assert.match(texts(only(withClass(view(loadedChat(elsewhere, from)), "replies"))), line, "it is there again back in its own chat");
		}
	}
});

test("not answered: the import status stays under a refusal that could not be saved when the chat's next answer is saved", () => {
	const unsaved = run(inHydrology, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.refusal, message: "Not saved." } }).workspace;
	const adding = run(unsaved, { kind: "addHere", reply: 0, question: given.refusal.question }, { kind: "chose", paths: ["/Users/student/Course files/rivers-lab.pdf"] }).workspace;
	const answeredNext = run(adding, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.match(texts(only(withClass(view(answeredNext), "replies"))), /Adding files/);
});

test("not answered: with two new chats whose refusals of the same question were not saved, the import status shows only in the one it was started in", () => {
	const refusedUnsaved: Message = { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.refusal, message: "Not saved." } };
	const adding = run(inHydrology, refusedUnsaved, { kind: "addHere", reply: 0, question: given.refusal.question }, { kind: "chose", paths: ["/Users/student/Course files/rivers-lab.pdf"] }).workspace;
	assert.match(texts(only(withClass(view(adding), "replies"))), /Adding files/);
	const second = run(adding, { kind: "fresh" }, refusedUnsaved).workspace;
	assert.match(texts(only(withClass(view(second), "replies"))), /Not answered/);
	assert.doesNotMatch(texts(only(withClass(view(second), "replies"))), /Adding files/);
	const saved = run(second, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.doesNotMatch(texts(only(withClass(view(saved), "replies"))), /Adding files/, "also once that chat is saved");
});

test("failed ask: the helper's failure block shows once, in its own paragraphs, with no heading of the window's own", () => {
	const failedAsk = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: given.askProblem }).workspace;
	const shown = view(failedAsk);
	const failed = only(nodes(shown, (each) => each.tag === "article"));
	assert.deepEqual(failed.children.map(texts), [
		"ERROR: no answer.",
		"Claude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, sign in with /login, then try again.",
		"This answer used keyword search only, because the search model is not installed.",
	]);
	assert.equal(texts(only(withClass(shown, "replies"))).split("no answer.").length, 2);
	assert.equal(sendButton(failedAsk).attrs["disabled"], undefined);
});

const askFailed: Message = { kind: "asked", view: given.askProblem };
const askAgainButtons = (now: Workspace): Node[] => nodes(view(now), (each) => each.click?.kind === "askAgain" && texts(each) === "Ask again");
const unsavedChat = (now: Workspace, name: string): Node => only(withClass(view(now), "draft-row").filter((each) => texts(each) === name));

test("failed ask: every failed question has Ask again, which sends the same words, mode and picked files in the same chat, and is off while Fathom answers another question", () => {
	const inMode = (mode: Workspace["mode"]): Workspace => run(inConversation1(), { kind: "mode", mode }, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const ways: [Workspace["mode"], Message][] = [
		["answer", askFailed],
		["example", askFailed],
		["guide", { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }],
	];
	for (const [mode, fails] of ways) {
		const asked = ask(inMode(mode), "And in winter?");
		const failed = run(asked.workspace, { kind: "draft", question: "next thought" }, fails, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "answer" }).workspace;
		assert.equal(inBox(failed), "next thought", mode);
		const again = run(failed, clicked(only(askAgainButtons(failed))));
		assert.deepEqual(again.requests, asked.requests, mode);
		assert.equal(draftOf(again.workspace, given.hydrology), "next thought", mode);
		assert.equal(inBox(again.workspace), mode === "guide" ? "" : "next thought", "a guide has a box of its own, and the class's words wait for it to end");
		assert.deepEqual(askAgainButtons(again.workspace), [], mode);
	}
	const practising = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 });
	const failed = run(practising.workspace, askFailed).workspace;
	assert.deepEqual(run(failed, clicked(only(askAgainButtons(failed)))).requests, practising.requests);

	const elsewhere = run(failed, { kind: "pick", className: given.cellBiology }, { kind: "ask", question: "What is a cell wall?" }, { kind: "pick", className: given.hydrology }).workspace;
	assert.equal(only(askAgainButtons(elsewhere)).attrs["disabled"], "");
});

test("message box: the words typed in a class follow it to a new name, and follow the open chat when it is moved unless the other class has its own", () => {
	const typed = run(inConversation1(), { kind: "draft", question: "And in winter?" }).workspace;
	const renamed = run(typed, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(renamed.drafts, { Rivers: "And in winter?" });

	const move: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	assert.deepEqual(run(typed, move).workspace.drafts, { [given.cellBiology]: "And in winter?" });
	assert.equal(inBox(run(typed, move).workspace), "And in winter?");
	const both = { ...typed, drafts: { ...typed.drafts, [given.cellBiology]: "What is a cell wall?" } };
	assert.deepEqual(run(both, move).workspace.drafts, both.drafts);
	assert.deepEqual(run(both, { kind: "home" }, move).workspace.drafts, both.drafts);
});

test("message box: Undo of a chat move brings back the words that went with the chat, from wherever it is pressed, and never the other class's own", () => {
	const move: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	const back: Message = { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } };
	const sent = (now: Workspace): Workspace => run(now, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }, move).workspace;
	const undone = (now: Workspace): Workspace => run(now, { kind: "undo" }, back).workspace;
	const draft = (question: string): Message => ({ kind: "draft", question });

	const waiting = { ...inConversation1(), drafts: { [given.cellBiology]: "What is a cell wall?" } };
	assert.equal(inBox(sent(waiting)), "What is a cell wall?");
	const kept = undone(sent(waiting));
	assert.equal(kept.chosen, given.hydrology);
	assert.equal(inBox(kept), "");
	assert.deepEqual(kept.drafts, waiting.drafts, "the other class keeps its own words");
	assert.deepEqual(undone(run(sent(waiting), draft("What is a cell?")).workspace).drafts, { [given.cellBiology]: "What is a cell?" }, "also once they are changed");
	assert.deepEqual(undone(run(sent(waiting), draft(""), draft("And in spring?")).workspace).drafts, { [given.hydrology]: "And in spring?" }, "words typed in the moved chat once those are erased");

	const typed = sent(run(inConversation1(), draft("And in winter?")).workspace);
	assert.deepEqual(undone(typed).drafts, { [given.hydrology]: "And in winter?" });
	assert.deepEqual(undone(run(typed, { kind: "home" }).workspace).drafts, { [given.hydrology]: "And in winter?" }, "also from Home");
	assert.deepEqual(undone(run(typed, { kind: "fresh" }).workspace).drafts, { [given.hydrology]: "And in winter?" }, "also once its chat is closed");
	assert.deepEqual(undone(run(sent(inConversation1()), draft("And in spring?")).workspace).drafts, { [given.hydrology]: "And in spring?" }, "words typed in the chat after the move");
	assert.deepEqual(undone(run(typed, { kind: "fresh" }, draft("What is a cell?")).workspace).drafts, { [given.cellBiology]: "What is a cell?" }, "words typed for another chat stay");
	const further: Message = { kind: "moved", from: given.cellBiology, number: 7, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 3 } };
	const backOnce: Message = { kind: "moved", from: "Medieval Trade", number: 3, undoing: true, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	const twice = run(typed, { kind: "move-chat", className: given.cellBiology, conversation: 7, to: "Medieval Trade" }, further, draft("And in spring?"), { kind: "home" }).workspace;
	assert.deepEqual(twice.drafts, { "Medieval Trade": "And in spring?" });
	assert.deepEqual(undone(run(twice, { kind: "undo" }, backOnce).workspace).drafts, { [given.hydrology]: "And in spring?" }, "two moves undone from Home");
	const onward = (now: Workspace): Workspace => run(now, { kind: "move-chat", className: given.cellBiology, conversation: 7, to: "Medieval Trade" }, further).workspace;
	const own = onward(sent(waiting));
	assert.deepEqual(own.drafts, waiting.drafts, "a class's own words do not go on with a chat that was only moved in");
	for (const from of [own, run(own, { kind: "home" }).workspace]) {
		assert.deepEqual(undone(run(from, { kind: "undo" }, backOnce).workspace).drafts, waiting.drafts, "nor go back with it");
	}
	const between = run(onward(typed), { kind: "pick", className: given.cellBiology }, draft("What is a cell?"), { kind: "pick", className: "Medieval Trade" }).workspace;
	assert.deepEqual(undone(run(between, { kind: "undo" }, backOnce).workspace).drafts, between.drafts, "words typed in the class between are its own");
	const full = { ...typed, drafts: { ...typed.drafts, "Medieval Trade": "What was the Hanse?" } };
	assert.deepEqual(undone(run(onward(full), { kind: "undo" }, backOnce).workspace).drafts, { [given.hydrology]: "And in winter?", "Medieval Trade": "What was the Hanse?" }, "words that could not go on are still the chat's");
	const movedIn = sent(waiting);
	const beside = { ...movedIn, talks: { ...movedIn.talks, [given.cellBiology]: { replies: [], conversation: 2, opening: undefined, failed: undefined } } };
	const goesOn: Message = { kind: "moved", from: given.cellBiology, number: 2, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 4 } };
	assert.deepEqual(run(beside, goesOn).workspace.drafts, { "Medieval Trade": "What is a cell wall?" }, "another chat still takes the words in the box along");
	const another = { ...sent(waiting), drafts: { ...waiting.drafts, "Medieval Trade": "What was the Hanse?" } };
	assert.deepEqual(undone(run(another, { kind: "pick", className: "Medieval Trade" }, draft(""), { kind: "pick", className: given.cellBiology }).workspace).drafts, waiting.drafts, "erasing words in another class changes nothing");
	const taken = { ...typed, drafts: { ...typed.drafts, [given.hydrology]: "What is recharge?" } };
	assert.deepEqual(undone(taken).drafts, taken.drafts, "words waiting in the class are not written over");
});

test("failed ask: a question that failed stays in its place in its chat when other questions are answered, fail or are sent, and goes once it is sent again", () => {
	const first = run(ask(inHydrology, "What is base flow?").workspace, askFailed).workspace;
	const second = run(ask(first, "What is recharge?").workspace, askFailed).workspace;
	assert.deepEqual(questions(view(second)), ["What is base flow?", "What is recharge?"]);
	assert.equal(askAgainButtons(second).length, 2);

	const answered = run(ask(second, "What is quick flow?").workspace, { kind: "asked", view: given.answered({ ...given.twoParagraphs, question: "What is quick flow?" }, 4) }).workspace;
	assert.deepEqual(questions(view(answered)), ["What is base flow?", "What is recharge?", "What is quick flow?"]);
	const [oldest] = askAgainButtons(answered);
	assert.ok(oldest);
	const again = run(answered, clicked(oldest));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: 4 }]);
	assert.deepEqual(questions(view(again.workspace)), ["What is recharge?", "What is quick flow?", "What is base flow?"]);

	const typed = ask(second, "What is recharge?").workspace;
	assert.deepEqual(questions(view(typed)), ["What is base flow?", "What is recharge?"], "the same words sent from the box are not on the card as well");
	assert.deepEqual(askAgainButtons(typed).length, 1);
});

test("failed ask: a failed question stays with its chat when another chat is opened, and a new chat's first one keeps a row in the class list to come back to", () => {
	const inSaved = run(ask(inConversation1(), "And in winter?").workspace, askFailed).workspace;
	const other = reopen(inSaved, 2).workspace;
	assert.doesNotMatch(texts(only(withClass(view(other), "replies"))), /And in winter\?/);
	const returned = reopen(other, 1);
	assert.deepEqual(askAgainButtons(returned.workspace), [], "nothing is drawn before the chat is open");
	const shown = run(returned.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(returned.requests), view: given.hydrologyConversation1 }).workspace;
	assert.equal(questions(view(shown)).at(-1), "And in winter?");
	assert.equal(askAgainButtons(shown).length, 1);

	const first = run(ask(listedHydrology, "What is base flow?").workspace, askFailed, { kind: "fresh" }, { kind: "draft", question: "What is recharge?" }).workspace;
	assert.deepEqual(questions(view(first)), []);
	const both = run(ask(first, "What is recharge?").workspace, askFailed).workspace;
	assert.deepEqual(withClass(view(both), "draft-row").map(texts), ["What is recharge?", "What is base flow?"]);
	const away = reopen(both, 1).workspace;
	assert.deepEqual(withClass(view(away), "draft-row").map(texts), ["What is recharge?", "What is base flow?"]);
	const back = run(away, clicked(unsavedChat(away, "What is base flow?"))).workspace;
	assert.deepEqual(questions(view(back)), ["What is base flow?"]);
	assert.equal(unsavedChat(back, "What is base flow?").attrs["aria-current"], "page");
	const again = run(back, clicked(only(askAgainButtons(back))));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
	assert.deepEqual(withClass(view(again.workspace), "draft-row").map(texts), ["What is base flow?", "What is recharge?"]);
	const resent = run(first, { kind: "send", question: "What is base flow?" }).workspace;
	assert.deepEqual(withClass(view(resent), "draft-row").map(texts), ["What is base flow?", "What is base flow?"], "the same words sent in another chat leave this one's failure alone");
});

test("failed ask: Remove takes one failed question away, with its row in the class list when nothing else is in that new chat, and it does not come back at the next start", () => {
	const both = run(ask(run(ask(listedHydrology, "What is base flow?").workspace, askFailed).workspace, "What is recharge?").workspace, askFailed).workspace;
	const one = run(both, clicked(labelled(view(both), "Remove \u201cWhat is base flow?\u201d"))).workspace;
	assert.deepEqual(questions(view(one)), ["What is recharge?"]);
	assert.deepEqual(withClass(view(one), "draft-row").map(texts), ["What is recharge?"]);
	const none = run(one, clicked(labelled(view(one), "Remove \u201cWhat is recharge?\u201d"))).workspace;
	assert.deepEqual(withClass(view(none), "draft-row"), []);
	assert.equal(withClass(view(none), "begin").length, 1);

	const signedOut = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: signedOutAnswer }).workspace;
	assert.deepEqual(run(signedOut, clicked(button(view(signedOut), "Remove"))).workspace.failedAsks, []);
	const stopped = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	assert.equal(unanswered(stopped)?.question, "What is base flow?");
	assert.equal(unanswered(run(stopped, clicked(button(view(stopped), "Remove"))).workspace), null);
});

test("failed ask: a question Fathom would bring back at the next start follows its chat to another class, and only its own Remove lets it go", () => {
	const stops: Message = { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } };
	const removeOne = (now: Workspace, question: string): Workspace => run(now, clicked(labelled(view(now), `Remove \u201c${question}\u201d`))).workspace;
	const failed = run(ask(run(ask(inConversation1(), "Why?").workspace, askFailed).workspace, "And in winter?").workspace, stops).workspace;
	assert.equal(unanswered(removeOne(failed, "Why?"))?.question, "And in winter?");
	assert.equal(unanswered(removeOne(failed, "And in winter?")), null);

	const moved = run(failed, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } });
	assert.deepEqual(unanswered(moved.workspace), { ...leftByQuit, className: given.cellBiology, conversation: 7, question: "And in winter?" });
	const opened = run(moved.workspace, { kind: "shown", className: given.cellBiology, ticket: lastTicket(moved.requests), view: { shown: "conversation", className: given.cellBiology, conversation: 7, replies: [] } }).workspace;
	assert.equal(unanswered(removeOne(opened, "And in winter?")), null);
});

test("failed ask: Remove empties the message box when it holds just the words that were put back there, and leaves any others", () => {
	const failed = run(ask(inHydrology, "What is base flow?").workspace, askFailed).workspace;
	const boxAfterRemove = (now: Workspace): string => inBox(run(now, clicked(button(view(now), "Remove"))).workspace);
	assert.equal(inBox(failed), "What is base flow?");
	assert.equal(boxAfterRemove(failed), "");
	assert.equal(boxAfterRemove(run(failed, { kind: "draft", question: "What is base flow in winter?" }).workspace), "What is base flow in winter?");
	const words = given.solvedExample.question;
	const practice = run(afterAnswers(given.solvedExample), { kind: "draft", question: words }, { kind: "practice", reply: 0 }, askFailed).workspace;
	assert.equal(boxAfterRemove(practice), words, "a practice problem puts nothing in the box");
});

test("failed ask: the card says that Ask again searches all files once none of the picked ones is left, and keeps to those that are", () => {
	const slides: Target = { kind: "file", className: given.hydrology, id: slidesId, filename: "groundwater-week-5.pptx" };
	const failedWith = (...ids: string[]): Workspace => run(ask(run(inHydrology, ...ids.map((id): Message => ({ kind: "aim", className: given.hydrology, id }))).workspace, "What is base flow?").workspace, askFailed).workspace;
	const note = (now: Workspace): string[] => withClass(view(now), "note").map(texts);
	const asksFor = (now: Workspace): unknown => run(now, clicked(only(askAgainButtons(now)))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : []));

	const oneLeft = run(failedWith(notesId, slidesId), { kind: "remove", target: notesFile }).workspace;
	assert.deepEqual(note(oneLeft), []);
	assert.deepEqual(asksFor(oneLeft), [[slidesId]]);
	const gone = run(failedWith(notesId), { kind: "remove", target: notesFile }).workspace;
	assert.deepEqual(note(gone), ["The file you picked is no longer in this class. Ask again searches all its files."]);
	assert.deepEqual(asksFor(gone), [undefined]);
	assert.deepEqual(note(run(gone, { kind: "undo" }).workspace), []);
	assert.deepEqual(note(run(failedWith(slidesId), { kind: "remove", target: slides }).workspace).length, 1);
	assert.deepEqual(note(failedWith()), []);
	const emptied: ClassesView = { shown: "classes", classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] };
	assert.deepEqual(note(run(failedWith(notesId), { kind: "classes", view: emptied }).workspace), [], "with no files at all there is nothing to search");
});

const weekOneName = (): Message => ({ kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: "week 1.pdf" } });

test("failed ask: a picked file stays picked when its new name comes while the question is being answered, also for the next start and under a refusal", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	for (const mode of ["answer", "example", "guide"] as const) {
		const asked = ask(run(picked, { kind: "mode", mode }).workspace, "What is base flow?");
		const renamed = run(asked.workspace, weekOneName()).workspace;
		assert.deepEqual(unanswered(renamed)?.files, ["week 1.pdf"], `${mode}: what is kept for the next start has the new name`);
		const failed: Workspace = run(renamed, mode === "guide" ? { kind: "guided", view: { shown: "problem", message: "Claude is busy." } } : askFailed).workspace;
		assert.deepEqual(withClass(view(failed), "note").map(texts), [], mode);
		assert.deepEqual(run(failed, clicked(only(askAgainButtons(failed)))).requests, asked.requests, mode);
	}

	const stopped = run(ask(picked, "What is base flow?").workspace, weekOneName(), cancelled).workspace;
	assert.deepEqual([inBox(stopped), withClass(view(stopped), "aim").map(texts)], ["What is base flow?", ["week 1.pdf"]]);
	const noExample = run(ask(run(picked, { kind: "mode", mode: "example" }).workspace, "base flow").workspace, weekOneName(), { kind: "asked", view: given.answered(declined) }).workspace;
	assert.deepEqual(run(noExample, clicked(button(view(noExample), "Answer now"))).requests, [{ call: "ask", className: given.hydrology, question: "base flow", conversation: 4, files: [notesId] }]);

	const refused = run(ask(picked, "Who?").workspace, weekOneName(), { kind: "asked", view: given.answered({ ...given.refusal, askedAt: "2026-12-20T10:00:00+00:00" }) }).workspace;
	const added = withNewFile(refused);
	assert.deepEqual(run(added, clicked(againUnder(added))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId, "d-field"]]);
});

test("failed ask: a picked file renamed after the question failed stays picked, also when its chat went to another class and back", () => {
	const asked = ask(run(inConversation1(), { kind: "aim", className: given.hydrology, id: notesId }).workspace, "And in winter?");
	const failed = run(asked.workspace, askFailed).workspace;
	const asksFor = (now: Workspace): unknown => run(now, clicked(only(askAgainButtons(now)))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : []));
	assert.deepEqual(asksFor(run(failed, weekOneName()).workspace), [[notesId]]);

	const open = (now: { workspace: Workspace; requests: Request[] }, className: string, conversation: number): Workspace =>
		run(now.workspace, { kind: "shown", className, ticket: lastTicket(now.requests.filter((each) => each.call === "showConversation")), view: { shown: "conversation", className, conversation, replies: [given.grounded] } }).workspace;
	const there = open(run(failed, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }), given.cellBiology, 7);
	assert.deepEqual(withClass(view(there), "note").map(texts), ["The file you picked is no longer in this class. Ask again searches all its files."]);
	assert.deepEqual(asksFor(there), [undefined]);
	const back = open(run(there, weekOneName(), { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }), given.hydrology, 1);
	assert.deepEqual(asksFor(back), [[notesId]]);
});

test("failed ask: of two files with one name only the picked one is asked about again, and one deleted while the question was being answered is told", () => {
	assert.ok(given.library.shown === "classes");
	const { classes } = given.library;
	const withFiles = (change: (files: ShownFile[]) => ShownFile[]): Message => ({ kind: "classes", view: { shown: "classes", classes: classes.map((each) => (each.name === given.hydrology ? { ...each, files: change(each.files) } : each)) } });
	const asking = run(ask(run(inHydrology, withFiles((files) => [...files, { ...notesNow, id: "d-twin" }]), { kind: "aim", className: given.hydrology, id: notesId }).workspace, "What is base flow?").workspace);
	const failed = run(asking.workspace, askFailed).workspace;
	assert.deepEqual(run(failed, clicked(only(askAgainButtons(failed)))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId]]);
	const otherRenamed = run(asking.workspace, { kind: "renamed-file", className: given.hydrology, id: "d-twin", view: { shown: "renamed", name: "twin.pdf" } }).workspace;
	assert.deepEqual(unanswered(otherRenamed)?.files, ["watershed-notes.pdf"], "the file that was not picked has the new name");
	const renamedLater = (id: string): Workspace => run(failed, { kind: "renamed-file", className: given.hydrology, id, view: { shown: "renamed", name: "week 1.pdf" } }).workspace;
	assert.deepEqual(renamedLater("d-twin").failedAsks.map((each) => each.picked), [["watershed-notes.pdf"]], "also once the question has failed");
	assert.deepEqual(renamedLater(notesId).failedAsks.map((each) => each.picked), [["week 1.pdf"]]);

	const refused = withNewFile(run(asking.workspace, { kind: "mode", mode: "example" }, { kind: "asked", view: given.answered(lateRefusal) }).workspace);
	assert.deepEqual(run(refused, clicked(againUnder(refused))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId, "d-field"]], "Ask again under a refusal knows them apart too");
	const example = run(ask({ ...asking.workspace, asking: undefined, mode: "example" }, "base flow").workspace, { kind: "asked", view: given.answered(declined) }).workspace;
	assert.deepEqual(run(example, clicked(button(view(example), "Answer now"))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId]], "and so does Answer now");

	const gone = run(asking.workspace, withFiles((files) => files.filter((file) => file.id !== notesId)), askFailed).workspace;
	assert.deepEqual(withClass(view(gone), "note").map(texts), ["The file you picked is no longer in this class. Ask again searches all its files."]);
});

test("failed ask: a practice problem and a question with the same words do not take each other's failure away", () => {
	const words = given.solvedExample.question;
	const practice: Message = { kind: "practice", reply: 0 };
	const both = run(afterAnswers(given.solvedExample), practice, askFailed, { kind: "ask", question: words }, askFailed).workspace;
	assert.deepEqual(both.failedAsks.map((each) => each.mode), ["practice", "answer"]);
	assert.deepEqual(run(both, practice).workspace.failedAsks.map((each) => each.mode), ["answer"]);
});

test("failed ask: opening a new chat whose question failed puts aside the Guide me of the chat that was open", () => {
	const guiding = run(ask(inHydrology, "What is base flow?").workspace, askFailed, { kind: "fresh" }, { kind: "guideStart", question: "What is recharge?" }, { kind: "guided", view: baseFlowStep }).workspace;
	assert.equal(withClass(view(guiding), "guide-card").length, 1);
	const back = run(guiding, clicked(unsavedChat(guiding, "What is base flow?"))).workspace;
	assert.deepEqual(withClass(view(back), "guide-card"), []);
	assert.deepEqual(questions(view(back)), ["What is base flow?"]);
});

test("failed ask: a question that fails while another class, Home or another tab is open is told in a notice that names its class, keeps the Undo that shows, and is there with every other failed one on the way back", () => {
	const words = "Your question in Hydrology was not answered. Go back to it to try again.";
	const notice = (now: Workspace): string[] => withClass(view(now), "toast-text").map(texts);
	const asking = ask(inHydrology, "What is base flow?").workspace;
	assert.deepEqual(notice(run(asking, askFailed).workspace), []);
	for (const away of [{ kind: "home" }, { kind: "pick", className: given.cellBiology }, { kind: "tab", tab: "files" }] satisfies Message[]) {
		assert.deepEqual(notice(run(asking, away, askFailed).workspace), [words], away.kind);
	}
	const guided = run(ask(inGuideMode, "What is base flow?").workspace, { kind: "home" }, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.deepEqual(notice(guided), [words]);
	const deleted = run(asking, { kind: "home" }, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace;
	const toldBeside = run(deleted, askFailed);
	const deleting = toldBeside.workspace;
	assert.deepEqual(notice(deleting), [`Deleted Medieval Trade. ${words}`]);
	assert.deepEqual(toldBeside.requests, [{ call: "hold", id: deleting.toast?.id, ms: 7000 }], "the words may go almost at once");
	button(view(deleting), "Undo");

	const biology = run(asking, { kind: "pick", className: given.cellBiology }, askFailed, { kind: "ask", question: "What is a cell wall?" }, { kind: "home" }, askFailed).workspace;
	for (const [name, question] of [[given.hydrology, "What is base flow?"], [given.cellBiology, "What is a cell wall?"]] as const) {
		const back = pick(biology, name).workspace;
		assert.deepEqual(questions(view(back)), [question]);
		assert.equal(askAgainButtons(back).length, 1);
	}
});

test("failed ask: failed questions follow their class to a new name and their chat to another class, and go with a deleted chat", () => {
	const failed = run(ask(inConversation1(), "And in winter?").workspace, askFailed).workspace;
	const renamed = run(failed, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(renamed.failedAsks.map((each) => each.className), ["Rivers"]);
	const moved = run(failed, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	assert.deepEqual(moved.failedAsks.map((each) => [each.className, each.conversation]), [[given.cellBiology, 7]]);
	const held = run(failed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	assert.equal(held.failedAsks.length, 1, "Undo can still bring the chat back");
	assert.deepEqual(run(held, { kind: "expired", id: held.ticket }, { kind: "removed", id: held.ticket, view: { shown: "done" } }).workspace.failedAsks, []);
});

test("late ask failure: a failed answer that arrives with no question waiting leaves no alert behind", () => {
	const late = run(inHydrology, { kind: "asked", view: given.askProblem }).workspace;
	assert.deepEqual(nodes(view(late), (each) => each.attrs["role"] === "alert"), []);
});

function spoken(now: Workspace): string {
	return texts(only(nodes(view(now), (each) => each.key === "announcement")));
}

function spokenElsewhere(now: Workspace, words: string): Node[] {
	return nodes(view(now), (each) => each.key !== "announcement" && ["status", "alert"].includes(each.attrs["role"] ?? "") && texts(each).includes(words));
}

function said(now: Workspace): string[] {
	return nodes(view(now), (each) => each.attrs["role"] === "status" || each.attrs["role"] === "alert").map(texts).filter((words) => words !== "");
}

const guideOver = (view: Extract<Message, { kind: "guided" }>["view"]): Workspace => run(inHydrology, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view }).workspace;

test("screen reader: each way a question can end is said once, in a line that is always in the window", () => {
	const region = only(nodes(view(opening), (each) => each.key === "announcement"));
	assert.deepEqual([region.attrs["role"], region.attrs["aria-live"], region.attrs["class"], texts(region)], ["status", "polite", "sr-only", ""]);

	const asked = (view: Extract<Message, { kind: "asked" }>["view"]): Workspace => run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view }).workspace;
	const problem = { shown: "problem", message: "Claude is busy." } as const;
	const ends: [string, Workspace, string][] = [
		["an answer", asked(given.answered({ ...given.grounded, citations: [given.notesPage3] })), "Answer ready, 1 source."],
		["a partial answer", asked(given.answered({ ...given.partial, citations: [given.notesPage3, given.slide7] })), "Partly answered, 2 sources."],
		["a refusal", asked(given.answered({ ...given.refusal, nothingMatched: false })), "Not answered. Your files for this class do not cover this."],
		["an unchecked answer", asked(given.answered(given.flagged)), "Not checked. This answer could not be checked against your files, so it is not shown."],
		["a worked example", asked(given.answered({ ...given.solvedExample, citations: [given.notesPage3] })), "Worked example ready, 1 source."],
		["a practice problem", asked(given.answered(given.practiceProblem)), "Practice problem ready, made up by Claude."],
		["an unsaved answer", asked({ shown: "unsaved", className: given.hydrology, notice: null, reply: { ...given.grounded, citations: [] }, message: "Not saved." }), "Answer ready. Not saved."],
		["a notice", asked({ shown: "answered", className: given.hydrology, conversation: 4, notice: "Searched by words only.", reply: { ...given.grounded, citations: [] } }), "Answer ready. Searched by words only."],
		["a failure", asked(problem), "Claude is busy."],
		["a hint", guideOver(baseFlowStep), `Hint ready. ${baseFlowStep.question}`],
		["a guide the files do not cover", guideOver({ shown: "refusal", className: given.hydrology, notice: null, gaps: [] }), "Not answered. Nothing in your files for this class covers this question, so there is nothing to guide you through."],
		["an unchecked step", guideOver({ shown: "unchecked", className: given.hydrology, notice: null, reasons: [] }), "Not checked. This step could not be checked against your pages, so it is not shown."],
		["a failed step", guideOver(problem), "Claude is busy."],
	];
	for (const [name, now, words] of ends) {
		assert.equal(spoken(now), words, name);
		for (const part of ["Claude is busy", "Searched by words only", "Not saved"].filter((each) => words.includes(each))) {
			assert.deepEqual(spokenElsewhere(now, part), [], `${name} is said twice`);
		}
	}
});

test("screen reader: an outcome in a class that is not on screen names the class, and what was said goes once the student moves on", () => {
	const away = run(ask(inHydrology, "What is base flow?").workspace, { kind: "pick", className: given.cellBiology }).workspace;
	const answered = run(away, { kind: "asked", view: given.answered({ ...given.grounded, citations: [] }) }).workspace;
	assert.equal(spoken(answered), "Hydrology: Answer ready.");
	assert.equal(spoken(pick(answered, given.hydrology).workspace), "");
	assert.equal(spoken(ask(afterAnswers(given.grounded), "And quick flow?").workspace), "");
});

test("screen reader: a question that failed off screen is said once, in the words of its notice, and a later notice is said too", () => {
	const words = "Your question in Hydrology was not answered. Go back to it to try again.";
	const problem = { shown: "problem", message: "Claude is busy." } as const;
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const guiding = run(inHydrology, { kind: "guideStart", question: "What is base flow?" }).workspace;
	for (const [begun, end] of [[asking, { kind: "asked", view: problem }], [guiding, { kind: "guided", view: problem }]] satisfies [Workspace, Message][]) {
		for (const leave of [{ kind: "home" }, { kind: "pick", className: given.cellBiology }, { kind: "tab", tab: "files" }] satisfies Message[]) {
			const away = run(begun, leave, end).workspace;
			assert.equal(spoken(away), words);
			assert.equal(texts(only(withClass(view(away), "toast-text"))), words);
			assert.deepEqual(spokenElsewhere(away, "not answered"), []);
			const back = run(away, { kind: "pick", className: given.hydrology }).workspace;
			assert.equal(spoken(back), "");
			assert.deepEqual(spokenElsewhere(back, "Claude is busy"), []);
			assert.ok(button(view(back), "Ask again"));
			const later = run(away, { kind: "questionProblem", action: "clear" }).workspace;
			assert.equal(spoken(later), "Fathom couldn’t clear the saved question. It may appear again next time.");
		}
	}
	const deleted = run(run(asking, { kind: "pick", className: given.cellBiology }).workspace, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }, { kind: "asked", view: problem }).workspace;
	assert.equal(texts(only(withClass(view(deleted), "toast-text"))), `Deleted Medieval Trade. ${words}`);
	assert.equal(spoken(deleted), words);
	assert.deepEqual(spokenElsewhere(deleted, words), []);
	for (const [next, added] of [[{ kind: "questionProblem", action: "clear" }, "Fathom couldn’t clear the saved question. It may appear again next time."], [{ kind: "classes", view: problem }, "Claude is busy."]] satisfies [Message, string][]) {
		assert.equal(spoken(run(deleted, next).workspace), added, `a notice added after it is not said: ${next.kind}`);
	}
});

test("screen reader: a passing notice is said in the line and is no status itself, with its Undo, and not once the Undo has gone", () => {
	const deleted = run(inHydrology, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace;
	assert.equal(spoken(deleted), "Deleted Medieval Trade. Undo is available.");
	assert.deepEqual(spokenElsewhere(deleted, "Deleted"), []);
	assert.equal(spoken(run(deleted, { kind: "undo" }).workspace), "Medieval Trade is back.");
	assert.equal(spoken(run(deleted, { kind: "expired", id: deleted.toast?.id ?? -1 }).workspace), "");
	assert.equal(spoken(run(deleted, { kind: "home" }).workspace), "", "said again on Home");
	const again = run(deleted, { kind: "remove", target: { kind: "class", name: given.cellBiology } }).workspace;
	assert.equal(spoken(again), `Deleted ${given.cellBiology}. Undo is available.`);
	const refused = run(inHydrology, { kind: "drop", paths: ["/a/notes.txt"] }).workspace;
	assert.equal(spoken(refused), "Only PDF and PowerPoint files can be added.");
	assert.equal(spoken(run(refused, { kind: "drop", paths: ["/a/notes.txt"] }).workspace), "Only PDF and PowerPoint files can be added.\u00a0", "the same notice again");
	assert.equal(spoken(run(refused, { kind: "expired", id: refused.toast?.id ?? -1 }).workspace), "", "the words stay after their notice has gone");
	const waiting = run({ ...deleted, toast: deleted.toast && { ...deleted.toast, undo: { kind: "unmove", from: given.hydrology, to: given.cellBiology, number: 1, conversation: 7, words: undefined } }, changing: [{ renamed: given.hydrology }] }, { kind: "undo" }).workspace;
	assert.equal(spoken(waiting), "Wait for Hydrology to finish what it is doing, then press Undo again.");
	const gone: Message = { kind: "expired", id: waiting.toast?.id ?? -1 };
	assert.equal(run(waiting, gone).workspace.toast?.text, spoken(waiting), "the notice has seven seconds more for its new words");
	assert.equal(spoken(run(waiting, gone, gone).workspace), "");
	const answered = run(ask(deleted, "What is base flow?").workspace, { kind: "asked", view: given.answered({ ...given.grounded, citations: [] }) }).workspace;
	assert.equal(spoken(answered), "Answer ready.", "an Undo that still shows is said again with the answer");
	assert.equal(spoken(run(answered, { kind: "expired", id: answered.toast?.id ?? -1 }).workspace), "Answer ready.", "a notice that goes takes later words with it");
});

test("screen reader: signing in to Claude is said in one place, once, and so is Claude being ready after Try again", () => {
	const roles = (now: Workspace): unknown => only(withClass(view(now), "claude-foot")).attrs["role"];
	const out = checkedAs(loaded, { state: "signed-out" });
	const waiting = run(out, { kind: "signIn" }).workspace;
	const ready: Message = { kind: "status", view: { shown: "ready", claude: { state: "ready", email: null, plan: null } } };
	const back = run(waiting, { kind: "signInEnded", end: "signed-in" }, ready).workspace;
	assert.deepEqual([out, waiting, back].map(roles), [undefined, undefined, undefined], "the banner or the notice already says it");
	assert.equal(spoken(back), "Signed in to Claude. Fathom is ready to answer.");
	const later = run(back, { kind: "expired", id: back.toast?.id ?? -1 }).workspace;
	assert.equal(roles(later), undefined, "the foot becomes a status when the notice goes, and is read out late");
	assert.equal(spoken(later), "");
	const rechecked = run(checkedAs(loaded, { state: "unknown" }), { kind: "recheck" }, ready).workspace;
	assert.deepEqual([spoken(rechecked), roles(rechecked)], ["Claude is ready.", undefined]);
	const elsewhere = run(out, { kind: "recheck" }, ready).workspace;
	assert.equal(spoken(elsewhere), "Claude is ready.", "a sign-in made outside Fathom is not said");
	for (const claude of [{ state: "signed-out" }, { state: "unknown" }] as const) {
		assert.equal(spoken(checkedAs(elsewhere, claude)), "", "the line still says Claude is ready");
	}
	assert.equal(spoken(run(back, { kind: "expired", id: back.toast?.id ?? -1 }, { kind: "recheck" }, ready).workspace), "", "a check that finds nothing new is said");
});

test("screen reader: removing a failed question takes back what was said about it", () => {
	const failed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.equal(spoken(failed), "Claude is busy.");
	assert.equal(spoken(run(failed, clicked(button(view(failed), "Remove"))).workspace), "");
});

test("screen reader: a banner that says why a question failed is not repeated", () => {
	const words = "The tutor stopped working.";
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const stopped = run(asking, { kind: "stopped", message: words }, { kind: "asked", view: { shown: "stopped", message: words } }).workspace;
	assert.equal(spoken(stopped), "Not answered.");
	assert.equal(spokenElsewhere(stopped, words).length, 1);

	const signedOut = { shown: "problem", message: "Claude is signed out.", signedOut: true } as const;
	const inChat = run(asking, { kind: "asked", view: signedOut }).workspace;
	assert.equal(spoken(inChat), "Claude is signed out.");
	assert.deepEqual(nodes(view(inChat), (each) => each.attrs["role"] === "alert"), []);
	const guide = guideOver(signedOut);
	assert.equal(spoken(guide), "Not answered.");
	assert.equal(nodes(view(guide), (each) => each.attrs["role"] === "alert").length, 1);
});

test("screen reader: shown steps and a checked try are said, and the same words twice in a row are a change both times", () => {
	const example = afterAnswers(given.solvedExample);
	const one = run(example, { kind: "reveal", reply: 0 }).workspace;
	assert.equal(spoken(one), "Step 2 is shown.");
	assert.equal(spoken(run(one, { kind: "reveal", reply: 0, all: true }).workspace), "The answer is shown.");
	assert.equal(spoken(run(afterAnswers(given.practiceProblem), { kind: "reveal", reply: 0 }).workspace), "Step 1 is shown.");

	const tried = (now: Workspace, verdict: "correct" | "not yet"): Workspace =>
		run(now, { kind: "check", reply: 0, answer: "3" }, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict, feedback: "" } }).workspace;
	const notYet = (reply: number): Message => ({ kind: "checked", className: given.hydrology, conversation: 4, reply, view: { shown: "checked", verdict: "not yet", feedback: "" } });
	const three = run(afterAnswers(given.solvedExample, given.solvedExample, given.solvedExample), ...[0, 1, 2].map((reply): Message => ({ kind: "check", reply, answer: "3" }))).workspace;
	const first = run(three, notYet(0)).workspace;
	const second = run(first, notYet(1)).workspace;
	assert.equal(spoken(first), "Not yet.");
	assert.equal(spoken(second), "Not yet.\u00a0");
	assert.equal(spoken(run(second, notYet(2)).workspace), "Not yet.");
	assert.equal(spoken(tried(tried(example, "not yet"), "not yet")), "Not yet.");
	assert.equal(spoken(tried(second, "correct")), "That is right.");
	assert.deepEqual(spokenElsewhere(second, "Not yet"), []);
	const failedTry = run(example, { kind: "check", reply: 0, answer: "3" }, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.equal(spoken(failedTry), "Claude is busy.");
	assert.deepEqual(spokenElsewhere(failedTry, "Claude is busy"), []);

	const checking = run(example, { kind: "check", reply: 0, answer: "3" }, { kind: "fresh" }).workspace;
	assert.equal(spoken(run(checking, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict: "correct", feedback: "" } }).workspace), "", "a try in a chat that is not open");
});

test("screen reader: that an answer is being checked and can be stopped is said once (issue 887), and is not said any more once the check has ended", () => {
	const words = "Checking your answer. You can stop it.";
	const checking = run(afterAnswers(given.solvedExample), { kind: "check", reply: 0, answer: "3" }).workspace;
	assert.deepEqual([spoken(checking), spokenElsewhere(checking, "Checking")], [words, []]);
	assert.equal(spoken(run(checking, { kind: "check", reply: 0, answer: "3" }).workspace), words, "pressed again");
	assert.equal(spoken(run(checking, { kind: "home" }).workspace), "", "elsewhere");
	const ended = (view: CheckView): string => spoken(run(checking, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view }).workspace);
	assert.equal(ended({ shown: "checked", verdict: "correct", feedback: "" }), "That is right.");
	assert.equal(ended({ shown: "cancelled" }), "Stopped. Your answer was not checked.");
	assert.equal(spoken(run(afterAnswers(given.solvedExample), { kind: "check", reply: 0, answer: " " }).workspace).includes("Checking"), false, "nothing to check");
	const reviewed = run(reviewing(2), { kind: "review", message: { kind: "answer", answer: "soil" } }).workspace;
	assert.deepEqual([spoken(reviewed), spokenElsewhere(reviewed, "Checking")], [words, []]);
	assert.equal(spoken(run(reviewing(2), { kind: "review", message: { kind: "answer", answer: null } }).workspace).includes("Checking"), false, "I don't know");
	assert.equal(spoken(run(reviewed, { kind: "review", message: { kind: "typed", answer: "x" } }).workspace), words);
});

test("screen reader: when files are in, how many were added is said once, with where to read about the others", () => {
	const importing = run(addingToHydrology(inHydrology), ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress }))).workspace;
	const files = [1, 2, 3].map((at) => ({ file: `${String(at)}.pdf`, imported: at < 3, message: "" }));
	const inTheList: Message = { kind: "classes", view: given.library };
	const ended = (imported: number, stopped = false): Workspace =>
		run(importing, { kind: "imported", view: { shown: "done", className: given.hydrology, stopped, files: files.map((file, at) => ({ ...file, imported: at < imported })) } }, inTheList).workspace;
	const unlisted = run(importing, { kind: "imported", view: given.mixedImportDone }).workspace;
	assert.equal(spoken(unlisted), "", "said before the cursor goes to the message box, which would cut it off");
	const mixed = run(unlisted, inTheList).workspace;
	assert.equal(spoken(mixed), "1 of 2 files added. The Files screen says why the other was not.");
	assert.deepEqual(spokenElsewhere(mixed, "files added"), []);
	assert.equal(spoken(ended(3)), "3 of 3 files added.");
	assert.equal(spoken(ended(1)), "1 of 3 files added. The Files screen says why the others were not.");
	assert.equal(spoken(ended(0)), "0 of 3 files added. The Files screen says why.");
	assert.equal(spoken(ended(1, true)), "Stopped. 1 of 3 files added.");

	const failed = run(importing, { kind: "imported", view: { shown: "problem", message: "The disk is full." } }, inTheList).workspace;
	assert.equal(spoken(failed), "The disk is full.");
	assert.deepEqual(spokenElsewhere(failed, "The disk is full."), []);
	assert.equal(spoken(run(importing, { kind: "pick", className: given.cellBiology }, { kind: "imported", view: given.mixedImportDone }, inTheList).workspace), "Hydrology: 1 of 2 files added. The Files screen says why the other was not.");

	const partly: Message = { kind: "progress", progress: { batch: 1, step: "finished", file: "scan.pdf", imported: true, message: "Page 2 has no text.", length: "3 pages", partlyRead: "f-1" } };
	const allIn = { shown: "done", className: given.hydrology, stopped: false, files: [{ file: "scan.pdf", imported: true, message: "" }] } as const;
	assert.equal(spoken(run(addFiles(inHydrology).workspace, { kind: "chose", paths: ["scan.pdf"] }, partly, { kind: "imported", view: { ...allIn, files: [...allIn.files] } }, inTheList).workspace), "1 of 1 file added. Some pages cannot be searched: the Files screen says which.");

	const empty = run(opening, { kind: "classes", view: { shown: "classes", classes: [{ name: given.hydrology, pair: 0, files: [], pagesCited: 0 }] } }, { kind: "pick", className: given.hydrology }, { kind: "add" }, { kind: "chose", paths: ["scan.pdf"] }).workspace;
	const whole: Message = { kind: "progress", progress: { batch: 1, step: "finished", file: "scan.pdf", imported: true, message: "", length: "3 pages" } };
	const unread = run(empty, whole, { kind: "imported", view: { ...allIn, files: [...allIn.files] } }, { kind: "classes", view: { shown: "problem", message: "The list could not be read." } }).workspace;
	assert.equal(unread.tab, "files");
	assert.equal(spoken(unread), "1 of 1 file added. The list could not be read.", "the count or the notice that shows with it is not said");
});

test("screen reader: the page is the window's main part, and each question, a practice problem, an open source or file and each file on the Map is a heading", () => {
	const headings = (now: Workspace): string[] => nodes(view(now), (each) => each.attrs["role"] === "heading").map(texts);
	const chat = afterAnswers(given.grounded, given.practiceProblem, given.refusal);
	const asked = [given.grounded.question, "Try one more · 1 step", given.refusal.question];
	assert.equal(only(nodes(view(chat), (each) => each.tag === "main")).attrs["class"], "main");
	assert.deepEqual(headings(chat), asked);
	const asking = ask(chat, "And quick flow?").workspace;
	assert.deepEqual(headings(asking), [...asked, "And quick flow?"]);
	assert.deepEqual(headings(run(asking, { kind: "asked", view: given.askProblem }).workspace), [...asked, "And quick flow?"]);
	assert.deepEqual(headings(guideOver(baseFlowStep)), ["What is base flow?"]);
	assert.deepEqual(headings(run(chat, { kind: "open", reply: 0, citation: given.notesPage3 }).workspace), [...asked, given.notesPage3.file]);
	const files = given.hydrologyMap.shown === "map" ? given.hydrologyMap.files.map((file) => file.filename) : [];
	const map = run(inHydrology, { kind: "tab", tab: "map" }, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap }).workspace;
	assert.deepEqual(headings(map), files);
	const [file] = view(run(inHydrology, { kind: "tab", tab: "files" }).workspace).children.flatMap((child) => (typeof child === "string" ? [] : withClass(child, "file-open")));
	assert.ok(file);
	assert.deepEqual(headings(run(inHydrology, { kind: "tab", tab: "files" }, clicked(file)).workspace), [file.attrs["aria-label"]?.replace("Open ", "")]);
});

test("source panel (brief): a citation opens its page beside the answer, by class and passage id, with line numbers, line breaks kept and the passage marked, and the chat stays in the window", () => {
	const answered = afterAnswers(given.grounded);
	const opened = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "1"))));
	assert.deepEqual(opened.requests, [{ call: "openSource", className: "Hydrology", passageId: "p-7f3a91" }]);
	const waiting = view(opened.workspace);
	assert.equal(waiting.attrs["data-panel"], "open");
	assert.match(texts(only(withClass(waiting, "source-panel"))), /Opening page 3…/);
	assert.equal(only(withClass(waiting, "chat")).tag, "section");
	assert.equal(nodes(waiting, (each) => each.tag === "article").length, 1);
	assert.equal(cites(waiting)[0]?.attrs["aria-pressed"], "true");

	const shown = only(withClass(view(run(opened.workspace, { kind: "source", view: given.page3 }).workspace), "source-panel"));
	assert.equal(pageSaid(shown), "Page 3 of 12");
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

	const slide = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "2"))), { kind: "source", view: given.slide7Source }).workspace;
	assert.equal(pageSaid(view(slide)), "Slide 7 of 18");
});

test("the source and file readers keep the same line numbers, with only the cited words marked in the source", () => {
	assert.ok(given.page3.shown === "source");
	const source = { ...given.page3, before: "\nBefore ", marked: "first\n\nlast", after: " after\n" };
	const cited = run(afterAnswers(given.grounded), { kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "source", view: source }).workspace;
	const text = source.before + source.marked + source.after;
	const reading = run(inHydrology, { kind: "open-file", id: "d-1c0a", page: 3 });
	const opened = run(reading.workspace, {
		kind: "paged",
		ticket: lastTicket(reading.requests),
		view: { shown: "page", className: given.hydrology, id: "d-1c0a", file: source.file, unit: source.unit, pageOrSlide: 3, pageCount: source.pageCount, text },
	}).workspace;
	const reader = labelled(view(cited), "Source");
	const file = labelled(view(opened), "File");
	for (const panel of [reader, file]) {
		assert.deepEqual(withClass(panel, "row").map(texts), ["1", "2Before first", "3", "4last after", "5"]);
	}
	assert.deepEqual(withClass(reader, "marked").map(texts), ["2Before first", "3", "4last after"]);
	assert.deepEqual(nodes(reader, (each) => each.tag === "mark").map(texts), ["first", "last"]);
	assert.deepEqual(withClass(file, "marked"), []);
	assert.deepEqual(nodes(file, (each) => each.tag === "mark"), []);
});

test("page picture (vision line 4): a PDF page's picture carries one mark per line of the cited passage, a slide's picture carries none, and a source without a picture shows only its text", () => {
	const answered = afterAnswers(given.grounded);
	const open = (source: typeof given.page3, chip = "1"): Node =>
		only(withClass(view(run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === chip))), { kind: "source", view: source }).workspace), "source-panel"));
	const pdf = open(given.page3Pictured);
	const figure = only(withClass(pdf, "page-picture"));
	assert.equal(figure.attrs["style"], "aspect-ratio: 1000 / 1294");
	assert.equal(only(nodes(figure, (each) => each.tag === "img")).attrs["src"], "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==");
	assert.deepEqual(
		withClass(figure, "passage-mark").map((each) => each.attrs["style"]),
		["left: 11.90%; top: 30.00%; width: 68.10%; height: 1.00%", "left: 11.90%; top: 32.00%; width: 75.40%; height: 1.00%"],
	);
	assert.equal(withClass(pdf, "row").length, 0);

	const slide = open(given.slide7Pictured, "2");
	assert.equal(withClass(slide, "page-picture").length, 1);
	assert.equal(withClass(slide, "passage-mark").length, 0);
	assert.equal(texts(only(withClass(slide, "picture-note"))), "A slide is one passage, so its picture carries no mark.");
	assert.equal(withClass(pdf, "picture-note").length, 0);

	assert.equal(withClass(open(given.page3), "page-picture").length, 0);
});

test("speaker notes (ruling 5, vision line 4, #419): with no slide picture ready, a notes source still carries its Speaker notes label above the quote, then the slide's text with only the notes lines marked", () => {
	const answered = afterAnswers(given.fromSpeakerNotes);
	const reading = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "2"))), { kind: "source", view: given.slide7NotesSource }).workspace;
	const body = only(withClass(view(reading), "source-body"));
	assert.deepEqual(
		body.children.map((each) => (typeof each === "string" ? each : (each.attrs["class"] ?? "").split(" ")[0])),
		["part-label", "cited-quote", "quote-actions", "page"],
	);
	assert.equal(texts(only(withClass(body, "part-label"))), "Speaker notes");
	assert.equal(texts(only(withClass(body, "cited-quote"))), "Show the August gauge record: the river never ran dry, because groundwater kept feeding it all month.");
	assert.deepEqual(withClass(body, "marked").map((row) => texts(only(withClass(row, "t")))), [
		"Show the August gauge record: the river never ran dry,",
		"because groundwater kept feeding it all month.",
	]);
});

test("speaker notes (ruling 5, vision line 4, #419): copying an answer lists a notes source as slide 7 · speaker notes", () => {
	const now = afterAnswers(given.fromSpeakerNotes);
	const copy = only(nodes(view(now), (each) => each.tag === "button" && each.attrs["aria-label"] === "Copy"));
	assert.deepEqual(run(now, clicked(copy)).requests, [
		{
			call: "copy",
			reply: 0,
			text: "Groundwater seeping into the channel keeps a river running between storms [1]. The August gauge record shows the river never ran dry [2].\n\nSources:\n[1] watershed-notes.pdf, page 3\n[2] groundwater-week-5.pptx, slide 7 · speaker notes",
		},
	]);
});

const pageSaid = (now: Node): string => texts(only(nodes(now, (each) => each.attrs["id"] === "beside-page")));

function readingPictured(source: typeof given.page3 = given.page3Pictured, chip = "1"): { workspace: Workspace; requests: Request[] } {
	const answered = afterAnswers(given.grounded);
	return run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === chip))), { kind: "source", view: source });
}

const drawnPage = (page: number): Message => ({
	kind: "drew",
	className: given.hydrology,
	passageId: "p-7f3a91",
	page,
	view: { shown: "picture", picture: { src: `data:image/webp;base64,PAGE${String(page)}`, width: 1000, height: 1294, marks: [] } },
});

test("source reader (AS-14): the panel leads with the file, the place and the cited words alone as a quote, then where it sits and the page picture, with Page 3 of 12 in its header", () => {
	const panel = only(withClass(view(readingPictured().workspace), "source-panel"));
	assert.equal(texts(only(withClass(panel, "source-title"))), "watershed-notes.pdf");
	assert.equal(pageSaid(panel), "Page 3 of 12");
	assert.equal(
		texts(only(withClass(panel, "cited-quote"))),
		"Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt.",
	);
	assert.equal(texts(only(withClass(panel, "reader-label"))), "Where it sits on page 3");
	assert.equal(pageSaid(panel), "Page 3 of 12");
	labelled(panel, "Copy quote");
	labelled(panel, "Open in Preview");
	assert.equal(labelled(panel, "Previous page").attrs["disabled"], undefined);

	const slide = only(withClass(view(readingPictured(given.slide7Pictured, "2").workspace), "source-panel"));
	assert.equal(texts(only(withClass(slide, "reader-label"))), "Where it sits on slide 7");
	assert.equal(pageSaid(slide), "Slide 7 of 18");
	labelled(slide, "Next slide");

	const plain = only(withClass(view(readingPictured(given.page3).workspace), "source-panel"));
	assert.equal(withClass(plain, "page-box").length, 0);
	assert.equal(withClass(plain, "reader-label").length, 0);
	assert.equal(withClass(plain, "cited-quote").length, 1);
	assert.equal(withClass(plain, "row").length, 9);
});

test("source reader (AS-14): Next asks for page 4 once, shows its picture with no mark and Page 4 of 12, Previous goes back to the cited page's marked picture without asking again, and the ends of the file stop", () => {
	const reading = readingPictured();
	const next = run(reading.workspace, clicked(labelled(only(withClass(view(reading.workspace), "source-panel")), "Next page")));
	assert.deepEqual(next.requests, [{ call: "drawPage", className: "Hydrology", passageId: "p-7f3a91", page: 4 }]);
	const waiting = only(withClass(view(next.workspace), "source-panel"));
	assert.equal(pageSaid(waiting), "Page 4 of 12");
	assert.match(texts(waiting), /Drawing page 4…/);

	const shown = only(withClass(view(run(next.workspace, drawnPage(4)).workspace), "source-panel"));
	assert.equal(only(nodes(only(withClass(shown, "page-picture")), (each) => each.tag === "img")).attrs["src"], "data:image/webp;base64,PAGE4");
	assert.equal(withClass(shown, "passage-mark").length, 0);
	assert.equal(withClass(shown, "cited-quote").length, 0);

	const back = run(next.workspace, drawnPage(4), { kind: "stepPage", by: -1 });
	assert.deepEqual(back.requests, []);
	const cited = only(withClass(view(back.workspace), "source-panel"));
	assert.equal(pageSaid(cited), "Page 3 of 12");
	assert.equal(withClass(cited, "passage-mark").length, 2);

	const again = run(back.workspace, { kind: "stepPage", by: 1 });
	assert.deepEqual(again.requests, []);

	const first = run(reading.workspace, { kind: "stepPage", by: -1 }, { kind: "stepPage", by: -1 });
	assert.deepEqual(first.requests.map((each) => (each.call === "drawPage" ? each.page : undefined)), [2, 1]);
	const atStart = only(withClass(view(first.workspace), "source-panel"));
	assert.equal(pageSaid(atStart), "Page 1 of 12");
	assert.equal(labelled(atStart, "Previous page").attrs["disabled"], "");
	assert.deepEqual(run(first.workspace, { kind: "stepPage", by: -1 }).requests, []);
	const toEnd = run(reading.workspace, ...Array.from({ length: 12 }, (): Message => ({ kind: "stepPage", by: 1 })));
	assert.equal(pageSaid(only(withClass(view(toEnd.workspace), "source-panel"))), "Page 12 of 12");
	assert.equal(labelled(only(withClass(view(toEnd.workspace), "source-panel")), "Next page").attrs["disabled"], "");
});

test("source reader (AS-14): a page that cannot be drawn says so in the picture's place and keeps the page arrows; a picture that arrives after the reader closed is dropped", () => {
	const reading = readingPictured();
	const stepped = run(reading.workspace, { kind: "stepPage", by: 1 }, { kind: "drew", className: given.hydrology, passageId: "p-7f3a91", page: 4, view: { shown: "problem", message: "That page could not be drawn." } });
	const panel = only(withClass(view(stepped.workspace), "source-panel"));
	assert.match(texts(panel), /That page could not be drawn\./);
	assert.equal(pageSaid(panel), "Page 4 of 12");
	assert.equal(withClass(panel, "page-picture").length, 0);

	const closed = run(reading.workspace, { kind: "stepPage", by: 1 }, { kind: "back" }, drawnPage(4));
	assert.equal(closed.workspace.reading, undefined);
});

test("source reader: a page on its way holds up no other page and is not asked for twice, and its late picture is kept without changing the page on show", () => {
	const waiting = run(readingPictured().workspace, { kind: "stepPage", by: 1 }, { kind: "stepPage", by: 1 });
	assert.deepEqual(waiting.requests.map((each) => (each.call === "drawPage" ? each.page : undefined)), [4, 5]);
	const back = run(waiting.workspace, drawnPage(5), { kind: "stepPage", by: -1 }, { kind: "stepPage", by: 1 });
	assert.deepEqual(back.requests, []);
	const src = (now: Workspace): string | undefined => only(nodes(only(withClass(view(now), "page-picture")), (each) => each.tag === "img")).attrs["src"];
	assert.equal(src(back.workspace), "data:image/webp;base64,PAGE5");
	const late = run(back.workspace, drawnPage(4));
	assert.equal(src(late.workspace), "data:image/webp;base64,PAGE5");
	const kept = run(late.workspace, { kind: "stepPage", by: -1 });
	assert.deepEqual(kept.requests, []);
	assert.equal(src(kept.workspace), "data:image/webp;base64,PAGE4");
});

test("source reader: after a drawing that stopped, turning to another page asks for that page", () => {
	const stopped = run(readingPictured().workspace, { kind: "stepPage", by: 1 }, { kind: "drew", className: given.hydrology, passageId: "p-7f3a91", page: 4, view: { shown: "stopped", message: "Stopped." } }).workspace;
	assert.equal(stopped.trouble, "Stopped.");
	const next = run(stopped, { kind: "stepPage", by: 1 });
	assert.deepEqual(next.requests, [{ call: "drawPage", className: given.hydrology, passageId: "p-7f3a91", page: 5 }]);
	assert.deepEqual(run(next.workspace, { kind: "stepPage", by: -1 }).requests, [{ call: "drawPage", className: given.hydrology, passageId: "p-7f3a91", page: 4 }]);
});

test("source reader: a turned page has its words under its picture and not the cited quote, and the cited page has its quote back", () => {
	assert.ok(given.page3Pictured.shown === "source");
	const at = { className: given.hydrology, passageId: "p-7f3a91" };
	const read = (page: number): Request => ({ call: "readTurned", ...at, fileId: "d-1c0a", page });
	const words = (page: number, view: PageView): Message => ({ kind: "turnedText", ...at, page, view });
	const loaded = (page: number, text: string): Message => words(page, { shown: "page", className: given.hydrology, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: page, pageCount: 12, text });
	const reading = readingPictured({ ...given.page3Pictured, documentId: "d-1c0a" }).workspace;
	const body = (now: Workspace): Node => only(withClass(view(now), "source-body"));
	const labels = (now: Workspace): string[] => withClass(body(now), "reader-label").map(texts);
	const quoted = (now: Workspace): number => ["cited-quote", "quote-actions"].flatMap((each) => withClass(body(now), each)).length;
	assert.deepEqual([labels(reading), quoted(reading)], [["Where it sits on page 3"], 2]);

	const next = run(reading, { kind: "stepPage", by: 1 });
	assert.deepEqual(next.requests, [read(4), { call: "drawPage", ...at, page: 4 }]);
	assert.deepEqual([labels(next.workspace), quoted(next.workspace)], [[], 0]);
	const shown = run(next.workspace, loaded(4, "Quick flow\nfollows a storm."), drawnPage(4)).workspace;
	assert.deepEqual(labels(shown), ["Text on this page"]);
	assert.deepEqual(withClass(body(shown), "t").map(texts), ["Quick flow", "follows a storm."]);
	const back = run(shown, { kind: "stepPage", by: -1 });
	assert.deepEqual([labels(back.workspace), quoted(back.workspace), withClass(body(back.workspace), "t")], [["Where it sits on page 3"], 2, []]);
	assert.deepEqual(run(back.workspace, { kind: "stepPage", by: 1 }).requests, []);

	assert.match(texts(body(run(next.workspace, loaded(4, " ")).workspace)), /Fathom found no text on this page\. It may be a scan, a picture or damaged\./);
	const refused = { shown: "problem", message: "Fathom stopped before it finished." } as const;
	const both = run(next.workspace, words(4, refused), { kind: "drew", ...at, page: 4, view: refused }).workspace;
	assert.equal(texts(body(both)).split(refused.message).length, 2, "one reason for both is said once");
	const deleted = run(next.workspace, words(4, { shown: "problem", message: "That document is not in this class; refresh the list." }), { kind: "drew", ...at, page: 4, view: { shown: "problem", message: "That page could not be drawn." } }).workspace;
	assert.match(texts(body(deleted)), /That page could not be drawn\./);
	assert.doesNotMatch(texts(body(deleted)), /refresh the list/, "with no picture either, only the picture's reason is given");
	assert.match(texts(body(run(next.workspace, words(4, refused), drawnPage(4)).workspace)), /Fathom stopped before it finished\./);

	const elsewhere = run(next.workspace, { ...loaded(4, "Another file."), passageId: "p-other" } as Message).workspace;
	assert.deepEqual(labels(elsewhere), []);
	const stopped = run(next.workspace, words(4, { shown: "stopped", message: "Stopped." }), drawnPage(4)).workspace;
	assert.equal(stopped.trouble, "Stopped.");
	assert.deepEqual(run(stopped, { kind: "stepPage", by: 1 }, { kind: "stepPage", by: -1 }).requests.slice(-1), [read(4)]);
});

test("source reader: a late picture or Preview reply for another file of the same name is not shown under the source now open", () => {
	assert.ok(given.page3Pictured.shown === "source");
	const older = run(readingPictured().workspace, { kind: "stepPage", by: 1 }).workspace;
	const newer = run(
		older,
		{ kind: "open", reply: 0, citation: { ...given.notesPage3, number: 2, passageId: "p-newer-copy" } },
		{ kind: "source", view: { ...given.page3Pictured, passageId: "p-newer-copy" } },
	).workspace;

	const late = run(newer, drawnPage(4), { kind: "previewed", className: given.hydrology, passageId: "p-7f3a91", page: 4, view: { shown: "done" } }).workspace;
	assert.deepEqual(late.reading?.drawn, {});
	assert.equal(late.reading.opened, undefined);
	assert.deepEqual(run(late, { kind: "stepPage", by: 1 }).requests, [{ call: "drawPage", className: given.hydrology, passageId: "p-newer-copy", page: 4 }]);
});

test("source reader: the button that opens the file is drawn as a plain diagonal arrow, for a page and for a slide", () => {
	for (const [reading, name] of [[readingPictured(), "Open in Preview"], [readingPictured(given.slide7Pictured, "2"), "Open file"]] as const) {
		const drawing = only(nodes(labelled(only(withClass(view(reading.workspace), "page-acts")), name), (each) => each.tag === "svg"));
		assert.deepEqual([drawing.attrs["width"], drawing.attrs["height"], drawing.attrs["viewBox"], drawing.attrs["stroke-width"]], ["18", "18", "0 0 24 24", "1.75"], name);
		assert.deepEqual(nodes(drawing, (each) => each.tag === "path").map((each) => each.attrs["d"]), ["M7 7h10v10", "M7 17 17 7"], `${name}: an arrow with no box around it`);
	}
});

test("source reader (AS-14, whole-file Preview): Copy sends the cited words alone to the clipboard and shows Copied; Open in Preview asks for the file at the page on show, then names the page to go to until the reader steps", () => {
	const reading = readingPictured();
	const panel = only(withClass(view(reading.workspace), "source-panel"));
	const copy = run(reading.workspace, clicked(labelled(panel, "Copy quote")));
	assert.deepEqual(copy.requests, [
		{ call: "copy", text: "Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt.", reply: -1 },
	]);
	const copied = run(copy.workspace, { kind: "copied", reply: -1, ok: true }).workspace;
	assert.equal(labelled(only(withClass(view(copied), "source-panel")), "Copy quote").attrs["data-tip"], "Copied");

	const stepped = run(reading.workspace, { kind: "stepPage", by: 1 }, drawnPage(4));
	const preview = run(stepped.workspace, clicked(labelled(only(withClass(view(stepped.workspace), "source-panel")), "Open in Preview")));
	assert.deepEqual(preview.requests, [{ call: "openInPreview", className: "Hydrology", passageId: "p-7f3a91", page: 4 }]);
	const hintOf = (now: Workspace): string[] => withClass(only(withClass(view(now), "source-panel")), "reader-hint").map(texts);
	assert.deepEqual(hintOf(preview.workspace), []);

	const previewed = (view: Extract<Message, { kind: "previewed" }>["view"], passageId = "p-7f3a91"): Message => ({ kind: "previewed", className: given.hydrology, passageId, page: 4, view });
	const opened = run(preview.workspace, previewed({ shown: "done" })).workspace;
	assert.equal(opened.trouble, undefined);
	assert.deepEqual(hintOf(opened), ["Opened in Preview. Go to page 4."]);
	assert.deepEqual(hintOf(run(opened, { kind: "stepPage", by: 1 }).workspace), []);

	const refused = run(preview.workspace, previewed({ shown: "problem", message: "The file could not be opened in Preview." })).workspace;
	assert.equal(refused.toast?.text, "The file could not be opened in Preview.");
	assert.equal(refused.trouble, undefined, "a one-off failure left a banner that nothing takes away");
	const helperStopped = run(preview.workspace, previewed({ shown: "stopped", message: "The tutor stopped." })).workspace;
	assert.equal(helperStopped.trouble, "The tutor stopped.");
	assert.deepEqual(hintOf(refused), []);
	assert.deepEqual(hintOf(run(preview.workspace, previewed({ shown: "done" }, "p-c20e44")).workspace), []);

	const deck = readingPictured(given.slide7Pictured, "2").workspace;
	const slides = run(deck, clicked(labelled(only(withClass(view(deck), "source-panel")), "Open file")));
	assert.deepEqual(slides.requests, [{ call: "openInPreview", className: "Hydrology", passageId: "p-c20e44", page: 7 }]);
	const slideOpened = run(slides.workspace, { kind: "previewed", className: given.hydrology, passageId: "p-c20e44", page: 7, view: { shown: "done" } }).workspace;
	assert.deepEqual(hintOf(slideOpened), ["Opened. Go to slide 7."]);
});

test("source reader (AS-09, AS-10): the header carries the real source number as a grey tag, from an answer or a Guide me hint, and no tag when the page was opened from Review or the Map with no number", () => {
	const tagOf = (now: Workspace): string[] => withClass(only(withClass(view(now), "source-panel")), "source-tag").map(texts);

	assert.deepEqual(tagOf(readingPictured().workspace), ["1"]);
	assert.deepEqual(tagOf(readingPictured(given.slide7Pictured, "2").workspace), ["2"]);

	const guiding = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const fromHint = run(guiding, clicked(only(cites(guideCard(guiding)))), { kind: "source", view: given.page3 });
	assert.ok((fromHint.workspace.reading?.reply ?? 0) < 0, "a Guide me hint opens its source under a negative reply index");
	assert.deepEqual(tagOf(fromHint.workspace), ["1"]);

	const noNumber = { number: 0, passageId: "p-7f3a91", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3 } as const;
	const fromReview = run(inHydrology, { kind: "showPage", citation: noNumber }, { kind: "source", view: given.page3 });
	assert.equal(fromReview.workspace.reading?.citation.number, 0);
	assert.deepEqual(tagOf(fromReview.workspace), []);
	const fromMap = run(inHydrology, { kind: "openPage", file: "watershed-notes.pdf", unit: "page", page: 3, passage: "p-7f3a91" }, { kind: "source", view: given.page3 });
	assert.deepEqual(tagOf(fromMap.workspace), []);
	assert.equal(texts(only(withClass(only(withClass(view(fromMap.workspace), "source-panel")), "source-title"))), "watershed-notes.pdf");
});

test("citation preview (brief): every chip carries its file and page, and the cited words once the page was read ahead of the click, and a read-ahead page opens at once", () => {
	const answered = afterAnswers(given.grounded);
	const plain = withClass(view(answered), "preview").map(texts);
	assert.deepEqual(plain, ["watershed-notes.pdf · page 3", "groundwater-week-5.pptx · slide 7"]);

	const ahead = run(answered, { kind: "peeked", view: given.page3 }).workspace;
	assert.equal(
		texts(withClass(view(ahead), "preview")[0] ?? ""),
		"watershed-notes.pdf · page 3Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt.",
	);
	const opened = run(ahead, clicked(only(cites(view(ahead)).filter((each) => texts(each) === "1"))));
	assert.deepEqual(opened.requests, []);
	assert.equal(opened.workspace.reading?.source, given.page3);
	assert.deepEqual(run(answered, { kind: "peeked", view: { shown: "problem", message: "x" } }).workspace, answered);
});

test("suggested next question (brief): the empty box shows a grey suggestion from the class's files, Tab takes it, Down shows another, and typed text is left alone", () => {
	const box = (now: Workspace): Node => only(nodes(view(now), (each) => each.tag === "textarea"));
	const first = box(inHydrology);
	assert.equal(first.attrs["placeholder"], "What are the main ideas in watershed notes?");
	assert.deepEqual(first.keys?.["Tab"], { fill: "What are the main ideas in watershed notes?", whenEmpty: true });
	assert.deepEqual(first.keys["ArrowDown"], { message: { kind: "hint", step: 1 }, whenEmpty: true });
	assert.deepEqual(first.keys["Enter"], { submit: true, ignoresHeld: true });

	const next = run(inHydrology, { kind: "hint", step: 1 }).workspace;
	assert.equal(box(next).attrs["placeholder"], "What are the main ideas in groundwater?");
	assert.equal(box(run(next, { kind: "hint", step: 1 }).workspace).attrs["placeholder"], "What are the main ideas in watershed notes?");
	assert.equal(box(run(inHydrology, { kind: "hint", step: -1 }).workspace).attrs["placeholder"], "What are the main ideas in groundwater?");

	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const week3 = { id: "d-4b19", filename: "week-3.pdf", length: "9 pages", unit: "page" as const, pageCount: 9, addedAt: null, firstPage: "Week 3 The Champagne fairs" };
	const unnamed = run(loaded, { kind: "classes", view: { shown: "classes", classes: listed.map((each) => (each.name === "Medieval Trade" ? { ...each, files: [week3] } : each)) } }).workspace;
	const none = run(pick(unnamed, "Medieval Trade").workspace);
	assert.equal(box(none.workspace).attrs["placeholder"], "Ask about Medieval Trade");
	assert.equal(box(none.workspace).keys?.["Tab"] === undefined ? false : Object.keys(box(none.workspace).keys?.["Tab"] ?? {}).length, 0);
});

test("suggested next question (brief): after an answer the suggestions come from topics next to the cited page and skip what was already asked", () => {
	const answered = run(afterAnswers(given.grounded), { kind: "peeked", view: given.page3 }).workspace;
	const placeholder = only(nodes(view(answered), (each) => each.tag === "textarea")).attrs["placeholder"];
	assert.equal(placeholder, "What does the material say about stream flow and its parts?");
	const repeated = run(afterAnswers(given.grounded, { ...given.grounded, question: placeholder }), { kind: "peeked", view: given.page3 }).workspace;
	const next = only(nodes(view(repeated), (each) => each.tag === "textarea")).attrs["placeholder"];
	assert.equal(next, "What are the main ideas in watershed notes?");
});

test("files tab (old intents): a class lists only its own files, and a class with none says what to do", () => {
	const onFiles = run(inHydrology, { kind: "tab", tab: "files" }).workspace;
	const material = texts(only(withClass(view(onFiles), "shelf")));
	assert.match(material, /watershed-notes\.pdf/);
	assert.match(material, /groundwater-week-5\.pptx/);
	assert.doesNotMatch(material, /cell-structure/);

	const bare = run(loaded, { kind: "classes", view: { shown: "classes", classes: [{ name: "Soil Science", pair: 3, pagesCited: 0, files: [] }] } }).workspace;
	const emptyFiles = run(run(bare, { kind: "pick", className: "Soil Science" }).workspace, { kind: "tab", tab: "files" }).workspace;
	assert.match(texts(view(emptyFiles)), /PDF and PowerPoint files\. Fathom reads them page by page/);
});

test("return to the conversation: going back closes the source and keeps the class, conversation and the citation to return to", () => {
	const answered = afterAnswers(given.grounded);
	const reading = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "2"))), { kind: "source", view: given.slide7Source }).workspace;
	const closing = labelled(view(reading), "Close source");
	assert.deepEqual(clicked(closing), { kind: "back" });
	assert.deepEqual(only(withClass(view(reading), "source-panel")).keys?.["Escape"], { message: { kind: "back" } });
	const back = run(reading, clicked(closing)).workspace;
	const shown = view(back);
	assert.equal(shown.attrs["data-panel"], "closed");
	assert.deepEqual(withClass(shown, "source-panel"), []);
	assert.equal(classRow(shown, "Hydrology").attrs["aria-current"], "true");
	assert.deepEqual(cites(shown).map((each) => each.attrs["data-return"]), [undefined, "true"]);
	const followUp = ask(back, "Where does it come from?");
	assert.deepEqual(followUp.requests, [{ call: "ask", className: "Hydrology", question: "Where does it come from?", conversation: 4 }]);
});

function holding(start: Workspace, held: Record<string, ShownFile[]>): Workspace {
	const classes = [given.hydrology, given.cellBiology].map((name, pair) => ({ name, pair, pagesCited: 0, files: held[name] ?? [] }));
	return run(start, { kind: "classes", view: { shown: "classes", classes } }).workspace;
}

const notesNow: ShownFile = { id: "d-new", filename: "watershed-notes.pdf", length: "12 pages", unit: "page", pageCount: 12, addedAt: null, firstPage: "Watershed notes" };

test("missing source: when the class has one file of the cited name and page, the panel says the cited copy is gone and its button opens that page in Files", () => {
	const answered = holding(afterAnswers(given.partial), { [given.hydrology]: [notesNow] });
	const opened = run(answered, clicked(only(cites(view(answered)))), { kind: "source", view: given.page9Missing }).workspace;
	const panel = only(withClass(view(opened), "source-panel"));
	assert.match(texts(panel), /Fathom no longer has the copy of watershed-notes\.pdf this came from\. The one in this class now may be different\.Cited from watershed-notes\.pdf, page 9\./);
	assert.doesNotMatch(texts(panel), /no longer in Hydrology/);

	const shown = run(opened, clicked(button(panel, "Open page 9")));
	assert.deepEqual(shown.requests, [{ call: "readPage", className: given.hydrology, fileId: "d-new", page: 9, ticket: opened.ticket + 1 }]);
	const text = "Base flow by hydrograph separation";
	const paged = run(shown.workspace, { kind: "paged", ticket: lastTicket(shown.requests), view: { shown: "page", className: given.hydrology, id: "d-new", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 9, pageCount: 12, text } }).workspace;
	assert.equal(paged.tab, "files");
	assert.match(texts(labelled(view(paged), "File")), /watershed-notes\.pdf.*Page 9 of 12.*Base flow by hydrograph separation/);

	const back = run(paged, { kind: "tab", tab: "ask" }).workspace;
	button(only(withClass(view(back), "source-panel")), "Open page 9");

	const heard = run(listening(opened), clicked(button(panel, "Open page 9")));
	assert.deepEqual(heard.requests, [...shown.requests, { call: "stopListening" }]);
	assert.equal(heard.workspace.voice, undefined);
});

test("missing source: the library's own words stay, with no button, when no file fits for certain", () => {
	const twin = { ...notesNow, id: "d-twin" };
	const answered = afterAnswers(given.partial);
	const missing = run(answered, clicked(only(cites(view(answered)))), { kind: "source", view: given.page9Missing }).workspace;
	const target = { kind: "file", className: given.hydrology, id: "d-new", filename: "watershed-notes.pdf" } as const;
	const unsure: Record<string, Workspace> = {
		"the file is not there": holding(missing, { [given.hydrology]: [{ ...notesNow, filename: "other-notes.pdf" }] }),
		"the new version is shorter": holding(missing, { [given.hydrology]: [{ ...notesNow, pageCount: 8 }] }),
		"two files here have the name": holding(missing, { [given.hydrology]: [notesNow, twin] }),
		"the file is in another class, where the chat may have come from": holding(missing, { [given.cellBiology]: [twin] }),
		"another class has a file of the name too": holding(missing, { [given.hydrology]: [notesNow], [given.cellBiology]: [twin] }),
		"the file is being deleted": run(holding(missing, { [given.hydrology]: [notesNow] }), { kind: "remove", target }).workspace,
	};
	for (const [because, now] of Object.entries(unsure)) {
		const panel = only(withClass(view(now), "source-panel"));
		assert.match(texts(panel), /This passage is no longer in Hydrology\..*Cited from watershed-notes\.pdf, page 9\./, because);
		assert.deepEqual(withClass(panel, "quiet-button"), [], because);
	}
});

test("missing source: once files are added, only a passage that was gone is asked for again, so the same file added back opens where it was cited", () => {
	const answered = holding(run(afterAnswers(given.partial), { kind: "peeked", view: given.page9Missing }).workspace, {});
	const cite = clicked(only(cites(view(answered))));
	const lookup: Request = { call: "openSource", className: given.hydrology, passageId: given.notesPage9.passageId };
	const adding: Message[] = [{ kind: "tab", tab: "files" }, { kind: "add" }, { kind: "chose", paths: ["/a/watershed-notes.pdf"] }, { kind: "imported", view: given.mixedImportDone }];

	const leftOpen = run(answered, cite, { kind: "source", view: given.page9Missing }).workspace;
	const added = run(leftOpen, ...adding);
	assert.deepEqual(added.requests.filter((each) => each.call === "openSource"), [lookup]);
	const listedAgain = run(holding(added.workspace, { [given.hydrology]: [notesNow] }), { kind: "tab", tab: "ask" }).workspace;
	assert.match(texts(only(withClass(view(listedAgain), "source-panel"))), /Opening page 9…/);

	const closed = holding(run(answered, ...adding).workspace, { [given.hydrology]: [notesNow] });
	assert.deepEqual(run(closed, cite).requests, [lookup]);

	const grounded = run(afterAnswers(given.grounded), { kind: "peeked", view: given.page3 }).workspace;
	const found = clicked(only(cites(view(grounded)).filter((each) => texts(each) === "1")));
	const kept = run(grounded, found, ...adding);
	assert.deepEqual(kept.requests.filter((each) => each.call === "openSource"), []);
	assert.deepEqual(kept.workspace.reading?.source, given.page3);
	assert.deepEqual(run(kept.workspace, found).requests, []);
});

test("missing source: a citation whose passage is gone says so and still names the file and page it was cited from", () => {
	const answered = holding(afterAnswers(given.partial), {});
	const opened = run(answered, clicked(only(cites(view(answered)))), { kind: "source", view: given.page9Missing }).workspace;
	const shown = texts(only(withClass(view(opened), "source-panel")));
	assert.match(shown, /This passage is no longer in Hydrology\./);
	assert.match(shown, /Cited from watershed-notes\.pdf, page 9\./);

	const trouble = run(answered, clicked(only(cites(view(answered)))), {
		kind: "source",
		view: { shown: "stopped", className: given.hydrology, passageId: given.notesPage9.passageId, message: "Fathom lost touch with your library. Quit Fathom and open it again." },
	}).workspace;
	assert.match(texts(only(withClass(view(trouble), "source-panel"))), /Fathom lost touch with your library\./);
});

test("missing source: a passage that was gone when the chat was opened is asked for again on a click, so a file added back opens", () => {
	const ahead = run(afterAnswers(given.partial), { kind: "peeked", view: given.page9Missing }).workspace;
	const opened = run(ahead, clicked(only(cites(view(ahead)))));
	assert.deepEqual(opened.requests, [{ call: "openSource", className: given.hydrology, passageId: given.partial.citations[0]?.passageId }]);
	assert.match(texts(only(withClass(view(opened.workspace), "source-panel"))), /Opening page 9…/);
});

test("a page that came without its picture is asked for again when it is opened again from the Map or Review, and when a new answer cites it", () => {
	const fromMap: Message = { kind: "openPage", file: "watershed-notes.pdf", unit: "page", page: 3, passage: given.notesPage3.passageId };
	const fromReview: Message = { kind: "showPage", citation: given.notesPage3 };
	const bare = run(inHydrology, fromMap, { kind: "source", view: given.page3 }, { kind: "back" }).workspace;
	const drawn = run(bare, fromMap, { kind: "source", view: given.page3Pictured }, { kind: "back" }).workspace;
	for (const open of [fromMap, fromReview]) {
		assert.deepEqual(run(bare, open).requests, [{ call: "openSource", className: given.hydrology, passageId: given.notesPage3.passageId }]);
		const again = run(drawn, open);
		assert.deepEqual(again.requests, []);
		assert.deepEqual(again.workspace.reading?.source, given.page3Pictured);
	}
	const ahead = (start: Workspace): string[] => run(start, { kind: "asked", view: given.answered(given.grounded) }).requests.flatMap((each) => (each.call === "peekSource" ? [each.passageId] : []));
	assert.deepEqual(ahead(bare), [given.notesPage3.passageId, given.slide7.passageId]);
	assert.deepEqual(ahead(drawn), [given.slide7.passageId]);
});

test("a slide shown as an earlier version drew it is asked for again when it is opened or cited again, until the picture drawn since arrives", () => {
	const lookup: Request = { call: "openSource", className: given.hydrology, passageId: given.slide7.passageId };
	const ahead = (start: Workspace): string[] => run(start, { kind: "asked", view: given.answered(given.grounded) }).requests.flatMap((each) => (each.call === "peekSource" ? [each.passageId] : []));
	const answered = run(afterAnswers(given.grounded), { kind: "peeked", view: given.slide7DrawnEarlier }).workspace;
	const cite = clicked(only(cites(view(answered)).filter((each) => texts(each) === "2")));

	const early = run(answered, cite);
	assert.deepEqual(early.requests, [lookup]);
	const shown = only(withClass(view(early.workspace), "page-picture"));
	assert.equal(only(nodes(shown, (each) => each.tag === "img")).attrs["src"], "data:image/webp;base64,EARLIER");
	assert.deepEqual(ahead(early.workspace), [given.notesPage3.passageId, given.slide7.passageId]);

	const since = run(early.workspace, { kind: "source", view: given.slide7Pictured }).workspace;
	assert.deepEqual(since.reading?.source, given.slide7Pictured);
	const again = run(since, { kind: "back" }, cite);
	assert.deepEqual(again.requests, []);
	assert.deepEqual(again.workspace.reading?.source, given.slide7Pictured);
	assert.deepEqual(ahead(again.workspace), [given.notesPage3.passageId]);
});

test("a slide already on screen stays when asking for its new picture meets trouble, and is asked for again the next time it is opened", () => {
	const answered = afterAnswers(given.grounded);
	const early = run(answered, { kind: "peeked", view: given.slide7DrawnEarlier }).workspace;
	const cite = clicked(only(cites(view(answered)).filter((each) => texts(each) === "2")));
	for (const trouble of [
		{ shown: "problem", message: "Another window is using the library; close it and try again." },
		{ shown: "stopped", message: "Fathom lost touch with your library. Quit Fathom and open it again." },
	] as const) {
		const failure = { ...trouble, className: given.hydrology, passageId: given.slide7.passageId };
		const kept = run(early, cite, { kind: "source", view: failure }).workspace;
		assert.deepEqual(kept.reading?.source, given.slide7DrawnEarlier);
		assert.deepEqual(run(kept, { kind: "back" }, cite).requests, [{ call: "openSource", className: given.hydrology, passageId: given.slide7.passageId }]);

		const nothingYet = run(answered, cite, { kind: "source", view: failure }).workspace;
		assert.deepEqual(nothingYet.reading?.source, failure);
	}
});

test("renaming a class keeps an earlier slide visible and refreshes the picture in the renamed class", () => {
	const early = run(afterAnswers(given.grounded), { kind: "peeked", view: given.slide7DrawnEarlier }).workspace;
	const cite = clicked(only(cites(view(early)).filter((each) => texts(each) === "2")));
	const waiting = run(early, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" }, cite);
	const renamed = run(waiting.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } });
	assert.deepEqual(renamed.requests.filter((r) => r.call === "openSource"), [{ call: "openSource", className: "Rivers", passageId: given.slide7.passageId }]);
	const late = run(renamed.workspace, { kind: "source", view: given.slide7Pictured });
	assert.deepEqual(late.workspace.reading?.source, given.slide7DrawnEarlier);
	const fresh = { ...given.slide7Pictured, className: "Rivers" };
	assert.deepEqual(run(late.workspace, { kind: "source", view: fresh }).workspace.reading?.source, fresh);
});

test("renaming a class retries a pending page drawing but leaves a finished page alone", () => {
	const renaming = run(readingPictured().workspace, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" });
	const next = run(renaming.workspace, { kind: "stepPage", by: 1 });
	const accepted = { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } } as const;
	const renamed = run(next.workspace, accepted);
	assert.deepEqual(renamed.requests.filter((r) => r.call === "drawPage"), [{ call: "drawPage", className: "Rivers", passageId: given.notesPage3.passageId, page: 4 }]);
	const drawing = drawnPage(4);
	assert.ok(drawing.kind === "drew" && drawing.view.shown === "picture");
	const late = run(renamed.workspace, drawing);
	assert.equal(late.workspace.reading?.drawn[4], undefined);
	const finished = run(late.workspace, { ...drawing, className: "Rivers" });
	assert.deepEqual(finished.workspace.reading?.drawn[4], drawing.view.picture);
	const ready = run(next.workspace, drawing, accepted);
	assert.deepEqual(ready.requests.filter((r) => r.call === "drawPage" || r.call === "openSource"), []);
});

test("a class renamed while a citation is opening retries just the pending lookup under its new name", () => {
	const renaming = run(afterAnswers(given.grounded), { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" });
	const waiting = run(renaming.workspace, { kind: "open", reply: 0, citation: given.notesPage3 });
	const passageId = given.notesPage3.passageId;
	assert.deepEqual(waiting.requests, [{ call: "openSource", className: given.hydrology, passageId }]);
	const accepted = { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } } as const;
	const renamed = run(waiting.workspace, accepted);
	assert.deepEqual(renamed.requests.filter((r) => r.call === "openSource"), [{ call: "openSource", className: "Rivers", passageId }]);
	const late = run(renamed.workspace, { kind: "source", view: { shown: "problem", message: "Class gone.", className: given.hydrology, passageId } });
	assert.equal(late.workspace.reading?.source, undefined);
	const source = { ...given.page3, className: "Rivers" };
	assert.deepEqual(run(late.workspace, { kind: "source", view: source }).workspace.reading?.source, source);
	const ready = run(waiting.workspace, { kind: "source", view: given.page3 }, accepted);
	assert.deepEqual(ready.requests.filter((r) => r.call === "openSource"), []);
	const other = run(waiting.workspace, { ...accepted, name: given.cellBiology });
	assert.deepEqual(other.requests.filter((r) => r.call === "openSource"), []);
});

test("source reader: a late failure from another passage or class leaves the current citation alone", () => {
	const answered = afterAnswers(given.grounded);
	const [first, second] = cites(view(answered));
	assert.ok(first && second);
	const waiting = run(answered, clicked(first), clicked(second)).workspace;
	const unavailable = { shown: "missing", className: given.hydrology, passageId: given.slide7.passageId, message: "The slide is missing." } as const;
	const missing = run(waiting, { kind: "source", view: unavailable }).workspace;
	for (const shown of ["problem", "stopped"] as const) {
		const failure = { shown, message: "Could not open the passage.", className: given.hydrology, passageId: given.slide7.passageId };
		for (const late of [{ ...failure, passageId: given.notesPage3.passageId }, { ...failure, className: given.cellBiology }]) {
			assert.equal(run(waiting, { kind: "source", view: late }).workspace.reading?.source, undefined);
			assert.deepEqual(run(missing, { kind: "source", view: late }).workspace.reading?.source, unavailable);
		}
		assert.deepEqual(run(waiting, { kind: "source", view: failure }).workspace.reading?.source, failure);
		assert.deepEqual(run(missing, { kind: "source", view: failure }).workspace.reading?.source, unavailable);
	}
});

test("exact evidence: a source that arrives for a citation no longer open is not shown", () => {
	const answered = afterAnswers(given.grounded);
	const [first, second] = cites(view(answered));
	assert.ok(first && second);
	const late = run(answered, clicked(first), clicked(second), { kind: "source", view: given.page3 }).workspace;
	const shown = texts(only(withClass(view(late), "source-panel")));
	assert.match(shown, /Opening slide 7…/);
	assert.doesNotMatch(shown, /Stream flow and its parts/);
});

test("failed state: the tutor stopping, a status call that finds trouble, or the library not opening, shows its message in the quiet banner and nothing shows while all is well", () => {
	const stopped = run(inHydrology, { kind: "stopped", message: "Fathom could not start properly. Quit Fathom and open it again." }).workspace;
	assert.match(texts(only(withClass(view(stopped), "banner"))), /Fathom could not start properly\./);
	const problem = run(opening, { kind: "status", view: { shown: "problem", message: "The library file could not be opened.", claude: { state: "unused" } } }).workspace;
	assert.match(texts(only(withClass(view(problem), "banner"))), /The library file could not be opened\./);
	const ready = run(inHydrology, { kind: "status", view: { shown: "ready", claude: { state: "unused" } } }).workspace;
	assert.deepEqual({ ...ready, claude: undefined }, inHydrology);
	assert.deepEqual(withClass(view(ready), "banner"), []);
});

test("sidebar toggle and mode menu (brief, approved preview): hiding the sidebar is remembered in the page, and the mode menu offers Answer now Guide me, and Worked example as its only choices, with no quiz", () => {
	const hidden = run(inHydrology, { kind: "sidebar" }).workspace;
	assert.equal(view(hidden).attrs["data-sidebar"], "closed");
	assert.equal(view(run(hidden, { kind: "sidebar" }).workspace).attrs["data-sidebar"], "open");

	const menu = run(inHydrology, clicked(only(withClass(view(inHydrology), "mode-button")))).workspace;
	const items = withClass(only(withClass(view(menu), "menu")), "menu-item");
	assert.deepEqual(
		items.map((each) => texts(each)),
		[
			"Answer nowA cited answer from your files",
			"Guide meHints first, full answer on request",
			"Worked exampleStep by step from a solved problem in your files",
		],
	);
	assert.deepEqual(items.map((each) => each.attrs["disabled"]), [undefined, undefined, undefined]);
	assert.equal(items[0]?.attrs["aria-checked"], "true");
	assert.deepEqual(items.map((each) => withClass(each, "tick").length), [1, 0, 0], "the chosen mode's tick carries the class that colours it");
	assert.deepEqual(withClass(view(run(menu, clicked(items[0])).workspace), "menu"), []);
});

test("Esc in the message box closes whichever of the mode menu and the + menu is open", () => {
	for (const open of [{ kind: "modes", open: true }, { kind: "adding", open: "menu" }, { kind: "adding", open: "files" }] satisfies Message[]) {
		const menu = run(inHydrology, open).workspace;
		assert.equal(withClass(view(menu), "menu").length, 1);
		const esc = only(withClass(view(menu), "composer")).keys?.["Escape"]?.message;
		assert.ok(esc);
		assert.deepEqual(withClass(view(run(menu, esc).workspace), "menu"), []);
	}
});
function sidebarHidden(now: Workspace): Workspace {
	return { ...now, frame: { ...now.frame, sidebarHidden: true } };
}

function newChat(now: Workspace): Node {
	return only(nodes(view(sidebarHidden(now)), (each) => each.tag === "button" && each.attrs["aria-label"] === "New chat"));
}

test("history (vision 6, #347): picking a class asks for that class's chats and nests them under it newest first, each by its first question", () => {
	assert.deepEqual(pick(loaded, given.hydrology).requests, [{ call: "listConversations", className: given.hydrology, ticket: 1 }]);
	assert.deepEqual(withClass(view(inHydrology), "chat-row"), []);

	const shown = view(listedHydrology);
	assert.deepEqual(withClass(shown, "chat-row").map((each) => each.attrs["aria-label"]), [
		"Chat: What is a losing stream?",
		"Chat: How is base flow different from quick flow?",
		"Chat: What is base flow?",
	]);
	assert.deepEqual(withClass(shown, "chat-row").map((each) => each.attrs["aria-current"]), [undefined, undefined, undefined]);
});

test("a … button's hint is the one word More, and its name for a screen reader says what it is for, on a chat, a file and a class card", () => {
	const files = run(listedHydrology, { kind: "tab", tab: "files" }).workspace;
	const [hydrologyCard] = withClass(view(loaded), "class-card");
	assert.ok(hydrologyCard);
	const buttons = [labelled(view(files), "More for What is base flow?"), labelled(view(files), "More for watershed-notes.pdf"), labelled(hydrologyCard, `More for ${given.hydrology}`)];
	assert.deepEqual(buttons.map((each) => each.attrs["data-tip"]), ["More", "More", "More"]);
});

test("history (vision 6, approved design): a class with no saved chats shows nothing under its name and still offers a new chat, and a list the library cannot give shows its words", () => {
	const empty = listed(inHydrology, given.hydrology, 1, { shown: "conversations", className: given.hydrology, conversations: [] });
	assert.equal(texts(only(withClass(view(empty), "class").filter((each) => each.attrs["data-chosen"] === "true"))), given.hydrology);
	newChat(empty);
	labelled(view(empty), `New chat in ${given.hydrology}`);

	const message = "The chats could not be listed: the library file is locked by another program.";
	const refused = listed(inHydrology, given.hydrology, 1, { shown: "problem", message });
	assert.equal(texts(only(withClass(view(refused), "trouble"))), message);
	assert.equal(texts(only(withClass(view(run(refused, { kind: "fold", className: given.hydrology }).workspace), "trouble"))), message, "folding hides why the chats are missing");
});

test("reopen (vision 6): choosing a saved chat opens it by class and number, then shows its replies in saved order with their refusals and citations and no rewrite or model line, and asks nothing again", () => {
	const opening = reopen(listedHydrology, 1);
	assert.deepEqual(opening.requests, [{ call: "showConversation", className: given.hydrology, conversation: 1, ticket: 2 }]);
	const waiting = view(opening.workspace);
	assert.equal(past(waiting, 1).attrs["aria-current"], "page");
	assert.match(texts(only(withClass(waiting, "chat"))), /Opening this chat…/);
	assert.equal(sendButton(opening.workspace).attrs["disabled"], "");
	assert.deepEqual(ask(opening.workspace, "Where is the gauge?").requests, []);

	const shown = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: 2, view: given.hydrologyConversation1 });
	assert.deepEqual(shown.requests, [
		{ call: "peekSource", className: given.hydrology, passageId: "p-7f3a91" },
		{ call: "peekSource", className: given.hydrology, passageId: "p-c20e44" },
		{ call: "peekSource", className: given.hydrology, passageId: "p-0b9d12" },
		{ call: "courseMap", className: given.hydrology, ticket: 1 },
	]);
	const thread = view(shown.workspace);
	assert.deepEqual(questions(thread), [given.grounded.question, given.partial.question, given.refusal.question]);
	const [first, second, third] = nodes(thread, (each) => each.tag === "article");
	assert.ok(first && second && third);
	assert.doesNotMatch(texts(first), /answered from your files/);
	assert.doesNotMatch(texts(second), /Understood as/);
	assert.equal(texts(third.children[0] ?? ""), "Not answered");
	assert.deepEqual(cites(third), []);
	assert.doesNotMatch(texts(thread), /Answered by/);
	assert.deepEqual(cites(first).map((each) => each.attrs["aria-label"]), ["Source 1: watershed-notes.pdf, page 3", "Source 2: groundwater-week-5.pptx, slide 7"]);
	assert.doesNotMatch(texts(thread), /Opening this chat…/);
	assert.equal(sendButton(shown.workspace).attrs["disabled"], undefined);
	assert.deepEqual(run(shown.workspace, clicked(only(cites(second)))).requests, [
		{ call: "openSource", className: given.hydrology, passageId: given.notesPage9.passageId },
	]);
});

test("sidebar (approved preview, approved design): the open chat stays highlighted while its source is open, and no chat is on Files, Review and Map", () => {
	const opened = inConversation1();
	const [first] = cites(view(opened));
	assert.ok(first);
	const reading = run(opened, clicked(first)).workspace;
	assert.equal(view(reading).attrs["data-panel"], "open");
	assert.equal(past(view(reading), 1).attrs["aria-current"], "page");
	for (const tab of ["files", "review", "map"] as const) {
		assert.equal(past(view(run(opened, { kind: "tab", tab }).workspace), 1).attrs["aria-current"], undefined, tab);
	}
});

test("sidebar (approved preview, approved design): a blank new chat has no row, a chat not saved yet has one at the top of its class from its first question on, and that row goes once the chat is listed", () => {
	const drafts = (workspace: Workspace): string[][] => withClass(view(workspace), "draft-row").map((each) => [texts(each), String(each.attrs["aria-current"])]);
	const question = "What is quick flow?";
	assert.deepEqual(drafts(listedHydrology), []);
	const asking = ask(listedHydrology, question).workspace;
	assert.deepEqual(drafts(asking), [[question, "page"]]);
	assert.equal(texts(only(withClass(view(asking), "chats"))).indexOf(question), 0);
	assert.deepEqual(chatsInReach(run(asking, { kind: "fold", className: given.hydrology }).workspace), [question]);
	assert.deepEqual(drafts(run(asking, { kind: "tab", tab: "files" }).workspace), [[question, "undefined"]]);
	const away = pick(asking, given.cellBiology).workspace;
	assert.deepEqual(drafts(away), [[question, "undefined"]], "the row stays in its class when another class is opened");
	assert.equal(run(away, clicked(only(withClass(view(away), "draft-row")))).workspace.chosen, given.hydrology);
	assert.deepEqual(drafts(run(asking, { kind: "asked", view: given.askProblem }).workspace), [[question, "page"]]);
	assert.deepEqual(drafts(run(listedHydrology, { kind: "guideStart", question }, { kind: "guided", view: baseFlowStep }).workspace), [[question, "page"]], "a Guide me loses its row once its first hint is there");

	const saved = run(asking, { kind: "asked", view: given.answered({ ...given.twoParagraphs, question }, 4) });
	assert.deepEqual(drafts(saved.workspace), [[question, "page"]], "the row goes before the list holds the chat");
	const [last] = summaries(given.hydrologyConversations);
	assert.ok(last);
	const relisted = listed(saved.workspace, given.hydrology, lastTicket(saved.requests), { shown: "conversations", className: given.hydrology, conversations: [...summaries(given.hydrologyConversations), { ...last, number: 4, firstQuestion: question, title: null }] });
	assert.deepEqual(drafts(relisted), []);
	assert.equal(past(view(relisted), 4).attrs["aria-current"], "page");
	assert.deepEqual(drafts(inConversation1()), []);
	assert.deepEqual(drafts(run(saved.workspace, { kind: "fresh", className: given.hydrology }).workspace), []);
});

test("continue (vision 6): a follow-up in a reopened chat goes to that chat and joins it, and the list is asked for again once the answer is saved", () => {
	const opened = inConversation1();
	const followUp = ask(opened, "Where is the gauge?");
	assert.deepEqual(followUp.requests, [{ call: "ask", className: given.hydrology, question: "Where is the gauge?", conversation: 1 }]);

	const reply = { ...given.grounded, question: "Where is the gauge?" };
	const saved = run(followUp.workspace, { kind: "asked", view: given.answered(reply, 1) });
	assert.deepEqual(saved.requests.filter((request) => request.call === "listConversations"), [{ call: "listConversations", className: given.hydrology, ticket: 3 }]);
	assert.deepEqual(questions(view(saved.workspace)), [given.grounded.question, given.partial.question, given.refusal.question, "Where is the gauge?"]);
	assert.equal(past(view(saved.workspace), 1).attrs["aria-current"], "page");
});

test("new chat (vision 6, approved preview): a new chat starts an empty thread apart from the open one, showing the class and what its files hold, its first question goes with no number, and its saved number becomes the open one", () => {
	const opened = inConversation1();
	const fresh = run(opened, clicked(newChat(opened)));
	assert.deepEqual(fresh.requests, []);
	const empty = view(fresh.workspace);
	assert.deepEqual(questions(empty), []);
	assert.equal(texts(only(withClass(empty, "empty"))), "Ask about Hydrology2 files · 12 pages · 18 slides");
	assert.equal(past(empty, 1).attrs["aria-current"], undefined);

	const asked = ask(fresh.workspace, "What is quick flow?");
	assert.deepEqual(asked.requests, [{ call: "ask", className: given.hydrology, question: "What is quick flow?", conversation: null }]);
	const reply = { ...given.twoParagraphs, question: "What is quick flow?" };
	const saved = run(asked.workspace, { kind: "asked", view: given.answered(reply, 4) });
	assert.deepEqual(questions(view(saved.workspace)), ["What is quick flow?"]);
	const withFour = {
		shown: "conversations" as const,
		className: given.hydrology,
		conversations: [...summaries(given.hydrologyConversations), { number: 4, startedAt: "2026-12-17T20:02:00+00:00", questions: 1, firstQuestion: "What is quick flow?", title: null, lastAskedAt: "2026-12-17T20:02:00+00:00" }],
	};
	const shown = view(listed(saved.workspace, given.hydrology, lastTicket(saved.requests), withFour));
	assert.equal(past(shown, 4).attrs["aria-current"], "page");
	assert.equal(past(shown, 1).attrs["aria-current"], undefined);
	assert.equal(texts(withClass(shown, "chat-row")[0] ?? ""), "What is quick flow?");

	const followUp = ask(saved.workspace, "And base flow?");
	assert.deepEqual(followUp.requests, [{ call: "ask", className: given.hydrology, question: "And base flow?", conversation: 4 }]);
});

function classesNamed(names: string[]): Workspace {
	return run(opening, { kind: "classes", view: { shown: "classes", classes: names.map((name, pair) => ({ name, pair, pagesCited: 0, files: [] })) } }).workspace;
}

const styles = readFileSync(new URL("./style.css", import.meta.url), "utf8");

function colourPair(node: Node): string {
	const name = /^--swatch: var\((--class-\w+)\)$/.exec(node.attrs["style"] ?? "")?.[1] ?? "no colour";
	return new RegExp(`\\t${name}: light-dark\\((.+)\\);`).exec(styles)?.[1] ?? `${name} is not in style.css`;
}

const outlines: Readonly<Record<string, string>> = { "M21 16V8a": "hexagon", "M2.7 10.3": "diamond", "M13.73 4a": "triangle", circle: "circle", rect: "square" };

function classMark(swatch: Node): string {
	const [outline] = swatch.children;
	assert.ok(outline !== undefined && typeof outline !== "string", "the class has no shape");
	return `${outlines[outline.attrs["d"]?.slice(0, 9) ?? outline.tag] ?? "unknown"} ${colourPair(swatch)}`;
}

function classMarks(node: Node): Record<string, string> {
	return Object.fromEntries(withClass(only(withClass(node, "tree")), "class-toggle").map((row) => [texts(only(withClass(row, "label"))), classMark(only(withClass(row, "swatch")))]));
}

test("class colours (approved design; brief: amber only on the cited passage): the first three classes take its blue, green and violet, and each keeps its colour in the sidebar, on Home and on its new chat", () => {
	const home = classesNamed(["Hydrology 201", "Organic Chemistry", "Microeconomics"]);
	const colours = (node: Node, name: string): string[] => withClass(node, name).map(colourPair);
	const firstThree = ["rgb(74, 111, 165), #8fb0e0", "rgb(47, 111, 104), #73c4b9", "rgb(122, 92, 196), #b39df0"];
	assert.deepEqual(colours(only(withClass(view(home), "tree")), "swatch"), firstThree);
	assert.deepEqual(colours(only(withClass(view(home), "cards")), "card-cover"), firstThree);
	assert.deepEqual(colours(only(withClass(view(pick(home, "Organic Chemistry").workspace), "empty")), "swatch"), ["rgb(47, 111, 104), #73c4b9"]);
});

test("every class has a shape and colour of its own: the first five differ in both, the sixth is the first shape in another colour, and twenty-five are all different", () => {
	const names = Array.from({ length: 25 }, (_, at) => `Class ${String.fromCharCode(65 + at)}`);
	const marks = Object.values(classMarks(view(classesNamed(names))));
	assert.deepEqual(marks.slice(0, 6), [
		"hexagon rgb(74, 111, 165), #8fb0e0",
		"diamond rgb(47, 111, 104), #73c4b9",
		"triangle rgb(122, 92, 196), #b39df0",
		"circle rgb(168, 98, 42), #e0a06a",
		"square rgb(166, 66, 96), #e58fa8",
		"hexagon rgb(47, 111, 104), #73c4b9",
	]);
	assert.equal(new Set(marks).size, 25);
});

test("a class shows the same shape and colour in the sidebar, while it is renamed, in Move to and on its new chat, and has them back after Undo", () => {
	const names = ["Biology", "Chemistry", "Geology", "Hydrology"];
	const home = classesNamed(names);
	const marks = classMarks(view(home));
	const markIn = (node: Node): string => classMark(only(withClass(node, "swatch")));

	const moving = run(home, { kind: "menu", target: { kind: "chat", className: "Biology", conversation: 1 }, x: 10, y: 10 }, { kind: "menu-move" }).workspace;
	assert.deepEqual(Object.fromEntries(withClass(only(withClass(view(moving), "popup")), "menu-item").map((row) => [texts(row), markIn(row)])), Object.fromEntries(Object.entries(marks).slice(1)));

	for (const name of names) {
		const renaming = run(home, { kind: "rename-start", target: { kind: "class", name } }).workspace;
		assert.equal(markIn(only(withClass(only(withClass(view(renaming), "tree")), "editing"))), marks[name]);
		assert.equal(markIn(only(withClass(view(pick(home, name).workspace), "empty"))), marks[name]);
	}

	const deleted = run(home, { kind: "remove", target: { kind: "class", name: "Chemistry" } }).workspace;
	assert.deepEqual(classMarks(view(run(deleted, { kind: "undo" }).workspace)), marks);
});

function classesPaired(classes: [string, number][], now = opening): Workspace {
	return run(now, { kind: "classes", view: { shown: "classes", classes: classes.map(([name, pair]) => ({ name, pair, pagesCited: 0, files: [] })) } }).workspace;
}

test("the saved rename of a class closes only that class's own name field: one open on another class, chat or file stays, and one inside the renamed class follows its new name", () => {
	const home = classesNamed(["Biology", "Chemistry"]);
	const saved: Message = { kind: "renamed-class", name: "Biology", view: { shown: "renamed", name: "Zoology" } };
	const chatIn = (className: string): Target => ({ kind: "chat", className, conversation: 1 });
	const fileIn = (className: string): Target => ({ kind: "file", className, id: "d-1", filename: "notes.pdf" });
	for (const [target, after] of [
		[{ kind: "class", name: "Biology" }, undefined],
		[{ kind: "class", name: "Chemistry" }, { kind: "class", name: "Chemistry" }],
		[chatIn("Chemistry"), chatIn("Chemistry")],
		[fileIn("Chemistry"), fileIn("Chemistry")],
		[chatIn("Biology"), chatIn("Zoology")],
		[fileIn("Biology"), fileIn("Zoology")],
	] as [Target, Target | undefined][]) {
		assert.deepEqual(run(home, { kind: "rename-start", target }, saved).workspace.renaming?.target, after);
	}
});

test("a class keeps the shape and colour saved with it whatever its place in the list: renamed past another class, beside one being deleted, brought back by Undo, and with the class list hidden", () => {
	const home = classesPaired([["Biology", 3], ["Chemistry", 0], ["Geology", 7]]);
	const marks = { Biology: "circle rgb(168, 98, 42), #e0a06a", Chemistry: "hexagon rgb(74, 111, 165), #8fb0e0", Geology: "triangle rgb(168, 98, 42), #e0a06a" };
	assert.deepEqual(classMarks(view(home)), marks);

	const target = { kind: "class" as const, name: "Biology" };
	const renamed = run(home, { kind: "renamed-class", name: "Biology", view: { shown: "renamed", name: "Zoology" } }).workspace;
	assert.deepEqual(classMarks(view(renamed)), { Zoology: marks.Biology, Chemistry: marks.Chemistry, Geology: marks.Geology });
	assert.deepEqual(classMarks(view(classesPaired([["Chemistry", 0], ["Geology", 7], ["Zoology", 3]], renamed))), { Chemistry: marks.Chemistry, Geology: marks.Geology, Zoology: marks.Biology });

	const deleted = run(home, { kind: "remove", target }).workspace;
	assert.deepEqual(classMarks(view(deleted)), { Chemistry: marks.Chemistry, Geology: marks.Geology });
	assert.deepEqual(classMarks(view(run(deleted, { kind: "undo" }).workspace)), marks);

	const hidden = run(pick(home, "Geology").workspace, { kind: "sidebar" }).workspace;
	assert.equal(classMark(only(withClass(only(withClass(view(hidden), "crumb")), "swatch"))), marks.Geology);
});

test("class summary (approved preview): a file of a thousand pages or more, which the helper writes as 1,200 pages, counts in full, and the total is written the same way on a new chat and on the Files tab", () => {
	const [notes] = given.library.shown === "classes" ? (given.library.classes[0]?.files ?? []) : [];
	assert.ok(notes);
	const textbook = { shown: "classes" as const, classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [notes, { ...notes, id: "d-77aa", filename: "hydrology-textbook.pdf", length: "1,200 pages", pageCount: 1200 }] }] };
	const opened = pick(run(opening, { kind: "classes", view: textbook }).workspace, given.hydrology).workspace;
	assert.equal(texts(only(withClass(view(opened), "empty"))), "Ask about Hydrology2 files · 1,212 pages");
	const onFiles = run(opened, { kind: "tab", tab: "files" }).workspace;
	assert.equal(texts(only(withClass(only(withClass(view(onFiles), "files-head")), "muted"))), "2 files · 1,212 pages");
});

test("stale replies (plan for vision 6): a conversation or a list that arrives after a newer one was asked for is not shown", () => {
	const two = reopen(listedHydrology, 2);
	const one = reopen(two.workspace, 1);
	const late = run(one.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(two.requests), view: given.hydrologyConversation2 }).workspace;
	assert.match(texts(view(late)), /Opening this chat…/);
	assert.deepEqual(questions(view(late)), []);
	assert.equal(past(view(late), 1).attrs["aria-current"], "page");
	const settled = run(late, { kind: "shown", className: given.hydrology, ticket: lastTicket(one.requests), view: given.hydrologyConversation1 }).workspace;
	assert.deepEqual(questions(view(settled)), [given.grounded.question, given.partial.question, given.refusal.question]);
	const lateAgain = run(settled, { kind: "shown", className: given.hydrology, ticket: lastTicket(two.requests), view: given.hydrologyConversation2 }).workspace;
	assert.deepEqual(questions(view(lateAgain)), [given.grounded.question, given.partial.question, given.refusal.question]);

	const again = run(listedHydrology, clicked(newChat(listedHydrology)), { kind: "pick", className: given.hydrology });
	const newer = { shown: "conversations" as const, className: given.hydrology, conversations: summaries(given.hydrologyConversations).slice(0, 2) };
	const fresh = listed(again.workspace, given.hydrology, lastTicket(again.requests), newer);
	const older = listed(fresh, given.hydrology, 1, given.hydrologyConversations);
	assert.deepEqual(withClass(view(older), "chat-row").map(texts), [given.twoParagraphs.question, given.grounded.question]);
});

test("class identity (plan for vision 6): two classes with the same chat number each open their own, even when one arrives after the switch, and each keeps its thread", () => {
	const hydrologyOne = reopen(listedHydrology, 1);
	const cell = pick(hydrologyOne.workspace, given.cellBiology);
	const cellListed = listed(cell.workspace, given.cellBiology, lastTicket(cell.requests), given.cellBiologyConversations);
	assert.deepEqual(
		withClass(view(cellListed), "chat-row").map(texts),
		[given.flagged.question, given.twoParagraphs.question, given.grounded.question, given.membrane.question],
	);
	const cellRow = only(withClass(view(cellListed), "chat-row").filter((each) => each.click?.kind === "chat" && each.click.className === given.cellBiology));
	const cellOne = run(cellListed, clicked(cellRow));
	assert.deepEqual(cellOne.requests, [{ call: "showConversation", className: given.cellBiology, conversation: 1, ticket: lastTicket(cellOne.requests) }]);

	const hydrologyArrives = run(cellOne.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(hydrologyOne.requests), view: given.hydrologyConversation1 }).workspace;
	assert.match(texts(view(hydrologyArrives)), /Opening this chat…/);
	assert.deepEqual(questions(view(hydrologyArrives)), []);
	const cellArrives = run(hydrologyArrives, { kind: "shown", className: given.cellBiology, ticket: lastTicket(cellOne.requests), view: given.cellBiologyConversation1 }).workspace;
	assert.deepEqual(questions(view(cellArrives)), [given.membrane.question]);
	assert.deepEqual(ask(cellArrives, "And the nucleus?").requests, [{ call: "ask", className: given.cellBiology, question: "And the nucleus?", conversation: 1 }]);

	const back = pick(cellArrives, given.hydrology).workspace;
	assert.deepEqual(questions(view(back)), [given.grounded.question, given.partial.question, given.refusal.question]);
	assert.equal(past(view(back), 1).attrs["aria-current"], "page");
	assert.deepEqual(ask(back, "Where is the gauge?").requests, [{ call: "ask", className: given.hydrology, question: "Where is the gauge?", conversation: 1 }]);
});

test("asking holds its thread (plan for vision 6): while a question waits, its class's other chats and a new chat open, and the answer still joins the thread it was asked in", () => {
	const opened = inConversation1();
	const asking = ask(opened, "Where is the gauge?").workspace;
	const waiting = view(asking);
	assert.deepEqual(withClass(waiting, "chat-row").map((each) => each.attrs["disabled"]), [undefined, undefined, undefined]);
	assert.equal(newChat(asking).attrs["disabled"], undefined);
	assert.equal(labelled(waiting, `New chat in ${given.hydrology}`).attrs["disabled"], undefined);

	const reply = { ...given.grounded, question: "Where is the gauge?" };
	const thread = [given.grounded.question, given.partial.question, given.refusal.question, "Where is the gauge?"];
	for (const leave of [(from: Workspace) => run(from, { kind: "fresh" }).workspace, (from: Workspace) => openedChat(from, 2)]) {
		const away = leave(asking);
		assert.deepEqual([withClass(view(away), "pending"), texts(only(nodes(only(withClass(view(away), "still-answering")), (each) => each.attrs["role"] === "status"))), sendButton(away).attrs["disabled"]], [[], waitsForChat, undefined]);
		assert.deepEqual(ask(away, "And here?").requests, [], "nothing else is asked meanwhile");
		assert.deepEqual(unanswered(away), unanswered(asking), "over a quit it is kept for the chat it was asked in");

		const back = run(away, { kind: "chat", className: given.hydrology, conversation: 1 });
		assert.deepEqual([questions(view(back.workspace)), withClass(view(back.workspace), "pending").length, withClass(view(back.workspace), "still-answering")], [thread, 1, []]);
		assert.deepEqual(back.requests.filter((each) => each.call === "showConversation"), []);
		assert.deepEqual(questions(view(run(back.workspace, { kind: "asked", view: given.answered(reply, 1) }).workspace)), thread);

		const answered = run(away, { kind: "asked", view: given.answered(reply, 1) }).workspace;
		assert.deepEqual([talkOf(answered, given.hydrology), answered.asking], [talkOf(away, given.hydrology), undefined], "the chat on screen gets nothing");
		assert.deepEqual(run(answered, { kind: "chat", className: given.hydrology, conversation: 1 }).requests.flatMap((each) => (each.call === "showConversation" ? [each.conversation] : [])), [1]);
	}

	const elsewhere = pick(asking, given.cellBiology);
	const cellListed = listed(elsewhere.workspace, given.cellBiology, lastTicket(elsewhere.requests), given.cellBiologyConversations);
	const cellChat = only(withClass(view(cellListed), "chat-row").filter((each) => each.click?.kind === "chat" && each.click.className === given.cellBiology));
	assert.equal(cellChat.attrs["disabled"], undefined);
});

test("a question in a new chat, left while it is answered (issue 916): its row brings it back, and its answer, failure, stop, quit and an answer that was not saved all stay with it", () => {
	const asking = ask(listedHydrology, "Where is the gauge?").workspace;
	const away = openedChat(asking, 2);
	const row = (now: Workspace): Node => only(withClass(view(now), "draft-row"));
	assert.equal(row(away).attrs["aria-label"], "Chat: Where is the gauge?");
	const back = run(away, clicked(row(away))).workspace;
	assert.deepEqual([questions(view(back)), withClass(view(back), "pending").length, talkOf(back, given.hydrology).conversation], [["Where is the gauge?"], 1, null]);
	assert.deepEqual(unanswered(away), { className: given.hydrology, conversation: null, question: "Where is the gauge?", mode: "answer", files: [] });

	const reply = { ...given.grounded, question: "Where is the gauge?" };
	const saved = run(away, { kind: "asked", view: given.answered(reply, 9) }).workspace;
	assert.deepEqual([talkOf(saved, given.hydrology).conversation, talkOf(saved, given.hydrology).replies, withClass(view(saved), "draft-row")], [2, [], []]);

	for (const [end, words] of [[{ shown: "problem", message: "Claude is busy." }, "Claude is busy."], [{ shown: "cancelled" }, "You stopped this question."]] as const) {
		const ended = run(away, { kind: "asked", view: end }).workspace;
		assert.deepEqual([failedHere(ended, given.hydrology), draftOf(ended, given.hydrology)], [[], ""], "nothing lands in the chat on screen");
		assert.equal(unanswered(ended)?.conversation, null);
		const card = run(ended, clicked(row(ended))).workspace;
		assert.deepEqual(failedHere(card, given.hydrology).map((each) => [each.question, each.message]), [["Where is the gauge?", words]]);
	}

	const kept = run(away, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, message: "Not saved.", reply } }).workspace;
	assert.deepEqual(talkOf(kept, given.hydrology).replies, []);
	const shown = run(kept, clicked(row(kept))).workspace;
	assert.deepEqual([questions(view(shown)), talkOf(shown, given.hydrology).replies.map((each) => each.unsaved), shown.unsavedAway], [["Where is the gauge?"], ["Not saved."], []]);
});

test("an answer that was not saved, in a chat left meanwhile (issue 916), is there when the chat is opened, also under a new class name, and goes with its chat or class", () => {
	const reply = { ...given.grounded, question: "And in winter?" };
	const kept = run(openedChat(askingInConversation1(), 2), { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, message: "Not saved.", reply } }).workspace;
	const opens = (now: Workspace, className: string): (string | null)[] => talkOf(run(now, { kind: "chat", className, conversation: 1 }).workspace, className).replies.map((each) => each.unsaved);
	assert.deepEqual(opens(kept, given.hydrology), [null, null, null, "Not saved."]);
	const renamed = run(kept, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(opens(renamed, "Rivers"), [null, null, null, "Not saved."]);
	for (const target of [{ kind: "chat", className: given.hydrology, conversation: 1 }, { kind: "class", name: given.hydrology }] as const) {
		const removing = run(kept, { kind: "remove", target }).workspace;
		const id = removing.toast?.id ?? -1;
		assert.deepEqual(run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace.unsavedAway, [], target.kind);
	}
});

test("open failure (plan for vision 6): a chat the library cannot open shows the helper's words once and cannot be continued, and a new chat still starts one", () => {
	const opening = reopen(listedHydrology, 1);
	const failed = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: given.noConversation }).workspace;
	const shown = view(failed);
	assert.ok(given.noConversation.shown === "problem");
	assert.equal(texts(only(withClass(shown, "failed"))), given.noConversation.message);
	assert.doesNotMatch(texts(shown), /Opening this chat…/);
	assert.deepEqual(withClass(shown, "empty"), []);
	assert.equal(sendButton(failed).attrs["disabled"], "");
	assert.deepEqual(ask(failed, "Where is the gauge?").requests, []);

	const lost = "Fathom lost touch with your library. Quit Fathom and open it again.";
	const stoppedWorkspace = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "stopped", message: lost } }).workspace;
	const stopped = view(stoppedWorkspace);
	assert.deepEqual(withClass(only(withClass(stopped, "chat")), "trouble"), []);
	assert.deepEqual(withClass(stopped, "banner").map(texts), [lost]);
	assert.doesNotMatch(texts(stopped), /Opening this chat…/);
	assert.deepEqual(withClass(stopped, "empty"), []);
	assert.equal(sendButton(stoppedWorkspace).attrs["disabled"], "");

	const fresh = run(failed, clicked(newChat(failed))).workspace;
	assert.deepEqual(withClass(view(fresh), "failed"), []);
	assert.deepEqual(ask(fresh, "Where is the gauge?").requests, [{ call: "ask", className: given.hydrology, question: "Where is the gauge?", conversation: null }]);
});

test("unsaved answers (plan for vision 6): an answer the library could not save keeps the helper's not-saved words on it after the next question, and the list is not asked for again", () => {
	const unsaved = run(listedHydrology, { kind: "asked", view: given.notSaved });
	assert.deepEqual(unsaved.requests.filter((request) => request.call === "listConversations"), []);
	assert.ok(given.notSaved.shown === "unsaved");
	const { message } = given.notSaved;
	assert.deepEqual(withClass(view(unsaved.workspace), "unsaved").map(texts), [message]);

	const next = ask(unsaved.workspace, "How is it measured?");
	assert.deepEqual(next.requests, [{ call: "ask", className: given.hydrology, question: "How is it measured?", conversation: null }]);
	const saved = run(next.workspace, { kind: "asked", view: given.answered(given.partial, 4) }).workspace;
	const replies = nodes(view(saved), (each) => each.attrs["data-reply"] !== undefined);
	assert.deepEqual(replies.map((each) => withClass(each, "unsaved").map(texts)), [[message], []]);
});

test("clicking the chat already open keeps all of it on screen while it holds an answer that could not be saved or a guide", () => {
	const opened = inConversation1();
	const unsaved = run(ask(opened, "How is it measured?").workspace, { kind: "asked", view: given.notSaved }).workspace;
	const guiding = run(unsaved, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const cases: [string, Workspace][] = [
		["an unsaved answer", unsaved],
		["a guide", run(guiding, clicked(choiceAt(guiding, 0)), { kind: "guided", view: nextStep }).workspace],
		["an unsaved answer and a draft", run(unsaved, { kind: "draft", question: "And in w" }).workspace],
	];
	for (const [name, before] of cases) {
		const after = run(before, clicked(past(view(before), 1)));
		assert.deepEqual(after.requests, [], name);
		assert.deepEqual(after.workspace, before, name);
	}
	const searching = run(unsaved, { kind: "search", open: true }).workspace;
	const found = run(searching, { kind: "chat", className: given.hydrology, conversation: 1 });
	assert.deepEqual(found.requests, []);
	assert.equal(found.workspace.palette, undefined);
	assert.deepEqual(found.workspace.talks, unsaved.talks);
	for (const away of [{ kind: "tab", tab: "files" }, { kind: "home" }, { kind: "pick", className: given.cellBiology }] satisfies Message[]) {
		const back = run(run(unsaved, away).workspace, { kind: "chat", className: given.hydrology, conversation: 1 });
		assert.equal(back.requests.some((each) => each.call === "showConversation"), false, away.kind);
		assert.deepEqual([back.workspace.chosen, back.workspace.tab], [given.hydrology, "ask"], away.kind);
		assert.deepEqual(back.workspace.talks, unsaved.talks, away.kind);
		assert.match(texts(only(withClass(view(back.workspace), "chat"))), /How is it measured\?/, away.kind);
	}
});

test("clicking a chat loads it when it is still opening, could not be opened, is another chat or holds nothing that is only in the window", () => {
	const loads = (from: Workspace, number = 1): void => {
		const step = run(from, { kind: "chat", className: given.hydrology, conversation: number });
		assert.deepEqual(step.requests.map((each) => (each.call === "showConversation" ? each.conversation : each.call)), [number]);
		assert.match(texts(only(withClass(view(step.workspace), "chat"))), /Opening this chat…/);
	};
	const opening = reopen(listedHydrology, 1);
	loads(opening.workspace);
	loads(run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: given.noConversation }).workspace);
	const opened = inConversation1();
	loads(opened);
	loads(opened, 2);
	loads(run(ask(opened, "How is it measured?").workspace, { kind: "asked", view: given.notSaved }).workspace, 2);
});

test("source and back in a reopened chat (vision 4 and 6): Back returns to the citation, and choosing another chat closes the source and ignores its late page", () => {
	const opened = inConversation1();
	const [first] = nodes(view(opened), (each) => each.tag === "article");
	assert.ok(first);
	const [cite] = cites(first);
	assert.ok(cite);
	const reading = run(opened, clicked(cite)).workspace;
	const back = run(reading, { kind: "source", view: given.page3 }, clicked(labelled(view(reading), "Close source"))).workspace;
	assert.deepEqual(cites(view(back)).map((each) => each.attrs["data-return"]), ["true", undefined, undefined]);

	const switched = run(reading, clicked(past(view(reading), 2))).workspace;
	assert.deepEqual(withClass(view(switched), "source-panel"), []);
	const lateSource = run(switched, { kind: "source", view: given.page3 }).workspace;
	assert.deepEqual(withClass(view(lateSource), "source-panel"), []);
	assert.equal(view(lateSource).attrs["data-panel"], "closed");
});

function rows(now: Workspace): string[] {
	return withClass(view(now), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option").map((item) => texts(only(withClass(item, "label")))));
}

function searching(now: Workspace, query: string): Workspace {
	return run(now, { kind: "search", open: true }, { kind: "typed", query }).workspace;
}

function chooseRow(now: Workspace, label: string): { workspace: Workspace; requests: Request[] } {
	const at = rows(now).indexOf(label);
	assert.notEqual(at, -1, `no row ${label}`);
	return run(now, { kind: "choose", at });
}

test("copy (goal): a Copy button under each answer puts the answer, what it left uncovered and its sources on the clipboard, says Copied until it is cleared, and is absent where there is no answer to copy", () => {
	const now = afterAnswers(given.grounded, given.partial, given.refusal, given.flagged);
	const buttons = nodes(view(now), (each) => each.tag === "button" && each.attrs["aria-label"] === "Copy");
	const [first, second] = buttons;
	assert.ok(first && second && buttons.length === 2);

	assert.deepEqual(run(now, clicked(first)).requests, [
		{
			call: "copy",
			reply: 0,
			text: "Base flow is the part of a stream's flow that comes from groundwater seeping into the channel, not from recent rain [1]. It is what keeps a river running through dry weeks [2].\n\nSources:\n[1] watershed-notes.pdf, page 3\n[2] groundwater-week-5.pptx, slide 7",
		},
	]);
	assert.deepEqual(run(now, clicked(second)).requests, [
		{
			call: "copy",
			reply: 1,
			text: "Base flow is estimated by splitting a stream hydrograph into quick flow and base flow [1]. Your notes also mention a tracer method [3].\n\nNot covered by your files:\n- Which instruments are used to measure base flow in the field.\n\nSources:\n[1] watershed-notes.pdf, page 9",
		},
	]);

	const done = run(now, { kind: "copied", reply: 0, ok: true }).workspace;
	assert.deepEqual(
		nodes(view(done), (each) => each.tag === "button" && ["Copy", "Copied"].includes(each.attrs["aria-label"] ?? "")).map((each) => each.attrs["aria-label"]),
		["Copied", "Copy"],
	);
	assert.deepEqual(
		nodes(view(run(done, { kind: "uncopy" }).workspace), (each) => each.tag === "button" && ["Copy", "Copied"].includes(each.attrs["aria-label"] ?? "")).map((each) => each.attrs["aria-label"]),
		["Copy", "Copy"],
	);

	const failed = run(now, { kind: "copied", reply: 0, ok: false }).workspace;
	assert.equal(failed.trouble, "Fathom could not copy to the clipboard.");
	assert.equal(failed.copied, undefined);
});

function askingInConversation1(): Workspace {
	const opening = run(listedHydrology, { kind: "chat", className: given.hydrology, conversation: 1 });
	return run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: given.hydrologyConversation1 }, { kind: "ask", question: "And in winter?" }).workspace;
}

function openedChat(from: Workspace, conversation: number): Workspace {
	const opening = run(from, { kind: "chat", className: given.hydrology, conversation });
	return run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation, replies: [] } }).workspace;
}

const waitsForChat = "Still answering your question in another chat.";

test("while an answer is on its way, choosing its chat in Search goes to it, and another chat, a chat with a guide and New chat open with a line that says where Fathom is still answering", () => {
	const asking = askingInConversation1();
	const [guided] = run(inHydrology, { kind: "guideStart", question: "What is recharge?" }).workspace.guides;
	assert.ok(guided);
	const withGuides: Workspace = { ...asking, guides: [{ ...guided, conversation: null, newChat: 99 }, { ...guided, id: guided.id + 1, conversation: 2 }] };
	const chooses = (from: Workspace, wanted: (message: Message) => boolean, query: string): Workspace => {
		const now = searching(from, query);
		const at = paletteResults(now).findIndex(({ message }) => wanted(message));
		assert.notEqual(at, -1, query);
		return run(now, { kind: "choose", at }).workspace;
	};
	for (const from of [asking, run(asking, { kind: "tab", tab: "files" }).workspace, run(asking, { kind: "home" }).workspace]) {
		const here = chooses(from, (each) => each.kind === "chat" && each.conversation === 1, "base flow");
		assert.deepEqual([here.chosen, here.tab, here.palette, here.toast, here.asking], [given.hydrology, "ask", undefined, undefined, asking.asking]);
		assert.equal(here.talks, asking.talks);
	}
	for (const [from, wanted, query, conversation, unsaved] of [
		[asking, (each: Message) => each.kind === "chat" && each.conversation === 2, "flow", 2, undefined],
		[withGuides, (each: Message) => each.kind === "chat" && each.conversation === 2, "go back", 2, undefined],
		[withGuides, (each: Message) => each.kind === "unsaved-chat", "go back", null, 99],
		[asking, (each: Message) => each.kind === "fresh", "new chat", null, undefined],
	] as const) {
		const opened = chooses(from, wanted, query);
		const { conversation: number, newChat: at } = talkOf(opened, given.hydrology);
		assert.deepEqual([opened.toast, opened.palette, opened.tab, number, at], [undefined, undefined, "ask", conversation, unsaved], query);
		assert.equal(askingElsewhere(opened, given.hydrology), waitsForChat);
		assert.equal(talkOf(run(opened, { kind: "chat", className: given.hydrology, conversation: 1 }).workspace, given.hydrology), talkOf(asking, given.hydrology));
	}
	const elsewhere = chooses(asking, (each) => each.kind === "pick" && each.className === given.cellBiology, "cell");
	assert.deepEqual([elsewhere.chosen, elsewhere.toast], [given.cellBiology, undefined]);
});

test("screen reader: how a question ended in a chat left meanwhile (issue 916) is said once, with the question it was", () => {
	const away = openedChat(askingInConversation1(), 2);
	const reply = { ...given.grounded, citations: [] };
	const answered = run(away, { kind: "asked", view: given.answered(reply, 1) }).workspace;
	assert.equal(answered.announcement, "Your question \u201cAnd in winter?\u201d: Answer ready.");
	assert.equal(run(away, { kind: "pick", className: given.cellBiology }, { kind: "asked", view: given.answered(reply, 1) }).workspace.announcement, "Hydrology: Answer ready.");
	const refused = run(away, { kind: "asked", view: given.answered(given.refusal, 1) }).workspace;
	assert.match(refused.announcement, /^Your question \u201cAnd in winter\?\u201d: Not answered\. /);
});

test("while an answer is on its way, New chat from the menu starts one, and says where Fathom is still answering", () => {
	const asking = askingInConversation1();
	const started = run(asking, { kind: "command", command: "new-chat" }).workspace;
	assert.deepEqual([started.toast, talkOf(started, given.hydrology).conversation, askingElsewhere(started, given.hydrology)], [undefined, null, waitsForChat]);
	const elsewhere = run(asking, { kind: "pick", className: given.cellBiology }, { kind: "command", command: "new-chat" }).workspace;
	assert.deepEqual([elsewhere.toast, askingElsewhere(elsewhere, given.cellBiology), elsewhere.talks[given.hydrology]], [undefined, "Still answering your question in Hydrology.", asking.talks[given.hydrology]]);
	assert.equal(run(inHydrology, { kind: "command", command: "new-chat" }).workspace.toast, undefined);
});

test("while an answer is on its way, Resume on Home opens the chat being answered, and another chat it names", () => {
	const resume = (now: Workspace): Node => only(withClass(view(now), "resume"));
	const asking = askingInConversation1();
	const home = run(asking, { kind: "home" }).workspace;
	const { attrs, click } = resume(home);
	assert.deepEqual([attrs["disabled"], click], [undefined, { kind: "chat", className: given.hydrology, conversation: 1 }]);
	const back = run(home, clicked(resume(home)));
	assert.deepEqual([back.workspace.chosen, back.workspace.tab, back.workspace.talks, back.requests.filter((each) => each.call === "showConversation")], [given.hydrology, "ask", asking.talks, []]);

	const inNewChat = run(listedHydrology, { kind: "fresh" }, { kind: "ask", question: "And in winter?" }, { kind: "home" }).workspace;
	const other = run(inNewChat, clicked(resume(inNewChat))).workspace;
	assert.deepEqual([resume(inNewChat).attrs["disabled"], talkOf(other, given.hydrology).conversation, askingElsewhere(other, given.hydrology)], [undefined, 3, waitsForChat]);
	assert.equal(resume(run(listedHydrology, { kind: "home" }).workspace).attrs["disabled"], undefined);
});

test("search (goal): typing a question and pressing Enter on the Ask row asks it in the class, and the Ask row alone just goes to the question box", () => {
	const empty = run(listedHydrology, { kind: "search", open: true }).workspace;
	assert.equal(rows(empty)[0], "Ask Hydrology");
	const onFiles = run(empty, { kind: "tab", tab: "files" }).workspace;
	const toBox = run(onFiles, { kind: "search", open: true }, { kind: "choose" });
	assert.equal(toBox.workspace.tab, "ask");
	assert.deepEqual(toBox.requests, [{ call: "askedQuestions" }, { call: "findPages", query: "", className: given.hydrology, without: [], look: 0 }], "it asks nothing: opening Search only reads the saved questions and gets the files' words ready");

	const typed = searching(listedHydrology, "how does recharge reach the aquifer");
	assert.deepEqual(rows(typed), ["Ask Hydrology: \u201chow does recharge reach the aquifer\u201d"]);
	const asked = run(typed, { kind: "choose" });
	assert.deepEqual(asked.requests, [{ call: "ask", className: "Hydrology", question: "how does recharge reach the aquifer", conversation: null }]);
	assert.deepEqual(asked.workspace.asking, { className: "Hydrology", question: "how does recharge reach the aquifer", late: false, stage: { stage: "searching" } });
	assert.equal(asked.workspace.palette, undefined);

	assert.deepEqual(rows(run(asked.workspace, { kind: "search", open: true }, { kind: "typed", query: "another question" }).workspace), []);
	assert.equal(rows(run(asked.workspace, { kind: "search", open: true }).workspace).some((label) => label.startsWith("Ask Hydrology")), false);
});

test("search (goal): from Home each class with files offers its own Ask row, and choosing one opens that class and asks there", () => {
	const typed = searching(loaded, "what is aquifer yield");
	assert.deepEqual(rows(typed), ["Ask Hydrology: \u201cwhat is aquifer yield\u201d", "Ask Cell Biology: \u201cwhat is aquifer yield\u201d"]);
	assert.equal(run(typed, { kind: "choose" }).workspace, typed, "Enter asks no class the student has not picked");
	assert.equal(texts(only(withClass(view(typed), "none"))), "Choose which class to ask.");
	const second = run(typed, { kind: "move", step: 1 }, { kind: "move", step: 1 }, { kind: "choose" });
	assert.equal(second.workspace.asking?.className, "Cell Biology");
	const asked = chooseRow(typed, "Ask Cell Biology: \u201cwhat is aquifer yield\u201d");
	assert.equal(asked.workspace.chosen, "Cell Biology");
	assert.ok(asked.requests.some((request) => request.call === "ask" && request.className === "Cell Biology" && request.question === "what is aquifer yield"));
	assert.equal(rows(run(loaded, { kind: "search", open: true }).workspace).some((label) => label.startsWith("Ask ")), false);
});

test("search: from Home a question can go to every class with files, and to the only one with a single Enter", () => {
	const file = filesOf(loaded, given.hydrology)[0];
	assert.ok(file);
	const home = (names: string[]): Workspace => run(loaded, { kind: "classes", view: { shown: "classes", classes: names.map((name) => ({ name, pair: 0, pagesCited: 0, files: [file] })) } }).workspace;
	const names = ["Art", "Biology", "Chemistry", "Drama", "Economics", "French"];
	assert.deepEqual(rows(searching(home(names), "Why?")), names.map((name) => `Ask ${name}: \u201cWhy?\u201d`));
	assert.equal(run(searching(home(["Art"]), "Why?"), { kind: "choose" }).workspace.asking?.className, "Art");

	const failedIn = (names: string[], className: string): Workspace => {
		const talk = { conversation: 1, replies: [], opening: undefined, newChat: undefined, failed: "Could not open it." };
		return { ...home(names), talks: { [className]: talk } };
	};
	const oneAway = searching(failedIn(["Art", "Biology"], "Biology"), "Why?");
	assert.deepEqual(rows(oneAway), ["Ask Art: \u201cWhy?\u201d"]);
	assert.equal(run(oneAway, { kind: "choose" }).workspace, oneAway, "the question may be for the class that cannot be asked now");
	assert.equal(texts(only(withClass(view(searching(failedIn(["Art"], "Art"), "Why?")), "none"))), "Open the class first, then ask there.");
});

test("search: a file of any class is found by its name, says its class, and choosing it opens that class's Files screen with the file open", () => {
	const typed = searching(listedHydrology, "structure");
	assert.deepEqual(rows(typed), ["cell-structure.pdf", "Ask Hydrology: \u201cstructure\u201d"]);
	const [row] = withClass(view(typed), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option"));
	assert.ok(row);
	assert.deepEqual(nodes(row, (each) => each.tag === "small").map(texts), [given.cellBiology]);
	const pictures = (now: Workspace, label: string): (string | undefined)[] =>
		withClass(view(now), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option" && texts(only(withClass(item, "label"))) === label)).flatMap((each) => nodes(each, (part) => part.tag === "path").map((part) => part.attrs["d"]));
	assert.deepEqual(pictures(typed, "cell-structure.pdf"), pictures(searching(afterAnswers(given.grounded), "watershed"), "Open watershed-notes.pdf, page 3"), "a file has the page icon");
	assert.notDeepEqual(pictures(typed, "cell-structure.pdf"), pictures(searching(loaded, "cell"), given.cellBiology));
	const elsewhere = run(typed, { kind: "choose" });
	assert.deepEqual([elsewhere.workspace.chosen, elsewhere.workspace.tab, elsewhere.workspace.viewing?.id, elsewhere.workspace.palette], [given.cellBiology, "files", "d-52b7", undefined]);
	assert.deepEqual(elsewhere.requests.filter((each) => each.call === "readPage").map((each) => [each.className, each.fileId, each.page]), [[given.cellBiology, "d-52b7", 1]]);

	const here = chooseRow(searching(listedHydrology, "notes watershed"), "watershed-notes.pdf");
	assert.deepEqual([here.workspace.chosen, here.workspace.tab, here.workspace.viewing?.id], [given.hydrology, "files", "d-1c0a"]);
	assert.equal(chooseRow(searching(loaded, "week 5"), "groundwater-week-5.pptx").workspace.viewing?.id, "d-9f42");

	assert.deepEqual(rows(searching(loaded, "biology structure")).slice(0, 1), ["cell-structure.pdf"], "the class narrows files that share a name");
	const removed = run(loaded, { kind: "remove", target: { kind: "file", className: given.cellBiology, id: "d-52b7", filename: "cell-structure.pdf" } }).workspace;
	assert.equal(rows(searching(removed, "structure")).includes("cell-structure.pdf"), false);
});

test("search: among files with one name the open class's own comes first, so the row limit never cuts it", () => {
	const names = Array.from({ length: 14 }, (_, at) => `Class ${String(at)}`);
	const file = { filename: "Syllabus.pdf", length: "4 pages", unit: "page" as const, pageCount: 4, addedAt: null, firstPage: "Syllabus" };
	const many = run(opening, { kind: "classes", view: { shown: "classes", classes: names.map((name, pair) => ({ name, pair, pagesCited: 0, files: [{ ...file, id: `d-${name}` }] })) } }, { kind: "pick", className: "Class 13" }).workspace;
	assert.deepEqual(paletteResults(searching(many, "syllabus")).slice(0, 3).map((each) => each.hint), ["Class 13", "Class 0", "Class 1"]);
});

test("search: while a question cannot be asked, Enter on it opens no chat that only looks like it, and the arrows still reach every row", () => {
	const question = "What is base flow in rivers? ";
	const chat = { number: 1, title: null, firstQuestion: "What is base flow in rivers and lakes?", questions: 1, startedAt: "2026-12-14T17:30:00+00:00", lastAskedAt: "2026-12-14T17:30:00+00:00" };
	const holding = (start: Workspace, title: string): Workspace => ({ ...start, lists: { ...start.lists, [given.hydrology]: { newest: 0, view: { shown: "conversations", className: given.hydrology, conversations: [chat, { ...chat, number: 2, firstQuestion: title }] } } } });
	const waiting = ask(inHydrology, "How do I read a rating curve?").workspace;
	const noFilesHere = run(inHydrology, { kind: "pick", className: "Medieval Trade" }).workspace;
	const selected = (now: Workspace): number => withClass(view(now), "palette").flatMap((each) => nodes(each, (item) => item.attrs["role"] === "option")).findIndex((each) => each.attrs["aria-selected"] === "true");
	const reason = (now: Workspace): string => {
		const palette = only(withClass(view(now), "palette"));
		const said = only(nodes(palette, (each) => each.attrs["role"] === "status"));
		assert.equal(only(nodes(palette, (each) => each.tag === "input")).attrs["aria-describedby"], said.attrs["id"]);
		return texts(said);
	};
	const opening1 = reopen(listedHydrology, 1).workspace;
	const renamed = run(inHydrology, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Water" }).workspace;
	const alone = renamed.classes?.shown === "classes" ? { ...renamed.classes, classes: renamed.classes.classes.filter((each) => each.name === given.hydrology) } : undefined;
	const renamedAlone = { ...run(renamed, { kind: "home" }).workspace, classes: alone };
	const why: [Workspace, string][] = [
		[waiting, "You can ask this once the current answer is in."],
		[noFilesHere, "Medieval Trade has no files to ask about yet."],
		[run(waiting, { kind: "pick", className: "Medieval Trade" }).workspace, "Medieval Trade has no files to ask about yet."],
		[opening1, "You can ask this once the chat is open."],
		[run(opening1, { kind: "shown", className: given.hydrology, ticket: opening1.ticket, view: { shown: "problem", message: "Could not open it." } }).workspace, "This chat did not open. Start a new chat to ask this."],
		[run(opening, { kind: "classes", view: given.emptyLibrary }).workspace, "Add files to a class first, then ask about them."],
		[renamed, "You can ask this once the change to this class is saved."],
		[renamedAlone, "You can ask this once the change to this class is saved."],
		[{ ...renamedAlone, classes: { shown: "classes", classes: (alone?.classes ?? []).map((each) => ({ ...each, files: [] })) } }, "Add files to a class first, then ask about them."],
	];
	for (const [start, words] of why) {
		const unmatched = searching(start, "Zzzzqq?");
		assert.equal(rows(unmatched).length, 0);
		assert.equal(reason(unmatched), words);
		assert.doesNotMatch(texts(view(unmatched)), /Nothing matches/);
		assert.equal(run(unmatched, { kind: "choose" }).workspace, unmatched, "Enter keeps the typed question");
	}
	assert.equal(withClass(view(searching(inHydrology, question)), "none").length, 0);
	for (const start of [waiting, noFilesHere]) {
		const typed = searching(holding(start, "What is base flow in rivers and seas?"), question);
		assert.equal(rows(typed).length, 2);
		assert.equal(selected(typed), -1);
		const entered = run(typed, { kind: "choose" });
		assert.deepEqual([entered.workspace, entered.requests], [typed, []]);
		assert.equal(selected(run(typed, { kind: "move", step: 1 }).workspace), 0);
		assert.equal(selected(run(typed, { kind: "move", step: -1 }).workspace), 1);
	}
	assert.equal(selected(searching(holding(waiting, "What is base flow in rivers?"), question)), 0, "a chat with that very question is still chosen");
	assert.equal(selected(searching(holding(waiting, "Was ist ein Fl\u00e4chenabfluss?"), "was ist ein Fla\u0308chenabfluss?")), 0, "also when its accents are stored another way");
	assert.equal(selected(searching(holding(waiting, "Was ist ein Flachenabfluss?"), "was ist ein Fl\u00e4chenabfluss?")), -1, "but not when the letters differ");
});

test("search: Enter on typed words that end in ? asks them, and opens a chat only when this class already has one with that very question", () => {
	const list = (className: string, titles: string[]) => ({
		newest: 0,
		view: { shown: "conversations" as const, className, conversations: titles.map((title, at) => ({ number: at + 1, title: null, firstQuestion: title, questions: 1, startedAt: "2026-12-14T17:30:00+00:00", lastAskedAt: "2026-12-14T17:30:00+00:00" })) },
	});
	const lists = (here: string[], there: string[]): Workspace => run({ ...inHydrology, lists: { [given.hydrology]: list(given.hydrology, here), [given.cellBiology]: list(given.cellBiology, there) } }, { kind: "search", open: true }).workspace;
	const asks = "Ask Hydrology: \u201cWhat is ecology?\u201d";
	const typed = (now: Workspace): Workspace => run(now, { kind: "typed", query: "What is ecology? " }).workspace;

	const near = typed(lists(["What is ecology part 3?"], ["What is ecology?"]));
	assert.deepEqual(rows(near), [asks, "What is ecology?", "What is ecology part 3?"]);
	assert.ok(run(near, { kind: "choose" }).requests.some((request) => request.call === "ask" && request.question === "What is ecology?"));

	const same = typed(lists(["What is ecology part 3?", "what is ecology?"], []));
	assert.deepEqual(rows(same), ["what is ecology?", asks, "What is ecology part 3?"]);
	assert.equal(run(same, { kind: "choose" }).workspace.asking, undefined);

	const many = typed(lists(Array.from({ length: 20 }, (_, at) => `What is ecology part ${String(at)}?`), []));
	assert.equal(rows(many).length, 12);
	assert.equal(rows(many)[0], asks);
});

test("search (goal): Open rows list the current chat's cited pages, newest answer first, and choosing one opens that page beside the chat", () => {
	const now = afterAnswers(given.grounded, given.partial);
	const open = run(now, { kind: "search", open: true }).workspace;
	assert.deepEqual(
		rows(open).filter((label) => label.startsWith("Open ")),
		["Open watershed-notes.pdf, page 9", "Open watershed-notes.pdf, page 3", "Open groundwater-week-5.pptx, slide 7"],
	);
	const chosen = chooseRow(open, "Open watershed-notes.pdf, page 3");
	assert.deepEqual(chosen.workspace.reading?.citation, given.notesPage3);
	assert.equal(chosen.workspace.reading.reply, 0);
	assert.deepEqual(chosen.requests, [{ call: "openSource", className: "Hydrology", passageId: given.notesPage3.passageId }]);

	const byFile = searching(now, "groundwater-week");
	assert.ok(rows(byFile).includes("Open groundwater-week-5.pptx, slide 7"));

	const home = run(now, { kind: "home" }, { kind: "search", open: true }).workspace;
	assert.equal(rows(home).some((label) => label.startsWith("Open ")), false);
	assert.equal(rows(run(inHydrology, { kind: "search", open: true }).workspace).some((label) => label.startsWith("Open ")), false);
});

test("look (goal): choosing a look asks the whole window to change, and once one is chosen a row offers to follow the Mac again", () => {
	const wording = (now: Workspace): string[] => rows(run(now, { kind: "search", open: true }).workspace).filter((label) => /^(Switch to|Follow)/.test(label));
	assert.deepEqual(wording(inHydrology), ["Switch to the dark look"]);
	assert.deepEqual(chooseRow(run(inHydrology, { kind: "search", open: true }).workspace, "Switch to the dark look").requests, [{ call: "setLook", choice: "dark" }]);

	const dark = run(inHydrology, { kind: "looked", view: { choice: "dark", shown: "dark" } }).workspace;
	assert.deepEqual(wording(dark), ["Switch to the light look", "Follow the Mac\u2019s look"]);
	assert.deepEqual(chooseRow(run(dark, { kind: "search", open: true }).workspace, "Switch to the light look").requests, [{ call: "setLook", choice: "light" }]);
	assert.deepEqual(chooseRow(run(dark, { kind: "search", open: true }).workspace, "Follow the Mac\u2019s look").requests, [{ call: "setLook", choice: "system" }]);

	const following = run(dark, { kind: "looked", view: { choice: "system", shown: "dark" } }).workspace;
	assert.deepEqual(wording(following), ["Switch to the light look"]);
	assert.equal(run(following, { kind: "lookSeen", look: "light" }).workspace.shown, "light");
	assert.equal(run(following, { kind: "lookSeen", look: "dark" }).workspace, following);
});

test("copy (review): a failed copy never hides a more serious warning, and the next copy that works clears its own warning", () => {
	const now = afterAnswers(given.grounded);
	const failed = run(now, { kind: "copied", reply: 0, ok: false }).workspace;
	assert.equal(failed.trouble, "Fathom could not copy to the clipboard.");
	assert.equal(run(failed, { kind: "copied", reply: 0, ok: true }).workspace.trouble, undefined);

	const stopped = run(now, { kind: "stopped", message: "The helper stopped." }).workspace;
	assert.equal(run(stopped, { kind: "copied", reply: 0, ok: false }).workspace.trouble, "The helper stopped.");
	assert.equal(run(stopped, { kind: "copied", reply: 0, ok: true }).workspace.trouble, "The helper stopped.");
});

test("search (review): two cited passages on one page give one Open row, and many classes never push the list past twelve rows", () => {
	const second = { ...given.notesPage3, passageId: "p-other-passage", number: 2 };
	const twice: SavedReply = { ...given.grounded, citations: [given.notesPage3, second] };
	const open = run(afterAnswers(twice), { kind: "search", open: true }).workspace;
	assert.deepEqual(rows(open).filter((label) => label.startsWith("Open ")), ["Open watershed-notes.pdf, page 3"]);

	const names = Array.from({ length: 15 }, (_, at) => `Class ${String(at)}`);
	const notes = { id: "d-3a61", filename: "week-1-notes.pdf", length: "4 pages", unit: "page" as const, pageCount: 4, addedAt: null, firstPage: "Week 1 notes" };
	const many = run(opening, { kind: "classes", view: { shown: "classes", classes: names.map((name, pair) => ({ name, pair, pagesCited: 0, files: [{ ...notes, id: `${notes.id}-${name}` }] })) } }).workspace;
	const asking = searching(many, "what is a hydrograph");
	assert.equal(paletteResults(asking).length, 15, "with nothing else to show, every class can be asked");
	assert.equal(paletteResults(searching(many, "week notes")).filter((each) => each.message.kind === "askIn").length, 4, "files that match leave room for four classes to ask");
	assert.equal(paletteResults(run(many, { kind: "search", open: true }).workspace).length, 12);
	assert.ok(paletteResults(searching(many, "class")).length <= 12);
});

test("search (prototype, approved design): the sidebar row says Search and the box Search or ask, and the look row follows the Open rows", () => {
	const now = afterAnswers(given.grounded);
	assert.equal(texts(only(withClass(view(now), "search"))), "Search");
	assert.doesNotMatch(JSON.stringify(only(withClass(view(now), "sidebar"))), /Search or ask|⌘K/);
	const open = run(now, clicked(only(withClass(view(now), "search")))).workspace;
	assert.equal(only(nodes(view(open), (each) => each.attrs["name"] === "query")).attrs["placeholder"], "Search or ask anything…");
	const labels = rows(open);
	assert.ok(labels.indexOf("Switch to the dark look") > labels.indexOf("Open groundwater-week-5.pptx, slide 7"));
});

function stepRows(now: Workspace): Node[] {
	return withClass(view(now), "track-step");
}

function marks(now: Workspace): string[] {
	return stepRows(now).map((each) => each.attrs["class"] ?? "");
}

function shownSteps(now: Workspace): string[] {
	return stepRows(now)
		.filter((each) => each.attrs["class"] === "track-step is-shown")
		.map((each) => texts(each));
}

function workingOut(now: Workspace, at = 0): Workspace {
	const opener = withClass(view(now), "work-out")[at];
	assert.ok(opener, "there is no Work it out yourself button");
	return run(now, clicked(opener)).workspace;
}

function readable(node: Child): string {
	return typeof node === "string" ? node : node.attrs["role"] === "tooltip" ? "" : node.children.map(readable).join("");
}

const allShown = ["track-step is-shown", "track-step is-shown", "track-step is-shown", "track-step is-shown"];

test("worked example (brief, AS-16): the problem and step 1 show at once, later steps and the answer wait on the tracker as hollow circles with grey bars and none of their words, and each press shows one more, naming the next step", () => {
	let now = afterAnswers(given.solvedExample);
	assert.deepEqual(marks(now), ["track-step is-shown", "track-step is-hidden", "track-step is-hidden", "track-step is-answer"]);
	assert.deepEqual(
		stepRows(now).map((each) => texts(only(withClass(each, "track-dot")))),
		["1", "2", "3", "="],
	);
	assert.match(shownSteps(now)[0] ?? "", /^1Write the loss rate as a fraction/);
	assert.equal(stepRows(now).filter((each) => withClass(each, "worked-bar").length === 1).length, 3);
	assert.doesNotMatch(texts(view(now)), /Multiply the storage|The product is 0\.2 million|loses 0\.2 million cubic metres each year/);
	assert.equal(texts(only(withClass(view(now), "reveal"))), "Show step 2");

	now = run(now, clicked(only(withClass(view(now), "reveal")))).workspace;
	assert.deepEqual(marks(now), ["track-step is-shown", "track-step is-shown", "track-step is-hidden", "track-step is-answer"]);
	assert.deepEqual(
		stepRows(now).map((each) => each.attrs["data-line"]),
		["solid", "dashed", "dashed", "none"],
	);
	assert.equal(texts(only(withClass(view(now), "reveal"))), "Show step 3");

	now = run(now, clicked(only(withClass(view(now), "reveal")))).workspace;
	assert.deepEqual(marks(now), ["track-step is-shown", "track-step is-shown", "track-step is-shown", "track-step is-answer"]);
	assert.equal(texts(only(withClass(view(now), "reveal"))), "Show the answer");

	now = run(now, clicked(only(withClass(view(now), "reveal")))).workspace;
	assert.deepEqual(marks(now), allShown);
	assert.deepEqual(
		stepRows(now).map((each) => each.attrs["data-line"]),
		["solid", "solid", "solid", "none"],
	);
	assert.match(texts(stepRows(now)[3] ?? only([])), /The reservoir loses 0\.2 million cubic metres each year\./);
	assert.equal(withClass(view(now), "reveal").length, 0);
});

test("worked example (AS-16): the top line reads Worked example and the step count, naming no topic or file, and the file is named once, in the sources line", () => {
	const reply = only(withClass(view(afterAnswers(given.solvedExample)), "reply"));
	assert.equal(texts(only(withClass(reply, "worked-top"))), "Worked example · 3 steps");
	assert.equal(readable(reply).split("storage-lecture-4.pdf").length - 1, 1);
	assert.match(texts(only(withClass(reply, "sources-line"))), /storage-lecture-4\.pdf/);
});

test("worked example (AS-16): the problem sits on the shared soft panel with its source number, between the top line and the tracker", () => {
	const worked = only(withClass(view(afterAnswers(given.solvedExample)), "worked"));
	assert.deepEqual(
		worked.children.map((each) => (typeof each === "string" ? each : each.attrs["class"])),
		["worked-top", "soft-panel worked-problem", "track", "worked-acts"],
	);
	const panel = only(withClass(worked, "soft-panel"));
	assert.equal(readable(panel), "The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its storage each year. How much is lost in one year?1");
	assert.equal(cites(panel).length, 1);
});

test("worked example (AS-16): under the steps, Show step N is the main button, Work it out yourself opens the answer box with Check, and the quiet Show the answer shows every step and the answer at once", () => {
	const now = afterAnswers(given.solvedExample);
	const acts = only(withClass(view(now), "worked-acts"));
	assert.deepEqual(acts.children.map(texts), ["Show step 2", "Work it out yourself", "Show the answer"]);
	assert.ok(only(withClass(acts, "reveal")).attrs["class"]?.split(" ").includes("main-button"));
	assert.equal(withClass(view(now), "try-form").length, 0);

	const opened = workingOut(now);
	assert.equal(withClass(view(opened), "work-out").length, 0);
	const form = only(withClass(view(opened), "try-form"));
	assert.equal(only(nodes(form, (each) => each.tag === "input")).attrs["name"], "answer-0");
	assert.equal(texts(only(withClass(form, "check-button"))), "Check");

	const all = run(now, clicked(only(withClass(view(now), "show-answer")))).workspace;
	assert.deepEqual(marks(all), allShown);
	assert.equal(withClass(view(all), "reveal").length, 0);
	assert.equal(withClass(view(all), "show-answer").length, 0);

	const last = run(now, { kind: "reveal", reply: 0 }, { kind: "reveal", reply: 0 }).workspace;
	assert.deepEqual(only(withClass(view(last), "worked-acts")).children.map(texts), ["Show the answer", "Work it out yourself"]);
});

test("worked example (AS-16): the sources line follows the steps, then Practice problem with its made-up note, with no Written by line", () => {
	const article = only(nodes(view(afterAnswers(given.solvedExample)), (each) => each.tag === "article"));
	assert.deepEqual(
		article.children.map((each) => (typeof each === "string" ? each : (each.attrs["class"] ?? "").split(" ")[0])),
		["worked", "sources-fold", "practice-row", "answer-acts"],
	);
	assert.equal(texts(only(withClass(article, "practice-row"))), "Practice problemMade up by Claude, no page to check it against");
	assert.doesNotMatch(texts(article), /Written by/);
});

test("worked example (brief): the mode menu choice sends the example mode with the question, and Answer now goes back to a plain ask", () => {
	const chosen = run(inHydrology, { kind: "mode", mode: "example" }).workspace;
	assert.deepEqual(ask(chosen, "sediment loss").requests, [{ call: "ask", className: "Hydrology", question: "sediment loss", conversation: null, mode: "example" }]);
	const back = run(chosen, { kind: "mode", mode: "answer" }).workspace;
	assert.deepEqual(ask(back, "sediment loss").requests, [{ call: "ask", className: "Hydrology", question: "sediment loss", conversation: null }]);
});

test("worked example (brief): Check sends the typed answer with the reply's position in the saved chat, a blank answer sends nothing, and a second press while waiting sends nothing", () => {
	const now = workingOut(afterAnswers(given.solvedExample));
	assert.deepEqual(run(now, { kind: "check", reply: 0, answer: "   " }).requests.map((each) => each.call), ["hold"], "only the notice's clock");

	const first = run(now, sent(only(withClass(view(now), "try-form")), { "answer-0": " 0.2 million " }));
	assert.deepEqual(first.requests, [{ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 1, answer: "0.2 million" }]);
	assert.match(texts(view(first.workspace)), /Checking…/);
	assert.equal(run(first.workspace, { kind: "check", reply: 0, answer: "again" }).requests.length, 0);
});

test("worked example (review): after an unsaved reply, Check counts only saved replies, and on the unsaved example itself Check is off, steps still unlock and nothing is sent", () => {
	const unsavedExample: Message = { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.solvedExample, message: "The answer could not be saved to your library." } };
	const start = run(inHydrology, unsavedExample).workspace;
	const lone = view(workingOut(start));
	assert.equal(only(withClass(lone, "check-button")).attrs["disabled"], "");
	assert.deepEqual(run(start, { kind: "check", reply: 0, answer: "0.2 million" }).requests, []);
	const stepped = run(start, clicked(only(withClass(lone, "reveal")))).workspace;
	assert.equal(shownSteps(stepped).length, 2);

	const saved = run(start, { kind: "asked", view: given.answered(given.solvedExample, 4) }).workspace;
	assert.deepEqual(run(saved, { kind: "check", reply: 1, answer: "0.2 million" }).requests, [
		{ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 1, answer: "0.2 million" },
	]);
});

test("a check after a save failure stays on its example when the chat reopens before or after the verdict", () => {
	const replies = [given.solvedExample, given.practiceProblem];
	const start = run(inHydrology, { kind: "asked", view: given.notSaved }, ...replies.map((reply): Message => ({ kind: "asked", view: given.answered(reply, 4) }))).workspace;
	const checking = run(start, { kind: "check", reply: 1, answer: "0.2 million" }).workspace;
	const right: Message = { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict: "correct", feedback: "" } };
	const reopened = (now: Workspace): Workspace => {
		const loading = run(now, { kind: "resume", conversation: 4 });
		return run(loading.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(loading.requests), view: { shown: "conversation", className: given.hydrology, conversation: 4, replies } }).workspace;
	};
	const waiting = reopened(checking);
	assert.match(texts(only(withClass(view(waiting), "from-files"))), /Checking…/);
	assert.deepEqual(run(waiting, { kind: "check", reply: 0, answer: "again" }).requests, []);
	assert.equal(withClass(view(waiting), "unsaved").length, 0);
	for (const now of [reopened(run(checking, right).workspace), run(waiting, right).workspace]) {
		const shown = view(now);
		const example = only(withClass(shown, "from-files"));
		const practice = only(withClass(shown, "made-up"));
		assert.match(texts(example), /That is right\./);
		assert.equal(withClass(example, "worked-answer").length, 1);
		assert.equal(withClass(practice, "try").length, 0);
		assert.equal(withClass(practice, "worked-answer").length, 0);
		assert.equal(texts(only(withClass(practice, "reveal"))), "Show step 1");
	}
});

test("an unsaved example keeps its own progress when the chat gets a number and leaves no steps on the next example", () => {
	const unsaved: Message = { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.solvedExample, message: "Not saved." } };
	const start = run(inHydrology, unsaved, { kind: "reveal", reply: 0, all: true }, { kind: "workOut", reply: 0 }).workspace;
	const saved = run(start, { kind: "asked", view: given.answered(given.practiceProblem, 4) }).workspace;
	const shown = view(saved);
	assert.equal(withClass(only(withClass(shown, "from-files")), "worked-answer").length, 1);
	assert.equal(only(withClass(shown, "check-button")).attrs["disabled"], "");
	const practice = only(withClass(shown, "made-up"));
	assert.equal(withClass(practice, "try").length, 0);
	assert.equal(texts(only(withClass(practice, "reveal"))), "Show step 1");
});

test("worked example (brief, prototype): a right answer unlocks every step and the answer and drops the answer box, a not-yet nudges, and trouble shows the helper's words", () => {
	const now = afterAnswers(given.solvedExample);
	const requested = run(now, { kind: "check", reply: 0, answer: "2 million" });
	const base = { kind: "checked", className: "Hydrology", conversation: 4, reply: 0 } as const;
	const after = (verdict: Message): Workspace => run(requested.workspace, verdict).workspace;
	const tryText = (workspace: Workspace): string => texts(only(withClass(view(workspace), "try")));

	const wrong = after({ ...base, view: { shown: "checked", verdict: "not yet", feedback: "Look at step 2 again." } });
	assert.match(tryText(wrong), /Not yet\. Look at step 2 again\./);
	assert.equal(shownSteps(wrong).length, 1);
	assert.match(tryText(after({ ...base, view: { shown: "problem", message: "Fathom could not check that." } })), /Fathom could not check that\./);

	const right = after({ ...base, view: { shown: "checked", verdict: "correct", feedback: "" } });
	assert.match(tryText(right), /That is right\./);
	assert.deepEqual(marks(right), allShown);
	assert.equal(withClass(view(right), "try-form").length, 0);
	assert.equal(withClass(view(right), "reveal").length, 0);
	assert.equal(withClass(view(right), "work-out").length, 0);
});

test("practice problem (brief, AS-16): it is a Try one more example on the same tracker, marked as made up by Claude, with no citations or sources, and it repeats no question", () => {
	const shown = view(afterAnswers(given.practiceProblem));
	assert.equal(texts(only(withClass(shown, "worked-top"))), "Try one more · 1 step");
	assert.equal(texts(only(withClass(shown, "made-up-label"))), "Made up by Claude, not from your files · no page to check it against");
	assert.ok(only(withClass(shown, "worked")).attrs["class"]?.split(" ").includes("made-up"));
	assert.equal(cites(shown).length, 0);
	assert.equal(withClass(shown, "sources-fold").length, 0);
	assert.equal(withClass(shown, "practice-button").length, 0);
	assert.equal(withClass(shown, "question").length, 0);
	assert.deepEqual(
		withClass(shown, "track-step").map((each) => each.attrs["class"]),
		["track-step is-hidden", "track-step is-answer"],
	);
	assert.equal(texts(only(withClass(shown, "reveal"))), "Show step 1");
});

test("practice problem (#417): a reply saved under the MADE_UP label draws only its card, with no heading above it", () => {
	const shown = view(afterAnswers(given.practiceProblem));
	assert.equal(given.practiceProblem.state, "MADE_UP");
	assert.equal(withClass(shown, "heading").length, 0);
	assert.equal(withClass(shown, "not-answered").length, 0);
	assert.equal(withClass(shown, "made-up").length, 1);
});

test("practice problem (review): Practice problem asks in practice mode with the topic the example was understood as, so a follow-up keeps its subject", () => {
	const followUp: SavedReply = { ...given.solvedExample, question: "and for recharge?", understoodAs: "How much recharge does the aquifer get?" };
	const asked = run(afterAnswers(followUp), clicked(only(withClass(view(afterAnswers(followUp)), "practice-button"))));
	assert.deepEqual(asked.requests, [{ call: "ask", className: "Hydrology", question: "How much recharge does the aquifer get?", conversation: 4, mode: "practice" }]);
	assert.equal(asked.workspace.asking?.mode, "practice");

	const plain = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 });
	assert.deepEqual(plain.requests, [{ call: "ask", className: "Hydrology", question: "how much storage a reservoir loses to sediment", conversation: 4, mode: "practice" }]);
	assert.equal(withClass(view(afterAnswers(given.solvedExample)), "made-up-label").length, 0);
});

const declined: SavedReply = { ...given.refusal, question: "base flow", nothingMatched: false };
const refusalLine = (now: Workspace): string => texts(only(withClass(only(withClass(view(now), "answer")), "text")));

test("worked example not found: the reply says Fathom found no solved problem on the topic, not that the files do not cover it", () => {
	const example = run(inHydrology, { kind: "mode", mode: "example" }).workspace;
	const refused = (from: Workspace, reply = declined): string => refusalLine(run(from, { kind: "asked", view: given.answered(reply) }).workspace);
	const none = "Fathom found no solved problem on this in your files for this class. Answer now may still answer it.";
	const asking = ask(example, "base flow").workspace;
	assert.equal(refused(asking), none);
	assert.equal(refused(run(asking, { kind: "mode", mode: "answer" }).workspace), none, "the mode it was asked in counts, not the one the message box shows by then");
	const unsaved = run(asking, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: declined, message: "Not kept." } }).workspace;
	assert.equal(refusalLine(unsaved), none);

	const picked = run(example, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	assert.equal(refused(ask(picked, "base flow").workspace), "Fathom found no solved problem on this in the file you picked. Answer now may still answer it.");
	assert.equal(refused(asking, given.refusal), "Your files for this class do not cover this. Nothing in them matched the question.", "when search found nothing, Answer now would find nothing either");

	const plain = ask(run(example, { kind: "mode", mode: "answer" }).workspace, "base flow").workspace;
	assert.equal(refused(run(plain, { kind: "mode", mode: "example" }).workspace), "Your files for this class do not cover this.");
});

test("worked example not found: Answer now asks the same question as a plain answer, on the files it was asked about, whatever is picked or chosen since", () => {
	const example = run(inHydrology, { kind: "mode", mode: "example" }, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const refused = run(ask(example, "base flow").workspace, { kind: "asked", view: given.answered({ ...declined, pickedFiles: ["watershed-notes.pdf"] }) }, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const again = run(refused, clicked(button(view(refused), "Answer now")));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "base flow", conversation: 4, files: [notesId] }]);
	assert.equal(again.workspace.mode, "example", "the message box keeps its mode");
	const renamed = run(refused, { kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: "notes.pdf" } }).workspace;
	assert.deepEqual(run(renamed, clicked(button(view(renamed), "Answer now"))).requests, again.requests, "a renamed file is still the one it was asked about");
	const deleted = run(refused, { kind: "remove", target: { kind: "file", className: given.hydrology, id: notesId, filename: "watershed-notes.pdf" } }).workspace;
	assert.equal(button(view(deleted), "Answer now").attrs["disabled"], "", "with the picked file gone it does not ask all the others");
	assert.match(refusalLine(refused), /Answer now may still answer it\.$/);
	assert.equal(refusalLine(deleted), "Fathom found no solved problem on this in the file you picked.", "it does not point to a button that is off for good");
	const followUp = run(ask(run(inHydrology, { kind: "mode", mode: "example" }).workspace, "and how is it measured?").workspace, { kind: "asked", view: given.answered({ ...declined, understoodAs: "How is base flow measured?" }) }).workspace;
	assert.deepEqual(run(followUp, clicked(button(view(followUp), "Answer now"))).requests.map((each) => each.call === "ask" && each.question), ["How is base flow measured?"]);
	assert.equal(button(view(again.workspace), "Answer now").attrs["disabled"], "");
	const added = withNewFile(refused);
	assert.deepEqual(nodes(refusedCard(added), (each) => each.tag === "button").map(texts), ["Answer now", "Ask again", "Add files that cover it"]);
	assert.deepEqual(run(added, clicked(button(view(added), "Answer now"))).requests, again.requests, "Ask again is the one that searches a file added since");

	const none = (mode: "example" | "answer", reply: SavedReply): number => nodes(view(run(ask(run(inHydrology, { kind: "mode", mode }).workspace, "base flow").workspace, { kind: "asked", view: given.answered(reply) }).workspace), (each) => each.attrs["class"] === "again-button").length;
	assert.deepEqual([none("example", declined), none("example", given.refusal), none("answer", declined)], [1, 0, 0]);
});

test("practice problem (issue 953): under a worked example in a chat that could not be saved, the button is off and says why", () => {
	const unsaved = run(inHydrology, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.solvedExample, message: "Not saved." } }).workspace;
	assert.equal(button(view(unsaved), "Practice problem").attrs["disabled"], "");
	assert.equal(texts(only(withClass(view(unsaved), "practice-note"))), "Not saved, so it cannot have a practice problem");
	const saved = view(afterAnswers(given.solvedExample));
	assert.equal(button(saved, "Practice problem").attrs["disabled"], undefined);
	assert.equal(texts(only(withClass(saved, "practice-note"))), "Made up by Claude, no page to check it against");
});

test("practice problem not written: the reply says Fathom found no solved problem to go by, as Worked example does", () => {
	const solved = run(afterAnswers(given.solvedExample), { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const refused = run(solved, { kind: "practice", reply: 0 }, { kind: "asked", view: given.answered(declined) }).workspace;
	const [, practice] = withClass(view(refused), "answer");
	assert.ok(practice);
	assert.equal(texts(only(withClass(practice, "text"))), "Fathom found no solved problem on this in the file you picked. Answer now may still answer it.");
});

test("a refusal in a chat opened again: the mode is not saved, so the words are true of a question and of a worked example", () => {
	const opening = reopen(listedHydrology, 1);
	const opened = (reply: SavedReply): string => refusalLine(run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [reply] } }).workspace);
	assert.equal(opened(declined), "Fathom did not find what you asked for in the files it searched.");
	assert.equal(opened({ ...declined, pickedFiles: ["a.pdf", "b.pptx"] }), "Fathom did not find what you asked for in the files you picked.");
	assert.equal(opened(given.refusal), "Nothing in the files Fathom searched matched this question.");
	assert.equal(opened({ ...given.refusal, pickedFiles: ["a.pdf"] }), "The file you picked does not cover this. Nothing in the file you picked matched the question.");
});

const refusedCard = (now: Workspace, at = 0): Node => {
	const card = withClass(view(now), "state-refusal")[at];
	assert.ok(card);
	return card;
};
const againUnder = (now: Workspace, at = 0): Node => button(refusedCard(now, at), "Ask again");
const refusedAt = "2026-12-20T10:00:00+00:00";
const lateRefusal: SavedReply = { ...given.refusal, askedAt: refusedAt };
const fieldNotes: ShownFile = { ...notesNow, id: "d-field", filename: "field-notes.pdf", addedAt: "2026-12-20T10:05:00+00:00" };

function withNewFile(now: Workspace, file = fieldNotes): Workspace {
	assert.ok(now.classes?.shown === "classes");
	const classes = now.classes.classes.map((each) => (each.name === given.hydrology ? { ...each, files: [...each.files, file] } : each));
	return run(now, { kind: "classes", view: { ...now.classes, classes } }).workspace;
}

test("not answered: Ask again shows once a file was added after the question, and not under a fresh refusal of the same files", () => {
	const refused = afterAnswers(lateRefusal, given.grounded, { ...lateRefusal, askedAt: "2026-12-20T10:10:00+00:00" });
	assert.equal(texts(view(refused)).includes("Ask again"), false);
	assert.equal(texts(view(withNewFile(refused, { ...fieldNotes, addedAt: null }))).includes("Ask again"), false, "a file without a date was there before dates were saved");

	const added = withNewFile(refused);
	assert.equal(texts(refusedCard(added)), "Not answeredNothing in the files Fathom searched matched this question.Ask againAdd files that cover it");
	assert.equal(texts(refusedCard(refused)), "Not answeredYour files for this class do not cover this. Nothing in them matched the question.Add files that cover it");
	const found = { ...lateRefusal, nothingMatched: false };
	assert.equal(texts(refusedCard(withNewFile(afterAnswers(found)))), "Not answeredFathom did not find what you asked for in the files it searched.Ask againAdd files that cover it");
	const inExample = ask(run(inHydrology, { kind: "mode", mode: "example" }).workspace, "Who?").workspace;
	const noExample = (reply: SavedReply): string => texts(refusedCard(withNewFile(run(inExample, { kind: "asked", view: given.answered(reply) }).workspace)));
	assert.equal(noExample(found), "Not answeredFathom found no solved problem on this in the files it searched. Answer now may still answer it.Answer nowAsk againAdd files that cover it");
	assert.equal(noExample(lateRefusal), "Not answeredNothing in the files Fathom searched matched this question.Ask againAdd files that cover it");
	assert.equal(texts(refusedCard(added, 1)).includes("Ask again"), false, "the second question was asked after the file was added");

	const typing = run(added, { kind: "draft", question: "half a thought" }).workspace;
	const asked = run(typing, clicked(againUnder(typing)));
	assert.deepEqual(asked.requests, [{ call: "ask", className: given.hydrology, question: given.refusal.question, conversation: 4 }]);
	assert.equal(inBox(asked.workspace), "half a thought");
	assert.equal(againUnder(asked.workspace).attrs["disabled"], "");
	assert.deepEqual(run(asked.workspace, clicked(againUnder(asked.workspace))).requests, []);
	const answered = run(asked.workspace, { kind: "asked", view: given.answered({ ...given.grounded, question: given.refusal.question }) }).workspace;
	assert.equal(questions(view(answered)).at(-1), given.refusal.question, "the new answer goes at the end of the chat");
	assert.equal(withClass(view(answered), "state-refusal").length, 2, "the refusal stays where it was");
});

test("not answered: a refusal moved to another class can be asked again there, as that class's files were not searched", () => {
	const moved = run(afterAnswers(lateRefusal), { kind: "moved", from: given.hydrology, number: 4, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 2 } });
	const opening = moved.requests.find((each) => each.call === "showConversation");
	assert.ok(opening);
	const there = run(moved.workspace, { kind: "shown", className: given.cellBiology, ticket: opening.ticket, view: { shown: "conversation", className: given.cellBiology, conversation: 2, replies: [lateRefusal] } }).workspace;
	assert.equal(texts(refusedCard(there)), "Not answeredNothing in the files Fathom searched matched this question.Ask againAdd files that cover it");
	assert.deepEqual(run(there, clicked(againUnder(there))).requests, [{ call: "ask", className: given.cellBiology, question: given.refusal.question, conversation: 2 }]);

	const undone = run(there, { kind: "moved", from: given.cellBiology, number: 2, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 4 } });
	assert.equal(texts(refusedCard(shownAs(undone, given.hydrology, 4, [lateRefusal]))).includes("Ask again"), false, "Undo brings it back to the files that were searched");
	const later = { ...lateRefusal, askedAt: "2026-12-20T11:00:00+00:00" };
	const askedThere = run(ask(there, "Who?").workspace, { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 2, notice: null, reply: later } }).workspace;
	assert.deepEqual([0, 1].map((at) => texts(refusedCard(askedThere, at)).includes("Ask again")), [true, false], "a question asked after the move searched the class it is in now");
	const back: Message = { kind: "moved", from: given.cellBiology, number: 2, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 4 } };
	const home = shownAs(run(askedThere, back), given.hydrology, 4, [lateRefusal, later]);
	assert.match(texts(refusedCard(home, 1)), /in the files Fathom searched.*Ask again/, "Undo brings back a question that searched the other class");
	const partly = { ...partlyTwice, askedAt: later.askedAt };
	const partlyThere = run(ask(there, "Who?").workspace, { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 2, notice: null, reply: partly } }).workspace;
	const partlyHome = run(shownAs(run(partlyThere, back), given.hydrology, 4, [lateRefusal, partly]), { kind: "gaps", reply: 1 }).workspace;
	assert.match(texts(only(withClass(view(partlyHome), "partly-box"))), /^Not covered by the files it searched.*Ask again$/);
	const copied = run(partlyHome, { kind: "copy", reply: 1 }).requests.map((each) => (each.call === "copy" ? each.text : ""));
	assert.match(copied.join(), /Not covered by the files it searched:/);
	const further: Message = { kind: "moved", from: given.cellBiology, number: 2, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 1 } };
	const backOnce: Message = { kind: "moved", from: "Medieval Trade", number: 1, undoing: true, view: { shown: "moved", className: given.cellBiology, conversation: 2 } };
	const twice = run(shownAs(run(there, further), "Medieval Trade", 1, [lateRefusal]), backOnce);
	const backTwice = shownAs(run(shownAs(twice, given.cellBiology, 2, [lateRefusal]), back), given.hydrology, 4, [lateRefusal]);
	assert.match(texts(refusedCard(backTwice)), /Your files for this class do not cover this/, "two moves and two Undos with nothing asked between leave its words as they were");
	const again = shownAs(run(home, { kind: "moved", from: given.hydrology, number: 4, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 2 } }), given.cellBiology, 2, [lateRefusal, later]);
	const homeAgain = shownAs(run(again, back), given.hydrology, 4, [lateRefusal, later]);
	assert.match(texts(refusedCard(homeAgain, 1)), /in the files Fathom searched/, "also after another move and Undo with nothing asked between");
});

const shownAs = (step: { workspace: Workspace; requests: Request[] }, className: string, conversation: number, replies: SavedReply[]): Workspace => {
	const opening = step.requests.findLast((each) => each.call === "showConversation");
	assert.ok(opening);
	return run(step.workspace, { kind: "shown", className, ticket: opening.ticket, view: { shown: "conversation", className, conversation, replies } }).workspace;
};

test("a refusal says the same, with the same buttons, when its chat is opened again and no file was added since", () => {
	const example = ask(run(inHydrology, { kind: "mode", mode: "example" }).workspace, "base flow").workspace;
	const plain = ask(inHydrology, "Who?").workspace;
	const saved = (reply: SavedReply): SavedReply => ({ ...reply, askedAt: refusedAt });
	for (const [asking, reply] of [[example, declined], [plain, declined], [plain, given.refusal]] as const) {
		const fresh = run(asking, { kind: "asked", view: given.answered({ ...reply, askedAt: "2026-12-20T10:00:00.482913+00:00" }) }).workspace;
		const again = shownAs(run(fresh, { kind: "fresh" }, { kind: "resume", conversation: 4 }), given.hydrology, 4, [saved(reply)]);
		assert.equal(texts(refusedCard(again)), texts(refusedCard(fresh)));
		assert.match(texts(refusedCard(withNewFile(again))), /in the files (?:it|Fathom) searched.*Ask again/, "words change once a file was added");
	}
});

test("a refusal whose chat was moved unopened names the files it searched, and so does any refusal after Fathom was quit, as the window cannot know whether its chat was moved", () => {
	const list = (className: string, ...numbers: number[]): ConversationsView => ({ shown: "conversations", className, conversations: numbers.map((number) => ({ number, startedAt: refusedAt, questions: 1, firstQuestion: "Who?", title: null, lastAskedAt: refusedAt })) });
	const inBiology = (now: Workspace): string => texts(refusedCard(shownAs(run(now, { kind: "chat", className: given.cellBiology, conversation: 1 }), given.cellBiology, 1, [lateRefusal])));
	const vague = "Not answeredNothing in the files Fathom searched matched this question.Ask againAdd files that cover it";
	const both = listed(run(listed(inHydrology, given.hydrology, 1, list(given.hydrology, 1)), { kind: "launch" }).workspace, given.cellBiology, 3, list(given.cellBiology));
	const moved = run(both, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 1 } }).workspace;
	assert.equal(inBiology(moved), vague);

	const nextDay = listed(run(inHydrology, { kind: "launch" }).workspace, given.cellBiology, 3, list(given.cellBiology, 1));
	assert.equal(inBiology(nextDay), vague);
});

test("not answered: Ask again on a follow-up asks it as it was understood, in the mode the message box shows, and a practice problem as one", () => {
	const followUp = withNewFile(afterAnswers({ ...lateRefusal, question: "How is it measured?", understoodAs: "How is base flow measured?" }, given.grounded));
	const request = (now: Workspace): Request | undefined => run(now, clicked(againUnder(now))).requests.at(-1);
	const question = "How is base flow measured?";
	assert.deepEqual(request(followUp), { call: "ask", className: given.hydrology, question, conversation: 4 }, "the chat has gone on since, so the words alone could now mean something else");
	assert.deepEqual(request(run(followUp, { kind: "mode", mode: "example" }).workspace), { call: "ask", className: given.hydrology, question, conversation: 4, mode: "example" });
	assert.deepEqual(request(run(followUp, { kind: "mode", mode: "guide" }).workspace), { call: "guide", className: given.hydrology, question, move: "next", turns: [] });

	const practice = withNewFile(run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, { kind: "asked", view: given.answered({ ...lateRefusal, question: "sediment" }) }).workspace);
	const again = { call: "ask", className: given.hydrology, question: "sediment", conversation: 4, mode: "practice" } as const;
	assert.deepEqual(request(practice), again);
	const asking = run(practice, clicked(againUnder(practice))).workspace;
	assert.deepEqual(run(asking, clicked(againUnder(asking))).requests, [], "one question at a time");
});

test("not answered: Ask again on a question limited to picked files searches the files added since too, and shows them as picked", () => {
	const aim: Message = { kind: "aim", className: given.hydrology, id: notesId };
	const picked = withNewFile(run(ask(run(inHydrology, aim).workspace, "Who?").workspace, { kind: "asked", view: given.answered(lateRefusal) }).workspace);
	const files = (now: Workspace): string[] | undefined => {
		const request = run(now, clicked(againUnder(now))).requests.at(-1);
		assert.ok(request?.call === "ask" || request?.call === "guide");
		return request.files;
	};
	assert.deepEqual(files(picked), [notesId, "d-field"]);
	assert.deepEqual(withClass(view(run(picked, clicked(againUnder(picked))).workspace), "aim").map(texts), ["watershed-notes.pdf", "field-notes.pdf"]);
	assert.deepEqual(files(run(picked, { kind: "mode", mode: "guide" }).workspace), [notesId, "d-field"]);
	assert.equal(files(run(picked, aim).workspace), undefined, "with no file picked any more, all are searched");
	const aimAt = (id: string): Message => ({ kind: "aim", className: given.hydrology, id });
	assert.deepEqual(files(run(picked, aim, aimAt("d-field")).workspace), ["d-field"], "other files picked by the student are the ones searched");
	assert.deepEqual(files(run(picked, aim, aimAt(slidesId)).workspace), [slidesId]);
	const two = withNewFile(picked, { ...fieldNotes, id: "d-lab", filename: "rivers-lab.pdf" });
	assert.deepEqual(files(two), [notesId, "d-field", "d-lab"]);
	assert.deepEqual(files(run(two, aimAt("d-field")).workspace), [notesId, "d-field"], "with one of two added files picked, the other stays out");
	const without = (now: Workspace, id: string): Workspace => {
		assert.ok(now.classes?.shown === "classes");
		const classes = now.classes.classes.map((each) => ({ ...each, files: each.files.filter((file) => file.id !== id) }));
		return run(now, { kind: "classes", view: { ...now.classes, classes } }).workspace;
	};
	const both = run(ask(run(inHydrology, aim, aimAt(slidesId)).workspace, "Who?").workspace, { kind: "asked", view: given.answered(lateRefusal) }).workspace;
	assert.deepEqual(files(withNewFile(without(both, notesId))), [slidesId, "d-field"], "a file added in place of a deleted one joins the ones still picked");
	assert.deepEqual(files(withNewFile(without(both, notesId), { ...fieldNotes, filename: "watershed-notes.pdf" })), [slidesId, "d-field"], "also under the same name");
	assert.equal(files(withNewFile(without(without(both, notesId), slidesId))), undefined, "with every picked file deleted, all are searched");
	const renamed = run(picked, { kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: "week-1.pdf" } }).workspace;
	assert.deepEqual(files(renamed), [notesId, "d-field"], "a picked file with a new name is still the one picked");
	const twin = withNewFile(picked, { ...fieldNotes, id: "d-twin", filename: "watershed-notes.pdf" });
	const apart = run(twin, { kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: "week-1.pdf" } }).workspace;
	assert.deepEqual(files(apart), [notesId, "d-field", "d-twin"], "also when a file added since has its old name");
});

test("not answered: Ask again on a question that searched the whole class takes picked files off only when they leave out every file added since, and the box shows that", () => {
	const aim: Message = { kind: "aim", className: given.hydrology, id: notesId };
	const now = withNewFile(run(afterAnswers(lateRefusal), aim).workspace);
	assert.equal(withClass(view(now), "aim").length, 1);
	const asked = run(now, clicked(againUnder(now)));
	assert.deepEqual(asked.requests, [{ call: "ask", className: given.hydrology, question: given.refusal.question, conversation: 4 }]);
	assert.deepEqual(withClass(view(asked.workspace), "aim"), []);
	const inGuide = run(now, { kind: "mode", mode: "guide" }).workspace;
	assert.deepEqual(run(inGuide, clicked(againUnder(inGuide))).requests, [{ call: "guide", className: given.hydrology, question: given.refusal.question, move: "next", turns: [] }]);

	const files = (from: Workspace): string[] | undefined => {
		const [request] = run(from, clicked(againUnder(from))).requests;
		assert.ok(request?.call === "ask");
		return request.files;
	};
	const onlyNew = run(now, aim, { kind: "aim", className: given.hydrology, id: "d-field" }).workspace;
	assert.deepEqual(files(onlyNew), ["d-field"], "the student picked the new file and nothing else");
	const opening = reopen(listedHydrology, 1);
	const reopened = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [lateRefusal] } }, aim).workspace;
	assert.deepEqual(files(reopened), [notesId], "nothing was added, so the student's pick stands");
});

const chatOrder = (now: Workspace, className: string = given.hydrology): number[] =>
	withClass(view(now), "chat-row").flatMap(({ click }) => (click?.kind === "chat" && click.className === className ? [click.conversation] : []));
const chatAt = (number: number, lastAskedAt: string): ConversationSummary => ({ number, startedAt: "2026-12-01T09:00:00+00:00", questions: 1, firstQuestion: `Question ${String(number)}`, title: null, lastAskedAt });
const chatList = (className: string, ...conversations: ConversationSummary[]): ConversationsView => ({ shown: "conversations", className, conversations });

test("a class's chats stand with the one used last first, in the list and in Search: of two used in the same second the newer goes first, and one without a readable time last", () => {
	const used = chatList(given.hydrology, chatAt(1, "2026-12-20T10:00:00+00:00"), chatAt(2, "2026-12-18T10:00:00+00:00"), chatAt(3, "2026-12-18T10:00:00+00:00"), chatAt(4, "long ago"), chatAt(5, "2026-12-20T06:00:00-05:00"));
	const now = listed(inHydrology, given.hydrology, 1, used);
	assert.deepEqual(chatOrder(now), [5, 1, 3, 2, 4]);
	const found = paletteResults(run(now, { kind: "search", open: true }, { kind: "typed", query: "Question" }).workspace).flatMap(({ message }) => (message.kind === "chat" ? [message.conversation] : []));
	assert.deepEqual(found, [5, 1, 3, 2, 4]);
});

test("a chat goes first when a question is sent in it, not when the answer comes, so no row moves while the student is back in the list", () => {
	const open = run(inConversation1(), { kind: "clock", clock: { at: Date.parse("2026-12-15T00:00:00+00:00"), hour: 9 } }).workspace;
	assert.deepEqual(chatOrder(open), [3, 2, 1], "opening a chat is not using it");
	const asking = ask(open, "And in winter?").workspace;
	assert.deepEqual(chatOrder(asking), [1, 3, 2], "also when the page's clock is behind the other chats");

	const answered = run(asking, { kind: "asked", view: given.answered(given.grounded, 1) });
	assert.deepEqual(chatOrder(answered.workspace), [1, 3, 2]);
	const saved = summaries(given.hydrologyConversations).map((each) => (each.number === 1 ? { ...each, questions: 4, lastAskedAt: "2026-12-20T10:00:00+00:00" } : each));
	const relisted = listed(answered.workspace, given.hydrology, lastTicket(answered.requests), chatList(given.hydrology, ...saved));
	assert.deepEqual(chatOrder(relisted), [1, 3, 2]);
	assert.equal(relisted.lists[given.hydrology]?.view?.shown === "conversations" && relisted.lists[given.hydrology].view.conversations[0]?.lastAskedAt, "2026-12-20T10:00:00+00:00");

	const failed = run(asking, { kind: "asked", view: given.askProblem }).workspace;
	assert.deepEqual(chatOrder(failed), [1, 3, 2]);
	const ticket = failed.lists[given.hydrology]?.newest ?? 0;
	assert.deepEqual(chatOrder(listed(failed, given.hydrology, ticket, given.hydrologyConversations)), [1, 3, 2], "a list read again does not move it back while Fathom is open");
});

test("a new chat stands first from its first answer on, also when an older chat carries a date in the future", () => {
	const ahead = chatList(given.hydrology, chatAt(1, "2031-01-01T10:00:00+00:00"), chatAt(2, "2026-12-18T10:00:00+00:00"));
	const start = run(inHydrology, { kind: "clock", clock: { at: Date.parse("2026-12-20T10:00:00+00:00"), hour: 10 } }).workspace;
	const answered = run(ask(listed(start, given.hydrology, 1, ahead), "What is base flow?").workspace, { kind: "asked", view: given.answered(given.grounded, 3) });
	const saved = chatList(given.hydrology, ...summaries(ahead), chatAt(3, "2026-12-20T10:00:05+00:00"));
	assert.deepEqual(chatOrder(listed(answered.workspace, given.hydrology, lastTicket(answered.requests), saved)), [3, 1, 2]);
});

test("a new chat whose list comes late or fails does not go back on top of a chat that was asked in since", () => {
	const answered = run(ask(listedHydrology, "What is base flow?").workspace, { kind: "asked", view: given.answered(given.grounded, 4) });
	const refused = listed(answered.workspace, given.hydrology, lastTicket(answered.requests), { shown: "problem", message: "The chats could not be read." });
	const first = reopen(refused, 1);
	const open = run(first.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(first.requests), view: given.hydrologyConversation1 }).workspace;
	const asked = run(ask(open, "And in winter?").workspace, { kind: "asked", view: given.answered(given.grounded, 1) });
	const saved = [chatAt(4, "2026-12-20T10:00:00+00:00"), ...summaries(given.hydrologyConversations).map((each) => (each.number === 1 ? { ...each, lastAskedAt: "2026-12-20T10:05:00+00:00" } : each))];
	assert.deepEqual(chatOrder(listed(asked.workspace, given.hydrology, lastTicket(asked.requests), chatList(given.hydrology, ...saved))), [1, 4, 3, 2]);

	const back = run(answered.workspace, { kind: "chat", className: given.hydrology, conversation: 1 });
	const asking = ask(run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: given.hydrologyConversation1 }).workspace, "And in winter?").workspace;
	const late = chatList(given.hydrology, chatAt(4, "2026-12-20T10:00:00+00:00"), ...summaries(given.hydrologyConversations));
	assert.deepEqual(chatOrder(listed(asking, given.hydrology, lastTicket(answered.requests), late)), [1, 4, 3, 2], "the list comes while the next question is being answered");
});

test("the dates of a class's chats are read when its list comes, not again each time the window is drawn", (t: TestContext) => {
	const many = listed(inHydrology, given.hydrology, 1, chatList(given.hydrology, ...Array.from({ length: 200 }, (_, at) => chatAt(at + 1, new Date(1_780_000_000_000 + ((at * 37) % 200) * 1000).toISOString()))));
	const parse = t.mock.method(Date, "parse");
	assert.equal(chatOrder(many).length, 200);
	assert.equal(parse.mock.callCount(), 0);
});

test("renaming, moving and deleting a chat do not count as using it: it keeps its place by its last question, in the class it is moved to as well", () => {
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const renamed = run(listedHydrology, { kind: "rename-start", target: chat }, { kind: "rename", name: "Winter flow" }, { kind: "renamed-chat", className: given.hydrology, view: { shown: "renamed", name: "Winter flow" } }).workspace;
	assert.deepEqual(chatOrder(renamed), [3, 2, 1]);
	const removed = run(listedHydrology, { kind: "remove", target: chat }).workspace;
	assert.deepEqual(chatOrder(run(removed, { kind: "undo" }).workspace), [3, 2, 1]);

	const moved = run(listedHydrology, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 6 } });
	const ticket = moved.workspace.lists[given.cellBiology]?.newest ?? 0;
	const there = listed(moved.workspace, given.cellBiology, ticket, chatList(given.cellBiology, chatAt(5, "2026-12-16T10:00:00+00:00"), chatAt(6, "2026-12-14T19:20:00+00:00")));
	assert.deepEqual(chatOrder(there, given.cellBiology), [5, 6]);
});

test("a chat that was used after the last question of the class it comes to, or comes back to with Undo, stands before that class's chats", () => {
	const asked = run(ask(inConversation1(), "And in winter?").workspace, { kind: "asked", view: given.answered(given.grounded, 1) }).workspace;
	assert.deepEqual(chatOrder(asked), [1, 3, 2]);
	const later = new Date(Date.parse(summaries(asked.lists[given.hydrology]?.view ?? given.hydrologyConversations)[0]?.lastAskedAt ?? "") + 60_000).toISOString();
	for (const undoing of [false, true]) {
		const moved = run(asked, { kind: "moved", from: given.cellBiology, number: 5, undoing, view: { shown: "moved", className: given.hydrology, conversation: 4 } }).workspace;
		const there = (lastAskedAt: string): Workspace => listed(moved, given.hydrology, moved.lists[given.hydrology]?.newest ?? 0, chatList(given.hydrology, chatAt(4, lastAskedAt), ...summaries(given.hydrologyConversations)));
		assert.deepEqual(chatOrder(there(later)), [4, 1, 3, 2]);
		assert.deepEqual(chatOrder(there("2026-12-01T10:00:00+00:00")), [1, 3, 2, 4]);
	}
});

test("a chat whose question was stopped or failed, also when it was moved away and brought back with Undo, is still the one used last", () => {
	const open = run(inConversation1(), { kind: "clock", clock: { at: Date.parse("2026-12-20T10:00:00+00:00"), hour: 10 } }).workspace;
	const stopped = run(ask(open, "And in winter?").workspace, { kind: "stopAsk" }, cancelled).workspace;
	assert.equal(inBox(stopped), "And in winter?");
	const again = (now: Workspace): Workspace => listed(now, given.hydrology, now.lists[given.hydrology]?.newest ?? 0, given.hydrologyConversations);
	assert.deepEqual(chatOrder(again(stopped)), [1, 3, 2]);
	const failed = run(ask(open, "And in winter?").workspace, askFailed).workspace;
	const there = chatList(given.cellBiology, chatAt(5, "2026-12-16T10:00:00+00:00"), chatAt(6, "2026-12-14T19:20:00+00:00"));
	const withoutIt = chatList(given.hydrology, ...summaries(given.hydrologyConversations).filter((each) => each.number !== 1));
	const listedAll = (now: Workspace): Workspace =>
		listed(listed(now, given.hydrology, now.lists[given.hydrology]?.newest ?? 0, withoutIt), given.cellBiology, now.lists[given.cellBiology]?.newest ?? 0, there);
	for (const used of [stopped, failed]) {
		const away = run(used, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 6 } }).workspace;
		assert.deepEqual(chatOrder(listedAll(away), given.cellBiology), [6, 5], "it was used after the chats of the class it went to");
		for (const between of [away, listedAll(away)]) {
			const back = run(between, { kind: "moved", from: given.cellBiology, number: 6, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }).workspace;
			assert.deepEqual(chatOrder(again(back)), [1, 3, 2], between === away ? "before the lists came" : "after the lists came");
		}
	}
});

test("worked example (review): a hidden step or answer holds no control the keyboard can reach and none of its words, and showing one brings its words and source number", () => {
	const now = afterAnswers(given.solvedExample);
	const hidden = stepRows(now).filter((each) => each.attrs["class"] !== "track-step is-shown");
	assert.deepEqual(
		hidden.map((each) => texts(each)),
		["2Step 2, not shown yet", "3Step 3, not shown yet", "=Answer, not shown yet"],
	);
	assert.ok(hidden.every((each) => nodes(each, (node) => node.tag === "button").length === 0));
	const next = stepRows(run(now, { kind: "reveal", reply: 0 }).workspace)[1];
	assert.ok(next);
	assert.equal(cites(next).length, 1);
	assert.match(texts(next), /^2Multiply the storage by the rate/);
});

test("worked example: a bracketed number in a step's own words stays as written, and only its source number is a button", () => {
	const example: SavedReply["example"] = { kind: "example", problem: { text: "What does scores[1] give?", citations: [1] }, steps: [{ text: "Start scores[1] from zero.\n\nSo scores[1] is second.", citations: [1] }], answer: { text: "The second item.", citations: [1] } };
	const shown = view(afterAnswers({ ...given.solvedExample, example }));
	assert.equal(readable(only(withClass(shown, "worked-problem"))), "What does scores[1] give?1");
	const [step] = withClass(shown, "worked-step");
	assert.ok(step);
	assert.deepEqual(withClass(step, "text").map(readable), ["Start scores[1] from zero.", "So scores[1] is second.1"]);
	assert.equal(cites(step).length, 1);
});

test("worked example and practice problem: code and lists in a problem, a step or the answer are drawn as in an answer, and a source number follows on its own line where the words end in code or a list", () => {
	const steps = [
		{ text: "Add them:\n```python\ntotal = 12 + 8\n```\nThat is 20.", citations: [1] },
		{ text: "Divide:\n1. count them\n2. divide by 2", citations: [1] },
	];
	const problem = { text: "Two gauges read:\n- 12 mm upstream\n- 8 mm downstream", citations: [] };
	const answer = { text: "```\nmean = 10\n```", citations: [1] };
	const drawn = (node: Node | undefined): unknown[] => (node?.children ?? []).map((each) => (typeof each === "string" ? each : [each.tag, readable(each)]));
	for (const kind of ["example", "practice"] as const) {
		const now = run(afterAnswers({ ...given.solvedExample, example: { kind, problem, steps, answer } }), { kind: "reveal", reply: 0, all: true }).workspace;
		const shown = view(now);
		assert.deepEqual(drawn(only(withClass(shown, "worked-problem"))), [["p", "Two gauges read:"], ["ul", "12 mm upstream8 mm downstream"]], kind);
		const [add, divide, last] = withClass(shown, "worked-step");
		assert.deepEqual(drawn(add), [["p", "Add them:"], ["pre", "total = 12 + 8"], ["p", "That is 20.1"]], kind);
		assert.deepEqual(drawn(divide), [["p", "Divide:"], ["ol", "count themdivide by 2"], ["p", "1"]], kind);
		assert.deepEqual(drawn(last), [["span", "Answer: "], ["pre", "mean = 10"], ["p", "1"]], kind);
	}
});

test("worked example (review): a right answer unlocks the example it was checked for even when the student has moved to another chat before it came back", () => {
	const now = afterAnswers(given.solvedExample);
	const requested = run(now, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
	const elsewhere = run(requested, { kind: "fresh", className: given.hydrology }).workspace;
	const back = run(elsewhere, { kind: "checked", className: "Hydrology", conversation: 4, reply: 0, view: { shown: "checked", verdict: "correct", feedback: "" } }).workspace;
	const opening = run(back, { kind: "resume", conversation: 4 });
	const reopened = run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation: 4, replies: [given.solvedExample] } }).workspace;
	assert.deepEqual(marks(reopened), allShown);
});

const baseFlowStep: GuideHint = {
	shown: "hint",
	className: given.hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater reaching the channel [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater seeping in", "Last night's rain"],
};
const nextStep: GuideHint = { ...baseFlowStep, hint: "Now compare it with quick flow [1].", question: "Which one lasts through a dry week?", choices: ["Base flow", "Quick flow", "Neither"] };

const inGuideMode = run(inHydrology, { kind: "mode", mode: "guide" }).workspace;

function guideCard(now: Workspace): Node {
	return only(withClass(view(now), "guide-card"));
}

function choiceAt(now: Workspace, position: number): Node {
	const found = withClass(guideCard(now), "choice")[position];
	assert.ok(found, "the card has no such choice");
	return found;
}

function guideButtons(now: Workspace): string[] {
	return [...withClass(guideCard(now), "choice"), ...withClass(guideCard(now), "guide-act")].map(texts);
}

function started(): { workspace: Workspace; requests: Request[] } {
	return ask(inGuideMode, "What is base flow?");
}

test("Guide me (plan question 1): with Guide me chosen in the mode menu, the question box starts a guided session instead of an answer, and the card waits for the first hint", () => {
	const menu = run(inHydrology, clicked(only(withClass(view(inHydrology), "mode-button")))).workspace;
	const guideItem = withClass(only(withClass(view(menu), "menu")), "menu-item")[1];
	assert.ok(guideItem);
	const chosen = run(menu, clicked(guideItem)).workspace;
	assert.equal(texts(only(withClass(view(chosen), "mode-button"))), "Guide me");

	const step = ask(chosen, "What is base flow?");

	assert.deepEqual(step.requests, [{ call: "guide", className: given.hydrology, question: "What is base flow?", move: "next", turns: [] }]);
	assert.equal(guideCard(step.workspace).attrs["aria-label"], "Guide me");
	assert.equal(withClass(view(step.workspace), "pending").length, 0);
});

test("Guide me: a hint is cited to its page with a hover preview, one short question, and the choices as buttons, and Explain it to me waits until the student has tried", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const card = guideCard(shown);

	assert.equal(texts(only(withClass(card, "hint"))), "Reread what the notes say about groundwater reaching the channel1watershed-notes.pdf · page 3.");
	assert.deepEqual(cites(card).map(texts), ["1"]);
	assert.equal(texts(only(withClass(card, "guide-question"))), "Where does base flow come from?");
	assert.deepEqual(withClass(card, "choice").map(texts), ["AGroundwater seeping in", "BLast night's rain"]);
	assert.deepEqual(guideButtons(shown), ["AGroundwater seeping in", "BLast night's rain", "Give me a hint", "Stop guiding"]);
});

test("Guide me: a bracketed number in a hint's own words stays as written, beside the one that opens the source", () => {
	const hint = "Look at what scores[1] picks out [1].";
	const shown = run(started().workspace, { kind: "guided", view: { ...baseFlowStep, hint, plainBrackets: [0] } }).workspace;
	const line = only(withClass(guideCard(shown), "hint"));
	assert.equal(readable(line), "Look at what scores[1] picks out1.");
	assert.equal(cites(line).length, 1);
	const turns = run(shown, { kind: "anotherHint" }).requests.flatMap((each) => (each.call === "guide" ? each.turns : []));
	assert.deepEqual(turns.map((each) => each.hint), [hint]);
});

test("Guide me: picking a choice sends it as the student's try with every earlier step, and after a try Explain it to me asks the ordinary cited answer to the first question and ends the session", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const picked = run(shown, clicked(choiceAt(shown, 1)));

	assert.deepEqual(picked.requests, [
		{
			call: "guide",
			className: given.hydrology,
			question: "What is base flow?",
			move: "next",
			turns: [{ hint: baseFlowStep.hint, question: baseFlowStep.question, said: "Last night's rain" }],
		},
	]);

	const tried = run(picked.workspace, { kind: "guided", view: nextStep }).workspace;
	assert.deepEqual(guideButtons(tried), ["ABase flow", "BQuick flow", "CNeither", "Give me a hint", "Explain it to me", "Stop guiding"]);
	const past = only(withClass(guideCard(tried), "guide-past"));
	assert.deepEqual(withClass(guideCard(tried), "track-dot").map((dot) => [texts(dot), JSON.stringify(dot).includes('"svg"')]), [["1", false], ["2", false]], "Fathom does not know whether a try was right, so no step has a tick");
	assert.equal(texts(only(withClass(past, "guide-step"))), "Step 1 · Where does base flow come from?");
	assert.equal(texts(only(withClass(past, "guide-said"))), "Last night's rain");

	const third = run(tried, clicked(button(guideCard(tried), "Give me a hint")), { kind: "guided", view: baseFlowStep }).workspace;
	assert.deepEqual(run(third, clicked(choiceAt(third, 0))).requests.flatMap((request) => (request.call === "guide" ? request.turns : [])), [
		{ hint: baseFlowStep.hint, question: baseFlowStep.question, said: "Last night's rain" },
		{ hint: nextStep.hint, question: nextStep.question, said: null },
		{ hint: baseFlowStep.hint, question: baseFlowStep.question, said: "Groundwater seeping in" },
	]);

	const explained = run(tried, clicked(button(guideCard(tried), "Explain it to me")));
	assert.deepEqual(explained.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
	assert.equal(withClass(view(explained.workspace), "guide-card").length, 0);
});

test("Guide me inside a chat (the owner's yes): the typed question goes with the chat once, and the full question then stands above the hints and goes with every later step and with Explain it to me", () => {
	const inChat = run(afterAnswers(given.grounded), { kind: "mode", mode: "guide" }).workspace;
	const full = "How is base flow measured?";
	const askedIn = (step: { requests: Request[] }): unknown[] => step.requests.map((request) => (request.call === "guide" ? [request.question, request.turns.length, request.conversation] : request));

	const step = ask(inChat, "How is it measured?");
	assert.deepEqual(step.requests, [{ call: "guide", className: given.hydrology, question: "How is it measured?", move: "next", turns: [], conversation: 4 }]);
	assert.deepEqual(questions(view(step.workspace)), ["What is base flow?", "How is it measured?"]);

	const shown = run(step.workspace, { kind: "guided", view: { ...baseFlowStep, understoodAs: full } }).workspace;
	assert.deepEqual(questions(view(shown)), ["What is base flow?", full]);
	const hinted = run(shown, clicked(button(guideCard(shown), "Give me a hint")));
	assert.deepEqual(askedIn(hinted), [[full, 1, undefined]]);

	const second = run(hinted.workspace, { kind: "guided", view: nextStep }).workspace;
	const tried = run(second, clicked(choiceAt(second, 0)));
	assert.deepEqual(askedIn(tried), [[full, 2, undefined]]);
	const third = run(tried.workspace, { kind: "guided", view: baseFlowStep }).workspace;
	assert.deepEqual(questions(view(third)), ["What is base flow?", full]);

	const explained = run(third, clicked(button(guideCard(third), "Explain it to me")));
	assert.deepEqual(explained.requests, [{ call: "ask", className: given.hydrology, question: full, conversation: 4 }]);
	const stopped = run(third, clicked(button(guideCard(third), "Stop guiding"))).workspace;
	assert.deepEqual(questions(view(stopped)), ["What is base flow?"]);
});

test("Guide me inside a chat: the full question also stands above a step the files do not cover or that could not be checked, and a question that failed is sent with the chat again", () => {
	const inChat = run(afterAnswers(given.grounded), { kind: "mode", mode: "guide" }).workspace;
	const asked = ask(inChat, "How is it measured?").workspace;
	const base = { className: given.hydrology, notice: null, understoodAs: "How is base flow measured?" };
	const refused = run(asked, { kind: "guided", view: { ...base, shown: "refusal", gaps: ["measuring base flow"] } }).workspace;
	const unchecked = run(asked, { kind: "guided", view: { ...base, shown: "unchecked", reasons: ["the hint carries no citation label"] } }).workspace;
	assert.deepEqual([refused, unchecked].map((now) => questions(view(now)).at(-1)), [base.understoodAs, base.understoodAs]);

	const failed = run(asked, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.equal(texts(only(withClass(guideCard(failed), "failed"))), "Claude is busy.");
	assert.equal(questions(view(failed)).at(-1), "How is it measured?");
	assert.deepEqual(ask(failed, "How is it measured?").requests, [{ call: "guide", className: given.hydrology, question: "How is it measured?", move: "next", turns: [], conversation: 4 }]);
});

test("Guide me: sending the question that could not start it in Answer now or Worked example takes the failure off the screen, while a question the files did not cover stays", () => {
	const busy = run(started().workspace, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const refused = run(started().workspace, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	for (const mode of ["answer", "example"] as const) {
		const sent = (from: Workspace): Workspace => ask(run(from, { kind: "mode", mode }).workspace, "What is base flow?").workspace;
		assert.deepEqual(questions(view(sent(busy))), ["What is base flow?"], mode);
		assert.doesNotMatch(texts(view(sent(busy))), /Claude is busy/, mode);
		assert.equal(withClass(view(sent(refused)), "guide-card").length, 1, mode);
	}
});

test("Guide me: free text typed while a hint waits is the student's try, not a new question", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;

	const typed = ask(shown, "Is it water from underground?");

	assert.deepEqual(typed.requests.map((request) => (request.call === "guide" ? [request.move, request.turns.at(-1)?.said] : request.call)), [["next", "Is it water from underground?"]]);
});

test("Guide me (AS-15): finished steps are ticked two-line rows on the tracker, the current step is a numbered panel whose line trails off dashed, with the question as its top line and no Step label", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const tried = run(shown, clicked(choiceAt(shown, 0)), { kind: "guided", view: nextStep }).workspace;
	const steps = withClass(guideCard(tried), "track-step");

	assert.deepEqual(steps.map((each) => each.attrs["class"]), ["track-step is-done", "track-step is-current"]);
	assert.deepEqual(steps.map((each) => each.attrs["data-line"]), ["solid", "dashed"]);
	const [first, second] = steps;
	assert.ok(first && second);
	assert.equal(texts(only(withClass(first, "guide-step"))), "Step 1 · Where does base flow come from?");
	assert.equal(texts(only(withClass(first, "guide-said"))), "Groundwater seeping in");
	assert.equal(texts(only(withClass(second, "track-dot"))), "2");
	assert.equal(texts(only(withClass(second, "guide-question"))), "Which one lasts through a dry week?");
	assert.equal(withClass(second, "guide-panel").length, 1);
	assert.doesNotMatch(texts(second), /Step 2/);
});

test("Guide me (AS-15): the first step has no line above or solid segment, only the dashed trail after the current circle", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;

	assert.deepEqual(withClass(guideCard(shown), "track-step").map((each) => each.attrs["data-line"]), ["dashed"]);
});

test("Guide me (AS-15): the switch starts on Multiple choice, Free response swaps the rows for a typing box that sends its text as the try, and the pick stays for the next step, until Guide me ends", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const card = guideCard(shown);
	assert.deepEqual(withClass(card, "how").flatMap((group) => group.children).filter((each): each is Node => typeof each !== "string").map((each) => [each.attrs["aria-label"], each.attrs["aria-checked"]]), [
		["Multiple choice", "true"],
		["Free response", "false"],
	]);
	assert.equal(withClass(card, "guide-free").length, 0);

	const writing = run(shown, clicked(labelled(card, "Free response"))).workspace;
	assert.equal(withClass(guideCard(writing), "choice").length, 0);
	const form = only(withClass(guideCard(writing), "guide-free"));
	const sentTry = run(writing, sent(form, { answer: "  Is it water from underground?  " }));
	assert.deepEqual(sentTry.requests.map((request) => (request.call === "guide" ? [request.move, request.turns.at(-1)?.said] : request.call)), [["next", "Is it water from underground?"]]);

	const next = run(sentTry.workspace, { kind: "guided", view: nextStep }).workspace;
	assert.equal(withClass(guideCard(next), "guide-free").length, 1);
	assert.equal(withClass(guideCard(next), "choice").length, 0);

	const back = run(next, clicked(labelled(guideCard(next), "Multiple choice"))).workspace;
	assert.equal(withClass(guideCard(back), "choice").length, 3);
	const writingAgain = run(back, { kind: "guideHow", how: "write" }).workspace;
	const restarted = run(ask(run(writingAgain, { kind: "stopGuide" }).workspace, "What is base flow?").workspace, { kind: "guided", view: baseFlowStep }).workspace;
	assert.equal(withClass(guideCard(restarted), "guide-free").length, 0);
});

test("Guide me (AS-15): a step the student asked a hint for, instead of answering, is listed as Asked for a hint", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const hinted = run(shown, clicked(button(guideCard(shown), "Give me a hint")), { kind: "guided", view: nextStep }).workspace;

	assert.equal(texts(only(withClass(guideCard(hinted), "guide-said"))), "Asked for a hint");
});

test("Guide me (AS-15): the answer box's send arrow is marked ready only while there is text to send, and sending clears the box", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const writing = run(shown, { kind: "guideHow", how: "write" }).workspace;
	const arrow = (now: Workspace): Node => only(withClass(guideCard(now), "guide-send"));
	assert.equal(arrow(writing).attrs["data-ready"], undefined);

	const typed = run(writing, { kind: "guideTyped", text: "It seeps up" }).workspace;
	assert.equal(arrow(typed).attrs["data-ready"], "");
	assert.equal(texts(only(withClass(guideCard(typed), "guide-free").flatMap((form) => nodes(form, (each) => each.tag === "textarea")))), "It seeps up");

	assert.equal(arrow(run(typed, { kind: "guideTyped", text: "   " }).workspace).attrs["data-ready"], undefined);
	assert.equal(arrow(run(typed, { kind: "guideTyped", text: "" }).workspace).attrs["data-ready"], undefined);

	const sentTry = run(typed, { kind: "say", text: "It seeps up" }).workspace;
	const next = run(sentTry, { kind: "guided", view: nextStep }, { kind: "guideHow", how: "write" }).workspace;
	assert.equal(arrow(next).attrs["data-ready"], undefined);
	assert.equal(guideHere(next, given.hydrology)?.typed, "");
});

test("Guide me (AS-15): when sending a typed answer fails, the box keeps what the student typed and the arrow is ready to send it again", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const typed = run(shown, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "It seeps up" }).workspace;
	const failed = run(typed, { kind: "say", text: "It seeps up" }, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const arrow = only(withClass(guideCard(failed), "guide-send"));

	assert.equal(arrow.attrs["data-ready"], "");
	assert.equal(texts(only(nodes(guideCard(failed), (each) => each.tag === "textarea"))), "It seeps up");
});

test("Guide me: a try typed in the message box is back in that box when the step fails, unless new words were typed there, while a clicked choice and a free response are not put in it", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const writing = run(shown, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "It seeps up" }).workspace;
	const typed = ask(shown, "Water from underground").workspace;
	for (const view of [{ shown: "problem", message: "Claude is busy." }, { shown: "stopped", message: "Fathom stopped working." }] as const) {
		const left = (from: Workspace): string => inBox(run(from, { kind: "guided", view }).workspace);
		assert.equal(inBox(typed), "");
		assert.equal(left(typed), "Water from underground", view.shown);
		assert.equal(left(run(typed, { kind: "draft", question: "Or rain" }).workspace), "Or rain", view.shown);
		assert.equal(left(run(typed, { kind: "pick", className: given.cellBiology }).workspace), "", view.shown);
		assert.equal(left(run(shown, clicked(choiceAt(shown, 0))).workspace), "", view.shown);
		assert.equal(left(run(writing, sent(only(withClass(guideCard(writing), "guide-free")), { answer: "It seeps up" })).workspace), "", view.shown);
		assert.equal(left(run(shown, { kind: "anotherHint" }).workspace), "", view.shown);
	}
	const failed = run(typed, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const again = ask(failed, inBox(failed));
	assert.deepEqual(again.requests.flatMap((each) => (each.call === "guide" ? each.turns.map((turn) => turn.said) : [])), ["Water from underground"]);
	assert.equal(inBox(run(again.workspace, { kind: "guided", view: nextStep }).workspace), "");
	assert.equal(inBox(run(failed, clicked(choiceAt(failed, 0)), { kind: "draft", question: "" }, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace), "", "a choice clicked after a typed try");
});

test("Guide me: a try typed in the message box that cannot go back there, because another class is open or new words are typed, is in the card's own field", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const typed = ask(shown, "Water from underground").workspace;
	const onCard = (now: Workspace): string => texts(only(nodes(guideCard(now), (each) => each.tag === "textarea")));
	const unchecked: Message = { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] } };
	for (const failure of [{ kind: "guided", view: { shown: "problem", message: "Claude is busy." } }, unchecked] satisfies Message[]) {
		const back = run(typed, { kind: "pick", className: given.cellBiology }, failure, { kind: "pick", className: given.hydrology }).workspace;
		assert.deepEqual([inBox(back), onCard(back)], ["", "Water from underground"]);
		const both = run(typed, { kind: "draft", question: "Or rain" }, failure).workspace;
		assert.deepEqual([inBox(both), onCard(both)], ["Or rain", "Water from underground"]);
		assert.equal(guideHere(run(typed, failure).workspace, given.hydrology)?.typed, "");
	}
	const written = run(shown, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "It seeps up" }).workspace;
	assert.equal(onCard(run(ask(written, "Or rain").workspace, { kind: "draft", question: "Snow" }, unchecked).workspace), "It seeps up");
});

test("Guide me: when the next step could not be checked, the card says so and keeps the step the student was on, where they can try again, ask for a hint or have it explained", () => {
	const unchecked: Message = { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: ["the hint carries no citation label"] } };
	const words = "The next step could not be checked against your pages, so it is not shown. You can try this one again.";
	const failure = (now: Workspace): string[] => withClass(guideCard(now), "failed").map(texts);
	const first = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;

	const kept = run(first, clicked(choiceAt(first, 1)), unchecked).workspace;
	assert.deepEqual(failure(kept), [words]);
	assert.equal(texts(only(withClass(guideCard(kept), "guide-question"))), baseFlowStep.question);
	assert.deepEqual(withClass(guideCard(kept), "guide-past"), []);
	assert.deepEqual(guideButtons(kept), ["AGroundwater seeping in", "BLast night's rain", "Give me a hint", "Explain it to me", "Stop guiding"]);
	assert.equal(inBox(kept), "");

	const again = run(kept, clicked(choiceAt(kept, 0)));
	assert.deepEqual(again.requests.flatMap((each) => (each.call === "guide" ? each.turns.map((turn) => turn.said) : [])), ["Groundwater seeping in"]);
	assert.deepEqual(failure(again.workspace), []);
	const second = run(again.workspace, { kind: "guided", view: nextStep }).workspace;
	assert.deepEqual(failure(second), []);
	assert.deepEqual(withClass(guideCard(second), "guide-said").map(texts), ["Groundwater seeping in"]);
	assert.deepEqual(run(kept, clicked(button(guideCard(kept), "Give me a hint"))).requests.flatMap((each) => (each.call === "guide" ? [[each.move, each.turns.map((turn) => turn.said)]] : [])), [["hint", [null]]]);
	assert.deepEqual(run(kept, clicked(button(guideCard(kept), "Explain it to me"))).requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);

	const hinted = run(first, clicked(button(guideCard(first), "Give me a hint")), unchecked).workspace;
	assert.deepEqual(failure(hinted), [words]);
	assert.deepEqual(guideButtons(hinted), ["AGroundwater seeping in", "BLast night's rain", "Give me a hint", "Stop guiding"]);

	const typed = run(ask(first, "Water from underground").workspace, unchecked).workspace;
	assert.equal(inBox(typed), "Water from underground");
	const writing = run(first, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "It seeps up" }, { kind: "say", text: "It seeps up" }, unchecked).workspace;
	assert.equal(texts(only(nodes(guideCard(writing), (each) => each.tag === "textarea"))), "It seeps up");
});

test("Guide me: a first step that could not be checked, and a later one the files do not cover, still end the guide", () => {
	const base = { className: given.hydrology, notice: null };
	const unchecked = run(started().workspace, { kind: "guided", view: { ...base, shown: "unchecked", reasons: ["the hint carries no citation label"] } }).workspace;
	assert.match(texts(guideCard(unchecked)), /This step could not be checked against your pages, so it is not shown\..*the hint carries no citation label/);
	assert.deepEqual(guideButtons(unchecked), ["Stop guiding"]);
	const first = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const refused = run(first, clicked(choiceAt(first, 0)), { kind: "guided", view: { ...base, shown: "refusal", gaps: ["volcanoes"] } }).workspace;
	assert.deepEqual(guideButtons(refused), ["Stop guiding"]);
});

const notCoveredGuide: Message = { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } };
const waysOn = (now: Workspace): string[] => nodes(guideCard(now), (each) => each.tag === "button" && each.attrs["class"] !== "source-line" && cites(each).length === 0).map((each) => `${texts(each)}${each.attrs["disabled"] === "" ? ", off" : ""}`);

test("Guide me (issue 846): a guide the files do not cover offers Add files that cover it, whose import shows on its card, and then Ask again, which starts it again in all the files the box shows", () => {
	const refused = run(started().workspace, notCoveredGuide, { kind: "mode", mode: "answer" }).workspace;
	assert.deepEqual(waysOn(refused), ["Add files that cover it", "Stop guiding"], "the same files would be searched, so neither Ask again nor Answer now");
	const picking = run(refused, clicked(button(guideCard(refused), "Add files that cover it")));
	assert.deepEqual(picking.requests, [{ call: "chooseFiles" }]);
	assert.match(texts(guideCard(picking.workspace)), /Choose PDF or PowerPoint files to add/);
	assert.deepEqual(waysOn(picking.workspace), ["Add files that cover it, off", "Stop guiding"]);
	const importing = run(picking.workspace, { kind: "chose", paths: ["/Users/student/field-notes.pdf"] }).workspace;
	assert.equal(importing.tab, "ask");
	assert.match(texts(guideCard(importing)), /Adding files: 0 of 1 read…Stop adding/);

	const added = withNewFile(refused);
	assert.deepEqual(waysOn(added), ["Ask again", "Add files that cover it", "Stop guiding"]);
	assert.match(texts(guideCard(added)), /Nothing in the files Fathom searched covers this question/);
	const again = run(added, clicked(button(guideCard(added), "Ask again")));
	assert.deepEqual(again.requests, [{ call: "guide", className: given.hydrology, question: "What is base flow?", move: "next", turns: [] }]);
	assert.equal(withClass(view(again.workspace), "guide-card").length, 1);
	assert.deepEqual(waysOn(run(again.workspace, notCoveredGuide).workspace), ["Add files that cover it", "Stop guiding"], "the new file was searched this time");
});

test("files refused under a guide's card or a refusal need no notice, and cancelling the picker keeps their list there, also when the chat was saved meanwhile", () => {
	const file = "/Users/student/broken.pdf";
	const ends: Message[] = [
		{ kind: "progress", progress: { batch: 1, step: "finished", file, imported: false, message: "It cannot be opened.", length: null } },
		{ kind: "imported", view: { shown: "done", className: given.hydrology, files: [{ file, imported: false, message: "It cannot be opened." }], stopped: false } },
	];
	const refused = run(started().workspace, notCoveredGuide).workspace;
	const onCard = run(refused, clicked(button(guideCard(refused), "Add files that cover it")), { kind: "chose", paths: [file] }, ...ends).workspace;
	assert.equal(onCard.toast, undefined);
	const cancelled = run(onCard, clicked(button(guideCard(onCard), "Add files that cover it")), { kind: "chose", paths: [] }).workspace;
	assert.match(texts(guideCard(cancelled)), /0 of 1 file added\./);

	const cover: Message = { kind: "addHere", reply: 0, question: given.refusal.question };
	const unsaved = run(inHydrology, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, reply: given.refusal, message: "Not saved." } }).workspace;
	const saved = run(unsaved, cover, { kind: "chose", paths: [file] }, ...ends, cover, { kind: "asked", view: given.answered(given.grounded) }, { kind: "chose", paths: [] }).workspace;
	assert.match(texts(only(withClass(view(saved), "replies"))), /0 of 1 file added\./);
});

test("Guide me (issue 846): Ask again while more files are being added keeps the import and its Stop adding on the guide's card", () => {
	const added = withNewFile(run(started().workspace, notCoveredGuide).workspace);
	const adding = run(added, clicked(button(guideCard(added), "Add files that cover it")), { kind: "chose", paths: ["/Users/student/lakes.pdf"] }).workspace;
	const again = run(adding, clicked(button(guideCard(adding), "Ask again"))).workspace;
	assert.match(texts(guideCard(again)), /Adding files: 0 of 1 read…Stop adding/, "also while the first step is written");
	assert.match(texts(guideCard(run(again, notCoveredGuide).workspace)), /Adding files: 0 of 1 read…Stop adding/);
	assert.match(texts(guideCard(run(again, { kind: "guided", view: baseFlowStep }).workspace)), /Adding files: 0 of 1 read…Stop adding/);
});

test("Guide me: files that wait behind others, or are still being chosen, stay on the guide's card when it is asked again, and Add files that cover it is off only while files are chosen", () => {
	const behind = dropping(inHydrology, given.cellBiology, "/a/cells.pdf").workspace;
	const guided = withNewFile(run(pick(behind, given.hydrology).workspace, { kind: "mode", mode: "guide" }, { kind: "send", question: "What is base flow?" }, notCoveredGuide).workspace);
	const picking = run(guided, clicked(button(guideCard(guided), "Add files that cover it"))).workspace;
	const picked: Message = { kind: "chose", paths: ["/a/lakes.pdf"] };
	const waiting = run(picking, picked).workspace;
	assert.match(texts(guideCard(waiting)), /Waiting for other files to be added first/);
	assert.ok(waysOn(waiting).includes("Add files that cover it"), "off while files are only read");
	const askedAgain = (now: Workspace): Workspace => run(now, clicked(button(guideCard(now), "Ask again"))).workspace;
	assert.match(texts(guideCard(askedAgain(waiting))), /Waiting for other files to be added first/);
	const chooses = askedAgain(picking);
	assert.match(texts(guideCard(chooses)), /Choose PDF or PowerPoint files to add/);
	assert.match(texts(guideCard(run(chooses, picked).workspace)), /Waiting for other files to be added first/);
});

test("Guide me: a Stop of files added on a guide's card says how it ended in a notice once that card is gone, and on the card while it is there", () => {
	const refused = run(started().workspace, notCoveredGuide).workspace;
	const paths = ["/a/lakes.pdf"];
	const adding = run(refused, clicked(button(guideCard(refused), "Add files that cover it")), { kind: "chose", paths }).workspace;
	const stop = [{ kind: "stop" }, endOf(given.hydrology, paths, true)] satisfies Message[];
	const onCard = run(adding, ...stop).workspace;
	assert.deepEqual(toastWords(onCard), []);
	assert.match(texts(guideCard(onCard)), /Stopped\. 0 of 1 file added\./);
	const gone = run(adding, clicked(button(guideCard(adding), "Stop guiding"))).workspace;
	assert.equal(withClass(view(gone), "guide-card").length, 0);
	assert.deepEqual(toastWords(run(gone, ...stop).workspace), ["Stopped. No files were added."]);

	const more = withNewFile(adding);
	const unchecked = run(more, clicked(button(guideCard(more), "Ask again")), { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] } }).workspace;
	assert.doesNotMatch(texts(guideCard(unchecked)), /Adding files/);
	assert.deepEqual(toastWords(run(unchecked, ...stop).workspace), ["Stopped. No files were added."], "the card of a step that could not be checked does not show the files");
});

test("Guide me (issue 846): Ask again once the files are added leaves the line that they were added with the guide that ended", () => {
	const refused = run(started().workspace, notCoveredGuide).workspace;
	const file = "/Users/student/field-notes.pdf";
	const ended = { file, imported: true, message: "Added field-notes.pdf (6 pages)." };
	const adding = run(refused, clicked(button(guideCard(refused), "Add files that cover it")), { kind: "chose", paths: [file] }).workspace;
	const done = withNewFile(run(adding, { kind: "progress", progress: { batch: adding.batch, step: "finished", length: "6 pages", ...ended } }, { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [ended] } }).workspace);
	assert.match(texts(guideCard(done)), /1 of 1 file added\./);
	const again = run(done, clicked(button(guideCard(done), "Ask again"))).workspace;
	assert.doesNotMatch(texts(guideCard(again)), /file added/, "while the first step is written");
	assert.doesNotMatch(texts(guideCard(run(again, notCoveredGuide).workspace)), /file added/);
});

test("Guide me (issue 846): a guide on picked files that was not covered takes the files added since along when asked again", () => {
	const picked = run(inGuideMode, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const refused = run(ask(picked, "What is base flow?").workspace, notCoveredGuide).workspace;
	const added = withNewFile(refused);
	const again = run(added, clicked(button(guideCard(added), "Ask again")));
	assert.deepEqual(again.requests.flatMap((each) => (each.call === "guide" ? [each.files] : [])), [[notesId, "d-field"]]);
});

test("Guide me (issue 846): a guide that ends after a step also offers Answer now, on the files it was on, unless its answer is already above, and not once those files are gone", () => {
	const ended = (from: Workspace): Workspace => {
		const first = run(from, { kind: "guided", view: baseFlowStep }).workspace;
		return run(first, clicked(choiceAt(first, 0)), notCoveredGuide, { kind: "mode", mode: "guide" }).workspace;
	};
	const refused = ended(started().workspace);
	assert.deepEqual(waysOn(refused), ["Answer now", "Add files that cover it", "Stop guiding"]);
	const answering = run(refused, clicked(button(guideCard(refused), "Answer now")));
	assert.deepEqual(answering.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
	assert.equal(withClass(view(answering.workspace), "guide-card").length, 0);
	assert.equal(answering.workspace.mode, "guide", "the mode chosen for the next question stays");

	const onPicked = ended(run(inGuideMode, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "guideStart", question: "What is base flow?" }).workspace);
	assert.deepEqual(run(onPicked, clicked(button(guideCard(onPicked), "Answer now"))).requests.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId]]);
	assert.ok(onPicked.classes?.shown === "classes");
	const classes = onPicked.classes.classes.map((each) => ({ ...each, files: each.files.filter(({ id }) => id !== notesId) }));
	const gone = run(onPicked, { kind: "classes", view: { ...onPicked.classes, classes } }).workspace;
	assert.ok(waysOn(gone).includes("Answer now, off"));
	assert.match(texts(guideCard(onPicked)), /Answer now may still answer it\./);
	assert.doesNotMatch(texts(guideCard(gone)), /Answer now may/);

	const midway = withNewFile(run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace);
	const later = run(midway, clicked(choiceAt(midway, 0)), notCoveredGuide).workspace;
	assert.equal(waysOn(later).includes("Ask again"), false, "a file added before the last step was searched for it");

	const fromAnswer = ended(run(afterAnswers(given.grounded), { kind: "guideStart", question: given.grounded.question, fromAnswer: true }).workspace);
	assert.deepEqual(waysOn(fromAnswer), ["Add files that cover it", "Stop guiding"]);
});

test("Guide me (issue 846): a first step that could not be checked can be asked again at once, as a guide and with the chat it was asked in", () => {
	const inChat = run(afterAnswers(given.grounded), { kind: "mode", mode: "guide" }).workspace;
	const flagged = (understoodAs?: string): Workspace =>
		run(ask(inChat, "How is it measured?").workspace, { kind: "guided", view: { className: given.hydrology, notice: null, shown: "unchecked", reasons: ["the hint carries no citation label"], ...(understoodAs === undefined ? {} : { understoodAs }) } }, { kind: "mode", mode: "answer" }).workspace;
	const unchecked = flagged();
	assert.deepEqual(waysOn(unchecked), ["Ask again", "Stop guiding"]);
	const again = (now: Workspace): Request[] => run(now, clicked(button(guideCard(now), "Ask again"))).requests;
	const guide = { call: "guide", className: given.hydrology, move: "next", turns: [] };
	assert.deepEqual(again(unchecked), [{ ...guide, question: "How is it measured?", conversation: 4 }]);
	assert.deepEqual(again(flagged("How is base flow measured?")), [{ ...guide, question: "How is base flow measured?" }], "the full question needs no chat");
	const waiting = run(unchecked, clicked(button(guideCard(unchecked), "Ask again"))).workspace;
	assert.deepEqual(waysOn(waiting), ["Stop guiding, off"]);
});

test("Guide me (AS-15): the answer box's send arrow is disabled and never ready while a step is loading", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const typed = run(shown, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "x" }).workspace;
	const loading = run(typed, { kind: "say", text: "x" }).workspace;
	const waiting = run(loading, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "more" }).workspace;
	const arrow = only(withClass(guideCard(waiting), "guide-send"));

	assert.equal(arrow.attrs["disabled"], "");
	assert.equal(arrow.attrs["data-ready"], undefined);
});

test("Guide me (AS-15): an empty free response sends nothing", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const writing = run(shown, { kind: "guideHow", how: "write" });

	assert.deepEqual(run(writing.workspace, sent(only(withClass(guideCard(writing.workspace), "guide-free")), { answer: "   " })).requests.map((each) => each.call), ["hold"], "only the notice's clock");
});

test("Guide me through this: under every answer it starts a guided session on that answer's question", () => {
	const answered = afterAnswers(given.grounded);
	const guideButton = labelled(view(answered), "Guide me through this");

	assert.deepEqual(run(answered, clicked(guideButton)).requests, [{ call: "guide", className: given.hydrology, question: "What is base flow?", move: "next", turns: [] }]);
});

test("Guide me through this: a partly answered reply hides how the question was understood, yet the guided session starts on that reading", () => {
	const answered = afterAnswers(given.partial);
	assert.ok(given.partial.understoodAs !== null);
	assert.doesNotMatch(texts(view(answered)), /Understood as/);
	const started = run(answered, clicked(labelled(view(answered), "Guide me through this")));
	assert.deepEqual(started.requests.map((request) => (request.call === "guide" ? request.question : request.call)), [given.partial.understoodAs]);
});

test("Guide me through this: once the student has tried, Explain it to me ends the session and leaves the answer already shown, with no second ask", () => {
	const answered = afterAnswers(given.grounded);
	const begun = run(answered, clicked(labelled(view(answered), "Guide me through this")), { kind: "guided", view: baseFlowStep }).workspace;
	const tried = run(begun, clicked(choiceAt(begun, 0)), { kind: "guided", view: nextStep }).workspace;

	const explained = run(tried, clicked(button(guideCard(tried), "Explain it to me")));

	assert.deepEqual(explained.requests, []);
	assert.equal(withClass(view(explained.workspace), "guide-card").length, 0);
	assert.equal(withClass(view(explained.workspace), "answer").length, withClass(view(answered), "answer").length);
});

test("Guide me: Stop guiding is not offered while a step is loading, and a stop that arrives then changes nothing", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const loading = run(shown, clicked(choiceAt(shown, 0))).workspace;

	assert.equal(button(guideCard(loading), "Stop guiding").attrs["disabled"], "");
	assert.equal(run(loading, { kind: "stopGuide" }).workspace, loading);
	const arrived = run(loading, { kind: "guided", view: nextStep }).workspace;
	assert.equal(withClass(view(arrived), "guide-card").length, 1);
});

test("Guide me: Stop guiding stays available while another class is waiting on an answer, as it was before the redesign, but the choices wait", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const elsewhere: Workspace = { ...shown, asking: { className: given.cellBiology, question: "What is a cell wall?", stage: { stage: "searching" }, late: false } };

	assert.equal(button(guideCard(elsewhere), "Stop guiding").attrs["disabled"], undefined);
	assert.equal(withClass(guideCard(elsewhere), "choice").every((each) => each.attrs["disabled"] === ""), true);
});

test("Guide me: the waiting line says a hint is being written or checked, not an answer", () => {
	const writing = run(started().workspace, { kind: "stage", stage: { stage: "writing" } }).workspace;
	assert.match(texts(guideCard(writing)), /Writing a hint…/);
	const checking = run(started().workspace, { kind: "stage", stage: { stage: "checking", citations: 1 } }).workspace;
	assert.match(texts(guideCard(checking)), /Checking the hint…/);
});

test("Guide me: a question put to the palette is an ordinary ask in a new chat that leaves the guide in its own, while the composer keeps sending tries", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;

	const palette = run(shown, { kind: "askIn", className: given.hydrology, question: "What is a watershed?" });

	assert.deepEqual(palette.requests, [{ call: "ask", className: given.hydrology, question: "What is a watershed?", conversation: null }]);
	assert.equal(withClass(view(palette.workspace), "guide-card").length, 0);
});

const draftRows = (now: Workspace): unknown[] => withClass(view(now), "draft-row").map((row) => [texts(row), row.attrs["aria-current"]]);

const guidedRow = (now: Workspace, question = "What is base flow?"): Node => {
	const name = `Chat: ${question}, Guide me, not finished`;
	return only(nodes(view(now), (each) => [name, `${name}, new step`].includes(String(each.attrs["aria-label"]))));
};

const guidesKept = (now: Workspace): { className: string; conversation: number | null; words: string[] }[] =>
	fromKept(draftsToKeep(now)).guides.map(({ className, conversation, typed, box }) => ({ className, conversation, words: [typed, box] }));

const twoSteps = (from: Workspace): Workspace => {
	const first = run(from, { kind: "guided", view: baseFlowStep }).workspace;
	return run(first, clicked(choiceAt(first, 0)), { kind: "guided", view: nextStep }).workspace;
};

function shownAgain(opening: { workspace: Workspace; requests: Request[] }, conversation: number): Workspace {
	return run(opening.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.hydrology, conversation, replies: [given.grounded] } }).workspace;
}

test("Guide me kept (issue 690): a guide in a new chat has a row in the class's list after New chat, another chat, another class or Home, and opening it brings back its steps, tries and picked files", () => {
	const guiding = twoSteps(ask(run(listedHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "guide" }).workspace, "What is base flow?").workspace);
	const ways: Record<string, Message[]> = {
		"New chat": [{ kind: "fresh" }],
		"another chat": [{ kind: "chat", className: given.hydrology, conversation: 1 }],
		"New chat, then another class": [{ kind: "fresh" }, { kind: "pick", className: given.cellBiology }],
		"New chat, then Home": [{ kind: "fresh" }, { kind: "home" }],
	};
	for (const [way, messages] of Object.entries(ways)) {
		const away = run(guiding, ...messages).workspace;
		assert.deepEqual(withClass(view(away), "guide-card"), [], way);
		const row = guidedRow(away);
		assert.equal(texts(row), "What is base flow?Guide me", way);
		const back = run(away, clicked(row)).workspace;
		assert.equal(texts(guideCard(back)), texts(guideCard(guiding)), way);
		assert.deepEqual(withClass(view(back), "aim").map(texts), ["watershed-notes.pdf"], way);
		assert.deepEqual(withClass(view(back), "guiding"), [], `${way}: the guide on screen needs no mark`);
		assert.deepEqual(draftRows(back), [["What is base flow?", "page"]], way);
		const next = run(back, { kind: "send", question: "Base flow" }).requests.find((each) => each.call === "guide");
		assert.deepEqual(next?.turns.map(({ said }) => said), ["Groundwater seeping in", "Base flow"], way);
		assert.deepEqual(next.files, [notesId], way);
	}
});

test("Guide me kept (issue 690): a guide in a saved chat marks that chat's row, and is there again once the chat has loaded", () => {
	const guiding = twoSteps(run(inConversation1(), { kind: "guideStart", question: "What is recharge?" }).workspace);
	const away = run(guiding, { kind: "chat", className: given.hydrology, conversation: 2 }).workspace;
	assert.deepEqual(withClass(view(away), "guiding").length, 1);
	assert.match(texts(past(view(away), 1)), /Guide me$/);
	assert.match(past(view(away), 1).attrs["aria-label"] ?? "", /, Guide me, not finished$/);
	const opening = reopen(away, 1);
	assert.deepEqual(withClass(view(opening.workspace), "guide-card"), [], "not before its chat is there");
	assert.equal(texts(guideCard(shownAgain(opening, 1))), texts(guideCard(guiding)));
	const stopped = run(shownAgain(opening, 1), { kind: "stopGuide" }).workspace;
	assert.deepEqual(withClass(view(stopped), "guiding"), []);
});

test("Guide me kept (issue 690): a step that is still being written can be left, goes to its own guide and nowhere else, and is there on the way back", () => {
	const loading = started().workspace;
	const away = run(loading, clicked(labelled(view(loading), "New chat in Hydrology"))).workspace;
	assert.equal(withClass(view(away), "begin").length, 1, "the new chat is empty");
	assert.deepEqual(withClass(view(away), "waiting"), []);
	assert.deepEqual(unanswered(away), unanswered(loading), "closing Fathom now still brings the question back");
	const arrived = run(away, { kind: "guided", view: baseFlowStep }).workspace;
	assert.deepEqual(withClass(view(arrived), "guide-card"), []);
	assert.equal(withClass(view(arrived), "begin").length, 1);
	assert.match(texts(guideCard(run(arrived, clicked(guidedRow(arrived))).workspace)), /Where does base flow come from\?/);

	const inSaved = run(inConversation1(), { kind: "guideStart", question: "What is recharge?" }).workspace;
	const elsewhere = run(inSaved, { kind: "chat", className: given.hydrology, conversation: 2 }).workspace;
	assert.equal(unanswered(elsewhere)?.conversation, 1);
	const refused = run(elsewhere, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["recharge"] } }).workspace;
	assert.doesNotMatch(past(view(refused), 1).attrs["aria-label"] ?? "", /Guide me/, "it is no longer under way");
	const seen = shownAgain(reopen(refused, 1), 1);
	assert.match(texts(guideCard(seen)), /nothing to guide you through/);
	assert.deepEqual(withClass(view(run(seen, { kind: "fresh" }).workspace), "guiding"), [], "a guide that ended and was seen goes when its chat is left");
});

test("Guide me kept (issue 690): a step that fails while another chat is open says so in a notice, and the try or the question waits in its own chat, not in the message box", () => {
	const words = ["Your question in Hydrology was not answered. Go back to it to try again."];
	const failure: Message = { kind: "guided", view: { shown: "problem", message: "Claude is busy." } };
	const notice = (now: Workspace): string[] => withClass(view(now), "toast-text").map(texts);
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;

	const triedAway = run(shown, { kind: "send", question: "From the ground" }, { kind: "fresh" }, failure).workspace;
	assert.deepEqual(notice(triedAway), words);
	assert.equal(inBox(triedAway), "");
	assert.deepEqual(guidesKept(triedAway), [{ className: given.hydrology, conversation: null, words: ["From the ground", ""] }]);
	const back = run(triedAway, clicked(guidedRow(triedAway))).workspace;
	assert.match(texts(guideCard(back)), /Claude is busy\./);
	assert.equal(texts(only(nodes(guideCard(back), (each) => each.tag === "textarea"))), "From the ground");

	for (const from of [started().workspace, run(inConversation1(), { kind: "guideStart", question: "What is base flow?", followUp: true }).workspace]) {
		const away: Workspace = run(from, { kind: "fresh" }, failure).workspace;
		assert.deepEqual(notice(away), words);
		assert.equal(inBox(away), "");
		assert.deepEqual(withClass(view(away), "failed-acts"), []);
		const { conversation, newChat } = away.failedAsks[0] ?? assert.fail("the failed question is gone");
		const open = conversation === null ? run(away, { kind: "unsaved-chat", className: given.hydrology, newChat: newChat ?? 0 }).workspace : shownAgain(reopen(away, conversation), conversation);
		assert.equal(withClass(view(open), "failed-acts").length, 1);
		assert.equal(run(open, { kind: "askAgain" }).requests.filter((each) => each.call === "guide").length, 1);
	}
});

test("Guide me kept (issue 690): each chat has its own guide, and nothing pressed in a chat throws its guide away without Stop guiding", () => {
	const words = ["You are being guided in this chat. Press Stop guiding first, or start a new chat."];
	const guiding = twoSteps(run(afterAnswers(given.grounded), { kind: "guideStart", question: "What is recharge?" }).workspace);
	for (const message of [
		{ kind: "guideStart", question: "What is base flow?", fromAnswer: true },
		{ kind: "reask", question: "What is base flow?", understoodAs: null },
	] satisfies Message[]) {
		const kept = run(guiding, message);
		assert.equal(kept.requests.some((each) => each.call === "guide" || each.call === "ask"), false, message.kind);
		assert.equal(texts(guideCard(kept.workspace)), texts(guideCard(guiding)), message.kind);
		assert.deepEqual(withClass(view(kept.workspace), "toast-text").map(texts), words, message.kind);
	}
	const second = twoSteps(ask(run(guiding, { kind: "fresh" }, { kind: "mode", mode: "guide" }).workspace, "What is runoff?").workspace);
	const both = run(second, { kind: "fresh" }).workspace;
	assert.equal(both.guides.length, 2);
	assert.equal(questions(view(run(both, clicked(guidedRow(both, "What is runoff?"))).workspace))[0], "What is runoff?");

	const asked = run(guiding, { kind: "askIn", className: given.hydrology, question: "What is a watershed?" }, { kind: "asked", view: { shown: "answered", className: given.hydrology, notice: null, conversation: 9, reply: given.grounded } }).workspace;
	assert.equal(asked.talks[given.hydrology]?.conversation, 9);
	assert.deepEqual(asked.guides, guiding.guides);
});

test("Guide me kept (issue 690): search finds the way back to a guide put aside, also from Home and with the sidebar hidden", () => {
	const away = run(twoSteps(started().workspace), { kind: "fresh" }, { kind: "home" }, { kind: "sidebar" }, { kind: "search", open: true }, { kind: "typed", query: "guide" }).workspace;
	const [first] = paletteResults(away);
	assert.deepEqual([first?.label, first?.hint], ["Go back to Guide me: \u201cWhat is base flow?\u201d", given.hydrology]);
	assert.match(texts(guideCard(run(away, { kind: "choose", at: 0 }).workspace)), /Which one lasts through a dry week\?/);
});

test("Guide me kept (issue 690): Guide me on a topic goes back to that topic's guide when it was put aside, and another topic starts in a new chat", () => {
	const chosen = chosenOnMap("Infiltration");
	const hinted = run(chosen, clicked(button(topicActions(chosen), "Guide me")), { kind: "guided", view: baseFlowStep }).workspace;
	const away = run(hinted, { kind: "fresh" }, { kind: "tab", tab: "map" }).workspace;
	const back = run(away, clicked(button(topicActions(away), "Guide me")));
	assert.equal(back.requests.some((each) => each.call === "guide"), false);
	assert.equal(texts(guideCard(back.workspace)), texts(guideCard(hinted)));

	const map = run(hinted, { kind: "tab", tab: "map" }).workspace;
	const other = run(map, clicked(topicRowNamed(map, "Runoff and hydrographs"))).workspace;
	const second = run(other, clicked(button(topicActions(other), "Guide me"))).workspace;
	assert.deepEqual(second.guides[0], hinted.guides[0]);
	assert.equal(second.guides.length, 2);
	guidedRow(second, "Explain \u201cInfiltration\u201d from watershed-notes.pdf.");
});

test("Guide me kept (issue 690): a guide follows its chat to another class and back, comes back with Undo of a delete, and goes once the chat is deleted for good", () => {
	const guiding = twoSteps(run(inConversation1(), { kind: "guideStart", question: "What is recharge?" }).workspace);
	const [guide] = guiding.guides;
	for (const from of [guiding, run(guiding, { kind: "fresh" }).workspace]) {
		const moved = run(from, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 3 } }).workspace;
		assert.deepEqual(moved.guides, [{ ...guide, className: given.cellBiology, conversation: 3 }]);
		const back = run(moved, { kind: "moved", from: given.cellBiology, number: 3, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }).workspace;
		assert.deepEqual(back.guides, [guide]);

		const removed = run(from, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
		assert.deepEqual(withClass(view(removed), "guide-card"), []);
		assert.deepEqual(withClass(view(removed), "guiding"), []);
		assert.equal(run(removed, { kind: "search", open: true }).workspace.guides.length, 1);
		assert.equal(paletteResults(run(removed, { kind: "search", open: true }, { kind: "typed", query: "go back to guide" }).workspace).some((each) => each.label.startsWith("Go back")), false);
		const undone = run(removed, { kind: "undo" }).workspace;
		assert.equal(texts(guideCard(shownAgain(reopen(undone, 1), 1))), texts(guideCard(guiding)));
		const id = removed.ticket;
		assert.deepEqual(run(removed, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace.guides, []);
	}
});

test("Guide me kept (issue 690): a picked file deleted while the guide is put aside is left out of its next step", () => {
	const guiding = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId }, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const removed = run(guiding, { kind: "fresh" }, { kind: "remove", target: notesFile }).workspace;
	const next = run(run(removed, clicked(guidedRow(removed))).workspace, { kind: "anotherHint" }).requests;
	assert.deepEqual(next.map((each) => (each.call === "guide" ? each.files : each.call)), ["deleteFile", [slidesId]]);
});

test("Guide me kept (issue 690): Explain it to me asks the question when the answer the guide started from was never saved and its chat was left", () => {
	const unsaved = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: given.notSaved }).workspace;
	const { question } = unsaved.talks[given.hydrology]?.replies[0]?.reply ?? assert.fail("no answer");
	const guiding = twoSteps(run(unsaved, { kind: "guideStart", question, fromAnswer: true }).workspace);
	assert.deepEqual(run(guiding, { kind: "explain" }).requests, []);
	const away = run(guiding, { kind: "fresh" }).workspace;
	const explained = run(away, clicked(guidedRow(away, question)), { kind: "explain" });
	assert.deepEqual(explained.requests.filter((each) => each.call === "ask"), [{ call: "ask", className: given.hydrology, question, conversation: null }]);
});

test("Guide me: a question the files do not cover ends with their gaps and no choices, and a failed step keeps the last hint with the reason", () => {
	const refused = run(started().workspace, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	assert.match(texts(guideCard(refused)), /nothing to guide you through/);
	assert.equal(withClass(guideCard(refused), "choice").length, 0);

	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const failed = run(shown, clicked(choiceAt(shown, 0)), { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.match(texts(guideCard(failed)), /Claude is busy\./);
	assert.equal(withClass(guideCard(failed), "choice").length, baseFlowStep.choices.length);
});

test("Guide me: opening source 1 in the current step, the earlier steps carry no source marks of their own", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const tried = run(shown, clicked(choiceAt(shown, 0)), { kind: "guided", view: nextStep }).workspace;
	const before = guideCard(tried);
	assert.equal(cites(only(withClass(before, "guide-past"))).length, 0);
	const current = cites(before);
	assert.equal(current.length, 1);

	const currentChip = current[0];
	assert.ok(currentChip);
	const opened = run(tried, clicked(currentChip)).workspace;

	const card = guideCard(opened);
	assert.equal(cites(card).filter((each) => each.attrs["aria-pressed"] === "true").length, 1);
});

test("Guide me: a source opened in one step is not shown as open on the same source number in the step that follows it", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const second = run(shown, clicked(choiceAt(shown, 0)), { kind: "guided", view: nextStep }).workspace;
	const chip = only(cites(guideCard(second)));
	const opened = run(second, clicked(chip)).workspace;
	assert.deepEqual(cites(guideCard(opened)).map((each) => each.attrs["aria-pressed"]), ["true"]);

	const third = run(opened, clicked(choiceAt(opened, 0)), { kind: "guided", view: { ...nextStep, question: "What keeps a stream flowing in drought?" } }).workspace;

	assert.deepEqual(cites(guideCard(third)).map((each) => each.attrs["aria-pressed"]), ["false"]);
});

function guideSourcesLine(now: Workspace): Node {
	return only(withClass(guideCard(now), "sources-line"));
}

test("Guide me (AS-15): the sources line follows the current step's panel, clicking it shows that step's sources as pills, and the next step starts it folded", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const card = guideCard(shown);
	const parts = card.children.filter((child): child is Node => typeof child !== "string").map((child) => child.attrs["class"]);
	assert.deepEqual(parts, ["track", "sources-fold"]);
	assert.equal(texts(guideSourcesLine(shown)), "1 source·watershed-notes.pdf");
	assert.equal(guideSourcesLine(shown).attrs["aria-expanded"], "false");
	assert.deepEqual(withClass(card, "source-pill"), []);

	const opened = run(shown, clicked(guideSourcesLine(shown))).workspace;
	assert.equal(guideSourcesLine(opened).attrs["aria-expanded"], "true");
	const pill = only(withClass(guideCard(opened), "source-pill"));
	assert.deepEqual([texts(only(withClass(pill, "pill-tag"))), texts(only(withClass(pill, "pill-file"))), texts(only(withClass(pill, "pill-place")))], ["1", "watershed-notes.pdf", "p. 3"]);
	assert.deepEqual(run(opened, clicked(pill)).requests, [{ call: "openSource", className: given.hydrology, passageId: "p-7f3a91" }]);

	const next = run(opened, clicked(choiceAt(opened, 0)), { kind: "guided", view: nextStep }).workspace;
	assert.equal(guideSourcesLine(next).attrs["aria-expanded"], "false");
});

test("Guide me (AS-15): a number in the step's hint opens the reader and unfolds the step's sources line, while a page opened from search leaves it folded", () => {
	const shown = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const reading = run(shown, clicked(only(cites(guideCard(shown))))).workspace;
	assert.equal(reading.reading?.citation.number, 1);
	assert.equal(guideSourcesLine(reading).attrs["aria-expanded"], "true");

	const searched = run(shown, { kind: "openPage", file: "watershed-notes.pdf", unit: "page", page: 3, passage: "p-7f3a91" }).workspace;
	assert.equal(searched.reading?.citation.passageId, "p-7f3a91");
	assert.equal(guideSourcesLine(searched).attrs["aria-expanded"], "false");
});

function micButton(now: Workspace): Node {
	return only(withClass(view(now), "mic"));
}

function listening(start: Workspace = inHydrology): Workspace {
	const pressed = run(start, clicked(micButton(start)));
	return run(pressed.workspace, { kind: "heard", heard: { heard: "listening" } }).workspace;
}

test("voice input (brief): the question box has a microphone beside send, and pressing it starts the helper once and shows Listening with a level meter that follows the readings", () => {
	const mic = micButton(inHydrology);
	assert.equal(mic.attrs["aria-label"], "Ask by voice");
	assert.deepEqual(withClass(only(withClass(view(inHydrology), "actions")), "send").length, 1);
	assert.deepEqual(withClass(view(inHydrology), "hear"), []);

	const pressed = run(inHydrology, clicked(mic));
	assert.deepEqual(pressed.requests, [{ call: "startListening" }]);
	assert.equal(texts(only(withClass(view(pressed.workspace), "hear"))), "Starting…");

	const live = run(pressed.workspace, { kind: "heard", heard: { heard: "listening" } }, { kind: "heard", heard: { heard: "level", level: 0.6 } });
	assert.deepEqual(live.requests, []);
	const note = only(withClass(view(live.workspace), "hear"));
	assert.equal(texts(note), "Listening");
	assert.equal(only(withClass(note, "meter")).attrs["style"], "--level: 0.6");
	assert.equal(micButton(live.workspace).attrs["aria-pressed"], "true");
	assert.equal(micButton(live.workspace).attrs["aria-label"], "Ask by voice");
	const questionBox = (now: typeof live.workspace): Node => only(nodes(view(now), (each) => each.tag === "textarea"));
	assert.equal(questionBox(live.workspace).attrs["class"], "hearing");
	assert.equal(questionBox(inHydrology).attrs["class"], undefined);
	assert.deepEqual(only(withClass(micButton(live.workspace), "icon")), only(withClass(micButton(inHydrology), "icon")));
});

test("voice input (brief): pressing the microphone again, or Esc, stops listening, and Esc does nothing when not listening", () => {
	const now = listening();
	const again = run(now, clicked(micButton(now)));
	assert.deepEqual(again.requests, [{ call: "stopListening" }]);
	assert.deepEqual(withClass(view(again.workspace), "hear"), []);

	const esc = only(withClass(view(now), "composer")).keys?.["Escape"]?.message;
	assert.deepEqual(esc, { kind: "unlisten" });
	assert.deepEqual(run(now, esc).requests, [{ call: "stopListening" }]);

	assert.equal(only(withClass(view(inHydrology), "composer")).keys?.["Escape"], undefined);
	assert.deepEqual(run(inHydrology, { kind: "unlisten" }).requests, []);
});

test("voice input (brief): the question is asked only when it is sent, which also stops the helper, and heard words alone ask nothing", () => {
	const now = listening();
	const heardWords = run(now, { kind: "heard", heard: { heard: "text", text: "what is base flow", final: true } });
	assert.deepEqual(heardWords.requests, []);
	assert.equal(heardWords.workspace.asking, undefined);

	const sentNow = ask(now, "what is base flow");
	assert.deepEqual(sentNow.requests, [
		{ call: "stopListening" },
		{ call: "ask", className: given.hydrology, question: "what is base flow", conversation: null },
	]);
	assert.deepEqual(withClass(view(sentNow.workspace), "hear"), []);
});

test("voice input: pressing Practice problem while dictating stops the helper, as sending a question does", () => {
	const dictating = listening(afterAnswers(given.solvedExample));
	const practice = run(dictating, clicked(only(withClass(view(dictating), "practice-button"))));
	assert.deepEqual(practice.requests.map((request) => request.call), ["stopListening", "ask"]);
	assert.equal(practice.workspace.voice, undefined);
});

test("voice input (brief): when on-device recognition is unavailable the reason is shown in the box in plain words, the microphone stays, and pressing it tries again", () => {
	const why = "This Mac cannot recognize speech without sending audio to Apple, so voice input is off.";
	const pressed = run(inHydrology, clicked(micButton(inHydrology)));
	const refused = run(pressed.workspace, { kind: "heard", heard: { heard: "unavailable", message: why } }).workspace;

	assert.equal(texts(only(withClass(view(refused), "voice-note"))), why);
	assert.equal(only(withClass(view(refused), "voice-note")).attrs["role"], "alert");
	assert.equal(micButton(refused).attrs["aria-label"], "Ask by voice");
	assert.deepEqual(run(refused, clicked(micButton(refused))).requests, [{ call: "startListening" }]);
});

test("voice input (brief): leaving the question box for another tab, Home or Search stops listening, and a late meter reading from the old helper does not disturb a new one still starting", () => {
	const now = listening(pick(loaded, given.hydrology).workspace);
	for (const message of [{ kind: "tab", tab: "files" }, { kind: "home" }, { kind: "command", command: "search" }] as Message[]) {
		const left = run(now, message);
		assert.ok(left.requests.some((request) => request.call === "stopListening"), JSON.stringify(message));
		assert.equal(left.workspace.voice, undefined);
	}

	const stopped = run(now, { kind: "unlisten" }).workspace;
	const restarted = run(stopped, clicked(micButton(stopped))).workspace;
	const late = run(restarted, { kind: "heard", heard: { heard: "level", level: 0.9 } }).workspace;
	assert.deepEqual(late.voice, { phase: "starting", lastWordsDue: true });
});

test("voice input (approved preview): while listening the suggested question and its Tab hint are not drawn, a Listening label is inside the box, and the placeholder is empty", () => {
	const box = (now: Workspace): Node => only(withClass(view(now), "box"));
	assert.equal(withClass(box(inHydrology), "ghost").length, 1);

	const now = listening();
	assert.deepEqual(withClass(box(now), "ghost"), []);
	assert.equal(only(withClass(box(now), "hear")).tag, "span");
	assert.equal(texts(only(withClass(box(now), "hear"))), "Listening");
	assert.equal(only(nodes(box(now), (each) => each.tag === "textarea")).attrs["placeholder"], "");
});

test("voice input (review): words are wanted only from the live session or the last words after a stop, also when the microphone was pressed again before they came, never after a send, a fresh start in progress or leaving the box", () => {
	const text = (final: boolean): Message => ({ kind: "heard", heard: { heard: "text", text: "what is base flow", final } });
	const words = (now: Workspace, final: boolean): boolean => wantsWords(now, { heard: "text", text: "x", final });
	const live = listening();
	assert.equal(words(live, false), true);

	const stopped = run(live, { kind: "unlisten" }).workspace;
	assert.equal(words(stopped, false), false);
	assert.equal(words(stopped, true), true);
	assert.equal(run(stopped, text(true)).workspace.voice, undefined);

	const restarted = run(stopped, clicked(micButton(stopped))).workspace;
	assert.equal(words(restarted, false), false);
	assert.equal(words(restarted, true), true);
	const caughtUp = run(restarted, text(true)).workspace;
	assert.deepEqual(caughtUp.voice, { phase: "starting" });
	assert.equal(words(caughtUp, true), false);
	assert.equal(words(run(restarted, { kind: "listeningEnded" }).workspace, true), false);

	const sentAlready = ask(live, "what is base flow").workspace;
	assert.equal(words(sentAlready, true), false);

	const gone = run(stopped, { kind: "home" }).workspace;
	assert.equal(words(gone, true), false);
});

test("search (review): typing review finds the Review tab row in a class, and the row opens that tab", () => {
	const now = afterAnswers(given.grounded);
	const found = searching(now, "review");
	assert.ok(rows(found).includes("Review"));
	assert.equal(run(chooseRow(found, "Review").workspace, { kind: "search", open: false }).workspace.tab, "review");
});

const mapRequest = (ticket: number): Request => ({ call: "courseMap", className: given.hydrology, ticket });

function onMap(): { workspace: Workspace; requests: Request[] } {
	const opened = run(inHydrology, { kind: "tab", tab: "map" });
	assert.deepEqual(opened.requests, [mapRequest(1)]);
	const drawn = run(opened.workspace, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap });
	return { workspace: drawn.workspace, requests: drawn.requests };
}

function topicRowNamed(now: Workspace, title: string): Node {
	return only(withClass(view(now), "topic-row").filter((each) => texts(only(withClass(each, "label"))) === title));
}

test("map (goal): the Map tab lists each file in course order with a progress ring, and under it the file's topics in page order with the pages they cover", () => {
	const waiting = run(inHydrology, { kind: "tab", tab: "map" }).workspace;
	assert.match(texts(view(waiting)), /Drawing the map…/);

	const screen = view(onMap().workspace);
	const files = withClass(screen, "outline-file");
	assert.deepEqual(files.map((each) => texts(only(withClass(each, "name")))), ["watershed-notes.pdf", "groundwater-week-5.pptx"]);
	assert.deepEqual(files.map((each) => withClass(each, "label").map(texts)), [
		["Watershed basics", "Infiltration", "Runoff and hydrographs"],
		["Aquifers", "Base flow", "Pumping and drawdown"],
	]);
	assert.deepEqual(withClass(files[0] ?? screen, "span").map(texts), ["pages 1–4", "pages 5–8", "pages 9–12"]);
	assert.deepEqual(withClass(files[1] ?? screen, "span").map(texts), ["slides 1–6", "slides 7–12", "slides 13–18"]);
	assert.equal(texts(screen).includes("6 topics in 2 files, in course order"), true);
});

test("map (goal): a topic's progress comes from the answers that cited its pages, and a file's ring is the share of its topics asked about", () => {
	const screen = view(onMap().workspace);
	const rings = withClass(screen, "outline-head").map((each) => only(nodes(each, (item) => item.tag === "svg")).attrs["aria-label"]);
	assert.deepEqual(rings, ["33% of topics asked about", "33% of topics asked about"]);
	assert.deepEqual(withClass(screen, "topic-row").map((each) => only(withClass(each, "topic-dot")).attrs["data-state"]), ["asked", "new", "new", "new", "asked", "new"]);
	const bars = withClass(screen, "topic-row").map((each) => only(withClass(each, "fill")).attrs["style"]);
	assert.deepEqual(bars, ["width: 25%", "width: 0%", "width: 0%", "width: 0%", "width: 17%", "width: 0%"]);
});

test("map (goal): a link mark shows only on a topic that names, or is named by, a topic in another file", () => {
	const screen = view(onMap().workspace);
	const marked = withClass(screen, "topic-row").filter((each) => withClass(each, "link-mark").length > 0).map((each) => texts(only(withClass(each, "label"))));
	assert.deepEqual(marked, ["Runoff and hydrographs", "Base flow"]);
});

test("map (goal): choosing a topic shows its state, its pages as small pictures that open the source panel, and asks for the pictures it lacks", () => {
	const chosen = run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, "Base flow")));
	assert.deepEqual(chosen.requests, [{ call: "thumbnails", className: given.hydrology, file: "groundwater-week-5.pptx", pages: [7, 8, 9, 10, 11, 12] }]);
	const detail = view(chosen.workspace);
	const panel = only(withClass(detail, "topic-panel"));
	assert.equal(texts(only(withClass(panel, "state"))), "Asked about in 2 answers · 1 of 6 pages cited");
	assert.deepEqual(withClass(panel, "page-tile").map(texts), ["slide 7", "slide 8", "slide 9", "slide 10", "slide 11", "slide 12"]);

	const arrived = run(chosen.workspace, { kind: "thumbed", view: { shown: "thumbnails", className: given.hydrology, file: "groundwater-week-5.pptx", thumbnails: [{ page: 7, src: "data:image/webp;base64,AAAA", width: 160, height: 120 }] } });
	assert.equal(withClass(view(arrived.workspace), "thumb").filter((each) => each.tag === "img").length, 1);
	assert.deepEqual(run(arrived.workspace, clicked(topicRowNamed(arrived.workspace, "Base flow"))).requests, [{ call: "thumbnails", className: given.hydrology, file: "groundwater-week-5.pptx", pages: [8, 9, 10, 11, 12] }]);

	const tile = only(withClass(panel, "page-tile").filter((each) => texts(each) === "slide 7"));
	const opened = run(chosen.workspace, clicked(tile));
	assert.deepEqual(opened.requests, [{ call: "openSource", className: given.hydrology, passageId: "p-c20e44" }]);
	assert.equal(opened.workspace.tab, "map");
	assert.equal(withClass(view(opened.workspace), "topic-panel").length, 0);
	assert.equal(only(withClass(view(opened.workspace), "source-panel")).attrs["aria-label"], "Source");
	const back = run(opened.workspace, { kind: "back" }).workspace;
	assert.equal(back.tab, "map");
	assert.equal(withClass(view(back), "topic-panel").length, 1);
});

test("map (goal): a topic lists the topics it names and the ones that name it, each with the citing page that opens its source", () => {
	const base = run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, "Base flow"))).workspace;
	const named = only(withClass(view(base), "topic-panel"));
	assert.deepEqual(withClass(named, "link-row").map(texts), ["Runoff and hydrographswatershed-notes.pdf, page 10 names both"]);
	assert.deepEqual(withClass(named, "citing-page").map(texts), ["page 10"]);
	const open = run(base, clicked(only(withClass(named, "citing-page"))));
	assert.deepEqual(open.requests, [{ call: "openSource", className: given.hydrology, passageId: "p-0-2-10" }]);

	const there = run(base, clicked(only(withClass(named, "link-row")))).workspace;
	assert.equal(texts(only(withClass(view(there), "topic-head"))), "Not asked about yetRunoff and hydrographswatershed-notes.pdf · pages 9–12");
	assert.deepEqual(withClass(only(withClass(view(there), "topic-panel")), "detail-block").map((each) => texts(only(nodes(each, (item) => item.tag === "h3")))), ["On 4 pages", "Linked in your files"]);

	const alone = run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, "Infiltration"))).workspace;
	assert.equal(texts(only(withClass(view(alone), "topic-panel"))).includes("Linked in your files"), false);
});

function chosenOnMap(title: string): Workspace {
	return run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, title))).workspace;
}

function linkedToBaseFlow(extra: MapFile, links: MapLink[]): Workspace {
	const map = given.hydrologyMap;
	assert.equal(map.shown, "map");
	return run(
		inHydrology,
		{ kind: "tab", tab: "map" },
		{ kind: "mapped", className: given.hydrology, ticket: 1, view: { ...map, files: [...map.files, extra], links } },
		{ kind: "topic", id: "1-1" },
	).workspace;
}

test("Map: typing in Search does not scan the outline and its links once per topic", () => {
	const reads = (count: number) => {
		let lists = 0;
		let sources = 0;
		const topics = Array.from({ length: count }, (_, index) => {
			const page = index + 1;
			return { id: `river-${String(page)}`, title: `River ${String(page)}`, firstPage: page, lastPage: page, pages: [{ page, passage: null }], pagesCited: 0, questions: 0 };
		});
		const file: MapFile = {
			filename: "rivers.pdf",
			unit: "page",
			pageCount: count,
			get topics() {
				lists++;
				return topics;
			},
		};
		const links = topics.map((topic) => ({
			get from() {
				sources++;
				return topic.id;
			},
			to: "1-1",
			page: topic.firstPage,
		}));
		const now = searching(linkedToBaseFlow(file, links), "hyd");
		lists = sources = 0;
		const screen = view(now);
		assert.equal(withClass(screen, "link-row").length, count);
		assert.equal(withClass(screen, "topic-row").length, count + 6);
		return { lists, readsPerLink: sources / count };
	};
	assert.deepEqual(reads(60), reads(6));
});

test("Map: links keep their order and duplicates, use the first matching topic and skip missing targets", () => {
	const duplicate: MapFile = {
		filename: "later.pdf",
		unit: "page",
		pageCount: 1,
		topics: [{ id: "0-0", title: "Later match", firstPage: 1, lastPage: 1, pages: [{ page: 1, passage: null }], pagesCited: 0, questions: 0 }],
	};
	const now = linkedToBaseFlow(duplicate, [
		{ from: "0-1", to: "1-1", page: 5 },
		{ from: "1-1", to: "0-2", page: 7 },
		{ from: "1-1", to: "missing", page: 10 },
		{ from: "1-1", to: "0-0", page: 8 },
		{ from: "missing", to: "1-1", page: 1 },
		{ from: "1-1", to: "0-2", page: 7 },
		{ from: "0-0", to: "1-1", page: 2 },
		{ from: "1-2", to: "missing", page: 14 },
	]);
	const panel = only(withClass(view(now), "topic-panel"));
	assert.deepEqual(withClass(panel, "link-row").map((row) => texts(only(nodes(row, (node) => node.tag === "b")))), ["Runoff and hydrographs", "Watershed basics", "Runoff and hydrographs", "Infiltration", "Watershed basics"]);
	assert.deepEqual(withClass(panel, "citing-page").map(texts), ["slide 7", "slide 8", "slide 7", "page 5", "page 2"]);
	assert.equal(withClass(topicRowNamed(now, "Pumping and drawdown"), "link-mark").length, 1);
});

function topicActions(now: Workspace): Node {
	return only(withClass(only(withClass(view(now), "topic-panel")), "topic-actions"));
}

function actionStates(now: Workspace): string[] {
	return topicActions(now).children.map((each) => (typeof each === "string" ? each : `${texts(each)}:${each.attrs["class"] ?? ""}:${each.attrs["disabled"] === undefined ? "on" : "off"}`));
}

const infiltrationPages = { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 };
const infiltrationCard: ReviewCard = {
	id: 21,
	question: "Fill in the missing word: Infiltration is water soaking from the surface into the _____.",
	file: "watershed-notes.pdf",
	unit: "page",
	pageOrSlide: 6,
	passageId: "p-0-1-6",
};

function sameNameTopics(): Workspace {
	assert.equal(given.hydrologyMap.shown, "map");
	const notes = given.hydrologyMap.files[0];
	const topic = notes?.topics[1];
	assert.ok(notes && topic);
	const twin = {
		...topic,
		id: "other-topic",
		title: "Aquifers",
		pages: topic.pages.map((page) => ({ ...page, passage: `aquifer-${String(page.page)}` })),
	};
	const files = [{ ...notes, documentId: "d-1c0a", topics: [topic] }, { ...notes, documentId: "d-twin", topics: [twin] }];
	assert.equal(given.library.shown, "classes");
	const classes = given.library.classes.map((each) => (each.name === given.hydrology ? { ...each, files: each.files.flatMap((file) => (file.id === "d-1c0a" ? [file, { ...file, id: "d-twin" }] : [file])) } : each));
	return run(inHydrology, { kind: "classes", view: { shown: "classes", classes } }, { kind: "tab", tab: "map" }, { kind: "mapped", className: given.hydrology, ticket: 1, view: { ...given.hydrologyMap, files, links: [] } }).workspace;
}

test("Map updates only the renamed document when the two topics used to have the same filename", () => {
	const map = sameNameTopics();
	const renamed = run(map, renamedNotes);
	const known = renamed.workspace.maps[given.hydrology]?.view;
	assert.ok(known?.shown === "map");
	assert.deepEqual(known.files.map((file) => file.filename), ["week1.pdf", infiltrationPages.file]);
	const selected = run(renamed.workspace, clicked(topicRowNamed(renamed.workspace, "Aquifers")), quizOnNotes);
	assert.equal(selected.workspace.review.session?.topic?.scope.file, infiltrationPages.file);
});

test("the Map says by name whether each topic was asked about, once", () => {
	const names = withClass(only(withClass(view(onMap().workspace), "map-screen")), "topic-row").map((each) => each.attrs["aria-label"]);
	assert.deepEqual(names.slice(0, 2), ["Watershed basics, pages 1\u20134, asked about", "Infiltration, pages 5\u20138, not asked yet"]);
});

test("the message box is called Your try while a Guide me step waits for one, and Your question otherwise", () => {
	const name = (now: Workspace): string | undefined => only(nodes(view(now), (each) => each.tag === "textarea" && each.attrs["name"] === "question")).attrs["aria-label"];
	const choosing = run(inHydrology, { kind: "mode", mode: "guide" }).workspace;
	const guiding = run(choosing, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const stopped = run(guiding, { kind: "stopGuide" }).workspace;
	assert.deepEqual([choosing, guiding, stopped].map(name), ["Your question", "Your try", "Your question"]);
});

test("a page's picture is called by its page and file, in an answer's source, in Review and in a file", () => {
	const alt = (now: Workspace): string | undefined => only(nodes(only(withClass(view(now), "page-picture")), (each) => each.tag === "img")).attrs["alt"];
	const inReview = run(inHydrology, { kind: "showPage", citation: { ...given.notesPage3, number: 0 } }, { kind: "source", view: given.page3Pictured }).workspace;
	for (const [now, words] of [[readingPictured().workspace, "Page 3 of watershed-notes.pdf"], [inReview, "Page 3 of watershed-notes.pdf"], [readingPictured(given.slide7Pictured, "2").workspace, "Slide 7 of groundwater-week-5.pptx"]] as const) {
		assert.equal(alt(now), words);
	}
});

test("the button that closes a source or a file is described by the file's name and the page that is shown", () => {
	const described = (now: Workspace): [string | undefined, string] => {
		const panel = only(withClass(view(now), "source-panel"));
		const close = only(withClass(panel, "back"));
		const ids = (close.attrs["aria-describedby"] ?? "").split(" ").filter((each) => each !== "");
		return [close.attrs["aria-label"], ids.map((id) => texts(only(nodes(panel, (each) => each.attrs["id"] === id)))).join(" ")];
	};
	const answered = afterAnswers(given.grounded);
	const opening = run(answered, clicked(only(cites(view(answered)).filter((each) => texts(each) === "1")))).workspace;
	assert.deepEqual(described(opening), ["Close source", "watershed-notes.pdf page 3"]);
	const reading = readingPictured().workspace;
	assert.deepEqual(described(reading), ["Close source", "watershed-notes.pdf Page 3 of 12"]);
	assert.deepEqual(described(run(reading, { kind: "stepPage", by: 1 }).workspace), ["Close source", "watershed-notes.pdf Page 4 of 12"]);
	const file = filesOf(inHydrology, given.hydrology)[0] ?? assert.fail("the class has no files");
	assert.deepEqual(described(run(inHydrology, { kind: "open-file", id: file.id }).workspace), ["Close file", `${file.filename} Page 1 of ${String(file.pageCount)}`]);
});

test("Where this sits uses a known passage to distinguish same-name topics and skips an ambiguous page", () => {
	const map = sameNameTopics();
	const fromChat = (passageId: string): Workspace => run(map, { kind: "tab", tab: "ask" }, { kind: "asked", view: given.answered({ ...given.grounded, citations: [{ ...given.notesPage3, pageOrSlide: 6, passageId }] }) }).workspace;
	const chat = fromChat("aquifer-6");
	const opened = run(chat, clicked(labelled(view(chat), "Where this sits on the Map")));
	assert.equal(opened.workspace.topics[given.hydrology], "other-topic");
	assert.equal(nodes(view(fromChat("unknown")), (each) => each.attrs["aria-label"] === "Where this sits on the Map").length, 0);
});

test("a renamed map selection still resumes the active quiz after topic IDs change and the files reorder", () => {
	const map = sameNameTopics();
	const back = run(map, clicked(button(topicActions(map), "Quiz me")), startedNotes, { kind: "review", message: { kind: "typed", answer: "soil" } }, { kind: "tab", tab: "files" }, renamedNotes, { kind: "tab", tab: "map" });
	const request = back.requests.find((each) => each.call === "courseMap");
	const known = back.workspace.maps[given.hydrology]?.view;
	assert.ok(request && known?.shown === "map");
	const files = [...known.files].reverse().map((file) => ({ ...file, topics: file.topics.map((topic) => ({ ...topic, id: `${file.filename}#5` })) }));
	const reloaded = run(back.workspace, { kind: "mapped", className: given.hydrology, ticket: request.ticket, view: { ...known, files } });
	assert.equal(reloaded.workspace.topics[given.hydrology], "week1.pdf#5");
	const same = run(reloaded.workspace, quizOnNotes);
	assert.equal(same.workspace.review.session?.typed, "soil");
	assert.equal(same.requests.some((each) => each.call === "startReview"), false);
});

test("Where this sits follows the verified passage when a renamed file leaves another with its old name", () => {
	const map = sameNameTopics();
	const citation = { ...given.notesPage3, pageOrSlide: 6, passageId: infiltrationCard.passageId };
	const chat = run(map, { kind: "tab", tab: "ask" }, { kind: "asked", view: given.answered({ ...given.grounded, citations: [citation] }) }, renamedNotes).workspace;
	const opened = run(chat, clicked(labelled(view(chat), "Where this sits on the Map")));
	assert.equal(opened.workspace.topics[given.hydrology], "0-1");
});

test("Where this sits uses a resolved document for a later passage and never jumps to a surviving namesake", () => {
	const map = sameNameTopics();
	const citation = { ...given.notesPage3, pageOrSlide: 6, passageId: "later-on-page-six" };
	const reply = { ...given.grounded, citations: [citation] };
	const known = map.maps[given.hydrology]?.view;
	assert.ok(known?.shown === "map");
	assert.equal(given.page3.shown, "source");
	const found = run(map, { kind: "peeked", view: { ...given.page3, passageId: citation.passageId, pageOrSlide: 6, documentId: "d-1c0a" } }).workspace;
	assert.equal(sitsAt(found, given.hydrology, reply)?.topic.title, "Infiltration");
	const sibling = run(found, { kind: "renamed-file", className: given.hydrology, id: "d-twin", view: { shown: "renamed", name: "week1.pdf" } }).workspace;
	assert.equal(sitsAt(sibling, given.hydrology, reply)?.topic.title, "Infiltration");
	const refreshed = run(found, { kind: "tab", tab: "ask" }, { kind: "tab", tab: "map" }, { kind: "mapped", className: given.hydrology, ticket: 2, view: { ...known, files: known.files.slice(1) } }).workspace;
	assert.equal(sitsAt(refreshed, given.hydrology, reply), undefined);
	assert.equal(sitsAt({ ...refreshed, peeks: {} }, given.hydrology, reply), undefined);
});

test("Map starts and continues a quiz on the chosen document even when another has the same filename and page range", () => {
	const map = sameNameTopics();
	const chosen = run(map, clicked(topicRowNamed(map, "Infiltration"))).workspace;
	const quiz = run(chosen, clicked(button(topicActions(chosen), "Quiz me")));
	const scope = { ...infiltrationPages, documentId: "d-1c0a" };
	assert.deepEqual(quiz.requests.filter((each) => each.call === "startReview"), [{ call: "startReview", className: given.hydrology, ticket: 1, scope }]);
	const card = { ...infiltrationCard, documentId: "d-1c0a" };
	const asking = run(quiz.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [card], total: 2, trouble: null } } }).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "soil" } });
	const check = checking.requests.find((each) => each.call === "checkReview");
	assert.ok(check);
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: check.ticket, view: { shown: "result", className: given.hydrology, question: card.id, outcome: "remembered", quote: "Infiltration into soil", file: card.file, unit: card.unit, pageOrSlide: card.pageOrSlide, passageId: card.passageId, days: 3 } } });
	assert.deepEqual(graded.requests.filter((each) => each.call === "moreReview"), [{ call: "moreReview", className: given.hydrology, ticket: 1, scope }]);
});

test("Map resumes only the matching quiz when two documents share a filename and range", () => {
	const map = sameNameTopics();
	const checking = run(map, clicked(topicRowNamed(map, "Infiltration")), quizOnNotes, startedNotes, { kind: "review", message: { kind: "typed", answer: "soil" } }, { kind: "tab", tab: "map" }).workspace;
	const same = run(checking, quizOnNotes);
	assert.equal(same.workspace.review.session?.typed, "soil");
	const different = run(checking, clicked(topicRowNamed(checking, "Aquifers")), quizOnNotes);
	assert.deepEqual(different.requests.filter((each) => each.call === "startReview"), [{ call: "startReview", className: given.hydrology, ticket: 2, scope: { ...infiltrationPages, documentId: "d-twin" } }]);
	assert.equal(different.workspace.review.session?.typed, "");
});

test("Map keeps thumbnails for the same page number of two identically named files separate", () => {
	const map = sameNameTopics();
	const show = (now: Workspace, documentId: string, src: string): Workspace => run(now, { kind: "thumbed", view: { shown: "thumbnails", className: given.hydrology, file: infiltrationPages.file, documentId, thumbnails: [{ page: 5, src, width: 160, height: 120 }] } }).workspace;
	const images = (now: Workspace): string[] => withClass(view(now), "thumb").flatMap((each) => each.tag === "img" ? [String(each.attrs["src"])] : []);
	const right = run(map, clicked(topicRowNamed(map, "Aquifers"))).workspace;
	const late = show(right, "d-1c0a", "first");
	assert.deepEqual(images(late), []);
	const clickedAgain = run(late, clicked(topicRowNamed(late, "Aquifers")));
	assert.deepEqual(clickedAgain.requests, [{ call: "thumbnails", className: given.hydrology, file: infiltrationPages.file, documentId: "d-twin", pages: [5, 6, 7, 8] }]);
	const loaded = show(late, "d-twin", "second");
	assert.deepEqual(images(loaded), ["second"]);
	const first = run(loaded, clicked(topicRowNamed(loaded, "Infiltration")));
	assert.deepEqual(images(first.workspace), ["first"]);
	assert.deepEqual(first.requests, [{ call: "thumbnails", className: given.hydrology, file: infiltrationPages.file, documentId: "d-1c0a", pages: [6, 7, 8] }]);
});

test("map (goal): the topic panel offers Ask about it, Guide me and Quiz me in the approved prototype's order, straight under the linked topics, and Ask about it asks about the topic in the Ask tab", () => {
	const chosen = chosenOnMap("Infiltration");
	assert.deepEqual(actionStates(chosen), ["Ask about it:primary-small:on", "Guide me:quiet-button:on", "Quiz me:quiet-button:on"]);
	const linked = chosenOnMap("Base flow");
	const scrolled = only(withClass(only(withClass(view(linked), "topic-panel")), "topic-scroll")).children.filter((each): each is Node => typeof each !== "string");
	const [links, row] = scrolled.slice(-2);
	assert.ok(links && row);
	assert.equal(texts(only(nodes(links, (each) => each.tag === "h3"))), "Linked in your files");
	assert.equal(row.attrs["class"], "topic-actions");
	const asked = run(chosen, clicked(button(topicActions(chosen), "Ask about it")));
	assert.equal(asked.workspace.tab, "ask");
	assert.equal(asked.workspace.mode, "answer");
	assert.deepEqual(asked.requests, [{ call: "ask", className: given.hydrology, question: "Explain \u201cInfiltration\u201d from watershed-notes.pdf.", conversation: null }]);

	const answering = run(asked.workspace, { kind: "tab", tab: "map" }).workspace;
	assert.deepEqual(actionStates(answering), ["Ask about it:primary-small:off", "Guide me:quiet-button:off", "Quiz me:quiet-button:on"]);
	const refused = run(answering, clicked(button(topicActions(answering), "Guide me")));
	assert.equal(refused.workspace, answering);
	assert.deepEqual(refused.requests, []);
});

test("map (goal): Guide me in the topic panel starts a guided session on that topic in the Ask tab", () => {
	const chosen = chosenOnMap("Infiltration");
	const guided = run(chosen, clicked(button(topicActions(chosen), "Guide me")));
	assert.equal(guided.workspace.tab, "ask");
	assert.deepEqual(guided.requests, [{ call: "guide", className: given.hydrology, question: "Explain \u201cInfiltration\u201d from watershed-notes.pdf.", move: "next", turns: [] }]);
	assert.equal(texts(only(withClass(view(guided.workspace), "mode-button"))), "Guide me");
	assert.equal(guideCard(guided.workspace).attrs["aria-label"], "Guide me");
});

test("map (review): Guide me on a topic with a chat open sends no chat number, because its question already stands on its own, so it costs no extra call", () => {
	const map = run(onMap().workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.equal(map.talks[given.hydrology]?.conversation, 4);
	const chosen = run(map, clicked(topicRowNamed(map, "Infiltration"))).workspace;
	assert.deepEqual(run(chosen, clicked(button(topicActions(chosen), "Guide me"))).requests, [{ call: "guide", className: given.hydrology, question: "Explain \u201cInfiltration\u201d from watershed-notes.pdf.", move: "next", turns: [] }]);
});

test("map (your choice on a second Guide me press): Guide me on the same topic returns to the guided session under way, even while its next hint loads, while another topic or a stopped or refused session starts afresh", () => {
	const chosen = chosenOnMap("Infiltration");
	const hinted = run(chosen, clicked(button(topicActions(chosen), "Guide me")), { kind: "guided", view: baseFlowStep }).workspace;
	const away = run(hinted, { kind: "pick", className: given.cellBiology }, { kind: "mode", mode: "answer" }, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "map" }).workspace;
	const back = run(away, clicked(button(topicActions(away), "Guide me")));
	assert.deepEqual(back.requests, []);
	assert.equal(back.workspace.tab, "ask");
	assert.equal(texts(only(withClass(view(back.workspace), "mode-button"))), "Guide me");
	assert.equal(guideHere(back.workspace, given.hydrology), guideHere(hinted, given.hydrology));

	const loading = run(hinted, clicked(choiceAt(hinted, 0)), { kind: "tab", tab: "map" }).workspace;
	assert.deepEqual(actionStates(loading), ["Ask about it:primary-small:off", "Guide me:quiet-button:on", "Quiz me:quiet-button:on"]);
	const returned = run(loading, clicked(button(topicActions(loading), "Guide me")));
	assert.deepEqual(returned.requests, []);
	assert.equal(returned.workspace.tab, "ask");

	const afresh = [{ call: "guide", className: given.hydrology, question: "Explain \u201cInfiltration\u201d from watershed-notes.pdf.", move: "next", turns: [] }];
	const other = run(away, clicked(topicRowNamed(away, "Runoff and hydrographs"))).workspace;
	assert.deepEqual(run(other, clicked(button(topicActions(other), "Guide me"))).requests, [{ call: "guide", className: given.hydrology, question: "Explain \u201cRunoff and hydrographs\u201d from watershed-notes.pdf.", move: "next", turns: [] }]);
	const stopped = run(away, { kind: "stopGuide" }).workspace;
	assert.deepEqual(run(stopped, clicked(button(topicActions(stopped), "Guide me"))).requests, afresh);
	const refused = run(chosen, clicked(button(topicActions(chosen), "Guide me")), { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["how fast water soaks into frozen ground"] } }, { kind: "tab", tab: "map" }).workspace;
	assert.deepEqual(run(refused, clicked(button(topicActions(refused), "Guide me"))).requests, afresh);
});

test("map (goal): Quiz me in the topic panel opens Review with questions on that topic's pages only, and Ask is left as it was", () => {
	const chosen = chosenOnMap("Infiltration");
	const quiz = run({ ...chosen, mode: "guide" }, clicked(button(topicActions(chosen), "Quiz me")));
	assert.equal(quiz.workspace.tab, "review");
	assert.equal(quiz.workspace.mode, "guide");
	assert.deepEqual(quiz.requests, [{ call: "reviewOverview" }, { call: "startReview", className: given.hydrology, ticket: 1, scope: infiltrationPages }]);
	assert.equal(quiz.workspace.review.session?.topic?.title, "Infiltration");

	const asking = run(quiz.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [infiltrationCard], total: 2, trouble: null } } }).workspace;
	const screen = only(withClass(view(asking), "review-screen"));
	assert.equal(texts(only(nodes(screen, (each) => each.tag === "h3"))), infiltrationCard.question);

	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "soil" } });
	const ticket = checking.requests.flatMap((each) => (each.call === "checkReview" ? [each.ticket] : []))[0];
	assert.ok(ticket !== undefined);
	const onMapAgain = run(checking.workspace, { kind: "tab", tab: "map" }).workspace;
	assert.equal(actionStates(onMapAgain).at(-1), "Quiz me:quiet-button:off");
	const graded = run(checking.workspace, {
		kind: "review",
		message: {
			kind: "graded",
			ticket,
			view: { shown: "result", className: given.hydrology, question: infiltrationCard.id, outcome: "remembered", quote: "Infiltration is water soaking from the surface into the soil.", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: infiltrationCard.passageId, days: 3 },
		},
	});
	assert.deepEqual(
		graded.requests.filter((each) => each.call === "moreReview"),
		[{ call: "moreReview", className: given.hydrology, ticket: 1, scope: infiltrationPages }],
	);

	const back = run(graded.workspace, { kind: "tab", tab: "map" }).workspace;
	const same = run(back, clicked(button(topicActions(back), "Quiz me")));
	assert.deepEqual(same.requests, [{ call: "reviewOverview" }]);
	assert.equal(same.workspace.tab, "review");
	assert.equal(same.workspace.review.session, graded.workspace.review.session);

	const answering = run(back, clicked(button(topicActions(back), "Ask about it"))).workspace;
	assert.equal(answering.review.session, graded.workspace.review.session);

	const other = run(back, clicked(topicRowNamed(back, "Runoff and hydrographs")));
	const moved = run(other.workspace, clicked(button(topicActions(other.workspace), "Quiz me")));
	assert.deepEqual(moved.requests, [{ call: "reviewOverview" }, { call: "stopReview", className: given.hydrology, work: "more" }, { call: "startReview", className: given.hydrology, ticket: 2, scope: { file: "watershed-notes.pdf", firstPage: 9, lastPage: 12 } }]);
});

test("Quiz me on the topic of a quiz that was put aside goes back to it with the answer being typed", () => {
	const quizOn = (now: Workspace, title: string): ReturnType<typeof run> => {
		const map = run(now, { kind: "tab", tab: "map" }).workspace;
		const chosen = run(map, clicked(topicRowNamed(map, title))).workspace;
		return run(chosen, clicked(button(topicActions(chosen), "Quiz me")));
	};
	const asked = (ticket: number, id: number): Message => ({ kind: "review", message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards: [{ ...infiltrationCard, id }], total: 1, trouble: null } } });
	const typing = run(quizOn(onMap().workspace, "Infiltration").workspace, asked(1, 5), { kind: "review", message: { kind: "typed", answer: "soil" } }).workspace;
	const other = run(quizOn(typing, "Runoff and hydrographs").workspace, asked(2, 6)).workspace;
	assert.equal(other.review.session?.typed, "");
	const back = quizOn(other, "Infiltration");
	assert.deepEqual(back.requests, [{ call: "reviewOverview" }]);
	assert.equal(back.workspace.review.session, typing.review.session);
});

test("map (goal): an answer offers Where this sits once the map is known, and it opens the map on the topic its first cited page belongs to", () => {
	const answeredOnce = run(inHydrology, { kind: "asked", view: given.answered(given.grounded) });
	assert.equal(nodes(view(answeredOnce.workspace), (each) => each.attrs["aria-label"] === "Where this sits on the Map").length, 0);
	const mapped = run(answeredOnce.workspace, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap });
	const sits = labelled(only(withClass(view(mapped.workspace), "reply")), "Where this sits on the Map");
	const there = run(mapped.workspace, clicked(sits));
	assert.equal(there.workspace.tab, "map");
	assert.equal(there.workspace.topics[given.hydrology], "0-0");
	assert.equal(texts(only(withClass(view(there.workspace), "topic-head"))), "Asked about in 2 answers · 1 of 4 pages citedWatershed basicswatershed-notes.pdf · pages 1–4");
	assert.equal(withClass(view(there.workspace), "topic-row").filter((each) => each.attrs["aria-current"] === "true").length, 1);
});

test("Map leaves out a file while it is being deleted, with its topics and links, and Undo brings them back", () => {
	assert.ok(given.hydrologyMap.shown === "map");
	const files = given.hydrologyMap.files.map((file) => (file.filename === "watershed-notes.pdf" ? { ...file, documentId: "d-1c0a" } : { ...file, documentId: "d-9f42" }));
	const target = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } as const;
	const other = files.find((file) => file.documentId !== target.id);
	const topic = files.find((file) => file.documentId === target.id)?.topics[0];
	assert.ok(topic !== undefined && other !== undefined);
	const full = run(chosenOnMap(topic.title), { kind: "tab", tab: "map" });
	const drawn = run(full.workspace, { kind: "mapped", className: given.hydrology, ticket: full.workspace.maps[given.hydrology]?.newest ?? 0, view: { ...given.hydrologyMap, files } }).workspace;
	const onMap = (now: Workspace): string[] => withClass(view(now), "outline-file").flatMap((file) => withClass(file, "name").map(texts));
	assert.equal(onMap(drawn).length, 2);

	const deleting = run(drawn, { kind: "remove", target }).workspace;
	assert.deepEqual(onMap(deleting), [other.filename]);
	assert.deepEqual(mapOf(deleting, given.hydrology)?.links, []);
	assert.equal(mapOf(deleting, given.hydrology), mapOf(deleting, given.hydrology));
	const quizzed = run(deleting, { kind: "fromTopic", mode: "quiz" }).requests.find((each) => each.call === "startReview");
	assert.equal(quizzed?.scope?.documentId, other.documentId);
	assert.equal(chosenTopic(deleting, given.hydrology)?.file.documentId, other.documentId);

	const undoing = run({ ...deleting, thumbs: {} }, { kind: "undo" });
	const undone = undoing.workspace;
	assert.equal(undoing.requests.find((each) => each.call === "thumbnails")?.file, target.filename);
	assert.deepEqual(onMap(undone), onMap(drawn));
	assert.equal(chosenTopic(undone, given.hydrology)?.topic.id, topic.id);

	const [held] = deleting.pending;
	assert.ok(held !== undefined);
	const failed = run({ ...deleting, thumbs: {} }, { kind: "expired", id: held.id }, { kind: "removed", id: held.id, view: { shown: "problem", message: "The file was not deleted." } });
	assert.deepEqual(onMap(failed.workspace), onMap(drawn));
	assert.ok(failed.requests.some((each) => each.call === "thumbnails" && each.file === target.filename));
	const removed = run(deleting, { kind: "expired", id: held.id }, { kind: "removed", id: held.id, view: { shown: "done" } }).workspace;
	assert.deepEqual(onMap(removed), [other.filename]);
});

test("map (review): a map that arrives for an older request is ignored, and a library that cannot draw it shows the helper's words", () => {
	const first = run(inHydrology, { kind: "tab", tab: "map" }).workspace;
	const second = run(first, { kind: "tab", tab: "ask" }, { kind: "tab", tab: "map" }).workspace;
	const stale = run(second, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap }).workspace;
	assert.match(texts(view(stale)), /Drawing the map…/);
	const broken = run(second, { kind: "mapped", className: given.hydrology, ticket: 2, view: { shown: "problem", message: "The map could not be read." } }).workspace;
	assert.deepEqual(withClass(view(broken), "trouble").map(texts), ["The map could not be read."]);
});

test("map (goal): a class with no files says so and offers Add files instead of an empty outline", () => {
	const empty = pick(loaded, "Medieval Trade").workspace;
	const screen = view(run(empty, { kind: "tab", tab: "map" }).workspace);
	assert.match(texts(screen), /Nothing to map yet/);
	assert.equal(withClass(screen, "outline").length, 0);
});

test("map (review): while a class's first files are being added, the Map never says there is nothing to map above the topics read so far", () => {
	const bare = run(loaded, { kind: "classes", view: { shown: "classes", classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] } }).workspace;
	const adding = run(pick(bare, given.hydrology).workspace, { kind: "drop", paths: ["/a/watershed-notes.pdf"] }, { kind: "tab", tab: "map" }).workspace;
	assert.match(texts(view(adding)), /Nothing to map yet/);

	const none = run(adding, { kind: "mapped", className: given.hydrology, ticket: 1, view: { shown: "map", className: given.hydrology, files: [], links: [] } }).workspace;
	assert.match(texts(view(none)), /Nothing to map yet/);

	const some = run(adding, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap }).workspace;
	assert.equal(withClass(view(some), "topic-row").length, 6);
	assert.doesNotMatch(texts(view(some)), /Nothing to map yet/);
});

test("map (goal): the Map opens on the first topic you have asked about, and a key explains the dots and the link mark", () => {
	const screen = view(onMap().workspace);
	assert.equal(texts(only(withClass(screen, "topic-head"))).includes("Watershed basics"), true);
	assert.deepEqual(withClass(screen, "topic-row").filter((each) => each.attrs["aria-current"] === "true").map((each) => texts(only(withClass(each, "label")))), ["Watershed basics"]);
	assert.equal(texts(only(withClass(screen, "legend"))), "Asked aboutNot asked yetLinked to another file");
});

test("map (review): a map that fails to load leaves the subtitle empty instead of saying the files are still being read", () => {
	const waiting = view(run(inHydrology, { kind: "tab", tab: "map" }).workspace);
	assert.match(texts(waiting), /Reading your files…/);
	const broken = run(inHydrology, { kind: "tab", tab: "map" }).workspace;
	const failed = run(broken, { kind: "mapped", className: given.hydrology, ticket: 1, view: { shown: "problem", message: "The map could not be read." } }).workspace;
	assert.equal(texts(view(failed)).includes("Reading your files…"), false);
});

test("map (review): the side panel stays out until the map has a topic, so it never says there are none while files are still being read or after a failure", () => {
	const waiting = run(inHydrology, { kind: "tab", tab: "map" }).workspace;
	assert.equal(withClass(view(waiting), "topic-panel").length, 0);
	assert.equal(texts(view(waiting)).includes("No topics yet"), false);
	const failed = run(waiting, { kind: "mapped", className: given.hydrology, ticket: 1, view: { shown: "problem", message: "The map could not be read." } }).workspace;
	assert.equal(withClass(view(failed), "topic-panel").length, 0);
	assert.equal(withClass(view(onMap().workspace), "topic-panel").length, 1);
});

const sidebars = (now: Workspace): string => `${view(now).attrs["data-sidebar"] ?? ""} ${view(now).attrs["data-panel"] ?? ""}`;
const sidebarButton = (now: Workspace): Node => labelled(view(now), "Show or hide sidebar");

test("map (narrow window): the class list stays beside the topic panel while both fit, else either gives way to the other, and a row's label says the pages that a narrow row leaves out", () => {
	const wide = onMap().workspace;
	assert.equal(withClass(view(wide), "topic-panel").length, 1);
	assert.equal(sidebars(wide), "open open");
	const map = run(wide, { kind: "narrow", narrow: true }).workspace;
	assert.equal(sidebars(map), "closed open");
	assert.equal(sidebarButton(map).attrs["aria-pressed"], "false");
	const tile = withClass(view(map), "page-tile")[0] ?? assert.fail("the topic shows no page");
	const reading = run(map, clicked(tile)).workspace;
	assert.equal(reading.tab, "map");
	assert.equal(sidebars(reading), "closed open");
	assert.equal(sidebars(run(reading, { kind: "making", open: true }).workspace), "open closed", "the class list holds the new class's name field");
	assert.equal(sidebars(run(reading, { kind: "making", open: true }, { kind: "making", open: false }).workspace), "closed open", "the source is back once the class is named");
	assert.equal(sidebars(run(reading, { kind: "back" }).workspace), "closed open", "the topic is back once the source is closed");
	for (const open of [map, reading]) {
		const listed = run(open, clicked(sidebarButton(open))).workspace;
		assert.equal(sidebars(listed), "open closed", "the button brings the class list back");
		assert.equal(sidebarButton(listed).attrs["aria-pressed"], "true");
		assert.equal(sidebars(run(listed, clicked(sidebarButton(listed))).workspace), "closed closed");
		assert.equal(sidebars(run(listed, clicked(topicRowNamed(listed, "Base flow"))).workspace), "closed open");
	}
	assert.equal(sidebars(run(map, { kind: "narrow", narrow: false }).workspace), "open open", "a wider window shows both again");
	assert.equal(topicRowNamed(map, "Base flow").attrs["aria-label"], "Base flow, slides 7–12, asked about, linked to another file");
});

test("zoomed in (tight window): the class list is away until its button asks for it and goes once something in it is opened, a wider window shows it as before, nothing about it is saved, and the Map shows its topics before one is opened over them", () => {
	const tight = run(inHydrology, { kind: "narrow", narrow: true }, { kind: "tight", tight: true }).workspace;
	assert.equal(sidebars(tight), "closed closed");
	const listed = run(tight, clicked(sidebarButton(tight)));
	assert.equal(sidebars(listed.workspace), "open closed");
	assert.deepEqual(listed.requests, []);
	assert.equal(sidebars(run(listed.workspace, clicked(sidebarButton(listed.workspace))).workspace), "closed closed");
	assert.equal(sidebars(run(listed.workspace, { kind: "fold", className: given.cellBiology }).workspace), "open closed", "folding a class keeps the list");
	for (const leaves of [{ kind: "pick", className: given.hydrology }, { kind: "home" }, { kind: "fresh" }, { kind: "search", open: true }, { kind: "list-away" }, { kind: "command", command: "tab-files" }] satisfies Message[]) {
		assert.equal(sidebars(run(listed.workspace, leaves).workspace), "closed closed", leaves.kind);
	}
	const failed = run(ask(tight, "What is base flow?").workspace, askFailed, { kind: "fresh" }).workspace;
	const overIt = run(failed, clicked(sidebarButton(failed))).workspace;
	assert.equal(sidebars(run(overIt, clicked(unsavedChat(overIt, "What is base flow?"))).workspace), "closed closed", "a chat whose question failed leaves the list as any chat does");
	const guiding = run(newChatFrom(twoSteps(ask(run(tight, { kind: "mode", mode: "guide" }).workspace, "What is base flow?").workspace)), clicked(sidebarButton(tight))).workspace;
	assert.equal(sidebars(guiding), "open closed");
	assert.equal(sidebars(run(guiding, clicked(guidedRow(guiding))).workspace), "closed closed", "so does a guide put aside");
	assert.equal(sidebars(run(tight, { kind: "making", open: true }).workspace), "open closed", "the class list holds the new class's name field");
	assert.equal(sidebars(run(tight, { kind: "tight", tight: false }, { kind: "narrow", narrow: false }).workspace), "open closed");

	const map = run(onMap().workspace, { kind: "narrow", narrow: true }, { kind: "tight", tight: true }).workspace;
	assert.equal(sidebars(map), "closed closed");
	const topic = run(map, clicked(topicRowNamed(map, "Base flow"))).workspace;
	assert.equal(sidebars(topic), "closed open");
	assert.equal(sidebars(run(topic, { kind: "topic-shut" }).workspace), "closed closed");
});

test("map: Close shuts the topic panel, which stays shut on that class only, and clicking a topic opens it again, the one already chosen and one reached from a chat too", () => {
	const map = onMap().workspace;
	const panels = (now: Workspace): number => withClass(view(now), "topic-panel").length;
	const shut = run(map, clicked(labelled(only(withClass(view(map), "topic-panel")), "Close topic"))).workspace;
	assert.equal(panels(shut), 0);
	assert.equal(sidebars(shut), "open closed");
	assert.deepEqual(withClass(view(shut), "topic-row").filter((row) => row.attrs["aria-current"] !== undefined), []);

	assert.equal(panels(run(shut, { kind: "tab", tab: "files" }, { kind: "tab", tab: "map" }).workspace), 0);
	const elsewhere = run(shut, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(panels(run(elsewhere, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "map" }).workspace), 0);
	const otherMap = run(elsewhere, { kind: "tab", tab: "map" });
	const ticket = otherMap.requests.find((each) => each.call === "courseMap")?.ticket ?? assert.fail("the other class's map was not asked for");
	assert.equal(panels(run(otherMap.workspace, { kind: "mapped", className: given.cellBiology, ticket, view: given.hydrologyMap }).workspace), 1);
	const renamed = run(shut, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.equal(renamed.topicShut["Rivers"], true);

	assert.equal(panels(run(shut, clicked(topicRowNamed(shut, "Base flow"))).workspace), 1);
	const again = run(map, clicked(topicRowNamed(map, "Base flow")), { kind: "topic-shut" }).workspace;
	assert.equal(panels(run(again, clicked(topicRowNamed(again, "Base flow"))).workspace), 1);

	const answered = run(shut, { kind: "tab", tab: "ask" }, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const sits = run(answered, { kind: "sits", reply: 0 }).workspace;
	assert.equal(sits.tab, "map");
	assert.equal(panels(sits), 1);
});

test("the sidebars start at 264px and 360px, stop at their limits whatever they are asked for, and only letting go saves both", () => {
	assert.equal(view(opening).attrs["style"], "--sidebar-width: 264px; --panel-width: 360px");
	const at = (edge: "sidebar" | "panel", width: number): number => run(opening, { kind: "resize", edge, width }).workspace.frame[edge];
	assert.deepEqual([-40, 219, 220, 291.6, 360, 361, 4000].map((width) => at("sidebar", width)), [220, 220, 220, 292, 360, 360, 360]);
	assert.deepEqual([-40, 299, 300, 419.5, 520, 521, 4000].map((width) => at("panel", width)), [300, 300, 300, 420, 520, 520, 520]);
	const moved = run(opening, { kind: "resize", edge: "sidebar", width: 300 }, { kind: "resize", edge: "panel", width: 480 });
	assert.deepEqual(moved.requests, []);
	assert.deepEqual(run(moved.workspace, { kind: "resized" }).requests, [{ call: "setFrame", frame: { sidebar: 300, panel: 480 } }]);
	const edges = (now: Workspace): unknown[] =>
		withClass(view(now), "drag-edge").map(({ attrs }) => [attrs["role"], attrs["aria-label"], attrs["aria-orientation"], attrs["tabindex"], attrs["aria-valuemin"], attrs["aria-valuenow"], attrs["aria-valuemax"], attrs["aria-controls"]]);
	const list = ["separator", "Sidebar width", "vertical", "0", "220", "300", "360", "side"];
	const { frame } = moved.workspace;
	assert.deepEqual(edges({ ...onMap().workspace, frame }), [list, ["separator", "Right sidebar width", "vertical", "0", "300", "480", "520", "topic"]]);
	assert.deepEqual(edges(run({ ...afterAnswers(given.grounded), frame }, { kind: "open", reply: 0, citation: given.notesPage3 }).workspace), [list, ["separator", "Right sidebar width", "vertical", "0", "300", "480", "520", "evidence"]]);
});

test("top bar (approved design): the class with its shape and New chat stand there only while the class list is out of sight, hidden or out of the way, and on Home nothing does", () => {
	const bar = (now: Workspace): string[] => {
		const head = only(withClass(view(now), "head"));
		return [...withClass(head, "swatch").map(() => "shape"), texts(only(withClass(head, "crumb"))), ...withClass(head, "icon-button").map((each) => each.attrs["aria-label"] ?? "")];
	};
	const open = inConversation1();
	assert.deepEqual(bar(open), ["What is base flow?"]);
	const named = ["shape", "Hydrology/What is base flow?", "New chat"];
	assert.deepEqual(bar(sidebarHidden(open)), named);
	const aside = run(open, { kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "narrow", narrow: true }).workspace;
	assert.equal(sidebars(aside), "closed open");
	assert.deepEqual(bar(aside), named);
	assert.deepEqual(bar(sidebarHidden(inHydrology)), ["shape", "Hydrology", "New chat"]);
	assert.deepEqual([bar(loaded), bar(sidebarHidden(loaded))], [[""], [""]]);
	assert.equal(sidebarButton(sidebarHidden(loaded)).attrs["aria-pressed"], "false", "the button is there on Home too");
});

test("the icons around the page (approved design): the class list, the top bar, the right sidebar and the message box draw them with the line of the four page icons", () => {
	const reading = view(readingPictured().workspace);
	const hidden = view(sidebarHidden(inConversation1()));
	const inside = (page: Node, ...places: string[]): Node[] =>
		places.flatMap((place) => {
			const found = withClass(page, place).flatMap((each) => withClass(each, "icon"));
			assert.ok(found.length > 0, `no icon was found in ${place}`);
			return found;
		});
	const thick = (each: Node): string => ((Number(each.attrs["stroke-width"]) * 16) / Number(each.attrs["viewBox"]?.split(" ")[2])).toFixed(2);
	const drawn = [...inside(reading, "tab"), ...inside(reading, "search", "nav-row", "section-head", "class-fold", "add", "source-head", "page-acts", "composer"), ...inside(hidden, "sidebar-button", "chat-name", "head-actions")];
	assert.deepEqual([...new Set(drawn.map(thick))], ["1.17"]);
});

test("a class's New chat button says New chat on hover, however long the class's name, and names its class to a screen reader", () => {
	assert.equal(labelled(view(inHydrology), `New chat in ${given.hydrology}`).attrs["data-tip"], "New chat");
});

test("hiding the class list is saved and showing it too: also when a new class or a rename in it brings it back, but not when a small window puts it out of the way, and renaming a file leaves it hidden", () => {
	const saves = (now: Workspace, ...messages: Message[]): (boolean | undefined)[] => run(now, ...messages).requests.flatMap((each) => (each.call === "setFrame" ? [each.frame.sidebarHidden] : []));
	const open = inConversation1();
	const press: Message = { kind: "sidebar" };
	const cite: Message = { kind: "open", reply: 0, citation: given.notesPage3 };
	assert.deepEqual(saves(open, press, press, { kind: "command", command: "toggle-sidebar" }), [true, false, true]);
	assert.deepEqual(saves(open, cite, { kind: "narrow", narrow: true }, press), [], "it steps aside and comes back by itself");
	assert.deepEqual(saves(sidebarHidden(open), cite, { kind: "narrow", narrow: true }, press), [false]);

	const hidden = sidebarHidden(open);
	assert.deepEqual(saves(hidden, { kind: "making", open: true }, { kind: "making", open: false }), [false]);
	assert.deepEqual(saves(hidden, { kind: "rename-start", target: { kind: "chat", className: given.hydrology, conversation: 1 } }), [false]);
	assert.deepEqual(saves(open, { kind: "making", open: true }), [], "it is there already");
	const file: Message = { kind: "rename-start", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } };
	assert.equal(sidebars(run(hidden, { kind: "tab", tab: "files" }, file).workspace), "closed closed", "the name field is on the Files page");
});

test("each edge comes after the headers it lies over: the window's drag areas count in page order, so a header drawn later would move the window instead", () => {
	const reading = run(afterAnswers(given.grounded), { kind: "open", reply: 0, citation: given.notesPage3 }).workspace;
	for (const [now, head] of [[reading, "source-head"], [onMap().workspace, "topic-head"]] as const) {
		const parts = nodes(view(now), ({ attrs }) => ["titlebar", "icon-button sidebar-button", "head", "drag-edge", head].includes(attrs["class"] ?? ""));
		assert.deepEqual(parts.map(({ attrs }) => attrs["data-edge"] ?? attrs["class"]), ["titlebar", "icon-button sidebar-button", "head", "sidebar", head, "panel"]);
	}
});

test("new class (narrow window): opening a source, a topic, a file or another tab closes the name field, so the class list makes room for what opened", () => {
	const naming = (now: Workspace): Workspace => {
		const open = run(now, { kind: "narrow", narrow: true }, { kind: "making", open: true }).workspace;
		assert.equal(sidebars(open), "open closed");
		return open;
	};
	const answered = afterAnswers(given.grounded);
	const cite: Message = { kind: "open", reply: 0, citation: given.grounded.citations[0] ?? assert.fail("the answer cites nothing") };
	const file: Message = { kind: "open-file", id: "d-1c0a", page: 1 };
	const files: Message = { kind: "tab", tab: "files" };
	const ask: Message = { kind: "tab", tab: "ask" };
	const opened: Record<string, Workspace> = {
		"a citation": run(naming(answered), cite).workspace,
		"a topic": run(naming(onMap().workspace), clicked(topicRowNamed(onMap().workspace, "Base flow"))).workspace,
		"a file": run(naming(run(inHydrology, files).workspace), file).workspace,
		"back to the tab with an open source": run(naming(run(answered, cite, files).workspace), ask).workspace,
		"a drop, back to the tab with an open file": run(naming(run(inHydrology, files, file, ask).workspace), { kind: "drop", paths: ["/tmp/week-1.pdf"] }).workspace,
	};
	for (const [what, now] of Object.entries(opened)) {
		assert.equal(now.making, false, what);
		assert.equal(sidebars(now), "closed open", what);
	}
});

test("rename from the chat's title (narrow window): the class list comes back with the field while a source is open, and opening a source, a file or a topic closes the field", () => {
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const cite: Message = { kind: "open", reply: 0, citation: given.grounded.citations[0] ?? assert.fail("the answer cites nothing") };
	const renaming = (now: Workspace): Workspace => run(now, { kind: "sidebar" }, { kind: "narrow", narrow: true }, { kind: "rename-start", target: chat }).workspace;
	const reading = run(inConversation1(), cite).workspace;
	const named = renaming(reading);
	assert.deepEqual([view(reading).attrs["data-panel"], sidebars(named)], ["open", "open closed"]);
	assert.equal(withClass(view(named), "rename").length, 1);
	assert.equal(view(run(named, { kind: "rename-cancel" }).workspace).attrs["data-panel"], "open", "the source is back once the field closes");

	const file: Message = { kind: "open-file", id: "d-1c0a", page: 1 };
	const topic = clicked(topicRowNamed(onMap().workspace, "Base flow"));
	const answered = run(onMap().workspace, { kind: "tab", tab: "ask" }, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	for (const opened of [run(named, cite).workspace, run(renaming(inConversation1()), file).workspace, run(renaming(onMap().workspace), topic).workspace, run(renaming(answered), { kind: "sits", reply: 0 }).workspace]) {
		assert.equal(opened.renaming, undefined);
		assert.equal(view(opened).attrs["data-panel"], "open");
	}
	const shelf: Message = { kind: "rename-start", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } };
	const besideFile = run(inHydrology, { kind: "narrow", narrow: true }, file, shelf, file).workspace;
	assert.ok(besideFile.renaming, "a file is renamed on the Files page, so its field stays");
	assert.equal(view(besideFile).attrs["data-panel"], "open");
});

test("new class (narrow window): Show or hide sidebar hides the class list with the name field and puts the open source back, and pressed again shows the field", () => {
	const reading = run(afterAnswers(given.grounded), { kind: "narrow", narrow: true }, { kind: "open", reply: 0, citation: given.notesPage3 }).workspace;
	const naming = run(reading, { kind: "making", open: true }).workspace;
	assert.equal(sidebars(naming), "open closed");
	const hidden = run(naming, clicked(sidebarButton(naming))).workspace;
	assert.equal(sidebars(hidden), "closed open");
	const back = run(hidden, clicked(sidebarButton(hidden))).workspace;
	assert.equal(sidebars(back), "open closed");
	assert.equal(withClass(view(back), "make").length, 1);
});

test("deleting a chat hides it at once, asks the library to delete only after the hold, and Undo before that deletes nothing (brief: Undo after every delete)", () => {
	const chatList = listed(inHydrology, given.hydrology, inHydrology.lists[given.hydrology]?.newest ?? 0, given.hydrologyConversations);
	const target = { kind: "chat", className: given.hydrology, conversation: 1 } as const;

	assert.equal(showsChat(chatList, given.hydrology, 1), true);
	const removed = run(chatList, { kind: "remove", target });
	assert.equal(showsChat(removed.workspace, given.hydrology, 1), false, "the deleted chat still shows in the sidebar");
	assert.equal(showsChat(removed.workspace, given.hydrology, 2), true, "another chat vanished with it");
	const id = removed.workspace.ticket;
	assert.deepEqual(removed.requests.filter((each) => each.call !== "hold"), []);
	assert.ok(removed.requests.some((each) => each.call === "hold" && each.id === id));
	assert.equal(removed.workspace.toast?.text.startsWith("Deleted"), true);

	const undone = run(removed.workspace, { kind: "undo" }, { kind: "expired", id });
	assert.deepEqual(undone.requests, []);
	assert.deepEqual(undone.workspace.pending, []);
	assert.equal(showsChat(undone.workspace, given.hydrology, 1), true, "Undo did not bring the chat back to the sidebar");

	const expired = run(removed.workspace, { kind: "expired", id });
	assert.deepEqual(expired.requests, [{ call: "deleteConversation", className: given.hydrology, conversation: 1, id }]);
});

test("a delete waits as long as its Undo is attended to and seven seconds more, and is sent once, also when the window closes", () => {
	const removed = run(inHydrology, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	const id = removed.ticket;
	const deletes = [{ call: "deleteConversation", className: given.hydrology, conversation: 1, id }];
	const [on, off, over]: Message[] = [{ kind: "attend", on: true }, { kind: "attend", on: false }, { kind: "expired", id }];
	assert.ok(on && off && over);

	const kept = run(removed, on, over, on);
	assert.deepEqual(kept.requests, []);
	assert.deepEqual(kept.workspace.toast?.undo, { kind: "restore" });
	const undone = run(kept.workspace, { kind: "undo" }, off, over);
	assert.deepEqual([undone.requests, undone.workspace.pending], [[], []]);

	const left = run(kept.workspace, off);
	assert.deepEqual(left.requests, [{ call: "hold", id, ms: 7000 }]);
	const gone = run(left.workspace, over);
	assert.deepEqual(gone.requests, deletes);
	assert.equal(gone.workspace.toast, undefined);
	const early = run(removed, on, off, over).workspace;
	assert.deepEqual(early.toast?.undo, { kind: "restore" }, "the first seven seconds do not cut the new ones short");
	assert.deepEqual(run(early, over).requests, deletes);

	assert.deepEqual(run(kept.workspace, { kind: "closing" }, off, over).requests, deletes);
});

const chatIn = (className: string, conversation: number): Target => ({ kind: "chat", className, conversation });
const classTarget = (name: string): Target => ({ kind: "class", name });
const offered = (now: Workspace): (string | undefined)[] => withClass(view(now), "toast-undo").map((each) => each.attrs["aria-label"]);
const chatMoved = (from: string, number: number, to: string, conversation: number, undoing = false): Message[] => [
	...(undoing ? [] : [{ kind: "move-chat", className: from, conversation: number, to } as const]),
	{ kind: "moved", from, number, undoing, view: { shown: "moved", className: to, conversation } },
];
const trade = "Medieval Trade";
const sentDeletes = (requests: Request[]): Request[] => requests.filter((each) => each.call.startsWith("delete"));

test("whatever else has to be said, a delete keeps its Undo", () => {
	const removed = run(inHydrology, { kind: "remove", target: classTarget(given.cellBiology) }).workspace;
	const said: [string, Workspace, Message[], string][] = [
		["a wrong file dropped", removed, [{ kind: "drop", paths: ["/a/readme.txt"] }], "Only PDF and PowerPoint files can be added."],
		["a refused class name", removed, [{ kind: "made", view: { shown: "problem", message: "You already have a class with that name." } }], "You already have a class with that name."],
		["a finished sign-in", { ...removed, signIn: "running", claude: { state: "signed-out" } }, [{ kind: "signInEnded", end: "signed-in" }, { kind: "status", view: { shown: "ready", claude: { state: "ready", email: "you@example.com", plan: "max" } } }], "Signed in to Claude. Fathom is ready to answer."],
		["a chat move", removed, chatMoved(given.hydrology, 1, trade, 4), `Moved this chat to ${trade}`],
	];
	for (const [what, before, messages, words] of said) {
		const told = run(before, ...messages);
		assert.ok(noticesOf(told.workspace).some((each) => each.text.includes(words)), what);
		assert.ok(offered(told.workspace).includes(`Undo: Deleted ${given.cellBiology}`), what);
		assert.deepEqual(sentDeletes(told.requests), [], what);
		const back = run(told.workspace, { kind: "undo", id: removed.ticket });
		assert.ok(classNamed(back.workspace).includes(given.cellBiology), what);
		assert.deepEqual(back.workspace.pending, [], what);
	}
});

test("each delete keeps its own Undo and time: undoing one leaves the others, what was only said is added to the newest, holding holds all, and closing sends all", () => {
	const [one, two, three] = [1, 2, 3].map((number): Message => ({ kind: "remove", target: chatIn(given.hydrology, number) }));
	assert.ok(one && two && three);
	const all = run(listedHydrology, one, two, three);
	assert.deepEqual(sentDeletes(all.requests), []);
	const ids = noticesOf(all.workspace).map((each) => each.id);
	const [first = 0, second = 0, third = 0] = ids;
	const names = offered(all.workspace);
	assert.equal(new Set(names).size, 3);
	assert.equal(names[0], `Undo: ${all.workspace.toast?.text ?? ""}`, "the newest is the first in the page and the lowest on screen");

	const middle = run(all.workspace, { kind: "undo", id: second }).workspace;
	assert.deepEqual(middle.pending.map((held) => held.id), [first, third]);
	assert.deepEqual(offered(middle), [names[0], names[2]]);
	assert.equal(showsChat(middle, given.hydrology, 2), true);

	const over = run(all.workspace, { kind: "expired", id: first });
	assert.deepEqual(over.requests, [{ call: "deleteConversation", className: given.hydrology, conversation: 1, id: first }]);
	assert.deepEqual(offered(over.workspace), names.slice(0, 2));
	assert.deepEqual(run(over.workspace, { kind: "undo", id: first }).workspace, over.workspace, "an Undo pressed as it goes does nothing");
	const newestFirst = run(all.workspace, { kind: "expired", id: third }).workspace;
	assert.deepEqual(offered(newestFirst), names.slice(1));

	const told = run(all.workspace, { kind: "drop", paths: ["/a/readme.txt"] });
	assert.deepEqual(told.requests, [{ call: "hold", id: third, ms: 7000 }]);
	assert.deepEqual(told.workspace.earlier, all.workspace.earlier);
	assert.deepEqual(offered(told.workspace), names, "the button keeps its name");

	const kept = run(all.workspace, { kind: "attend", on: true }, ...ids.map((id): Message => ({ kind: "expired", id })));
	assert.deepEqual(kept.requests, []);
	const joined = run(kept.workspace, ...chatMoved(given.cellBiology, 1, trade, 4), { kind: "expired", id: kept.workspace.ticket + 1 }).workspace;
	assert.equal(offered(joined).length, 4, "one that comes while the others are held is held with them");
	const left = run(kept.workspace, { kind: "attend", on: false });
	assert.deepEqual(left.requests, ids.map((id) => ({ call: "hold", id, ms: 7000 })));
	assert.equal(sentDeletes(run(left.workspace, ...ids.map((id): Message => ({ kind: "expired", id }))).requests).length, 3);
	assert.deepEqual(run(kept.workspace, { kind: "closing" }).requests.map((each) => "id" in each && each.id), ids);
});

test("a chat deleted and then its class: each Undo brings back its own, the chat with the class if it was undone first, and the class's delete takes the chat's Undo with it", () => {
	const both = run(listedHydrology, { kind: "remove", target: chatIn(given.hydrology, 1) }, { kind: "remove", target: classTarget(given.hydrology) }).workspace;
	const [chat = 0, whole = 0] = noticesOf(both).map((each) => each.id);
	assert.equal(offered(both).length, 2);

	const classBack = run(both, { kind: "undo", id: whole }).workspace;
	assert.equal(showsChat(classBack, given.hydrology, 1), false);
	assert.equal(offered(classBack).length, 1);
	assert.equal(showsChat(run(classBack, { kind: "undo", id: chat }).workspace, given.hydrology, 1), true);

	const chatFirst = run(both, { kind: "undo", id: chat }).workspace;
	assert.equal(classNamed(chatFirst).includes(given.hydrology), false, "the class stays deleted");
	assert.match(chatFirst.toast?.text ?? "", new RegExp(`^Deleted ${given.hydrology}\\. “[^”]+” comes back with it\\.$`));
	assert.equal(showsChat(run(chatFirst, { kind: "undo", id: whole }).workspace, given.hydrology, 1), true);

	const gone = run(both, { kind: "expired", id: whole });
	assert.deepEqual(gone.requests, [
		{ call: "deleteConversation", className: given.hydrology, conversation: 1, id: chat },
		{ call: "deleteClass", name: given.hydrology, id: whole },
	]);
	assert.deepEqual(offered(gone.workspace), []);
});

test("what is said beside an Undo stays as long as any other notice, however little time the Undo had left", () => {
	const deleted = run(inHydrology, { kind: "remove", target: chatIn(given.hydrology, 1) }).workspace;
	const id = deleted.toast?.id ?? 0;
	const said = run(deleted, { kind: "questionProblem", action: "save" });
	assert.match(said.workspace.toast?.text ?? "", /^Deleted .+ Fathom couldn\u2019t save this question/);
	assert.ok(said.requests.some((each) => each.call === "hold" && each.id === id && each.ms === 7000));
	const kept = run(said.workspace, { kind: "expired", id });
	assert.equal(kept.workspace.toast?.text, said.workspace.toast?.text, "it does not go with the time the Undo had left");
	assert.deepEqual(sentDeletes(kept.requests), []);
	assert.equal(sentDeletes(run(kept.workspace, { kind: "expired", id }).requests).length, 1);
});

test("a chat moved twice: its first Undo is offered again once the second move is undone, for the chat where it then is, and goes with the second when that can no longer be undone", () => {
	const twice = run(listedHydrology, ...chatMoved(given.hydrology, 1, given.cellBiology, 5), ...chatMoved(given.cellBiology, 5, trade, 7)).workspace;
	const [first = 0, second = 0] = noticesOf(twice).map((each) => each.id);
	assert.equal(offered(twice).length, 1);
	assert.equal(run(twice, { kind: "undo", id: first }).workspace, twice);
	const waited = run(twice, { kind: "expired", id: first }).workspace;

	const undoing = run(waited, { kind: "undo", id: second });
	assert.deepEqual(undoing.requests.filter((each) => each.call !== "hold"), [{ call: "moveConversation", className: trade, conversation: 7, to: given.cellBiology, undoing: true, want: 5 }]);
	const returned = run(undoing.workspace, ...chatMoved(trade, 7, given.cellBiology, 6, true));
	const back = returned.workspace;
	assert.ok(returned.requests.some((each) => each.call === "hold" && each.id === first), "it has its full time again");
	assert.deepEqual(run(back, { kind: "undo", id: first }).requests.at(-1), { call: "moveConversation", className: given.cellBiology, conversation: 6, to: given.hydrology, undoing: true, want: 1 });

	const refused = run(undoing.workspace, { kind: "moved", from: trade, number: 7, undoing: true, view: { shown: "problem", message: "The library is busy." } }).workspace;
	assert.deepEqual(offered(refused), [], "the chat is not where the first Undo would look for it");
	assert.deepEqual(noticesOf(refused).filter((each) => each.undo !== undefined), [], "and no hidden notice stays behind");
	assert.deepEqual(noticesOf(run(waited, { kind: "expired", id: second }).workspace), []);
});

test("the Undo of a move is not offered while its chat or the class it came from is deleted, comes back with either, goes with them for good, and still takes the chat out of a class deleted since", () => {
	const moved = run(listedHydrology, ...chatMoved(given.hydrology, 1, given.cellBiology, 5)).workspace;
	const move = moved.toast?.id ?? 0;
	for (const target of [chatIn(given.cellBiology, 5), classTarget(given.hydrology)]) {
		const deleted = run(moved, { kind: "remove", target }, { kind: "expired", id: move }).workspace;
		const id = deleted.toast?.id ?? 0;
		assert.deepEqual(offered(deleted), [`Undo: ${deleted.toast?.text ?? ""}`]);
		const back = run(deleted, { kind: "undo", id });
		assert.deepEqual(offered(back.workspace), offered(moved));
		assert.ok(back.requests.some((each) => each.call === "hold" && each.id === move));
		assert.equal(run(back.workspace, { kind: "undo" }).requests.at(-1)?.call, "moveConversation");
		const gone = run(deleted, { kind: "expired", id });
		assert.equal(sentDeletes(gone.requests).length, 1);
		assert.deepEqual(noticesOf(gone.workspace), []);
	}

	const deleted = run(moved, { kind: "remove", target: classTarget(given.cellBiology) }).workspace;
	const id = deleted.ticket;
	assert.equal(offered(deleted).length, 2);
	const out = run(deleted, { kind: "undo", id: move }, ...chatMoved(given.cellBiology, 5, given.hydrology, 1, true));
	assert.equal(out.requests.some((each) => each.call === "moveConversation" && each.to === given.hydrology), true);
	assert.equal(classNamed(out.workspace).includes(given.cellBiology), false);
	assert.deepEqual(noticesOf(run(deleted, { kind: "expired", id }).workspace), [], "once the class is gone the chat cannot be moved out of it");
});

test("two chats in one deleted class, each undone, are both named in the class's notice", () => {
	const all = run(listedHydrology, { kind: "remove", target: chatIn(given.hydrology, 1) }, { kind: "remove", target: chatIn(given.hydrology, 2) }, { kind: "remove", target: classTarget(given.hydrology) }).workspace;
	const [one, two] = noticesOf(all);
	assert.ok(one && two);
	const back = run(all, { kind: "undo", id: one.id }, { kind: "undo", id: two.id }).workspace;
	const [first, second] = [one, two].map((each) => each.text.replace("Deleted ", ""));
	assert.equal(back.toast?.text, `Deleted ${given.hydrology}. ${first ?? ""} comes back with it. ${second ?? ""} comes back with it.`);
});

test("Undo of a move follows its own chat when another chat has taken the number it had, whichever is undone first", () => {
	const swapped = run(listedHydrology, ...chatMoved(given.hydrology, 5, given.cellBiology, 7), ...chatMoved(given.cellBiology, 6, given.hydrology, 5)).workspace;
	const [first = 0, second = 0] = noticesOf(swapped).map((each) => each.id);
	assert.equal(offered(swapped).length, 2, "two chats that changed places can each go back");
	const back = run(swapped, { kind: "undo", id: first }, ...chatMoved(given.cellBiology, 7, given.hydrology, 6, true)).workspace;
	assert.deepEqual(run(back, { kind: "undo", id: second }).requests.at(-1), { call: "moveConversation", className: given.hydrology, conversation: 5, to: given.cellBiology, undoing: true, want: 6 });

	const other = run(swapped, { kind: "undo", id: second }, ...chatMoved(given.hydrology, 5, given.cellBiology, 6, true)).workspace;
	assert.deepEqual(run(other, { kind: "undo", id: first }).requests.at(-1), { call: "moveConversation", className: given.cellBiology, conversation: 7, to: given.hydrology, undoing: true, want: 5 });

	const third = run(swapped, ...chatMoved(given.cellBiology, 7, trade, 1), ...chatMoved(given.hydrology, 8, given.cellBiology, 7), { kind: "remove", target: chatIn(given.cellBiology, 7) }).workspace;
	const gone = run(third, { kind: "expired", id: third.ticket }).workspace;
	assert.ok(noticesOf(gone).some((each) => each.id === first), "a delete of the chat that took the number leaves the first chat's Undo alone");
});

test("a chat moved away and back to its number: the newest Undo is offered, no notice stays for ever, and what is said meanwhile is on screen", () => {
	const round = run(listedHydrology, ...chatMoved(given.hydrology, 3, given.cellBiology, 3), ...chatMoved(given.cellBiology, 3, given.hydrology, 3)).workspace;
	const [first = 0, second = 0] = noticesOf(round).map((each) => each.id);
	assert.equal(offered(round).length, 1);
	assert.deepEqual(noticesOf(run(round, { kind: "expired", id: first }, { kind: "expired", id: second }).workspace), []);

	const undoing = run(round, { kind: "undo", id: second });
	assert.deepEqual(undoing.requests, [{ call: "moveConversation", className: given.hydrology, conversation: 3, to: given.cellBiology, undoing: true, want: 3 }]);
	assert.deepEqual(offered(undoing.workspace), [], "the first is not offered until the chat is back");
	const told = run(undoing.workspace, { kind: "drop", paths: ["/a/readme.txt"] }).workspace;
	assert.deepEqual(withClass(view(told), "toast-text").map(texts), ["Only PDF and PowerPoint files can be added."]);
	const back = run(told, ...chatMoved(given.hydrology, 3, given.cellBiology, 3, true)).workspace;
	assert.deepEqual(run(back, { kind: "undo", id: first }).requests.at(-1), { call: "moveConversation", className: given.cellBiology, conversation: 3, to: given.hydrology, undoing: true, want: 3 });
});

test("a class's delete waits until a chat being moved out of it by Undo is out, and if that is refused the class keeps its Undo for its full time, also when the window closes meanwhile", () => {
	const both = run(listedHydrology, ...chatMoved(given.hydrology, 1, given.cellBiology, 5), { kind: "remove", target: classTarget(given.cellBiology) }).workspace;
	const [move = 0, whole = 0] = noticesOf(both).map((each) => each.id);
	const over: Message = { kind: "expired", id: whole };
	const leaving = run(both, { kind: "undo", id: move });
	const waited = run(leaving.workspace, over);
	assert.deepEqual(waited.requests, [{ call: "hold", id: whole, ms: 7000 }]);
	assert.deepEqual(run(waited.workspace, { kind: "closing" }).requests, [], "the class is kept rather than a chat that may still be in it");
	const typed = { ...waited.workspace, drafts: { [given.cellBiology]: "What is a cell wall?" } };
	assert.deepEqual(run(typed, { kind: "closing" }).workspace.drafts, typed.drafts, "and so are the words typed in it");
	const out = run(waited.workspace, ...chatMoved(given.cellBiology, 5, given.hydrology, 1, true));
	assert.deepEqual(sentDeletes(run(out.workspace, { kind: "closing" }).requests), [{ call: "deleteClass", name: given.cellBiology, id: whole }]);

	const refused = run(leaving.workspace, { kind: "moved", from: given.cellBiology, number: 5, undoing: true, view: { shown: "problem", message: "The library is busy." } });
	assert.ok(refused.requests.some((each) => each.call === "hold" && each.id === whole));
	assert.deepEqual(sentDeletes(run(refused.workspace, over).requests), []);
	assert.equal(classNamed(run(refused.workspace, { kind: "undo", id: whole }).workspace).includes(given.cellBiology), true);
});

test("a new class named like a deleted one that a chat is still being moved out of waits for that move (issue 894), and if the move is refused the deleted class stays with its Undo and the student is told", () => {
	const both = run(listedHydrology, ...chatMoved(given.hydrology, 1, given.cellBiology, 5), { kind: "remove", target: classTarget(given.cellBiology) }).workspace;
	const [move = 0, whole = 0] = noticesOf(both).map((each) => each.id);
	const again = run(both, { kind: "undo", id: move }, { kind: "making", open: true });
	const made = run(again.workspace, { kind: "make", name: given.cellBiology });
	assert.deepEqual(made.requests.filter((each) => each.call !== "hold"), [], "the library still has the deleted class");
	assert.match(spoken(made.workspace), /The new class is made as soon as Fathom finishes what it is doing\.$/);
	const out = run(made.workspace, ...chatMoved(given.cellBiology, 5, given.hydrology, 1, true));
	assert.deepEqual(out.requests.filter((each) => each.call === "deleteClass" || each.call === "addClass"), [
		{ call: "deleteClass", name: given.cellBiology, id: whole },
		{ call: "addClass", name: given.cellBiology },
	]);

	const refused = run(made.workspace, { kind: "moved", from: given.cellBiology, number: 5, undoing: true, view: { shown: "problem", message: "The library is busy." } });
	assert.deepEqual(refused.requests.filter((each) => each.call === "deleteClass" || each.call === "addClass"), []);
	assert.equal(texts(only(withClass(view(refused.workspace), "refused"))), `The \u201c${given.cellBiology}\u201d you deleted is still there. The new class can be made once its Undo is gone.`);
	assert.equal(noticesOf(refused.workspace).some((each) => each.id === whole && each.undo !== undefined), true);
});

test("a class renamed to the name of one waiting to be deleted, in the same or other capitals, is renamed after that delete, and another name leaves it its Undo", () => {
	const removed = run(inHydrology, { kind: "remove", target: classTarget(given.cellBiology) }).workspace;
	const renamedTo = (name: string): ReturnType<typeof run> => run(removed, { kind: "rename-start", target: classTarget(given.hydrology) }, { kind: "rename", name });
	for (const name of [given.cellBiology, given.cellBiology.toUpperCase()]) {
		const step = renamedTo(name);
		assert.deepEqual(step.requests, [
			{ call: "deleteClass", name: given.cellBiology, id: removed.ticket },
			{ call: "renameClass", name: given.hydrology, to: name },
		]);
		assert.deepEqual(noticesOf(step.workspace), []);
	}
	const other = renamedTo("Rivers");
	assert.deepEqual(sentDeletes(other.requests), []);
	assert.equal(offered(other.workspace).length, 1);
});

test("a notice without a button is said beside an Undo, which stays seven seconds more", () => {
	const removed = run(inHydrology, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	const id = removed.ticket;
	const words = "Only PDF and PowerPoint files can be added.";
	const told = run(removed, { kind: "drop", paths: ["/a/readme.txt"] });
	assert.equal(told.workspace.toast?.text, `${removed.toast?.text ?? ""}. ${words}`);
	assert.deepEqual(told.requests, [{ call: "hold", id, ms: 7000 }]);
	const later = run(told.workspace, { kind: "drop", paths: ["/a/readme.txt"] }, { kind: "expired", id }, { kind: "expired", id }).workspace;
	assert.equal(later.toast?.text, told.workspace.toast.text, "the same words are not said twice");
	assert.deepEqual(run(later, { kind: "undo" }).workspace.pending, []);
});

test("a chat dragged to another class is moved at once, and Undo moves it back asking for its original number (brief: dragging a chat onto a class moves it)", () => {
	const moving = run(loaded, { kind: "move-chat", className: given.hydrology, conversation: 2, to: given.cellBiology });
	assert.deepEqual(moving.requests, [{ call: "moveConversation", className: given.hydrology, conversation: 2, to: given.cellBiology, undoing: false }]);

	const done = run(
		moving.workspace,
		{ kind: "moved", from: given.hydrology, number: 2, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } },
	);
	assert.equal(done.workspace.toast?.text, `Moved this chat to ${given.cellBiology}`);
	const back = run(done.workspace, { kind: "undo" });
	assert.deepEqual(back.requests, [{ call: "moveConversation", className: given.cellBiology, conversation: 5, to: given.hydrology, undoing: true, want: 2 }]);

	assert.deepEqual(run(loaded, { kind: "move-chat", className: given.hydrology, conversation: 2, to: given.hydrology }).requests, []);
});

test("a chat moved away while Home or another class is open leaves its old class, what is open stays, and Undo brings it back", () => {
	const saved = summaries(given.hydrologyConversations);
	const [oldest] = saved;
	assert.ok(oldest);
	const rest = saved.slice(1);
	const relisted = (moved: { workspace: Workspace; requests: Request[] }, inHydrology: ConversationSummary[], inTrade: ConversationSummary[]): Workspace => {
		const asks = moved.requests.flatMap((each) => (each.call === "listConversations" ? [each] : []));
		return run(moved.workspace, ...asks.map(({ className, ticket }): Message => ({ kind: "listed", className, ticket, view: { shown: "conversations", className, conversations: className === given.hydrology ? inHydrology : inTrade } }))).workspace;
	};
	const rows = (now: Workspace): number[] => withClass(view(now), "class").map((each) => withClass(each, "chat-item").length);
	const reading = run(pick(inConversation1(), given.cellBiology).workspace, { kind: "openPage", file: "cell-structure.pdf", unit: "page", page: 1, passage: given.notesPage3.passageId }).workspace;
	assert.ok(reading.reading);
	for (const away of [run(inConversation1(), { kind: "home" }).workspace, reading]) {
		assert.deepEqual(rows(away), [3, 0, 0]);
		const gone = run(away, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 7 } });
		const there = relisted(gone, rest, [{ ...oldest, number: 7 }]);
		assert.deepEqual(rows(there), [2, 1, 0], "the moved chat is still in its old class");
		assert.deepEqual([there.chosen, there.tab, there.reading], [away.chosen, away.tab, away.reading]);
		assert.deepEqual(questions(view(pick(there, given.hydrology).workspace)), []);

		const undone = run(there, { kind: "undo" }, { kind: "moved", from: "Medieval Trade", number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } });
		const back = relisted(undone, saved, []);
		assert.deepEqual(rows(back), [3, 0, 0]);
		assert.equal(showsChat(back, given.hydrology, 1), true);
	}
});

test("until a chat move or a class rename is answered, nothing that would find the wrong chat or a class that is gone is sent, and typed words stay", () => {
	const elsewhere = { kind: "file", className: "Medieval Trade", id: "d-other", filename: "towns.pdf" } as const;
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const importing = run(pick(loaded, given.cellBiology).workspace, { kind: "drop", paths: ["/a/long.pdf"] }).workspace;
	const start = run(importing, { kind: "asked", view: given.answered(given.solvedExample) }).workspace;
	const solved = { ...pick(start, given.hydrology).workspace, talks: afterAnswers(given.solvedExample).talks };
	const typed = run(solved, { kind: "draft", question: "What is base flow?" }).workspace;
	const waits: Message[] = [
		{ kind: "remove", target: chat },
		{ kind: "remove", target: { kind: "class", name: given.hydrology } },
		{ kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" },
		{ kind: "rename-start", target: chat },
		{ kind: "send", question: "What is base flow?" },
		{ kind: "check", reply: 0, answer: "0.2 million" },
		{ kind: "review", message: { kind: "begin", className: given.hydrology } },
		{ kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } },
	];
	const moving = run(typed, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" });
	assert.equal(moving.workspace.toast, undefined, "files being added hold no change up");
	const renaming = run(typed, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Water" });
	assert.equal(renaming.workspace.toast, undefined);
	for (const [change, sent, call] of [["move", moving, "moveConversation"], ["rename", renaming, "renameClass"]] as const) {
		assert.deepEqual(sent.requests.filter((each) => each.call !== "hold").map((each) => each.call), [call]);
		for (const message of waits) {
			const tried = run(sent.workspace, message);
			assert.deepEqual(tried.requests.filter((each) => each.call !== "hold"), [], `${message.kind} was sent while a ${change} was waiting`);
			assert.equal(tried.workspace.toast?.text, "Wait for Hydrology to finish what it is doing, then try again.");
			assert.equal(draftOf(tried.workspace, given.hydrology), "What is base flow?");
			assert.deepEqual(tried.workspace.pending, []);
		}
		assert.equal(run(sent.workspace, { kind: "remove", target: elsewhere }).workspace.pending.length, change === "move" ? 0 : 1, "a class that takes no part in a rename waited for it");
	}

	const answered = [
		run(moving.workspace, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "problem", message: "No." } }),
		run(renaming.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "problem", message: "No." } }),
	];
	for (const { workspace } of answered) {
		assert.equal(run(workspace, { kind: "remove", target: chat }).workspace.pending.length, 1, "the class still waits after the answer came");
	}
	const water = run(renaming.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } }).workspace;
	assert.ok(run(water, { kind: "send", question: "What is base flow?" }).requests.some((each) => each.call === "ask" && each.className === "Water"));
});

test("a chat that moved leaves its old class at once, so its old number cannot be used to delete the next new chat", () => {
	const target = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const done = run(listedHydrology, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 7 } }).workspace;
	assert.equal(showsChat(listedHydrology, given.hydrology, target.conversation), true);
	assert.equal(showsChat(done, given.hydrology, target.conversation), false, "the moved chat is still offered in its old class until the list comes");
});

test("a waiting move is said beside an Undo and leaves it there, and Undo of a move and a rename behind Review say that they wait too", () => {
	const elsewhere = { kind: "chat", className: given.cellBiology, conversation: 1 } as const;
	const checking = run(reviewing(1), answerCard).workspace;
	const deleted = run(inHydrology, { kind: "remove", target: elsewhere }).workspace;
	const both = { ...deleted, review: checking.review };
	const moving = run(both, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }).workspace;
	assert.deepEqual(moving.toast, { ...deleted.toast, holds: 2, name: deleted.toast?.text, text: `${deleted.toast?.text ?? ""}. This chat moves as soon as Fathom finishes what it is doing.` });
	assert.deepEqual(run(moving, { kind: "undo" }).workspace.pending, []);
	const alreadySaid = { ...both, toast: deleted.toast && { ...deleted.toast, told: "Your question was not answered." } };
	const added = run({ ...alreadySaid, toast: alreadySaid.toast && { ...alreadySaid.toast, attended: true, holds: 2 } }, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }).workspace;
	assert.equal(spoken(added), "This chat moves as soon as Fathom finishes what it is doing.", "the added words are read aloud");
	assert.deepEqual([added.toast?.attended, added.toast?.holds], [true, 3], "the notice stays while it is read, and seven seconds more for the added words");

	const done = run(inHydrology, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 7 } }).workspace;
	assert.equal(run({ ...done, review: checking.review }, { kind: "undo" }).workspace.toast?.text, "This chat moves back as soon as Fathom finishes what it is doing.");
	const failedSaid = { ...done, toast: done.toast && { ...done.toast, told: "Your question was not answered." }, changing: [{ renamed: given.hydrology }] };
	assert.equal(spoken(run(failedSaid, { kind: "undo" }).workspace), "Wait for Hydrology to finish what it is doing, then press Undo again.", "why Undo waits is read aloud");

	const renamed = run(checking, { kind: "rename-start", target: { kind: "class", name: given.cellBiology } }, { kind: "rename", name: "Cells" });
	assert.equal(renamed.workspace.toast?.text, "The new name is saved as soon as Fathom finishes what it is doing.");
});

test("while a class rename waits, no file, review question or answer is sent under the old name, and each can be sent once it is done", () => {
	const renamingIn = (start: Workspace): Workspace => ({ ...start, changing: [{ renamed: given.hydrology }] });
	const done: Message = { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } };
	const oldName = (requests: Request[]): Request[] => requests.filter((each) => "className" in each && each.className === given.hydrology);
	const waits = "Wait for Hydrology to finish what it is doing, then try again.";
	const paths = ["/a/notes.pdf"];

	const answering = run(renamingIn(reviewing(1)), answerCard);
	assert.deepEqual(answering.requests.filter((each) => each.call !== "hold"), [], "an answer was sent while the rename was waiting");
	assert.equal(answering.workspace.toast?.text, waits);
	for (const add of [[{ kind: "drop", paths }], [{ kind: "add" }, { kind: "chose", paths }]] satisfies Message[][]) {
		const tried = run(renamingIn(inHydrology), ...add);
		assert.deepEqual(tried.requests.filter((each) => each.call === "importFiles"), [], "files were sent under the old name");
		assert.deepEqual(withClass(view(run(tried.workspace, { kind: "tab", tab: "files" }).workspace), "queued").map(texts), ["notes.pdfWaiting"]);
		const renamed = run(tried.workspace, done);
		assert.deepEqual(renamed.requests.filter((each) => each.call === "importFiles").map((each) => [each.className, each.paths]), [["Water", paths]]);
	}
	const picking = run(renamingIn(inHydrology), { kind: "add" }, done, { kind: "chose", paths });
	assert.deepEqual(picking.requests.filter((each) => each.call === "importFiles").map((each) => [each.className, each.paths]), [["Water", paths]], "files chosen after the new name was in went to the old one");
	const deleting = run(inHydrology, { kind: "add" }, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.deepEqual([deleting.toast?.text, deleting.pending], [waits, []], "a class was deleted while files were being chosen for it");
	assert.equal(cannotAsk(inHydrology, given.hydrology), false);
	assert.equal(cannotAsk(renamingIn(inHydrology), given.hydrology), true);

	const open = run(inHydrology, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "add" }).workspace;
	const submitted = run(open, { kind: "rename", name: "Water" });
	assert.deepEqual(submitted.requests.filter((each) => each.call !== "hold"), [], "a class was renamed while files were being chosen for it");
	assert.equal(submitted.workspace.toast?.text, waits);

	const graded = run(renamingIn(run(reviewing(3), answerCard).workspace), gradedNow);
	assert.deepEqual(oldName(graded.requests), []);
	const next: Message = { kind: "review", message: { kind: "next" } };
	const early = run(graded.workspace, next);
	assert.deepEqual(oldName(early.requests), []);
	assert.equal(early.workspace.review.session?.phase, "graded", "the review went on without its next question");
	const after = run(early.workspace, done, next);
	assert.deepEqual(after.requests.filter((each) => each.call === "moreReview").map((each) => each.className), ["Water"]);
});

test("Undo of a chat move waits for a rename of either class, and keeps its place", () => {
	const done = run(inHydrology, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 7 } }).workspace;
	const renaming = { ...done, changing: [{ renamed: "Medieval Trade" }] };
	const early = run(renaming, { kind: "undo" }, { kind: "undo" });
	assert.deepEqual(early.requests.filter((each) => each.call !== "hold"), []);
	assert.equal(early.workspace.toast?.text, "Wait for Medieval Trade to finish what it is doing, then press Undo again.");

	const undone = run({ ...early.workspace, changing: [] }, { kind: "undo" });
	assert.deepEqual(undone.requests, [{ call: "moveConversation", className: "Medieval Trade", conversation: 7, to: given.hydrology, undoing: true, want: 1 }]);
	assert.deepEqual(run(undone.workspace, { kind: "remove", target: { kind: "chat", className: "Medieval Trade", conversation: 7 } }).workspace.pending, []);
	assert.deepEqual(run(undone.workspace, { kind: "moved", from: "Medieval Trade", number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }).workspace.changing, []);
});

test("Undo of a chat move waits for a question that is being answered in either class, and can still be pressed after it", () => {
	const done = run(inHydrology, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	for (const className of [given.hydrology, given.cellBiology]) {
		const asked = run(pick(done, className).workspace, { kind: "send", question: "What is base flow?" });
		assert.ok(asked.requests.some((each) => each.call === "ask"));
		const early = run({ ...asked.workspace, toast: done.toast }, { kind: "undo" });
		const id = early.workspace.toast?.id ?? 0;
		assert.deepEqual(early.requests, [{ call: "hold", id, ms: 7000 }], `the chat was moved back while a question in ${className} was being answered`);
		assert.equal(early.workspace.toast?.text, `Wait for ${className} to finish what it is doing, then press Undo again.`);
		const firstTimeUp = run(early.workspace, { kind: "expired", id: done.toast?.id ?? 0 }).workspace;
		assert.ok(firstTimeUp.toast?.undo, "Undo went when the first notice ran out");
		assert.equal(run(firstTimeUp, { kind: "expired", id }).workspace.toast, undefined, "Undo stays for ever");
	}
});

test("a rename says that it waits while a worked example in another class is being checked", () => {
	const checking = run(afterAnswers(given.solvedExample), { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
	const renamed = run(checking, { kind: "rename-start", target: { kind: "class", name: given.cellBiology } }, { kind: "rename", name: "Cells" });
	assert.equal(renamed.workspace.toast?.text, "The new name is saved as soon as Fathom finishes what it is doing.");
});

test("a new class named while an answer is written says that it waits (issue 873), also beside an Undo; Return again asks for it once, and the words go when it is made or refused", () => {
	const waits = "The new class is made as soon as Fathom finishes what it is doing.";
	const named: Message = { kind: "make", name: "Geology" };
	const adds = (requests: Request[]): Request[] => requests.filter((each) => each.call === "addClass");
	const waiting = run(askingInConversation1(), { kind: "making", open: true }, named);
	assert.deepEqual([waiting.workspace.toast?.text, waiting.workspace.announcement, adds(waiting.requests).length], [waits, waits, 0]);
	const again = run(waiting.workspace, { kind: "make", name: " Geology " });
	assert.deepEqual([again.workspace.toast?.text, noticesOf(again.workspace).length, adds(again.requests)], [waits, 1, []]);
	assert.notEqual(again.workspace.announcement, waits, "said again");
	const made: Message = { kind: "made", view: { shown: "made", name: "Geology", pair: 3, classes: given.library } };
	const refused: Message = { kind: "made", view: { shown: "problem", message: "No." } };
	const answered: Message = { kind: "asked", view: { shown: "answered", className: given.hydrology, conversation: 1, notice: null, reply: given.grounded } };
	for (const ends of [made, refused]) {
		assert.equal(run(waiting.workspace, answered, ends).workspace.toast, undefined, ends.kind);
	}
	assert.equal(adds(run(run(waiting.workspace, answered, refused).workspace, named).requests).length, 1, "after a refusal the same name is asked for again");
	const deleted = run(askingInConversation1(), { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }).workspace;
	const beside = run(deleted, { kind: "making", open: true }, named).workspace;
	assert.equal(beside.toast?.text, `${deleted.toast?.text ?? ""}. ${waits}`);
	const gone = run(beside, answered, made).workspace;
	assert.deepEqual([gone.toast?.text, gone.toast?.undo === undefined], [deleted.toast?.text, false]);
	assert.equal(run(listedHydrology, { kind: "making", open: true }, named).workspace.toast, undefined, "nothing to wait for");
	const importing = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }, { kind: "making", open: true }, named);
	assert.deepEqual([importing.workspace.toast, adds(importing.requests).length], [undefined, 1], "files being added hold no new class up");
});

test("a new class whose name is changed while it waits is made once, under the last name, when Fathom is free or closes (issue 894)", () => {
	const naming: Message = { kind: "making", open: true };
	const make = (name: string): Message => ({ kind: "make", name });
	const adds = (requests: Request[]): string[] => requests.flatMap((each) => (each.call === "addClass" ? [each.name] : []));
	const answered: Message = { kind: "asked", view: { shown: "answered", className: given.hydrology, conversation: 1, notice: null, reply: given.grounded } };
	const ends: [string, Workspace, Message][] = [
		["an answer being written", askingInConversation1(), answered],
		["a review answer being checked", run(reviewing(1), answerCard).workspace, gradedNow],
		["Fathom being closed", askingInConversation1(), { kind: "closing" }],
	];
	for (const [what, busy, free] of ends) {
		const waiting = run(busy, naming, make("Geolgy"), make("Geology"), make(" Geology "));
		assert.deepEqual(adds(waiting.requests), [], what);
		const freed = run(waiting.workspace, free);
		assert.deepEqual(adds(freed.requests), ["Geology"], what);
		assert.deepEqual(adds(run(freed.workspace, make("Geology")).requests), [], `${what}: Return again while it is made`);
	}
	const busy = run(askingInConversation1(), naming, make("Geolgy"), make("Geology")).workspace;
	assert.deepEqual(withClass(view(busy), "coming").map(texts), ["GeologyWaiting"]);
	const back = run(askingInConversation1(), naming, make("Geolgy"), make("Geology"), make("Geolgy")).workspace;
	assert.deepEqual(adds(run(back, answered).requests), ["Geolgy"]);
	const blank = run(askingInConversation1(), naming, make("Geology"), make("")).workspace;
	assert.deepEqual(adds(run(blank, answered).requests), ["Geology"], "a blank name does not take the class away");
});

test("new classes named one after the other, the form closed between them, all wait, show as waiting and are made in order (issue 894)", () => {
	const naming: Message = { kind: "making", open: true };
	const shut: Message = { kind: "making", open: false };
	const make = (name: string): Message => ({ kind: "make", name });
	const adds = (requests: Request[]): string[] => requests.flatMap((each) => (each.call === "addClass" ? [each.name] : []));
	const coming = (now: Workspace): string[] => withClass(view(now), "coming").flatMap((list) => list.children.map((each) => texts(each as Node)));
	const answered: Message = { kind: "asked", view: { shown: "answered", className: given.hydrology, conversation: 1, notice: null, reply: given.grounded } };
	const ends: [string, Workspace, Message][] = [
		["an answer being written", askingInConversation1(), answered],
		["a review answer being checked", run(reviewing(1), answerCard).workspace, gradedNow],
	];
	for (const [what, busy, free] of ends) {
		const waiting: Workspace = run(busy, naming, make("Biology"), shut, naming, make("Chemisty"), make("Chemistry")).workspace;
		assert.deepEqual(coming(waiting), ["BiologyWaiting", "ChemistryWaiting"], what);
		assert.deepEqual(adds(run(waiting, free).requests), ["Biology", "Chemistry"], what);
		const again = run(waiting, make("Biology"), make("Physics")).workspace;
		assert.deepEqual(coming(again), ["BiologyWaiting", "PhysicsWaiting"], `${what}: a name that waits already is not asked for twice, nor taken away by the next`);
	}
});

test("a class made or refused while the open form holds another name leaves the form and its words, and does not go to that class (issue 894)", () => {
	const naming: Message = { kind: "making", open: true };
	const biology: Message = { kind: "make", name: "Biology" };
	const typed = (now: Workspace, words: string): Message => only(nodes(view(now), (each) => each.attrs["name"] === "name")).input?.(words) ?? assert.fail("the name field tells nobody what is typed");
	const classes = given.library.shown === "classes" ? given.library.classes : [];
	const made: Message = { kind: "made", view: { shown: "made", name: "Biology", pair: 3, classes: { shown: "classes", classes: [...classes, { name: "Biology", pair: 3, pagesCited: 0, files: [] }] } } };
	const unlisted: Message = { kind: "made", view: { shown: "made", name: "Biology", pair: 3, classes: { shown: "problem", message: "Busy" } } };
	const refusal = (message: string): Message => ({ kind: "made", view: { shown: "problem", message } });
	const reopened = run(inHydrology, naming, biology, { kind: "making", open: false }, naming).workspace;
	const sameForm = run(inHydrology, naming, biology).workspace;
	const starts: [string, Workspace][] = [
		["the form opened again", reopened],
		["another name typed in it", run(reopened, typed(reopened, "Chem")).workspace],
		["another name typed over the one that was sent", run(sameForm, typed(sameForm, "Chem")).workspace],
	];
	for (const [what, start] of starts) {
		const beside = { ...start, tight: true, listOver: true };
		for (const ended of [made, unlisted]) {
			const now: Workspace = run(beside, ended).workspace;
			assert.deepEqual([now.making, now.chosen, now.listOver], [true, given.hydrology, true], what);
			assert.ok(classNamed(now).includes("Biology"), what);
		}
		const taken = "A class called 'Biology' already exists; choose another name.";
		for (const [message, told] of [[taken, taken], ["The library is busy.", "\u201cBiology\u201d was not made. The library is busy."]] as const) {
			const refused = run(start, refusal(message)).workspace;
			assert.deepEqual([refused.making, refused.refusedName, refused.toast?.text], [true, undefined, told], what);
		}
	}
	const back = run(sameForm, typed(sameForm, "Biology 2"), typed(sameForm, "Biology"));
	assert.deepEqual([run(back.workspace, made).workspace.chosen, run(back.workspace, made).workspace.making], ["Biology", false], "the form holds the name that was made");
	assert.equal(run(sameForm, refusal("Taken.")).workspace.refusedName, "Taken.");
});

test("new classes that wait are asked for before each further set of files, also while an answer is being written (issue 894)", () => {
	const queued = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, "Medieval Trade", "/a/towns.pdf").workspace;
	const adding = { ...queued, asking: askingInConversation1().asking };
	const waiting = run(adding, { kind: "making", open: true }, { kind: "make", name: "Biology" }).workspace;
	const next = run(waiting, finishedStep(1, "/a/one.pdf"), endOf(given.hydrology, ["/a/one.pdf"])).requests;
	assert.deepEqual(next.flatMap((each) => (each.call === "noteWaiting" || each.call === "addClass" || each.call === "importFiles" ? [each.call] : [])), ["noteWaiting", "addClass", "importFiles"]);
});

test("that Fathom is still answering in another chat is no longer said once the answer is in, failed or was stopped (issue 873), also beside an Undo", () => {
	const ends: Record<string, Message> = {
		answered: { kind: "asked", view: given.answered({ ...given.grounded, citations: [] }, 1) },
		failed: { kind: "asked", view: { shown: "problem", message: "Claude is busy." } },
		stopped: { kind: "asked", view: { shown: "cancelled" } },
	};
	const deleted = run(askingInConversation1(), { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }).workspace;
	for (const press of [(from: Workspace) => openedChat(from, 2), (from: Workspace) => run(from, { kind: "command", command: "new-chat" }).workspace]) {
		for (const [how, end] of Object.entries(ends)) {
			for (const from of [askingInConversation1(), deleted]) {
				const away = press(from);
				assert.ok(said(away).includes(waitsForChat));
				const over = run(away, end).workspace;
				assert.ok(!said(over).some((words) => words.includes("Still answering")), how);
				assert.equal(noticesOf(over).some((each) => each.undo !== undefined), from === deleted);
				assert.ok(!over.announcement.includes("Deleted"), `${how}: the delete is not said again`);
			}
		}
	}
});

test("a guide the files do not cover has no Guide me mark in the class list from another class or Home (issue 873), and its card with its ways on is still there on the way back", () => {
	const refusal: Message = { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["recharge"] } };
	const inNewChat = run(inHydrology, { kind: "guideStart", question: "What is recharge?" }).workspace;
	const inSaved = run(inConversation1(), { kind: "guideStart", question: "What is recharge?" }).workspace;
	const aways: Message[] = [{ kind: "pick", className: given.cellBiology }, { kind: "home" }];
	for (const guiding of [inNewChat, inSaved]) {
		for (const leave of aways) {
			assert.equal(withClass(view(run(guiding, leave).workspace), "guiding").length, 1, "while it is under way");
			const ended: Workspace = run(guiding, refusal).workspace;
			const away: Workspace = run(ended, leave).workspace;
			assert.deepEqual(withClass(view(away), "guiding"), [], leave.kind);
			assert.deepEqual(nodes(view(away), (each) => (each.attrs["aria-label"] ?? "").includes(", Guide me")), [], leave.kind);
			assert.equal(texts(guideCard(run(away, { kind: "pick", className: given.hydrology }).workspace)), texts(guideCard(ended)));
		}
	}
});

test("a chat name the library refuses says why, and the old name comes back", () => {
	const target = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const sent = run(listedHydrology, { kind: "rename-start", target }, { kind: "rename", name: "x".repeat(153) });
	const message = "Shorten the chat's name to 120 characters or fewer; this one has 153.";
	const refused = run(sent.workspace, { kind: "renamed-chat", className: given.hydrology, view: { shown: "problem", message } });
	const back = listed(refused.workspace, given.hydrology, lastTicket(refused.requests), given.hydrologyConversations);
	assert.deepEqual(withClass(view(back), "toast").map(texts), [message]);
	assert.equal(texts(past(view(back), 1)), texts(past(view(listedHydrology), 1)));
});

test("a renamed chat keeps its new name when a list asked for before the rename comes after it, and its class is listed again once the name is saved", () => {
	const target = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const asked = run(ask(inConversation1(), "And in winter?").workspace, { kind: "asked", view: given.answered(given.grounded, 1) });
	const sent = run(asked.workspace, { kind: "rename-start", target }, { kind: "rename", name: "Winter flow" });
	assert.deepEqual(sent.requests, [{ call: "renameConversation", className: given.hydrology, conversation: 1, name: "Winter flow" }]);

	const late = listed(sent.workspace, given.hydrology, lastTicket(asked.requests), given.hydrologyConversations);
	assert.equal(texts(past(view(late), 1)), "Winter flow");

	const saved = run(late, { kind: "renamed-chat", className: given.hydrology, view: { shown: "renamed", name: "Winter flow" } });
	assert.deepEqual(saved.requests, [{ call: "listConversations", className: given.hydrology, ticket: lastTicket(saved.requests) }]);
	const after = summaries(given.hydrologyConversations).map((each) => (each.number === 1 ? { ...each, title: "Winter flow", questions: 9 } : each));
	const now = listed(saved.workspace, given.hydrology, lastTicket(saved.requests), chatList(given.hydrology, ...after));
	assert.equal(texts(past(view(now), 1)), "Winter flow");
	assert.equal(chatsOf(now, given.hydrology).find((each) => each.number === 1)?.questions, 9);
});

test("a chat's new name saved after its class was renamed asks for no list of the class's old name", () => {
	const target = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const gone = run(listedHydrology, { kind: "rename-start", target }, { kind: "rename", name: "Winter flow" }, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(run(gone, { kind: "renamed-chat", className: given.hydrology, view: { shown: "renamed", name: "Winter flow" } }).requests, []);
});

test("a chat move the library refuses says why, and the chat's class is listed again", () => {
	const message = `The class ${given.cellBiology} no longer exists. It may have been renamed or deleted.`;
	const refused = run(inHydrology, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "problem", message } });
	const back = listed(refused.workspace, given.hydrology, lastTicket(refused.requests), given.hydrologyConversations);
	assert.deepEqual(withClass(view(back), "toast").map(texts), [message]);
	assert.equal(showsChat(back, given.hydrology, 1), true);
});

test("files dropped on the window go to the open class, unsupported ones are refused in words, and Stop asks the helper to stop the running import (brief: drop anywhere, Stop button)", () => {
	const dropped = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf", "/a/readme.txt"] });
	assert.deepEqual(dropped.requests.filter((each) => each.call === "importFiles"), [
		{ call: "importFiles", className: given.hydrology, paths: ["/a/notes.pdf"], batch: 1 },
	]);
	assert.equal(dropped.workspace.tab, "files");

	const refused = run(inHydrology, { kind: "drop", paths: ["/a/readme.txt"] });
	assert.deepEqual(refused.requests.filter((each) => each.call !== "hold"), []);
	assert.equal(refused.workspace.toast?.text, "Only PDF and PowerPoint files can be added.");

	const stopped = run(dropped.workspace, { kind: "stop" }, { kind: "stop" });
	assert.deepEqual(stopped.requests, [{ call: "stopImport" }]);
});

test("a drop that adds files takes away what an earlier drop said, and no drop takes away a message about something else or an Undo", () => {
	const toast = (now: Workspace): string[] => withClass(view(now), "toast").map(texts);
	const drop = (...paths: string[]): Message => ({ kind: "drop", paths });
	const openClass = "Open a class first, then drop files on the window to add them to it.";
	const skipped = "Skipped 1 file that is not PDF or PowerPoint.";
	const onlyThese = "Only PDF and PowerPoint files can be added.";

	const refused = run(loaded, drop("/a/notes.pdf")).workspace;
	assert.deepEqual(toast(refused), [openClass]);
	assert.deepEqual(toast(run(pick(refused, given.hydrology).workspace, drop("/a/notes.pdf")).workspace), []);

	const unsupported = run(inHydrology, drop("/a/readme.txt")).workspace;
	assert.deepEqual(toast(run(unsupported, drop("/a/notes.pdf")).workspace), []);
	assert.deepEqual(toast(run(unsupported, drop("/a/notes.pdf", "/a/readme.txt")).workspace), [skipped]);
	assert.deepEqual(toast(run(unsupported, { kind: "add" }, { kind: "chose", paths: ["/a/notes.pdf"] }).workspace), [], "files chosen with Add files left what an earlier drop said");
	assert.deepEqual(toast(run(unsupported, { kind: "add" }, { kind: "chose", paths: [] }).workspace), [onlyThese]);

	const unsaved = run(inHydrology, { kind: "questionProblem", action: "save" }).workspace;
	assert.equal(toast(unsaved).length, 1);
	assert.deepEqual(toast(run(unsaved, drop("/a/notes.pdf")).workspace), toast(unsaved));

	const elsewhere = { kind: "file", className: given.cellBiology, id: "d-other", filename: "membranes.pdf" } as const;
	const deleted = run(inHydrology, { kind: "remove", target: elsewhere }).workspace;
	assert.deepEqual(toast(deleted), ["Deleted membranes.pdfUndo"]);
	const beside = run(deleted, drop("/a/readme.txt"));
	assert.deepEqual(toast(beside.workspace), [`Deleted membranes.pdf. ${onlyThese}Undo`]);
	assert.deepEqual(toast(run(beside.workspace, drop("/a/readme.txt")).workspace), [`Deleted membranes.pdf. ${onlyThese}Undo`]);
	assert.deepEqual(toast(run(beside.workspace, drop("/a/notes.pdf")).workspace), ["Deleted membranes.pdfUndo"]);
	assert.deepEqual(toast(run(beside.workspace, drop("/a/notes.pdf", "/a/readme.txt")).workspace), [`Deleted membranes.pdf. ${skipped}Undo`]);
	assert.deepEqual(run(beside.workspace, { kind: "undo" }).workspace.pending, []);
	assert.deepEqual(toast(run(beside.workspace, { kind: "expired", id: deleted.ticket }, { kind: "expired", id: deleted.ticket }).workspace), []);
});

test("a file deleted and then added again is deleted first, so it comes back instead of being lost when the hold ends, and a delete that is not in the way keeps its Undo", () => {
	const removed = run(inHydrology, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } }).workspace;
	const id = removed.ticket;
	const paths = ["/a/watershed-notes.pdf"];
	const replaced: Request[] = [
		{ call: "deleteFile", className: given.hydrology, fileId: "d-1c0a", id },
		{ call: "importFiles", className: given.hydrology, paths, batch: 1 },
	];

	const dropped = run(removed, { kind: "drop", paths });
	assert.deepEqual(dropped.requests, replaced);
	assert.equal(dropped.workspace.toast, undefined, "the Undo of a delete that is already being saved is still on screen");
	assert.deepEqual(run(dropped.workspace, { kind: "expired", id }).requests, [], "the end of the hold deleted the file that was added back");

	const picking = run(removed, { kind: "add" }).workspace;
	const chosen = run(picking, { kind: "chose", paths });
	assert.deepEqual(chosen.requests, replaced);
	assert.equal(chosen.workspace.toast, undefined);

	assert.deepEqual(run(picking, { kind: "chose", paths: [] }).workspace.pending, removed.pending, "a delete was saved though no file was chosen");
	assert.deepEqual(run(removed, { kind: "drop", paths: ["/a/readme.txt"] }).workspace.pending, removed.pending, "a delete was saved though no file was added");

	for (const target of [{ kind: "chat", className: given.hydrology, conversation: 1 }, { kind: "file", className: given.cellBiology, id: "d-other", filename: "membranes.pdf" }] as const) {
		const beside = run(inHydrology, { kind: "remove", target }, { kind: "drop", paths });
		assert.deepEqual(beside.requests.filter((each) => each.call !== "hold"), [{ call: "importFiles", className: given.hydrology, paths, batch: 1 }]);
		assert.deepEqual(beside.workspace.toast?.undo, { kind: "restore" }, `adding a file took away the Undo of a deleted ${target.kind}`);
	}
});

test("a class deleted and then made again under the same name, in the same or other capitals, is deleted first, so the new one is not refused, and another name leaves the delete its Undo", () => {
	const removed = run(inHydrology, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	const id = removed.ticket;

	for (const name of [given.hydrology, given.hydrology.toUpperCase()]) {
		const again = run(removed, { kind: "make", name: ` ${name} ` });
		assert.deepEqual(again.requests, [
			{ call: "deleteClass", name: given.hydrology, id },
			{ call: "addClass", name },
		]);
		assert.equal(again.workspace.toast, undefined, "the Undo of a delete that is already being saved is still on screen");
	}

	const other = run(removed, { kind: "make", name: "Geology" });
	assert.deepEqual(other.requests, [{ call: "addClass", name: "Geology" }]);
	assert.deepEqual(other.workspace.toast?.undo, { kind: "restore" });
});

test("a file renamed to the name of one just deleted, in the same or other capitals, is renamed after that delete, so it is not refused, and another name or another class leaves the delete its Undo", () => {
	const copy = { kind: "file", className: given.hydrology, id: "d-copy", filename: "watershed-notes (2).pdf" } as const;
	const renamedAfter = (className: string, name: string): { id: number; step: ReturnType<typeof run> } => {
		const removed = run(inHydrology, { kind: "remove", target: { kind: "file", className, id: "d-1c0a", filename: "watershed-notes.pdf" } }, { kind: "rename-start", target: copy }).workspace;
		return { id: removed.ticket, step: run(removed, { kind: "rename", name }) };
	};

	for (const name of ["watershed-notes.pdf", "Watershed-Notes.pdf", "Watershed-Notes"]) {
		const { id, step } = renamedAfter(given.hydrology, name);
		assert.deepEqual(step.requests, [
			{ call: "deleteFile", className: given.hydrology, fileId: "d-1c0a", id },
			{ call: "renameFile", className: given.hydrology, fileId: "d-copy", name },
		]);
		assert.equal(step.workspace.toast, undefined, "the Undo of a delete that is already being saved is still on screen");
	}

	const accented = run(inHydrology, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "Re\u0301sume\u0301.pdf" } }, { kind: "rename-start", target: copy }, { kind: "rename", name: "R\u00e9sum\u00e9" });
	assert.deepEqual(accented.requests.slice(-2).map(({ call }) => call), ["deleteFile", "renameFile"], "accents stored another way read the same");

	for (const [className, name] of [[given.hydrology, "week1.pdf"], [given.cellBiology, "watershed-notes.pdf"]] as const) {
		const { step } = renamedAfter(className, name);
		assert.deepEqual(step.requests, [{ call: "renameFile", className: given.hydrology, fileId: "d-copy", name }]);
		assert.deepEqual(step.workspace.toast?.undo, { kind: "restore" });
	}
});

test("closing the window saves a delete that is still held, so what the window said was deleted is not back at the next launch", () => {
	const targets = [
		[{ kind: "chat", className: given.hydrology, conversation: 1 }, { call: "deleteConversation", className: given.hydrology, conversation: 1 }],
		[{ kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" }, { call: "deleteFile", className: given.hydrology, fileId: "d-1c0a" }],
		[{ kind: "class", name: given.hydrology }, { call: "deleteClass", name: given.hydrology }],
	] as const;
	for (const [target, request] of targets) {
		const removed = run(inHydrology, { kind: "remove", target }).workspace;
		const id = removed.ticket;
		assert.deepEqual(run(removed, { kind: "closing" }).requests, [{ ...request, id }]);
		assert.deepEqual(run(removed, { kind: "undo" }, { kind: "closing" }).requests, [], "an undone delete was saved on the way out");
		assert.deepEqual(run(removed, { kind: "expired", id }, { kind: "closing" }).requests, [{ ...request, id }], "a delete already sent was sent again");
	}
	assert.deepEqual(run(inHydrology, { kind: "closing" }).requests, []);
});

function reviewing(total: number): Workspace {
	const started: Message = { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [infiltrationCard], total, trouble: null } } };
	return run(inHydrology, { kind: "review", message: { kind: "begin", className: given.hydrology } }, started).workspace;
}

const gradedNow: Message = {
	kind: "review",
	message: {
		kind: "graded",
		ticket: 1,
		view: { shown: "result", className: given.hydrology, question: infiltrationCard.id, outcome: "remembered", quote: "Infiltration is water soaking from the surface into the soil.", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: infiltrationCard.passageId, days: 3 },
	},
};

const answerCard: Message = { kind: "review", message: { kind: "answer", answer: "soil" } };

test("everything Claude writes from a class's files is asked for after a file delete still waiting in that class, so it uses only the files on screen, and the Undo of that delete goes away", () => {
	const inMode = (mode: Workspace["mode"], now = inHydrology): Workspace => run(now, { kind: "mode", mode }).workspace;
	const guiding = run(inMode("guide"), { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const tried = run(guiding, { kind: "say", text: "The aquifer" }, { kind: "guided", view: nextStep }).workspace;
	const signedOut: Message = { kind: "asked", view: { shown: "problem", message: "Claude isn\u2019t signed in.", signedOut: true } };
	const failed = run(ask(inHydrology, "What is base flow?").workspace, signedOut).workspace;
	const send: Message = { kind: "send", question: "What is base flow?" };
	const ways: [string, Workspace, Message, Request["call"][]][] = [
		["Answer now", inHydrology, send, ["ask"]],
		["Worked example", inMode("example"), send, ["ask"]],
		["Guide me", inMode("guide"), send, ["guide"]],
		["Guide me through this", afterAnswers(given.grounded), { kind: "guideStart", question: "What is base flow?", fromAnswer: true }, ["guide"]],
		["a guided choice", guiding, { kind: "say", text: "The aquifer" }, ["guide"]],
		["Give me a hint", guiding, { kind: "anotherHint" }, ["guide"]],
		["Explain it to me", tried, { kind: "explain" }, ["ask"]],
		["Practice problem", afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, ["ask"]],
		["Ask again under an unchecked answer", afterAnswers(given.flagged), { kind: "reask", question: given.flagged.question, understoodAs: null }, ["ask"]],
		["Ask again under a refusal", withNewFile(afterAnswers(lateRefusal)), { kind: "reaskRefused", reply: 0 }, ["ask"]],
		["Ask again after signing in", failed, { kind: "askAgain" }, ["ask"]],
		["the search box, from another class", pick(loaded, given.cellBiology).workspace, { kind: "askIn", className: given.hydrology, question: "What is base flow?" }, ["listConversations", "ask"]],
		["Guide me on a map topic", chosenOnMap("Infiltration"), { kind: "fromTopic", mode: "guide" }, ["guide"]],
		["Quiz me on a map topic", chosenOnMap("Infiltration"), { kind: "fromTopic", mode: "quiz" }, ["reviewOverview", "startReview"]],
		["Start review", inHydrology, { kind: "review", message: { kind: "begin", className: given.hydrology } }, ["startReview"]],
		["Add to Review on a page of the deleted file", afterAnswers(given.grounded), { kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } }, ["addReview"]],
	];
	for (const [way, before, message, calls] of ways) {
		assert.deepEqual(run(before, message).requests.map((each) => each.call), calls, `${way}, with nothing deleted`);
		const removed = run(before, { kind: "remove", target: notesFile }).workspace;
		const id = removed.ticket;
		const asked = run(removed, message);
		const deletes = asked.requests.filter((each) => each.call === "deleteFile");
		assert.deepEqual(deletes, [{ call: "deleteFile", className: given.hydrology, fileId: "d-1c0a", id }], `${way} did not send the waiting delete`);
		assert.deepEqual(asked.requests.filter((each) => each.call !== "deleteFile").map((each) => each.call), calls, way);
		assert.equal(asked.requests.at(-1)?.call, calls.at(-1), `${way} was asked before the delete was sent`);
		assert.equal(asked.workspace.toast, undefined, `${way} left the Undo of a delete that is already being saved on screen`);
		assert.deepEqual(run(asked.workspace, { kind: "expired", id }).requests, [], `${way}: the end of the hold sent the delete again`);
	}
});

test("a waiting delete keeps its Undo when the question is for another class, when a chat was deleted, when an answer already given is only checked, and when Add to Review is pressed on a page of another file", () => {
	const elsewhere = { kind: "file", className: given.cellBiology, id: "d-52b7", filename: "cell-structure.pdf" } as const;
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const slides = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } as const;
	const tryAnswer: Message = { kind: "check", reply: 0, answer: "0.2 million" };
	const addNotesPage: Message = { kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } };
	const cases: [Target, Workspace, Message, Request["call"]][] = [
		[elsewhere, inHydrology, { kind: "send", question: "What is base flow?" }, "ask"],
		[elsewhere, inHydrology, { kind: "review", message: { kind: "begin", className: given.hydrology } }, "startReview"],
		[chat, inHydrology, { kind: "send", question: "What is base flow?" }, "ask"],
		[notesFile, afterAnswers(given.solvedExample), tryAnswer, "checkAnswer"],
		[notesFile, reviewing(1), answerCard, "checkReview"],
		[slides, afterAnswers(given.grounded), addNotesPage, "addReview"],
	];
	for (const [target, before, message, call] of cases) {
		const removed = run(before, { kind: "remove", target }).workspace;
		const asked = run(removed, message);
		assert.deepEqual(asked.requests.map((each) => each.call), [call]);
		assert.deepEqual(asked.workspace.toast, removed.toast, `${call} took away the Undo of a deleted ${target.kind}`);
		assert.deepEqual(asked.workspace.pending, removed.pending);
	}
});

test("Add to Review sends the waiting delete of its page's file also when that file was renamed and the open answer still has the old name, with and without a file of that name in another class", () => {
	const name = "week 6 notes.pdf";
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const copies = listed.flatMap((each) => each.files.filter((file) => file.id === notesFile.id)).map((file) => ({ ...file, id: "d-copy" }));
	assert.equal(copies.length, 1);
	const elsewhere = listed.map((each) => (each.name === given.cellBiology ? { ...each, files: [...each.files, ...copies] } : each));
	for (const classes of [listed, elsewhere]) {
		const answered = run(afterAnswers(given.grounded), { kind: "classes", view: { shown: "classes", classes } }).workspace;
		const renamed = run(answered, { kind: "renamed-file", className: given.hydrology, id: notesFile.id, view: { shown: "renamed", name } }).workspace;
		const removed = run(renamed, { kind: "remove", target: { ...notesFile, filename: name } }).workspace;
		const added = run(removed, { kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } });
		assert.deepEqual(added.requests.map((each) => each.call), ["deleteFile", "addReview"]);
	}
});

test("a delete that fails as a question is asked puts the file back on screen and says why before the answer arrives, so no answer cites a hidden file", () => {
	const removed = run(inHydrology, { kind: "remove", target: notesFile }).workspace;
	const asked = ask(removed, "What is base flow?");
	assert.deepEqual(asked.requests.map((each) => each.call), ["deleteFile", "ask"]);
	assert.equal(texts(only(withClass(view(asked.workspace), "waiting"))), "Looking through your 1 file\u2026");
	const message = "The library is busy; try again.";
	const kept = run(asked.workspace, { kind: "removed", id: removed.ticket, view: { shown: "problem", message } }).workspace;
	assert.equal(texts(only(withClass(view(kept), "waiting"))), "Looking through your 2 files\u2026", "the file is back, and the question is still being answered");
	assert.equal(texts(only(withClass(view(kept), "toast"))), message);
});

test("Guide me goes on without a picked file deleted partway, and searches all files again when it was the only one picked", () => {
	const aim = (id: string): Message => ({ kind: "aim", className: given.hydrology, id });
	const nextFiles = (...picks: Message[]): (string[] | undefined)[] => {
		const guiding = run(inHydrology, ...picks, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
		const removed = run(guiding, { kind: "remove", target: notesFile });
		const said = run(removed.workspace, { kind: "say", text: "The aquifer" }, { kind: "guided", view: nextStep }, { kind: "anotherHint" });
		return said.requests.flatMap((each) => (each.call === "guide" ? [each.files] : []));
	};
	assert.deepEqual(nextFiles(aim(notesId), aim(slidesId)), [[slidesId], [slidesId]]);
	assert.deepEqual(nextFiles(aim(notesId)), [undefined, undefined]);
});

test("a review leaves a waiting file delete its Undo until the person asks for the next question, which is then written after the delete", () => {
	const removed = run(reviewing(3), answerCard, { kind: "remove", target: notesFile }).workspace;
	const id = removed.ticket;
	const graded = run(removed, gradedNow);
	assert.deepEqual(graded.requests, [{ call: "reviewOverview" }]);
	assert.deepEqual(graded.workspace.toast, removed.toast);
	const next: Message = { kind: "review", message: { kind: "next" } };
	const asked = run(graded.workspace, next);
	assert.deepEqual(asked.requests, [
		{ call: "deleteFile", className: given.hydrology, fileId: "d-1c0a", id },
		{ call: "moreReview", className: given.hydrology, ticket: 1 },
	]);
	assert.equal(asked.workspace.toast, undefined);
	assert.equal(asked.workspace.review.session?.phase, "writing");

	const undone = run(graded.workspace, { kind: "undo" }, next);
	assert.deepEqual(undone.requests, [{ call: "moreReview", className: given.hydrology, ticket: 1 }]);
	const checking = run(reviewing(3), answerCard).workspace;
	const beside: Target[] = [{ kind: "file", className: given.cellBiology, id: "d-52b7", filename: "cell-structure.pdf" }, { kind: "chat", className: given.hydrology, conversation: 1 }];
	const undisturbed = [checking, run(removed, { kind: "expired", id }).workspace, ...beside.map((target) => run(checking, { kind: "remove", target }).workspace)];
	for (const before of undisturbed) {
		assert.deepEqual(run(before, gradedNow).requests, [{ call: "reviewOverview" }, { call: "moreReview", className: given.hydrology, ticket: 1 }], "the next question is written ahead, as before");
	}
});

test("a file opens on its first page in the source panel, clamped to its page count (brief: covers open the source panel)", () => {
	const opened = run(inHydrology, { kind: "open-file", id: "d-1c0a", page: 99 });
	assert.deepEqual(opened.requests, [{ call: "readPage", className: given.hydrology, fileId: "d-1c0a", page: 12, ticket: inHydrology.ticket + 1 }]);
	assert.equal(opened.workspace.viewing?.file, "watershed-notes.pdf");
});

test("file reader: an old failure cannot replace the next page, another file or class, or a retry of the same page", () => {
	const first = { kind: "open-file", id: "d-1c0a", page: 1 } as const;
	const reading = run(inHydrology, first);
	for (const next of [
		run(reading.workspace, { ...first, page: 2 }),
		run(reading.workspace, { ...first, id: "d-9f42" }),
		run(reading.workspace, { kind: "pick", className: given.cellBiology }, { ...first, id: "d-52b7" }),
		run(reading.workspace, { kind: "close-file" }, first),
	]) {
		for (const shown of ["problem", "stopped"] as const) {
			const failure = { kind: "paged", ticket: lastTicket(reading.requests), view: { shown, message: "Could not read this page." } } as const;
			const pending = run(next.workspace, failure).workspace;
			assert.match(texts(labelled(view(pending), "File")), /Opening (page|slide) /);
			const failed = run(pending, { ...failure, ticket: lastTicket(next.requests) }).workspace;
			assert.match(texts(labelled(view(failed), "File")), /Could not read this page\./);
		}
	}
});

test("file reader: only the requested file and page can load, and a late failure cannot replace its text", () => {
	const open = { kind: "open-file", id: "d-1c0a", page: 2 } as const;
	const first = run(inHydrology, open);
	const next = run(first.workspace, { kind: "close-file" }, open);
	const page = { shown: "page", className: given.hydrology, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 2, pageCount: 12, text: "Rain falls on the watershed." } as const;
	const reply = { kind: "paged", ticket: lastTicket(next.requests), view: page } as const;
	for (const wrong of [{ ...page, id: "d-9f42" }, { ...page, pageOrSlide: 1 }]) {
		assert.equal(run(next.workspace, { ...reply, view: wrong }).workspace.viewing?.view, undefined);
	}
	assert.equal(run(next.workspace, { ...reply, ticket: lastTicket(first.requests) }).workspace.viewing?.view, undefined);
	const read = run(next.workspace, reply, { kind: "paged", ticket: lastTicket(first.requests), view: { shown: "stopped", message: "Stopped reading." } });
	assert.match(texts(labelled(view(read.workspace), "File")), /Page 2 of 12.*Rain falls on the watershed\./);
});

const filePage = (pageOrSlide: number, picture?: SourcePicture): Extract<Message, { kind: "paged" }>["view"] => ({ shown: "page", className: given.hydrology, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide, pageCount: 12, text: `Words of page ${String(pageOrSlide)}.`, ...(picture === undefined ? {} : { picture }) });

const readFile = (now: Workspace, page?: number): Workspace => {
	const asked = run(now, { kind: "open-file", id: "d-1c0a", ...(page === undefined ? {} : { page }) });
	return run(asked.workspace, { kind: "paged", ticket: lastTicket(asked.requests), view: filePage(asked.workspace.viewing?.page ?? 0) }).workspace;
};

test("page box: a page typed in the file and source readers opens it, a number past either end opens the nearest page, and anything else changes nothing", () => {
	const inBox = (now: Workspace): Node => only(nodes(only(withClass(view(now), "page-box")), (each) => each.tag === "input"));
	const typed = (now: Workspace, page: string): ReturnType<typeof run> => run(now, only(withClass(view(now), "page-box")).submit?.({ page }) ?? assert.fail("the page box sends nothing"));
	for (const [now, asked] of [
		[readFile(inHydrology), (requests: Request[]) => requests.map((each) => (each.call === "readPage" ? each.page : undefined))],
		[readingPictured().workspace, (requests: Request[]) => requests.map((each) => (each.call === "drawPage" ? each.page : undefined))],
	] as const) {
		assert.equal(inBox(now).attrs["aria-label"], "Go to page, 1 to 12");
		const start = inBox(now).attrs["value"];
		for (const [words, page] of [["9", 9], [" 7 ", 7], ["80", 12], ["-4", 1], ["0", 1]] as const) {
			const gone = typed(typed(now, "5").workspace, words);
			assert.equal(inBox(gone.workspace).attrs["value"], String(page), words);
		}
		assert.deepEqual(asked(typed(now, "9").requests), [9]);
		for (const words of ["", "abc", "3.5", "4a"]) {
			const kept = typed(now, words);
			assert.equal(inBox(kept.workspace).attrs["value"], start, words);
			assert.deepEqual(kept.requests, []);
		}
	}
});

test("file reader: pages turned while one is loading ask only for the page stopped at, once the first is in", () => {
	const first = run(readFile(inHydrology), { kind: "stepPage", by: 1 });
	const more = run(first.workspace, ...Array.from({ length: 6 }, (): Message => ({ kind: "stepPage", by: 1 })));
	assert.deepEqual(more.requests, []);
	assert.match(texts(labelled(view(more.workspace), "File")), /Page 8 of 12.*Opening page 8/);
	const landed = run(more.workspace, { kind: "paged", ticket: lastTicket(first.requests), view: filePage(2) });
	assert.deepEqual(landed.requests.map((each) => (each.call === "readPage" ? each.page : undefined)), [8]);
	assert.equal(landed.workspace.viewing?.view, undefined, "page 2 is not shown under page 8's number");
	const read = run(landed.workspace, { kind: "paged", ticket: lastTicket(landed.requests), view: filePage(8) }).workspace;
	assert.match(texts(labelled(view(read), "File")), /Page 8 of 12.*Words of page 8\./);
});

test("page arrows: they are off only at the ends of a file, not while a page loads, they say slide in a slide deck, and the area under them says whose pages it holds", () => {
	const off = (now: Workspace): boolean[] => ["Previous page", "Next page"].map((name) => labelled(view(now), name).attrs["disabled"] === "");
	const loading = run(readFile(inHydrology), { kind: "stepPage", by: 1 }).workspace;
	assert.equal(loading.viewing?.view, undefined);
	assert.deepEqual(off(loading), [false, false]);
	assert.deepEqual(off(run(loading, { kind: "goToPage", page: 12 }).workspace), [false, true]);
	assert.deepEqual(off(run(loading, { kind: "goToPage", page: 1 }).workspace), [true, false]);
	assert.equal(labelled(view(loading), "Pages of watershed-notes.pdf").attrs["tabindex"], "0");
	const deck = view(run(inHydrology, { kind: "open-file", id: "d-9f42" }).workspace);
	assert.deepEqual(["Previous slide", "Next slide"].map((name) => labelled(deck, name).attrs["data-tip"]), ["Previous slide", "Next slide"]);
});

test("a file opened again from Files is on the page it was left at, also after its class got a new name, and another file starts at its first", () => {
	const left = run(readFile(inHydrology), { kind: "goToPage", page: 9 }, { kind: "close-file" }).workspace;
	const cover = labelled(view(run(left, { kind: "tab", tab: "files" }).workspace), "Open watershed-notes.pdf");
	assert.equal(run(left, clicked(cover)).workspace.viewing?.page, 9);
	const other = run(left, { kind: "open-file", id: "d-9f42" });
	assert.equal(other.workspace.viewing?.page, 1);
	assert.equal(run(other.workspace, { kind: "open-file", id: "d-1c0a" }).workspace.viewing?.page, 9);
	const fromSearch = run(pick(left, given.cellBiology).workspace, { kind: "search", open: true }, { kind: "typed", query: "watershed-notes" }, { kind: "choose" });
	assert.deepEqual([fromSearch.workspace.chosen, fromSearch.workspace.viewing?.page], [given.hydrology, 9], "Search opens it at its first page");
	const renamed = run(left, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.equal(renamed.lastPages["d-1c0a"], 9);
});

test("file reader: the page's picture stands above its text, and a page without a picture yet shows its text alone", () => {
	const asked = run(inHydrology, { kind: "open-file", id: "d-1c0a", page: 4 });
	const shown = (picture?: SourcePicture): Node => labelled(view(run(asked.workspace, { kind: "paged", ticket: lastTicket(asked.requests), view: filePage(4, picture) }).workspace), "File");
	const pictured = shown({ src: "data:image/webp;base64,PAGE4", width: 1000, height: 1294, marks: [] });
	assert.equal(only(nodes(only(withClass(pictured, "page-picture")), (each) => each.tag === "img")).attrs["alt"], "Page 4 of watershed-notes.pdf");
	assert.match(texts(pictured), /Text on this page.*Words of page 4\./);
	assert.equal(withClass(shown(), "page-picture").length, 0);
	assert.match(texts(shown()), /Words of page 4\./);
	assert.equal(withClass(shown(), "reader-label").length, 0);
});

test("a file left open in one class stays off another class's Files tab, however that class was reached, and is still open on return", () => {
	const reading = run(listedHydrology, { kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 1 }).workspace;
	assert.equal(withClass(view(reading), "source-panel").length, 1);

	const moved: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } };
	const ways: [string, Workspace][] = [
		["the plus beside it", run(reading, { kind: "fresh", className: given.cellBiology }).workspace],
		["one of its chats", run(reading, { kind: "chat", className: given.cellBiology, conversation: 1 }).workspace],
		["moving the open chat to it", run(reading, { kind: "chat", className: given.hydrology, conversation: 1 }, { kind: "shown", className: given.hydrology, ticket: reading.ticket + 1, view: given.hydrologyConversation1 }, moved).workspace],
	];
	for (const [way, there] of ways) {
		assert.equal(there.chosen, given.cellBiology, way);
		const files = run(there, { kind: "tab", tab: "files" }).workspace;
		assert.equal(withClass(view(files), "source-panel").length, 0, way);
		assert.equal(view(files).attrs["data-panel"], "closed", way);
		const back = run(files, { kind: "fresh", className: given.hydrology }, { kind: "tab", tab: "files" }).workspace;
		assert.equal(withClass(view(back), "source-panel").length, 1, way);
	}
});

test("a class refused a new name keeps the rename field open with the library's words, and an accepted name replaces the old one everywhere (brief: rename classes)", () => {
	const renaming = run(loaded, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" });
	assert.deepEqual(renaming.requests, [{ call: "renameClass", name: given.hydrology, to: "Rivers" }]);

	const refused = run(renaming.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "problem", message: "There is already a class called 'Rivers'." } });
	assert.equal(refused.workspace.renaming?.refused, "There is already a class called 'Rivers'.");

	const accepted = run(renaming.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } });
	assert.equal(accepted.workspace.renaming, undefined);
	assert.deepEqual(
		accepted.workspace.classes?.shown === "classes" ? accepted.workspace.classes.classes.map((each) => each.name) : [],
		["Rivers", "Medieval Trade", given.cellBiology],
	);
});

test("at launch each class's chats are fetched and the class holding the newest chat is the unfolded one", () => {
	const launched = run(loaded, { kind: "launch" });
	const asks = launched.requests.filter((each) => each.call === "listConversations");
	assert.deepEqual(asks.map((each) => each.className).sort(), [given.cellBiology, given.hydrology, "Medieval Trade"].sort());

	const newerCells: ConversationsView = {
		shown: "conversations",
		className: given.cellBiology,
		conversations: [{ number: 1, startedAt: "2026-12-17T10:00:00+00:00", questions: 1, firstQuestion: given.membrane.question, title: null, lastAskedAt: "2026-12-17T10:00:00+00:00" }],
	};
	const emptyList = (className: string): ConversationsView => ({ shown: "conversations", className, conversations: [] });
	const answers = asks.map((each): Message => ({
		kind: "listed",
		className: each.className,
		ticket: each.ticket,
		view: each.className === given.cellBiology ? newerCells : each.className === given.hydrology ? given.hydrologyConversations : emptyList(each.className),
	}));
	const settled = run(launched.workspace, ...answers).workspace;
	assert.deepEqual(settled.expanded, { [given.cellBiology]: true });
	const arrows = withClass(view(settled), "class-fold").map((each) => each.attrs["aria-label"]);
	assert.deepEqual(arrows, [`Show chats in ${given.hydrology}`, `Hide chats in ${given.cellBiology}`]);
});

function renamingHydrology(): Workspace {
	return run(listedHydrology, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" }).workspace;
}

const renamedRivers: Message = { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } };

test("opening a chat during a class rename finishes in the renamed class and enables asking again", () => {
	const clicked = run(renamingHydrology(), { kind: "chat", className: given.hydrology, conversation: 1 });
	const renamed = run(clicked.workspace, renamedRivers);
	const retries = renamed.requests.filter((request) => request.call === "showConversation");
	assert.equal(retries.length, 1);
	const ticket = lastTicket(retries);
	assert.notEqual(ticket, lastTicket(clicked.requests));
	assert.deepEqual(retries, [{ call: "showConversation", className: "Rivers", conversation: 1, ticket }]);
	const opened = run(renamed.workspace,
		{ kind: "shown", className: given.hydrology, ticket: lastTicket(clicked.requests), view: { shown: "problem", message: "The old name is gone." } },
		{ kind: "shown", className: "Rivers", ticket, view: { shown: "conversation", className: "Rivers", conversation: 1, replies: [given.grounded] } },
	).workspace;
	assert.equal(opened.talks["Rivers"]?.replies[0]?.reply, given.grounded);
	assert.equal(cannotAsk(opened, "Rivers"), false);
});

test("a first map still loading during a class rename supplies Where this sits even after switching to a chat", () => {
	const next = run(renamingHydrology(), { kind: "tab", tab: "map" }, { kind: "chat", className: given.hydrology, conversation: 1 });
	const renamed = run(next.workspace, renamedRivers);
	const chat = renamed.requests.find((request) => request.call === "showConversation");
	assert.ok(chat);
	assert.deepEqual(renamed.requests.filter((request) => request.call === "courseMap"), [{ call: "courseMap", className: "Rivers", ticket: 2 }]);
	assert.equal(given.hydrologyMap.shown, "map");
	const opened = run(renamed.workspace,
		{ kind: "mapped", className: given.hydrology, ticket: 1, view: { shown: "problem", message: "The old name is gone." } },
		{ kind: "shown", className: "Rivers", ticket: chat.ticket, view: { shown: "conversation", className: "Rivers", conversation: 1, replies: [given.grounded] } },
		{ kind: "mapped", className: "Rivers", ticket: 2, view: { ...given.hydrologyMap, className: "Rivers" } },
	);
	assert.equal(opened.workspace.tab, "ask");
	assert.equal(opened.requests.some((request) => request.call === "courseMap"), false);
	labelled(view(opened.workspace), "Where this sits on the Map");
});

test("opening a page during a class rename retries exactly that page and rejects the old name's reply", () => {
	const clicked = run(renamingHydrology(), { kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 2 });
	const renamed = run(clicked.workspace, renamedRivers);
	const retries = renamed.requests.filter((request) => request.call === "readPage");
	assert.equal(retries.length, 1);
	const ticket = lastTicket(retries);
	assert.deepEqual(retries, [{ call: "readPage", className: "Rivers", fileId: "d-1c0a", page: 2, ticket }]);
	const failure = { kind: "paged", ticket: lastTicket(clicked.requests), view: { shown: "problem", message: "The old name is gone." } } as const;
	const waiting = run(renamed.workspace, failure).workspace;
	assert.equal(waiting.viewing?.view, undefined);
	const page = { shown: "page", className: "Rivers", id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 2, pageCount: 12, text: "Rain falls on the watershed." } as const;
	const read = run(waiting, { kind: "paged", ticket, view: page }, failure);
	assert.match(texts(labelled(view(read.workspace), "File")), /Page 2 of 12.*Rain falls on the watershed\./);
});

test("a rename leaves already opened chats and pages alone, as well as another class's pending reads", () => {
	const clicked = run(renamingHydrology(), { kind: "chat", className: given.hydrology, conversation: 1 });
	const chat = run(clicked.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(clicked.requests), view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.grounded] } });
	const file = run(chat.workspace, { kind: "open-file", id: "d-1c0a", page: 2 });
	const page = run(file.workspace, { kind: "paged", ticket: lastTicket(file.requests), view: { shown: "page", className: given.hydrology, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 2, pageCount: 12, text: "Rain." } });
	const elsewhere = run(renamingHydrology(), { kind: "chat", className: given.cellBiology, conversation: 1 }, { kind: "open-file", id: "d-52b7", page: 1 });
	for (const before of [page, elsewhere]) {
		const after = run(before.workspace, renamedRivers);
		assert.deepEqual(after.requests.filter((request) => request.call === "readPage" || request.call === "showConversation"), []);
	}
});

test("a class renamed while a delete is held keeps the Undo of the delete, which is sent under the new name, and a move's Undo points at the renamed class (brief: Undo after every delete and move)", () => {
	const chatList = listed(inHydrology, given.hydrology, inHydrology.lists[given.hydrology]?.newest ?? 0, given.hydrologyConversations);
	const held = run(chatList, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } });
	const id = held.workspace.ticket;
	const renaming = run(held.workspace, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" });
	assert.deepEqual(renaming.requests, [{ call: "renameClass", name: given.hydrology, to: "Rivers" }]);
	const over: Message = { kind: "expired", id };
	const early = run(renaming.workspace, over);
	assert.deepEqual(early.requests, [{ call: "hold", id, ms: 7000 }], "a delete is not sent under a name that is being changed");
	const renamed = run(early.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } });
	assert.deepEqual(run(renamed.workspace, { kind: "undo" }).workspace.pending, []);
	assert.deepEqual(run(renamed.workspace, over).requests, [{ call: "deleteConversation", className: "Rivers", conversation: 1, id }]);
	const busy = run(run(reviewing(1), answerCard).workspace, { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }, { kind: "rename-start", target: { kind: "class", name: given.cellBiology } }, { kind: "rename", name: "Cells" });
	assert.deepEqual(busy.requests.map((each) => each.call).filter((call) => call !== "hold"), ["deleteConversation", "renameClass"], "a rename that has to wait lets the delete go first, so quitting meanwhile does not lose it");
	assert.deepEqual(renamed.workspace.pending.map((each) => each.target), [{ kind: "chat", className: "Rivers", conversation: 1 }]);

	const moved = run(
		loaded,
		{ kind: "move-chat", className: given.hydrology, conversation: 2, to: given.cellBiology },
		{ kind: "moved", from: given.hydrology, number: 2, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } },
	);
	const afterRename = run(moved.workspace, { kind: "renamed-class", name: given.cellBiology, view: { shown: "renamed", name: "Cells" } }, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } });
	const back = run(afterRename.workspace, { kind: "undo" });
	assert.deepEqual(back.requests, [{ call: "moveConversation", className: "Cells", conversation: 5, to: "Rivers", undoing: true, want: 2 }]);
});

test("a file can be renamed from its menu: the field shows the library's refusal, and an accepted name replaces the old one on the shelf and in the open viewer (brief: rename files)", () => {
	const target = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } as const;
	const onShelf = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 1 }).workspace;
	const menu = run(onShelf, { kind: "menu", target, x: 10, y: 10 }).workspace;
	const item = only(withClass(view(menu), "menu-item").filter((each) => texts(each) === "Rename"));
	assert.deepEqual(clicked(item), { kind: "rename-start", target });

	const editing = run(menu, clicked(item)).workspace;
	assert.ok(editing.renaming, "rename-start ignored a file");
	assert.equal(labelled(view(editing), "Rename watershed-notes.pdf").attrs["value"], "watershed-notes.pdf");
	const sentOff = run(editing, { kind: "rename", name: " week1.pdf " });
	assert.deepEqual(sentOff.requests, [{ call: "renameFile", className: given.hydrology, fileId: "d-1c0a", name: "week1.pdf" }]);

	const refused = run(sentOff.workspace, { kind: "renamed-file", className: given.hydrology, id: "d-1c0a", view: { shown: "problem", message: "A file is already called week1.pdf." } });
	assert.equal(texts(only(withClass(view(refused.workspace), "refused"))), "A file is already called week1.pdf.");

	const accepted = run(sentOff.workspace, { kind: "renamed-file", className: given.hydrology, id: "d-1c0a", view: { shown: "renamed", name: "week1.pdf" } });
	assert.deepEqual(accepted.requests, [{ call: "listClasses", ticket: 1 }, { call: "reviewOverview" }]);
	assert.equal(accepted.workspace.renaming, undefined);
	assert.equal(accepted.workspace.viewing?.file, "week1.pdf");
	assert.ok(withClass(view(accepted.workspace), "file-name").some((each) => texts(each) === "week1.pdf"));
	assert.ok(!withClass(view(accepted.workspace), "file-name").some((each) => texts(each) === "watershed-notes.pdf"));
});

function withSources(): Workspace {
	return run(
		afterAnswers(given.grounded),
		{ kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap },
		{ kind: "peeked", view: given.page3 },
		{ kind: "peeked", view: given.slide7Source },
	).workspace;
}

const renamedNotes: Message = { kind: "renamed-file", className: given.hydrology, id: "d-1c0a", view: { shown: "renamed", name: "week1.pdf" } };

test("source title: when two classes shared a filename, the panel uses the name returned for the cited passage and leaves the answer alone", () => {
	const both = holding(withSources(), { [given.hydrology]: [{ ...notesNow, id: "d-1c0a" }], [given.cellBiology]: [notesNow] });
	const renamed = run(both, renamedNotes).workspace;
	const [first] = cites(view(renamed));
	assert.ok(first);
	const waiting = run(renamed, clicked(first)).workspace;
	const title = (now: Workspace): string => texts(only(withClass(view(now), "source-title")));
	assert.equal(title(waiting), "watershed-notes.pdf");
	const missing = { ...given.page9Missing, passageId: given.notesPage3.passageId };
	assert.equal(title(run(waiting, { kind: "source", view: missing }).workspace), "watershed-notes.pdf");

	const current = { ...given.page3Pictured, file: "week1.pdf" };
	const other = { ...current, className: given.cellBiology, file: "biology.pdf" };
	assert.equal(title(run(waiting, { kind: "source", view: other }).workspace), "watershed-notes.pdf");
	const opened = run(waiting, { kind: "source", view: current }).workspace;
	assert.equal(title(opened), "week1.pdf");
	assert.equal(opened.talks[given.hydrology]?.replies[0]?.reply.citations[0]?.file, "watershed-notes.pdf");
	const reopened = run(opened, { kind: "back" }, clicked(first));
	assert.deepEqual(reopened.requests, []);
	assert.equal(title(reopened.workspace), "week1.pdf");
});

test("source title: a Map row opened during a rename shows the new name once its page arrives", () => {
	const page: Message = { kind: "openPage", file: given.notesPage3.file, unit: "page", page: 3, passage: given.notesPage3.passageId };
	const current = { ...given.page3, file: "week1.pdf" };
	const opened = run(inHydrology, { kind: "tab", tab: "map" }, page, renamedNotes, { kind: "source", view: current }).workspace;
	assert.equal(texts(only(withClass(view(opened), "source-title"))), "week1.pdf");
});

test("a renamed file takes its new name in the answers, the open source, the Guide me step and the map already loaded, and its pages still open at once (vision line 4)", () => {
	const guiding = run(withSources(), { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const [first] = cites(view(guiding));
	assert.ok(first);
	const reading = run(guiding, clicked(first)).workspace;
	assert.deepEqual(reading.reading?.source, given.page3);

	const renamed = run(reading, renamedNotes);
	assert.deepEqual(renamed.requests, [{ call: "listClasses", ticket: 1 }, { call: "reviewOverview" }]);
	const now = renamed.workspace;
	assert.deepEqual(now.reading?.source, { ...given.page3, file: "week1.pdf" });
	assert.equal(texts(only(withClass(view(now), "source-title"))), "week1.pdf");
	for (const screen of [now, run(now, { kind: "back" }).workspace, run(now, { kind: "back" }, { kind: "tab", tab: "map" }).workspace]) {
		assert.doesNotMatch(JSON.stringify(view(screen)), /watershed-notes\.pdf/);
		assert.match(JSON.stringify(view(screen)), /week1\.pdf/);
	}

	const chat = run(now, { kind: "back" }).workspace;
	const [notes, slides] = cites(view(chat));
	assert.ok(notes && slides);
	assert.equal(slides.attrs["aria-label"], "Source 2: groundwater-week-5.pptx, slide 7");
	const map = chat.maps[given.hydrology]?.view;
	assert.deepEqual(map?.shown === "map" && map.files.map((file) => file.filename), ["week1.pdf", "groundwater-week-5.pptx"]);
	assert.deepEqual(run(chat, clicked(notes)).requests, []);
	assert.deepEqual(run(chat, clicked(slides)).workspace.reading?.source, given.slide7Source);
	labelled(view(chat), "Where this sits on the Map");

	const fromMap = run(inHydrology, { kind: "openPage", file: "watershed-notes.pdf", unit: "page", page: 3, passage: given.notesPage3.passageId }, { kind: "source", view: given.page3 }, renamedNotes).workspace;
	assert.equal(texts(only(withClass(view(fromMap), "source-title"))), "week1.pdf");
	const [next, ...others] = run(fromMap, { kind: "stepPage", by: 1 }).requests;
	assert.ok(next?.call === "drawPage" && others.length === 0);
	assert.equal(next.page, 4);
	assert.doesNotMatch(JSON.stringify(next), /watershed-notes\.pdf/);
});

test("renaming one of two files that share a name leaves the other's sources alone, and a click asks the library which file was cited", () => {
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const twins = listed.map((each) => (each.name === given.hydrology ? { ...each, files: each.files.flatMap((file) => (file.id === "d-1c0a" ? [file, { ...file, id: "d-twin" }] : [file])) } : each));
	const both = run(withSources(), { kind: "classes", view: { shown: "classes", classes: twins } }).workspace;
	const deleting = run(both, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-twin", filename: "watershed-notes.pdf" } }).workspace;
	for (const before of [both, deleting]) {
		const now: Workspace = run(before, renamedNotes).workspace;
		const [notes, slides] = cites(only(withClass(view(now), "reply")));
		assert.ok(notes && slides);
		assert.equal(notes.attrs["aria-label"], "Source 1: watershed-notes.pdf, page 3");
		assert.deepEqual(run(now, clicked(notes)).requests, [{ call: "openSource", className: given.hydrology, passageId: given.notesPage3.passageId }]);
		assert.deepEqual(run(now, clicked(slides)).requests, []);
	}
});

const citedInMovedChat = { ...given.page3, className: given.cellBiology };

function movedIn(): Workspace {
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const twins = listed.map((each) => ({ ...each, files: each.files.map((file) => (file.id === "d-52b7" ? { ...file, filename: "watershed-notes.pdf" } : file)) }));
	const moving = run(
		afterAnswers(given.grounded),
		{ kind: "classes", view: { shown: "classes", classes: twins } },
		{ kind: "moved", from: given.hydrology, number: 4, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 2 } },
	);
	return run(
		moving.workspace,
		{ kind: "shown", className: given.cellBiology, ticket: lastTicket(moving.requests), view: { shown: "conversation", className: given.cellBiology, conversation: 2, replies: [given.grounded] } },
		{ kind: "peeked", view: citedInMovedChat },
	).workspace;
}

const renamedTwin: Message = { ...renamedNotes, className: given.cellBiology, id: "d-52b7" };

test("a chat moved in from another class keeps the name of the file it cites when this class renames its own file of that name", () => {
	const chat = movedIn();
	const [first] = cites(view(chat));
	assert.ok(first);
	assert.deepEqual(run(chat, clicked(first), renamedTwin).workspace.reading?.source, citedInMovedChat);

	const now = run(chat, renamedTwin).workspace;
	const [notes] = cites(view(now));
	assert.ok(notes);
	assert.equal(notes.attrs["aria-label"], "Source 1: watershed-notes.pdf, page 3");
	assert.deepEqual(run(now, clicked(notes)).requests, [{ call: "openSource", className: given.cellBiology, passageId: given.notesPage3.passageId }]);
});

const notesFile = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } as const;

const quizOnNotes: Message = { kind: "fromTopic", mode: "quiz" };
const startedNotes: Message = { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [infiltrationCard], total: 2, trouble: null } } };

test("renaming a Review file keeps the draft and resumes the same quiz after the map gets new topic IDs", () => {
	const renamed = run(chosenOnMap("Infiltration"), quizOnNotes, startedNotes, { kind: "review", message: { kind: "typed", answer: "soil" } }, { kind: "tab", tab: "files" }, renamedNotes, { kind: "tab", tab: "review" }).workspace;
	assert.equal(texts(only(withClass(view(renamed), "q-source"))), "From week1.pdf, page 6");
	assert.equal(renamed.review.session?.typed, "soil");

	const back = run(renamed, { kind: "tab", tab: "map" });
	const request = back.requests.find((each) => each.call === "courseMap");
	assert.ok(request && given.hydrologyMap.shown === "map");
	const files = given.hydrologyMap.files.map((file) => file.filename !== notesFile.filename ? file : {
		...file,
		filename: "week1.pdf",
		topics: file.topics.map((topic) => ({ ...topic, id: `week1.pdf#${String(topic.firstPage)}` })),
	});
	const mapped: Message = { kind: "mapped", className: given.hydrology, ticket: request.ticket, view: { ...given.hydrologyMap, files } };
	const same = run(back.workspace, mapped, { kind: "topic", id: "week1.pdf#5" }, quizOnNotes);
	assert.equal(same.workspace.tab, "review");
	assert.equal(same.workspace.review.session, renamed.review.session);
	assert.deepEqual(same.requests.filter((each) => each.call === "startReview"), []);
});

test("renaming a Review file follows the class and pages when questions or grades are still arriving", () => {
	const starting = run(chosenOnMap("Infiltration"), quizOnNotes).workspace;
	const next: Message = { kind: "review", message: { kind: "next" } };
	const more: Message = { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: { ...infiltrationCard, id: 22 }, trouble: null } } };
	const asked = run(starting, renamedNotes, startedNotes).workspace;
	assert.deepEqual(asked.review.session?.cards, [{ ...infiltrationCard, file: "week1.pdf" }]);
	const checking = run(starting, startedNotes, answerCard).workspace;
	const marked = run(checking, renamedNotes, gradedNow);
	assert.deepEqual(marked.requests.find((each) => each.call === "moreReview")?.scope, { ...infiltrationPages, file: "week1.pdf" });
	for (const graded of [marked.workspace, run(checking, gradedNow, renamedNotes).workspace]) {
		assert.equal(texts(only(withClass(view(graded), "q-source"))), "From week1.pdf, page 6");
		assert.equal(only(withClass(view(graded), "source-card")).attrs["aria-label"], "Show week1.pdf, page 6");
	}
	const second = run(checking, gradedNow, next, renamedNotes, more).workspace;
	assert.equal(texts(only(withClass(view(second), "q-source"))), "From week1.pdf, page 6");
});

test("renaming a Review file distinguishes classes and never guesses between same-named files in one class", () => {
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const original = listed.flatMap((each) => each.files).find((file) => file.id === notesFile.id);
	assert.ok(original);
	const twin = (className: string): Message => ({
		kind: "classes",
		view: { shown: "classes", classes: listed.map((each) => each.name === className ? { ...each, files: [...each.files, { ...original, id: "d-52b7-copy" }] } : each) },
	});
	const asking = run(chosenOnMap("Infiltration"), quizOnNotes, startedNotes).workspace;
	const other = run(asking, twin(given.cellBiology)).workspace;
	assert.equal(run(other, { ...renamedTwin, id: "d-52b7-copy" }).workspace.review, asking.review);
	const own = run(other, renamedNotes).workspace;
	assert.equal(own.review.session?.topic?.scope.file, "week1.pdf");
	assert.equal(run(own, { kind: "tab", tab: "map" }, quizOnNotes).workspace.review.session, own.review.session);
	assert.equal(run(asking, twin(given.hydrology), renamedNotes).workspace.review, asking.review);
});

function deleteRenamedNotes(now: Workspace): Workspace {
	const removed = run(now, { kind: "remove", target: { ...notesFile, filename: "week1.pdf" } }).workspace;
	const id = removed.ticket;
	return run(removed, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
}

test("renaming a Review file then deleting it removes pending questions and preserves an answer being graded", () => {
	assert.equal(deleteRenamedNotes(run(reviewing(1), renamedNotes).workspace).review.session, undefined);
	const starting = run(chosenOnMap("Infiltration"), quizOnNotes).workspace;
	const waiting = deleteRenamedNotes(run(starting, renamedNotes).workspace);
	assert.equal(run(waiting, startedNotes).workspace.review.session, undefined);
	const checking = run(starting, startedNotes, answerCard, renamedNotes).workspace;
	const graded = run(deleteRenamedNotes(checking), gradedNow);
	assert.equal(graded.workspace.review.session?.graded?.file, "week1.pdf");
	assert.deepEqual(graded.requests, [{ call: "reviewOverview" }]);
	const next: Message = { kind: "review", message: { kind: "next" } };
	assert.equal(run(graded.workspace, next).workspace.review.session?.phase, "done");

	const writing = run(starting, startedNotes, answerCard, gradedNow, next, renamedNotes).workspace;
	const late = run(deleteRenamedNotes(writing), { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: { ...infiltrationCard, id: 22 }, trouble: null } } });
	assert.equal(late.workspace.review.session?.phase, "done");
	assert.deepEqual(late.workspace.review.session.results, ["remembered"]);
});

test("a whole-class Review discards late questions from a renamed and deleted file but keeps the other files", () => {
	const elsewhere = { ...infiltrationCard, file: "other.pdf", id: 23, passageId: "another" };
	const beginning = run(inHydrology, { kind: "review", message: { kind: "begin", className: given.hydrology } }, renamedNotes).workspace;
	const late = run(deleteRenamedNotes(beginning), { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [infiltrationCard, elsewhere], total: 2, trouble: null } } });
	assert.deepEqual(late.workspace.review.session?.cards, [elsewhere]);
	assert.equal(late.workspace.review.session.total, 1);

	const fetching = run(reviewing(2), answerCard, gradedNow, renamedNotes).workspace;
	const removed = deleteRenamedNotes(fetching);
	const more = (card: ReviewCard): Message => ({ kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card, trouble: null } } });
	assert.equal(run(removed, more({ ...infiltrationCard, id: 22 })).workspace.review.session?.total, 1);
	assert.equal(run(removed, more(elsewhere)).workspace.review.session?.cards[1], elsewhere);
});

test("a Review follows successive renames for a delayed grade and leaves a new question with the old filename alone", () => {
	const again: Message = { ...renamedNotes, view: { shown: "renamed", name: "week-one.pdf" } };
	const graded = run(reviewing(2), answerCard, renamedNotes, again, gradedNow).workspace;
	assert.equal(graded.review.session?.graded?.file, "week-one.pdf");
	const newFile = { ...infiltrationCard, id: 22, passageId: "replacement" };
	const asked = run(graded, { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: newFile, trouble: null } } });
	assert.equal(asked.workspace.review.session?.cards[1], newFile);
});

function withoutNotes(start: Workspace): { workspace: Workspace; requests: Request[] } {
	const removed = run(start, { kind: "remove", target: notesFile });
	const id = removed.workspace.ticket;
	return run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } });
}

test("an answer that cited a deleted file keeps that file's name, in its open source too, when a new file of the same name is renamed", () => {
	const answered = withSources();
	const [first] = cites(view(answered));
	assert.ok(first);
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const corrected = listed.map((each) => ({ ...each, files: each.files.map((file) => (file.id === "d-1c0a" ? { ...file, id: "d-new" } : file)) }));
	const replaced = run(withoutNotes(run(answered, clicked(first)).workspace).workspace, { kind: "classes", view: { shown: "classes", classes: corrected } }).workspace;

	const now = run(replaced, { ...renamedNotes, id: "d-new" }).workspace;
	assert.equal(texts(only(withClass(view(now), "source-title"))), "watershed-notes.pdf");
	assert.deepEqual(now.reading?.source, given.page3);
	const [notes] = cites(only(withClass(view(run(now, { kind: "back" }).workspace), "reply")));
	assert.ok(notes);
	assert.equal(notes.attrs["aria-label"], "Source 1: watershed-notes.pdf, page 3");
});

test("a moved chat never takes the name of this class's own file once the file it cites was renamed or deleted, or its whole class was, and a click asks the library", () => {
	const chat = movedIn();
	const removed = run(chat, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	const withoutClass = run(removed, { kind: "expired", id: removed.ticket }, { kind: "removed", id: removed.ticket, view: { shown: "done" } }).workspace;
	const renamed = run(chat, { ...renamedNotes, view: { shown: "renamed", name: "alpha.pdf" } }).workspace;
	for (const before of [renamed, withoutNotes(chat).workspace, withoutClass]) {
		for (const now of [before, run(before, renamedTwin).workspace]) {
			const [notes] = cites(view(now));
			assert.ok(notes);
			assert.equal(notes.attrs["aria-label"], "Source 1: watershed-notes.pdf, page 3");
			assert.deepEqual(run(now, clicked(notes)).requests, [{ call: "openSource", className: given.cellBiology, passageId: given.notesPage3.passageId }]);
		}
	}
});

test("renaming or deleting a file leaves a page open in another class alone, and the next click there asks the library, because a moved chat can cite the same file", () => {
	const twin = { ...given.page3Pictured, className: given.cellBiology };
	const held = run(withSources(), { kind: "peeked", view: twin }).workspace;
	const reading = run(pick(held, given.cellBiology).workspace, { kind: "showPage", citation: given.notesPage3 }).workspace;
	assert.deepEqual(reading.reading?.source, twin);
	assert.deepEqual(run(reading, renamedNotes).workspace.reading, reading.reading);
	assert.deepEqual(withoutNotes(reading).workspace.reading, reading.reading);
	for (const after of [run(held, renamedNotes).workspace, withoutNotes(held).workspace]) {
		const opened = run(pick(after, given.cellBiology).workspace, { kind: "showPage", citation: given.notesPage3 });
		assert.deepEqual(opened.requests, [{ call: "openSource", className: given.cellBiology, passageId: given.notesPage3.passageId }]);
	}
});

const notesPictures: Message = {
	kind: "thumbed",
	view: { shown: "thumbnails", className: given.hydrology, file: "watershed-notes.pdf", thumbnails: [1, 2, 3, 4].map((page) => ({ page, width: 4, height: 3, src: `data:OLD-${String(page)}` })) },
};
const askForNotesPictures: Request = { call: "thumbnails", className: given.hydrology, file: "watershed-notes.pdf", pages: [1, 2, 3, 4] };

test("a deleted file takes its sources and its page pictures with it and the map is asked for again, so a new file of the same name shows its own pages", () => {
	const drawn = run(withSources(), { kind: "tab", tab: "map" }, notesPictures).workspace;
	const gone = withoutNotes(drawn);
	assert.deepEqual(gone.requests, [{ call: "deleteFile", className: given.hydrology, fileId: "d-1c0a", id: gone.workspace.ticket }, { call: "listClasses", ticket: 1 }, { call: "reviewOverview" }, mapRequest(3)]);

	const chat = run(gone.workspace, { kind: "tab", tab: "ask" }).workspace;
	const [notes, slides] = cites(only(withClass(view(chat), "reply")));
	assert.ok(notes && slides);
	assert.deepEqual(run(chat, clicked(notes)).requests, [{ call: "openSource", className: given.hydrology, passageId: given.notesPage3.passageId }]);
	assert.deepEqual(run(chat, clicked(slides)).requests, []);

	const replaced = run(gone.workspace, { kind: "mapped", className: given.hydrology, ticket: 3, view: given.hydrologyMap });
	assert.deepEqual(replaced.requests, [askForNotesPictures]);
	assert.doesNotMatch(JSON.stringify(view(replaced.workspace)), /data:OLD/);
});

test("a renamed file leaves no page pictures under its old name, so a new file given that name shows its own pages, and this holds after the class was renamed too", () => {
	const drawn = run(withSources(), { kind: "tab", tab: "map" }, notesPictures).workspace;
	const renamed = run(drawn, renamedNotes).workspace;
	const added = run(renamed, { kind: "tab", tab: "map" }, { kind: "mapped", className: given.hydrology, ticket: 3, view: given.hydrologyMap });
	assert.deepEqual(added.requests.at(-1), askForNotesPictures);
	assert.doesNotMatch(JSON.stringify(view(added.workspace)), /data:OLD/);

	const rivers = run(drawn, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }, { ...renamedNotes, className: "Rivers" }).workspace;
	assert.equal(Object.keys(rivers.thumbs).length, 0);
	assert.deepEqual(Object.values(rivers.peeks).map((each) => each.file), ["week1.pdf", "groundwater-week-5.pptx"]);
});

function homeCounts(hydrology: number, biology = 0): ClassesView {
	assert.ok(given.library.shown === "classes");
	return {
		shown: "classes",
		classes: given.library.classes.map((each) => ({ ...each, pagesCited: each.name === given.hydrology ? hydrology : each.name === given.cellBiology ? biology : 0 })),
	};
}

function classTicket(requests: Request[]): number {
	const reads = requests.filter((request) => request.call === "listClasses");
	assert.equal(reads.length, 1);
	assert.ok(reads[0]);
	return reads[0].ticket;
}

function homeBars(now: Workspace): string[] {
	return withClass(only(withClass(view(now), "cards")), "bar").map((bar) => (bar.attrs["aria-label"] ?? "").split(" ")[0] ?? "");
}

test("Home refreshes saved citations once on return and uses the library count even for repeated pages", () => {
	const saved = run(inHydrology,
		{ kind: "asked", view: given.answered(given.grounded) },
		{ kind: "asked", view: given.answered(given.partial) },
		{ kind: "draft", question: "W" }, { kind: "draft", question: "Wh" },
	);
	assert.deepEqual(saved.requests.filter((each) => each.call === "listClasses"), []);
	const home = run(saved.workspace, { kind: "home" });
	const ticket = classTicket(home.requests);
	assert.equal(home.requests.filter((each) => each.call === "reviewOverview").length, 1);
	assert.deepEqual(run(home.workspace, { kind: "home" }).requests.filter((each) => each.call === "listClasses"), []);
	const refreshed = run(home.workspace, { kind: "classes", ticket, view: homeCounts(6) });
	assert.deepEqual(homeBars(refreshed.workspace), ["20%", "0%", "0%"]);
	assert.deepEqual(refreshed.requests, []);
	assert.deepEqual(run(refreshed.workspace, { kind: "home" }).requests.filter((each) => each.call === "listClasses"), []);
});

test("Home refreshes when deleting another class brings the student back to it", () => {
	const elsewhere = pick(afterAnswers(given.grounded), given.cellBiology).workspace;
	const returned = run(elsewhere, { kind: "remove", target: { kind: "class", name: given.cellBiology } });
	const counted = run(returned.workspace, { kind: "classes", ticket: classTicket(returned.requests), view: homeCounts(6) }, { kind: "undo" });
	assert.deepEqual(homeBars(counted.workspace), ["20%", "0%", "0%"]);
});

test("Home updates when a checked answer arrives there and skips answers that cannot change the count", () => {
	const home = run(ask(inHydrology, "What is base flow?").workspace, { kind: "home" }).workspace;
	for (const reply of [given.grounded, given.partial]) {
		const saved = run(home, { kind: "asked", view: given.answered(reply) });
		const counted = run(saved.workspace, { kind: "classes", ticket: classTicket(saved.requests), view: homeCounts(6) }).workspace;
		assert.equal(homeBars(counted)[0], "20%");
	}
	for (const answer of [given.notSaved, given.askProblem, given.answered(given.refusal), given.answered(given.practiceProblem), given.answered({ ...given.flagged, citations: [given.notesPage3] })]) {
		const skipped = run(home, { kind: "asked", view: answer }, { kind: "home" });
		assert.deepEqual(skipped.requests.filter((each) => each.call === "listClasses"), []);
	}
});

test("Home asks for Review on the first successful class list, once", () => {
	const first = run(opening, { kind: "classes", ticket: opening.classTicket, view: given.library });
	assert.deepEqual(first.requests, [{ call: "reviewOverview" }]);
	const failed = run(opening, { kind: "classes", ticket: opening.classTicket, view: { shown: "problem", message: "Busy" } });
	assert.deepEqual(failed.requests, []);
	const renamed = run(first.workspace, renamedNotes);
	const listed = run(renamed.workspace, { kind: "classes", ticket: classTicket(renamed.requests), view: given.library });
	assert.deepEqual(listed.requests, []);
});

test("Home updates the Review count after a file deletion even if a chat move replaces the pending class list", () => {
	const due = { name: given.hydrology, due: 6, daily: 6, minutes: 5, total: 6, totalMinutes: 5, topics: [], week: [], next: null, minutesFor: [] };
	const home = run(listedHydrology, { kind: "remove", target: notesFile }, { kind: "home" },
		{ kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [due] } } }).workspace;
	assert.match(texts(view(home)), /6 questions due today/);
	const id = home.ticket;
	const pending = run(home, { kind: "expired", id }, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }).workspace;
	const deleted = run(pending, { kind: "removed", id, view: { shown: "done" } });
	const moved = run(deleted.workspace, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } });
	const classes = deleted.workspace.classes;
	assert.ok(classes?.shown === "classes");
	const listed = run(moved.workspace, { kind: "classes", ticket: classTicket(deleted.requests), view: classes }, { kind: "classes", ticket: classTicket(moved.requests), view: classes });
	assert.deepEqual([...deleted.requests, ...moved.requests, ...listed.requests].filter((each) => each.call === "reviewOverview"), [{ call: "reviewOverview" }]);
	const refreshed = run(listed.workspace, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [] } } });
	assert.deepEqual(withClass(view(refreshed.workspace), "due-today"), []);
});

test("Home refreshes both classes on a move and its undo, ignoring older counts and errors", () => {
	const moved = run(loaded, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } });
	const ticket = classTicket(moved.requests);
	const older: Message = { kind: "classes", ticket, view: homeCounts(3, 2) };
	assert.deepEqual(homeBars(run(moved.workspace, older).workspace), ["10%", "0%", "10%"]);
	const back = run(moved.workspace, { kind: "undo" }, { kind: "moved", from: given.cellBiology, number: 5, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } });
	const newer = classTicket(back.requests);
	assert.notEqual(ticket, newer);
	const current = run(back.workspace, { kind: "classes", ticket: newer, view: given.library }).workspace;
	const late = run(current, older, { kind: "classes", ticket, view: { shown: "problem", message: "Old failure" } });
	assert.equal(late.workspace, current);
	assert.deepEqual(homeBars(late.workspace), ["17%", "0%", "0%"]);
});

test("leaving Home between two chat moves still shows a class's first imported file and refreshes progress on return", () => {
	const moved = (number: number): Message => ({ kind: "moved", from: given.hydrology, number, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: number + 4 } });
	const imported = run(addingOnItsPage(), { kind: "home" }, ...balticEnds());
	const first = run(imported.workspace, moved(1));
	const second = run(first.workspace, { kind: "pick", className: "Medieval Trade" }, moved(2));
	assert.deepEqual(second.requests.filter((each) => each.call === "listClasses"), []);
	const ticket = classTicket(first.requests);
	const classes = homeCounts(3, 2);
	assert.ok(classes.shown === "classes");
	const added: ClassesView = { shown: "classes", classes: classes.classes.map((each) => each.name === "Medieval Trade" ? { ...each, files: [notesNow] } : each) };
	const loaded = run(second.workspace, { kind: "classes", ticket: classTicket(imported.requests), view: added }, { kind: "classes", ticket, view: added }).workspace;
	assert.equal(loaded.importing?.listing, false);
	assert.equal(onAsk(loaded).block, "Ask about Medieval Trade1 file · 12 pages");
	assert.equal(questionBox(loaded).attrs["disabled"], undefined);

	const home = run(loaded, { kind: "home" });
	const current: ClassesView = { shown: "classes", classes: added.classes.map((each) => ({ ...each, pagesCited: 0 })) };
	const fresh = run(home.workspace, { kind: "classes", ticket: classTicket(home.requests), view: current }).workspace;
	const late = run(fresh, { kind: "classes", ticket, view: added }, { kind: "classes", ticket, view: { shown: "problem", message: "Old failure" } });
	assert.equal(late.workspace, fresh);
	assert.deepEqual(homeBars(fresh), ["0%", "0%", "0%"]);

	const failed = run(second.workspace, { kind: "classes", ticket, view: { shown: "problem", message: "Busy" } }).workspace;
	assert.equal(failed.importing?.listing, false);
	assert.match(texts(view(failed)), /Busy/);
	const [newest, ...others] = withClass(view(failed), "toast-undo");
	assert.ok(newest);
	assert.equal(others.length, 1, "the first move keeps its Undo");
	const undo = run(failed, clicked(newest));
	assert.deepEqual(undo.requests, [{ call: "moveConversation", className: given.cellBiology, conversation: 6, to: given.hydrology, undoing: true, want: 2 }]);
});

test("only a committed chat deletion changes Home progress, and a failed read can be retried", () => {
	const removed = run(loaded, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } });
	const id = removed.workspace.ticket;
	assert.deepEqual(run(removed.workspace, { kind: "undo" }, { kind: "home" }).requests.filter((each) => each.call === "listClasses"), []);
	const expired = run(removed.workspace, { kind: "expired", id }).workspace;
	const refused = run(expired, { kind: "removed", id, view: { shown: "problem", message: "Busy" } }, { kind: "home" });
	assert.deepEqual(refused.requests.filter((each) => each.call === "listClasses"), []);
	const deleted = run(expired, { kind: "removed", id, view: { shown: "done" } });
	const failed = run(deleted.workspace, { kind: "classes", ticket: classTicket(deleted.requests), view: { shown: "problem", message: "Busy" } });
	assert.equal(homeBars(failed.workspace)[0], "17%");
	const retry = run(failed.workspace, { kind: "home" });
	const counted = run(retry.workspace, { kind: "classes", ticket: classTicket(retry.requests), view: homeCounts(0) });
	assert.equal(homeBars(counted.workspace)[0], "0%");
});

test("a late progress read cannot roll back a new class or an ordinary class list after a rename", () => {
	const home = run(afterAnswers(given.grounded), { kind: "home" });
	const old: Message = { kind: "classes", ticket: classTicket(home.requests), view: given.library };
	const renamed = run(home.workspace, renamedNotes);
	const recent = classTicket(renamed.requests);
	assert.notEqual(recent, old.ticket);
	assert.equal(run(renamed.workspace, old).workspace, renamed.workspace);
	assert.deepEqual(run(renamed.workspace, { kind: "home" }).requests.filter((each) => each.call === "listClasses"), []);

	const classes = homeCounts(6);
	assert.ok(classes.shown === "classes");
	const made = run(home.workspace, { kind: "made", view: { shown: "made", name: "Physics", pair: 3, classes: { ...classes, classes: [...classes.classes, { name: "Physics", pair: 3, files: [], pagesCited: 0 }] } } }).workspace;
	assert.equal(run(made, old).workspace, made);
});

test("a failed Home refresh while a chat move can be undone leaves Undo available", () => {
	const moved = run(loaded, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 5 } });
	const failed = run(moved.workspace, { kind: "classes", ticket: classTicket(moved.requests), view: { shown: "problem", message: "Busy" } });
	const back = run(failed.workspace, clicked(button(view(failed.workspace), "Undo")));
	assert.deepEqual(back.requests, [{ call: "moveConversation", className: given.cellBiology, conversation: 5, to: given.hydrology, undoing: true, want: 1 }]);
});

test("Home reads the clock again whenever it is shown, so its greeting and times do not go stale (brief: Home greets by the time of day)", () => {
	const home = run(inHydrology, { kind: "home" });
	assert.deepEqual(home.requests, [{ call: "readClock" }, { call: "reviewOverview" }]);
	const later = run(home.workspace, { kind: "clock", clock: { at: 5, hour: 21 } }).workspace;
	assert.deepEqual(later.clock, { at: 5, hour: 21 });
});

test("Home (approved preview): the greeting is followed by the class count, and there is no Your classes heading", () => {
	const home = run(loaded, { kind: "home" }).workspace;
	const words = texts(view(home));
	assert.match(words, /Good (morning|afternoon|evening)|Welcome back/);
	assert.match(words, /3 classes/);
	assert.doesNotMatch(words, /Your classes/);
});

test("file covers (approved preview): a PDF is a portrait sheet and a slide file a landscape one, each with the first sentence as a bold title and the rest of the first page beneath it", () => {
	const files = run(inHydrology, { kind: "tab", tab: "files" }).workspace;
	const tree = view(files);
	assert.deepEqual(withClass(tree, "cover-heading").map(texts), ["Watershed notes Week 1 A watershed is the land that drains to one outlet.", "Groundwater and base flow Week 5"]);
	assert.deepEqual(withClass(tree, "cover-text").map(texts), ["Rain that does not soak in runs over the surface to a stream."]);
	assert.deepEqual(withClass(tree, "cover-page").map((each) => each.attrs["class"]), ["cover-page pages", "cover-page slides"]);
});

test("a page or slide with no text says so in the open file in place of a lone line number, and the arrows still work", () => {
	const paged = (text: string, unit: "page" | "slide" = "page"): Node => {
		const opened = run(inHydrology, { kind: "open-file", id: "d-1c0a", page: 2 }, { kind: "paged", ticket: inHydrology.ticket + 1, view: { shown: "page", className: given.hydrology, id: "d-1c0a", file: "watershed-notes.pdf", unit, pageOrSlide: 2, pageCount: 12, text } });
		return labelled(view(run(opened.workspace, { kind: "tab", tab: "files" }).workspace), "File");
	};
	for (const text of ["", " \n\t\n"]) {
		const panel = paged(text);
		assert.equal(texts(only(withClass(panel, "source-body"))), "Fathom found no text on this page. It may be a scan, a picture or damaged.");
		assert.deepEqual(["Previous page", "Next page"].map((label) => labelled(panel, label).attrs["disabled"]), [undefined, undefined]);
	}
	assert.equal(texts(only(withClass(paged("", "slide"), "source-body"))), "Fathom found no text on this slide. It may be a scan, a picture or damaged.");

	const read = paged("Base flow\nkeeps rivers running.");
	assert.deepEqual(withClass(read, "row").map(texts), ["1Base flow", "2keeps rivers running."]);
	assert.equal(withClass(read, "muted").length, 0);
});

test("map (review): renaming the class on the Map tab keeps its map, its chosen topic and its pictures under the new name and asks for the map again", () => {
	const onTopic = run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, "Infiltration"))).workspace;
	const chosenId = onTopic.topics[given.hydrology];
	assert.ok(chosenId);
	const withPicture = run(onTopic, { kind: "thumbed", view: { shown: "thumbnails", className: given.hydrology, file: "watershed-notes.pdf", thumbnails: [{ page: 1, width: 4, height: 3, src: "data:image/webp;base64,AAAA" }] } }).workspace;

	const renaming = run(withPicture, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" });
	const done = run(renaming.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } });

	assert.equal(done.workspace.chosen, "Rivers");
	assert.equal(done.workspace.tab, "map");
	assert.equal(done.workspace.topics["Rivers"], chosenId);
	assert.equal(done.workspace.topics[given.hydrology], undefined);
	assert.equal(done.workspace.maps[given.hydrology], undefined);
	assert.notEqual(done.workspace.maps["Rivers"]?.view, undefined);
	assert.ok(Object.keys(done.workspace.thumbs).every((key) => key.startsWith("Rivers\u0000")) && Object.keys(done.workspace.thumbs).length > 0);
	assert.deepEqual(done.requests.filter((each) => each.call === "courseMap"), [{ call: "courseMap", className: "Rivers", ticket: 2 }]);
	assert.equal(withClass(view(done.workspace), "topic-row").length > 0, true);
});

test("a class renamed with a Guide me session open keeps the session under the new name, and a class deleted takes it with it (brief: rename and remove classes)", () => {
	const guided = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	assert.ok(guideHere(guided, given.hydrology));

	const renamed = run(
		guided,
		{ kind: "rename-start", target: { kind: "class", name: given.hydrology } },
		{ kind: "rename", name: "Rivers" },
		{ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } },
	).workspace;
	assert.deepEqual(renamed.guides, guided.guides.map((each) => ({ ...each, className: "Rivers" })));
	assert.equal(guideHere(renamed, "Rivers"), renamed.guides[0]);

	const removed = run(guided, { kind: "remove", target: { kind: "class", name: given.hydrology } });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.deepEqual(gone.guides, []);
});

test("a class deleted from the Map tab takes its map, its chosen and closed topic and its page pictures with it, so a new class of the same name starts clean (brief: remove classes)", () => {
	const onTopic = run(onMap().workspace, clicked(topicRowNamed(onMap().workspace, "Infiltration"))).workspace;
	const withPicture = run(onTopic, { kind: "thumbed", view: { shown: "thumbnails", className: given.hydrology, file: "watershed-notes.pdf", thumbnails: [{ page: 1, width: 4, height: 3, src: "data:image/webp;base64,AAAA" }] } }).workspace;
	assert.notEqual(withPicture.maps[given.hydrology], undefined);
	assert.notEqual(withPicture.topics[given.hydrology], undefined);
	assert.ok(Object.keys(withPicture.thumbs).length > 0);
	const shut = run(withPicture, { kind: "topic-shut" }).workspace;
	assert.deepEqual(shut.topicShut, { [given.hydrology]: true });

	const removed = run(shut, { kind: "remove", target: { kind: "class", name: given.hydrology } });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;

	assert.deepEqual(gone.maps, {});
	assert.deepEqual(gone.topics, {});
	assert.deepEqual(gone.topicShut, {});
	assert.deepEqual(gone.thumbs, {});
});

test("a class deleted takes its failed question, its search note, its picked files, its last import and its open file with it, so a new class of the same name starts clean (brief: remove classes)", () => {
	const deleted = (now: Workspace, name: string): Workspace => {
		const removed = run(now, { kind: "remove", target: { kind: "class", name } });
		const id = removed.workspace.ticket;
		return run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	};
	const remade = (now: Workspace): Workspace => {
		const classes = { shown: "classes" as const, classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] };
		return run(deleted(now, given.hydrology), { kind: "made", view: { shown: "made", name: given.hydrology, pair: 0, classes } }).workspace;
	};
	const imported = run(addFiles(inHydrology).workspace, { kind: "chose", paths: ["/a/rivers-lab.pdf"] }, { kind: "imported", view: given.mixedImportDone }, { kind: "aim", className: given.hydrology, id: "d-1c0a" }, { kind: "tab", tab: "ask" }).workspace;
	const asking = ask(imported, "What is base flow?").workspace;
	const failed = run(asking, { kind: "asked", view: given.askProblem }).workspace;
	const noted = run(asking, { kind: "asked", view: given.notSaved }).workspace;
	assert.match(texts(view(failed)), /What is base flow\?.*Claude is not signed in/s);
	assert.match(texts(view(noted)), /This answer used keyword search only/);

	const afterFailure = remade(failed);
	assert.doesNotMatch(texts(view(afterFailure)), /What is base flow\?|Claude is not signed in/);
	assert.doesNotMatch(texts(view(remade(noted))), /This answer used keyword search only/);
	assert.equal(texts(only(withClass(view(run(afterFailure, { kind: "tab", tab: "files" }).workspace), "files-title"))), "FilesNo files yet");
	for (const field of ["aimed", "talks", "lists", "expanded"] as const) {
		assert.ok(!(given.hydrology in deleted(noted, given.hydrology)[field]), field);
		assert.ok(given.hydrology in deleted(noted, "Medieval Trade")[field], field);
	}

	const openFile = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 1 }).workspace;
	const elsewhere = run(openFile, { kind: "fresh", className: given.cellBiology }).workspace;
	const renamed = run(deleted(elsewhere, given.hydrology), { kind: "renamed-class", name: given.cellBiology, view: { shown: "renamed", name: given.hydrology } }, { kind: "tab", tab: "files" }).workspace;
	assert.equal(renamed.chosen, given.hydrology);
	assert.equal(withClass(view(renamed), "source-panel").length, 0);

	const otherGone = deleted(failed, "Medieval Trade");
	assert.match(texts(view(otherGone)), /What is base flow\?.*Claude is not signed in/s);
	assert.match(texts(view(run(otherGone, { kind: "tab", tab: "files" }).workspace)), /1 of 2 files added\./);
	assert.match(texts(view(deleted(noted, "Medieval Trade"))), /This answer used keyword search only/);
	assert.equal(withClass(view(deleted(openFile, "Medieval Trade")), "source-panel").length, 1);
});

function revealedExample(): { now: Workspace; conversation: number } {
	const asked = afterAnswers(given.solvedExample);
	const conversation = asked.talks[given.hydrology]?.conversation;
	assert.ok(conversation !== null && conversation !== undefined);
	const now = run(asked, { kind: "reveal", reply: 0 }).workspace;
	assert.deepEqual(Object.keys(now.worked), [`${given.hydrology}\u0000${String(conversation)}\u00000`]);
	return { now, conversation };
}

test("a worked example's revealed steps leave with its chat, so a new chat given the same number opens unsolved (review: worked-example-state-outlives-chat)", () => {
	const { now, conversation } = revealedExample();
	const target = { kind: "chat" as const, className: given.hydrology, conversation };
	const removed = run(now, { kind: "remove", target });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.deepEqual(gone.worked, {});
});

test("a chat moved to another class carries its revealed steps to its new class and number, and Undo carries them back (review: worked-example-state-outlives-chat)", () => {
	const { now, conversation } = revealedExample();
	const there = run(now, { kind: "moved", from: given.hydrology, number: conversation, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 9 } }).workspace;
	assert.deepEqual(Object.keys(there.worked), [`${given.cellBiology}\u00009\u00000`]);
	const back = run(there, { kind: "moved", from: given.cellBiology, number: 9, undoing: true, view: { shown: "moved", className: given.hydrology, conversation } }).workspace;
	assert.deepEqual(Object.keys(back.worked), Object.keys(now.worked));
});

test("a class renamed keeps its chats' revealed steps under the new name, and a class deleted drops them (review: worked-example-state-outlives-chat)", () => {
	const { now, conversation } = revealedExample();
	const renamed = run(
		now,
		{ kind: "rename-start", target: { kind: "class", name: given.hydrology } },
		{ kind: "rename", name: "Rivers" },
		{ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } },
	).workspace;
	assert.deepEqual(Object.keys(renamed.worked), [`Rivers\u0000${String(conversation)}\u00000`]);
	const removed = run(now, { kind: "remove", target: { kind: "class", name: given.hydrology } });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.deepEqual(gone.worked, {});
});

test("a class cannot be renamed or deleted while an example's answer is being checked (review: worked-example-state-outlives-chat)", () => {
	const { now } = revealedExample();
	const checking = run(now, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
	const refused = run(checking, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.deepEqual(refused.pending, []);
	const notRenamed = run(checking, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.equal(notRenamed.renaming, undefined);
	const idle = run(now, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.notEqual(idle.renaming, undefined);
});

const waitForClass = "Wait for Hydrology to finish what it is doing, then try again.";

test("while files are being added to a class, Rename on it, its chats and its files closes the menu and says to wait, the words Delete uses", () => {
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }).workspace;
	const targets: Target[] = [
		{ kind: "class", name: given.hydrology },
		{ kind: "chat", className: given.hydrology, conversation: 2 },
		{ kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" },
	];
	for (const target of targets) {
		const menu = run(adding, { kind: "menu", target, x: 10, y: 10 }).workspace;
		for (const words of ["Rename", "Delete"]) {
			const refused = run(menu, clicked(only(withClass(view(menu), "menu-item").filter((each) => texts(each) === words)))).workspace;
			assert.equal(refused.toast?.text, waitForClass, `${words} on a busy ${target.kind}`);
			assert.equal(refused.menu, undefined);
			assert.equal(refused.renaming, undefined);
		}
	}
});

test("a chat is not moved out of a class that is answering a question, or into one, and the window says to wait", () => {
	const answering = run(inHydrology, { kind: "ask", question: "Where does base flow come from?" }).workspace;
	for (const [from, to] of [[given.hydrology, given.cellBiology], [given.cellBiology, given.hydrology]] as const) {
		const refused = run(answering, { kind: "move-chat", className: from, conversation: 1, to });
		assert.equal(refused.workspace.toast?.text, waitForClass, `moved from ${from} to ${to}`);
		assert.deepEqual(refused.requests.filter((each) => each.call !== "hold"), []);
	}
	assert.equal(run(answering, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.hydrology }).workspace.toast, undefined);
});

const longNames = [
	{ number: 1, passageId: "p-a1", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3 },
	{ number: 2, passageId: "p-a2", file: "groundwater-week-5.pptx", unit: "slide", pageOrSlide: 7 },
	{ number: 3, passageId: "p-a3", file: "Chapter 4 – Groundwater and base flow (annotated).pdf", unit: "page", pageOrSlide: 112 },
	{ number: 4, passageId: "p-a4", file: "Lab 3 – Hydrograph separation worksheet.pdf", unit: "page", pageOrSlide: 2 },
	{ number: 5, passageId: "p-a1", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 9 },
	{ number: 6, passageId: "p-a6", file: "Hydrology midterm review – all lectures combined.pptx", unit: "slide", pageOrSlide: 41 },
] as const;

const sixSources: SavedReply = { ...given.grounded, question: "Where does base flow come from?", answer: "Base flow is groundwater seeping into a channel [1] and it persists between storms [5].", citations: [...longNames] };

function sourcesOf(now: Workspace): { line: Node; pills: Node[] } {
	const shown = view(now);
	return { line: only(withClass(shown, "sources-line")), pills: withClass(shown, "source-pill") };
}

test("sources line (AS-08): an answer's sources are one closed line naming each cited file once, in the order cited, with no pills and no '+N more'", () => {
	const { line, pills } = sourcesOf(afterAnswers(sixSources));
	assert.equal(texts(line), "6 sources·watershed-notes.pdf, groundwater-week-5.pptx, Chapter 4 – Groundwater and base flow (annotated).pdf, Lab 3 – Hydrograph separation worksheet.pdf, Hydrology midterm review – all lectures combined.pptx");
	assert.equal(line.attrs["aria-expanded"], "false");
	assert.deepEqual(pills, []);
	assert.doesNotMatch(texts(line), /more/);

	const one = sourcesOf(afterAnswers({ ...given.grounded, citations: [given.notesPage3] }));
	assert.equal(texts(one.line), "1 source·watershed-notes.pdf");
});

test("sources line (AS-08): clicking the line shows a pill per source with its tag, whole file name and short place, and clicking again hides them", () => {
	const closed = afterAnswers(sixSources);
	const opened = run(closed, clicked(sourcesOf(closed).line)).workspace;
	const { line, pills } = sourcesOf(opened);
	assert.equal(line.attrs["aria-expanded"], "true");
	assert.deepEqual(pills.map((pill) => [texts(withClass(pill, "pill-tag")[0] ?? pill), withClass(pill, "pill-file")[0]?.attrs["title"], texts(withClass(pill, "pill-place")[0] ?? pill)]), [
		["1", "watershed-notes.pdf", "p. 3"],
		["2", "groundwater-week-5.pptx", "slide 7"],
		["3", "Chapter 4 – Groundwater and base flow (annotated).pdf", "p. 112"],
		["4", "Lab 3 – Hydrograph separation worksheet.pdf", "p. 2"],
		["5", "watershed-notes.pdf", "p. 9"],
		["6", "Hydrology midterm review – all lectures combined.pptx", "slide 41"],
	]);
	const closedAgain = run(opened, clicked(sourcesOf(opened).line)).workspace;
	assert.deepEqual(sourcesOf(closedAgain).pills, []);
});

test("sources line (AS-08): each answer folds on its own, and a pill opens the reader like a number in the text", () => {
	const both = afterAnswers(sixSources, given.grounded);
	const [firstLine] = withClass(view(both), "sources-line");
	assert.ok(firstLine);
	const opened = run(both, clicked(firstLine)).workspace;
	assert.deepEqual(withClass(view(opened), "sources-line").map((line) => line.attrs["aria-expanded"]), ["true", "false"]);
	const [pill] = withClass(view(opened), "source-pill");
	assert.ok(pill);
	assert.deepEqual(run(opened, clicked(pill)).requests, [{ call: "openSource", className: given.hydrology, passageId: "p-a1" }]);
});

test("sources line (AS-08): a number in the answer text opens the reader and unfolds that answer's sources", () => {
	const closed = afterAnswers(sixSources);
	const [number] = cites(view(closed));
	assert.ok(number);
	const reading = run(closed, clicked(number));
	assert.equal(reading.workspace.reading?.citation.number, 1);
	assert.equal(sourcesOf(reading.workspace).line.attrs["aria-expanded"], "true");
	assert.equal(sourcesOf(reading.workspace).pills.length, 6);
});

test("sources line (AS-08): an answer with no sources, such as a refusal or a practice problem, has no sources row", () => {
	assert.deepEqual(withClass(view(afterAnswers(given.refusal)), "sources-fold"), []);
	assert.deepEqual(withClass(view(afterAnswers(given.practiceProblem)), "sources-fold"), []);
});

const uncovered = ["Which instruments are used to measure base flow in the field.", "How often the stream gauges are read."];
const partlyTwice: SavedReply = { ...given.partial, gaps: uncovered };

function partlyOf(answer: Node): { line: Node; box: Node | undefined } {
	return { line: only(withClass(answer, "partly-line")), box: withClass(answer, "partly-box")[0] };
}

function answers(now: Workspace): Node[] {
	return nodes(view(now), (each) => each.tag === "article");
}

test("partly answered (AS-06): a partly covered answer has no heading or uncovered list around its text, and Partly answered closes its sources row, closed; a fully covered answer has none", () => {
	const [covered, partly] = answers(afterAnswers(given.grounded, partlyTwice));
	assert.ok(covered && partly);
	assert.deepEqual(withClass(partly, "heading"), []);
	assert.deepEqual(withClass(partly, "listed"), []);
	assert.deepEqual(only(withClass(partly, "sources-top")).children.map((child) => typeof child === "string" ? child : child.attrs["class"]), ["sources-line", "partly-line"]);
	const { line, box } = partlyOf(partly);
	assert.equal(texts(line), "Partly answered");
	assert.equal(line.attrs["aria-expanded"], "false");
	assert.equal(box, undefined);
	assert.doesNotMatch(texts(partly), /Not covered|instruments|gauges/);
	assert.deepEqual(withClass(covered, "partly-line"), []);
	assert.deepEqual(withClass(covered, "partly-box"), []);
});

test("partly answered (AS-06): clicking it lists each uncovered point on its own line under the row, and clicking again hides them", () => {
	const closed = afterAnswers(partlyTwice);
	const opened = run(closed, clicked(partlyOf(only(answers(closed))).line)).workspace;
	const { line, box } = partlyOf(only(answers(opened)));
	assert.equal(line.attrs["aria-expanded"], "true");
	assert.ok(box);
	assert.equal(texts(only(withClass(box, "partly-title"))), "Not covered by your files");
	assert.deepEqual(nodes(box, (each) => each.tag === "li").map(texts), uncovered);
	const fromPicked = run(afterAnswers({ ...partlyTwice, pickedFiles: ["a.pdf", "b.pptx"] }), { kind: "gaps", reply: 0 }).workspace;
	assert.equal(texts(only(withClass(view(fromPicked), "partly-title"))), "Not covered by the files you picked");
	const inHebrew = "\u05de\u05d4\u05d9 infiltration?";
	const hebrewGap = run(afterAnswers({ ...given.partial, gaps: [inHebrew], pickedFiles: ["a.pdf"] }), { kind: "gaps", reply: 0 }).workspace;
	const hebrewBox = only(withClass(view(hebrewGap), "partly-box"));
	assert.equal(texts(only(withClass(hebrewBox, "partly-title"))), "Not covered by the file you picked");
	assert.deepEqual(only(nodes(hebrewBox, (each) => each.tag === "li")).children, [{ tag: "bdi", attrs: { dir: "rtl" }, children: [inHebrew] }]);
	assert.match(copyText({ ...partlyTwice, pickedFiles: ["a.pdf"] }), /\n\nNot covered by the file you picked:\n- /);
	const closedAgain = run(opened, clicked(line)).workspace;
	assert.equal(partlyOf(only(answers(closedAgain))).line.attrs["aria-expanded"], "false");
	assert.equal(partlyOf(only(answers(closedAgain))).box, undefined);
});

test("partly answered: once a file was added after the question, or in a chat opened again or moved, the uncovered points and the copied text name the files it searched, with Ask again, as a refusal does", () => {
	const late: SavedReply = { ...partlyTwice, askedAt: refusedAt };
	const opened = run(afterAnswers(late), { kind: "gaps", reply: 0 }).workspace;
	const shown = (now: Workspace): string => texts(only(withClass(view(now), "partly-box")));
	const copied = (now: Workspace): string[] => run(now, { kind: "copy", reply: 0 }).requests.flatMap((each) => (each.call === "copy" ? [/Not covered by .*:/.exec(each.text)?.[0] ?? ""] : []));
	assert.equal(shown(opened), `Not covered by your files${uncovered.join("")}`);
	assert.deepEqual(copied(opened), ["Not covered by your files:"]);

	const added = withNewFile(opened);
	assert.equal(shown(added), `Not covered by the files it searched${uncovered.join("")}Ask again`);
	assert.deepEqual(copied(added), ["Not covered by the files it searched:"]);
	const again = run(added, clicked(button(view(added), "Ask again")));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "How is base flow measured?", conversation: 4 }]);
	assert.equal(button(view(again.workspace), "Ask again").attrs["disabled"], "");

	const moved = run(opened, { kind: "moved", from: given.hydrology, number: 4, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 2 } });
	const opening = moved.requests.find((each) => each.call === "showConversation");
	assert.ok(opening);
	const there = run(moved.workspace, { kind: "shown", className: given.cellBiology, ticket: opening.ticket, view: { shown: "conversation", className: given.cellBiology, conversation: 2, replies: [late] } }, { kind: "gaps", reply: 0 }).workspace;
	assert.equal(shown(there), shown(added));
	assert.deepEqual(copied(there), copied(added));

	const picked = withNewFile(run(afterAnswers({ ...late, pickedFiles: ["watershed-notes.pdf"] }), { kind: "gaps", reply: 0 }).workspace);
	assert.equal(shown(picked), `Not covered by the file you picked${uncovered.join("")}Ask again`);
	assert.deepEqual(copied(picked), ["Not covered by the file you picked:"]);
});

test("partly answered (AS-06): each answer opens on its own, and the uncovered points and the sources fold open and close apart, sources first", () => {
	const both = afterAnswers(given.partial, partlyTwice);
	const [first] = answers(both);
	assert.ok(first);
	const opened = run(both, clicked(partlyOf(first).line)).workspace;
	assert.deepEqual(answers(opened).map((answer) => partlyOf(answer).line.attrs["aria-expanded"]), ["true", "false"]);

	const foldOf = (now: Workspace): (string | undefined)[] => only(withClass(answers(now)[0] ?? first, "sources-fold")).children.map((child) => (typeof child === "string" ? child : child.attrs["class"]));
	const withSources = run(opened, clicked(only(withClass(answers(opened)[0] ?? first, "sources-line")))).workspace;
	assert.deepEqual(foldOf(withSources), ["sources-top", "sources", "partly-box"]);
	const sourcesClosed = run(withSources, clicked(only(withClass(answers(withSources)[0] ?? first, "sources-line")))).workspace;
	assert.deepEqual(foldOf(sourcesClosed), ["sources-top", "partly-box"]);
	const gapsClosed = run(withSources, clicked(partlyOf(answers(withSources)[0] ?? first).line)).workspace;
	assert.deepEqual(foldOf(gapsClosed), ["sources-top", "sources"]);

	const [number] = cites(answers(both)[0] ?? first);
	assert.ok(number);
	const reading = run(both, clicked(number)).workspace;
	assert.deepEqual(foldOf(reading), ["sources-top", "sources"], "a number in the text opens the sources fold, not the uncovered points");
});

const notesId = "d-1c0a";
const slidesId = "d-9f42";

function plusMenu(now: Workspace): Node {
	const opened = run(now, clicked(labelled(view(now), "Add or choose files"))).workspace;
	return only(withClass(view(opened), "menu"));
}

test("the + menu (AS-11): it sits before the mode button and offers Add files, then Ask about specific files with the class's real file count", () => {
	const row = only(withClass(view(inHydrology), "lead"));
	assert.deepEqual(
		row.children.map((child) => (typeof child === "string" ? child : child.attrs["class"])),
		["plus", "mode"],
	);
	const items = withClass(plusMenu(inHydrology), "menu-item").map(texts);
	assert.deepEqual(items, ["Add filesPDF or PowerPoint, saved to Hydrology", "Ask about specific filesPick from your 2 files in Hydrology"]);
});

test("the + menu (AS-11): Add files opens the same file picker as the Files screen, and the menu closes", () => {
	const menu = run(inHydrology, clicked(labelled(view(inHydrology), "Add or choose files")));
	const add = clicked(button(only(withClass(view(menu.workspace), "menu")), "Add filesPDF or PowerPoint, saved to Hydrology"));
	const added = run(menu.workspace, add);
	assert.deepEqual(added.requests, [{ call: "chooseFiles" }]);
	assert.equal(added.workspace.adding, undefined);
	assert.deepEqual(added.requests, addFiles(inHydrology).requests);
});

test("asking about specific files (AS-11): a picked file shows as a tag above the question, the ask names only that file, and the tag's x goes back to all files", () => {
	const listing = run(inHydrology, { kind: "adding", open: "files" }).workspace;
	assert.deepEqual(withClass(only(withClass(view(listing), "menu")), "menu-item").map(texts), ["watershed-notes.pdf12 pages", "groundwater-week-5.pptx18 slides"]);
	const picked = run(listing, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	assert.deepEqual(withClass(only(withClass(view(picked), "menu")), "menu-item").map((each) => withClass(each, "tick").length), [1, 0]);
	const tag = only(withClass(view(picked), "aim"));
	assert.equal(texts(tag), "watershed-notes.pdf");

	const scoped = ask(picked, "What is base flow?");
	assert.deepEqual(scoped.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null, files: [notesId] }]);

	const cleared = run(picked, clicked(only(withClass(tag, "aim-x")))).workspace;
	assert.deepEqual(withClass(view(cleared), "aim"), []);
	assert.deepEqual(ask(cleared, "What is base flow?").requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
});

test("asking about specific files (AS-11): picking two files sends both, picking one again takes it off, and another class keeps its own picks", () => {
	const both = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId }).workspace;
	assert.deepEqual(ask(both, "Why?").requests, [{ call: "ask", className: given.hydrology, question: "Why?", conversation: null, files: [notesId, slidesId] }]);
	const one = run(both, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	assert.deepEqual(withClass(view(one), "aim").map(texts), ["groundwater-week-5.pptx"]);
	const elsewhere = pick(one, given.cellBiology).workspace;
	assert.deepEqual(withClass(view(elsewhere), "aim"), []);
});

test("asking about specific files (AS-11): under the red Not answered line, a refusal while files are picked says the picked file does not cover it, and an unpicked refusal names the class's files (AS-12)", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId });
	const asking = ask(picked.workspace, "Who first described the water cycle?").workspace;
	const refused = run(asking, { kind: "asked", view: given.answered(given.refusal) }).workspace;
	assert.deepEqual(refused.talks[given.hydrology]?.replies[0]?.reply.pickedFiles, ["watershed-notes.pdf"]);
	assert.equal(texts(only(withClass(view(refused), "not-answered"))), "Not answered");
	assert.equal(texts(only(withClass(view(refused), "text"))), "The file you picked does not cover this. Nothing in the file you picked matched the question.");
	const plain = run(ask(inHydrology, "Who first described the water cycle?").workspace, { kind: "asked", view: given.answered(given.refusal) }).workspace;
	assert.equal(plain.talks[given.hydrology]?.replies[0]?.reply.pickedFiles, undefined);
	assert.equal(texts(only(withClass(view(plain), "text"))), "Your files for this class do not cover this. Nothing in them matched the question.");
	const two = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId });
	const both = run(ask(two.workspace, "Who?").workspace, { kind: "asked", view: given.answered(given.refusal) }).workspace;
	assert.equal(texts(only(withClass(view(both), "not-answered"))), "Not answered");
	assert.equal(texts(only(withClass(view(both), "text"))), "The files you picked do not cover this. Nothing in the files you picked matched the question.");
});

test("asking about specific files (AS-11): a picked file the class no longer has is not sent", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: "d-gone" }).workspace;
	assert.deepEqual(ask(picked, "Why?").requests, [{ call: "ask", className: given.hydrology, question: "Why?", conversation: null }]);
});

test("removing the only picked file says questions search all files again, and undo brings the tag back (AS-11, the owner's choice)", () => {
	const notes = { kind: "file", className: given.hydrology, id: notesId, filename: "watershed-notes.pdf" } as const;
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const removed = run(picked, { kind: "remove", target: notes }).workspace;
	assert.equal(removed.toast?.text, "watershed-notes.pdf was removed, so questions search all files again");
	assert.deepEqual(removed.toast.undo, { kind: "restore" });
	assert.deepEqual(aimedFiles(removed, given.hydrology), []);
	const back = run(removed, { kind: "undo" }).workspace;
	assert.deepEqual(aimedFiles(back, given.hydrology).map((file) => file.id), [notesId]);
	const unpicked = run(inHydrology, { kind: "remove", target: notes }).workspace;
	assert.equal(unpicked.toast?.text, "Deleted watershed-notes.pdf");
	const both = run(picked, { kind: "aim", className: given.hydrology, id: slidesId }, { kind: "remove", target: notes }).workspace;
	assert.equal(both.toast?.text, "Deleted watershed-notes.pdf");
	assert.deepEqual(aimedFiles(both, given.hydrology).map((file) => file.id), [slidesId]);
});

test("asking about specific files (AS-11): a pick survives changing modes, opening another chat and coming back, and Guide me's steps search only the picked files", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const guiding = run(picked, { kind: "mode", mode: "guide" }).workspace;
	assert.deepEqual(withClass(view(guiding), "aim").map(texts), ["watershed-notes.pdf"]);
	const started = run(guiding, { kind: "guideStart", question: "What is base flow?" });
	assert.deepEqual(started.requests, [{ call: "guide", className: given.hydrology, question: "What is base flow?", move: "next", turns: [], files: [notesId] }]);

	const example = run(picked, { kind: "mode", mode: "example" }).workspace;
	assert.deepEqual(ask(example, "sediment").requests, [{ call: "ask", className: given.hydrology, question: "sediment", conversation: null, mode: "example", files: [notesId] }]);

	const away = run(picked, { kind: "fresh", className: given.hydrology }, { kind: "tab", tab: "files" }, { kind: "tab", tab: "ask" }).workspace;
	assert.deepEqual(withClass(view(away), "aim").map(texts), ["watershed-notes.pdf"]);
	assert.deepEqual(ask(away, "Why?").requests, [{ call: "ask", className: given.hydrology, question: "Why?", conversation: null, files: [notesId] }]);
});

test("a new chat searches all files (the owner's choice): the picks go when you leave a chat for a new one, by any way, and stay while the new chat is still empty", () => {
	const aim: Message = { kind: "aim", className: given.hydrology, id: notesId };
	const elsewhere: Message = { kind: "aim", className: given.cellBiology, id: "d-52b7" };
	const picked = run(afterAnswers(given.grounded), elsewhere, aim).workspace;
	const searches = (now: Workspace): unknown => ask(now, "Why?").requests.find((each) => each.call === "ask");
	const everything = { call: "ask", className: given.hydrology, question: "Why?", conversation: null };
	assert.deepEqual(searches(picked), { ...everything, conversation: 4, files: [notesId] }, "a follow-up in the same chat keeps them");

	const chat = { kind: "chat", className: given.hydrology, conversation: 4 } as const;
	const guided = run(inHydrology, elsewhere, aim, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "volcanoes" }, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	const ways: Record<string, Workspace> = {
		"New chat": run(picked, { kind: "fresh" }).workspace,
		"New chat, after a first question that failed": run(inHydrology, elsewhere, aim, { kind: "ask", question: "Why?" }, { kind: "asked", view: given.askProblem }, { kind: "fresh" }).workspace,
		"New chat, while its first question is answered": run(inHydrology, elsewhere, aim, { kind: "ask", question: "Why?" }, { kind: "fresh" }, { kind: "asked", view: given.answered({ ...given.grounded, question: "Why?" }, 9) }).workspace,
		"New chat, after an answer that could not be saved": run(inHydrology, elsewhere, aim, { kind: "ask", question: "Why?" }, { kind: "asked", view: given.notSaved }, { kind: "fresh" }).workspace,
		"New chat, after Guide me": run(guided, { kind: "fresh" }, { kind: "mode", mode: "answer" }).workspace,
		"the open chat deleted": run(picked, { kind: "remove", target: chat }).workspace,
		"the open chat moved to another class": run(picked, { kind: "moved", from: given.hydrology, number: 4, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 3 } }, { kind: "pick", className: given.hydrology }).workspace,
	};
	for (const [way, now] of Object.entries(ways)) {
		assert.deepEqual(withClass(view(now), "aim"), [], way);
		assert.deepEqual(searches(now), everything, way);
		assert.deepEqual(aimedFiles(now, given.cellBiology).map((file) => file.id), ["d-52b7"], `${way}: another class keeps its picks`);
	}

	const movedAway = ways["the open chat moved to another class"] ?? picked;
	const back = run(movedAway, { kind: "moved", from: given.cellBiology, number: 3, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 4 } }).workspace;
	assert.deepEqual(aimedFiles(back, given.cellBiology).map((file) => file.id), ["d-52b7"], "undoing a move leaves the other class's picks alone");

	const again = run(ways["New chat"] ?? picked, aim, { kind: "tab", tab: "files" }, { kind: "fresh", className: given.hydrology }).workspace;
	assert.deepEqual(searches(again), { ...everything, files: [notesId] }, "files picked for a new chat stay until it has a question");
});

test("asking about specific files (AS-11): while Guide me runs its tags show the files it is locked to, cannot be removed, and the file list is locked", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "guide" }).workspace;
	const guiding = run(picked, { kind: "guideStart", question: "What is base flow?" }).workspace;
	const tag = only(withClass(view(guiding), "aim"));
	assert.equal(texts(tag), "watershed-notes.pdf");
	assert.deepEqual(withClass(tag, "aim-x"), []);
	assert.equal(button(plusMenu(guiding), "Ask about specific filesLocked while you are being guided").attrs["disabled"], "");
	const unscoped = run(inHydrology, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "What is base flow?" }).workspace;
	assert.deepEqual(withClass(view(unscoped), "aim"), []);
});

function modeMenu(now: Workspace): { shows: string; says: string | undefined; menu: Workspace; items: string[] } {
	const shown = only(withClass(view(now), "mode-button"));
	const menu = run(now, clicked(shown)).workspace;
	const items = withClass(only(withClass(view(menu), "mode-menu")), "menu-item");
	return {
		shows: texts(shown),
		says: shown.attrs["aria-label"],
		menu,
		items: items.map((each) => `${texts(only(withClass(each, "name")))}${each.attrs["aria-checked"] === "true" ? ", ticked" : ""}${each.attrs["aria-disabled"] === undefined ? "" : ", off"}`),
	};
}

const unlockedIn = (mode: string): { shows: string; says: string; items: string[] } => ({ shows: mode, says: `Mode: ${mode}`, items: ["Answer now", "Guide me", "Worked example"].map((each) => (each === mode ? `${each}, ticked` : each)) });

const modeSeen = (now: Workspace): { shows: string; says: string | undefined; items: string[] } => {
	const { shows, says, items } = modeMenu(now);
	return { shows, says, items };
};

test("Guide me (issue 761): while a guide runs in the open chat the mode shows Guide me and is locked, with the reason and Stop guiding in its menu, and once it stops the mode is the one from before", () => {
	const answered = run(inHydrology, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const locked = { shows: "Guide me", says: "Mode: Guide me, locked while you are being guided", items: ["Answer now, off", "Guide me, ticked, off", "Worked example, off", "Stop guiding"] };
	for (const [mode, name] of [["answer", "Answer now"], ["guide", "Guide me"], ["example", "Worked example"]] as const) {
		const before = run(answered, { kind: "mode", mode }).workspace;
		assert.deepEqual(modeSeen(before), unlockedIn(name));
		const writing = run(before, { kind: "guideStart", question: "What is base flow?", fromAnswer: true }).workspace;
		assert.deepEqual(modeSeen(writing), { ...locked, items: [...locked.items.slice(0, 3), "Stop guiding, off"] }, "the first step is still being written, and the card's own Stop guiding is off too");

		const guiding = run(writing, { kind: "guided", view: baseFlowStep }).workspace;
		assert.deepEqual(modeSeen(guiding), locked, name);
		const { menu } = modeMenu(guiding);
		assert.match(texts(only(withClass(view(menu), "mode-menu"))), /Stop guidingThe mode is locked while you are being guided$/);
		const other = run(menu, { kind: "mode", mode: mode === "answer" ? "example" : "answer" }).workspace;
		assert.deepEqual(modeSeen(other), locked);
		assert.equal(other.mode, mode, "no other way to a mode gets past the lock");
		assert.equal(texts(only(withClass(view(other), "toast-text"))), "You are being guided in this chat. Press Stop guiding first, or start a new chat.");

		const stopped = run(menu, clicked(button(only(withClass(view(menu), "mode-menu")), "Stop guidingThe mode is locked while you are being guided"))).workspace;
		assert.equal(guideHere(stopped, given.hydrology), undefined);
		assert.equal(stopped.modes, false, "the menu is closed");
		assert.deepEqual(modeSeen(stopped), unlockedIn(name));
		const uncovered = run(guiding, clicked(choiceAt(guiding, 0)), { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["base flow"] } }).workspace;
		assert.deepEqual(modeSeen(uncovered), unlockedIn(name), "a guide that has ended locks nothing");
	}
});

test("Guide me (issue 761): a guide in one chat leaves the mode free in a new chat, another chat and another class, and is still locked on the way back, whatever was chosen there", () => {
	const guiding = run(listedHydrology, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }).workspace;
	const guide = guideHere(guiding, given.hydrology);
	assert.ok(guide?.newChat);
	for (const away of [{ kind: "fresh" }, { kind: "chat", className: given.hydrology, conversation: 4 }, { kind: "pick", className: given.cellBiology }] satisfies Message[]) {
		const elsewhere = run(guiding, away).workspace;
		assert.deepEqual(modeSeen(elsewhere), unlockedIn("Guide me"), away.kind);
		const chosen = run(elsewhere, { kind: "mode", mode: "example" }).workspace;
		assert.deepEqual(modeSeen(chosen), unlockedIn("Worked example"), away.kind);
		const back: Workspace = run(chosen, { kind: "unsaved-chat", className: given.hydrology, newChat: guide.newChat }).workspace;
		assert.equal(guideHere(back, given.hydrology)?.id, guide.id);
		assert.equal(modeMenu(back).says, "Mode: Guide me, locked while you are being guided", away.kind);
		assert.deepEqual(modeSeen(run(back, { kind: "stopGuide" }).workspace), unlockedIn("Worked example"), away.kind);
	}
});

const guidedWithExampleHidden = (question: string): Workspace => {
	const guiding = run(listedHydrology, { kind: "guideStart", question }, { kind: "guided", view: baseFlowStep }).workspace;
	const newChat = guideHere(guiding, given.hydrology)?.newChat;
	assert.ok(newChat);
	const back = run(guiding, { kind: "fresh" }, { kind: "mode", mode: "example" }, { kind: "unsaved-chat", className: given.hydrology, newChat }).workspace;
	assert.equal(modeMenu(back).shows, "Guide me");
	return back;
};

test("Guide me (issue 761): Explain it to me gives a plain answer when Worked example was chosen in another chat or before Ask again, and that choice shows again", () => {
	const plain = [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }];
	const back = guidedWithExampleHidden("What is base flow?");
	const failed = run(inGuideMode, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const again = run(failed, { kind: "mode", mode: "example" }, { kind: "askAgain" }, { kind: "guided", view: baseFlowStep }).workspace;
	for (const guiding of [back, again]) {
		const explained = run(guiding, clicked(choiceAt(guiding, 0)), { kind: "guided", view: nextStep }, { kind: "explain" });
		assert.deepEqual(explained.requests.filter((each) => each.call === "ask"), plain);
		assert.deepEqual(modeSeen(explained.workspace), unlockedIn("Worked example"));
	}
});

test("Guide me (issue 761): a question from Search or Ask about it on the Map gets a plain answer in Answer now when the guide on screen hid another mode, also from Home, and keeps a mode the student can see", () => {
	const back = guidedWithExampleHidden("What is base flow?");
	const asksIn = (now: Workspace, message: Message): unknown[] => {
		const { workspace, requests } = run(now, message);
		return [requests.flatMap((each) => (each.call === "ask" ? [each.mode ?? "answer"] : [])), modeMenu(workspace).shows];
	};
	const search: Message = { kind: "askIn", className: given.hydrology, question: "What is a watershed?" };
	assert.deepEqual(asksIn(back, search), [["answer"], "Answer now"]);
	assert.deepEqual(asksIn(run(back, { kind: "home" }).workspace, search), [["answer"], "Answer now"]);
	assert.deepEqual(asksIn(run(back, { kind: "home" }).workspace, { ...search, className: given.cellBiology }), [["answer"], "Answer now"]);
	const elsewhere = run(back, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(modeMenu(elsewhere).shows, "Worked example");
	assert.deepEqual(asksIn(elsewhere, search), [["example"], "Worked example"]);

	const guiding = run(chosenOnMap("Infiltration"), { kind: "mode", mode: "example" }, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: baseFlowStep }, { kind: "tab", tab: "map" }).workspace;
	assert.deepEqual(asksIn(guiding, clicked(button(topicActions(guiding), "Ask about it"))), [["answer"], "Answer now"]);

	const writing = run(guidedWithExampleHidden("What is base flow?"), { kind: "say", text: "Groundwater" }).workspace;
	assert.equal(run(writing, search).workspace.mode, "example", "a question that cannot be asked yet changes no mode");
});

test("Guide me (issue 761): after a guide started on the Map the mode is the one from before, and one whose first step fails puts its question back in Guide me", () => {
	for (const [mode, name] of [["answer", "Answer now"], ["example", "Worked example"]] as const) {
		const chosen = run(chosenOnMap("Infiltration"), { kind: "mode", mode }, { kind: "tab", tab: "map" }).workspace;
		const writing = run(chosen, clicked(button(topicActions(chosen), "Guide me"))).workspace;
		const guiding = run(writing, { kind: "guided", view: baseFlowStep }).workspace;
		assert.equal(modeMenu(guiding).shows, "Guide me");
		assert.deepEqual(modeSeen(run(guiding, { kind: "stopGuide" }).workspace), unlockedIn(name));
		const failed = run(writing, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
		assert.equal(inBox(failed), "Explain \u201cInfiltration\u201d from watershed-notes.pdf.");
		assert.deepEqual(modeSeen(failed), unlockedIn("Guide me"));
	}
});

test("Guide me (issue 761): stopping a step keeps the lock while the guide goes on, and a stopped first step puts its question back in Guide me", () => {
	const chosen = run(chosenOnMap("Infiltration"), { kind: "mode", mode: "example" }, { kind: "tab", tab: "map" }).workspace;
	const writing = run(chosen, clicked(button(topicActions(chosen), "Guide me"))).workspace;
	const back = run(writing, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(back), "Explain \u201cInfiltration\u201d from watershed-notes.pdf.");
	assert.deepEqual(modeSeen(back), unlockedIn("Guide me"));
	const guiding = run(writing, { kind: "guided", view: baseFlowStep }).workspace;
	const later = run(guiding, clicked(choiceAt(guiding, 0)), { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(modeMenu(later).says, "Mode: Guide me, locked while you are being guided");
	assert.equal(later.mode, "example");
});

test("Guide me (issue 761): while a step is being written the greyed Stop guiding in the mode menu says what to do instead", () => {
	const { menu, items } = modeMenu(run(started().workspace, { kind: "guided", view: baseFlowStep }, { kind: "say", text: "Groundwater" }).workspace);
	assert.equal(items.at(-1), "Stop guiding, off");
	assert.match(texts(only(withClass(view(menu), "mode-menu"))), /Stop guidingWait for this step, or press Stop first$/);
});

test("asking about specific files (AS-11): picking files is allowed in Guide me", () => {
	const guiding = run(inHydrology, { kind: "mode", mode: "guide" }).workspace;
	const item = button(plusMenu(guiding), "Ask about specific filesPick from your 2 files in Hydrology");
	assert.equal(item.attrs["disabled"], undefined);
});

test("scoped refusal reason (AS-11): one picked file or several give their own sentence, and anything else gives none", () => {
	const refused = (pickedFiles?: string[], state: SavedReply["state"] = "REFUSAL"): SavedReply => ({ ...given.refusal, state, ...(pickedFiles === undefined ? {} : { pickedFiles }) });
	assert.equal(refusalReason(refused(["a.pdf"])), "The file you picked does not cover this.");
	assert.equal(refusalReason(refused(["a.pdf", "b.pptx"])), "The files you picked do not cover this.");
	assert.equal(refusalReason(refused([])), undefined);
	assert.equal(refusalReason(refused()), undefined);
	assert.equal(refusalReason(refused(["a.pdf"], "PARTIAL")), undefined);
});

test("file tags and the suggestion overlay (AS-11): the tag row and the text field are separate keyed children, and the suggestion and Listening overlays sit inside the field, not the box's corner", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const box = only(withClass(view(picked), "box"));
	assert.deepEqual(box.children.map((child) => (typeof child === "string" ? "" : (child.key ?? ""))), ["aims", "field", "box-row"]);
	assert.deepEqual(withClass(only(withClass(box, "aims")), "aim").map((tag) => tag.key), [`aim-${notesId}`]);
	const field = only(withClass(box, "field"));
	assert.equal(withClass(field, "ghost").length, 1);
	assert.equal(nodes(field, (each) => each.tag === "textarea").length, 1);
	const listening = run(picked, { kind: "listen" }).workspace;
	assert.equal(withClass(only(withClass(view(listening), "field")), "hear").length, 1);
});

test("the + menu (AS-11): it closes wherever the mode menu closes, and opening the file list while Guide me starts cannot change the locked files", () => {
	const open = run(inHydrology, { kind: "adding", open: "files" }).workspace;
	for (const message of [{ kind: "tab", tab: "files" }, { kind: "mode", mode: "example" }, { kind: "pick", className: given.cellBiology }, { kind: "fresh" }, { kind: "listen" }] satisfies Message[]) {
		assert.equal(run(open, message).workspace.adding, undefined, message.kind);
	}
	const aimed = run(open, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "What is base flow?" }).workspace;
	assert.equal(aimed.adding, undefined);
	assert.deepEqual(guideHere(aimed, given.hydrology)?.files, [notesId]);
});

test("Guide me tags (AS-11): they unlock when the guide ends on a refusal, so a tag can be cleared before asking again", () => {
	const guiding = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "guide" }, { kind: "guideStart", question: "volcanoes" }).workspace;
	const ended = run(guiding, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	const tag = only(withClass(view(ended), "aim"));
	assert.equal(withClass(tag, "aim-x").length, 1);
	assert.equal(button(plusMenu(ended), "Ask about specific filesPick from your 2 files in Hydrology").attrs["disabled"], undefined);
	assert.match(texts(only(withClass(view(ended), "guide-card"))), /^.*Nothing in the file you picked covers this question/);
	assert.match(texts(only(withClass(view(ended), "guide-card"))), /Not covered by the file you picked:volcanoes/);
});

test("picked files wording (AS-11): the refusal body, the waiting line and the Practice problem name the picks, not the whole class", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId }).workspace;
	const asking = ask(picked, "Who?").workspace;
	assert.equal(texts(only(withClass(view(asking), "waiting"))), "Looking through your 2 files…");
	const one = ask(run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace, "Who?").workspace;
	assert.equal(texts(only(withClass(view(one), "waiting"))), "Looking through your 1 file…");
	const refused = run(one, { kind: "asked", view: given.answered(given.refusal) }).workspace;
	assert.equal(texts(only(withClass(view(refused), "answer"))).includes("Nothing in the file you picked matched the question."), true);
	assert.equal(texts(view(refused)).includes("for this class matched"), false);

	const solved = run(run(inHydrology, { kind: "aim", className: given.hydrology, id: slidesId }).workspace, { kind: "asked", view: given.answered(given.solvedExample) }).workspace;
	const practice = run(solved, { kind: "practice", reply: 0 });
	assert.deepEqual(practice.requests.map((request) => ("files" in request ? request.files : undefined)), [[slidesId]]);
	assert.deepEqual(practice.workspace.asking?.picked, ["groundwater-week-5.pptx"]);
});

test("Add files from the chat (AS-11): the Files tab opens only once files are chosen, and the item is greyed out while an import runs", () => {
	const started = run(inHydrology, { kind: "add" });
	assert.equal(started.workspace.tab, "ask");
	assert.equal(run(started.workspace, { kind: "chose", paths: [] }).workspace.tab, "ask");
	assert.equal(run(started.workspace, { kind: "chose", paths: ["/a.pdf"] }).workspace.tab, "files");
	const busy = run(started.workspace, { kind: "tab", tab: "ask" }).workspace;
	assert.equal(button(plusMenu(busy), "Add filesPDF or PowerPoint, saved to Hydrology").attrs["disabled"], "");
});

test("renaming a class keeps its picked files, and suggestions come only from the picked files (AS-11)", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const renamed = run(
		picked,
		{ kind: "rename-start", target: { kind: "class", name: given.hydrology } },
		{ kind: "rename", name: "Rivers" },
		{ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } },
	).workspace;
	assert.deepEqual(renamed.aimed, { Rivers: [notesId] });
	const hints = view(picked);
	assert.deepEqual(withClass(only(withClass(hints, "ghost")), "ghost-text").map(texts), ["What are the main ideas in watershed notes?"]);
});

test("answer actions (AS-07): the time a question was asked is spelled out, never abbreviated", () => {
	const clockAt = (at: Date): Workspace => run(opening, { kind: "clock", clock: { at: at.getTime(), hour: at.getHours() } }).workspace;
	const at = new Date(2026, 11, 14, 15, 30, 0);
	const now = clockAt(at);
	const before = (minutes: number): string => new Date(at.getTime() - minutes * 60_000).toISOString();
	assert.equal(askedWords(before(0), now), "Just now");
	assert.equal(askedWords(before(1), now), "1 minute ago");
	assert.equal(askedWords(before(4), now), "4 minutes ago");
	assert.equal(askedWords(before(60), now), "1 hour ago");
	assert.equal(askedWords(before(150), now), "2 hours ago");
	assert.equal(askedWords(new Date(2026, 11, 13, 23, 50).toISOString(), now), "Yesterday");
	assert.equal(askedWords(new Date(2026, 11, 9, 12, 0).toISOString(), now), "Dec 9");
	assert.equal(askedWords(new Date(2025, 5, 2, 12, 0).toISOString(), now), "Jun 2, 2025");
	assert.equal(askedWords(before(4), opening), "");
});

for (const [zone, changes] of [
	["Pacific/Auckland", [[2026, 3, 5], [2026, 8, 27]]],
	["America/New_York", [[2026, 2, 8], [2026, 10, 1]]],
	["Europe/London", [[2026, 2, 29], [2026, 9, 25]]],
	["Australia/Lord_Howe", [[2026, 3, 5], [2026, 9, 4]]],
	["Asia/Kolkata", [[2026, 5, 1]]],
] as const) {
	test(`the day a question was asked goes by the calendar in ${zone}, also around a change of the clocks`, (t) => {
		const before = process.env["TZ"];
		t.after(() => {
			if (before === undefined) {
				delete process.env["TZ"];
			} else {
				process.env["TZ"] = before;
			}
		});
		process.env["TZ"] = zone;
		for (const [year, month, changed] of changes) {
			for (const today of [changed - 1, changed, changed + 1, changed + 2]) {
				const at = new Date(year, month, today, 10, 0);
				const now = run(opening, { kind: "clock", clock: { at: at.getTime(), hour: 10 } }).workspace;
				const asked = (daysAgo: number, hour: number): string => askedWords(new Date(year, month, today - daysAgo, hour, 30).toISOString(), now);
				const place = `${zone}, ${at.toDateString()}`;
				assert.match(asked(0, 4), /^[4-6] hours ago$/, place);
				assert.equal(asked(1, 0), "Yesterday", place);
				assert.equal(asked(1, 23), "Yesterday", place);
				assert.equal(asked(2, 23), new Date(year, month, today - 2).toLocaleDateString("en-US", { month: "short", day: "numeric" }), place);
			}
		}
	});
}

test("answer actions (AS-07): the minute-by-minute time sits outside the live region, which carries only Copied and Review messages", () => {
	const now = run(afterAnswers(given.grounded), { kind: "clock", clock: { at: Date.parse("2026-12-14T19:09:00-05:00"), hour: 19 } }).workspace;
	const row = only(withClass(view(now), "answer-acts"));
	const live = nodes(row, (each) => each.attrs["aria-live"] === "polite");
	assert.equal(live.length, 1);
	assert.equal(texts(only(live)), "");
	assert.ok(texts(only(withClass(row, "asked-at"))).endsWith(" ago"));
	assert.equal(nodes(only(live), (each) => each.attrs["class"] === "asked-at").length, 0);
	const copied = run(now, { kind: "copied", reply: 0, ok: true }).workspace;
	assert.equal(texts(only(nodes(only(withClass(view(copied), "answer-acts")), (each) => each.attrs["aria-live"] === "polite"))), "Copied");
});

test("source reader (AS-14): a page that failed to draw after the reader moved on is filed under the page that was asked for, not the one on show", () => {
	const reading = readingPictured();
	const late = run(
		reading.workspace,
		{ kind: "stepPage", by: 1 },
		{ kind: "stepPage", by: 1 },
		{ kind: "drew", className: given.hydrology, passageId: "p-7f3a91", page: 4, view: { shown: "problem", message: "That page could not be drawn." } },
	);
	assert.equal(late.workspace.reading?.page, 5);
	assert.equal(late.workspace.reading.drawn[5], undefined);
	assert.equal(late.workspace.reading.drawn[4], "That page could not be drawn.");
});

const signedOutWords = "Fathom couldn’t answer: Claude isn’t signed in on this Mac, or its sign-in has expired.";
const signedOutAnswer = { shown: "problem", message: signedOutWords, signedOut: true } as const;
const checkedAs = (now: Workspace, claude: Extract<Message, { kind: "status" }>["view"]["claude"]): Workspace => run(now, { kind: "status", view: { shown: "ready", claude } }).workspace;
const footOf = (now: Workspace): string => texts(only(withClass(view(now), "claude-foot")));
const claudeBannerOf = (now: Workspace): Node[] => withClass(view(now), "sign-in");

test("sign-in to Claude (issue #418's plan): the sidebar foot and banner say whether Claude is ready, and say nothing when Claude is not the one answering", () => {
	const ready = checkedAs(loaded, { state: "ready", email: "you@example.com", plan: "max" });
	assert.equal(footOf(ready), "Claude readyyou@example.com");
	assert.equal(only(withClass(view(ready), "who")).attrs["title"], "you@example.com", "an address too long for the class list can be read on hover");
	assert.deepEqual(claudeBannerOf(ready), []);

	const through = checkedAs(loaded, { state: "ready", email: "you@example.com", plan: "max", address: "claude.school.example" });
	assert.equal(footOf(through), "Claude readyyou@example.comthrough claude.school.example");
	assert.equal(withClass(view(through), "who")[1]?.attrs["title"], "Claude’s own settings on this Mac send your questions through claude.school.example.");

	const signedOut = checkedAs(loaded, { state: "signed-out" });
	assert.equal(footOf(signedOut), "Not signed inSign in");
	assert.equal(texts(only(claudeBannerOf(signedOut))), "Fathom can’t answer yet: Claude isn’t signed in on this Mac.Sign in to Claude");

	const unknown = checkedAs(loaded, { state: "unknown" });
	assert.equal(footOf(unknown), "Couldn’t checkTry again");
	assert.deepEqual(claudeBannerOf(unknown), []);
	const retried = run(unknown, clicked(button(view(unknown), "Try again")));
	assert.deepEqual(retried.requests, [{ call: "status" }]);
	assert.deepEqual(run(retried.workspace, clicked(button(view(retried.workspace), "Try again"))).requests, []);

	for (const quiet of [loaded, checkedAs(loaded, { state: "unused" })]) {
		assert.deepEqual(withClass(view(quiet), "claude-foot"), []);
		assert.deepEqual(claudeBannerOf(quiet), []);
	}
});

test("sign-in to Claude (issue #418's plan): Sign in to Claude starts one sign-in, waits with Open the page again and Cancel, and Cancel returns to signed out, where Open the page again starts nothing", () => {
	const signedOut = checkedAs(loaded, { state: "signed-out" });
	const started = run(signedOut, clicked(button(view(signedOut), "Sign in to Claude")));
	assert.deepEqual(started.requests, [{ call: "signIn" }]);
	const waiting = started.workspace;
	assert.equal(texts(only(claudeBannerOf(waiting))), "Finish signing in on the Claude page in your browser. Fathom carries on by itself.Open the page againCancel");
	assert.equal(footOf(waiting), "Signing in…");
	assert.deepEqual(run(waiting, { kind: "signIn" }).requests, []);

	assert.deepEqual(run(waiting, clicked(button(view(waiting), "Open the page again"))).requests, [{ call: "signInAgain" }]);
	assert.deepEqual(run(waiting, clicked(button(view(waiting), "Cancel"))).requests, [{ call: "cancelSignIn" }]);
	const cancelled = run(waiting, { kind: "signInEnded", end: "cancelled" }).workspace;
	assert.equal(texts(only(claudeBannerOf(cancelled))), "Fathom can’t answer yet: Claude isn’t signed in on this Mac.Sign in to Claude");
	assert.equal(footOf(cancelled), "Not signed inSign in");
	assert.deepEqual(run(cancelled, { kind: "signInAgain" }).requests, []);
});

test("sign-in to Claude (issue #418's plan): a sign-in that ends well is checked again, and only a ready answer brings the notice and the ready line", () => {
	const waiting = run(checkedAs(loaded, { state: "signed-out" }), { kind: "signIn" }).workspace;
	const ended = run(waiting, { kind: "signInEnded", end: "signed-in" });
	assert.deepEqual(ended.requests, [{ call: "status" }]);
	assert.equal(texts(only(claudeBannerOf(ended.workspace))), "Finish signing in on the Claude page in your browser. Fathom carries on by itself.");

	const ready = run(ended.workspace, { kind: "status", view: { shown: "ready", claude: { state: "ready", email: "you@example.com", plan: "pro" } } });
	assert.equal(texts(only(withClass(view(ready.workspace), "toast"))), "Signed in to Claude. Fathom is ready to answer.");
	assert.equal(footOf(ready.workspace), "Claude readyyou@example.com");
	assert.deepEqual(claudeBannerOf(ready.workspace), []);

	const stillOut = run(ended.workspace, { kind: "status", view: { shown: "ready", claude: { state: "signed-out" } } }).workspace;
	assert.equal(stillOut.toast, undefined);
	assert.equal(texts(only(claudeBannerOf(stillOut))), "Fathom can’t answer yet: the sign-in to Claude didn’t finish.Try again");
});

test("sign-in to Claude (issue #418's plan): a sign-in that does not finish or runs out of time says so, and Try again starts a new one", () => {
	const waiting = run(checkedAs(loaded, { state: "signed-out" }), { kind: "signIn" }).workspace;
	const failed = run(waiting, { kind: "signInEnded", end: "not-finished" }).workspace;
	assert.equal(texts(only(claudeBannerOf(failed))), "Fathom can’t answer yet: the sign-in to Claude didn’t finish.Try again");
	assert.deepEqual(run(failed, clicked(button(view(failed), "Try again"))).requests, [{ call: "signIn" }]);
});

test("sign-in to Claude (review of issue #418's sign-in): a sign-in that did not finish stops saying so once a later check finds Claude ready, as after signing in from Terminal", () => {
	const waiting = run(checkedAs(loaded, { state: "signed-out" }), { kind: "signIn" }).workspace;
	const failed = run(waiting, { kind: "signInEnded", end: "not-finished" }).workspace;

	const ready = checkedAs(failed, { state: "ready", email: "you@example.com", plan: "max" });
	assert.deepEqual(claudeBannerOf(ready), []);
	assert.equal(footOf(ready), "Claude readyyou@example.com");

	const stillOut = checkedAs(failed, { state: "signed-out" });
	assert.equal(texts(only(claudeBannerOf(stillOut))), "Fathom can’t answer yet: the sign-in to Claude didn’t finish.Try again");
});

test("sign-in to Claude (issue #418's plan): a question Claude could not answer because it is signed out offers Sign in to Claude, then Ask again with the same question", () => {
	const ready = checkedAs(inHydrology, { state: "ready", email: "you@example.com", plan: "max" });
	const asking = ask(ready, "How is base flow measured?").workspace;
	const failed = run(asking, { kind: "asked", view: signedOutAnswer }).workspace;
	const block = only(withClass(view(failed), "claude-needed"));
	assert.equal(texts(block), `${signedOutWords}Sign in to Claude`);
	assert.deepEqual(claudeBannerOf(failed), []);
	assert.equal(footOf(failed), "Not signed inSign in");

	const signingIn = run(failed, clicked(button(block, "Sign in to Claude"))).workspace;
	const waitingButton = button(only(withClass(view(signingIn), "claude-needed")), "Signing in…");
	assert.equal(waitingButton.attrs["disabled"], "");
	assert.equal(waitingButton.click, undefined);

	const back = run(signingIn, { kind: "signInEnded", end: "signed-in" }, { kind: "status", view: { shown: "ready", claude: { state: "ready", email: "you@example.com", plan: "max" } } }).workspace;
	const again = run(back, clicked(button(only(withClass(view(back), "claude-needed")), "Ask again")));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "How is base flow measured?", conversation: null }]);
	assert.deepEqual(withClass(view(again.workspace), "claude-needed"), []);
});

test("sign-in to Claude: Ask again pressed while dictating stops the helper and asks about the same picked file", () => {
	const ready = { state: "ready", email: "you@example.com", plan: "max" } as const;
	const aimed = run(checkedAs(inHydrology, ready), { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const failed = run(ask(aimed, "How is base flow measured?").workspace, { kind: "asked", view: signedOutAnswer }).workspace;
	const now = listening(checkedAs(failed, ready));
	const again = run(now, clicked(button(view(now), "Ask again")));
	assert.deepEqual(again.requests, [{ call: "stopListening" }, { call: "ask", className: given.hydrology, question: "How is base flow measured?", conversation: null, files: [notesId] }]);
	assert.deepEqual(again.workspace.asking?.picked, ["watershed-notes.pdf"]);
	assert.equal(again.workspace.voice, undefined);
});

test("sign-in to Claude (issue #418's plan): any other failed question keeps its own words and no sign-in button", () => {
	const asking = ask(checkedAs(inHydrology, { state: "ready", email: null, plan: null }), "How is base flow measured?").workspace;
	const failed = run(asking, { kind: "asked", view: { shown: "problem", message: "ERROR: no answer.\n\nClaude stopped before it finished." } }).workspace;
	assert.deepEqual(withClass(view(failed), "claude-needed"), []);
	assert.equal(footOf(failed), "Claude ready");
});

test("sign-in to Claude (issue #418's plan): Guide me, checking an answer and Review that fail because Claude is signed out turn the sidebar and banner to signed out", () => {
	const ready = checkedAs(inHydrology, { state: "ready", email: "you@example.com", plan: "max" });
	const failures: Message[] = [
		{ kind: "guided", view: signedOutAnswer },
		{ kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: signedOutAnswer },
		{ kind: "review", message: { kind: "started", ticket: 1, view: signedOutAnswer } },
	];
	for (const failure of failures) {
		const after = run(ready, failure).workspace;
		assert.equal(footOf(after), "Not signed inSign in", failure.kind);
		assert.equal(texts(only(claudeBannerOf(after))), "Fathom can’t answer yet: Claude isn’t signed in on this Mac.Sign in to Claude", failure.kind);
	}
});

test("sign-in to Claude (issue #418's plan): coming back to the window checks Claude again, but not before the first check, while one is running, during a sign-in or when Claude is not used", () => {
	const ready = checkedAs(loaded, { state: "ready", email: "you@example.com", plan: "max" });
	const focused = run(ready, { kind: "focused" });
	assert.deepEqual(focused.requests, [{ call: "status" }]);
	assert.deepEqual(run(focused.workspace, { kind: "focused" }).requests, []);
	assert.deepEqual(run(checkedAs(loaded, { state: "signed-out" }), { kind: "focused" }).requests, [{ call: "status" }]);

	const signingIn = run(checkedAs(loaded, { state: "signed-out" }), { kind: "signIn" }).workspace;
	for (const quiet of [loaded, checkedAs(loaded, { state: "unused" }), signingIn]) {
		assert.deepEqual(run(quiet, { kind: "focused" }).requests, []);
	}
});

test("a pending question file failure gives a notice without interrupting the answer", () => {
	const waiting = ask(inHydrology, "What is base flow?").workspace;
	assert.ok(waiting.asking);
	for (const action of ["save", "clear", "restore"] as const) {
		const step = run(waiting, { kind: "questionProblem", action });
		assert.equal(step.workspace.asking, waiting.asking);
		assert.equal(step.workspace.trouble, undefined);
		assert.match(texts(only(withClass(view(step.workspace), "toast-text"))), /question/);
		assert.deepEqual(step.requests.map((request) => request.call), ["hold"]);
	}
});

test("a question storage notice leaves a pending delete's Undo in place", () => {
	const removed = run(inHydrology, { kind: "remove", target: notesFile }).workspace;
	const notice = run(removed, { kind: "questionProblem", action: "clear" });
	assert.equal(notice.workspace.toast?.id, removed.toast?.id);
	assert.match(texts(only(withClass(view(notice.workspace), "toast-text"))), /saved question/);
	const undone = run(notice.workspace, clicked(button(view(notice.workspace), "Undo")), { kind: "closing" });
	assert.deepEqual(undone.requests, []);
	assert.deepEqual(undone.workspace.pending, []);
});

const leftByQuit: KeptQuestion = { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer", files: [] };

function broughtBack(question: KeptQuestion, start: Workspace = loaded): { workspace: Workspace; requests: Request[] } {
	return run(start, { kind: "kept", question });
}

function leftWords(now: Workspace): string {
	return texts(only(withClass(only(withClass(view(now), "replies")), "note")));
}

test("quit while Claude answers: the question to keep is the one being asked, with its chat, mode and picked files, and none once its answer is in", () => {
	assert.equal(unanswered(inHydrology), null);
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const asking = ask(picked, "What is base flow?").workspace;
	assert.deepEqual(unanswered(asking), { ...leftByQuit, files: ["watershed-notes.pdf"] });
	assert.equal(unanswered(run(asking, { kind: "asked", view: given.answered(given.grounded) }).workspace), null);
	assert.equal(unanswered(run(asking, { kind: "asked", view: given.answered(given.refusal) }).workspace), null);

	const chat = inConversation1();
	assert.deepEqual(unanswered(ask(chat, "And in winter?").workspace), { ...leftByQuit, conversation: 1, question: "And in winter?" });
	const example = run(chat, { kind: "mode", mode: "example" }).workspace;
	assert.deepEqual(unanswered(ask(example, "sediment").workspace), { ...leftByQuit, conversation: 1, question: "sediment", mode: "example" });
	const practice = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }).workspace;
	assert.deepEqual(unanswered(practice), { ...leftByQuit, conversation: 4, question: "how much storage a reservoir loses to sediment", mode: "practice" });
});

test("quit while Claude answers: the first Guide me step keeps the question, and a later one leaves it to the guide that is kept", () => {
	const picked = run(inGuideMode, { kind: "aim", className: given.hydrology, id: slidesId }).workspace;
	const first = ask(picked, "What is base flow?").workspace;
	const kept: KeptQuestion = { ...leftByQuit, mode: "guide", files: ["groundwater-week-5.pptx"] };
	assert.deepEqual(unanswered(first), kept);
	const hinted = run(first, { kind: "guided", view: baseFlowStep }).workspace;
	assert.equal(unanswered(hinted), null);
	const tried = run(hinted, clicked(choiceAt(hinted, 1))).workspace;
	const helperStopped = run(tried, { kind: "home" }, { kind: "guided", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	for (const now of [tried, helperStopped]) {
		assert.equal(unanswered(now), null);
		assert.equal(guidesKept(now).length, 1);
	}
});

test("quit while Claude answers: an error the person has seen ends the wait, and one that arrives while they are elsewhere, or because the helper stopped, does not", () => {
	const asking = ask(inHydrology, "What is base flow?").workspace;
	assert.equal(unanswered(run(asking, { kind: "asked", view: given.askProblem }).workspace), null);
	const elsewhere: Message[] = [{ kind: "home" }, { kind: "tab", tab: "files" }, { kind: "pick", className: given.cellBiology }];
	for (const away of elsewhere) {
		assert.deepEqual(unanswered(run(asking, away, { kind: "asked", view: given.askProblem }).workspace), leftByQuit, away.kind);
		assert.equal(unanswered(run(asking, away, { kind: "asked", view: given.answered(given.grounded) }).workspace), null, away.kind);
	}
	const unseen = run(asking, { kind: "home" }, { kind: "asked", view: given.askProblem }).workspace;
	assert.deepEqual(unanswered(run(unseen, { kind: "pick", className: given.cellBiology }).workspace), leftByQuit);
	assert.equal(unanswered(run(unseen, { kind: "pick", className: given.hydrology }).workspace), null);
	assert.deepEqual(unanswered(run(unseen, { kind: "chat", className: given.hydrology, conversation: 1 }).workspace), leftByQuit, "another chat opened, which does not show the error");
	const step = run(ask(inGuideMode, "What is base flow?").workspace, { kind: "home" }, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.deepEqual(unanswered(step), { ...leftByQuit, mode: "guide" });
	assert.equal(unanswered(run(step, { kind: "pick", className: given.hydrology }).workspace), null);
	const stopped = run(asking, { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	assert.deepEqual(unanswered(stopped), leftByQuit);
	assert.deepEqual(unanswered(run(stopped, { kind: "tab", tab: "files" }, { kind: "tab", tab: "ask" }).workspace), leftByQuit);
	assert.equal(unanswered(run(ask(stopped, "What is recharge?").workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace), null);
});

test("quit after a question failed unseen: neither another answer, another failure nor words typed in another chat lets it go, and seeing it or its own answer does", () => {
	const inBiology: Message = { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 4, notice: null, reply: given.grounded } };
	const failed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "pick", className: given.cellBiology }, askFailed).workspace;
	const asking = run(failed, { kind: "ask", question: "What is a cell wall?" }).workspace;
	for (const ends of [inBiology, askFailed]) {
		const another = run(asking, ends).workspace;
		assert.deepEqual(unanswered(another), leftByQuit);
		const back = pick(another, given.hydrology).workspace;
		assert.equal(askAgainButtons(back).length, 1);
		assert.equal(unanswered(back), null, "the person has seen it");
	}

	const elsewhere = run(failed, { kind: "chat", className: given.hydrology, conversation: 1 }, { kind: "draft", question: "What" }, { kind: "draft", question: "" }).workspace;
	assert.deepEqual(unanswered(elsewhere), leftByQuit);

	const picked = run(ask(run(inConversation1(), { kind: "aim", className: given.hydrology, id: notesId }).workspace, "And in winter?").workspace, { kind: "home" }, askFailed).workspace;
	const moved = run(picked, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	assert.deepEqual(unanswered(moved), { ...leftByQuit, className: given.cellBiology, conversation: 7, question: "And in winter?", files: ["watershed-notes.pdf"] });

	const twice = run(asking, { kind: "home" }, askFailed).workspace;
	assert.deepEqual(unanswered(twice), { ...leftByQuit, className: given.cellBiology, question: "What is a cell wall?" }, "the latest comes first");
	assert.deepEqual(unanswered(pick(twice, given.cellBiology).workspace), leftByQuit);

	const answered: Message = { kind: "asked", view: given.answered(given.grounded) };
	const again = run(pick(failed, given.hydrology).workspace, { kind: "ask", question: "What is base flow?" }, { kind: "home" }, answered).workspace;
	assert.equal(unanswered(again), null);
});

test("quit after a Guide me step failed or could not be checked while its chat was put aside: the guide is kept in its own chat with its files, follows a move, and goes with a delete", () => {
	const aimed = run(inConversation1(), { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const guiding = twoSteps(run(aimed, { kind: "guideStart", question: "What is base flow?" }).workspace);
	for (const ends of [{ shown: "problem", message: "Claude is busy." }, { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] }] satisfies GuideView[]) {
		const failed = run(newChatFrom(run(guiding, { kind: "send", question: "It seeps" }).workspace), { kind: "guided", view: ends }).workspace;
		const kept = { className: given.hydrology, conversation: 1, words: ["It seeps", ""] };
		assert.equal(unanswered(failed), null);
		assert.deepEqual(guidesKept(failed), [kept], ends.shown);
		assert.deepEqual(fromKept(draftsToKeep(failed)).guides[0]?.files, [notesId]);
		const deleting = run(failed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
		assert.deepEqual(guidesKept(run(deleting, { kind: "undo" }).workspace), [kept]);
		const id = deleting.pending[0]?.id ?? 0;
		assert.deepEqual(guidesKept(run(deleting, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace), []);
		const moved = run(failed, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
		assert.deepEqual(guidesKept(moved), [{ ...kept, className: given.cellBiology, conversation: 7 }]);
	}
});

test("quit after a first Guide me step failed or was stopped while its chat was put aside: the question is kept until its card is seen", () => {
	for (const [arrives, stopped] of [[{ kind: "guided", view: { shown: "problem", message: "Claude is busy." } }, {}], [guideCancelled, { stopped: true }]] satisfies [Message, object][]) {
		const ended = run(newChatFrom(started().workspace), arrives).workspace;
		assert.deepEqual(unanswered(ended), { ...leftByQuit, mode: "guide", ...stopped });
		const seen = run(ended, clicked(unsavedChat(ended, "What is base flow?"))).workspace;
		assert.deepEqual(unanswered(seen), "stopped" in stopped ? { ...leftByQuit, mode: "guide", stopped: true } : null, "a stopped question stays kept until it is asked or removed");
	}
});

test("quit after a question failed unseen: it goes with its deleted chat at once, and comes back with Undo", () => {
	const failed = run(ask(inConversation1(), "And in winter?").workspace, { kind: "home" }, askFailed).workspace;
	const kept = { ...leftByQuit, conversation: 1, question: "And in winter?" };
	assert.deepEqual(unanswered(failed), kept);
	const deleting = run(failed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	assert.equal(unanswered(deleting), null);
	assert.deepEqual(unanswered(run(deleting, { kind: "undo" }).workspace), kept);
	const id = deleting.pending[0]?.id ?? 0;
	assert.equal(unanswered(run(deleting, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace), null);
	const other = run(failed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 2 } }).workspace;
	assert.deepEqual(unanswered(other), kept);
});

test("quit while Claude answered: at the next start the kept question is asked for, and it is back in the box of its new chat with a plain line saying why, and nothing is sent", () => {
	assert.deepEqual(run(loaded, { kind: "launch" }).requests[0], { call: "keptQuestion" });
	const back = broughtBack(leftByQuit);
	assert.equal(back.workspace.chosen, given.hydrology);
	assert.equal(inBox(back.workspace), "What is base flow?");
	assert.equal(texts(only(withClass(view(back.workspace), "question"))), "What is base flow?");
	assert.equal(leftWords(back.workspace), "Fathom closed before this was answered. It is back in the message box, ready to send again.");
	assert.deepEqual(withClass(view(back.workspace), "state-error"), []);
	assert.deepEqual(back.requests.filter((each) => each.call === "ask" || each.call === "guide" || each.call === "keepQuestion"), []);
	assert.deepEqual(unanswered(back.workspace), leftByQuit);

	const again = ask(back.workspace, inBox(back.workspace));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
	assert.equal(unanswered(run(again.workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace), null);
});

test("quit while files were being added: the next start asks which were left, says so once, and lists them under Files, where they can be added again", () => {
	assert.ok(run(loaded, { kind: "launch" }).requests.some((each) => each.call === "leftImport"));
	const left = { className: given.hydrology, files: ["week-6.pdf", "week-7.pptx"] };
	const back = run(loaded, { kind: "leftImport", left }).workspace;
	assert.deepEqual(withClass(view(back), "toast").map(texts), [`Fathom closed before it added 2 files to ${given.hydrology}. See Files in that class.`]);
	assert.equal(back.chosen, undefined, "the notice took the person away from where they were");
	const files = texts(view(run(pick(back, given.hydrology).workspace, { kind: "tab", tab: "files" }).workspace));
	assert.match(files, /Stopped\. 0 of 2 files added\./);
	for (const name of left.files) {
		assert.ok(files.includes(name), `${name} is not listed`);
	}
	assert.match(files, /Not added: Fathom closed before this file was finished\. Add it again\./);
	assert.ok(addFiles(pick(back, given.hydrology).workspace).requests.some((each) => each.call === "chooseFiles"));

	const empty = pick(run(loaded, { kind: "leftImport", left: { ...left, className: "Medieval Trade" } }).workspace, "Medieval Trade").workspace;
	assert.doesNotMatch(texts(view(empty)), /Adding files/, "a class without files waits for an import that is over");
	assert.match(texts(view(empty)), /has no files yet/);

	const one = run(loaded, { kind: "leftImport", left: { ...left, files: ["week-6.pdf"] } }).workspace;
	assert.equal(one.toast?.text, `Fathom closed before it added \u201cweek-6.pdf\u201d to ${given.hydrology}. See Files in that class.`);
	assert.equal(run(loaded, { kind: "leftImport", left: null }).workspace, loaded);
	assert.equal(run(loaded, { kind: "leftImport", left: { ...left, className: "Gone" } }).workspace, loaded);
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/new.pdf"] }).workspace;
	const told = run(adding, { kind: "leftImport", left }).workspace;
	assert.equal(told.importing, adding.importing, "the notice took the place of an import that is running");
	assert.equal(withClass(filesPage(told, given.hydrology), "failed").length, 2, "the names were lost to files dropped before they were read");
	assert.deepEqual(toastWords(told), toastWords(back));
	const oneAgain = run(inHydrology, { kind: "drop", paths: ["/a/week-6.pdf"] }, { kind: "leftImport", left }).workspace;
	assert.equal(oneAgain.toast?.text, `Fathom closed before it added \u201cweek-7.pptx\u201d to ${given.hydrology}. See Files in that class.`);
});

test("quit while Claude answered: a question from an old chat opens that chat, with the mode and the picked files it was asked with", () => {
	const back = broughtBack({ ...leftByQuit, conversation: 1, mode: "example", files: ["watershed-notes.pdf"] });
	assert.deepEqual(back.requests.filter((each) => each.call === "showConversation").map((each) => each.conversation), [1]);
	const shown = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: given.hydrologyConversation1 }).workspace;
	assert.deepEqual(questions(view(shown)).at(-1), "What is base flow?");
	assert.equal(texts(only(withClass(view(shown), "mode-button"))), "Worked example");
	assert.deepEqual(ask(shown, inBox(shown)).requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: 1, mode: "example", files: [notesId] }]);
});

test("quit while Claude answered: what cannot come back is said beside the question: Guide me's steps, a chat that is gone and picked files the class no longer has", () => {
	const back = "Fathom closed before this was answered. It is back in the message box, ready to send again.";
	const guide = broughtBack({ ...leftByQuit, mode: "guide" }).workspace;
	assert.equal(leftWords(guide), `${back} Guide me starts again from the first step.`);
	assert.deepEqual(ask(guide, inBox(guide)).requests, [{ call: "guide", className: given.hydrology, question: "What is base flow?", move: "next", turns: [] }]);
	assert.equal(leftWords(broughtBack({ ...leftByQuit, chatGone: true }).workspace), `${back} The chat it was asked in could not be opened, so this is a new one.`);
	const oneGone = broughtBack({ ...leftByQuit, files: ["watershed-notes.pdf", "old.pdf"] }).workspace;
	assert.equal(leftWords(oneGone), `${back} old.pdf, which you had picked for it, was no longer in this class when Fathom opened.`);
	assert.deepEqual(aimedFiles(oneGone, given.hydrology).map((file) => file.id), [notesId]);
	assert.equal(leftWords(broughtBack({ ...leftByQuit, files: ["a.pdf", "b.pdf"] }).workspace), `${back} a.pdf, b.pdf, which you had picked for it, were no longer in this class when Fathom opened.`);
});

test("quit while Claude wrote a practice problem: the next start opens that chat and says to press the button again, once, with nothing in the box", () => {
	const back = broughtBack({ ...leftByQuit, conversation: 1, mode: "practice" });
	assert.equal(inBox(back.workspace), "");
	assert.equal(back.workspace.mode, "answer");
	const shown = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.solvedExample] } }).workspace;
	assert.equal(leftWords(shown), "Fathom closed before this practice problem was ready. Press Practice problem to ask for it again.");
	button(view(shown), "Practice problem");
	assert.equal(back.requests.some((each) => each.call === "keepQuestion"), false);
	assert.deepEqual(unanswered(back.workspace), { ...leftByQuit, conversation: 1, mode: "practice" });
	assert.equal(unanswered(shown), null);
});

const interruptedPractice: KeptQuestion = { ...leftByQuit, conversation: 1, mode: "practice" };

function practiceOpened(ticket: number): Message {
	return { kind: "shown", className: given.hydrology, ticket, view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.solvedExample] } };
}

test("a class rename refreshes a pending practice chat and file independently without dismissing the reminder", () => {
	const back = broughtBack(interruptedPractice);
	const waiting = run(back.workspace, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" }, { kind: "open-file", id: "d-1c0a", page: 2 });
	const renamed = run(waiting.workspace, renamedRivers);
	const chat = renamed.requests.find((request) => request.call === "showConversation");
	const file = renamed.requests.find((request) => request.call === "readPage");
	assert.ok(chat && file);
	assert.notEqual(chat.ticket, file.ticket);
	const hidden = run(renamed.workspace, { kind: "shown", className: "Rivers", ticket: chat.ticket, view: { shown: "conversation", className: "Rivers", conversation: 1, replies: [given.solvedExample] } }).workspace;
	assert.deepEqual(unanswered(hidden), { ...interruptedPractice, className: "Rivers" });
	assert.equal(hidden.viewing?.ticket, file.ticket);
	const visible = run(hidden, { kind: "tab", tab: "ask" }).workspace;
	assert.equal(unanswered(visible), null);
	assert.match(leftWords(visible), /Press Practice problem/);
});

test("a practice recovery survives a failed chat load and closing the window, then clears on the successful retry", () => {
	const back = broughtBack(interruptedPractice);
	const ticket = lastTicket(back.requests);
	for (const failure of ["problem", "stopped"] as const) {
		const failed = run(back.workspace, { kind: "shown", className: given.hydrology, ticket, view: { shown: failure, message: "Chat unavailable." } }).workspace;
		assert.deepEqual(unanswered(run(failed, { kind: "closing" }).workspace), interruptedPractice);
		const retry = run(failed, { kind: "chat", className: given.hydrology, conversation: 1 });
		assert.deepEqual(unanswered(run(retry.workspace, practiceOpened(ticket)).workspace), interruptedPractice);
		const ready = run(retry.workspace, practiceOpened(lastTicket(retry.requests))).workspace;
		assert.equal(unanswered(ready), null);
		assert.match(leftWords(ready), /Press Practice problem/);
	}
});

test("a late practice recovery never replaces a newer question after returning Home", () => {
	const asking = ask(inHydrology, "How are rivers measured?").workspace;
	const home = run(asking, { kind: "home" }).workspace;
	const unseen = run(home, { kind: "asked", view: given.askProblem }).workspace;
	for (const now of [home, unseen]) {
		assert.deepEqual(broughtBack(interruptedPractice, now), { workspace: now, requests: [] });
	}
});

test("a practice problem survives Undo and a failed chat deletion, and clears only once its chat is deleted", () => {
	const back = broughtBack(interruptedPractice);
	const failed = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: { shown: "problem", message: "Chat unavailable." } }).workspace;
	const held = run(failed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	assert.deepEqual(unanswered(held), interruptedPractice);
	assert.deepEqual(withClass(view(held), "note"), [], "the empty chat offers no practice problem");
	const id = held.ticket;
	const committed = run(held, { kind: "expired", id }).workspace;
	assert.deepEqual(unanswered(committed), interruptedPractice);
	for (const kept of [
		run(held, { kind: "undo" }).workspace,
		run(committed, { kind: "removed", id, view: { shown: "problem", message: "Could not delete the chat." } }).workspace,
		run(committed, { kind: "removed", id, view: { shown: "stopped", message: "The tutor stopped." } }).workspace,
	]) {
		assert.deepEqual(unanswered(kept), interruptedPractice);
		const retry = run(kept, { kind: "chat", className: given.hydrology, conversation: 1 });
		const ready = run(retry.workspace, practiceOpened(lastTicket(retry.requests))).workspace;
		assert.match(leftWords(ready), /Press Practice problem/);
		assert.equal(unanswered(ready), null);
	}
	const removed: Message = { kind: "removed", id, view: { shown: "done" } };
	assert.equal(unanswered(run(committed, removed).workspace), null);
	const newer = ask(committed, "How are rivers measured?").workspace;
	assert.equal(unanswered(run(newer, removed).workspace)?.question, "How are rivers measured?");
});

test("editing a draft in another class leaves the practice notice in the chat that is opening", () => {
	const back = broughtBack(interruptedPractice);
	const other = run(back.workspace, { kind: "pick", className: given.cellBiology }, { kind: "draft", question: "What is division?" }, { kind: "draft", question: "Cell division" }).workspace;
	const hidden = run(other, practiceOpened(lastTicket(back.requests))).workspace;
	assert.deepEqual(unanswered(hidden), interruptedPractice);
	const seen = pick(hidden, given.hydrology).workspace;
	assert.match(leftWords(seen), /Press Practice problem/);
	assert.equal(unanswered(seen), null);
});

test("a practice problem follows its chat to another class and back when the move is undone", () => {
	const back = broughtBack(interruptedPractice);
	const moved = run(back.workspace, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } });
	const later = run(moved.workspace, practiceOpened(lastTicket(back.requests))).workspace;
	assert.deepEqual(unanswered(later), { ...interruptedPractice, className: given.cellBiology, conversation: 7 });
	const ready = run(later, { kind: "shown", className: given.cellBiology, ticket: lastTicket(moved.requests), view: { shown: "conversation", className: given.cellBiology, conversation: 7, replies: [given.solvedExample] } }).workspace;
	assert.match(leftWords(ready), /Press Practice problem/);
	assert.equal(unanswered(ready), null);
	const undone = run(later, { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } });
	assert.deepEqual(unanswered(undone.workspace), interruptedPractice);
	assert.equal(unanswered(run(undone.workspace, practiceOpened(lastTicket(undone.requests))).workspace), null);
});

test("a practice chat that finishes opening in the background stays saved until it is seen", () => {
	const back = broughtBack(interruptedPractice);
	const opened = practiceOpened(lastTicket(back.requests));
	for (const away of [{ kind: "pick", className: given.cellBiology }, { kind: "home" }, { kind: "tab", tab: "files" }] satisfies Message[]) {
		const hidden = run(back.workspace, away, opened).workspace;
		assert.deepEqual(unanswered(hidden), interruptedPractice);
		const seen = away.kind === "tab" ? run(hidden, { kind: "tab", tab: "ask" }).workspace : pick(hidden, given.hydrology).workspace;
		assert.equal(unanswered(seen), null);
		assert.match(leftWords(seen), /Press Practice problem/);
	}
	for (const another of [{ kind: "fresh" }, { kind: "resume", conversation: 2 }] satisfies Message[]) {
		const movedOn = run(back.workspace, another, opened).workspace;
		assert.equal(unanswered(movedOn), null);
		assert.equal(movedOn.leftByQuit, undefined);
	}
});

test("quit while Claude answered: nothing changes when no question was kept, and a question whose class is gone is let go", () => {
	assert.deepEqual(run(loaded, { kind: "kept", question: null }), { workspace: loaded, requests: [] });
	assert.deepEqual(broughtBack({ ...leftByQuit, className: "Geology" }), { workspace: loaded, requests: [{ call: "keepQuestion", question: null }] });
	assert.deepEqual(broughtBack({ ...leftByQuit, className: "Geology" }, opening), { workspace: opening, requests: [] });
});

test("quit while Claude answered: when the person has already opened a class, the question waits as a card in its own chat, a notice says so, and it goes with its class", () => {
	for (const conversation of [null, 1]) {
		const kept: KeptQuestion = { ...leftByQuit, conversation, files: ["watershed-notes.pdf"] };
		const reading = pick(loaded, given.cellBiology).workspace;
		const back = broughtBack(kept, reading).workspace;
		assert.equal(back.chosen, given.cellBiology, "the person stays where they are");
		assert.deepEqual(withClass(view(back), "toast-text").map(texts), ["Fathom closed before your question in Hydrology was answered. Go back to it to try again."]);
		assert.deepEqual(unanswered(back), kept);
		assert.deepEqual(back.failedAsks.map((each) => [each.className, each.conversation, each.files]), [[given.hydrology, conversation, [notesId]]]);
		const gone = run(back, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
		assert.equal(unanswered(run(gone, { kind: "closing" }).workspace), null);
	}
	const onCard = pick(broughtBack(leftByQuit, pick(loaded, given.cellBiology).workspace).workspace, given.hydrology).workspace;
	const seen = run(onCard, clicked(unsavedChat(onCard, "What is base flow?"))).workspace;
	const newer = run(seen, { kind: "pick", className: given.cellBiology }, { kind: "ask", question: "What is a cell wall?" }, { kind: "home" }, askFailed).workspace;
	assert.equal(unanswered(newer)?.question, "What is a cell wall?", "a failure not seen yet comes before a card that was");
	assert.deepEqual(unanswered(pick(newer, given.cellBiology).workspace), leftByQuit);

	const deleting = run(pick(loaded, given.cellBiology).workspace, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.deepEqual(broughtBack(leftByQuit, deleting).requests, [], "Undo can still bring the class back");
	const fresh = pick(broughtBack(leftByQuit, pick(loaded, given.cellBiology).workspace).workspace, given.hydrology).workspace;
	const opened = run(fresh, clicked(unsavedChat(fresh, "What is base flow?"))).workspace;
	assert.equal(askAgainButtons(opened).length, 1);
	assert.deepEqual(run(opened, clicked(only(askAgainButtons(opened)))).requests.filter((each) => each.call === "ask"), [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null }]);
});

test("quit within the seconds of Undo: a class that is being deleted takes its question along", () => {
	const back = broughtBack(leftByQuit).workspace;
	const deleting = run(back, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.deepEqual(unanswered(deleting), leftByQuit, "Undo can still bring the class back");
	const closed = run(deleting, { kind: "closing" });
	assert.equal(unanswered(closed.workspace), null);
	assert.deepEqual(closed.requests.filter((each) => each.call === "deleteClass").length, 1);
});

test("quit while Claude answered: a question that came back is let go when the person empties the box or deletes its class, and follows the class to a new name", () => {
	const back = broughtBack(leftByQuit).workspace;
	assert.deepEqual(unanswered(run(back, { kind: "draft", question: "What is base" }).workspace), { ...leftByQuit, edited: true });
	assert.equal(unanswered(run(back, { kind: "draft", question: " " }).workspace), null);
	const elsewhere = run(back, { kind: "pick", className: given.cellBiology }, { kind: "draft", question: "" }).workspace;
	assert.deepEqual(unanswered(elsewhere), leftByQuit);
	const renamed = run(back, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(unanswered(renamed), { ...leftByQuit, className: "Rivers" });
	const held = run(back, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.deepEqual(unanswered(held), leftByQuit);
	const id = held.ticket;
	assert.equal(unanswered(run(held, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace), null);
});

test("quit while Claude answered: the line about a question that came back stays while the box holds any of its words, and goes with the question once they are erased or typed over", () => {
	const back = broughtBack(leftByQuit).workspace;
	for (const edited of ["What is base", "What is base flow in winter?", "How is base flow measured?"]) {
		const now = run(back, { kind: "draft", question: edited }).workspace;
		assert.equal(leftWords(now), "Fathom closed before this was answered. It is back in the message box, ready to send again.", edited);
		assert.deepEqual(unanswered(now), { ...leftByQuit, edited: true }, edited);
	}
	for (const other of ["", " ", "H", "How do glaciers move?"]) {
		const now = run(back, { kind: "draft", question: other }).workspace;
		assert.deepEqual(withClass(view(now), "note"), [], other);
		assert.deepEqual(questions(view(now)), [], other);
		assert.equal(unanswered(now), null, other);
	}
	const elsewhere = run(back, { kind: "pick", className: given.cellBiology }, { kind: "draft", question: "How do cells divide?" }, { kind: "pick", className: given.hydrology }).workspace;
	assert.equal(leftWords(elsewhere), "Fathom closed before this was answered. It is back in the message box, ready to send again.", "other words typed in another class");
	assert.equal(inBox(elsewhere), "What is base flow?");
	assert.deepEqual(unanswered(elsewhere), leftByQuit);
	assert.equal(unanswered(run(elsewhere, { kind: "draft", question: "" }).workspace), null);

	const practice = run(broughtBack({ ...leftByQuit, mode: "practice" }).workspace, { kind: "draft", question: "How" }, { kind: "draft", question: "" }).workspace;
	assert.equal(leftWords(practice), "Fathom closed before this practice problem was ready. Press Practice problem to ask for it again.");
});

test("quit while Claude answered: words typed while it was being answered stay in the box, and the question is on its own card with Ask again", () => {
	const typed = { ...loaded, drafts: { [given.hydrology]: "And quick flow?" } };
	const back = broughtBack({ ...leftByQuit, conversation: 1, mode: "example", files: ["watershed-notes.pdf"] }, typed);
	const withGone: KeptQuestion = { ...leftByQuit, files: ["watershed-notes.pdf", "old.pdf"] };
	assert.deepEqual(unanswered(broughtBack(withGone, typed).workspace), withGone, "a picked file that is gone is still named at the next start");
	assert.notEqual(unanswered(back.workspace), null);
	const shown = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: given.hydrologyConversation1 }).workspace;
	assert.equal(inBox(shown), "And quick flow?");
	assert.equal(questions(view(shown)).at(-1), "What is base flow?");
	assert.equal(texts(only(withClass(view(shown), "state-error"))), "Fathom closed before this was answered. Press Ask again to send it.");
	const again = run(shown, clicked(only(askAgainButtons(shown))));
	assert.deepEqual(again.requests, [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: 1, mode: "example", files: [notesId] }]);
	assert.equal(inBox(again.workspace), "And quick flow?");

	const filename = "stream-notes.pdf";
	const renamed = run(shown, { kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: filename } }).workspace;
	assert.deepEqual(unanswered(renamed)?.files, [filename]);

	const emptied: ClassesView = { shown: "classes", classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] };
	const noneLeft = broughtBack(leftByQuit, run(typed, { kind: "classes", view: emptied }).workspace).workspace;
	const words = (now: Workspace): string => texts(only(withClass(view(now), "state-error")));
	assert.equal(words(noneLeft), "Fathom closed before this was answered. Once this class has a file, press Ask again to send it.");
	assert.equal(words({ ...noneLeft, classes: loaded.classes }), "Fathom closed before this was answered. Press Ask again to send it.");

	const same = broughtBack(leftByQuit, { ...loaded, drafts: { [given.hydrology]: "What is base flow?" } }).workspace;
	assert.deepEqual(askAgainButtons(same), []);
	assert.equal(inBox(same), "What is base flow?");
});

test("quit with an unsent question: its picked files come back with the words, but for one deleted since, and stay its own beside a question Fathom was closed on", () => {
	const typed = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId }, { kind: "draft", question: "And quick flow?" }).workspace;
	const next = { ...loaded, ...fromKept(draftsToKeep(typed)) };
	const sentWith = (now: Workspace): Request[] => ask(now, inBox(now)).requests;
	const asked = { call: "ask", className: given.hydrology, question: "And quick flow?", conversation: null };
	assert.deepEqual(sentWith(pick(next, given.hydrology).workspace), [{ ...asked, files: [notesId, slidesId] }]);

	assert.ok(loaded.classes?.shown === "classes");
	const classes = loaded.classes.classes.map((each) => ({ ...each, files: each.files.filter((file) => file.id !== slidesId).map((file) => (file.id === notesId ? { ...file, filename: "stream-notes.pdf" } : file)) }));
	const changed = pick(run(next, { kind: "classes", view: { shown: "classes", classes } }).workspace, given.hydrology).workspace;
	assert.deepEqual(aimedFiles(changed, given.hydrology).map((file) => file.filename), ["stream-notes.pdf"]);
	assert.deepEqual(sentWith(changed), [{ ...asked, files: [notesId] }]);

	const beside = broughtBack({ ...leftByQuit, files: [] }, next).workspace;
	assert.deepEqual(aimedFiles(beside, given.hydrology).map((file) => file.id), [notesId, slidesId], "the box holds other words than the question on the card");
	const nonePicked = { ...loaded, ...fromKept({ [given.hydrology]: { words: leftByQuit.question, files: [] } }) };
	assert.deepEqual(aimedFiles(broughtBack({ ...leftByQuit, files: ["watershed-notes.pdf"] }, nonePicked).workspace, given.hydrology), [], "a file taken off the question before the quit stays off");
	const earlier = { ...loaded, ...fromKept({ [given.hydrology]: leftByQuit.question }) };
	assert.deepEqual(aimedFiles(broughtBack({ ...leftByQuit, files: ["watershed-notes.pdf"] }, earlier).workspace, given.hydrology).map((file) => file.id), [notesId], "words an earlier Fathom kept have no picks of their own");
});

const startedAgain = (now: Workspace, library: ClassesView = given.library): { workspace: Workspace; requests: Request[] } =>
	run({ ...opening, ...fromKept(draftsToKeep(now)) }, { kind: "classes", view: library }, { kind: "launch" });

test("quit with a guide under way: it is put aside in its chat with its row, its step, tries and picked files, does not open by itself, and goes on as it would have", () => {
	const ways: Record<string, Workspace> = { "a new chat": inHydrology, "a saved chat": inConversation1() };
	for (const [way, from] of Object.entries(ways)) {
		const picked = run(from, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "aim", className: given.hydrology, id: slidesId }, { kind: "draft", question: "And quick flow?" }).workspace;
		const guiding = run(twoSteps(run(picked, { kind: "guideStart", question: "What is base flow?" }).workspace), { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "Slow water" }, { kind: "draft", question: "It seeps" }).workspace;
		const next = startedAgain(guiding);
		assert.equal(next.workspace.chosen, undefined, way);
		assert.deepEqual(next.requests.filter((each) => each.call === "guide" || each.call === "ask"), []);
		assert.deepEqual(next.requests.filter((each) => each.call === "peekSource"), [{ call: "peekSource", className: given.hydrology, passageId: given.notesPage3.passageId }]);
		const inClass = pick(next.workspace, given.hydrology);
		const listed = run(inClass.workspace, { kind: "listed", className: given.hydrology, ticket: lastTicket(inClass.requests), view: given.hydrologyConversations }).workspace;
		assert.deepEqual(withClass(view(listed), "guide-card"), []);
		assert.equal(inBox(listed), "And quick flow?");
		const opened = way === "a saved chat" ? shownAgain(reopen(listed, 1), 1) : run(listed, clicked(guidedRow(listed))).workspace;
		assert.equal(texts(guideCard(opened)), texts(guideCard(guiding)));
		assert.deepEqual([inBox(opened), cardWords(opened)], ["It seeps", "Slow water"]);
		const sends: Message = { kind: "send", question: "It seeps" };
		assert.deepEqual(run(opened, sends).requests, run(guiding, sends).requests);

		assert.ok(given.library.shown === "classes");
		const classes = given.library.classes.map((each) => ({ ...each, files: each.files.filter((file) => file.id !== slidesId) }));
		const fewer = run(opened, { kind: "classes", ticket: opened.classTicket, view: { shown: "classes", classes } }, sends).requests;
		assert.deepEqual(fewer.flatMap((each) => (each.call === "guide" ? [each.files] : [])), [[notesId]], "a file deleted since is not searched");
		assert.deepEqual(draftsToKeep(run(opened, { kind: "stopGuide" }).workspace)[given.hydrology], { words: "And quick flow?\nSlow water\nIt seeps", files: [notesId, slidesId] });
		assert.deepEqual(guidesKept(run(opened, { kind: "stopGuide" }).workspace), []);
	}
});

test("quit while a guide's next step is written: the guide is back at the last finished step with the try in the box, and one whose first step had not come, or that ended, is not kept", () => {
	const first = started().workspace;
	assert.deepEqual(guidesKept(first), []);
	const guiding = twoSteps(first);
	const sent = run(guiding, { kind: "draft", question: "It seeps" }, { kind: "send", question: "It seeps" }).workspace;
	const next = pick(startedAgain(sent).workspace, given.hydrology).workspace;
	const opened = run(next, clicked(guidedRow(next))).workspace;
	assert.equal(texts(guideCard(opened)), texts(guideCard(guiding)));
	assert.equal(inBox(opened), "It seeps");
	assert.equal(texts(guideCard(run(startedAgain(run(guiding, clicked(choiceAt(guiding, 0))).workspace).workspace, { kind: "pick", className: given.hydrology }, clicked(guidedRow(next))).workspace)), texts(guideCard(guiding)));
	const ended = run(sent, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	assert.deepEqual(guidesKept(ended), []);
});

test("several guides over a quit: each has its own row and words, a new one does not take the place of another, and those whose chat or class is gone are dropped", () => {
	const one = run(twoSteps(started().workspace), { kind: "draft", question: "It seeps" }).workspace;
	const two = run(twoSteps(run(newChatFrom(one), { kind: "guideStart", question: "Why do rivers bend?" }).workspace), { kind: "draft", question: "The outer bank" }).workspace;
	const again = startedAgain(startedAgain(two).workspace).workspace;
	const next = pick(again, given.hydrology).workspace;
	for (const [question, words] of [["What is base flow?", "It seeps"], ["Why do rivers bend?", "The outer bank"]] as const) {
		assert.equal(inBox(run(next, clicked(guidedRow(next, question))).workspace), words);
	}
	const third = twoSteps(run(next, { kind: "guideStart", question: "What is recharge?" }).workspace);
	assert.equal(new Set(third.guides.map((each) => each.id)).size, 3);
	assert.equal(new Set(third.guides.map((each) => each.newChat)).size, 3);

	const inChat = twoSteps(run(inConversation1(), { kind: "guideStart", question: "What is base flow?" }).workspace);
	const back = pick(startedAgain(inChat).workspace, given.hydrology);
	const without: ConversationsView = { shown: "conversations", className: given.hydrology, conversations: summaries(given.hydrologyConversations).filter(({ number }) => number !== 1) };
	assert.deepEqual(run(back.workspace, { kind: "listed", className: given.hydrology, ticket: lastTicket(back.requests), view: without }).workspace.guides, []);
	assert.ok(given.library.shown === "classes");
	assert.deepEqual(startedAgain(two, { ...given.library, classes: given.library.classes.filter(({ name }) => name !== given.hydrology) }).workspace.guides, []);
});

test("a guide that cannot be saved for next time says so, and not that words were sent or erased", () => {
	const told = run(twoSteps(started().workspace), { kind: "questionProblem", action: "draft" }).workspace;
	assert.deepEqual(toastWords(told), ["Fathom couldn’t save your guide for next time. Finish it before you close Fathom."]);
	const stopped = run(twoSteps(started().workspace), { kind: "stopGuide" }, { kind: "questionProblem", action: "draft" }).workspace;
	assert.deepEqual(toastWords(stopped), ["Fathom couldn’t clear what you sent, erased or stopped. It may be back next time."]);
});

test("next start: a question Fathom was closed on, whose chat has a guide under way, is on its card and not said to be in the box, which holds the guide's try", () => {
	const guiding = run(twoSteps(run(inConversation1(), { kind: "guideStart", question: "What is recharge?" }).workspace), { kind: "draft", question: "It seeps" }).workspace;
	const next = startedAgain(guiding).workspace;
	for (const [edited, drafts] of [[{}, {}], [{ edited: true }, { [given.hydrology]: "What is base flow in winter?" }]] as const) {
		const back = broughtBack({ ...leftByQuit, conversation: 1, ...edited }, { ...next, drafts });
		const opened = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: given.hydrologyConversation1 }).workspace;
		assert.equal(inBox(opened), "It seeps");
		assert.equal(askAgainButtons(opened).length, 1);
		assert.doesNotMatch(texts(view(opened)), /back in the message box/);
		assert.deepEqual(opened.drafts, drafts);
	}
	const other = broughtBack({ ...leftByQuit, conversation: 2 }, next).workspace;
	assert.equal(inBox(other), "What is base flow?");
});

test("next start: a guide keeps the notice of its step and that a try was made, and a ticket used after it is not its own", () => {
	const noticed = run(started().workspace, { kind: "guided", view: { ...baseFlowStep, notice: "One page could not be read." } }).workspace;
	const unchecked = run(noticed, clicked(choiceAt(noticed, 0)), { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] } }).workspace;
	const next = pick(startedAgain(unchecked).workspace, given.hydrology).workspace;
	const card = texts(guideCard(run(next, clicked(guidedRow(next))).workspace));
	assert.match(card, /One page could not be read\./);
	assert.match(card, /Explain it to me/);
	assert.doesNotMatch(texts(guideCard(noticed)), /Explain it to me/);
	const { guides, ticket } = fromKept(draftsToKeep(noticed));
	assert.ok(guides.every((each) => each.id <= ticket));
	const second = run({ ...inHydrology, guides, ticket }, { kind: "guideStart", question: "Why do rivers bend?" }).workspace;
	assert.equal(new Set(second.guides.map((each) => each.id)).size, 2);
});

test("next start: a question that was not answered, and a guide's try put under it in the box by Stop guiding, come back once, in the box and not on a card too", () => {
	const guiding = newChatFrom(twoSteps(started().workspace));
	const asking = run(guiding, { kind: "mode", mode: "answer" }, { kind: "ask", question: "What is runoff?" }).workspace;
	const helperStopped = run(asking, { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	const quit = broughtBack(unanswered(asking) ?? leftByQuit, startedAgain(asking).workspace).workspace;
	for (const now of [helperStopped, quit]) {
		assert.equal(draftOf(now, given.hydrology), "What is runoff?");
		const ended = run(now, clicked(guidedRow(now)), { kind: "draft", question: "It seeps" }, { kind: "stopGuide" }).workspace;
		assert.equal(inBox(ended), "What is runoff?\nIt seeps");
		const question = unanswered(ended);
		const next = startedAgain(ended).workspace;
		const back = question === null ? pick(next, given.hydrology).workspace : broughtBack(question, next).workspace;
		assert.equal(inBox(back), "What is runoff?\nIt seeps");
		assert.deepEqual(askAgainButtons(back), []);
	}
});

test("a guide's next step whose helper stopped, with a failed question not seen yet, does not keep that question once it was seen", () => {
	const guiding = twoSteps(started().workspace);
	const failed = run(newChatFrom(guiding), { kind: "mode", mode: "answer" }, { kind: "ask", question: "What is runoff?" }, { kind: "home" }, askFailed).workspace;
	const trying = run(failed, clicked(guidedRow(failed)), { kind: "say", text: "Groundwater" }, { kind: "guided", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	assert.equal(unanswered(trying)?.question, "What is runoff?");
	const seen = run(trying, clicked(unsavedChat(trying, "What is runoff?"))).workspace;
	assert.equal(unanswered(seen), null);
});

test("a guide's next step whose helper stopped leaves the question kept from last time as it was", () => {
	const guiding = { ...twoSteps(started().workspace), waiting: leftByQuit };
	const trying = run(guiding, clicked(choiceAt(guiding, 0))).workspace;
	assert.deepEqual(unanswered(trying), leftByQuit);
	assert.deepEqual(unanswered(run(trying, { kind: "guided", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace), leftByQuit);
});

test("quit while Claude answered: a question edited in the box comes back once at the next start, as edited, with its mode and picked files", () => {
	const kept: KeptQuestion = { ...leftByQuit, conversation: 1, mode: "example", files: ["watershed-notes.pdf"] };
	const restarted = (before: Workspace): { workspace: Workspace; requests: Request[] } => {
		const question = unanswered(before);
		assert.ok(question);
		return broughtBack(question, { ...loaded, drafts: before.drafts });
	};
	let now = broughtBack(kept).workspace;
	for (const edited of ["What is base flow in winter?", "How is flow in winter measured?"]) {
		const back = restarted(run(now, { kind: "draft", question: edited }).workspace);
		now = run(back.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(back.requests), view: given.hydrologyConversation1 }).workspace;
		assert.equal(inBox(now), edited);
		assert.deepEqual(askAgainButtons(now), []);
		assert.equal(leftWords(now), "Fathom closed before this was answered. It is back in the message box, ready to send again.");
	}
	assert.deepEqual(ask(now, inBox(now)).requests, [{ call: "ask", className: given.hydrology, question: "How is flow in winter measured?", conversation: 1, mode: "example", files: [notesId] }]);
	for (const other of ["", "How do glaciers move?"]) {
		assert.equal(unanswered(run(now, { kind: "draft", question: other }).workspace), null, other);
	}

	const asking = ask(inHydrology, "What is base flow?").workspace;
	const stopped: Message = { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } };
	const failed = restarted(run(asking, stopped, { kind: "draft", question: "What is base flow in winter?" }).workspace).workspace;
	assert.deepEqual([inBox(failed), askAgainButtons(failed)], ["What is base flow in winter?", []]);
	const typedMeanwhile = restarted(run(asking, { kind: "draft", question: "What is recharge" }, stopped, { kind: "draft", question: "What is recharge?" }).workspace).workspace;
	assert.equal(inBox(typedMeanwhile), "What is recharge?");
	assert.equal(askAgainButtons(typedMeanwhile).length, 1, "other words that share a word with the question are not an edit of it");
});

test("quit while Claude answered: an edited question comes back once also when a class was opened before it arrived", () => {
	const edit = "What is base flow in winter?";
	const kept: KeptQuestion = { ...leftByQuit, conversation: 1, files: ["watershed-notes.pdf"], edited: true };
	for (const className of [given.hydrology, given.cellBiology]) {
		const back = broughtBack(kept, pick({ ...loaded, drafts: { [given.hydrology]: edit } }, className).workspace).workspace;
		assert.deepEqual(back.failedAsks, [], className);
		assert.deepEqual(unanswered(back), kept, className);
		const there = pick(back, given.hydrology).workspace;
		assert.equal(inBox(there), edit);
		assert.deepEqual(ask(there, edit).requests.map((each) => each.call === "ask" && each.files), [[notesId]]);
		assert.equal(unanswered(run(there, { kind: "draft", question: "" }).workspace), null);
	}
	assert.equal(broughtBack({ ...kept, mode: "example" }, pick({ ...loaded, drafts: { [given.hydrology]: edit } }, given.hydrology).workspace).workspace.mode, "example");
	const pickedSince = { ...loaded, drafts: { [given.hydrology]: edit }, aimed: { [given.hydrology]: [slidesId] } };
	assert.deepEqual(broughtBack(kept, pick(pickedSince, given.cellBiology).workspace).workspace.aimed[given.hydrology], [slidesId], "files picked since are kept");
	const emptied = broughtBack(kept, pick(loaded, given.cellBiology).workspace).workspace;
	assert.equal(emptied.failedAsks.length, 1, "without its edit the question is on its card");
});

test("quit while Claude answered: an edited question that is moved with its chat stays one with its words, and has its own card where other words are waiting", () => {
	const edited = run(broughtBack({ ...leftByQuit, conversation: 1 }).workspace, { kind: "draft", question: "What is base flow in winter?" }).workspace;
	const move: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	for (const [words, cards] of [["", 0], ["What is a cell wall?", 1]] as const) {
		const moved: Workspace = run({ ...edited, drafts: { ...edited.drafts, [given.cellBiology]: words } }, move).workspace;
		const question = unanswered(moved);
		assert.ok(question);
		assert.equal(question.className, given.cellBiology);
		const back: Workspace = broughtBack(question, { ...loaded, drafts: moved.drafts }).workspace;
		assert.equal(inBox(back), words === "" ? "What is base flow in winter?" : words);
		assert.equal(back.failedAsks.length, cards, words);
	}

	const undone = run(edited, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }, move, { kind: "home" }, { kind: "undo" }, { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }).workspace;
	const question = unanswered(undone);
	assert.ok(question);
	const back = broughtBack(question, { ...loaded, drafts: undone.drafts }).workspace;
	assert.deepEqual([inBox(back), back.failedAsks.length], ["What is base flow in winter?", 0], "also after an Undo pressed from Home");
});

test("quit while Claude answered: an edited question goes back with its words when the move of its chat is undone, from that class or from elsewhere", () => {
	const edited = run(broughtBack({ ...leftByQuit, conversation: 1 }).workspace, { kind: "draft", question: "What is base flow in winter?" }).workspace;
	const moved = run(edited, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	const elsewhere: [string, Message[]][] = [["there", []], ["Home", [{ kind: "home" }]], ["the class it came from", [{ kind: "pick", className: given.hydrology }]]];
	for (const [from, going] of elsewhere) {
		const leaving = run(moved, ...going).workspace;
		const undone = run(leaving, { kind: "undo", id: moved.toast?.id ?? 0 }, { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 8 } }).workspace;
		const question = unanswered(undone);
		assert.ok(question);
		assert.deepEqual([question.className, question.conversation], [given.hydrology, 8], from);
		const back = broughtBack(question, { ...loaded, drafts: undone.drafts }).workspace;
		assert.equal(inBox(back), "What is base flow in winter?", from);
		assert.deepEqual(back.failedAsks, [], from);
	}
});

test("unsent words that cannot be saved: the notice asks to copy them only while there are some, in any class or answer box", () => {
	const told = (drafts: Workspace["drafts"]): string | undefined => run({ ...inHydrology, drafts }, { kind: "questionProblem", action: "draft" }).workspace.toast?.text;
	assert.equal(told({ [given.cellBiology]: "Why?" }), "Fathom couldn’t save the words you have typed for next time. Copy them before you close Fathom.");
	assert.equal(told({ [`${given.hydrology}\u00004\u00000`]: "0.3 million" }), told({ [given.cellBiology]: "Why?" }), "an answer typed under an example is never sent as a message");
	assert.equal(told({}), "Fathom couldn’t clear what you sent, erased or stopped. It may be back next time.");
});

test("quit while Claude answers: a question whose helper stopped is not let go by other words typed while it was being answered, and typing over it leaves its error on the page", () => {
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const stopped: Message = { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } };
	const typing = run(asking, { kind: "draft", question: "Then quick" }, stopped).workspace;
	assert.deepEqual(unanswered(run(typing, { kind: "draft", question: "Then quick runoff" }).workspace), leftByQuit);
	const over = run(asking, stopped, { kind: "draft", question: "How do glaciers move?" }).workspace;
	assert.equal(texts(only(withClass(view(over), "state-error"))), "Fathom stopped working.");
});

test("quit while Claude answered: in a class with no files left, the line says what it waits for and shows how to add files, in a new chat and an old one, and changes once a file is in", () => {
	const waitsForFile = "Fathom closed before this was answered. Once this class has a file, you can send it again.";
	const emptied: ClassesView = { shown: "classes", classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] };
	const noneLeft = run(loaded, { kind: "classes", view: emptied }).workspace;
	const block = (now: Workspace): Node => only(withClass(only(withClass(view(now), "replies")), "empty"));

	const fresh = broughtBack(leftByQuit, noneLeft).workspace;
	const old = broughtBack({ ...leftByQuit, conversation: 1 }, noneLeft);
	const chat = run(old.workspace, { kind: "shown", className: given.hydrology, ticket: lastTicket(old.requests), view: given.hydrologyConversation1 }).workspace;
	for (const now of [fresh, chat]) {
		assert.equal(leftWords(now), waitsForFile);
		assert.equal(texts(block(now)), "Hydrology has no files yetAdd the PDF and PowerPoint files for this class. Fathom answers only from them.Add files");
		assert.deepEqual(run(now, clicked(button(block(now), "Add files"))).requests, [{ call: "chooseFiles" }]);
		assert.deepEqual(unanswered(now)?.question, "What is base flow?");
	}

	assert.deepEqual(withClass(view(fresh), "composer"), []);
	assert.equal(questionBox(chat).attrs["disabled"], "");

	const adding = run(addFiles(fresh).workspace, { kind: "chose", paths: [baltic] }, { kind: "progress", progress: { batch: 1, step: "read", file: baltic, unit: "page", number: 2, of: 12 } }, { kind: "tab", tab: "ask" }).workspace;
	assert.equal(leftWords(adding), waitsForFile);
	assert.equal(texts(block(adding)), "Adding files…Once this finishes, you can ask about what was added. The Files tab shows how far it is.");
	const filed = run(fresh, { kind: "classes", view: given.library }).workspace;
	assert.equal(leftWords(filed), "Fathom closed before this was answered. It is back in the message box, ready to send again.");
	assert.equal(questionBox(filed).attrs["disabled"], undefined);
	assert.equal(inBox(filed), "What is base flow?");
	assert.deepEqual(withClass(view(filed), "empty"), []);
	const failed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: given.askProblem }, { kind: "classes", view: emptied }).workspace;
	assert.deepEqual(withClass(view(failed), "empty"), [], "only a question that came back shows how to add files");
	const practice = broughtBack({ ...leftByQuit, mode: "practice" }, noneLeft).workspace;
	assert.equal(leftWords(practice), "Fathom closed before this practice problem was ready. Once this class has a file, press Practice problem to ask for it again.");
});

test("quit while Claude answered: a picked file that is renamed while its question waits is still picked at the next start", () => {
	const files = ["watershed-notes.pdf", "groundwater-week-5.pptx"];
	const back = broughtBack({ ...leftByQuit, files }).workspace;
	const renamed = run(back, { kind: "renamed-file", className: given.hydrology, id: notesId, view: { shown: "renamed", name: "week 1.pdf" } }).workspace;
	const kept = unanswered(renamed);
	assert.deepEqual(kept, { ...leftByQuit, files: ["week 1.pdf", "groundwater-week-5.pptx"] });
	const next = broughtBack(kept, { ...renamed, chosen: undefined }).workspace;
	assert.equal(leftWords(next), "Fathom closed before this was answered. It is back in the message box, ready to send again.");
	assert.deepEqual(aimedFiles(next, given.hydrology).map((file) => file.id), [notesId, slidesId]);

	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const twins = listed.map((each) => ({ ...each, files: each.files.map((file) => (file.id === "d-52b7" ? { ...file, filename: "watershed-notes.pdf" } : file)) }));
	const elsewhere = run(back, { kind: "classes", view: { shown: "classes", classes: twins } }, { kind: "renamed-file", className: given.cellBiology, id: "d-52b7", view: { shown: "renamed", name: "cells.pdf" } }).workspace;
	assert.deepEqual(unanswered(elsewhere)?.files, files, "a file with the same name was renamed in another class");
});

test("a Hebrew or Arabic name inside one of Fathom's sentences is kept apart, so that it cannot reorder the words around it, and an English one is left as it is", () => {
	const name = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd 101";
	const apart = `\u2067${name}\u2069`;
	const now = pick(classesPaired([[name, 0], ["Hydrology", 1]]), name).workspace;
	const heading = only(nodes(view(now), (each) => each.tag === "h2"));
	assert.deepEqual(heading.children, [{ tag: "bdi", attrs: { dir: "rtl" }, children: [name] }, " has no files yet"]);
	assert.equal(run(now, { kind: "remove", target: { kind: "class", name } }).workspace.toast?.text, `Deleted ${apart}`);
	assert.equal(run(now, { kind: "remove", target: { kind: "class", name: "Hydrology" } }).workspace.toast?.text, "Deleted Hydrology");

	const file = { ...notesNow, filename: "\u062f\u0631\u0633 2.pdf" };
	const held = holding(inHydrology, { [given.hydrology]: [file] });
	assert.equal(run(held, { kind: "remove", target: { kind: "file", className: given.hydrology, id: file.id, filename: file.filename } }).workspace.toast?.text, `Deleted \u2067${file.filename}\u2069`);

	const past = { hint: baseFlowStep.hint, question: name, said: "1" };
	const guided = started().workspace;
	const [running] = guided.guides;
	assert.ok(running);
	const back = broughtBack({ ...leftByQuit, files: [file.filename] }).workspace;
	assert.ok(texts(view(back)).includes(`${file.filename}, which you had picked`));
	for (const screen of [view({ ...guided, guides: [{ ...running, shown: [past] }] }), view(back), view(now)]) {
		assert.doesNotMatch(texts(screen), /[\u2066-\u2069]/, "what a person can copy holds no invisible marks");
	}
});

test("Search lays out what is typed and each name it finds by its own direction", () => {
	const name = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd";
	const now = view(searching(pick(classesPaired([[name, 0]]), name).workspace, "\u05ea\u05d5\u05e8\u05ea"));
	assert.equal(only(nodes(now, (each) => each.attrs["name"] === "query")).attrs["dir"], "auto");
	const row = nodes(now, (each) => each.attrs["role"] === "option").find((each) => texts(each).startsWith(name));
	assert.ok(row);
	assert.equal(only(withClass(row, "label")).attrs["dir"], "rtl");
	const newChat = nodes(now, (each) => each.attrs["role"] === "option").find((each) => texts(each).startsWith("New chat"));
	assert.equal(newChat === undefined ? undefined : only(nodes(newChat, (each) => each.tag === "small")).attrs["dir"], "rtl");
});

test("a class with a Hebrew name is kept apart in the notice of a question that failed there, and in why Search cannot ask it", () => {
	const name = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd";
	const apart = `\u2067${name}\u2069`;
	const files = [{ ...notesNow }];
	const now = run(opening, { kind: "classes", view: { shown: "classes", classes: [{ name, pair: 0, pagesCited: 0, files }] } }, { kind: "pick", className: name }).workspace;
	const failed = run(ask(now, "What is base flow?").workspace, { kind: "home" }, askFailed).workspace;
	assert.equal(failed.toast?.text, `Your question in ${apart} was not answered. Go back to it to try again.`);

	const empty = view(searching(pick(classesPaired([[name, 0]]), name).workspace, "Zzzzqq?"));
	const said = only(nodes(only(withClass(empty, "palette")), (each) => each.attrs["role"] === "status"));
	assert.deepEqual(said.children, [{ tag: "bdi", attrs: { dir: "rtl" }, children: [name] }, " has no files to ask about yet."]);
});

test("a question that failed, one left by a quit and what was typed in Guide me are laid out as the message box showed them: each line by its own first letter, with a blank line kept", () => {
	const [hebrew, english] = ["\u05de\u05d4\u05d9 infiltration capacity?", "What is it, in English?"];
	const words = `${hebrew}\n\n${english}`;
	const line = (text: string): Node => ({ tag: "span", attrs: { class: "line", dir: "auto" }, children: [text] });
	const failed = run(ask(inHydrology, words).workspace, askFailed).workspace;
	const left = broughtBack({ ...leftByQuit, question: words }).workspace;
	for (const now of [failed, left]) {
		const bubble = only(withClass(only(withClass(view(now), "replies")), "question"));
		assert.deepEqual(bubble.children, [line(hebrew), line("\n"), line(english)]);
	}
	const short = run(ask(inHydrology, hebrew).workspace, askFailed).workspace;
	const bubble = only(withClass(only(withClass(view(short), "replies")), "question"));
	assert.deepEqual([bubble.attrs["dir"], bubble.children], ["auto", [hebrew]]);

	const guided = started().workspace;
	const [running] = guided.guides;
	assert.ok(running);
	const said = only(withClass(view({ ...guided, guides: [{ ...running, shown: [{ hint: baseFlowStep.hint, question: baseFlowStep.question, said: hebrew }] }] }), "guide-said"));
	assert.deepEqual([said.attrs["dir"], said.children], ["auto", [hebrew]]);
});

const cancelled: Message = { kind: "asked", view: { shown: "cancelled" } };
const guideCancelled: Message = { kind: "guided", view: { shown: "cancelled" } };
const toastWords = (now: Workspace): string[] => withClass(view(now), "toast-text").map(texts);
const stopButton = (now: Workspace): Node => only(withClass(view(now), "stop-answer"));

test("stop: while an answer is made Stop has Send's place, one press asks once and says Stopping…, and nothing else is sent or stopped", () => {
	const asking = ask(inHydrology, "What is base flow?").workspace;
	assert.deepEqual(withClass(view(asking), "send"), []);
	assert.equal(stopButton(asking).attrs["type"], "button");
	const early = run(asking, { kind: "send", question: "And recharge?" });
	assert.deepEqual([early.requests, early.workspace.asking], [[], asking.asking], "Enter in the box neither sends nor stops");
	assert.deepEqual(withClass(view(asking), "ghost"), [], "no suggestion, so Tab goes on to Stop instead of filling the box");

	const stopping = run(asking, clicked(stopButton(asking)));
	assert.deepEqual(stopping.requests, [{ call: "stopAsk" }]);
	assert.equal(texts(only(withClass(view(stopping.workspace), "waiting"))), "Stopping…");
	assert.equal(stopButton(stopping.workspace).attrs["disabled"], "");
	const again = run(stopping.workspace, { kind: "stage", stage: { stage: "checking", citations: 2 } }, { kind: "late" }, { kind: "stopAsk" });
	assert.deepEqual(again.requests, []);
	assert.equal(texts(only(withClass(view(again.workspace), "waiting"))), "Stopping…");
	assert.deepEqual(run(inHydrology, { kind: "stopAsk" }), { workspace: inHydrology, requests: [] });
});

const stopRefused = (requests: Request[]): Message => {
	const request = requests.find((each) => each.call === "stopAsk" || each.call === "stopReview" || each.call === "stopImport" || each.call === "stopCheckAnswer" || each.call === "stopAddReview");
	assert.ok(request !== undefined);
	return { kind: "stopRefused", request };
};

test("stop: when the call to stop an answer is refused, Stop comes back with a word and can be pressed again, and nothing is said once that answer has ended", () => {
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const stopping = run(asking, clicked(stopButton(asking)));
	const later = run(stopping.workspace, { kind: "stage", stage: { stage: "checking", citations: 2 } }, { kind: "late" }).workspace;
	const back = run(later, stopRefused(stopping.requests)).workspace;
	assert.equal(stopButton(back).attrs["disabled"], undefined);
	assert.notEqual(texts(only(withClass(view(back), "waiting"))), "Stopping…");
	assert.deepEqual(toastWords(back), ["Fathom could not stop answering. Press Stop to try again."]);
	const again = run(back, clicked(stopButton(back)));
	assert.deepEqual(again.requests, [{ call: "stopAsk" }]);
	assert.equal(run(again.workspace, stopRefused(stopping.requests)).workspace, again.workspace, "a refusal of the first press leaves the second alone");

	const ended = run(stopping.workspace, cancelled).workspace;
	assert.equal(run(ended, stopRefused(stopping.requests)).workspace, ended);
	const next = run(ask(ended, "And recharge?").workspace, { kind: "stopAsk" }).workspace;
	assert.equal(run(next, stopRefused(stopping.requests)).workspace, next, "the next question's own stop is still on its way");

	const away = run(stopping.workspace, { kind: "pick", className: given.cellBiology }, stopRefused(stopping.requests)).workspace;
	assert.equal(stopButton(away).attrs["disabled"], undefined);
	assert.deepEqual(toastWords(away), ["Fathom could not stop answering in Hydrology. Press Stop to try again."]);
	const practising = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, { kind: "stopAsk" });
	assert.deepEqual(toastWords(run(practising.workspace, stopRefused(practising.requests)).workspace), ["Fathom could not stop writing. Press Stop to try again."]);
});

test("stop: checking the answer to a worked example or a practice problem can be stopped, and the typed answer is back in its box, ready to check again", () => {
	for (const reply of [given.solvedExample, given.practiceProblem]) {
		const start = run(inHydrology, { kind: "asked", view: given.answered(reply, 4) }, { kind: "workOut", reply: 0 }, { kind: "tried", reply: 0, answer: "0.2 million" }).workspace;
		const stopChecking = (now: Workspace): Node => only(withClass(view(now), "stop-check"));
		const box = (now: Workspace): string | undefined => only(withClass(view(now), "tryi")).attrs["value"];
		const verdict = (shown: CheckView): Message => ({ kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: shown });
		assert.equal(withClass(view(start), "stop-check").length, 0);
		const checking = run(start, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
		const stopping = run(checking, clicked(stopChecking(checking)));
		assert.deepEqual(stopping.requests, [{ call: "stopCheckAnswer", className: given.hydrology, conversation: 4, reply: 1 }]);
		assert.equal(stopChecking(stopping.workspace).attrs["disabled"], "");
		assert.deepEqual(nodes(only(withClass(view(stopping.workspace), "try")), (each) => each.attrs["role"] === "status").map(texts), ["Stopping…"]);
		assert.deepEqual(run(stopping.workspace, { kind: "stopTry", reply: 0 }).requests, []);

		const more = run(stopping.workspace, { kind: "tried", reply: 0, answer: "0.2 million or so" }, verdict({ shown: "cancelled" })).workspace;
		assert.equal(box(more), "0.2 million or so");
		const stopped = run(stopping.workspace, verdict({ shown: "cancelled" })).workspace;
		assert.deepEqual([box(stopped), toastWords(stopped)], ["0.2 million", ["Stopped. Your answer was not checked."]]);
		assert.equal(withClass(view(stopped), "try-result").length, 0);
		assert.equal(run(stopped, { kind: "check", reply: 0, answer: "0.2 million" }).requests[0]?.call, "checkAnswer");
		const again = run(stopped, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
		assert.deepEqual(toastWords(again), [], "a new check takes the notice away");
		const elsewhere = run(stopping.workspace, { kind: "tab", tab: "files" }, verdict({ shown: "cancelled" }), { kind: "tab", tab: "ask" }, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
		assert.deepEqual(toastWords(elsewhere), [], "also when it was given on another screen");
		assert.deepEqual(toastWords(run(stopping.workspace, { kind: "fresh" }, verdict({ shown: "cancelled" })).workspace), ["Stopped. Your answer in another chat was not checked."]);
		assert.deepEqual(toastWords(run(stopping.workspace, { kind: "tab", tab: "files" }, verdict({ shown: "cancelled" })).workspace), ["Stopped. Your answer in Hydrology was not checked."]);
		const right = run(stopping.workspace, verdict({ shown: "checked", verdict: "correct", feedback: "" })).workspace;
		assert.match(texts(only(withClass(view(right), "try-result"))), /That is right/);
		assert.deepEqual(toastWords(right), []);
	}
});

test("stop: when the call to stop checking an example's answer is refused, Stop checking comes back with a word and can be pressed again, and nothing is said once that check has ended", () => {
	const start = run(inHydrology, { kind: "asked", view: given.answered(given.solvedExample, 4) }, { kind: "workOut", reply: 0 }).workspace;
	const checking = run(start, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
	const stopping = run(checking, { kind: "stopTry", reply: 0 });
	const refused = stopRefused(stopping.requests);
	const back = run(stopping.workspace, refused).workspace;
	assert.deepEqual(toastWords(back), ["Fathom could not stop checking your answer. Press Stop checking to try again."]);
	const button = only(withClass(view(back), "stop-check"));
	assert.deepEqual([texts(button), button.attrs["disabled"]], ["Stop checking", undefined]);
	const again = run(back, clicked(button));
	assert.deepEqual([again.requests, toastWords(again.workspace)], [[{ call: "stopCheckAnswer", className: given.hydrology, conversation: 4, reply: 1 }], []]);
	assert.equal(run(again.workspace, refused).workspace, again.workspace, "a refusal of the first press leaves the second alone");
	const away = run(stopping.workspace, { kind: "pick", className: given.cellBiology }, refused).workspace;
	assert.deepEqual(toastWords(away), ["Fathom could not stop checking your answer in Hydrology. Press Stop checking to try again."]);
	const verdict: Message = { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict: "not yet", feedback: "" } };
	assert.deepEqual(toastWords(run(back, verdict).workspace), []);
	const over = run(stopping.workspace, verdict).workspace;
	assert.equal(run(over, refused).workspace, over);
});

test("stop: when the call to stop adding files is refused, Stop adding comes back with a word and can be pressed again, and nothing is said once the adding has ended", () => {
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }, { kind: "progress", progress: { step: "started", file: "/a/notes.pdf", batch: 1 } }).workspace;
	const stopAdding = (now: Workspace): Node => only(nodes(view(now), (each) => each.tag === "button" && texts(each) === "Stop adding"));
	const stopping = run(adding, clicked(stopAdding(adding)));
	assert.equal(stopAdding(stopping.workspace).attrs["disabled"], "");
	const back = run(stopping.workspace, stopRefused(stopping.requests)).workspace;
	assert.equal(stopAdding(back).attrs["disabled"], undefined);
	assert.deepEqual(toastWords(back), ["Fathom could not stop adding files. Press Stop adding to try again."]);
	assert.deepEqual(run(back, clicked(stopAdding(back))).requests, [{ call: "stopImport" }]);

	const ended = run(stopping.workspace, { kind: "imported", view: { shown: "done", stopped: true, className: given.hydrology, files: [] } }).workspace;
	assert.equal(run(ended, stopRefused(stopping.requests)).workspace, ended);
	const next = run(ended, { kind: "drop", paths: ["/a/more.pdf"] }, { kind: "stop" }).workspace;
	assert.equal(run(next, stopRefused(stopping.requests)).workspace, next, "the next import's own stop is still on its way");
});

test("stop: the words of a refused stop go when Stop is pressed again or that work ends, also from beside an Undo, which keeps its place and its time", () => {
	const refusedOn = (from: Workspace, stop: Message): Workspace => {
		const pressed = run(from, stop);
		return run(pressed.workspace, stopRefused(pressed.requests)).workspace;
	};
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }).workspace;
	const added: Message = { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [] } };
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const answered: Message = { kind: "asked", view: given.answered(given.grounded) };
	const deletes: Message = { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 9 } };
	for (const [work, stop, ends] of [[asking, { kind: "stopAsk" }, answered], [adding, { kind: "stop" }, added]] as const) {
		const refused = refusedOn(work, stop);
		assert.match(toastWords(refused).join(), /^Fathom could not stop /);
		assert.deepEqual(toastWords(run(refused, { kind: "tab", tab: "files" }).workspace), toastWords(refused), "they stay while the work goes on");
		assert.deepEqual(toastWords(run(refused, stop).workspace), []);
		assert.deepEqual(toastWords(run(refused, ends).workspace), []);

		const offered: Workspace = run(work, deletes).workspace;
		assert.notEqual(offered.toast?.undo, undefined);
		const beside = refusedOn(offered, stop);
		assert.equal(toastWords(beside).length, 1);
		assert.match(toastWords(beside).join(), /Fathom could not stop /);
		for (const over of [stop, ends]) {
			const { workspace, requests } = run(beside, over);
			assert.deepEqual(toastWords(workspace), toastWords(offered));
			assert.deepEqual([workspace.toast?.undo, workspace.toast?.holds], [offered.toast?.undo, beside.toast?.holds]);
			assert.deepEqual(requests.filter((each) => each.call === "hold"), []);
		}
	}
	const beside = refusedOn(run(asking, deletes).workspace, { kind: "stopAsk" });
	const stopped = toastWords(run(beside, { kind: "stopAsk" }, cancelled).workspace).join();
	assert.match(stopped, /Stopped\. Your question is back in the message box\.$/);
	assert.doesNotMatch(stopped, /could not stop/);
	assert.doesNotMatch(toastWords(run(beside, cancelled).workspace).join(), /could not stop/, "nor when another notice comes beside it as the work ends");
});

test("stop: the question is back in the box with its mode and picked files, ready to send, and is not kept as one Fathom closed on", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "example" }).workspace;
	const asking = run(ask(picked, "What is base flow?").workspace, { kind: "aim", className: given.hydrology, id: notesId }, { kind: "mode", mode: "answer" }, { kind: "stopAsk" }).workspace;
	const back = run(asking, cancelled).workspace;
	assert.equal(inBox(back), "What is base flow?");
	assert.deepEqual(back.failedAsks, []);
	assert.equal(unanswered(back), null);
	assert.deepEqual(toastWords(back), ["Stopped. Your question is back in the message box."]);
	assert.deepEqual(ask(back, inBox(back)).requests.filter((each) => each.call === "ask"), [{ call: "ask", className: given.hydrology, question: "What is base flow?", conversation: null, mode: "example", files: [notesId] }]);
});

test("stop: the words that the question is back in the box go once it is changed or sent, or another class is open where the box does not hold it (issue 915)", () => {
	const question = "What is base flow?";
	const words = "Stopped. Your question is back in the message box.";
	const back = run(ask(inHydrology, question).workspace, { kind: "stopAsk" }, cancelled).workspace;
	const biology: Message = { kind: "pick", className: given.cellBiology };
	assert.deepEqual(toastWords(back), [words]);
	for (const stays of [{ kind: "tab", tab: "files" }, { kind: "draft", question: `${question} ` }, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } }] satisfies Message[]) {
		assert.deepEqual(toastWords(run(back, stays).workspace), [words], stays.kind);
	}
	for (const [name, now] of Object.entries({ changed: run(back, { kind: "draft", question: "What is base flow in a dry year?" }).workspace, erased: run(back, { kind: "draft", question: "" }).workspace, sent: ask(back, question).workspace, "another class": run(back, biology).workspace, home: run(back, { kind: "home" }).workspace })) {
		assert.deepEqual(toastWords(now), [], name);
	}
	assert.equal(run(back, biology).workspace.announcement, "");
	const deletes: Message = { kind: "remove", target: { kind: "class", name: "Medieval Trade" } };
	const beside = run(ask(inHydrology, question).workspace, deletes, { kind: "stopAsk" }, cancelled).workspace;
	const sentAgain = ask(beside, question).workspace;
	assert.match(toastWords(beside).join(), /back in the message box/);
	assert.doesNotMatch(toastWords(sentAgain).join(), /message box/);
	assert.deepEqual([beside, sentAgain].map((now) => [...now.earlier, now.toast].filter((each) => each?.undo !== undefined).length), [1, 1], "the Undo it stood beside stays");

	const away = run(ask(inHydrology, question).workspace, biology, { kind: "stopAsk" }, cancelled).workspace;
	const named = "Stopped. Your question is back in the message box in Hydrology.";
	assert.deepEqual(toastWords(run(away, { kind: "home" }, { kind: "pick", className: given.hydrology }).workspace), [named]);
	assert.deepEqual(toastWords(ask(run(away, { kind: "pick", className: given.hydrology }).workspace, question).workspace), []);
});

test("stop: other words in the box stay, and the question is kept on a card with Ask again", () => {
	const typed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "draft", question: "What is recharge?" }, { kind: "stopAsk" }, cancelled).workspace;
	assert.equal(inBox(typed), "What is recharge?");
	assert.deepEqual(questions(view(typed)), ["What is base flow?"]);
	assert.ok(texts(view(typed)).includes("You stopped this question."));
	assert.deepEqual(withClass(view(typed), "state-error"), [], "a question stopped on purpose is no error");
	assert.deepEqual(toastWords(typed), ["Stopped. Your question is kept in the chat."]);
	assert.deepEqual(run(typed, clicked(only(askAgainButtons(typed)))).requests.flatMap((each) => (each.call === "ask" ? [each.question] : [])), ["What is base flow?"]);
});

const stoppedHere = (now: Workspace, question: string): Workspace => {
	const stopped = run(ask(now, question).workspace, { kind: "draft", question: "Other words" }, { kind: "stopAsk" }, cancelled).workspace;
	return run(stopped, { kind: "draft", question: "" }).workspace;
};
const startAfter = (now: Workspace, start: Workspace = loaded): { workspace: Workspace; requests: Request[] } => run(start, { kind: "kept", question: JSON.parse(JSON.stringify(questionsToKeep(now))) as KeptQuestions | null });
const cardsIn = (now: Workspace): [string, number | null, string][] => now.failedAsks.map((each) => [each.className, each.conversation, each.question]);
const openChat = (now: Workspace, className: string, conversation: number): Workspace => {
	const opened = run(now, { kind: "chat", className, conversation });
	return run(opened.workspace, { kind: "shown", className, ticket: lastTicket(opened.requests), view: { shown: "conversation", className, conversation, replies: [given.grounded] } }).workspace;
};
const [infiltration, recharge, cellWall] = ["What is infiltration?", "What is recharge?", "What is a cell wall?"];

test("stopped questions in several chats and classes are each back in their own chat at the next start, once, with nothing sent, and at the start after that", () => {
	const inChat2 = stoppedHere(openChat(stoppedHere(inConversation1(), infiltration), given.hydrology, 2), recharge);
	const inOther = stoppedHere(run(pick(inChat2, given.cellBiology).workspace, { kind: "fresh" }).workspace, cellWall);
	assert.deepEqual(cardsIn(inOther), [[given.hydrology, 1, infiltration], [given.hydrology, 2, recharge], [given.cellBiology, null, cellWall]]);
	const next = startAfter(inOther);
	assert.deepEqual(next.requests.filter((each) => ["ask", "guide", "keepQuestion"].includes(each.call)), []);
	assert.deepEqual([next.workspace.chosen, inBox(next.workspace)], [given.cellBiology, cellWall]);
	assert.deepEqual(cardsIn(next.workspace), [[given.hydrology, 1, infiltration], [given.hydrology, 2, recharge]]);
	assert.deepEqual(toastWords(next.workspace), ["2 questions in Hydrology were not answered. Go back to them to try again."]);
	assert.deepEqual(questions(view(openChat(next.workspace, given.hydrology, 1))).slice(-1), [infiltration]);
	const there = openChat(next.workspace, given.hydrology, 2);
	assert.deepEqual(questions(view(there)).slice(-1), [recharge]);
	assert.match(texts(view(there)), /You stopped this question\. Press Ask again to send it\./);
	const third = startAfter(there).workspace;
	assert.deepEqual([inBox(third), cardsIn(third)], [cellWall, cardsIn(next.workspace)]);

	const asked = run(there, clicked(only(askAgainButtons(there))));
	assert.deepEqual(asked.requests.flatMap((each) => (each.call === "ask" ? [[each.question, each.conversation]] : [])), [[recharge, 2]]);
	const kept = questionsToKeep(asked.workspace);
	assert.deepEqual([kept?.question, kept?.others?.map((each) => each.question)], [recharge, [infiltration]]);
	const answered = run(asked.workspace, { kind: "asked", view: given.answered(given.grounded, 2) }).workspace;
	assert.deepEqual([questionsToKeep(answered)?.question, questionsToKeep(answered)?.others], [infiltration, undefined]);
	const removed = run(openChat(answered, given.hydrology, 1), { kind: "removeFailed", id: answered.failedAsks[0]?.id ?? 0 }).workspace;
	assert.equal(questionsToKeep(removed), null);
});

test("stopped questions of unsaved new chats come back in as many new chats as they were in, those of one chat together", () => {
	const one = stoppedHere(stoppedHere(run(inHydrology, { kind: "fresh" }).workspace, infiltration), recharge);
	const two = stoppedHere(run(one, { kind: "fresh" }).workspace, "What is runoff?");
	const next = startAfter(two).workspace;
	const rows = (now: Workspace): string[] => withClass(view(now), "draft-row").map(texts);
	assert.deepEqual([inBox(next), rows(next)], ["What is runoff?", [infiltration]]);
	const [first, second] = next.failedAsks;
	assert.ok(first && second);
	assert.equal(first.newChat, second.newChat);
	const opened = run(next, { kind: "unsaved-chat", className: given.hydrology, newChat: first.newChat ?? 0 }).workspace;
	assert.deepEqual(questions(view(opened)), [infiltration, recharge]);
	const together = startAfter(one).workspace;
	assert.deepEqual([inBox(together), questions(view(together))], [recharge, [infiltration, recharge]]);
	const again = startAfter(together).workspace;
	assert.deepEqual([inBox(again), questions(view(again)), cardsIn(again)], [recharge, [infiltration, recharge], [[given.hydrology, null, infiltration]]]);
});

test("questions that failed unseen are all kept over a quit, and when a class is already open they all wait on cards, told in one notice", () => {
	const failed = run(ask(inConversation1(), infiltration).workspace, { kind: "home" }, askFailed).workspace;
	const both = run(ask(pick(failed, given.cellBiology).workspace, cellWall).workspace, { kind: "home" }, askFailed).workspace;
	const next = startAfter(both, pick(loaded, "Medieval Trade").workspace).workspace;
	const elsewhere = startAfter(both, run(inHydrology, { kind: "tab", tab: "files" }).workspace);
	assert.equal(elsewhere.workspace.tab, "files");
	assert.deepEqual(cardsIn(elsewhere.workspace), [[given.hydrology, 1, infiltration], [given.cellBiology, null, cellWall]]);
	assert.deepEqual(toastWords(elsewhere.workspace), [`2 questions in Hydrology and ${given.cellBiology} were not answered. Go back to them to try again.`]);
	assert.deepEqual([questionsToKeep(next)?.question, questionsToKeep(next)?.others?.map((each) => each.question)], [cellWall, [infiltration]]);
});

test("kept questions go with a deleted chat or class, follow a renamed class and a moved chat, and one whose words are also in its class's box is there once", () => {
	const inChat2 = stoppedHere(openChat(stoppedHere(inConversation1(), infiltration), given.hydrology, 2), recharge);
	const kept = (now: Workspace): (string | number | null | undefined)[][] => {
		const all = questionsToKeep(now);
		return all === null ? [] : [...(all.others ?? []), all].map((each) => [each.className, each.conversation, each.question]);
	};
	const renamed = run(inChat2, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(kept(renamed), [["Rivers", 1, infiltration], ["Rivers", 2, recharge]]);
	const moved = run(inChat2, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	assert.deepEqual(kept(moved), [[given.cellBiology, 7, infiltration], [given.hydrology, 2, recharge]]);
	const removing = run(inChat2, { kind: "remove", target: chatIn(given.hydrology, 1) }).workspace;
	assert.deepEqual([kept(removing).length, kept(run(removing, { kind: "undo" }).workspace).length], [1, 2]);
	const id = removing.pending[0]?.id ?? 0;
	assert.deepEqual(kept(run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace), [[given.hydrology, 2, recharge]]);

	const typed = { ...loaded, drafts: { [given.hydrology]: infiltration } };
	const once = startAfter(inChat2, typed).workspace;
	assert.deepEqual([inBox(once), cardsIn(once)], [recharge, [[given.hydrology, 1, infiltration]]]);
	const gone: KeptQuestions = { ...leftByQuit, className: "Gone", others: [{ ...leftByQuit, conversation: 1 }] };
	const left = run(loaded, { kind: "kept", question: gone });
	assert.deepEqual([cardsIn(left.workspace), left.requests.filter((each) => each.call === "keepQuestion")], [[[given.hydrology, 1, leftByQuit.question]], []]);
});

test("kept questions that arrive while a newer one is being answered wait on cards beside it, and all are kept", () => {
	const asking = run(ask(inHydrology, cellWall).workspace, { kind: "home" }).workspace;
	for (const others of [[], [{ ...leftByQuit, question: recharge }]]) {
		const now = run(asking, { kind: "kept", question: { ...leftByQuit, conversation: 1, others } }).workspace;
		assert.equal(now.asking?.question, cellWall);
		const kept = questionsToKeep(now);
		assert.deepEqual([kept?.question, kept?.others?.map((each) => each.question)], [cellWall, [...others.map((each) => each.question), leftByQuit.question]]);
	}
});

test("a practice problem kept beside other questions stands on a card that says how to ask for it again", () => {
	const next = run(loaded, { kind: "kept", question: { ...leftByQuit, others: [{ ...leftByQuit, conversation: 1, mode: "practice" }] } }).workspace;
	const chat = openChat(next, given.hydrology, 1);
	assert.match(texts(view(chat)), /Fathom closed before this practice problem was ready\. Press Ask again to ask for it again\./);
	assert.deepEqual(run(chat, clicked(only(askAgainButtons(chat)))).requests.flatMap((each) => (each.call === "ask" ? [[each.mode, each.conversation]] : [])), [["practice", 1]]);
	const reading = pick(loaded, given.cellBiology).workspace;
	const both = run(reading, { kind: "kept", question: { ...leftByQuit, conversation: 1, mode: "practice", others: [leftByQuit] } }).workspace;
	assert.deepEqual(both.failedAsks.map((each) => each.mode), ["answer", "practice"], "the practice problem was lost to the question beside it");
});

test("kept questions of a library that is gone go when a new one is started, and one asked since stays", () => {
	const empty: Workspace = { ...loaded, classes: { shown: "classes", classes: given.library.shown === "classes" ? given.library.classes : [] } };
	const back = run(empty, { kind: "kept", question: { ...leftByQuit, others: [{ ...leftByQuit, conversation: 1, question: infiltration }] } }).workspace;
	const made = run(back, { kind: "made", view: { shown: "made", name: "Rocks", pair: 4, newLibrary: true, classes: given.library } }).workspace;
	assert.deepEqual([cardsIn(made), questionsToKeep(made)], [[], null]);
});

test("stop: from another class a question asked in another mode than the one shown is kept on its card, which asks again in its own mode", () => {
	const exampleAsked = ask(run(inHydrology, { kind: "mode", mode: "example" }).workspace, "Sediment loss").workspace;
	const guideAsked = ask(inGuideMode, "Sediment loss").workspace;
	for (const [mode, asking, ends] of [["example", exampleAsked, cancelled], ["guide", guideAsked, guideCancelled]] as const) {
		const away = run(asking, { kind: "pick", className: given.cellBiology }, { kind: "mode", mode: "answer" }, { kind: "stopAsk" }, ends).workspace;
		assert.equal(away.mode, "answer", mode);
		assert.deepEqual(toastWords(away), ["Stopped. Your question is kept in Hydrology."], mode);
		assert.deepEqual(unanswered(away), { ...leftByQuit, question: "Sediment loss", mode, stopped: true }, mode);
		const back = run(away, { kind: "pick", className: given.hydrology }).workspace;
		assert.equal(inBox(back), "", mode);
		const again = run(back, clicked(only(askAgainButtons(back)))).requests.filter((each) => each.call === "ask" || each.call === "guide");
		assert.deepEqual(again.map((each) => (each.call === "ask" ? each.mode : each.call)), [mode]);
	}
});

test("stop: the button says what it stops, and in another class where", () => {
	const label = (now: Workspace): (string | undefined)[] => [stopButton(now).attrs["aria-label"], stopButton(now).attrs["data-tip"]];
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const practising = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }).workspace;
	const biology: Message = { kind: "pick", className: given.cellBiology };
	assert.deepEqual(label(asking), ["Stop answering", "Stop answering"]);
	assert.deepEqual(label(run(asking, biology).workspace), ["Stop answering in Hydrology", "Stop answering in Hydrology"]);
	assert.deepEqual(label(practising), ["Stop writing", "Stop writing"]);
	assert.deepEqual(label(run(practising, biology).workspace), ["Stop writing in Hydrology", "Stop writing in Hydrology"]);
});

test("stop: in another class the message box says where Fathom is still answering and offers Stop, and the question goes back to its own class", () => {
	const away = run(ask(inHydrology, "What is base flow?").workspace, { kind: "pick", className: given.cellBiology }).workspace;
	const line = (now: Workspace): string => texts(only(withClass(view(now), "still-answering")));
	assert.equal(line(away), "Still answering your question in Hydrology.");
	assert.equal(only(withClass(view(away), "send")).attrs["disabled"], undefined);
	const stopping = run(away, clicked(stopButton(away)));
	assert.deepEqual(stopping.requests, [{ call: "stopAsk" }]);
	assert.equal(line(stopping.workspace), "Stopping…");

	const back = run(stopping.workspace, cancelled).workspace;
	assert.deepEqual(withClass(view(back), "still-answering"), []);
	assert.equal(inBox(back), "");
	assert.equal(draftOf(back, given.hydrology), "What is base flow?");
	assert.deepEqual(toastWords(back), ["Stopped. Your question is back in the message box in Hydrology."]);
	const practising = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(line(practising), "Still writing your practice problem in Hydrology.");
});

test("stop: a practice problem just ends, with nothing in the box and no card", () => {
	const ended = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, { kind: "stopAsk" }, cancelled).workspace;
	assert.equal(ended.asking, undefined);
	assert.equal(inBox(ended), "");
	assert.deepEqual(ended.failedAsks, []);
	assert.equal(unanswered(ended), null);
	assert.deepEqual(toastWords(ended), ["Stopped. No practice problem was made."]);
});

test("stop: an answer that was finished when Stop was pressed is shown as usual", () => {
	const shown = run(ask(inHydrology, "What is base flow?").workspace, { kind: "stopAsk" }, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.equal(withClass(view(shown), "state-grounded").length, 1);
	assert.equal(inBox(shown), "");
	assert.deepEqual(toastWords(shown), []);
});

test("stop: the first step of Guide me puts its question back in the box, and one started from an answer leaves the box alone", () => {
	const back = run(ask(inGuideMode, "What is base flow?").workspace, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(back), "What is base flow?");
	assert.equal(back.mode, "guide");
	assert.deepEqual(withClass(view(back), "guide-card"), []);
	const fromAnswer = run(afterAnswers(given.grounded), { kind: "guideStart", question: "What is base flow?", fromAnswer: true }, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(fromAnswer), "");
	assert.deepEqual([fromAnswer.guides, fromAnswer.failedAsks], [[], []]);
});

test("stop: a later step leaves the guide where it was, and gives back a try that was typed in the box", () => {
	const guiding = run(ask(inGuideMode, "What is base flow?").workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const before = view(guiding);
	const chose = run(guiding, clicked(choiceAt(guiding, 1)), { kind: "stopAsk" }, guideCancelled).workspace;
	assert.deepEqual(withClass(view(chose), "guide-card"), withClass(before, "guide-card"));
	assert.equal(inBox(chose), "");
	assert.deepEqual(toastWords(chose), ["Stopped. The guide is where it was."]);
	assert.equal(unanswered(chose), null);
	const away = run(guiding, clicked(choiceAt(guiding, 1)), { kind: "pick", className: given.cellBiology }, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.deepEqual(toastWords(away), ["Stopped. The guide in Hydrology is where it was."]);

	const typed = run(guiding, { kind: "draft", question: "It seeps up" }, { kind: "send", question: "It seeps up" }).workspace;
	assert.equal(inBox(typed), "");
	assert.equal(inBox(run(typed, { kind: "stopAsk" }, guideCancelled).workspace), "It seeps up");
	const withOthers = run(typed, { kind: "draft", question: "What is recharge?" }, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(withOthers), "What is recharge?");
	assert.equal(texts(only(nodes(view(withOthers), (each) => each.attrs["name"] === "answer"))), "It seeps up", "the try waits in the guide's own field");
});

test("a guide from an answer that ends while its chat is put aside leaves the try being typed in another chat's guide", () => {
	const aside = run(twoSteps(run(inHydrology, { kind: "guideStart", question: "How much rain runs off?" }).workspace), { kind: "fresh" }).workspace;
	const answered = run(ask(aside, "What is base flow?").workspace, { kind: "asked", view: given.answered(given.grounded, 2) }).workspace;
	const first = run(answered, { kind: "guideStart", question: "What is base flow?", fromAnswer: true }, { kind: "draft", question: "Typed here" }).workspace;
	const there = run(first, clicked(guidedRow(first, "How much rain runs off?")), { kind: "stopAsk" }, { kind: "draft", question: "It seeps up" }).workspace;
	assert.equal(inBox(there), "It seeps up");
	for (const ends of [guideCancelled, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }] satisfies Message[]) {
		const ended = run(there, ends).workspace;
		assert.equal(inBox(ended), "It seeps up");
		assert.equal(inBox(run(ended, { kind: "fresh" }).workspace), ends === guideCancelled ? "Typed here" : "");
	}
});

test("screen reader: an answer, a step or a practice problem that is stopped is said as stopped, once, in the words of its notice", () => {
	const step: Message = { kind: "guided", view: baseFlowStep };
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const first = ask(inGuideMode, "What is base flow?").workspace;
	const guiding = run(first, step).workspace;
	const later = run(guiding, clicked(choiceAt(guiding, 1))).workspace;
	const fromAnswer = run(afterAnswers(given.grounded), { kind: "guideStart", question: "What is base flow?", fromAnswer: true }).workspace;
	const practising = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }).workspace;
	const away: Message = { kind: "pick", className: given.cellBiology };
	for (const [name, begun, ends, words] of [
		["an answer", asking, cancelled, "Stopped. Your question is back in the message box."],
		["an answer, with other words in the box", run(asking, { kind: "draft", question: "What is recharge?" }).workspace, cancelled, "Stopped. Your question is kept in the chat."],
		["an answer in another class", run(asking, away).workspace, cancelled, "Stopped. Your question is back in the message box in Hydrology."],
		["a first step", first, guideCancelled, "Stopped. Your question is back in the message box."],
		["a guide from an answer", fromAnswer, guideCancelled, "Stopped."],
		["a later step", later, guideCancelled, "Stopped. The guide is where it was."],
		["a later step of a guide put aside", run(later, { kind: "fresh" }).workspace, guideCancelled, "Stopped. The guide on \u201cWhat is base flow?\u201d is where it was."],
		["a later step in another class", run(later, away).workspace, guideCancelled, "Stopped. The guide in Hydrology is where it was."],
		["a practice problem", practising, cancelled, "Stopped. No practice problem was made."],
	] satisfies [string, Workspace, Message, string][]) {
		const stopped = run(begun, { kind: "stopAsk" }, ends).workspace;
		assert.deepEqual(said(stopped), [words], name);
		assert.deepEqual(toastWords(stopped), [words], name);
	}
	const deleted = run(asking, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }, { kind: "stopAsk" }, cancelled).workspace;
	assert.deepEqual(said(deleted), ["Stopped. Your question is back in the message box."], "what was deleted is not read out again");
	const again = run(ask(deleted, "What is base flow?").workspace, { kind: "stopAsk" }, cancelled).workspace;
	assert.deepEqual(said(again), ["Stopped. Your question is back in the message box."], "stopped a second time");
	assert.deepEqual(run(again, { kind: "attend", on: true }).workspace.announcement, again.announcement, "the pointer on the notice says nothing");
});

test("screen reader: a step for a guide put aside, or in another class, is said once with where it is", () => {
	const asking = ask(inGuideMode, "What is base flow?").workspace;
	const guiding = run(asking, { kind: "guided", view: baseFlowStep }).workspace;
	const later = run(guiding, clicked(choiceAt(guiding, 1))).workspace;
	const ready = `Hint ready. ${baseFlowStep.question}`;
	const notAnswered = "Your question in Hydrology was not answered. Go back to it to try again.";
	const ends: [string, Workspace, Extract<Message, { kind: "guided" }>["view"], string, string][] = [
		["a first step", asking, baseFlowStep, ready, `Your guide on \u201cWhat is base flow?\u201d: ${ready}`],
		["a later step", later, baseFlowStep, ready, `Your guide on \u201cWhat is base flow?\u201d: ${ready}`],
		["a later step with a notice", later, { ...baseFlowStep, notice: "Searched by words only." }, `${ready} Searched by words only.`, `Your guide on \u201cWhat is base flow?\u201d: ${ready} Searched by words only.`],
		["a later step that could not be checked", later, { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] }, "The next step could not be checked against your pages, so it is not shown. You can try this one again.", notAnswered],
		["a later step that failed", later, { shown: "problem", message: "Claude is busy." }, "Claude is busy.", notAnswered],
	];
	for (const [name, begun, view, here, aside] of ends) {
		assert.deepEqual(said(run(begun, { kind: "guided", view }).workspace), [here], name);
		assert.deepEqual(said(run(begun, { kind: "fresh" }, { kind: "guided", view }).workspace), [aside], `${name}, put aside`);
		const elsewhere = run(begun, { kind: "pick", className: given.cellBiology }, { kind: "guided", view }).workspace;
		assert.deepEqual(said(elsewhere), [aside === notAnswered ? aside : `Hydrology: ${here}`], `${name}, in another class`);
	}
});

test("screen reader: a question that failed and is back in the box is said once, and so is one Fathom closed on", () => {
	const failed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.equal(inBox(failed), "What is base flow?");
	assert.deepEqual(said(failed), ["Claude is busy."]);
	const kept = broughtBack(leftByQuit, inHydrology).workspace;
	assert.deepEqual(said(kept), ["Fathom closed before your question in Hydrology was answered. Go back to it to try again."]);
	assert.deepEqual(said(broughtBack(leftByQuit).workspace), ["Fathom closed before this was answered. It is back in the message box, ready to send again."]);
});

test("screen reader: being signed out in the middle of a question, a step or a check is said once", () => {
	const reason = "Claude is signed out.";
	const view = { shown: "problem", message: reason, signedOut: true } as const;
	const banner = "Fathom can\u2019t answer yet: Claude isn\u2019t signed in on this Mac.";
	assert.deepEqual(said(run(ask(inHydrology, "What is base flow?").workspace, { kind: "asked", view }).workspace), [reason], "a question");
	const guiding = run(ask(inGuideMode, "What is base flow?").workspace, { kind: "guided", view: baseFlowStep }).workspace;
	const step = run(guiding, clicked(choiceAt(guiding, 1)), { kind: "guided", view }).workspace;
	assert.deepEqual(said(step).map((words) => words.startsWith(banner) || words), [true, "Not answered."], "a step, where the banner says why");
	const tried = run(afterAnswers(given.solvedExample), { kind: "check", reply: 0, answer: "3" }, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view }).workspace;
	assert.deepEqual(said(tried).map((words) => words.startsWith(banner) || words), [true, "Not checked."], "a try, where the banner says why");
	const checking = run(reviewing(1), { kind: "tab", tab: "review" }, answerCard);
	const checked = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: checking.workspace.review.ticket, view } }).workspace;
	assert.deepEqual(said(checked), [reason], "a check in Review");
});

test("screen reader: with two Undo notices up, what is said beside one of them is said once and the other is not said again", () => {
	const remove = (name: string): Message => ({ kind: "remove", target: { kind: "class", name } });
	const two = run(ask(inHydrology, "What is base flow?").workspace, remove(given.cellBiology), remove("Medieval Trade")).workspace;
	assert.equal(withClass(view(two), "toast").length, 2);
	assert.deepEqual(said(two).filter((words) => words.startsWith("Deleted")), ["Deleted Medieval Trade. Undo is available."]);
	const stopped = run(two, { kind: "stopAsk" }, cancelled).workspace;
	assert.deepEqual(said(stopped), ["Stopped. Your question is back in the message box."]);
	assert.equal(spoken(run(stopped, { kind: "expired", id: two.earlier[0]?.id ?? -1 }).workspace), spoken(stopped), "the words stay while the notice they stand in does");
	const older = run(stopped, { kind: "undo" }).workspace;
	assert.deepEqual(said(older), ["Medieval Trade is back."], "the words go with the notice they stood in");
	const next = run(ask(older, "What is base flow?").workspace, { kind: "home" }, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.deepEqual(said(next), ["Your question in Hydrology was not answered. Go back to it to try again."]);
	const back = run(next, { kind: "pick", className: given.hydrology }, { kind: "send", question: "And quick flow?" }, { kind: "asked", view: given.answered({ ...given.grounded, citations: [] }) }).workspace;
	assert.equal(back.toast?.told, next.announcement);
	assert.equal(back.announcement, "Answer ready.", "words said earlier of a notice that is still up are not said again");
	const onlyTheOlder = { ...two, toast: two.toast && { ...two.toast, next: 99, undo: { kind: "unmove" as const, from: given.hydrology, to: "Medieval Trade", number: 1, conversation: 7, words: undefined } } };
	const beside = run(onlyTheOlder, { kind: "stopAsk" }, cancelled).workspace;
	assert.equal(spoken(beside), "Stopped. Your question is back in the message box.", "words added to the older notice are found there");
	assert.equal(spoken(run(beside, { kind: "late" }).workspace), spoken(beside), "they stay while that notice does");
});

test("screen reader: a solved problem that is not found, and Answer now or Ask again after it, are each said once", () => {
	const example = run(inHydrology, { kind: "mode", mode: "example" }).workspace;
	const refused = run(ask(example, "base flow").workspace, { kind: "asked", view: given.answered(declined) }).workspace;
	assert.deepEqual(said(refused), ["Not answered. Fathom found no solved problem on this in your files for this class. Answer now may still answer it."]);
	const again = run(refused, clicked(button(view(refused), "Answer now"))).workspace;
	assert.equal(again.announcement, "");
	assert.deepEqual(said(run(again, { kind: "asked", view: given.answered({ ...given.grounded, citations: [given.notesPage3] }) }).workspace), ["Answer ready, 1 source."]);
	const late = run(afterAnswers(lateRefusal), { kind: "tab", tab: "ask" }).workspace;
	const more = withNewFile(late);
	const asked = run(more, clicked(button(view(more), "Ask again"))).workspace;
	assert.equal(asked.announcement, "");
	assert.deepEqual(said(run(asked, { kind: "asked", view: given.answered(given.refusal) }).workspace), ["Not answered. Nothing in the files Fathom searched matched this question."], "Ask again under a refusal is said once, in the words of the page");
});

test("screen reader: a guide the files do not cover, and Ask again, Answer now or files added on its card, are each said once, in the words of the card", () => {
	const nothing = "Not answered. Nothing in your files for this class covers this question, so there is nothing to guide you through.";
	const refused = run(started().workspace, notCoveredGuide).workspace;
	assert.deepEqual(said(refused), [nothing]);
	const paths = ["/Users/student/field-notes.pdf"];
	const importing = run(refused, clicked(button(guideCard(refused), "Add files that cover it")), { kind: "chose", paths }).workspace;
	const file = { file: "/Users/student/field-notes.pdf", imported: true, length: "4 pages", message: "Added" };
	const added = withNewFile(run(importing, { kind: "progress", progress: { batch: importing.batch, step: "finished", ...file } }, { kind: "imported", view: { shown: "done", className: given.hydrology, files: [file], stopped: false } }).workspace);
	assert.deepEqual(said(added), ["1 of 1 file added."]);

	const again = run(added, clicked(button(guideCard(added), "Ask again"))).workspace;
	assert.equal(again.announcement, "");
	assert.deepEqual(said(run(again, notCoveredGuide).workspace), [nothing]);
	const guiding = run(again, { kind: "guided", view: baseFlowStep }).workspace;
	const later = run(guiding, clicked(choiceAt(guiding, 0)), notCoveredGuide).workspace;
	assert.deepEqual(said(later), [`${nothing} Answer now may still answer it.`]);
	const answering = run(later, clicked(button(guideCard(later), "Answer now"))).workspace;
	assert.equal(answering.announcement, "");
	assert.deepEqual(said(run(answering, { kind: "asked", view: given.answered({ ...given.grounded, citations: [given.notesPage3] }) }).workspace), ["Answer ready, 1 source."]);

	const unchecked = run(started().workspace, { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] } }).workspace;
	assert.deepEqual(said(unchecked), ["Not checked. This step could not be checked against your pages, so it is not shown."]);
	assert.equal(run(unchecked, clicked(button(guideCard(unchecked), "Ask again"))).workspace.announcement, "");
});

test("stop: after a quit the stopped question is there once: from the box as unsent words, or on its card in words that say it was stopped", () => {
	const asking = run(ask(inHydrology, "What is base flow?").workspace, { kind: "stopAsk" }).workspace;
	assert.deepEqual(unanswered(asking), leftByQuit, "until the stop is confirmed the question is still kept");
	assert.equal(unanswered(run(asking, cancelled).workspace), null, "in the box it is saved with the unsent words");

	const typed = run(asking, { kind: "draft", question: "What is recharge?" }, cancelled).workspace;
	const kept = unanswered(typed);
	assert.deepEqual(kept, { ...leftByQuit, stopped: true });
	const back = broughtBack(kept, { ...loaded, drafts: typed.drafts }).workspace;
	assert.equal(inBox(back), "What is recharge?");
	assert.deepEqual(questions(view(back)), ["What is base flow?"]);
	assert.ok(texts(view(back)).includes("You stopped this question. Press Ask again to send it."));
	assert.doesNotMatch(texts(view(back)), /Fathom closed/);
	assert.deepEqual(unanswered(back), kept);
	const same = broughtBack(kept, { ...loaded, drafts: { [given.hydrology]: "What is base flow?" } }).workspace;
	assert.deepEqual([inBox(same), same.failedAsks], ["What is base flow?", []]);
	assert.equal(unanswered(run(typed, clicked(labelled(view(typed), "Remove \u201cWhat is base flow?\u201d"))).workspace), null);
});

test("stop: a question sent right after a stop is asked as usual, and one sent while Fathom is still stopping stays in the box", () => {
	const stopping = run(ask(inHydrology, "What is base flow?").workspace, { kind: "stopAsk" }, { kind: "draft", question: "What is recharge?" }).workspace;
	const early = run(stopping, { kind: "send", question: "What is recharge?" });
	assert.deepEqual(early.requests, []);
	assert.equal(inBox(early.workspace), "What is recharge?");
	const next = run(early.workspace, cancelled, { kind: "send", question: "What is recharge?" });
	assert.deepEqual(next.requests.flatMap((each) => (each.call === "ask" ? [each.question] : [])), ["What is recharge?"]);
	assert.equal(next.workspace.asking?.stopping, undefined);
	const answered = run(next.workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.equal(unanswered(answered)?.question, "What is base flow?", "the stopped card is still kept");
});

const notes = (now: Workspace): string[] => withClass(view(now), "note").map(texts);
const newChatFrom = (now: Workspace): Workspace => run(now, { kind: "fresh", className: given.hydrology }).workspace;

test("Guide me kept, stopped: a step stopped from another chat of the class leaves its guide on the step before, gives back the try there, and the notice says which guide", () => {
	const guiding = twoSteps(started().workspace);
	const sentTry = run(guiding, { kind: "draft", question: "It seeps up" }, { kind: "send", question: "It seeps up" }).workspace;
	const stopped = run(newChatFrom(sentTry), { kind: "stopAsk" }, guideCancelled).workspace;
	assert.deepEqual(toastWords(stopped), ["Stopped. The guide on \u201cWhat is base flow?\u201d is where it was."]);
	assert.deepEqual([inBox(stopped), unanswered(stopped)], ["", null]);
	const back = run(stopped, clicked(guidedRow(stopped))).workspace;
	assert.equal(texts(only(withClass(guideCard(back), "guide-question"))), nextStep.question);
	assert.equal(texts(only(nodes(guideCard(back), (each) => each.attrs["name"] === "answer"))), "It seeps up");
	assert.equal(withClass(guideCard(back), "waiting").length, 0);
});

test("Guide me kept, stopped: a first step stopped from another chat keeps its question on a card in its own chat, not in the box of the chat on screen", () => {
	const typed = run(newChatFrom(started().workspace), { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(typed), "");
	assert.deepEqual(typed.guides, []);
	assert.deepEqual(toastWords(typed), ["Stopped. Your question is kept in its own chat."]);
	const back = run(typed, clicked(unsavedChat(typed, "What is base flow?"))).workspace;
	assert.equal(run(back, clicked(only(askAgainButtons(back)))).requests.filter((each) => each.call === "guide").length, 1);
});

test("Guide me kept, stopped: when the call to stop a step is refused, from its own chat, another chat, class, screen or Home, the notice says what its Stop says, and the next Stop ends the step in its own chat", () => {
	const sentTry = run(twoSteps(started().workspace), { kind: "draft", question: "It seeps up" }, { kind: "send", question: "It seeps up" }).workspace;
	const places: [string, Message[]][] = [
		["", []],
		[" in another chat", [{ kind: "fresh", className: given.hydrology }]],
		[" in Hydrology", [{ kind: "pick", className: given.cellBiology }]],
		[" in Hydrology", [{ kind: "tab", tab: "files" }]],
		[" in Hydrology", [{ kind: "home" }]],
	];
	for (const [place, leave] of places) {
		const pressed = run(sentTry, { kind: "stopAsk" }, ...leave);
		const back = run(pressed.workspace, stopRefused(pressed.requests)).workspace;
		assert.deepEqual(toastWords(back), [`Fathom could not stop writing${place}. Press Stop to try again.`]);
		if (back.chosen !== undefined && back.tab === "ask") {
			assert.equal(stopButton(back).attrs["aria-label"], `Stop writing${place}`);
			assert.equal(stopButton(back).attrs["disabled"], undefined);
			assert.deepEqual(withClass(view(back), "still-answering").map(texts), place === "" ? [] : [`Still writing the next step of your guide${place}.`]);
		}
		const again = run(back, { kind: "stopAsk" });
		assert.deepEqual([again.requests, toastWords(again.workspace)], [[{ call: "stopAsk" }], []]);
		const ended: Workspace = run(again.workspace, guideCancelled).workspace;
		assert.match(toastWords(ended).join(), /^Stopped\. The guide.* is where it was\.$/);
		assert.deepEqual(ended.guides.map((each) => [each.pending, each.shown.length]), sentTry.guides.map((each) => [undefined, each.shown.length]));
	}
});

test("stop: a question stopped after a refused stop comes back with the files picked for it, also one renamed meanwhile", () => {
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const pressed = run(ask(picked, "What is base flow?").workspace, { kind: "stopAsk" });
	const refused = run(pressed.workspace, renamedNotes, stopRefused(pressed.requests)).workspace;
	assert.deepEqual([refused.asking?.picked, refused.asking?.pickedIds], [["week1.pdf"], [notesId]]);
	const back = run(refused, { kind: "stopAsk" }, cancelled).workspace;
	assert.equal(inBox(back), "What is base flow?");
	assert.deepEqual(aimedFiles(back, given.hydrology).map((file) => file.id), [notesId]);
	const again = run(back, { kind: "send", question: "What is base flow?" }).requests;
	assert.deepEqual(again.flatMap((each) => (each.call === "ask" ? [each.files] : [])), [[notesId]]);
});

test("Guide me kept: in another chat of the class the message box says that a step is still being written, with its Stop", () => {
	const away = newChatFrom(started().workspace);
	assert.equal(texts(only(withClass(view(away), "still-answering"))), "Still writing the next step of your guide in another chat.");
	assert.equal(stopButton(away).attrs["aria-label"], "Stop writing in another chat");
	assert.deepEqual(run(away, clicked(stopButton(away))).requests, [{ call: "stopAsk" }]);
	const biology = run(started().workspace, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(texts(only(withClass(view(biology), "still-answering"))), "Still writing the next step of your guide in Hydrology.");
	assert.deepEqual(withClass(view(started().workspace), "still-answering"), []);
});

test("Guide me kept: Explain it to me searches the files the guide was on, less a deleted one, also after its chat was left, and later questions do too", () => {
	const aim = (id: string): Message => ({ kind: "aim", className: given.hydrology, id });
	const guiding = twoSteps(ask(run(inGuideMode, aim(notesId), aim(slidesId)).workspace, "What is base flow?").workspace);
	const away = newChatFrom(guiding);
	const explained = (now: Workspace): { workspace: Workspace; requests: Request[] } => run(now, clicked(guidedRow(now)), { kind: "explain" });
	const files = (step: { requests: Request[] }): unknown => step.requests.flatMap((each) => (each.call === "ask" ? [each.files] : []));
	assert.deepEqual(files(explained(away)), [[notesId, slidesId]]);
	assert.deepEqual(withClass(view(explained(away).workspace), "aim").map(texts), ["watershed-notes.pdf", "groundwater-week-5.pptx"]);
	assert.deepEqual(files(explained(run(away, { kind: "remove", target: notesFile }).workspace)), [[slidesId]]);
	const whole = newChatFrom(twoSteps(started().workspace));
	assert.deepEqual(files(explained(run(whole, aim(notesId)).workspace)), [undefined], "files picked in another chat are not the guide's");
});

test("Guide me kept: going back from search to a guide whose chat is still the class's open one keeps an answer that was never saved", () => {
	const unsaved = run(ask(inHydrology, "What is recharge?").workspace, { kind: "asked", view: given.notSaved }).workspace;
	const guiding = twoSteps(run(unsaved, { kind: "guideStart", question: "What is base flow?" }).workspace);
	const search: Message[] = [{ kind: "search", open: true }, { kind: "typed", query: "go back to guide" }, { kind: "choose", at: 0 }];
	for (const away of [{ kind: "home" }, { kind: "pick", className: given.cellBiology }] satisfies Message[]) {
		const back = run(guiding, away, ...search).workspace;
		assert.deepEqual(back.talks[given.hydrology], guiding.talks[given.hydrology], away.kind);
		assert.equal(texts(guideCard(back)), texts(guideCard(guiding)), away.kind);
	}
});

test("Guide me kept: what is said about a step is on its own guide, not under the chat on screen, whose own note stays", () => {
	const words = "Fathom updated your library.";
	const noted: GuideHint = { ...baseFlowStep, notice: words };
	assert.deepEqual(notes(run(started().workspace, { kind: "guided", view: noted }).workspace), [words]);
	const arrived = run(newChatFrom(started().workspace), { kind: "guided", view: noted }).workspace;
	assert.deepEqual(notes(arrived), []);
	assert.deepEqual(notes(run(arrived, clicked(guidedRow(arrived))).workspace), [words]);

	const own: Workspace = { ...newChatFrom(started().workspace), note: { className: given.hydrology, text: "About this chat." } };
	assert.deepEqual(notes(run(own, { kind: "guided", view: baseFlowStep }).workspace), ["About this chat."]);
});

test("Guide me kept: a step that could not be checked while another chat, class or Home is open is told in a notice", () => {
	const unchecked: Message = { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: ["x"] } };
	const guiding = twoSteps(started().workspace);
	const loading = run(guiding, clicked(choiceAt(guiding, 0))).workspace;
	assert.deepEqual(toastWords(run(loading, unchecked).workspace), []);
	for (const away of [{ kind: "fresh" }, { kind: "home" }, { kind: "pick", className: given.cellBiology }] satisfies Message[]) {
		assert.deepEqual(toastWords(run(loading, away, unchecked).workspace), ["Your question in Hydrology was not answered. Go back to it to try again."], away.kind);
	}
});

test("Guide me kept: seeing one guide's failure does not count as seeing another's", () => {
	const failure: Message = { kind: "guided", view: { shown: "problem", message: "Claude is busy." } };
	const first = twoSteps(started().workspace);
	const failedFirst = run(newChatFrom(run(first, clicked(choiceAt(first, 0))).workspace), failure).workspace;
	const second = twoSteps(ask(failedFirst, "What is runoff?").workspace);
	const both = run(second, clicked(choiceAt(second, 0)), { kind: "fresh" }, failure).workspace;
	const unseen = (now: Workspace): string[] => now.guides.flatMap((each) => (each.unseen === true ? [each.question] : []));
	for (const [seen, other] of [["What is base flow?", "What is runoff?"], ["What is runoff?", "What is base flow?"]] as const) {
		const one = run(both, clicked(guidedRow(both, seen))).workspace;
		assert.deepEqual(unseen(one), [other]);
		assert.deepEqual(unseen(run(one, clicked(guidedRow(one, other))).workspace), []);
	}
});

test("Guide me kept: Ask again on a failed question does not end the guide under way in its chat", () => {
	const failed = run(ask(inHydrology, "What is recharge?").workspace, askFailed).workspace;
	const guiding = twoSteps(run(failed, { kind: "guideStart", question: "What is base flow?" }).workspace);
	const again = run(guiding, clicked(only(askAgainButtons(guiding))));
	assert.deepEqual(again.requests.filter((each) => each.call === "ask"), []);
	assert.equal(texts(guideCard(again.workspace)), texts(guideCard(guiding)));
	assert.deepEqual(toastWords(again.workspace), ["You are being guided in this chat. Press Stop guiding first, or start a new chat."]);
});

test("Guide me kept: Answer now under a refusal does not end the guide under way in its chat, and asks once it is stopped", () => {
	const example = run(inHydrology, { kind: "mode", mode: "example" }).workspace;
	const refused = run(ask(example, "base flow").workspace, { kind: "asked", view: given.answered(declined) }).workspace;
	const guiding = twoSteps(run(refused, { kind: "guideStart", question: "What is base flow?" }).workspace);
	const pressed = run(guiding, clicked(button(view(guiding), "Answer now")));
	assert.deepEqual(pressed.requests.filter((each) => each.call === "ask"), []);
	assert.equal(texts(guideCard(pressed.workspace)), texts(guideCard(guiding)));
	assert.deepEqual(toastWords(pressed.workspace), ["You are being guided in this chat. Press Stop guiding first, or start a new chat."]);
	const stopped = run(guiding, clicked(button(view(guiding), "Stop guiding"))).workspace;
	assert.equal(run(stopped, clicked(button(view(stopped), "Answer now"))).requests.filter((each) => each.call === "ask").length, 1);
});

test("Guide me kept: Ask again under a refusal, a practice problem's too, does not end the guide under way in its chat or change the picked files, and asks once it is stopped", () => {
	const aimed = (now: Workspace): Workspace => run(withNewFile(now), { kind: "aim", className: given.hydrology, id: notesId }).workspace;
	const practice = run(afterAnswers(given.solvedExample), { kind: "practice", reply: 0 }, { kind: "asked", view: given.answered(lateRefusal) }).workspace;
	for (const refused of [aimed(afterAnswers(lateRefusal)), aimed(practice)]) {
		const guiding = twoSteps(run(refused, { kind: "guideStart", question: "What is base flow?" }).workspace);
		const pressed = run(guiding, clicked(againUnder(guiding)));
		assert.deepEqual(pressed.requests.filter((each) => each.call === "ask"), []);
		assert.equal(texts(guideCard(pressed.workspace)), texts(guideCard(guiding)));
		assert.deepEqual(toastWords(pressed.workspace), ["You are being guided in this chat. Press Stop guiding first, or start a new chat."]);
		assert.deepEqual(pressed.workspace.aimed, guiding.aimed);
		const stopped = run(guiding, clicked(button(view(guiding), "Stop guiding"))).workspace;
		assert.equal(run(stopped, clicked(againUnder(stopped))).requests.filter((each) => each.call === "ask").length, 1);
	}
});

test("Guide me kept: a guide in a new chat whose question failed shares that chat's one row, which brings back both", () => {
	const failed = run(ask(listedHydrology, "What is recharge?").workspace, askFailed).workspace;
	const guiding = twoSteps(run(failed, { kind: "guideStart", question: "What is base flow?" }).workspace);
	const away = newChatFrom(guiding);
	assert.deepEqual(draftRows(away), [["What is recharge?Guide me", undefined]]);
	const back = run(away, clicked(guidedRow(away, "What is recharge?"))).workspace;
	assert.equal(texts(guideCard(back)), texts(guideCard(guiding)));
	assert.equal(askAgainButtons(back).length, 1);
	const removed = newChatFrom(run(back, clicked(labelled(view(back), "Remove \u201cWhat is recharge?\u201d"))).workspace);
	assert.deepEqual(draftRows(removed), [["What is base flow?Guide me", undefined]], "the guide keeps the row once the failed question is removed");
});

test("Guide me kept: a try half typed in the box is there after another class, also when a step is stopped from another class", () => {
	const guiding = twoSteps(started().workspace);
	const typing = run(guiding, { kind: "draft", question: "It seeps" }, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(inBox(typing), "");
	const cameBack = run(typing, { kind: "pick", className: given.hydrology }).workspace;
	assert.equal(inBox(cameBack), "It seeps");
	assert.equal(texts(guideCard(cameBack)), texts(guideCard(guiding)));

	const sent = run(guiding, { kind: "draft", question: "It seeps up" }, { kind: "send", question: "It seeps up" }, { kind: "draft", question: "Or rain" }, { kind: "pick", className: given.cellBiology }, { kind: "draft", question: "What is a cell?" }).workspace;
	const stopped = run(sent, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(inBox(stopped), "What is a cell?");
	assert.deepEqual(toastWords(stopped), ["Stopped. The guide in Hydrology is where it was."]);
	const back = run(stopped, { kind: "pick", className: given.hydrology }).workspace;
	assert.equal(inBox(back), "Or rain");
	assert.equal(texts(only(withClass(guideCard(back), "guide-question"))), nextStep.question);
	assert.equal(texts(only(nodes(guideCard(back), (each) => each.attrs["name"] === "answer"))), "It seeps up");
});

const typing = (question: string): Message => ({ kind: "draft", question });
const guideBusy: Message = { kind: "guided", view: { shown: "problem", message: "Claude is busy." } };
const cardWords = (now: Workspace): string => texts(only(nodes(guideCard(now), (each) => each.attrs["name"] === "answer")));

test("Guide me's try (issue 817): words typed in a guide's message box stay with that guide, and a new chat, another chat, another guide, another class and Home show only the class's own words, which are never sent as a try", () => {
	const own = run(listedHydrology, typing("What is runoff?")).workspace;
	const guiding = twoSteps(run(own, { kind: "guideStart", question: "What is base flow?" }).workspace);
	assert.equal(inBox(guiding), "", "the class's own words are not a try");
	const half = run(guiding, typing("It seeps")).workspace;
	const ways: Record<string, Message[]> = {
		"New chat": [{ kind: "fresh" }],
		"another chat": [{ kind: "chat", className: given.hydrology, conversation: 1 }],
		"New chat, another class and back": [{ kind: "fresh" }, { kind: "pick", className: given.cellBiology }, { kind: "pick", className: given.hydrology }],
		"New chat, Home and back": [{ kind: "fresh" }, { kind: "home" }, { kind: "pick", className: given.hydrology }],
	};
	for (const [way, messages] of Object.entries(ways)) {
		const away = run(half, ...messages).workspace;
		assert.equal(inBox(away), "What is runoff?", way);
		assert.deepEqual([unsentWords(away), guidesKept(away)[0]?.words], [{ [given.hydrology]: "What is runoff?" }, ["", "It seeps"]], `${way}: a quit keeps both`);
		const changed = run(away, typing("What is runoff in winter?")).workspace;
		for (const back of [run(changed, clicked(guidedRow(changed))).workspace, run(changed, { kind: "search", open: true }, { kind: "typed", query: "go back to guide" }, { kind: "choose" }).workspace]) {
			assert.equal(inBox(back), "It seeps", way);
			assert.equal(draftOf(back, given.hydrology), "What is runoff in winter?", way);
		}
	}

	const second = twoSteps(run(newChatFrom(half), { kind: "guideStart", question: "Why do rivers bend?" }).workspace);
	const both = run(second, typing("The outer bank")).workspace;
	const first = run(both, clicked(guidedRow(both))).workspace;
	assert.equal(inBox(first), "It seeps");
	const sentTry = run(first, { kind: "send", question: "It seeps" });
	assert.deepEqual(sentTry.requests.flatMap((each) => (each.call === "guide" ? [[each.question, each.turns.at(-1)?.said]] : [])), [["What is base flow?", "It seeps"]]);
	assert.equal(inBox(sentTry.workspace), "");
	assert.equal(inBox(run(sentTry.workspace, clicked(guidedRow(sentTry.workspace, "Why do rivers bend?"))).workspace), "The outer bank");
	assert.equal(draftOf(sentTry.workspace, given.hydrology), "What is runoff?");
	assert.equal(draftOf(run(first, { kind: "say", text: "What is runoff?" }).workspace, given.hydrology), "What is runoff?", "also when the same words are sent as a try");
});

test("Guide me's try (issue 817): when a guide ends its unsent words join the class's own on a new line, in the box and in the card, and neither is lost", () => {
	const guiding = twoSteps(run(inHydrology, typing("What is runoff?"), { kind: "guideStart", question: "What is base flow?" }).workspace);
	const half = run(guiding, typing("It seeps"), { kind: "guideTyped", text: "Slow water" }).workspace;
	const all = "What is runoff?\nSlow water\nIt seeps";
	assert.equal(inBox(run(half, { kind: "stopGuide" }).workspace), all);
	assert.equal(inBox(run(half, { kind: "explain" }).workspace), all);
	assert.equal(inBox(run(guiding, { kind: "stopGuide" }).workspace), "What is runoff?");
	const alone = twoSteps(started().workspace);
	assert.equal(inBox(run(alone, typing("It seeps"), { kind: "stopGuide" }).workspace), "It seeps");

	const refusal: Message = { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } };
	const asking = run(guiding, clicked(choiceAt(guiding, 0)), typing("It seeps")).workspace;
	assert.equal(inBox(run(asking, refusal).workspace), "What is runoff?\nIt seeps");
	const away = run(newChatFrom(asking), refusal).workspace;
	assert.equal(inBox(away), "What is runoff?", "not in another chat's box");
	assert.deepEqual(unsentWords(away), { [given.hydrology]: "What is runoff?\nIt seeps" });
	const back = run(away, { kind: "unsaved-chat", className: given.hydrology, newChat: away.guides[0]?.newChat ?? 0 }).workspace;
	assert.equal(inBox(back), "What is runoff?\nIt seeps");
	assert.equal(inBox(newChatFrom(back)), "What is runoff?\nIt seeps");
});

test("Guide me's try (issue 817): words typed while the first step is written are kept when it fails or is stopped, in the box when its chat is open and with its card when it is not", () => {
	const writing = run(started().workspace, typing("Maybe rain")).workspace;
	for (const ends of [guideBusy, guideCancelled]) {
		const here = run(writing, ends).workspace;
		assert.equal(inBox(here), "Maybe rain");
		assert.equal(askAgainButtons(here).length, 1);
		const away = run(newChatFrom(writing), ends).workspace;
		assert.equal(inBox(away), "");
		assert.deepEqual(unsentWords(away), { [given.hydrology]: "Maybe rain" });
		const back = run(away, clicked(unsavedChat(away, "What is base flow?"))).workspace;
		assert.equal(inBox(back), "Maybe rain");
		assert.equal(inBox(run(back, typing(""), { kind: "fresh" }, clicked(unsavedChat(run(back, { kind: "fresh" }).workspace, "What is base flow?"))).workspace), "", "words given back once do not come again");
	}
});

test("Guide me's try (issue 817): a try that comes back finds the box or the card's own field, and where both hold other words it is put with those in the box", () => {
	const guiding = run(twoSteps(started().workspace), typing("It seeps up")).workspace;
	const sentTry = run(guiding, { kind: "guideTyped", text: "Slow water" }, { kind: "send", question: "It seeps up" }).workspace;
	for (const ends of [guideBusy, guideCancelled]) {
		const free = run(sentTry, ends).workspace;
		assert.deepEqual([inBox(free), cardWords(run(free, { kind: "guideHow", how: "write" }).workspace)], ["It seeps up", "Slow water"]);
		const full = run(sentTry, typing("Or rain"), ends, { kind: "guideHow", how: "write" }).workspace;
		assert.deepEqual([inBox(full), cardWords(full)], ["It seeps up\nOr rain", "Slow water"]);
	}
});

test("Guide me's try (issue 817): words in the card's own field are kept when a choice or a try from the message box is sent instead, and only a try that was sent leaves the field", () => {
	const typed = run(twoSteps(started().workspace), { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "Slow water " }).workspace;
	const refusal: Message = { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } };
	for (const send of [{ kind: "say", text: "Groundwater" }, { kind: "send", question: "It seeps up" }] satisfies Message[]) {
		const writing = run(typed, send).workspace;
		assert.equal(guidesKept(writing)[0]?.words[0], "Slow water ", "also over a quit before the step comes");
		assert.equal(cardWords(run(writing, { kind: "guided", view: baseFlowStep }).workspace), "Slow water ");
		assert.equal(inBox(run(writing, refusal).workspace), "Slow water ");
		const away: Workspace = run(newChatFrom(writing), refusal).workspace;
		assert.equal(inBox(away), "");
		assert.deepEqual(unsentWords(away), { [given.hydrology]: "Slow water " });
		const back = run(away, { kind: "unsaved-chat", className: given.hydrology, newChat: away.guides[0]?.newChat ?? 0 }).workspace;
		assert.equal(inBox(back), "Slow water ");
		assert.equal(inBox(run(back, typing(""), { kind: "fresh" }).workspace), "", "they are handed over once");
	}
	const sentIt = run(typed, { kind: "say", text: "Slow water " }).workspace;
	assert.equal(cardWords(run(sentIt, { kind: "guided", view: baseFlowStep }).workspace), "");
	assert.equal(inBox(run(sentIt, refusal).workspace), "");
});

test("Guide me's try (issue 817): a try sent from the message box or the card is kept over a quit until its step has come, a clicked choice is not", () => {
	const guiding = twoSteps(started().workspace);
	const typed = run(guiding, { kind: "guideHow", how: "write" }, { kind: "guideTyped", text: "It seeps up" }).workspace;
	for (const writing of [run(guiding, typing("It seeps up"), { kind: "send", question: "It seeps up" }).workspace, run(typed, { kind: "say", text: "It seeps up" }).workspace]) {
		const words = (now: Workspace): string => (guidesKept(now)[0]?.words ?? []).filter((each) => each !== "").join("\n");
		assert.equal(words(writing), "It seeps up");
		assert.equal(words(run(writing, typing("Or rain")).workspace), "It seeps up\nOr rain");
		assert.equal(words(run(writing, { kind: "guided", view: baseFlowStep }).workspace), "");
	}
	assert.deepEqual(guidesKept(run(guiding, clicked(choiceAt(guiding, 0))).workspace)[0]?.words, ["", ""]);
});

test("Guide me's try (issue 817): when a guide starts over the class's unsent words the empty box says they are kept, until the first step is answered, and says nothing when there are none", () => {
	const placeholder = (now: Workspace): unknown => only(nodes(view(now), (each) => each.attrs["name"] === "question")).attrs["placeholder"];
	const kept = "Your unsent words are kept";
	const starting = run(inHydrology, typing("What is runoff?"), { kind: "guideStart", question: "What is base flow?" }).workspace;
	assert.equal(placeholder(starting), kept);
	const first = run(starting, { kind: "guided", view: baseFlowStep }).workspace;
	assert.equal(placeholder(first), kept);
	assert.equal(placeholder(run(first, clicked(choiceAt(first, 0)), { kind: "guided", view: nextStep }).workspace), "Type your try, or pick above");
	assert.notEqual(placeholder(run(first, { kind: "stopGuide" }).workspace), kept);
	const without = started().workspace;
	assert.notEqual(placeholder(without), kept);
	assert.equal(placeholder(run(without, { kind: "guided", view: baseFlowStep }).workspace), "Type your try, or pick above");
	const free = run(without, { kind: "guided", view: baseFlowStep }, { kind: "guideHow", how: "write" }).workspace;
	assert.equal(placeholder(free), "Type your try", "with Free response there is nothing to pick");
	assert.equal(placeholder(run(free, { kind: "guideHow", how: "choose" }).workspace), "Type your try, or pick above");
});

test("screen reader: that the class's unsent words are kept is said once, as a guide starts over them, and not when there are none or the chat is opened again", () => {
	const starts: Message = { kind: "guideStart", question: "What is base flow?" };
	const starting = run(inHydrology, typing("What is runoff?"), starts).workspace;
	const kept = (now: Workspace): string[] => said(now).filter((words) => words.includes("unsent"));
	assert.deepEqual(kept(starting), ["Your unsent words are kept."]);
	assert.equal(run(starting, { kind: "late" }).workspace.announcement, starting.announcement);
	const first = run(starting, { kind: "guided", view: baseFlowStep }).workspace;
	assert.match(first.announcement, /^Hint ready\./);
	assert.deepEqual(kept(first), []);
	const opened = run(starting, toBiology, { kind: "pick", className: given.hydrology }).workspace;
	assert.deepEqual(kept(opened), []);
	assert.equal(run(inHydrology, starts).workspace.announcement, "");
	const failed = run(starting, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.deepEqual(said(failed).filter((words) => words.includes("Claude is busy.")), ["Claude is busy."]);
});

test("Guide me's try (issue 817): it goes with its chat to another class and back, follows a renamed class, and comes back with Undo of a delete, while the class's own words stay", () => {
	const guiding = twoSteps(run(inConversation1(), typing("What is runoff?"), { kind: "guideStart", question: "What is base flow?" }).workspace);
	const half = run(guiding, typing("It seeps")).workspace;
	const moved = run(half, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	assert.equal(moved.chosen, given.cellBiology);
	assert.equal(inBox(moved), "It seeps");
	assert.deepEqual(moved.drafts, { [given.hydrology]: "What is runoff?" });
	const back = run(moved, typing("It seeps up"), { kind: "undo" }, { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } }).workspace;
	assert.equal(inBox(back), "It seeps up");
	assert.deepEqual(back.drafts, { [given.hydrology]: "What is runoff?" });

	const renamed = run(half, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.equal(inBox(renamed), "It seeps");
	assert.deepEqual([unsentWords(renamed), guidesKept(renamed)], [{ Rivers: "What is runoff?" }, [{ className: "Rivers", conversation: 1, words: ["", "It seeps"] }]]);

	const target: Target = { kind: "chat", className: given.hydrology, conversation: 1 };
	const deleting = run(half, { kind: "remove", target }).workspace;
	assert.equal(inBox(deleting), "What is runoff?");
	assert.deepEqual(unsentWords(deleting), { [given.hydrology]: "What is runoff?" });
	const opened = run(deleting, { kind: "undo" }, { kind: "chat", className: given.hydrology, conversation: 1 });
	assert.equal(inBox(shownAgain(opened, 1)), "It seeps");
});

test("Guide me kept: what is said about a stopped or failed step stands beside an Undo on offer and does not take its place", () => {
	const guiding = twoSteps(ask(run(listedHydrology, { kind: "mode", mode: "guide" }).workspace, "What is base flow?").workspace);
	const deleted = run(guiding, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	const deleting = newChatFrom(run(deleted, clicked(choiceAt(deleted, 0))).workspace);
	const undo = deleting.toast?.undo;
	assert.ok(undo !== undefined);
	for (const [arrives, said] of [[guideCancelled, /The guide on .* is where it was/], [{ kind: "guided", view: { shown: "problem", message: "Claude is busy." } }, /was not answered/]] satisfies [Message, RegExp][]) {
		const told = run(deleting, arrives).workspace;
		assert.deepEqual(told.toast?.undo, undo);
		assert.match(told.toast.text, said);
	}
});

test("Guide me kept: a guide the files did not cover stays on screen when the next answer saves its new chat", () => {
	const refused = run(started().workspace, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }, { kind: "mode", mode: "answer" }).workspace;
	const saved = run(ask(refused, "What is recharge?").workspace, { kind: "asked", view: given.answered(given.grounded, 9) }).workspace;
	assert.equal(saved.talks[given.hydrology]?.conversation, 9);
	assert.match(texts(guideCard(saved)), /nothing to guide you through/);
});

test("Guide me kept: search says when a question will go to a new chat", () => {
	const typed: Message[] = [{ kind: "search", open: true }, { kind: "typed", query: "What is runoff?" }];
	const row = (now: Workspace): string[] => paletteResults(run(now, ...typed).workspace).map((each) => each.label).filter((label) => label.startsWith("Ask Hydrology"));
	const guiding = twoSteps(started().workspace);
	assert.deepEqual(row(guiding), ["Ask Hydrology in a new chat: \u201cWhat is runoff?\u201d"]);
	assert.deepEqual(row(newChatFrom(guiding)), ["Ask Hydrology: \u201cWhat is runoff?\u201d"]);
});

const waterTheory = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd";
const waterTheoryApart = `\u2067${waterTheory}\u2069`;
const inWaterTheory = run(inHydrology, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: waterTheory } }).workspace;
const toBiology: Message = { kind: "pick", className: given.cellBiology };

test("screen reader: a Stop that is refused is said once, and when those words are taken away again nothing else is said again", () => {
	const deletes: Message = { kind: "remove", target: { kind: "class", name: "Medieval Trade" } };
	const asking = ask(inHydrology, "What is base flow?").workspace;
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }).workspace;
	const checking = run(reviewing(1), { kind: "tab", tab: "review" }, answerCard).workspace;
	const answered: Message = { kind: "asked", view: given.answered({ ...given.grounded, citations: [] }) };
	const checkStopped: Message = { kind: "review", message: { kind: "graded", ticket: checking.review.ticket, view: { shown: "cancelled" } } };
	const trying = run(inHydrology, { kind: "asked", view: given.answered(given.solvedExample, 4) }, { kind: "workOut", reply: 0 }, { kind: "check", reply: 0, answer: "0.2 million" }).workspace;
	const passageId = given.notesPage3.passageId;
	const reviewAdd: Message = { kind: "review", message: { kind: "add", className: given.hydrology, passageId } };
	const toReview = run(inHydrology, { kind: "asked", view: given.answered(given.grounded, 4) }, reviewAdd).workspace;
	const tryStopped: Message = { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "cancelled" } };
	const addStopped: Message = { kind: "review", message: { kind: "added", passageId, view: { shown: "cancelled" } } };
	const works: [Workspace, Message, string, Message, string][] = [
		[trying, { kind: "stopTry", reply: 0 }, "Fathom could not stop checking your answer. Press Stop checking to try again.", tryStopped, "Stopped. Your answer was not checked."],
		[toReview, { kind: "review", message: { kind: "stopAdd", passageId, reply: 0 } }, "Fathom could not stop adding to Review. Press Stop adding to Review to try again.", addStopped, "Stopped. Nothing was added to Review."],
		[asking, { kind: "stopAsk" }, "Fathom could not stop answering. Press Stop to try again.", answered, "Answer ready."],
		[asking, { kind: "stopAsk" }, "Fathom could not stop answering. Press Stop to try again.", cancelled, "Stopped. Your question is back in the message box."],
		[adding, { kind: "stop" }, "Fathom could not stop adding files. Press Stop adding to try again.", { kind: "imported", view: { shown: "problem", message: "The disk is full." } }, ""],
		[checking, { kind: "review", message: { kind: "stopCheck" } }, "Fathom could not stop checking your answer. Press Stop checking to try again.", checkStopped, "Stopped. Your answer was not checked."],
	];
	const refusedOn = (from: Workspace, stop: Message): Workspace => {
		const pressed = run(from, stop);
		return run(pressed.workspace, stopRefused(pressed.requests)).workspace;
	};
	const saysOnce = (now: Workspace, words: string, name: string): void => {
		assert.equal(now.announcement, words, name);
		assert.deepEqual(said(now).filter((each) => /could not stop|Deleted/.test(each)), words.includes("could not stop") ? [words] : [], name);
	};
	for (const [work, stop, words, ends, end] of works) {
		for (const from of [work, run(work, deletes, { kind: "attend", on: true }).workspace]) {
			const name = `${words} ${from === work ? "alone" : "beside an Undo"}, then ${ends.kind}`;
			const refused = refusedOn(from, stop);
			saysOnce(refused, words, name);
			saysOnce(run(refused, { kind: "attend", on: false }).workspace, words, `${name}, the pointer leaves`);
			const again = run(refused, stop).workspace;
			saysOnce(again, stop.kind === "stop" ? "Stopping." : "", `${name}, pressed again`);
			saysOnce(refusedOn(refused, stop), words, `${name}, refused again`);
			saysOnce(run(refused, ends).workspace, end, `${name}, ended`);
			saysOnce(run(again, ends).workspace, end, `${name}, pressed again and ended`);
			assert.equal(run(refused, ends).workspace.toast?.undo, from.toast?.undo);
		}
	}
	for (const [work, ends, again] of [[trying, tryStopped, { kind: "check", reply: 0, answer: "0.2 million" }], [toReview, addStopped, reviewAdd]] as const) {
		const stopped = run(work, deletes, ends).workspace;
		assert.match(stopped.toast?.text ?? "", /^Deleted .*Stopped\. /);
		saysOnce(run(stopped, again).workspace, again.kind === "check" ? "Checking your answer. You can stop it." : "", `${again.kind} takes the words of the last stop away, and the delete beside them is not said again`);
	}
	const deletesFile: Message = { kind: "remove", target: { kind: "file", className: given.cellBiology, id: "d-1", filename: "notes.pdf" } };
	const twoExamples = run(inHydrology, { kind: "asked", view: given.answered(given.solvedExample, 4) }, { kind: "asked", view: given.answered(given.solvedExample, 4) }, deletesFile).workspace;
	const endsCheck = (reply: number): Message => ({ kind: "checked", className: given.hydrology, conversation: 4, reply, view: { shown: "cancelled" } });
	const endsAdd = (each: string): Message => ({ kind: "review", message: { kind: "added", passageId: each, view: { shown: "cancelled" } } });
	const pairs: [Message[], Message, Message, string][] = [
		[[0, 1].flatMap((reply): Message[] => [{ kind: "workOut", reply }, { kind: "check", reply, answer: "0.2 million" }, { kind: "stopTry", reply }]), endsCheck(0), endsCheck(1), "Stopped. Your answer was not checked."],
		[["p-1", "p-2"].flatMap((each, reply): Message[] => [{ kind: "review", message: { kind: "add", className: given.hydrology, passageId: each } }, { kind: "review", message: { kind: "stopAdd", passageId: each, reply } }]), endsAdd("p-1"), endsAdd("p-2"), "Stopped. Nothing was added to Review."],
	];
	for (const [starts, first, second, words] of pairs) {
		const started = run(twoExamples, ...starts);
		assert.equal(started.requests.filter((each) => each.call === "stopCheckAnswer" || each.call === "stopAddReview").length, 2);
		const one = run(started.workspace, first).workspace;
		const two = run(one, second).workspace;
		assert.ok(two.toast?.undo !== undefined, "the Undo is still on offer");
		assert.equal(one.announcement, words);
		assert.notEqual(two.announcement, one.announcement, "the same words are a change, so they are said again");
		assert.equal(two.announcement.trim(), words);
	}
	const both = refusedOn(run(checking, { kind: "tab", tab: "ask" }, { kind: "send", question: "What is base flow?" }, deletes).workspace, { kind: "stopAsk" });
	const thenCheck = run(both, checkStopped).workspace;
	assert.equal(thenCheck.announcement, "Stopped. Your answer in Hydrology was not checked.");
	saysOnce(run(thenCheck, answered).workspace, "Answer ready.", "a check stopped after the refusal is said again when the refusal goes");
	const thenOther = run(refusedOn(run(asking, deletes).workspace, { kind: "stopAsk" }), { kind: "questionProblem", action: "clear" }).workspace;
	assert.equal(run(thenOther, answered).workspace.announcement, "Answer ready.", "the refusal is said again as it goes, after another notice came beside it");
});

test("screen reader: what Undo brings back is said, and a file whose class is still deleted is not said to be back", () => {
	const chat = { kind: "chat", className: given.cellBiology, conversation: 9 } as const;
	const undone = (...messages: Message[]): string => run(inHydrology, ...messages).workspace.announcement;
	assert.equal(undone({ kind: "remove", target: { kind: "class", name: "Medieval Trade" } }, { kind: "undo" }), "Medieval Trade is back.");
	assert.match(undone({ kind: "remove", target: chat }, { kind: "undo" }), /^(?:This chat|\u201c.+\u201d) is back\.$/);
	const file: Message = { kind: "remove", target: { kind: "file", className: given.hydrology, id: notesId, filename: "watershed-notes.pdf" } };
	const both = run(inHydrology, file, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	const fileFirst = run(both, { kind: "undo", ...(both.earlier[0] === undefined ? {} : { id: both.earlier[0].id }) }).workspace;
	assert.equal(fileFirst.announcement, "watershed-notes.pdf comes back with it.");
	assert.equal(said(fileFirst).filter((words) => words.includes("watershed-notes.pdf comes back with it.")).length, 1);
	assert.equal(run(inHydrology, { kind: "undo" }).workspace.announcement, "", "with nothing to undo");
	const back: Message = { kind: "moved", from: "Medieval Trade", number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } };
	assert.deepEqual(said(run(inHydrology, back).workspace).filter((words) => words.includes("back")), ["Moved this chat back to Hydrology"], "a move that is undone has a notice, which is said once");
});

test("screen reader: a quote that is copied is said once, each time it is copied, and an answer that is copied is still said once", () => {
	const reading = readingPictured().workspace;
	const copied = run(reading, { kind: "copied", reply: -1, ok: true }).workspace;
	assert.deepEqual(said(copied).filter((words) => /cop/i.test(words)), ["Copied"]);
	assert.equal(spoken(copied), "Copied");
	const later = run(copied, { kind: "uncopy" }).workspace;
	assert.equal(spoken(later), spoken(copied));
	assert.equal(spoken(run(later, { kind: "copied", reply: -1, ok: true }).workspace), "Copied\u00a0", "the same words again");
	const failed = run(reading, { kind: "copied", reply: -1, ok: false }).workspace;
	assert.deepEqual(said(failed).filter((words) => /cop/i.test(words)), ["Fathom could not copy to the clipboard."]);
	assert.deepEqual(said(run(reading, { kind: "copied", reply: 0, ok: true }).workspace).filter((words) => /cop/i.test(words)), ["Copied"], "an answer says it beside its own button");
});

test("screen reader: that Search looks through the questions and that it finds nothing are each said once, not at each letter, and again only after it found something", () => {
	const typed = (now: Workspace, query: string): Workspace => run(now, { kind: "typed", query }).workspace;
	const line = (now: Workspace): Node => only(nodes(only(withClass(view(now), "palette")), (each) => each.attrs["aria-live"] === "polite"));
	const open = run(opening, { kind: "classes", view: { shown: "classes", classes: [] } }, { kind: "search", open: true }).workspace;
	assert.equal(texts(line(open)), "", "the line is there before it has words");
	const looking = typed(open, "zz");
	assert.equal(texts(line(looking)), "Looking through your questions\u2026");
	assert.deepEqual(line(typed(looking, "zzz")), line(looking), "nor is that said at each letter");
	const none = run(looking, saved()).workspace;
	assert.equal(texts(line(none)), "Nothing matches");
	assert.deepEqual(said(none).filter((words) => words.includes("Nothing matches")), [], "nor is it said in another line");
	assert.equal(only(withClass(only(withClass(view(none), "palette")), "none")).attrs["aria-hidden"], "true", "nor read a second time in the list");
	assert.deepEqual(line(typed(none, "zzz")), line(none), "one more letter changes nothing in the line");
	const cleared = typed(none, "");
	assert.equal(texts(line(cleared)), "");
	assert.equal(texts(line(typed(cleared, "zz"))), "Nothing matches");
});

test("screen reader: that the library is being opened is said once at launch", () => {
	assert.deepEqual(said(opening).filter((words) => words.includes("Opening your library")), ["Opening your library\u2026"]);
});

test("screen reader: the line holds a right-to-left name whole, with no marks around it", () => {
	const whole = (now: Workspace): Node["children"] => only(nodes(view(now), (each) => each.key === "announcement")).children;
	const asking = ask(inWaterTheory, "What is base flow?").workspace;
	const away = run(asking, toBiology).workspace;
	assert.deepEqual(whole(run(away, { kind: "stopAsk" }, cancelled).workspace), [`Stopped. Your question is back in the message box in ${waterTheory}.`]);
	assert.deepEqual(whole(run(away, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace), [`Your question in ${waterTheory} was not answered. Go back to it to try again.`]);
	const pressed = run(away, { kind: "stopAsk" });
	const refused = run(pressed.workspace, stopRefused(pressed.requests)).workspace;
	assert.deepEqual(whole(refused), [`Fathom could not stop answering in ${waterTheory}. Press Stop to try again.`]);
	assert.equal(run(refused, { kind: "stopAsk" }).workspace.announcement, "", "those words go from the line too");
	const deleted = run(inWaterTheory, { kind: "home" }, { kind: "remove", target: { kind: "class", name: waterTheory } }, { kind: "undo" }).workspace;
	assert.deepEqual(whole(deleted), [`${waterTheory} is back.`]);
	const asks = run(inWaterTheory, { kind: "renamed-class", name: waterTheory, view: { shown: "renamed", name: `${waterTheory}?` } }, { kind: "home" }, { kind: "remove", target: { kind: "class", name: `${waterTheory}?` } }).workspace;
	assert.deepEqual(whole(asks), [`Deleted ${waterTheory}? Undo is available.`], "a name that ends its own sentence gets no full stop");
});

test("a Hebrew class is kept apart in the words about work in another class: what is still being written, its Stop, and what Stop or its refusal says", () => {
	const said = (now: Workspace): string | undefined => now.toast?.text;
	const line = (now: Workspace): Node["children"] | undefined => withClass(view(now), "still-answering")[0]?.children.flatMap((each) => (typeof each === "object" && each.tag === "span" ? each.children : []));
	const name: Node = { tag: "bdi", attrs: { dir: "rtl" }, children: [waterTheory] };
	const question = "What is base flow?";
	const guide = run(inWaterTheory, { kind: "mode", mode: "guide" }).workspace;
	const [asking, firstStep] = [ask(inWaterTheory, question).workspace, ask(guide, question).workspace];
	const nextOne = run(twoSteps(firstStep), { kind: "say", text: "Base flow" }).workspace;
	const practising = run(afterAnswers(given.solvedExample), { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: waterTheory } }, { kind: "practice", reply: 0 }).workspace;

	assert.deepEqual(line(run(asking, toBiology).workspace), ["Still answering your question in ", name, "."]);
	assert.deepEqual(line(run(practising, toBiology).workspace), ["Still writing your practice problem in ", name, "."]);
	assert.deepEqual(line(run(firstStep, toBiology).workspace), ["Still writing the next step of your guide in ", name, "."]);
	assert.equal(stopButton(run(asking, toBiology).workspace).attrs["data-tip"], `Stop answering in ${waterTheoryApart}`);

	const pressed = run(asking, toBiology, { kind: "stopAsk" });
	const refused = run(pressed.workspace, stopRefused(pressed.requests)).workspace;
	assert.equal(said(refused), `Fathom could not stop answering in ${waterTheoryApart}. Press Stop to try again.`);
	assert.deepEqual(toastWords(run(refused, { kind: "stopAsk" }).workspace), [], "and those words still go when Stop is pressed again");
	assert.equal(said(run(pressed.workspace, cancelled).workspace), `Stopped. Your question is back in the message box in ${waterTheoryApart}.`);
	const guideFromBiology = run(firstStep, toBiology, { kind: "mode", mode: "answer" }, { kind: "stopAsk" }, guideCancelled).workspace;
	assert.equal(said(guideFromBiology), `Stopped. Your question is kept in ${waterTheoryApart}.`);
	for (const leave of [toBiology, { kind: "tab", tab: "files" }] satisfies Message[]) {
		assert.equal(said(run(nextOne, leave, { kind: "stopAsk" }, guideCancelled).workspace), `Stopped. The guide in ${waterTheoryApart} is where it was.`);
	}
});

test("a Hebrew question, class, chat or file is kept apart in the notices about a guide, a move, a quit and a delete undone, and in Search's way back to a guide", () => {
	const said = (now: Workspace): string | undefined => now.toast?.text;
	const question = "\u05de\u05d4\u05d9 \u05d6\u05e8\u05d9\u05de\u05ea \u05d1\u05e1\u05d9\u05e1?";
	const questionApart = `\u2067${question}\u2069`;
	const guiding = twoSteps(ask(run(inWaterTheory, { kind: "mode", mode: "guide" }).workspace, question).workspace);
	const away = run(guiding, { kind: "say", text: "Base flow" }, { kind: "fresh", className: waterTheory }).workspace;
	assert.equal(said(run(away, { kind: "stopAsk" }, guideCancelled).workspace), `Stopped. The guide on \u201c${questionApart}\u201d is where it was.`);
	assert.equal(paletteResults(searching(run(guiding, { kind: "home" }).workspace, "guide me"))[0]?.label, `Go back to Guide me: \u201c${questionApart}\u201d`);
	assert.equal(paletteResults(searching(guiding, question)).find((each) => each.message.kind === "askIn")?.label, `Ask ${waterTheoryApart} in a new chat: \u201c${questionApart}\u201d`);

	const library = run(inWaterTheory, toBiology).workspace;
	assert.equal(said(broughtBack({ ...leftByQuit, className: waterTheory }, library).workspace), `Fathom closed before your question in ${waterTheoryApart} was answered. Go back to it to try again.`);
	const file = "\u05de\u05d9 \u05ea\u05d4\u05d5\u05dd.pdf";
	const left = (files: string[]): string | undefined => said(run(library, { kind: "leftImport", left: { className: waterTheory, files } }).workspace);
	assert.equal(left([file]), `Fathom closed before it added \u201c\u2067${file}\u2069\u201d to ${waterTheoryApart}. See Files in that class.`);
	assert.equal(left([file, "week-6.pdf"]), `Fathom closed before it added 2 files to ${waterTheoryApart}. See Files in that class.`);

	const moved = run(listedHydrology, { kind: "renamed-class", name: given.cellBiology, view: { shown: "renamed", name: waterTheory } }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: waterTheory, conversation: 7 } }).workspace;
	assert.ok(said(moved)?.endsWith(` to ${waterTheoryApart}`), said(moved));

	const conversations = [{ number: 1, title: question, firstQuestion: question, questions: 1, startedAt: "2026-12-14T17:30:00+00:00", lastAskedAt: "2026-12-14T17:30:00+00:00" }];
	const named = listed(inHydrology, given.hydrology, 1, { shown: "conversations", className: given.hydrology, conversations });
	const beside = run(named, { kind: "remove", target: chatIn(given.hydrology, 1) }, { kind: "leftImport", left: { className: given.hydrology, files: ["a.pdf", "b.pdf"] } }).workspace;
	assert.equal(said(beside), `Deleted \u201c${questionApart}\u201d Fathom closed before it added 2 files to Hydrology. See Files in that class.`, "no full stop after a name that ends in a question mark");

	const held = holding(inHydrology, { [given.hydrology]: [{ ...notesNow, filename: file }] });
	const both = run(held, { kind: "remove", target: { kind: "file", className: given.hydrology, id: notesNow.id, filename: file } }, { kind: "remove", target: classTarget(given.hydrology) }).workspace;
	const [first] = noticesOf(both);
	assert.ok(first);
	assert.equal(said(run(both, { kind: "undo", id: first.id }).workspace), `Deleted Hydrology. \u2067${file}\u2069 comes back with it.`);
});

test("rows of a failed, a stopped and a guided chat in Hebrew, a typed answer to an example and the open file's header go their own way, with no invisible marks to copy", () => {
	const question = "\u05de\u05d4\u05d9 infiltration?";
	const failed = run(ask(inWaterTheory, question).workspace, askFailed, { kind: "fresh", className: waterTheory }).workspace;
	const stopped = run(ask(inWaterTheory, question).workspace, { kind: "draft", question: "And recharge?" }, { kind: "stopAsk" }, cancelled).workspace;
	const guided = run(twoSteps(ask(run(inWaterTheory, { kind: "mode", mode: "guide" }).workspace, question).workspace), { kind: "fresh", className: waterTheory }).workspace;
	for (const now of [failed, stopped, guided]) {
		const label = only(withClass(only(withClass(view(now), "draft-row")), "label"));
		assert.deepEqual([label.attrs["dir"], label.children], ["rtl", [question]]);
		assert.doesNotMatch(texts(view(now)), /[\u2066-\u2069]/);
	}
	assert.equal(only(withClass(view(stopped), "question")).attrs["dir"], "auto");

	assert.equal(only(withClass(view(run(afterAnswers(given.solvedExample), { kind: "workOut", reply: 0 }).workspace), "tryi")).attrs["dir"], "auto");
	const { example } = given.solvedExample;
	assert.ok(example);
	const inHebrew = afterAnswers({ ...given.solvedExample, example: { ...example, problem: { text: "\u05d4\u05de\u05d0\u05d2\u05e8 \u05de\u05d0\u05d1\u05d3 storage.", citations: [1] } } });
	assert.equal(only(withClass(only(withClass(view(inHebrew), "worked-problem")), "text")).attrs["dir"], "rtl", "the last line of a worked example's part");
	const reading = run(inWaterTheory, { kind: "open-file", id: notesId }).workspace;
	assert.deepEqual(only(withClass(view(reading), "of-class")).children, ["\u00b7 ", { tag: "bdi", attrs: { dir: "rtl" }, children: [waterTheory] }]);
});

test("search from Home, with a guide put aside: a question for one of several classes waits for a pick, each Ask row and the way back to the guide name their class, a Hebrew one kept apart, and words that find the guide open it with Enter", () => {
	const guiding = twoSteps(ask(run(inWaterTheory, { kind: "mode", mode: "guide" }).workspace, "What is base flow?").workspace);
	const home = run(guiding, { kind: "home" }).workspace;
	const typed = searching(home, "What is base flow?");
	const found = paletteResults(typed);
	assert.deepEqual(found.slice(0, 2).map((each) => each.label), [`Ask ${waterTheoryApart} in a new chat: \u201cWhat is base flow?\u201d`, "Ask Cell Biology: \u201cWhat is base flow?\u201d"]);
	assert.ok(found.some((each) => each.label === "Go back to Guide me: \u201cWhat is base flow?\u201d" && each.hint === waterTheory));
	assert.equal(texts(only(withClass(view(typed), "none"))), "Choose which class to ask.");
	assert.equal(run(typed, { kind: "choose" }).workspace, typed);

	const back = run(searching(home, "guide me"), { kind: "choose" }).workspace;
	assert.deepEqual([back.chosen, back.palette], [waterTheory, undefined]);
	assert.match(texts(guideCard(back)), /Which one lasts through a dry week\?/);

	const answering = searching(run(ask(inWaterTheory, "What is recharge?").workspace, { kind: "home" }).workspace, "What is base flow?");
	assert.equal(texts(only(withClass(view(answering), "none"))), "You can ask this once the current answer is in.");
	const stopped = searching(run(ask(inWaterTheory, "What is recharge?").workspace, { kind: "home" }, { kind: "stopAsk" }, cancelled).workspace, "What is base flow?");
	assert.equal(texts(only(withClass(view(stopped), "none"))), "Choose which class to ask.");
});

test("search from Home with more classes than fit: every class can be asked, the best matches keep a place under them, and Enter still waits for a class", () => {
	const file = filesOf(loaded, given.hydrology)[0];
	assert.ok(file);
	const names = [given.hydrology, ...Array.from({ length: 15 }, (_, at) => `Class ${String(at)}`)];
	const guiding = run(twoSteps(started().workspace), { kind: "home" }).workspace;
	const many = run(guiding, { kind: "classes", view: { shown: "classes", classes: names.map((name, pair) => ({ name, pair, pagesCited: 0, files: [{ ...file, id: `d-${name}`, filename: "base-flow.pdf" }] })) } }).workspace;
	const typed = searching(many, "What is base flow?");
	const kinds = paletteResults(typed).map((each) => each.message.kind);
	assert.deepEqual(kinds.slice(0, 16), names.map(() => "askIn"));
	assert.deepEqual(rows(typed).slice(16), ["Go back to Guide me: \u201cWhat is base flow?\u201d"]);
	assert.equal(texts(only(withClass(view(typed), "none"))), "Choose which class to ask.");
	assert.equal(run(typed, { kind: "choose" }).workspace, typed);
	const files = searching(many, "base-flow.pdf?");
	assert.deepEqual(paletteResults(files).slice(16).map((each) => each.message.kind), ["open-file", "open-file", "open-file"]);
});

test("search: words that end in the Arabic question mark are a question too: asking them comes first, also when a name matches, and a line says why they cannot be asked", () => {
	const name = "\u0627\u0644\u0645\u0627\u0621";
	const typed = searching(run(inHydrology, { kind: "renamed-class", name: given.cellBiology, view: { shown: "renamed", name } }).workspace, `${name}\u061f`);
	assert.deepEqual(paletteResults(typed).slice(0, 2).map((each) => each.message.kind), ["askIn", "pick"], "the question first, and the class it names under it");
	assert.equal(run(typed, { kind: "choose" }).workspace.asking?.question, `${name}\u061f`);

	const waiting = searching(ask(inHydrology, "What is base flow?").workspace, `${name}\u061f`);
	assert.equal(texts(only(withClass(view(waiting), "none"))), "You can ask this once the current answer is in.");
	assert.equal(run(waiting, { kind: "choose" }).workspace, waiting);
});

const activeRow = (now: Workspace): string | undefined => {
	const palette = only(withClass(view(now), "palette"));
	const active = only(nodes(palette, (each) => each.attrs["name"] === "query")).attrs["aria-activedescendant"];
	const chosen = nodes(palette, (each) => each.attrs["aria-selected"] === "true");
	assert.deepEqual(chosen.map((each) => each.attrs["id"]), active === undefined ? [] : [active], "the screen reader's row is the one that looks selected");
	return chosen[0] === undefined ? undefined : texts(only(withClass(chosen[0], "label")));
};

test("search: a row picked with the arrows stays picked when an answer arrives and the Ask rows come in above it, and Enter opens it and asks nothing", () => {
	const waiting = searching(run(ask(inHydrology, "What is base flow?").workspace, { kind: "home" }).workspace, "pdf?");
	const onFile = run(waiting, { kind: "move", step: 1 }).workspace;
	const file = activeRow(onFile);
	assert.match(file ?? "", /\.pdf$/);
	const arrived = run(onFile, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.equal(paletteResults(arrived)[0]?.message.kind, "askIn");
	assert.equal(activeRow(arrived), file);
	const entered = run(arrived, { kind: "choose" });
	assert.equal(entered.requests.some((each) => each.call === "ask"), false);
	assert.deepEqual([entered.workspace.tab, entered.workspace.viewing?.file], ["files", file]);
});

test("search: a row picked with the arrows stays picked when a class's chats load above or below it, and the arrows go on from there", () => {
	const typed = run(searching(inHydrology, "flow"), { kind: "move", step: 1 }).workspace;
	const picked = activeRow(typed);
	assert.ok(picked !== undefined);
	const loadedChats = listed(typed, given.hydrology, 1, given.hydrologyConversations);
	const labels = paletteResults(loadedChats).map((each) => each.label);
	assert.ok(labels.length > paletteResults(typed).length);
	assert.equal(activeRow(loadedChats), picked);
	assert.equal(activeRow(run(loadedChats, { kind: "move", step: -1 }).workspace), labels.at(labels.indexOf(picked) - 1));
});

test("search: when the picked row is gone nothing is selected and Enter waits, until an arrow picks another", () => {
	const typed = run(searching(loaded, "pdf"), { kind: "move", step: 1 }).workspace;
	const picked = activeRow(typed);
	assert.ok(picked !== undefined);
	const listedNow = given.library.shown === "classes" ? given.library.classes : [];
	const without = run(typed, { kind: "classes", view: { shown: "classes", classes: listedNow.map((each) => ({ ...each, files: each.files.filter((file) => file.filename !== picked) })) } }).workspace;
	assert.ok(paletteResults(without).length > 0);
	assert.equal(activeRow(without), undefined);
	assert.equal(run(without, { kind: "choose" }).workspace, without);
	assert.equal(activeRow(run(without, { kind: "move", step: 1 }).workspace), paletteResults(without)[0]?.label);
});

test("search: two rows that open the same chat, its guide's and its own, are picked one after the other", () => {
	const question = given.hydrologyConversations.shown === "conversations" ? (given.hydrologyConversations.conversations[0]?.firstQuestion ?? "") : "";
	const inChat = run(inConversation1(), { kind: "mode", mode: "guide" }).workspace;
	const guided = run(twoSteps(ask(inChat, question).workspace), { kind: "home" }).workspace;
	const typed = searching(guided, question.replace("?", ""));
	const labels = paletteResults(typed).map((each) => each.label);
	const both = paletteResults(typed).filter((each) => each.message.kind === "chat" && each.message.conversation === 1);
	assert.equal(both.length, 2);
	let now = typed;
	for (const label of labels.slice(1)) {
		now = run(now, { kind: "move", step: 1 }).workspace;
		assert.equal(activeRow(now), label);
	}
});

const notedWaiting = (requests: Request[]): Request[] => requests.filter((each) => each.call === "noteWaiting");
const medieval = "Medieval Trade";

test("waiting files and a refused Stop: the files being read go on, the waiting ones stay out and the notice says so, and Stop can be pressed again", () => {
	const adding = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, medieval, "/a/towns.pdf", "/a/ports.pdf").workspace;
	const act = (now: Workspace): Node => only(withClass(view(now), "act"));
	const pressed = run(adding, clicked(act(adding)));
	assert.deepEqual(pressed.requests, [{ call: "noteWaiting", waiting: [] }, { call: "stopImport" }]);
	const back = run(pressed.workspace, stopRefused(pressed.requests)).workspace;
	const words = "Fathom could not stop adding files. The 2 waiting files will not be added. Press Stop adding to try again.";
	assert.deepEqual(toastWords(back), [words]);
	assert.equal(act(back).attrs["disabled"], undefined);
	assert.deepEqual(linesOf(back), ["Adding to Hydrology1 of 1 fileStop"]);
	assert.match(filesTitle(back, medieval), /Stopped\. 0 of 2 files added\.$/);
	const ended = run(back, endOf(given.hydrology, ["/a/one.pdf"]));
	assert.deepEqual([sentImports(ended.requests), toastWords(ended.workspace)], [[], []]);

	const later = dropping(back, medieval, "/a/towns.pdf").workspace;
	const again = run(later, clicked(act(later)));
	assert.deepEqual(sentImports(again.requests), [{ call: "stopImport" }]);
	assert.deepEqual(toastWords(run(again.workspace, stopRefused(again.requests)).workspace), ["Fathom could not stop adding files. The waiting file will not be added. Press Stop adding to try again."], "files of an earlier Stop are counted again");
	const more = dropping(pressed.workspace, medieval, "/a/towns.pdf").workspace;
	const first = run(more, stopRefused(pressed.requests));
	assert.equal(first.workspace.queue.length, 1, "files added after Stop was pressed are not what it stopped");
	assert.equal(sentImports(run(first.workspace, endOf(given.hydrology, ["/a/one.pdf"])).requests).length, 1);
});

test("waiting files and a quit: Fathom is told what waits as it changes, before the next files are sent, and nothing while no file waits", () => {
	const first = dropping(loaded, given.hydrology, "/a/one.pdf");
	assert.deepEqual(notedWaiting(first.requests), []);
	const second = dropping(first.workspace, medieval, "/a/towns.pdf");
	const third = dropping(second.workspace, given.hydrology, "/a/two.pdf");
	const towns = { className: medieval, paths: ["/a/towns.pdf"] };
	const two = { className: given.hydrology, paths: ["/a/two.pdf"] };
	assert.deepEqual([second, third].map((each) => notedWaiting(each.requests)), [[{ call: "noteWaiting", waiting: [towns] }], [{ call: "noteWaiting", waiting: [towns, two] }]]);
	const renamed = run(third.workspace, { kind: "renamed-class", name: medieval, view: { shown: "renamed", name: "Trade" } });
	assert.deepEqual(notedWaiting(renamed.requests), [{ call: "noteWaiting", waiting: [{ ...towns, className: "Trade" }, two] }]);
	assert.deepEqual(notedWaiting(run(third.workspace, finishedStep(1, "/a/one.pdf")).requests), []);
	const next = run(third.workspace, endOf(given.hydrology, ["/a/one.pdf"])).requests.map((each) => each.call);
	assert.ok(next.includes("noteWaiting") && next.indexOf("noteWaiting") < next.indexOf("importFiles"), next.join(", "));
	assert.deepEqual(notedWaiting(run(third.workspace, endOf(given.hydrology, ["/a/one.pdf"])).requests), [{ call: "noteWaiting", waiting: [towns, two] }], "files whose turn comes were off the note before they were being added");
});

test("files dropped while their class is being renamed are noted and added under the new name, so nothing stays noted under the old one", () => {
	const renaming = run(inHydrology, { kind: "rename-start", target: classTarget(given.hydrology) }, { kind: "rename", name: "Rivers" });
	assert.ok(renaming.requests.some((each) => each.call === "renameClass"));
	const waits = run(renaming.workspace, { kind: "drop", paths: ["/a/one.pdf"] });
	assert.deepEqual(waits.requests, [{ call: "noteWaiting", waiting: [{ className: given.hydrology, paths: ["/a/one.pdf"] }] }]);
	const landed = run(waits.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).requests;
	assert.deepEqual(notedWaiting(landed), [{ call: "noteWaiting", waiting: [{ className: "Rivers", paths: ["/a/one.pdf"] }] }]);
	assert.deepEqual(landed.flatMap((each) => (each.call === "importFiles" ? [each.className] : [])), ["Rivers"]);
});

test("quit while files waited: the next start names them all once, and each class lists its own and says why", () => {
	const left = { className: given.hydrology, files: ["week-6.pdf"], waiting: [{ className: medieval, files: ["towns.pdf", "ports.pdf"] }] };
	const back = run(loaded, { kind: "leftImport", left }).workspace;
	assert.deepEqual(toastWords(back), [`Fathom closed before it added 3 files to Hydrology and ${medieval}. See Files in each class.`]);
	assert.deepEqual(withClass(filesPage(back, medieval), "failed").map(texts), ["towns.pdf", "ports.pdf"].map((name) => `PDF${name}Not added: Fathom closed before this file was finished. Add it again.`));
	assert.equal(withClass(filesPage(back, given.hydrology), "failed").length, 1);
	assert.match(filesTitle(back, medieval), /Stopped\. 0 of 2 files added\.$/);
	const same = run(loaded, { kind: "leftImport", left: { ...left, waiting: [{ className: given.hydrology, files: ["week-7.pdf"] }] } }).workspace;
	assert.deepEqual(toastWords(same), ["Fathom closed before it added 2 files to Hydrology. See Files in that class."]);
	assert.equal(withClass(filesPage(same, given.hydrology), "failed").length, 2);
	const many = run(loaded, { kind: "leftImport", left: { ...left, waiting: [...left.waiting, { className: given.cellBiology, files: ["cells.pdf"] }] } }).workspace;
	assert.deepEqual(toastWords(many), ["Fathom closed before it added 4 files to Hydrology and other classes. See Files in each class."]);
	const onlyThere = run(loaded, { kind: "leftImport", left: { ...left, className: "Gone" } }).workspace;
	assert.deepEqual(toastWords(onlyThere), [`Fathom closed before it added 2 files to ${medieval}. See Files in that class.`]);
});

const isAScan = "scan.pdf has no text Fathom can search; it is probably a scan.";
const isLocked = "locked.pdf is password-protected. Open it, save a copy without the password, and add that.";
const refusedRow = (batch: number, file: string, message: string): Message => ({ kind: "progress", progress: { batch, step: "finished", file, imported: false, message, length: null } });
const refusedNotes = (requests: Request[]): RefusedFiles[][] => requests.flatMap((each) => (each.call === "noteRefused" ? [each.refused] : []));
const rowsNotAdded = (now: Workspace, className: string): string[] => withClass(filesPage(now, className), "failed").map(texts);

test("refused files are noted with their reasons as they come, by name alone, for every class, and again when one is taken off, added or stopped", () => {
	const first = dropping(loaded, given.hydrology, "/a/one.pdf", "/a/scan.pdf");
	assert.deepEqual(refusedNotes(first.requests), []);
	const one = run(first.workspace, finishedStep(1, "/a/one.pdf"));
	assert.deepEqual(refusedNotes(one.requests), [], "a file that went in was noted");
	const scan = run(one.workspace, refusedRow(1, "/a/scan.pdf", isAScan));
	const inHydrologyNoted = { className: given.hydrology, files: [{ file: "scan.pdf", message: isAScan }] };
	assert.deepEqual(refusedNotes(scan.requests), [[inHydrologyNoted]]);
	const second = dropping(run(scan.workspace, endOf(given.hydrology, ["/a/one.pdf"])).workspace, medieval, "/b/locked.pdf");
	assert.deepEqual(refusedNotes(second.requests), []);
	const both = run(second.workspace, refusedRow(2, "/b/locked.pdf", isLocked));
	const inMedieval = { className: medieval, files: [{ file: "locked.pdf", message: isLocked }] };
	assert.deepEqual(refusedNotes(both.requests), [[inHydrologyNoted, inMedieval]]);
	const ended = run(both.workspace, endOf(medieval, [])).workspace;
	const renamed = run(ended, { kind: "renamed-class", name: medieval, view: { shown: "renamed", name: "Trade" } });
	assert.deepEqual(refusedNotes(renamed.requests), [[inHydrologyNoted, { ...inMedieval, className: "Trade" }]]);
	const off = run(renamed.workspace, { kind: "pick", className: "Trade" }, { kind: "off-list", batch: 2, file: "/b/locked.pdf" });
	assert.deepEqual(refusedNotes(off.requests), [[inHydrologyNoted]]);

	const again = dropping(off.workspace, given.hydrology, "/a/scan.pdf");
	assert.deepEqual(refusedNotes(again.requests), [[]]);
	const stop = run(again.workspace, { kind: "stop" }, { kind: "imported", view: { shown: "done", className: given.hydrology, stopped: true, files: [{ file: "/a/scan.pdf", imported: false, message: "" }] } });
	assert.deepEqual(refusedNotes(stop.requests), [[inHydrologyNoted]], "a refused file that was being added again when it was stopped is neither listed nor in the class");
	assert.equal(rowsNotAdded(stop.workspace, given.hydrology).length, 1);
	const added = run(again.workspace, finishedStep(3, "/a/scan.pdf"), endOf(given.hydrology, ["/a/scan.pdf"]));
	assert.deepEqual([refusedNotes(added.requests), rowsNotAdded(added.workspace, given.hydrology)], [[], []]);
});

test("refused files are back under Files at the next start, each in its class with its reason, without a notice or a count, until each is taken off or added", () => {
	const refused = [{ className: given.hydrology, files: [{ file: "scan.pdf", message: isAScan }, { file: "locked.pdf", message: isLocked }] }, { className: medieval, files: [{ file: "scan.pdf", message: isAScan }] }, { className: "Gone", files: [{ file: "old.pdf", message: isAScan }] }];
	const back = run(loaded, { kind: "leftImport", left: { className: "", files: [], refused } });
	assert.deepEqual(rowsNotAdded(back.workspace, given.hydrology), [`PDFscan.pdf${isAScan}`, `PDFlocked.pdf${isLocked}`]);
	assert.deepEqual(rowsNotAdded(back.workspace, medieval), [`PDFscan.pdf${isAScan}`]);
	assert.deepEqual(toastWords(back.workspace), []);
	assert.doesNotMatch(filesTitle(back.workspace, given.hydrology), /added/);
	assert.deepEqual(refusedNotes(back.requests), [refused.slice(0, 2)]);

	const off = run(back.workspace, { kind: "pick", className: given.hydrology }, { kind: "off-list", batch: 0, file: "scan.pdf" });
	assert.deepEqual(rowsNotAdded(off.workspace, given.hydrology), [`PDFlocked.pdf${isLocked}`]);
	assert.equal(rowsNotAdded(off.workspace, medieval).length, 1, "a file of the same name in another class went off too");
	assert.deepEqual(refusedNotes(off.requests), [[{ className: given.hydrology, files: [{ file: "locked.pdf", message: isLocked }] }, { className: medieval, files: [{ file: "scan.pdf", message: isAScan }] }]]);

	const renamed = run(off.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	const adding = dropping(renamed, "Rivers", "/new/locked.pdf").workspace;
	const refusedAgain = run(adding, refusedRow(1, "/new/locked.pdf", isLocked)).workspace;
	assert.equal(rowsNotAdded(refusedAgain, "Rivers").length, 1, "refused again, it is listed twice");
	const added = run(adding, finishedStep(1, "/new/locked.pdf"), endOf("Rivers", ["/new/locked.pdf"])).workspace;
	assert.deepEqual(rowsNotAdded(added, "Rivers"), []);
	assert.match(filesTitle(added, "Rivers"), /\u00b7 1 of 1 file added\.$/);
	assert.equal(rowsNotAdded(added, medieval).length, 1);
});

test("refused files and files a quit left out stand in one list, only those of this quit are told, and one press takes one of a name off", () => {
	const left = { className: given.hydrology, files: ["scan.pdf", "new.pdf"], refused: [{ className: given.hydrology, files: [{ file: "scan.pdf", message: isAScan }] }] };
	const back = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "leftImport", left });
	assert.deepEqual(toastWords(back.workspace), ["Fathom closed before it added 2 files to Hydrology. See Files in that class."]);
	const names = (now: Workspace): string[] => withClass(filesPage(now, given.hydrology), "failed").flatMap((row) => withClass(row, "name")).map(texts);
	assert.deepEqual(names(back.workspace), ["scan.pdf", "scan.pdf", "new.pdf"]);
	const once = run(back.workspace, { kind: "off-list", batch: 0, file: "scan.pdf" });
	assert.deepEqual(names(once.workspace), ["scan.pdf", "new.pdf"]);
	const noted = refusedNotes(once.requests).at(-1) ?? [];
	assert.deepEqual(noted.map(({ files }) => files.map(({ file }) => file)), [["scan.pdf", "new.pdf"]], "a file a quit left out would be named at one start only");
	const next = run(loaded, { kind: "leftImport", left: { className: "", files: [], refused: noted } }).workspace;
	assert.deepEqual([names(next), toastWords(next)], [["scan.pdf", "new.pdf"], []]);
});

test("a class with refused files that is deleted takes them along once the library has deleted it, and has them again after Undo or when it could not be deleted", () => {
	const back = run(loaded, { kind: "leftImport", left: { className: "", files: [], refused: [{ className: medieval, files: [{ file: "scan.pdf", message: isAScan }] }] } }).workspace;
	const removing = run(back, { kind: "remove", target: classTarget(medieval) });
	assert.deepEqual(refusedNotes(removing.requests), []);
	assert.equal(rowsNotAdded(run(removing.workspace, { kind: "undo" }).workspace, medieval).length, 1);
	const id = removing.workspace.pending[0]?.id ?? assert.fail("the delete is not held");
	const sent = run(removing.workspace, { kind: "expired", id });
	assert.deepEqual(refusedNotes(sent.requests), []);
	const failed = run(sent.workspace, { kind: "removed", id, view: { shown: "problem", message: "The disk is full." } });
	assert.deepEqual([refusedNotes(failed.requests), rowsNotAdded(failed.workspace, medieval).length], [[], 1]);
	assert.deepEqual(refusedNotes(run(sent.workspace, { kind: "removed", id, view: { shown: "done" } }).requests), [[]]);
});

test("files dropped while an answer or a guide's step is written wait their turn without touching it, and each of the two Stops names and stops its own work", () => {
	const reading = dropping(loaded, medieval, "/a/towns.pdf").workspace;
	const inClass = pick(reading, given.hydrology).workspace;
	const asking = ask(inClass, "What is base flow?").workspace;
	const guided = run(twoSteps(ask(run(inClass, { kind: "mode", mode: "guide" }).workspace, "What is base flow?").workspace), { kind: "say", text: "Base flow" }).workspace;
	for (const [from, does] of [[asking, "answering"], [guided, "writing"]] as const) {
		const dropped = run(from, { kind: "drop", paths: ["/a/new.pdf"] });
		assert.deepEqual(dropped.requests.map((each) => each.call), ["noteWaiting"], does);
		assert.equal(dropped.workspace.asking, from.asking);
		assert.deepEqual(dropped.workspace.guides, from.guides);
		const back = run(dropped.workspace, { kind: "tab", tab: "ask" }).workspace;
		const line = only(withClass(view(back), "act"));
		assert.deepEqual([stopButton(back).attrs["aria-label"], line.attrs["aria-label"]], [`Stop ${does}`, "Stop adding files to Medieval Trade, and 1 waiting file"]);
		const answerStopped = run(back, clicked(stopButton(back)));
		assert.deepEqual(answerStopped.requests.filter((each) => each.call !== "noteWaiting"), [{ call: "stopAsk" }]);
		assert.equal(only(withClass(view(answerStopped.workspace), "act")).attrs["disabled"], undefined);
		assert.equal(answerStopped.workspace.queue.length, 1);
		const filesStopped = run(back, clicked(line));
		assert.deepEqual(sentImports(filesStopped.requests), [{ call: "stopImport" }]);
		assert.equal(stopButton(filesStopped.workspace).attrs["disabled"], undefined);
		assert.equal(filesStopped.workspace.asking, back.asking);
		const both = run(answerStopped.workspace, clicked(line));
		const refused = run(both.workspace, stopRefused(answerStopped.requests), stopRefused(both.requests)).workspace;
		assert.equal(stopButton(refused).attrs["disabled"], undefined);
		assert.equal(only(withClass(view(refused), "act")).attrs["disabled"], undefined);
	}
});

test("files waiting for a class that is deleted beside another Undo keep both, and one whose chat is being moved out waits for that move", () => {
	const waiting = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, medieval, "/a/towns.pdf").workspace;
	const file = { kind: "file", className: medieval, id: "d-ports", filename: "ports.pdf" } as const;
	const both = run(waiting, { kind: "remove", target: file }, { kind: "remove", target: { kind: "class", name: medieval } }).workspace;
	assert.deepEqual(noticesOf(both).map((each) => each.text), ["Deleted ports.pdf", "Deleted Medieval Trade. Its waiting file will not be added."]);
	assert.deepEqual(withClass(view(both), "toast-undo").map((each) => each.attrs["aria-label"]), ["Undo: Deleted Medieval Trade", "Undo: Deleted ports.pdf"]);
	const free = run(both, endOf(given.hydrology, ["/a/one.pdf"])).workspace;
	assert.equal(free.importing?.className, given.hydrology, "files went to a class that is being deleted");
	const [first, second] = noticesOf(free);
	assert.ok(first && second);
	const classBack = run(free, { kind: "undo", id: second.id });
	assert.deepEqual(sentImports(classBack.requests), [], "a file of the class is still being deleted");
	assert.equal(sentImports(run(classBack.workspace, { kind: "undo", id: first.id }).requests).length, 1);
	assert.deepEqual(toastWords(dropping(free, given.hydrology, "/a/two.pdf", "/a/notes.txt").workspace)[0], "Deleted Medieval Trade. Its waiting file will not be added. Skipped 1 file that is not PDF or PowerPoint.");

	const moving = { ...waiting, changing: [{ moved: 1, from: medieval, to: given.cellBiology }] } as Workspace;
	const held = run(moving, endOf(given.hydrology, ["/a/one.pdf"]));
	assert.deepEqual(sentImports(held.requests), []);
	const problem: Message = { kind: "moved", from: medieval, number: 1, undoing: false, view: { shown: "problem", message: "Busy." } };
	assert.equal(sentImports(run(held.workspace, problem).requests).length, 1);
});

test("Hebrew class and file names are kept apart in the line about files being added, its Stop, what is read aloud and a file dropped twice", () => {
	const file = "\u05de\u05d9 \u05ea\u05d4\u05d5\u05dd.pdf";
	const adding = run(inWaterTheory, { kind: "drop", paths: ["/a/one.pdf"] }, { kind: "drop", paths: [`/a/${file}`] }, toBiology).workspace;
	const line = only(withClass(view(adding), "adding"));
	assert.equal(only(nodes(line, (each) => each.tag === "b")).attrs["dir"], "rtl");
	assert.equal(only(withClass(line, "adding-name")).attrs["title"], `Adding files to ${waterTheoryApart}`);
	assert.equal(only(withClass(line, "act")).attrs["aria-label"], `Stop adding files to ${waterTheoryApart}, and 1 waiting file`);
	const heard = run(inWaterTheory, { kind: "drop", paths: ["/a/one.pdf"] }).workspace;
	assert.equal(heard.announcement, `Adding 1 file to ${waterTheory}.`);
	assert.equal(run(heard, { kind: "drop", paths: [`/a/${file}`] }).workspace.announcement, `1 file waiting to be added to ${waterTheory}.`);
	const page = filesPage(adding, waterTheory);
	assert.equal(only(withClass(only(withClass(page, "queued").filter((each) => texts(each).includes(file))), "file-name")).attrs["dir"], "rtl");
	const twice = dropping(adding, waterTheory, `/a/${file}`);
	assert.deepEqual([twice.requests.filter((each) => each.call !== "hold" && each.call !== "listConversations"), twice.workspace.queue], [[], adding.queue]);
	assert.equal(twice.workspace.toast?.text, `\u201c\u2067${file}\u2069\u201d is already being added.`);
	const removed = run(adding, { kind: "stop" }, endOf(waterTheory, ["/a/one.pdf"]), { kind: "drop", paths: ["/a/cells.pdf"] }, { kind: "pick", className: waterTheory }, { kind: "drop", paths: [`/a/${file}`] }, { kind: "remove", target: classTarget(waterTheory) }).workspace;
	assert.equal(removed.toast?.text, `Deleted ${waterTheoryApart}. Its waiting file will not be added.`);
});

test("what a drop says goes with the next drop that adds files, also from beside an Undo that is not the last notice", () => {
	const deleted = { id: 90, text: "Deleted ports.pdf", undo: { kind: "restore" } } as const;
	const movedOn: Workspace["toast"] = { id: 91, text: "Moved to Cell Biology", undo: { kind: "unmove", conversation: 1, from: medieval, to: given.cellBiology, number: 1, words: undefined }, next: 92 };
	const beside = run({ ...inHydrology, ticket: 92, earlier: [deleted], toast: movedOn }, { kind: "drop", paths: ["/a/notes.txt"] }).workspace;
	assert.deepEqual(noticesOf(beside).map((each) => each.text), ["Deleted ports.pdf. Only PDF and PowerPoint files can be added.", "Moved to Cell Biology"]);
	assert.deepEqual(noticesOf(run(beside, { kind: "drop", paths: ["/a/one.pdf"] }).workspace).map((each) => each.text), ["Deleted ports.pdf", "Moved to Cell Biology"]);
});

const notAdded = (now: Workspace, className: string): string[] => withClass(filesPage(now, className), "failed").map((each) => texts(only(withClass(each, "name"))));

test("a file that was not added has its name kept apart in the reason too", () => {
	const reason = (name: string): Node["children"] => {
		const refused: Message = { kind: "progress", progress: { batch: 1, step: "finished", file: `/a/${name}`, imported: false, message: `could not read PDF ${name}: it ends too soon`, length: null } };
		const now = run(dropping(loaded, given.hydrology, `/a/${name}`).workspace, refused, endOf(given.hydrology, [`/a/${name}`])).workspace;
		return only(withClass(only(withClass(filesPage(now, given.hydrology), "failed")), "muted")).children;
	};
	const turned = "notes\u202e21.pdf";
	assert.deepEqual(reason(turned), ["could not read PDF ", { tag: "bdi", attrs: { dir: "auto" }, children: [turned] }, ": it ends too soon"]);
	assert.deepEqual(reason("$& notes.pdf"), ["could not read PDF $& notes.pdf: it ends too soon"]);
});

test("files not added stay listed when others are added later: in another class, in the same class, and until that file itself is added again, one for each of that name", () => {
	const left = { className: given.hydrology, files: ["week-6.pdf", "notes.pdf"], waiting: [{ className: medieval, files: ["towns.pdf"] }, { className: given.hydrology, files: ["notes.pdf", "week-7.pdf"] }] };
	const back = run(loaded, { kind: "leftImport", left }).workspace;
	const elsewhere = run(dropping(back, given.cellBiology, "/a/cells.pdf").workspace, finishedStep(1, "/a/cells.pdf"), endOf(given.cellBiology, ["/a/cells.pdf"])).workspace;
	assert.deepEqual([notAdded(elsewhere, given.hydrology), notAdded(elsewhere, medieval)], [["week-6.pdf", "notes.pdf", "notes.pdf", "week-7.pdf"], ["towns.pdf"]]);
	assert.match(filesTitle(elsewhere, given.hydrology), /Stopped\. 0 of 4 files added\.$/);
	const again = run(dropping(elsewhere, given.hydrology, "/b/notes.pdf", "/b/new.pdf").workspace, finishedStep(2, "/b/notes.pdf"), finishedStep(2, "/b/new.pdf"), endOf(given.hydrology, ["/b/notes.pdf", "/b/new.pdf"])).workspace;
	assert.deepEqual([notAdded(again, given.hydrology), notAdded(again, medieval)], [["week-6.pdf", "notes.pdf", "week-7.pdf"], ["towns.pdf"]]);
	assert.match(filesTitle(again, given.hydrology), /\u00b7 2 of 2 files added\.$/, "files left by the quit are counted with those added now");
	const failsAgain = run(dropping(again, given.hydrology, "/b/week-6.pdf").workspace, finishedStep(3, "/b/week-6.pdf", false), endOf(given.hydrology, ["/b/week-6.pdf"])).workspace;
	assert.deepEqual(notAdded(failsAgain, given.hydrology).toSorted(), ["notes.pdf", "week-6.pdf", "week-7.pdf"]);

	const refused = run(dropping(loaded, given.hydrology, "/a/broken.pdf").workspace, finishedStep(1, "/a/broken.pdf", false), endOf(given.hydrology, ["/a/broken.pdf"])).workspace;
	const later = run(dropping(refused, medieval, "/a/towns.pdf", "/a/ports.pdf").workspace, finishedStep(2, "/a/towns.pdf"));
	assert.deepEqual(notAdded(later.workspace, given.hydrology), ["broken.pdf"]);
	const repaired = dropping(refused, given.hydrology, "/other/broken.pdf").workspace;
	assert.deepEqual(notAdded(repaired, given.hydrology), ["broken.pdf"], "it is off the list before a file of that name is in");
	assert.deepEqual(notAdded(run(repaired, finishedStep(2, "/other/broken.pdf")).workspace, given.hydrology), [], "a repaired file from another folder leaves the broken one listed");
	assert.equal(notAdded(run(repaired, finishedStep(2, "/other/broken.pdf", false), endOf(given.hydrology, ["/other/broken.pdf"])).workspace, given.hydrology).length, 2);
	const both = ["/a/broken.pdf", "/b/broken.pdf"];
	const twoFail = run(dropping(loaded, given.hydrology, ...both).workspace, ...both.map((path) => finishedStep(1, path, false)), endOf(given.hydrology, both)).workspace;
	for (const good of ["/other/broken.pdf", "/a/broken.pdf"]) {
		assert.deepEqual(notAdded(run(dropping(twoFail, given.hydrology, good).workspace, finishedStep(2, good)).workspace, given.hydrology), ["broken.pdf"], `${good} takes off two files of that name that were added together`);
	}
	const failsTwice = run(repaired, finishedStep(2, "/other/broken.pdf", false), endOf(given.hydrology, ["/other/broken.pdf"])).workspace;
	assert.deepEqual(notAdded(run(dropping(failsTwice, given.hydrology, "/third/broken.pdf").workspace, finishedStep(3, "/third/broken.pdf")).workspace, given.hydrology), [], "a file repaired at the third try stays listed for one of the first two");
	const stopped = run(pick(later.workspace, given.cellBiology).workspace, { kind: "stop" }, { kind: "imported", view: { shown: "done", stopped: true, className: medieval, files: [{ file: "/a/towns.pdf", imported: true, message: "" }, { file: "/a/ports.pdf", imported: false, message: "" }] } }).workspace;
	assert.deepEqual(toastWords(stopped), ["Stopped. The file already added stays, and 1 was not added."], "files of before are counted as stopped now");
});

test("why a whole lot was not added stays in its class while files are added to another, and goes once others are added there", () => {
	const full: Message = { kind: "imported", view: { shown: "problem", message: "The disk is full." } };
	const failed = run(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, full).workspace;
	const elsewhere = run(dropping(failed, medieval, "/a/towns.pdf").workspace, endOf(medieval, ["/a/towns.pdf"])).workspace;
	assert.match(texts(filesPage(elsewhere, given.hydrology)), /The disk is full\./);
	assert.doesNotMatch(texts(filesPage(elsewhere, medieval)), /The disk is full\./);
	assert.doesNotMatch(texts(filesPage(dropping(elsewhere, given.hydrology, "/a/two.pdf").workspace, given.hydrology)), /The disk is full\./);
});

const libraryListed: Message = { kind: "classes", view: given.library };

test("screen reader: each set of files is said once as it begins and once as it is in, and one that begins behind another is said with that one's end", () => {
	const begun = dropping(loaded, given.hydrology, "/a/one.pdf").workspace;
	const waiting = dropping(begun, medieval, "/a/towns.pdf", "/a/ports.pdf").workspace;
	assert.equal(spoken(waiting), "2 files waiting to be added to Medieval Trade.");
	const ended = run(waiting, finishedStep(1, "/a/one.pdf"), endOf(given.hydrology, ["/a/one.pdf"])).workspace;
	assert.equal(spoken(ended), "", "the next set would be cut off by the end of this one");
	const listed = run(ended, libraryListed).workspace;
	assert.equal(spoken(listed), "Hydrology: 1 of 1 file added. Adding 2 files to Medieval Trade.");
	const reading = run(listed, { kind: "progress", progress: { batch: 2, step: "started", file: "/a/towns.pdf" } }, libraryListed).workspace;
	assert.equal(reading.announcement, listed.announcement, "it is said again");
	const last = run(reading, finishedStep(2, "/a/towns.pdf"), finishedStep(2, "/a/ports.pdf", false), { kind: "imported", view: { shown: "done", stopped: false, className: medieval, files: [{ file: "/a/towns.pdf", imported: true, message: "" }, { file: "/a/ports.pdf", imported: false, message: "" }] } }, libraryListed).workspace;
	assert.equal(spoken(last), "1 of 2 files added. The Files screen says why the other was not.");
	for (const now of [begun, waiting, listed, last]) {
		assert.deepEqual(spokenElsewhere(now, "file"), []);
	}

	const quick = run(waiting, endOf(given.hydrology, ["/a/one.pdf"]), endOf(medieval, ["/a/towns.pdf", "/a/ports.pdf"]), libraryListed).workspace;
	assert.equal(spoken(quick), "Hydrology: 1 of 1 file added. 2 of 2 files added.", "two sets that ended before the list was read are not both said");
	const skipped = dropping(loaded, given.hydrology, "/a/one.pdf", "/a/notes.txt").workspace;
	assert.equal(spoken(skipped), "Adding 1 file to Hydrology. Skipped 1 file that is not PDF or PowerPoint.");
	assert.equal(spoken(dropping(skipped, given.hydrology, "/a/one.pdf").workspace), "\u201cone.pdf\u201d is already being added.");
});

test("screen reader: stopping files is said once and how it ended once, in the notice's words where there is one, and a refused Stop is said with the files it kept out", () => {
	const adding = dropping(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, medieval, "/a/towns.pdf").workspace;
	const pressed = run(adding, { kind: "stop" });
	assert.equal(spoken(pressed.workspace), "Stopping.");
	assert.equal(spoken(run(pressed.workspace, stopRefused(pressed.requests)).workspace), "Fathom could not stop adding files. The waiting file will not be added. Press Stop adding to try again.");
	const ended = run(pressed.workspace, endOf(given.hydrology, ["/a/one.pdf"], true)).workspace;
	assert.equal(spoken(ended), "Stopped. No files were added.");
	assert.equal(run(ended, libraryListed).workspace.announcement, ended.announcement, "the end is said twice");
	const beside = run(adding, { kind: "remove", target: { kind: "file", className: given.cellBiology, id: "d-other", filename: "membranes.pdf" } }, { kind: "stop" }, endOf(given.hydrology, ["/a/one.pdf"], true)).workspace;
	assert.equal(beside.announcement, "Stopped. No files were added.");
	const anew = dropping(beside, given.hydrology, "/a/one.pdf").workspace;
	assert.deepEqual(toastWords(anew).filter((words) => words.includes("Stopped")), [], "how the last Stop ended stays while files are added again");
	const secondStop = run(pick(anew, given.cellBiology).workspace, { kind: "stop" }, endOf(given.hydrology, ["/a/one.pdf"], true)).workspace;
	assert.equal(secondStop.announcement, "Stopped. No files were added.", "a second Stop beside an Undo is not said");
	assert.equal(toastWords(secondStop).filter((words) => words.includes("Stopped")).length, 1);
	assert.equal(noticesOf(secondStop).filter((each) => each.undo !== undefined).length, 1);

	const firstIn = run(adding, finishedStep(1, "/a/one.pdf"), endOf(given.hydrology, ["/a/one.pdf"])).workspace;
	const stoppedElsewhere = run(pick(firstIn, given.cellBiology).workspace, { kind: "stop" }, endOf(medieval, ["/a/towns.pdf"], true)).workspace;
	assert.match(spoken(stoppedElsewhere), /^Stopped\. The file already added stays/);
	assert.equal(run(stoppedElsewhere, libraryListed).workspace.announcement, stoppedElsewhere.announcement, "the list that comes late takes the place of how Stop ended");
	const full: Message = { kind: "imported", view: { shown: "problem", message: "The disk is full." } };
	const reasonLater = run(pick(run(dropping(adding, medieval, "/a/ports.pdf").workspace, full).workspace, given.cellBiology).workspace, { kind: "stop" }, endOf(medieval, ["/a/towns.pdf"], true)).workspace;
	assert.match(spoken(reasonLater), /^Stopped\./);
	assert.match(spoken(run(reasonLater, libraryListed).workspace), /The disk is full\./, "why a set failed is never said");

	const onFiles = run(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, { kind: "drop", paths: ["/a/two.pdf"] }, { kind: "stop" }, endOf(given.hydrology, ["/a/one.pdf"], true)).workspace;
	assert.deepEqual([spoken(onFiles), toastWords(onFiles)], ["", []]);
	const listed = run(onFiles, libraryListed).workspace;
	assert.equal(spoken(listed), "Stopped. 0 of 2 files added.");
	assert.match(filesTitle(listed, given.hydrology), /Stopped\. 0 of 2 files added\.$/);
	const held = dropping({ ...loaded, changing: [{ renamed: given.hydrology }] }, given.hydrology, "/a/one.pdf").workspace;
	assert.equal(spoken(held), "1 file waiting to be added to Hydrology.");
	assert.equal(spoken(run(held, { kind: "stop" }).workspace), "Stopped. 0 of 1 file added.");
});

test("quit while files of three classes were still to be added: one notice counts the files, and each class lists its own until files are added to that class", () => {
	const left = { className: given.hydrology, files: ["week-6.pdf"], waiting: [{ className: "Gone", files: ["lost.pdf"] }, { className: given.cellBiology, files: ["cells.pdf"] }, { className: medieval, files: ["week-6.pdf", "guilds.pdf"] }] };
	const back = run(loaded, { kind: "leftImport", left }).workspace;
	assert.deepEqual(toastWords(back), ["Fathom closed before it added 4 files to Hydrology and other classes. See Files in each class."]);
	assert.match(filesTitle(back, medieval), /Stopped\. 0 of 2 files added\.$/);
	const adding = dropping(back, given.hydrology, "/a/week-6.pdf").workspace;
	assert.deepEqual([given.hydrology, given.cellBiology, medieval].map((name) => notAdded(adding, name)), [[], ["cells.pdf"], ["week-6.pdf", "guilds.pdf"]]);
	const both = dropping(adding, given.cellBiology, "/b/cells.pdf").workspace;
	assert.deepEqual(notAdded(both, given.cellBiology), [], "a file that is being added again is still called not added");
	const stopped = run(pick(both, medieval).workspace, { kind: "stop" }, { kind: "imported", view: { shown: "done", className: given.hydrology, files: [{ file: "/a/week-6.pdf", imported: false, message: "" }], stopped: true } }).workspace;
	assert.deepEqual(toastWords(stopped), ["Stopped. No files were added."]);
	assert.deepEqual(notAdded(stopped, medieval), ["week-6.pdf", "guilds.pdf"]);
	const partly = run(pick(dropping(back, given.hydrology, "/a/week-6.pdf", "/a/week-7.pdf").workspace, medieval).workspace, { kind: "stop" }, finishedStep(1, "/a/week-6.pdf"), { kind: "imported", view: { shown: "done", className: given.hydrology, files: [{ file: "/a/week-6.pdf", imported: true, message: "" }, { file: "/a/week-7.pdf", imported: false, message: "" }], stopped: true } }).workspace;
	assert.deepEqual(toastWords(partly), ["Stopped. The file already added stays, and 1 was not added."]);
	assert.doesNotMatch(run(partly, libraryListed).workspace.announcement, /of \d files? added/, "what the notice says was said twice");
});

test("screen reader: files left by a quit are said once, in the words of the notice", () => {
	const left = { className: given.hydrology, files: ["week-6.pdf"], waiting: [{ className: medieval, files: ["towns.pdf"] }] };
	const back = run(loaded, { kind: "leftImport", left }).workspace;
	assert.equal(spoken(back), "Fathom closed before it added 2 files to Hydrology and Medieval Trade. See Files in each class.");
	assert.equal(said(back).filter((words) => words.includes("Fathom closed")).length, 1);
	assert.equal(run(back, libraryListed).workspace.announcement, back.announcement);
});

test("files added under an unanswered question show there only in the chat they were added in, also while they are chosen or wait, and stay with a new chat once it is saved", () => {
	const article = (now: Workspace): string => nodes(view(now), (each) => each.tag === "article").map(texts).join(" ");
	const cover = (now: Workspace): Message => clicked(only(nodes(view(now), (each) => each.tag === "button" && texts(each) === "Add files that cover it")));
	const asked = dropping(afterAnswers(given.refusal), given.cellBiology, "/a/cells.pdf").workspace;
	const refusal = pick(asked, given.hydrology).workspace;
	const choosing = run(refusal, cover(refusal)).workspace;
	const waiting = run(choosing, { kind: "chose", paths: ["/a/flow.pdf"] }).workspace;
	const reading = run(waiting, endOf(given.cellBiology, ["/a/cells.pdf"])).workspace;
	const words = [/Choose PDF or PowerPoint/, /Waiting for other files/, /Adding files: 0 of 1 read/];
	for (const [at, now] of [choosing, waiting, reading].entries()) {
		assert.match(article(now), words[at] ?? /^$/);
		const elsewhere = run(now, { kind: "fresh" }).workspace;
		const sameInAnother = { ...elsewhere, talks: { ...elsewhere.talks, [given.hydrology]: { ...talkOf(now, given.hydrology), conversation: 77, newChat: undefined } } };
		assert.doesNotMatch(article(sameInAnother), words[at] ?? /./);
	}
	assert.equal(spokenElsewhere(reading, "Adding files").length, 0);

	const unsaved: Workspace = { ...refusal, talks: { ...refusal.talks, [given.hydrology]: { ...talkOf(refusal, given.hydrology), conversation: null, newChat: undefined } } };
	const picked: Message = { kind: "chose", paths: ["/a/flow.pdf"] };
	const answered: Message = { kind: "asked", view: given.answered(given.grounded, 9) };
	const chooses = run(unsaved, cover(unsaved)).workspace;
	const waits = run(chooses, picked).workspace;
	assert.match(article(waits), /Waiting for other files/);
	assert.match(article(run(ask(waits, "And quick flow?").workspace, answered).workspace), /Waiting for other files/, "the waiting line goes when its chat is saved");
	assert.match(article(run(ask(chooses, "And quick flow?").workspace, answered, picked).workspace), /Waiting for other files/, "files chosen after the chat is saved show nowhere");
	const twoUnsaved = run(waits, { kind: "fresh" }).workspace;
	const other = { ...twoUnsaved, talks: { ...twoUnsaved.talks, [given.hydrology]: { ...talkOf(unsaved, given.hydrology), newChat: 999 } } };
	assert.doesNotMatch(article(other), /Waiting for other files/);
});

test("a kept question goes with its chat, also when that chat is deleted from another class", () => {
	const deleteIt: Target = { kind: "chat", className: given.hydrology, conversation: 1 };
	const asking = ask(inConversation1(), "And in winter?").workspace;
	const away = run(asking, { kind: "pick", className: given.cellBiology }).workspace;
	const guided = ask(run(inConversation1(), { kind: "mode", mode: "guide" }).workspace, "Why?").workspace;
	const starts: Record<string, Workspace> = {
		"failed out of sight": run(away, askFailed).workspace,
		"the helper stopped": run(away, { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace,
		"back in the message box": run(broughtBack({ ...leftByQuit, conversation: 1 }).workspace, { kind: "pick", className: given.cellBiology }).workspace,
		"back and still open": broughtBack({ ...leftByQuit, conversation: 1 }).workspace,
		"back on its card": broughtBack({ ...leftByQuit, conversation: 1 }, { ...loaded, drafts: { [given.hydrology]: "Other words?" } }).workspace,
		"a guide": run(guided, { kind: "pick", className: given.cellBiology }, { kind: "guided", view: { shown: "problem", message: "Busy." } }).workspace,
	};
	for (const [what, start] of Object.entries(starts)) {
		assert.equal(unanswered(start)?.conversation, 1, what);
		const removed: Workspace = run(start, { kind: "remove", target: deleteIt }).workspace;
		const { workspace: gone } = run(removed, { kind: "expired", id: removed.ticket }, { kind: "removed", id: removed.ticket, view: { shown: "done" } });
		assert.equal(unanswered(gone), null, what);
		assert.deepEqual(gone.drafts, start.drafts, "the words in the message box stay with their class");
		assert.equal(unanswered(run(removed, { kind: "closing" }).workspace), null, `${what}, and Fathom closed during Undo`);
		assert.deepEqual(unanswered(run(removed, { kind: "undo" }).workspace), unanswered(start), `${what}, and undone`);
	}
});

test("a chat's menu or rename box left open goes on with that chat when it lands in another class, and with its class when that is renamed", () => {
	const chat: Target = { kind: "chat", className: given.hydrology, conversation: 1 };
	const other: Target = { kind: "chat", className: given.hydrology, conversation: 2 };
	const landed: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	const there: Target = { kind: "chat", className: given.cellBiology, conversation: 7 };
	const sent = run(inHydrology, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }).workspace;
	const menu = (target: Target): Message => ({ kind: "menu", target, x: 10, y: 10 });

	const after = run(sent, menu(chat), landed).workspace;
	assert.deepEqual(after.menu?.target, there);
	const removed = run(after, { kind: "remove", target: there }).workspace;
	assert.deepEqual(run(removed, { kind: "expired", id: removed.ticket }).requests, [{ call: "deleteConversation", className: given.cellBiology, conversation: 7, id: removed.ticket }]);
	assert.deepEqual(run(sent, menu(other), landed).workspace.menu?.target, other);
	assert.deepEqual(run(inHydrology, { kind: "rename-start", target: chat }, { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }, landed).workspace.renaming?.target, there);

	const renamed = run(inHydrology, menu(chat), { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(renamed.menu?.target, { ...chat, className: "Rivers" });
});

test("the note on what Fathom closed on goes with its chat to another class and back, unless its words had to stay behind", () => {
	const move: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	const back: Message = { kind: "moved", from: given.cellBiology, number: 7, undoing: true, view: { shown: "moved", className: given.hydrology, conversation: 1 } };
	const sent: Message = { kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology };
	const shown = ({ workspace, requests }: ReturnType<typeof run>, className: string, conversation: number): Workspace => {
		return run(workspace, { kind: "shown", className, ticket: lastTicket(requests), view: { shown: "conversation", className, conversation, replies: [given.solvedExample] } }).workspace;
	};
	for (const kept of [{ ...leftByQuit, conversation: 1 }, interruptedPractice]) {
		const opened = shown(broughtBack(kept), given.hydrology, 1);
		const words = leftWords(opened);
		assert.match(words, /^Fathom closed before this/);
		const there = shown(run(opened, sent, move), given.cellBiology, 7);
		assert.equal(leftWords(there), words);
		assert.equal(leftWords(shown(run(there, { kind: "undo" }, back), given.hydrology, 1)), words);
	}
	const opened = shown(broughtBack({ ...leftByQuit, conversation: 1 }), given.hydrology, 1);
	const other = shown(run({ ...opened, drafts: { ...opened.drafts, [given.cellBiology]: "What is a cell?" } }, sent, move), given.cellBiology, 7);
	assert.equal(other.leftByQuit, undefined);
	const practice = shown(broughtBack(interruptedPractice), given.hydrology, 1);
	const elsewhere = run(practice, { kind: "pick", className: given.cellBiology }, sent, move).workspace;
	assert.equal(elsewhere.leftByQuit, undefined, "a chat that is not on screen does not leave its note in another");
});

test("a class that is busy is named in the notice, also when that is said beside a chat just deleted", () => {
	const adding = run(listedHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }).workspace;
	const deleted = run(adding, { kind: "pick", className: given.cellBiology }, { kind: "remove", target: { kind: "chat", className: "Medieval Trade", conversation: 1 } }).workspace;
	const refused = run(deleted, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.match(refused.toast?.text ?? "", /^Deleted .+ Wait for Hydrology to finish what it is doing, then try again\.$/);
	assert.equal(refused.toast?.undo?.kind, "restore");
});

test("the notice that sends a student back to a question goes once its chat is on screen, and an Undo it was said beside stays", () => {
	const guiding = run(inHydrology, { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } }, { kind: "send", question: "Rain" }).workspace;
	const back = `Your question in ${given.hydrology} was not answered. Go back to it to try again.`;
	const failsAway = (first: Message[]): Workspace => run(guiding, { kind: "pick", className: given.cellBiology }, ...first, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const failed = failsAway([]);
	assert.equal(failed.toast?.text, back);
	assert.equal(run(failed, { kind: "tab", tab: "files" }).workspace.toast?.text, back);
	assert.equal(run(failed, { kind: "pick", className: given.hydrology }).workspace.toast, undefined);

	const withUndo = failsAway([{ kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }]);
	assert.ok(withUndo.toast?.text.includes(back));
	const seen = run(withUndo, { kind: "pick", className: given.hydrology }).workspace;
	assert.ok(seen.toast?.undo);
	assert.ok(!seen.toast.text.includes("Go back"));

	const asked = run(run(inHydrology, { kind: "ask", question: "And in winter?" }).workspace, { kind: "home" }, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.equal(asked.toast?.text, back);
	assert.equal(run(asked, { kind: "pick", className: given.hydrology }).workspace.toast, undefined);
});

test("screen reader: the busy class is named, alone and beside an Undo, once, and again when it is pressed again", () => {
	const wait = "Wait for Hydrology to finish what it is doing, then try again.";
	const adding = run(listedHydrology, { kind: "drop", paths: ["/a/notes.pdf"] }).workspace;
	const removeBusy: Message = { kind: "remove", target: { kind: "class", name: given.hydrology } };
	const refused = run(adding, removeBusy).workspace;
	assert.deepEqual(said(refused).filter((words) => words.includes("Wait for")), [wait]);
	const again = run(refused, removeBusy).workspace;
	assert.equal(spoken(again).trim(), wait);
	assert.notEqual(spoken(again), spoken(refused), "the same words again are a change");
	const deleted = run(adding, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace;
	const beside = run(deleted, removeBusy).workspace;
	assert.equal(texts(only(withClass(view(beside), "toast-text"))), `Deleted Medieval Trade. ${wait}`);
	assert.deepEqual(said(beside).filter((words) => /Wait for|Deleted/.test(words)), [wait]);
});

test("screen reader: how many notices are folded under the newest is not said, and no folded notice is said again", () => {
	const remove = (name: string): Message => ({ kind: "remove", target: { kind: "class", name } });
	const two = run(inHydrology, remove(given.cellBiology), remove("Medieval Trade")).workspace;
	const more = only(withClass(view(two), "toast-more"));
	assert.deepEqual([texts(more), more.attrs["aria-hidden"]], ["1 more", "true"]);
	assert.deepEqual(said(two), ["Deleted Medieval Trade. Undo is available."]);
	assert.equal(run(two, { kind: "attend", on: true }).workspace.announcement, two.announcement);
	assert.equal(run(two, { kind: "attend", on: true }, { kind: "attend", on: false }).workspace.announcement, two.announcement);
});

test("screen reader: a failure said while its chat is still opening is not cut off as the chat comes on screen and its notice goes, and is not said again", () => {
	const words = "Your question in Hydrology was not answered. Go back to it to try again.";
	const guiding = twoSteps(run(inConversation1(), { kind: "guideStart", question: "What is base flow?" }).workspace);
	const sent = run(guiding, clicked(choiceAt(guiding, 0))).workspace;
	const undo: Message = { kind: "remove", target: { kind: "class", name: "Medieval Trade" } };
	for (const first of [[], [undo]] satisfies Message[][]) {
		const away = run(sent, { kind: "pick", className: given.cellBiology }, ...first).workspace;
		const opening = run({ ...away, talks: {} }, { kind: "chat", className: given.hydrology, conversation: 1 });
		assert.notEqual(opening.workspace.talks[given.hydrology]?.opening, undefined);
		const failed = run(opening.workspace, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
		assert.equal(spoken(failed), words);
		const open = shownAgain({ ...opening, workspace: failed }, 1);
		assert.ok(withClass(view(open), "toast-text").every((each) => !texts(each).includes(words)), "its notice is still up");
		assert.equal(withClass(view(open), "toast-undo").length, first.length);
		assert.equal(spoken(open), words, "what is being said is cut off");
		assert.equal(spoken(run(open, { kind: "late" }).workspace), words, "it is cut off a moment later");
		assert.equal(spoken(run(open, { kind: "tab", tab: "files" }).workspace), "");
	}
});

test("the notice that sends a student back stays, and goes on being said, when its class is renamed before they go back", () => {
	const failed = run(ask(inHydrology, "What is base flow?").workspace, { kind: "home" }, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const renamed = run(failed, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.ok(renamed.toast?.text.includes("Go back to it"));
	assert.equal(spoken(renamed), spoken(failed));
});

test("screen reader: beside an Undo, a drop says only its own words, says the same words again as a change, and a drop that goes well says only that files are added", () => {
	const drop = (...paths: string[]): Message => ({ kind: "drop", paths });
	const refused = run(inHydrology, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }, drop("/a/notes.txt")).workspace;
	const only = "Only PDF and PowerPoint files can be added.";
	assert.equal(spoken(refused), only);
	const again = run(refused, drop("/a/other.txt")).workspace;
	assert.equal(spoken(again).trim(), only);
	assert.notEqual(spoken(again), spoken(refused), "the same words again are a change");
	assert.equal(spoken(run(refused, drop("/a/notes.pdf", "/a/notes.txt")).workspace), "Adding 1 file to Hydrology. Skipped 1 file that is not PDF or PowerPoint.");
	assert.equal(spoken(run(refused, drop("/a/notes.pdf")).workspace), "Adding 1 file to Hydrology.");
});

test("the notice that sends a student back names the class the question is in now, after its chat is moved or its class renamed, and goes once it is on screen", () => {
	const back = (className: string): string => `Deleted Medieval Trade. Your question in ${className} was not answered. Go back to it to try again.`;
	const failed = run(ask(inConversation1(), "And in winter?").workspace, { kind: "home" }, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	const first = (now: Workspace): string | undefined => noticesOf(now)[0]?.text;
	assert.equal(first(failed), back(given.hydrology));

	const renamed = run(failed, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.equal(first(renamed), back("Rivers"));
	assert.equal(spoken(renamed), spoken(failed));
	assert.equal(first(run(renamed, { kind: "pick", className: "Rivers" }).workspace), "Deleted Medieval Trade");

	const moved = run(failed, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } }).workspace;
	assert.equal(first(moved), back(given.cellBiology));
	assert.match(spoken(moved), /^Moved .+ Undo is available\.$/);
	const opening = run(moved, { kind: "chat", className: given.cellBiology, conversation: 7 });
	const open = run(opening.workspace, { kind: "shown", className: given.cellBiology, ticket: lastTicket(opening.requests), view: { shown: "conversation", className: given.cellBiology, conversation: 7, replies: [given.grounded] } }).workspace;
	assert.equal(first(open), "Deleted Medieval Trade");
});

test("a question brought back into the chat on screen is not said to be somewhere to go back to, and a screen reader hears its card's words", () => {
	const kept = { ...leftByQuit, conversation: 1 };
	const here = broughtBack(kept, inConversation1()).workspace;
	assert.equal(here.failedAsks.length, 1);
	assert.equal(here.toast, undefined);
	assert.equal(spoken(here), "Fathom closed before this was answered. Press Ask again to send it.");
	const beside = broughtBack({ ...kept, stopped: true }, run(inConversation1(), { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace).workspace;
	assert.equal(spoken(beside), "You stopped this question. Press Ask again to send it.");
	assert.equal(noticesOf(beside)[0]?.text, "Deleted Medieval Trade");
	const empty = broughtBack(kept, run(holding(inConversation1(), {}), typing("Other words?")).workspace).workspace;
	assert.equal(spoken(empty), "Fathom closed before this was answered. Once this class has a file, press Ask again to send it.");
	assert.ok(texts(view(empty)).includes(spoken(empty)), "the card says the same");
	assert.equal(spoken(broughtBack(kept, run(inConversation1(), { kind: "pick", className: given.cellBiology }).workspace).workspace), "Fathom closed before your question in Hydrology was answered. Go back to it to try again.");
	assert.match(broughtBack(kept, run(inConversation1(), { kind: "tab", tab: "files" }).workspace).workspace.toast?.text ?? "", /Go back to it/);
});

test("the notice that sends a student back, when questions wait in two classes or in two chats of one, says each class once and keeps a class where one still waits", () => {
	const sentence = (className: string): string => `Your question in ${className} was not answered. Go back to it to try again.`;
	const fails: Message = { kind: "asked", view: { shown: "problem", message: "Claude is busy." } };
	const failsIn = (now: Workspace): Workspace => run(ask(now, "And in winter?").workspace, { kind: "home" }, fails).workspace;
	const toBiology: Message = { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 7 } };
	const first = (now: Workspace): string | undefined => noticesOf(now)[0]?.text;
	const deleted = run(inConversation1(), { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace;
	const one = failsIn(deleted);

	const both = failsIn(pick(one, given.cellBiology).workspace);
	assert.equal(first(both), `Deleted Medieval Trade. ${sentence(given.hydrology)} ${sentence(given.cellBiology)}`);
	assert.equal(first(run(both, toBiology).workspace), `Deleted Medieval Trade. ${sentence(given.cellBiology)}`);

	const twoChats = { ...one, failedAsks: one.failedAsks.flatMap((each) => [each, { ...each, id: each.id + 100, conversation: 2 }]) };
	assert.equal(first(run(twoChats, toBiology).workspace), `Deleted Medieval Trade. ${sentence(given.hydrology)}`);

	const name = "Costs $& $1 $$";
	assert.equal(first(run(one, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name } }).workspace), `Deleted Medieval Trade. ${sentence(name)}`);
});

test("Return on a blank class name says that a name is needed, once, and makes the class once there is one", () => {
	const making = run(loaded, { kind: "making", open: true }).workspace;
	for (const name of ["", "   "]) {
		const asked = run(making, { kind: "make", name });
		assert.deepEqual(asked.requests, []);
		const words = only(withClass(view(asked.workspace), "refused"));
		assert.deepEqual([texts(words), words.attrs["role"]], ["Type a name for the class first.", "alert"]);
		assert.equal(asked.workspace.making, true);
		assert.deepEqual(said(asked.workspace).filter((each) => each.includes("Type a name")), ["Type a name for the class first."]);
		const named = run(asked.workspace, { kind: "make", name: "Geology" });
		assert.deepEqual(named.requests, [{ call: "addClass", name: "Geology" }]);
		assert.deepEqual(withClass(view(named.workspace), "refused"), []);
		assert.deepEqual(withClass(view(run(asked.workspace, { kind: "making", open: false }, { kind: "making", open: true }).workspace), "refused"), []);
	}
});

test("a file that was not added can be taken off the list on Files, by its own button, is said once and stays off when the adding ends (issue 894)", () => {
	const paths = ["/a/one.pdf", "/a/two.pdf", "/a/three.pdf"];
	const finished = (file: string, imported: boolean): Message => ({ kind: "progress", progress: { batch: 1, step: "finished", file, imported, message: imported ? "Added." : `${file} cannot be opened.`, length: imported ? "1 page" : null } });
	const listed = (now: Workspace): string[] => nodes(view(now), (each) => each.attrs["aria-label"] === "Files that were not added").flatMap((list) => withClass(list, "name").map(texts));
	const offButton = (now: Workspace, name: string): Node => only(nodes(view(now), (each) => each.attrs["aria-label"] === `Take ${name} off the list`));
	const adding = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "drop", paths }, finished("/a/one.pdf", false), finished("/a/two.pdf", false)).workspace;
	assert.deepEqual(listed(adding), ["one.pdf", "two.pdf"]);
	const during = run(adding, offButton(adding, "one.pdf").click ?? assert.fail("the row has no button"));
	assert.deepEqual([listed(during.workspace), during.requests], [["two.pdf"], [{ call: "noteRefused", refused: [{ className: given.hydrology, files: [{ file: "two.pdf", message: "/a/two.pdf cannot be opened." }] }] }]]);
	assert.equal(spoken(during.workspace), "\u201cone.pdf\u201d is off the list.");
	const { workspace } = run(during.workspace, finished("/a/three.pdf", true), { kind: "imported", view: { shown: "done", className: given.hydrology, stopped: false, files: paths.map((file, at) => ({ file, imported: at === 2, message: "" })) } });
	assert.deepEqual(listed(workspace), ["two.pdf"]);
	assert.match(texts(only(withClass(view(workspace), "files-title"))), /1 of 2 files added\./);
	const none = run(workspace, offButton(workspace, "two.pdf").click ?? assert.fail("the row has no button")).workspace;
	assert.deepEqual(listed(none), []);
	assert.match(texts(only(withClass(view(none), "files-title"))), /1 of 1 file added\./);
	const again = run(none, { kind: "drop", paths: ["/a/two.pdf"] }, { kind: "progress", progress: { batch: 2, step: "finished", file: "/a/two.pdf", imported: false, message: "No.", length: null } }).workspace;
	assert.deepEqual(listed(again), ["two.pdf"], "refused again, it is listed again");
});

test("two files of one name that a quit left out are taken off the list one at a time", () => {
	const left = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "leftImport", left: { className: given.hydrology, files: ["one.pdf", "one.pdf"] } }).workspace;
	const buttons = (now: Workspace): Node[] => nodes(view(now), (each) => each.attrs["aria-label"] === "Take one.pdf off the list");
	const keys = nodes(view(left), (each) => each.attrs["class"] === "file failed removable").map((each) => each.key);
	assert.equal(new Set(keys).size, 2);
	const once = run(left, buttons(left)[0]?.click ?? assert.fail("the row has no button")).workspace;
	assert.equal(buttons(once).length, 1);
	assert.equal(buttons(run(once, buttons(once)[0]?.click ?? assert.fail("the row has no button")).workspace).length, 0);
});

test("each further Return on a blank class name is said again, in the same words", () => {
	const asked = (times: number): Node => {
		const now = run(loaded, { kind: "making", open: true }, ...Array.from({ length: times }, (): Message => ({ kind: "make", name: "" }))).workspace;
		return only(withClass(view(now), "refused"));
	};
	const [once, twice, again] = [texts(asked(1)), texts(asked(2)), texts(asked(3))];
	assert.notEqual(twice, once);
	assert.notEqual(again, twice);
	assert.deepEqual([once, twice.trimEnd(), again.trimEnd()], Array(3).fill("Type a name for the class first."));
});

test("a file added under another name, because its class has one with that name, is said with its new name where the add ends, once for a screen reader", () => {
	const inTheList: Message = { kind: "classes", view: given.library };
	const added = (...files: [string, string][]): Workspace => {
		const steps = files.map(([file, message]): Message => ({ kind: "progress", progress: { batch: 1, step: "finished", file: `/a/${file}`, imported: true, message, length: "4 pages" } }));
		const view = { shown: "done", className: given.hydrology, stopped: false, files: files.map(([file, message]) => ({ file: `/a/${file}`, imported: true, message })) } as const;
		return run(addFiles(inHydrology).workspace, { kind: "chose", paths: files.map(([file]) => `/a/${file}`) }, ...steps, { kind: "imported", view }, inTheList, { kind: "tab", tab: "files" }).workspace;
	};
	const note = (now: Workspace): string => texts(only(withClass(view(now), "note")));
	const one = added(["Week 1 (a+b).pdf", "Added Week 1 (a+b) (2).pdf (4 pages)."]);
	const words = "1 of 1 file added. Added as \u201cWeek 1 (a+b) (2).pdf\u201d: its name was taken.";
	assert.equal(note(one), words);
	assert.deepEqual(said(run(addFiles(inHydrology).workspace, { kind: "chose", paths: ["/a/n.pdf"] }, { kind: "progress", progress: { batch: 1, step: "finished", file: "/a/n.pdf", imported: true, message: "Added n (3).pdf (1 page).", length: "1 page" } }, { kind: "imported", view: { shown: "done", className: given.hydrology, stopped: false, files: [{ file: "/a/n.pdf", imported: true, message: "" }] } }, inTheList).workspace).filter((each) => each.includes("Added as")), ["1 of 1 file added. Added as \u201cn (3).pdf\u201d: its name was taken."]);
	assert.equal(note(added(["a.pdf", "Added a (2).pdf (4 pages)."], ["b.pdf", "Added b.pdf (4 pages)."], ["c.pptx", "Added c (2).pptx (4 slides)."])), "3 of 3 files added. Added as \u201ca (2).pdf\u201d and \u201cc (2).pptx\u201d: their names were taken.");
	assert.equal(note(added(["notes (2).pdf", "Added notes (2).pdf (4 pages)."])), "1 of 1 file added.");
	assert.equal(note(added(...["a", "b", "c", "d"].map((each): [string, string] => [`${each}.pdf`, `Added ${each} (2).pdf (4 pages).`]))), "4 of 4 files added. 4 were given a number: their names were taken.");
});

test("screen reader: files refused in a class that is not on screen are named in a notice, and said once, with how many were added, when the class lists them", () => {
	const adding = dropping(dropping(loaded, given.hydrology, "/a/good.pdf", "/a/broken.pdf").workspace, medieval, "/a/towns.pdf").workspace;
	const files = [{ file: "/a/good.pdf", imported: true, message: "" }, { file: "/a/broken.pdf", imported: false, message: "" }];
	const ends = [finishedStep(1, "/a/good.pdf"), finishedStep(1, "/a/broken.pdf", false), { kind: "imported", view: { shown: "done", className: given.hydrology, stopped: false, files } }] satisfies Message[];
	const undo: Message = { kind: "remove", target: { kind: "file", className: given.cellBiology, id: "d-other", filename: "membranes.pdf" } };
	const notice = "\u201cbroken.pdf\u201d was not added to Hydrology. See Files in that class.";
	for (const from of [adding, run(adding, undo).workspace]) {
		const ended = run(from, ...ends).workspace;
		assert.ok(ended.toast?.text.endsWith(notice));
		assert.equal(spoken(ended), "", "the words that come with the list would cut it off");
		const listed: Workspace = run(ended, libraryListed).workspace;
		assert.equal(spoken(listed), "Hydrology: 1 of 2 files added. The Files screen says why the other was not. Adding 1 file to Medieval Trade.");
		assert.ok(listed.toast?.text.endsWith(notice));
	}
	const stopped = run(adding, { kind: "stop" }, ...ends.slice(0, 2), { kind: "imported", view: { shown: "done", className: given.hydrology, stopped: true, files } }).workspace;
	assert.equal(stopped.toast?.text, "Stopped. The file already added stays, and 2 were not added.", "a Stop names the files that were not added once more");
	const tooLate = run(dropping(loaded, given.hydrology, "/a/good.pdf", "/a/broken.pdf").workspace, { kind: "pick", className: medieval }, { kind: "stop" }, ...ends).workspace;
	assert.equal(tooLate.toast?.text, notice, "a Stop that came too late hides that a file was refused");
});

test("a question kept from last time does not take a student from a class with no files while files for it are being chosen or are added", () => {
	const empty = pick(loaded, medieval).workspace;
	assert.equal(broughtBack(leftByQuit, empty).workspace.chosen, given.hydrology);
	const choosing = run(empty, { kind: "add" }).workspace;
	assert.equal(broughtBack(leftByQuit, choosing).workspace.chosen, medieval);
	assert.equal(broughtBack(leftByQuit, run(choosing, { kind: "chose", paths: ["/a/towns.pdf"] }, { kind: "tab", tab: "ask" }).workspace).workspace.chosen, medieval);
});

const openButtons = (now: Workspace): Node[] => withClass(view(now), "toast-open");
const markOf = (now: Workspace, name: string): unknown[] => {
	const row = only(withClass(view(now), "class-row").filter((each) => texts(each).startsWith(name)));
	return [withClass(row, "unseen").map(texts), only(withClass(row, "class-toggle")).attrs["aria-label"]];
};

test("ready elsewhere (issue 916): an answer that comes while another class, Home or Files is open is told once, with a button that goes there, and its class and chat are marked until it is opened", () => {
	const reply = { ...given.grounded, question: "And in winter?", citations: [] };
	for (const leave of [{ kind: "pick", className: given.cellBiology }, { kind: "home" }, { kind: "tab", tab: "files" }] satisfies Message[]) {
		const away = run(askingInConversation1(), leave).workspace;
		const answered = run(away, { kind: "asked", view: given.answered(reply, 1) }).workspace;
		assert.deepEqual(toastWords(answered), ["Your answer in Hydrology is ready."], leave.kind);
		assert.deepEqual(markOf(answered, given.hydrology), [["New"], "Hydrology, new reply"]);
		assert.deepEqual(markOf(answered, given.cellBiology)[0], []);
		assert.ok(!answered.announcement.includes("is ready."), "the hidden line has its own words for it");
		assert.match(answered.announcement, /Answer ready/);
		const row = only(withClass(view(answered), "chat-row").filter((each) => each.click?.kind === "chat" && each.click.conversation === 1 && each.click.className === given.hydrology));
		assert.deepEqual([withClass(row, "unseen").map(texts), String(row.attrs["aria-label"]).endsWith(", new reply")], [["New"], true]);
		assert.equal(only(openButtons(answered)).attrs["aria-label"], "Open: Your answer in Hydrology is ready.");
		const there = run(answered, clicked(only(openButtons(answered)))).workspace;
		assert.deepEqual([there.chosen, there.tab, talkOf(there, given.hydrology).conversation, toastWords(there), there.ready], [given.hydrology, "ask", 1, [], []]);
		assert.deepEqual(withClass(view(there), "unseen"), []);
		const later = run(answered, { kind: "expired", id: answered.toast?.id ?? -1 }).workspace;
		assert.deepEqual([toastWords(later), markOf(later, given.hydrology)[0]], [[], ["New"]], "the mark outlives the notice");
		assert.deepEqual(run(later, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "ask" }).workspace.ready, []);
	}
});

test("ready elsewhere (issue 916): the answer in another chat of the class on screen says so, is not marked as seen by opening the class, and opens its own chat, also one that was not saved", () => {
	const reply = { ...given.grounded, question: "And in winter?" };
	const away = openedChat(askingInConversation1(), 2);
	const answered = run(away, { kind: "asked", view: given.answered(reply, 1) }).workspace;
	assert.deepEqual(toastWords(answered), ["Your answer in another chat is ready."]);
	assert.equal(run(answered, { kind: "pick", className: given.cellBiology }, { kind: "pick", className: given.hydrology }).workspace.ready.length, 1);
	const opens = run(answered, clicked(only(openButtons(answered))));
	assert.deepEqual(opens.requests.flatMap((each) => (each.call === "showConversation" ? [each.conversation] : [])), [1]);

	const fresh = openedChat(ask(listedHydrology, "Where is the gauge?").workspace, 2);
	const kept = run(fresh, { kind: "asked", view: { shown: "unsaved", className: given.hydrology, notice: null, message: "Not saved.", reply: { ...reply, question: "Where is the gauge?" } } }).workspace;
	const row = only(withClass(view(kept), "draft-row"));
	assert.equal(row.attrs["aria-label"], "Chat: Where is the gauge?, new reply");
	const there = run(kept, clicked(only(openButtons(kept)))).workspace;
	assert.deepEqual([questions(view(there)), there.ready, toastWords(there)], [["Where is the gauge?"], [], []]);
});

test("ready elsewhere (issue 916): nothing is told or marked while the student is there, nor for a question that failed or was stopped, which has its own words", () => {
	const reply = { ...given.grounded, question: "And in winter?" };
	const here = run(askingInConversation1(), { kind: "asked", view: given.answered(reply, 1) }).workspace;
	assert.deepEqual([here.ready, toastWords(here)], [[], []]);
	const stepHere = run(started().workspace, { kind: "guided", view: baseFlowStep }).workspace;
	assert.deepEqual([stepHere.ready, toastWords(stepHere)], [[], []]);
	const away = run(askingInConversation1(), { kind: "pick", className: given.cellBiology }).workspace;
	const guideAway = run(started().workspace, { kind: "pick", className: given.cellBiology }).workspace;
	for (const end of [{ shown: "problem", message: "Claude is busy." }, { shown: "cancelled" }] as const) {
		for (const ended of [run(away, { kind: "asked", view: end }).workspace, run(guideAway, { kind: "guided", view: end }).workspace]) {
			assert.deepEqual([ended.ready, openButtons(ended), withClass(view(ended), "unseen")], [[], [], []], end.shown);
			assert.equal(toastWords(ended).length, 1);
		}
	}
});

test("ready elsewhere (issue 916): the words say what is ready, and claim no answer where Fathom found none", () => {
	const words = (asking: Workspace, end: Message): string[] => toastWords(run(asking, { kind: "pick", className: given.cellBiology }, end).workspace);
	const asking = askingInConversation1();
	const held = asking.asking;
	assert.ok(held);
	const answered = (reply: SavedReply): Message => ({ kind: "asked", view: given.answered(reply, 1) });
	assert.deepEqual(words({ ...asking, asking: { ...held, mode: "example" } }, answered(given.grounded)), ["Your worked example in Hydrology is ready."]);
	assert.deepEqual(words({ ...asking, asking: { ...held, mode: "practice" } }, answered(given.grounded)), ["Your practice problem in Hydrology is ready."]);
	assert.deepEqual(words(asking, answered(given.refusal)), ["Fathom has finished with your question in Hydrology."]);
	assert.deepEqual(words(started().workspace, { kind: "guided", view: baseFlowStep }), ["A new step of your guide in Hydrology is ready."]);
	assert.deepEqual(words(started().workspace, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["x"] } }), ["Fathom has finished with your question in Hydrology."]);
});

test("ready elsewhere (issue 916): a guide's step marks its class and its chat, and Open shows it", () => {
	const arrived = run(started().workspace, { kind: "pick", className: given.cellBiology }, { kind: "guided", view: baseFlowStep }).workspace;
	assert.deepEqual(markOf(arrived, given.hydrology), [["New"], "Hydrology, new step"]);
	assert.match(String(guidedRow(arrived).attrs["aria-label"]), /, new step$/);
	const there = run(arrived, clicked(only(openButtons(arrived)))).workspace;
	assert.match(texts(guideCard(there)), /Where does base flow come from\?/);
	assert.deepEqual([there.ready, toastWords(there)], [[], []]);
});

test("ready elsewhere (issue 916): files added to a class that is not open are told once when they are all in, not where the student sees them, nor when some were refused, stopped, or more are to come", () => {
	const paths = ["/a/one.pdf", "/a/two.pdf"];
	const adding = dropping(loaded, given.hydrology, ...paths).workspace;
	const elsewhere = pick(adding, given.cellBiology).workspace;
	const ended = run(elsewhere, ...paths.map((path) => finishedStep(1, path)), endOf(given.hydrology, paths)).workspace;
	assert.deepEqual([ended.ready, toastWords(ended)], [[], []], "the class list is not in yet");
	const listed = run(ended, libraryListed).workspace;
	assert.deepEqual(toastWords(listed), ["Your new files in Hydrology are ready."]);
	assert.deepEqual(markOf(listed, given.hydrology), [["New"], "Hydrology, new files"]);
	assert.equal(run(listed, libraryListed).workspace.ready.length, 1);
	const there = run(listed, clicked(only(openButtons(listed)))).workspace;
	assert.deepEqual([there.chosen, there.tab, there.ready, toastWords(there)], [given.hydrology, "files", [], []]);
	assert.deepEqual(pick(listed, given.hydrology).workspace.ready, [], "opening the class is enough");

	const one = run(pick(dropping(loaded, given.hydrology, "/a/one.pdf").workspace, given.cellBiology).workspace, endOf(given.hydrology, ["/a/one.pdf"]), libraryListed).workspace;
	assert.deepEqual(toastWords(one), ["Your new file in Hydrology is ready."]);

	const watching = run(adding, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "files" }, endOf(given.hydrology, paths), libraryListed).workspace;
	assert.deepEqual([watching.ready, openButtons(watching)], [[], []]);
	const refusedOne: Message = { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [{ file: "/a/one.pdf", imported: true, message: "" }, { file: "/a/two.pdf", imported: false, message: "Broken." }] } };
	for (const end of [refusedOne, endOf(given.hydrology, paths, true)]) {
		assert.deepEqual(run(elsewhere, end, libraryListed).workspace.ready, []);
	}
	const more = dropping(elsewhere, given.hydrology, "/a/three.pdf").workspace;
	assert.deepEqual(run(more, endOf(given.hydrology, paths), libraryListed).workspace.ready, [], "more files of the class are still to come");
});

test("ready elsewhere (issue 916): the notice and the marks follow a renamed class, and go with a deleted chat or class", () => {
	const answered = run(askingInConversation1(), { kind: "pick", className: given.cellBiology }, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) }).workspace;
	const renamed = run(answered, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.ok(toastWords(renamed).some((words) => words.includes("Your answer in Rivers is ready.")), toastWords(renamed).join());
	assert.equal(run(renamed, clicked(only(openButtons(renamed)))).workspace.chosen, "Rivers");
	for (const target of [{ kind: "chat", className: given.hydrology, conversation: 1 }, { kind: "class", name: given.hydrology }] as const) {
		const removing = run(answered, { kind: "remove", target }).workspace;
		assert.deepEqual(openButtons(removing), [], `${target.kind}: nothing to open while it is being deleted`);
		assert.ok(!toastWords(removing).some((words) => words.includes("is ready")), toastWords(removing).join());
		const id = noticesOf(removing).find((each) => each.undo !== undefined)?.id ?? -1;
		assert.deepEqual(run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace.ready, []);
	}
});

test("ready elsewhere (issue 916): the notice stays while the cursor or the pointer is on it, and beside an Undo both buttons are there", () => {
	const answered = run(askingInConversation1(), { kind: "pick", className: given.cellBiology }, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) }).workspace;
	const id = answered.toast?.id ?? -1;
	const held = run(answered, { kind: "attend", on: true }, { kind: "expired", id }).workspace;
	assert.deepEqual([heldByAttention(answered), openButtons(held).length], [false, 1]);
	const left = run(held, { kind: "attend", on: false });
	assert.deepEqual(left.requests, [{ call: "hold", id, ms: 7000 }]);
	assert.deepEqual(toastWords(run(left.workspace, { kind: "expired", id }).workspace), []);
	const deleted = run(run(askingInConversation1(), { kind: "pick", className: given.cellBiology }).workspace, { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }).workspace;
	const both = run(deleted, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) }).workspace;
	assert.equal(openButtons(both).length, 1);
	assert.equal(noticesOf(both).filter((each) => each.undo !== undefined).length, 1);
	const there = run(both, clicked(only(openButtons(both)))).workspace;
	assert.equal(noticesOf(there).filter((each) => each.undo !== undefined).length, 1, "the Undo stays");
	assert.ok(!toastWords(there).some((words) => words.includes("is ready")), toastWords(there).join());
});

test("ready elsewhere (issue 916): a question that failed or was stopped while another chat was open keeps its place above a newer answer", () => {
	for (const end of [given.askProblem, { shown: "cancelled" as const }]) {
		const back = run(run(openedChat(askingInConversation1(), 2), { kind: "asked", view: end }).workspace, { kind: "chat", className: given.hydrology, conversation: 1 });
		const there = shownAgain(back, 1);
		const later = run(ask(there, "And in spring?").workspace, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in spring?" }, 1) }).workspace;
		assert.deepEqual(questions(view(later)), [given.grounded.question, "And in winter?", "And in spring?"], end.shown);
	}
});

test("ready elsewhere (issue 916): two answers told beside one Undo share its notice, and Open goes to the latest, then to the one left", () => {
	const inWinter = { ...given.grounded, question: "And in winter?" };
	const deleted = run(askingInConversation1(), { kind: "pick", className: given.cellBiology }, { kind: "remove", target: { kind: "chat", className: given.cellBiology, conversation: 1 } }, { kind: "asked", view: given.answered(inWinter, 1) }).workspace;
	const asked = ask(deleted, "What is a cell wall?").workspace;
	const both = run(asked, { kind: "home" }, { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 6, notice: null, reply: given.grounded } }).workspace;
	assert.equal(noticesOf(both).length, 1);
	const latest = run(both, clicked(only(openButtons(both)))).workspace;
	assert.equal(latest.chosen, given.cellBiology);
	assert.equal(only(openButtons(latest)).attrs["aria-label"], "Open: Your answer in Hydrology is ready.");
	const left = run(latest, clicked(only(openButtons(latest)))).workspace;
	assert.deepEqual([left.chosen, openButtons(left)], [given.hydrology, []]);
});

test("ready elsewhere (issue 916): a deleted chat takes the mark off its class at once, and Undo brings it back", () => {
	const answered = run(askingInConversation1(), { kind: "pick", className: given.cellBiology }, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) }).workspace;
	const removing = run(answered, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	assert.deepEqual(markOf(removing, given.hydrology), [[], undefined]);
	assert.deepEqual(markOf(run(removing, { kind: "undo" }).workspace, given.hydrology), [["New"], "Hydrology, new reply"]);
});

const typedBox = (now: Workspace): string | undefined => withClass(view(now), "tryi")[0]?.attrs["value"];
const answerBox = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.attrs["placeholder"] === "Answer from memory")));
const nextStart = (now: Workspace, library = given.library): Workspace => run({ ...opening, drafts: now.drafts }, { kind: "classes", view: library }).workspace;
const chat4 = (now: Workspace, className: string = given.hydrology, conversation = 4, reply = given.solvedExample): Workspace => {
	const loading = run(pick(now, className).workspace, { kind: "chat", className, conversation });
	return run(loading.workspace, { kind: "shown", className, ticket: lastTicket(loading.requests), view: { shown: "conversation", className, conversation, replies: [reply] } }).workspace;
};
const tries: Message = { kind: "tried", reply: 0, answer: "0.3 million" };
const checks: Message = { kind: "check", reply: 0, answer: "0.3 million" };
const checkedWith = (view: Extract<Message, { kind: "checked" }>["view"]): Message => ({ kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view });
const notesCard: ReviewCard = { ...infiltrationCard, documentId: notesId };
const reviewOf = (now: Workspace, cards: ReviewCard[], className: string = given.hydrology, topic?: { title: string; scope: { file: string; firstPage: number; lastPage: number } }): Workspace => {
	const begun = run(pick(now, className).workspace, { kind: "tab", tab: "review" }, { kind: "review", message: { kind: "begin", className, ...(topic === undefined ? {} : { topic }) } });
	return run(begun.workspace, { kind: "review", message: { kind: "started", ticket: begun.workspace.review.ticket, view: { shown: "started", className, cards, total: cards.length, trouble: null } } }).workspace;
};
const typesAnswer = (answer: string): Message => ({ kind: "review", message: { kind: "typed", answer } });

test("next start: an answer typed under a worked example or a practice problem is back in its box, only there, also when it was being checked or could not be", () => {
	for (const reply of [given.solvedExample, given.practiceProblem]) {
		const typing = run(workingOut(afterAnswers(reply)), tries).workspace;
		const lost = run(typing, checks).workspace;
		for (const now of [typing, lost, run(lost, checkedWith({ shown: "problem", message: "Claude is busy." })).workspace]) {
			const back = nextStart(now);
			assert.equal(typedBox(chat4(back, given.hydrology, 4, reply)), "0.3 million");
			assert.equal(typedBox(chat4(back, given.hydrology, 3, reply)), undefined);
			assert.equal(typedBox(chat4(back, given.cellBiology, 4, reply)), undefined);
			assert.equal(inBox(pick(back, given.hydrology).workspace), "");
		}
		const back = chat4(nextStart(typing), given.hydrology, 4, reply);
		const erased = run(back, { kind: "tried", reply: 0, answer: "" }).workspace;
		assert.equal(typedBox(erased), "", "the box went away while it was in use");
		assert.deepEqual(erased.drafts, {});
	}
});

test("next start: an answer that was graded is not back, but words typed since are, and so is one being checked again", () => {
	const checking = run(workingOut(afterAnswers(given.solvedExample)), tries, checks).workspace;
	const right = checkedWith({ shown: "checked", verdict: "correct", feedback: "" });
	const wrong = checkedWith({ shown: "checked", verdict: "not yet", feedback: "" });
	assert.deepEqual(run(checking, right).workspace.drafts, {});
	const graded = run(checking, wrong).workspace;
	assert.deepEqual(graded.drafts, {});
	assert.equal(typedBox(graded), "0.3 million");
	assert.deepEqual(run(graded, { kind: "reveal", reply: 0 }).workspace.drafts, {});
	assert.equal(typedBox(chat4(nextStart(run(graded, checks).workspace))), "0.3 million");
	const newer: Message = { kind: "tried", reply: 0, answer: "0.2 million" };
	assert.equal(typedBox(chat4(nextStart(run(checking, newer, wrong).workspace))), "0.2 million");
	assert.deepEqual(run(checking, newer, right).workspace.drafts, {});
});

test("typed answers follow a moved chat and a renamed class, and go with a deleted chat or class once Undo is over", () => {
	const typing = run(workingOut(afterAnswers(given.solvedExample)), tries).workspace;
	const moved = nextStart(run(typing, ...chatMoved(given.hydrology, 4, given.cellBiology, 7)).workspace);
	assert.equal(typedBox(chat4(moved, given.cellBiology, 7)), "0.3 million");
	assert.equal(typedBox(chat4(moved)), undefined);
	const both = run(reviewOf(typing, [notesCard]), typesAnswer("soil")).workspace;
	const renamed = run(both, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.ok(Object.keys(renamed.drafts).length === 2 && Object.keys(renamed.drafts).every((key) => key.startsWith("Rivers\u0000")));

	for (const [target, left] of [[chatIn(given.hydrology, 4), 1], [classTarget(given.hydrology), 0]] as const) {
		const removing = run(both, { kind: "remove", target }).workspace;
		assert.equal(Object.keys(removing.drafts).length, 2);
		const id = removing.pending[0]?.id ?? 0;
		assert.equal(Object.keys(run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace.drafts).length, left);
	}
});

test("next start: words of a chat, a class or a file that is gone are dropped, and the others stay", () => {
	const drafts = {
		[given.hydrology]: "What is ba",
		[`${given.hydrology}\u00003\u00000`]: "kept",
		[`${given.hydrology}\u00004\u00000`]: "chat gone",
		[`${given.hydrology}\u0000?21\u0000${notesId}`]: "kept",
		[`${given.hydrology}\u0000?22\u0000d-gone`]: "file gone",
		[`Geology\u00001\u00000`]: "class gone",
		[`${given.cellBiology}\u00004\u00000`]: "not listed yet",
	};
	const back = run({ ...opening, drafts }, { kind: "classes", view: given.library }, { kind: "launch" });
	const ticket = back.requests.flatMap((each) => (each.call === "listConversations" && each.className === given.hydrology ? [each.ticket] : []))[0] ?? 0;
	const listed = run(back.workspace, { kind: "listed", className: given.hydrology, ticket, view: given.hydrologyConversations }).workspace;
	assert.deepEqual(Object.values(listed.drafts), ["What is ba", "kept", "kept", "not listed yet"]);
});

test("next start: a review answer is back when its question is asked again, in Review or in a quiz, also when it was being checked, and not once it was graded", () => {
	const typing = run(reviewOf(loaded, [notesCard]), typesAnswer("soil")).workspace;
	const checking = run(typing, answerCard).workspace;
	const quiz = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 7 } };
	for (const now of [typing, checking]) {
		const back = nextStart(now);
		assert.equal(answerBox(reviewOf(back, [notesCard])), "soil");
		assert.equal(answerBox(reviewOf(back, [notesCard], given.hydrology, quiz)), "soil");
		assert.equal(answerBox(reviewOf(back, [{ ...notesCard, id: 99 }])), "");
		assert.equal(answerBox(reviewOf(back, [notesCard], given.cellBiology)), "");
	}
	const second = { ...notesCard, id: 22 };
	const both = run(reviewOf(nextStart(typing), [second, notesCard]), typesAnswer("rain"), answerCard).workspace;
	const graded: Message = { kind: "review", message: { kind: "graded", ticket: 1, view: { shown: "result", className: given.hydrology, question: 22, outcome: "missed", quote: "", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: notesCard.passageId, days: 1 } } };
	const next = run(both, graded).workspace;
	assert.equal(answerBox(next), "rain", "the graded answer left the screen");
	assert.deepEqual(Object.values(next.drafts), ["soil"]);
	assert.equal(answerBox(run(next, { kind: "review", message: { kind: "next" } }).workspace), "soil");
	const erased = run(reviewOf(nextStart(typing), [notesCard]), typesAnswer("")).workspace;
	assert.deepEqual([answerBox(erased), erased.drafts], ["", {}]);
});

test("a review answer goes with its deleted file, and one graded as Fathom was killed is dropped when Review no longer asks it", () => {
	const typing = run(reviewOf(loaded, [notesCard]), typesAnswer("soil")).workspace;
	const removing = run(typing, { kind: "remove", target: notesFile }).workspace;
	const id = removing.pending[0]?.id ?? 0;
	assert.equal(Object.keys(removing.drafts).length, 1);
	assert.deepEqual(run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace.drafts, {});

	const counted = run(nextStart(typing), { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ name: given.hydrology, due: 1, daily: 2, minutes: 5, total: 6, totalMinutes: 5, topics: [], week: [], next: null, minutesFor: [] }] } } }).workspace;
	const [other, third] = [{ ...notesCard, id: 22 }, { ...notesCard, id: 23 }];
	assert.deepEqual(reviewOf(counted, [other]).drafts, {});
	assert.equal(Object.keys(reviewOf(counted, [other, third]).drafts).length, 1, "a question that may still be due lost its words");
	assert.equal(Object.keys(reviewOf(counted, [other], given.hydrology, { title: "Runoff", scope: { file: "watershed-notes.pdf", firstPage: 1, lastPage: 2 } }).drafts).length, 1);
});

test("Review and a quiz that hold the same question show the same typed words, also when they are extended or erased, and each question its own", () => {
	const quizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 7 } };
	const second = { ...notesCard, id: 22 };
	const end: Message = { kind: "review", message: { kind: "end" } };
	const inReview = (now: Workspace): Workspace => run(now, { kind: "tab", tab: "ask" }, { kind: "tab", tab: "review" }).workspace;
	const quiz = reviewOf(run(reviewOf(loaded, [notesCard, second]), typesAnswer("soil soaks")).workspace, [notesCard, second], given.hydrology, quizTopic);
	assert.equal(answerBox(quiz), "soil soaks");
	for (const words of ["soil soaks up rain", ""]) {
		assert.equal(answerBox(inReview(run(quiz, typesAnswer(words), end).workspace)), words);
	}
	const graded: Message = { kind: "review", message: { kind: "graded", ticket: quiz.review.ticket, view: { shown: "result", className: given.hydrology, question: notesCard.id, outcome: "missed", quote: "", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: notesCard.passageId, days: 1 } } };
	const later = run(quiz, answerCard, graded, { kind: "review", message: { kind: "next" } }, typesAnswer("s"), typesAnswer("so"), typesAnswer("soil"), end).workspace;
	assert.equal(answerBox(inReview(later)), "soil");
});

test("starting Review with few questions due keeps the words of a quiz put aside on a question that is not due", () => {
	const counted = run(loaded, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ name: given.hydrology, due: 1, daily: 2, minutes: 5, total: 6, totalMinutes: 5, topics: [], week: [], next: null, minutesFor: [] }] } } }).workspace;
	const quiz = run(reviewOf(counted, [notesCard], given.hydrology, { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 7 } }), typesAnswer("soil")).workspace;
	const review = reviewOf(quiz, [{ ...notesCard, id: 22 }]);
	assert.deepEqual([review.review.aside.map((each) => each.typed), Object.values(review.drafts)], [["soil"], ["soil"]]);
});

test("a chat moved onto a number that still has old words, or a class renamed to a name that has, brings only its own", () => {
	const typing = run(workingOut(afterAnswers(given.solvedExample)), tries).workspace;
	const stale = `${given.cellBiology}\u00007\u00003`;
	const moved = run({ ...typing, drafts: { ...typing.drafts, [stale]: "old", [`${given.cellBiology}\u000077\u00003`]: "other chat" } }, ...chatMoved(given.hydrology, 4, given.cellBiology, 7)).workspace;
	assert.deepEqual(Object.values(moved.drafts).sort(), ["0.3 million", "other chat"]);
	const renamed = run({ ...typing, drafts: { ...typing.drafts, ["Rivers\u00001\u00000"]: "old" } }, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(Object.values(renamed.drafts), ["0.3 million"]);
});

test("next start: an answer whose check was stopped is back in its box, under an example and in Review, and picked files stay with the class they were picked for", () => {
	const checking = run(workingOut(afterAnswers(given.solvedExample)), tries, checks).workspace;
	const stopped = run(checking, { kind: "stopTry", reply: 0 }, checkedWith({ shown: "cancelled" })).workspace;
	assert.equal(typedBox(chat4(nextStart(stopped))), "0.3 million");
	const review = run(reviewOf(loaded, [notesCard]), typesAnswer("soil"), answerCard).workspace;
	const back = run(review, { kind: "review", message: { kind: "stopCheck" } }, { kind: "review", message: { kind: "graded", ticket: review.review.ticket, view: { shown: "cancelled" } } }).workspace;
	assert.equal(answerBox(reviewOf(nextStart(back), [notesCard])), "soil");
	const aimed = { ...stopped, drafts: { ...stopped.drafts, [given.hydrology]: "What is ba" }, aimed: { [given.hydrology]: [notesId] } };
	assert.deepEqual(draftsToKeep(aimed), { ...stopped.drafts, [given.hydrology]: { words: "What is ba", files: [notesId] } });
});

test("an answer typed in a chat read while a question is answered in another (issue 916) stays with its chat, and the question with its own, also over a quit", () => {
	const typing = run(workingOut(chat4(askingInConversation1())), tries).workspace;
	assert.equal(unanswered(typing)?.conversation, 1);
	const back = nextStart(typing);
	assert.equal(typedBox(chat4(back)), "0.3 million");
	assert.equal(typedBox(chat4(back, given.hydrology, 1)), undefined);
	const answered = run(typing, { kind: "asked", view: given.answered({ ...given.solvedExample, question: "And in winter?" }, 1) }).workspace;
	assert.deepEqual([typedBox(answered), answered.drafts], ["0.3 million", typing.drafts]);
	const there = run(answered, clicked(only(openButtons(answered)))).workspace;
	assert.equal(typedBox(chat4(there, given.hydrology, 1)), undefined);
});

test("files and a review that wait for an answer left in another chat say so, and the answer and then the files are each told once as ready, with Open beside the Undo that is out (issues 915 and 916)", () => {
	const reply = { ...given.grounded, question: "And in winter?" };
	const writing = run(askingInConversation1(), { kind: "stage", stage: { stage: "writing" } }).workspace;
	const waiting = pick(dropping(openedChat(writing, 2), given.cellBiology, "/a/cells.pdf").workspace, given.hydrology).workspace;
	assert.deepEqual(linesOf(waiting), [`Files for ${given.cellBiology}1 file waiting for an answerStop`]);
	const review = run(waiting, { kind: "review", message: { kind: "begin", className: given.hydrology } }, { kind: "tab", tab: "review" }).workspace;
	assert.equal(texts(only(withClass(view(review), "review-session"))), "Waiting for an answer to finish\u2026Cancel");

	const answered = run(waiting, { kind: "asked", view: given.answered(reply, 1) }).workspace;
	assert.deepEqual(toastWords(answered), ["Your answer in another chat is ready."]);
	assert.equal(answered.announcement.match(/Answer ready/g)?.length, 1);
	assert.match(answered.announcement, new RegExp(`Adding 1 file to ${given.cellBiology}\\.`));
	const remove = (target: Target): Message => ({ kind: "remove", target });
	const twoUndos = run(pick(dropping(run(openedChat(writing, 2), remove({ kind: "chat", className: given.cellBiology, conversation: 1 })).workspace, given.cellBiology, "/a/cells.pdf").workspace, given.hydrology).workspace, remove({ kind: "class", name: "Medieval Trade" })).workspace;
	const filed = run(twoUndos, { kind: "asked", view: given.answered(reply, 1) }, finishedStep(1, "/a/cells.pdf"), endOf(given.cellBiology, ["/a/cells.pdf"]), libraryListed).workspace;
	const told = toastWords(filed);
	for (const once of ["Your answer in another chat is ready.", `Your new file in ${given.cellBiology} is ready.`, "Deleted Medieval Trade"]) {
		assert.equal(told.join(" ").split(once).length, 2, `${once} in ${told.join(" | ")}`);
	}
	assert.deepEqual(withClass(view(filed), "toast").map((each) => [withClass(each, "toast-open").length, nodes(each, ({ attrs }) => String(attrs["aria-label"]).startsWith("Undo")).length, withClass(each, "toast-more").map(texts)]), [[1, 1, ["1 more"]], [0, 1, []]]);
	assert.equal(run(filed, libraryListed).workspace.ready.length, 2);
});

test("stop: the words that the question is back in the box stay when another chat or a new chat of its class is opened, whose box holds it too, and go once it is changed there (issues 915 and 916)", () => {
	const words = "Stopped. Your question is back in the message box.";
	const back = run(askingInConversation1(), { kind: "stopAsk" }, cancelled).workspace;
	for (const there of [openedChat(back, 2), run(back, { kind: "fresh" }).workspace]) {
		assert.deepEqual([toastWords(there), inBox(there)], [[words], "And in winter?"]);
		assert.deepEqual(toastWords(run(there, { kind: "draft", question: "And in spring?" }).workspace), []);
	}
	const guided = twoSteps(run(inHydrology, { kind: "guideStart", question: "What is base flow?" }).workspace);
	const beside = run(ask(run(guided, { kind: "fresh" }).workspace, "And in winter?").workspace, { kind: "stopAsk" }, cancelled).workspace;
	assert.deepEqual([toastWords(beside), inBox(beside)], [[words], "And in winter?"]);
	const inGuide = run(beside, clicked(guidedRow(beside))).workspace;
	assert.deepEqual([toastWords(inGuide), inBox(inGuide)], [[], ""], "a guide's box holds its try");
	const away = run(openedChat(askingInConversation1(), 2), { kind: "stopAsk" }, cancelled).workspace;
	assert.deepEqual([toastWords(away), inBox(away)], [["Stopped. Your question is kept in its own chat."], ""]);
});

const lotEnds = (batch: number, className: string, good: string[], broken: string[] = []): Message[] => {
	const files = [...good.map((name) => ({ file: `/a/${name}`, imported: true, message: "" })), ...broken.map((name) => ({ file: `/a/${name}`, imported: false, message: "Broken." }))];
	return [...files.map(({ file, imported }) => finishedStep(batch, file, imported)), { kind: "imported", view: { shown: "done", stopped: false, className, files } }, libraryListed];
};
const refusedWords = (name: string, className: string): string => `\u201c${name}\u201d was not added to ${className}. See Files in that class.`;
const fileReady = (className: string): string => `Your new file in ${className} is ready.`;
const lots = (...drops: [string, ...string[]][]): Workspace => run(drops.reduce((now, [name, ...files]) => dropping(now, name, ...files.map((file) => `/a/${file}`)).workspace, loaded), { kind: "home" }).workspace;

test("a file that was not added stays told when files of another class are ready or refused: the words stand together, each is said once, the time starts again, and Open goes to the files that are ready (issue 915)", () => {
	const both = lots([given.hydrology, "broken.pdf"], [medieval, "towns.pdf"], [given.cellBiology, "torn.pdf"]);
	const first = run(both, ...lotEnds(1, given.hydrology, [], ["broken.pdf"])).workspace;
	assert.deepEqual([toastWords(first), openButtons(first)], [[refusedWords("broken.pdf", given.hydrology)], []]);
	const second = run(first, ...lotEnds(2, medieval, ["towns.pdf"]));
	const together = `${refusedWords("broken.pdf", given.hydrology)} ${fileReady(medieval)}`;
	assert.deepEqual(toastWords(second.workspace), [together]);
	assert.doesNotMatch(second.workspace.announcement, /broken|is ready/);
	const id = second.workspace.toast?.id ?? -1;
	assert.deepEqual(second.requests.filter((each) => each.call === "hold"), [{ call: "hold", id, ms: 7000 }]);
	assert.deepEqual(toastWords(run(second.workspace, { kind: "expired", id }).workspace), [together], "the first seven seconds do not end it");
	assert.deepEqual(toastWords(run(second.workspace, { kind: "expired", id }, { kind: "expired", id }).workspace), []);

	const third = run(second.workspace, ...lotEnds(3, given.cellBiology, [], ["torn.pdf"])).workspace;
	assert.deepEqual(toastWords(third), [`${together} ${refusedWords("torn.pdf", given.cellBiology)}`]);
	const there = run(third, clicked(only(openButtons(third)))).workspace;
	assert.deepEqual([there.chosen, there.tab, toastWords(there), openButtons(there)], [medieval, "files", [`${refusedWords("broken.pdf", given.hydrology)} ${refusedWords("torn.pdf", given.cellBiology)}`], []]);
	const renamed = run(second.workspace, { kind: "renamed-class", name: medieval, view: { shown: "renamed", name: "Trade" } }).workspace;
	assert.equal(run(renamed, clicked(only(openButtons(renamed)))).workspace.chosen, "Trade");
	assert.match(toastWords(renamed).join(), /not added to Hydrology.*Your new file in Trade is ready\./);
});

test("a file that was not added stays told beside other words, and under a delete (issue 915)", () => {
	const refused = run(lots([given.hydrology, "broken.pdf"]), ...lotEnds(1, given.hydrology, [], ["broken.pdf"])).workspace;
	const words = refusedWords("broken.pdf", given.hydrology);
	const unread = run(refused, { kind: "questionProblem", action: "draft" }).workspace;
	assert.equal(toastWords(unread).length, 1);
	assert.ok(toastWords(unread)[0]?.startsWith(`${words} `), toastWords(unread).join());
	assert.ok(!unread.announcement.includes("broken.pdf"), unread.announcement);
	const deleted = run(refused, { kind: "remove", target: { kind: "class", name: medieval } }).workspace;
	assert.deepEqual(noticesOf(deleted).map((each) => each.text), [words, "Deleted Medieval Trade"]);
	assert.deepEqual(noticesOf(run(deleted, { kind: "expired", id: refused.toast?.id ?? -1 }).workspace).map((each) => each.text), ["Deleted Medieval Trade"]);
});

test("a notice about files grows to three messages at most: ready files, which the class list marks, make room first, then the oldest, and nothing is said again (issue 915)", () => {
	const four = lots([given.hydrology, "a.pdf"], [medieval, "b.pdf"], [given.cellBiology, "c.pdf"], [given.hydrology, "d.pdf"], [given.cellBiology, "e.pdf"]);
	const three = run(four, ...lotEnds(1, given.hydrology, [], ["a.pdf"]), ...lotEnds(2, medieval, ["b.pdf"]), ...lotEnds(3, given.cellBiology, [], ["c.pdf"])).workspace;
	const next = run(three, ...lotEnds(4, given.hydrology, [], ["d.pdf"])).workspace;
	assert.deepEqual(toastWords(next), [[refusedWords("a.pdf", given.hydrology), refusedWords("c.pdf", given.cellBiology), refusedWords("d.pdf", given.hydrology)].join(" ")]);
	assert.deepEqual([openButtons(next), markOf(next, medieval)[0]], [[], ["New"]]);
	assert.doesNotMatch(next.announcement, /[ac]\.pdf/);
	const last = run(next, ...lotEnds(5, given.cellBiology, [], ["e.pdf"])).workspace;
	assert.deepEqual(toastWords(last), [[refusedWords("c.pdf", given.cellBiology), refusedWords("d.pdf", given.hydrology), refusedWords("e.pdf", given.cellBiology)].join(" ")]);

	const other = run(last, { kind: "questionProblem", action: "draft" }).workspace;
	const said = noticesOf(other)[0]?.text ?? "";
	assert.ok(said.startsWith(refusedWords("d.pdf", given.hydrology)) && !other.announcement.includes(".pdf"), `${said} | ${other.announcement}`);
});

test("files of one class that are ready twice in a row are told the second time too, once, also beside a file that was not added (issues 915 and 916)", () => {
	const twice = lots([given.hydrology, "broken.pdf"], [medieval, "towns.pdf"]);
	for (const [from, before] of [[twice, `${refusedWords("broken.pdf", given.hydrology)} `], [lots([given.cellBiology, "x.pdf"], [medieval, "towns.pdf"]), ""]] as const) {
		const start = before === "" ? lotEnds(1, given.cellBiology, []) : lotEnds(1, given.hydrology, [], ["broken.pdf"]);
		const once = run(from, ...start, ...lotEnds(2, medieval, ["towns.pdf"])).workspace;
		assert.deepEqual(toastWords(once), [`${before}${fileReady(medieval)}`]);
		const again = run(dropping(once, medieval, "/a/ports.pdf").workspace, { kind: "home" }, ...lotEnds(3, medieval, ["ports.pdf"])).workspace;
		assert.deepEqual(toastWords(again), [`${before}${fileReady(medieval)}`]);
		const there = run(again, clicked(only(openButtons(again)))).workspace;
		assert.deepEqual([there.chosen, there.ready], [medieval, []]);
	}
});

const waitsHere = "Sends when this answer is ready";
const nextLines = (now: Workspace): string[] => withClass(view(now), "still-answering").flatMap((each) => each.children.map(texts)).filter((words) => words !== "");
const askedOf = (requests: Request[]): string[] => requests.flatMap((each) => (each.call === "ask" ? [`${each.className} ${String(each.conversation)}: ${each.question}`] : each.call === "guide" ? [`${each.className} guide: ${each.question}`] : []));
const typeAndSend = (now: Workspace, question: string): { workspace: Workspace; requests: Request[] } => run(now, { kind: "draft", question }, { kind: "send", question });

function thenNext(now: Workspace, ...messages: Message[]): { workspace: Workspace; requests: Request[]; told: string } {
	const ended = run(now, ...messages);
	const next = run(ended.workspace, { kind: "sendNext" });
	assert.equal(next.workspace.announcement, ended.workspace.announcement, "sending it says nothing more");
	return { workspace: next.workspace, requests: [...ended.requests, ...next.requests], told: ended.workspace.announcement };
}

const nextInConversation1 = (...first: Message[]): Workspace => typeAndSend(run(inConversation1(), ...first, { kind: "pick", className: given.cellBiology }, { kind: "ask", question: "What is a cell?" }, { kind: "pick", className: given.hydrology }).workspace, "And in summer?").workspace;
const cellAnswer: Message = { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 7, notice: null, reply: { ...given.grounded, question: "What is a cell?" } } };
const winterAnswer: Message = { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) };

test("next question: sent while an answer is being written it waits in the box, says so once, and goes by itself to the same chat when the answer is in", () => {
	const waiting = typeAndSend(askingInConversation1(), "And in summer?");
	assert.deepEqual([askedOf(waiting.requests), inBox(waiting.workspace), nextLines(waiting.workspace), waiting.workspace.announcement], [[], "And in summer?", [waitsHere, "Don\u2019t send yet"], "Your question waits. It is sent when this answer is ready."]);
	assert.equal(withClass(view(waiting.workspace), "stop-answer").length, 1);
	assert.equal(run(waiting.workspace, { kind: "send", question: "And in summer?" }).workspace, waiting.workspace, "a second press changes nothing");
	assert.deepEqual(draftsToKeep(waiting.workspace), { [given.hydrology]: "And in summer?" }, "a quit keeps the words");
	assert.equal(unanswered(waiting.workspace)?.question, "And in winter?");

	const { workspace, requests, told } = thenNext(waiting.workspace, winterAnswer);
	assert.deepEqual([askedOf(requests), told, inBox(workspace), workspace.next], [["Hydrology 1: And in summer?"], "Answer ready, 2 sources. Your next question was sent.", "", undefined]);
	assert.equal(unanswered(workspace)?.question, "And in summer?", "the sent question is kept for a quit");
	assert.deepEqual(questions(view(workspace)).slice(-2), ["And in winter?", "And in summer?"]);
	assert.deepEqual(run(workspace, { kind: "sendNext" }).requests, []);
});

test("next question: the first answer of a new chat gives that chat its number, and the waiting question follows it there", () => {
	const waiting = typeAndSend(ask(inHydrology, "What is base flow?").workspace, "And in summer?").workspace;
	const { requests, workspace } = thenNext(waiting, { kind: "asked", view: given.answered(given.grounded, 4) });
	assert.deepEqual([askedOf(requests), talkOf(workspace, given.hydrology).conversation], [["Hydrology 4: And in summer?"], 4]);
});

test("next question: any edit, by hand or by voice, or Don't send yet takes it back with the words left in the box, and it is said once", () => {
	const waiting = typeAndSend(askingInConversation1(), "And in summer?").workspace;
	const ways: [string, Workspace, string][] = [
		["And in summer? Or", run(waiting, { kind: "draft", question: "And in summer? Or" }).workspace, "Your question no longer waits. Press Return to send it."],
		["", run(waiting, { kind: "draft", question: "" }).workspace, "Your question no longer waits."],
		["And in summer?", run(waiting, clicked(button(view(waiting), "Don\u2019t send yet"))).workspace, "Your question no longer waits. Press Return to send it."],
		["And in summer? Spoken", run(withWords(waiting, given.hydrology, "And in summer? Spoken"), { kind: "late" }).workspace, "Your question no longer waits. Press Return to send it."],
	];
	for (const [words, back, told] of ways) {
		assert.deepEqual([inBox(back), back.next, back.announcement, nextLines(back)], [words, undefined, told, []]);
		assert.deepEqual(askedOf(thenNext(back, winterAnswer).requests), []);
	}
	const typedOn = run(waiting, { kind: "draft", question: "And in summer? O" }, { kind: "draft", question: "And in summer? Or" }).workspace;
	assert.equal(typedOn.announcement, "Your question no longer waits. Press Return to send it.");
});

test("next question: one for another class says where the answer is being written, and is sent there with the page on show left alone", () => {
	const biology = pick(askingInConversation1(), given.cellBiology).workspace;
	assert.equal(sendButton(biology).attrs["disabled"], undefined);
	const waiting = typeAndSend(biology, "What is a cell?").workspace;
	assert.deepEqual([nextLines(waiting), sendButton(waiting).attrs["disabled"], withClass(view(waiting), "stop-answer").length], [["Sends when your answer in Hydrology is ready", "Don\u2019t send yet"], "", 1]);
	assert.equal(waiting.announcement, "Your question waits. It is sent when your answer in Hydrology is ready.");

	const onFiles = run(waiting, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "files" }).workspace;
	const guideNext = run(typeAndSend(run(biology, { kind: "mode", mode: "guide" }).workspace, "What is a cell?").workspace, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "files" }).workspace;
	for (const [mode, from] of [["answer", onFiles], ["guide", guideNext]] as const) {
		const { workspace, requests, told } = thenNext(from, winterAnswer);
		assert.deepEqual([askedOf(requests), workspace.chosen, workspace.tab, draftOf(workspace, given.cellBiology)], [[mode === "guide" ? "Cell Biology guide: What is a cell?" : "Cell Biology null: What is a cell?"], given.hydrology, "files", ""]);
		assert.match(told, / Your next question in Cell Biology was sent\.$/);
	}
});

test("next question: only one waits, so another from a second class is refused with a word and neither is lost", () => {
	const waiting = typeAndSend(askingInConversation1(), "And in summer?").workspace;
	const second = typeAndSend(pick(waiting, given.cellBiology).workspace, "What is a cell?").workspace;
	assert.deepEqual([toastWords(second), second.next?.className, inBox(second)], [["Only one question can wait. Your question in Hydrology goes first."], given.hydrology, "What is a cell?"]);
	assert.deepEqual(askedOf(thenNext(second, winterAnswer).requests), ["Hydrology 1: And in summer?"]);
});

test("next question: after Stop it still goes, and the stopped question is kept on its card, never joined to it", () => {
	const waiting = typeAndSend(askingInConversation1(), "And in summer?").workspace;
	const stopping = run(waiting, { kind: "stopAsk" }, { kind: "stopAsk" });
	assert.deepEqual([stopping.requests.length, nextLines(stopping.workspace)[0]], [1, "Sends as soon as this has stopped"]);
	const { workspace, requests, told } = thenNext(stopping.workspace, cancelled);
	assert.deepEqual([askedOf(requests), told], [["Hydrology 1: And in summer?"], "Stopped. Your question is kept in the chat. Your next question was sent."]);
	assert.deepEqual(failedHere(workspace, given.hydrology).map((each) => each.question), ["And in winter?"]);

	const same = thenNext(run(typeAndSend(askingInConversation1(), "And in winter?").workspace, { kind: "stopAsk" }).workspace, cancelled);
	assert.deepEqual([askedOf(same.requests), same.told, failedHere(same.workspace, given.hydrology)], [["Hydrology 1: And in winter?"], "Stopped. Your next question was sent.", []]);

	const example = run(inConversation1(), { kind: "mode", mode: "example" }, { kind: "ask", question: "Slope" }, { kind: "mode", mode: "answer" }, { kind: "pick", className: given.cellBiology }).workspace;
	const back = run(typeAndSend(example, "What is a cell?").workspace, { kind: "pick", className: given.hydrology }, { kind: "stopAsk" }).workspace;
	const sentPlain = thenNext(back, cancelled);
	assert.deepEqual(sentPlain.requests.flatMap((each) => (each.call === "ask" ? [each.mode] : [])), [undefined], "the stopped question's mode is not taken over");
});

test("next question: when the answer fails it stays in the box, and the one announcement and a notice say that it was not sent", () => {
	const failed: Message = { kind: "asked", view: { shown: "problem", message: "Claude is busy." } };
	const waiting = typeAndSend(askingInConversation1(), "And in summer?").workspace;
	const here = thenNext(waiting, failed);
	assert.deepEqual([askedOf(here.requests), inBox(here.workspace), toastWords(here.workspace), here.told], [[], "And in summer?", ["Your next question was not sent."], "Claude is busy. Your next question was not sent."]);
	assert.deepEqual(toastWords(run(here.workspace, { kind: "send", question: "And in summer?" }).workspace), []);

	const away = thenNext(pick(waiting, given.cellBiology).workspace, failed);
	assert.deepEqual([toastWords(away.workspace), away.told], [["Your question in Hydrology was not answered. Go back to it to try again. Your next question was not sent."], "Your question in Hydrology was not answered. Go back to it to try again. Your next question was not sent."]);
	assert.deepEqual(toastWords(pick(away.workspace, given.hydrology).workspace), ["Your next question was not sent."]);

	const other = thenNext(typeAndSend(pick(askingInConversation1(), given.cellBiology).workspace, "What is a cell?").workspace, { kind: "asked", view: { shown: "stopped", message: "The tutor stopped." } });
	assert.deepEqual([askedOf(other.requests), other.workspace.next, inBox(other.workspace)], [[], undefined, "What is a cell?"]);
});

test("next question: a guide's step holds it up from another chat, a try at a step being written is told to wait, and a step that could not be checked lets it go", () => {
	const guiding = started().workspace;
	const early = run(guiding, { kind: "draft", question: "It seeps up" }, { kind: "send", question: "It seeps up" }).workspace;
	assert.deepEqual([toastWords(early), early.next, inBox(early)], [["Wait for this step first."], undefined, "It seeps up"]);
	const waiting = typeAndSend({ ...newChatFrom(guiding), mode: "answer" }, "And in summer?").workspace;
	assert.equal(nextLines(waiting)[0], "Sends when the next step of your guide in another chat is ready");
	const { requests } = thenNext(waiting, { kind: "guided", view: { shown: "unchecked", className: given.hydrology, notice: null, reasons: [] } });
	assert.deepEqual(askedOf(requests), ["Hydrology null: And in summer?"]);
	const guide = typeAndSend(run(askingInConversation1(), { kind: "mode", mode: "guide" }).workspace, "And in summer?").workspace;
	assert.deepEqual(askedOf(thenNext(guide, winterAnswer).requests), ["Hydrology guide: And in summer?"]);
});

test("next question: opening another chat or a new one, deleting its chat or class, or moving its chat takes it back, and the words stay where they are", () => {
	const waiting = nextInConversation1();
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const ways: [string, Workspace][] = [
		["another chat", openedChat(waiting, 2)],
		["a new chat", newChatFrom(waiting)],
		["its chat deleted", run(waiting, { kind: "remove", target: chat }).workspace],
		["its class deleted", run(waiting, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace],
		["its class deleted and brought back", run(waiting, { kind: "remove", target: { kind: "class", name: given.hydrology } }, { kind: "undo" }).workspace],
		["its chat moved", run(waiting, { kind: "move-chat", className: given.hydrology, conversation: 1, to: "Medieval Trade" }).workspace],
	];
	for (const [how, back] of ways) {
		assert.deepEqual([back.next, draftOf(back, given.hydrology)], [undefined, "And in summer?"], how);
		assert.deepEqual(askedOf(thenNext(back, cellAnswer).requests), [], how);
		assert.equal((back.announcement.match(/no longer waits|was not sent/g) ?? []).length, how.includes("brought back") ? 0 : 1, how);
	}
	const inNewChat = typeAndSend(newChatFrom(askingInConversation1()), "And in summer?").workspace;
	assert.equal(nextLines(inNewChat)[0], "Sends when your answer in another chat is ready");
	assert.equal(newChatFrom(inNewChat).next, undefined, "another new chat is not the one it was meant for");
	const twoAway = run(waiting, { kind: "tab", tab: "map" }, { kind: "pick", className: given.cellBiology }, { kind: "home" }).workspace;
	assert.deepEqual(askedOf(thenNext(twoAway, cellAnswer).requests), ["Hydrology 1: And in summer?"]);
});

test("next question: a class that is being renamed holds it until the new name is saved, and it goes to the class under that name", () => {
	const waiting = nextInConversation1();
	const renaming = run(waiting, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Water" }).workspace;
	const answered = thenNext(renaming, cellAnswer);
	assert.deepEqual([askedOf(answered.requests), nextLines(answered.workspace)[0]], [[], "Sends when the change to this class is saved"]);
	const saved = thenNext(answered.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } });
	assert.deepEqual([askedOf(saved.requests), draftOf(saved.workspace, "Water")], [["Water 1: And in summer?"], ""]);
	assert.match(saved.told, /Your next question was sent\.$/);
});

test("next question: it goes only as it was left, so other picked files, a picked file deleted or another mode takes it back, and that is said once", () => {
	const [notes, slides] = ["d-1c0a", "d-9f42"];
	const aim = (id: string): Message => ({ kind: "aim", className: given.hydrology, id });
	const waiting = typeAndSend(run(askingInConversation1(), aim(notes)).workspace, "And in summer?").workspace;
	const sentNext = thenNext(waiting, winterAnswer).requests.find((each) => each.call === "ask");
	assert.deepEqual(sentNext?.files, [notes]);

	const noLonger = "Your question no longer waits. Press Return to send it.";
	const file: Target = { kind: "file", className: given.hydrology, id: notes, filename: "watershed-notes.pdf" };
	const ways: [string, Workspace, string, string[]][] = [
		["another file picked", run(waiting, aim(slides)).workspace, noLonger, []],
		["the file no longer picked", run(waiting, aim(notes)).workspace, noLonger, []],
		["another mode", run(waiting, { kind: "mode", mode: "example" }).workspace, noLonger, []],
		["another mode, picked in another class", run(waiting, { kind: "pick", className: given.cellBiology }, { kind: "mode", mode: "example" }).workspace, "Your next question in Hydrology was not sent.", ["Your next question in Hydrology was not sent."]],
		["the picked file deleted", run(nextInConversation1(aim(notes)), { kind: "tab", tab: "files" }, { kind: "remove", target: file }).workspace, "watershed-notes.pdf was removed, so questions search all files again. Your next question was not sent. Undo is available.", ["watershed-notes.pdf was removed, so questions search all files again. Your next question was not sent."]],
	];
	for (const [how, back, told, notices] of ways) {
		assert.deepEqual([back.next, draftOf(back, given.hydrology), back.announcement, toastWords(back)], [undefined, "And in summer?", told, notices], how);
		assert.deepEqual(askedOf(thenNext(back, back.asking?.className === given.hydrology ? winterAnswer : cellAnswer).requests), [], how);
	}
	const unpickedGone = run(nextInConversation1(aim(notes)), { kind: "remove", target: { ...file, id: slides, filename: "groundwater-week-5.pptx" } }).workspace;
	const held = thenNext(unpickedGone, cellAnswer).workspace;
	assert.equal(held.next?.question, "And in summer?", "a file it was not limited to does not take it back");
});

test("next question: while a file deleted in its class can still be brought back it waits on with the Undo and the notice of the answer both there, and goes by itself once the file is gone or back", () => {
	const slides: Target = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" };
	const landed = thenNext(run(nextInConversation1(), { kind: "remove", target: slides }).workspace, cellAnswer);
	const [notice] = noticesOf(landed.workspace);
	assert.deepEqual([askedOf(landed.requests), notice?.undo?.kind, notice?.text, nextLines(landed.workspace)], [[], "restore", "Deleted groundwater-week-5.pptx. Your answer in Cell Biology is ready.", ["Sends once Undo for the deleted file is gone", "Don\u2019t send yet"]]);
	const id = notice?.id ?? 0;
	const gone = thenNext(landed.workspace, ...Array.from({ length: notice?.holds ?? 1 }, (): Message => ({ kind: "expired", id })));
	assert.deepEqual(gone.requests.flatMap((each) => (each.call === "deleteFile" || each.call === "ask" ? [each.call] : [])), ["deleteFile", "ask"]);
	assert.match(gone.told, /Your next question was sent\.$/);
	const back = thenNext(landed.workspace, { kind: "undo", id });
	assert.deepEqual([askedOf(back.requests), filesOf(back.workspace, given.hydrology).length], [["Hydrology 1: And in summer?"], 2]);
	const sent = run(landed.workspace, { kind: "send", question: "And in summer?" });
	assert.deepEqual(askedOf(sent.requests), ["Hydrology 1: And in summer?"], "Return sends it at once");
	assert.doesNotMatch(sent.workspace.announcement, /no longer waits/);
	const quit = thenNext(landed.workspace, { kind: "closing" });
	assert.deepEqual([quit.requests.map((each) => each.call), quit.workspace.next, draftOf(quit.workspace, given.hydrology)], [["deleteFile"], undefined, "And in summer?"], "a quit deletes the file and sends nothing");

	const elsewhere = thenNext(pick(nextInConversation1(), "Medieval Trade").workspace, cellAnswer).workspace;
	assert.deepEqual(toastWords(elsewhere), ["Your answer in Cell Biology is ready."], "sending it leaves that notice there");
	assert.equal(withClass(view(elsewhere), "toast-open").length, 1);
});

test("next question: a stopped question with the same words but another mode or other files is kept on its card when the next one goes", () => {
	const example = run(inHydrology, { kind: "mode", mode: "example" }, { kind: "ask", question: "Slope" }, { kind: "mode", mode: "answer" }).workspace;
	const picked = run(inHydrology, { kind: "aim", className: given.hydrology, id: "d-1c0a" }, { kind: "ask", question: "Slope" }, { kind: "aim", className: given.hydrology, id: "d-1c0a" }).workspace;
	for (const [asked, mode, files] of [[example, "example", []], [picked, "answer", ["d-1c0a"]]] as const) {
		const { workspace, requests } = thenNext(typeAndSend(asked, "Slope").workspace, { kind: "stopAsk" }, cancelled);
		assert.deepEqual(askedOf(requests).length, 1);
		assert.deepEqual(failedHere(workspace, given.hydrology).map((each) => [each.question, each.mode, each.files]), [["Slope", mode, files]]);
	}
});

test("next question: that it was not sent is said each time, also while the notice of an earlier one is still there", () => {
	const failed: Message = { kind: "asked", view: { shown: "problem", message: "Claude is busy." } };
	const deleting = run(inHydrology, { kind: "remove", target: { kind: "class", name: "Medieval Trade" } }).workspace;
	const once = run(typeAndSend(ask(deleting, "One?").workspace, "Two?").workspace, failed).workspace;
	assert.equal(once.announcement, "Claude is busy. Your next question was not sent.");
	const twice = run({ ...ask(inHydrology, "Two?").workspace, toast: once.toast, earlier: once.earlier, pending: once.pending, ticket: once.ticket, questionsBack: once.questionsBack }, { kind: "draft", question: "Three?" }, { kind: "send", question: "Three?" }, failed).workspace;
	assert.equal(toastWords(twice).length, 1);
	assert.match(twice.announcement, /^Claude is busy\. Your next question was not sent\./);
});

test("next question: what is said names where it went when the finished answer was in another class or chat", () => {
	const biology = typeAndSend(pick(askingInConversation1(), given.cellBiology).workspace, "What is a cell?").workspace;
	assert.equal(thenNext(biology, winterAnswer).told, "Hydrology: Answer ready, 2 sources. Your next question in Cell Biology was sent.");
	const newChatNext = typeAndSend(newChatFrom(askingInConversation1()), "And in summer?").workspace;
	assert.match(thenNext(newChatNext, winterAnswer).told, /Your next question in this chat was sent\.$/);
	const failed = thenNext(biology, { kind: "asked", view: { shown: "problem", message: "Claude is busy." } });
	assert.match(failed.told, /Your next question in Cell Biology was not sent\.$/);
});

for (const name of ["constructor", "__proto__", "toString"]) {
	test(`a library that already holds a class named ${name} opens, and the class can be used, renamed and deleted`, () => {
		const held: ClassesView = { shown: "classes", classes: [{ name, pair: 0, files: [notesNow], pagesCited: 0 }, { name: "Rivers", pair: 1, files: [], pagesCited: 0 }] };
		const start = run({ ...opening, ...fromKept({}) }, { kind: "classes", view: held }, { kind: "launch" });
		const asksFor = start.requests.flatMap((each) => (each.call === "listConversations" ? [each] : []));
		assert.deepEqual(asksFor.map((each) => each.className), [name, "Rivers"]);
		const library = run(start.workspace, ...asksFor.map((each): Message => ({ kind: "listed", className: each.className, ticket: each.ticket, view: chatList(each.className, ...(each.className === name ? [chatAt(1, "2026-12-20T10:00:00+00:00")] : [])) }))).workspace;
		assert.equal(library.launched, true);
		assert.deepEqual(chatOrder(library, name), [1]);

		const open = pick(library, name).workspace;
		assert.equal(inBox(open), "");
		assert.deepEqual(aimedFiles(open, name), []);
		assert.match(texts(view(run(open, { kind: "tab", tab: "review" }).workspace)), /Opening Review/);
		const typed = run(open, { kind: "draft", question: "What is base flow?" }).workspace;
		assert.equal(inBox(typed), "What is base flow?");
		assert.deepEqual(Object.entries(draftsToKeep(typed)), [[name, "What is base flow?"]]);
		const sending = ask(open, "What is base flow?");
		const [question] = sending.requests.filter((each) => each.call === "ask");
		assert.equal(question?.className, name);
		const answered = run(sending.workspace, { kind: "asked", view: { shown: "answered", className: name, conversation: 2, notice: null, reply: { ...given.grounded, question: "What is base flow?" } } }).workspace;
		assert.deepEqual(questions(view(answered)), ["What is base flow?"]);

		const renaming = run(answered, { kind: "rename-start", target: classTarget(name) }, { kind: "rename", name: "Soils" });
		assert.ok(renaming.requests.some((each) => each.call === "renameClass" && each.name === name && each.to === "Soils"));
		const renamed = run(renaming.workspace, { kind: "renamed-class", name, view: { shown: "renamed", name: "Soils" } }).workspace;
		assert.deepEqual(classNamed(renamed), ["Soils", "Rivers"]);
		assert.deepEqual(questions(view(renamed)), ["What is base flow?"]);

		const removed = run(answered, { kind: "remove", target: classTarget(name) }).workspace;
		assert.deepEqual(classNamed(removed), ["Rivers"]);
		assert.match(texts(view(removed)), /Rivers/);
	});
}
