import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskedQuestion, ConversationsView, ConversationView, GuideHint, ReviewCard } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { boxOf, opening, unanswered, unsentWords, update } from "./workspace.ts";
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

const medieval = "Medieval Trade";
const loaded = run(opening, { kind: "classes", view: given.library }).workspace;

function pick(now: Workspace, name: string): Workspace {
	const row = only(withClass(view(now), "class-toggle").filter((each) => texts(only(withClass(each, "label"))) === name));
	return run(now, clicked(row)).workspace;
}

function openChat(now: Workspace, className: string, conversation: number, shown: ConversationView): Workspace {
	const loading = run(now, { kind: "chat", className, conversation });
	const ticket = loading.requests.flatMap((each) => (each.call === "showConversation" ? [each.ticket] : [])).at(-1);
	assert.ok(ticket !== undefined, "the chat was not asked for");
	return run(loading.workspace, { kind: "shown", className, ticket, view: shown }).workspace;
}

const inHydrology1 = (now: Workspace): Workspace => openChat(now, given.hydrology, 1, given.hydrologyConversation1);
const inCellBiology1 = (now: Workspace): Workspace => openChat(now, given.cellBiology, 1, given.cellBiologyConversation1);

function ask(now: Workspace, question: string): Workspace {
	return run(now, sent(only(withClass(view(now), "composer")), { question })).workspace;
}

const typing = (question: string): Message => ({ kind: "draft", question });
const askFailed: Message = { kind: "asked", view: given.askProblem };
const failedQuestions = (now: Workspace): string[] => now.failedAsks.map((each) => each.question);
const askAgainButtons = (now: Workspace): Node[] => nodes(view(now), (each) => each.click?.kind === "askAgain" && texts(each) === "Ask again");

function renamed(from: string, to: string): Message[] {
	return [{ kind: "rename-start", target: { kind: "class", name: from } }, { kind: "rename", name: to }, { kind: "renamed-class", name: from, view: { shown: "renamed", name: to } }];
}

function deleted(now: Workspace, target: Target): Workspace {
	const removing = run(now, { kind: "remove", target }).workspace;
	const id = removing.pending.at(-1)?.id;
	assert.ok(id !== undefined, "nothing was deleted");
	return run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
}

function added(now: Workspace, className: string, path: string, imported: boolean): Workspace {
	const dropped = run(pick(now, className), { kind: "drop", paths: [path] });
	const batch = dropped.requests.flatMap((each) => (each.call === "importFiles" ? [each.batch] : []))[0];
	assert.ok(batch !== undefined, "the file was not sent to be added");
	const message = imported ? "Imported." : "This file cannot be opened.";
	return run(
		dropped.workspace,
		{ kind: "progress", progress: { batch, step: "finished", file: path, imported, message, length: imported ? "6 pages" : null } },
		{ kind: "imported", view: { shown: "done", stopped: false, className, files: [{ file: path, imported, message }] } },
	).workspace;
}

const notAdded = (now: Workspace, className: string): string[] =>
	withClass(view(run(pick(now, className), { kind: "tab", tab: "files" }).workspace), "failed").map((each) => texts(only(withClass(each, "name"))));

test("files that were not added stay listed in their own class when another class is renamed, or gets a file of the same name", () => {
	const refused = added(loaded, medieval, "/a/notes.pdf", false);
	const elsewhere = added(refused, given.cellBiology, "/b/cells.pdf", true);
	const rivers = run(elsewhere, ...renamed(given.hydrology, "Rivers")).workspace;
	assert.deepEqual([notAdded(rivers, medieval), notAdded(rivers, "Rivers")], [["notes.pdf"], []]);
	const sameName = added(refused, given.cellBiology, "/b/notes.pdf", true);
	assert.deepEqual([notAdded(sameName, medieval), notAdded(sameName, given.cellBiology)], [["notes.pdf"], []]);
});

test("a new class that takes the name of a deleted one does not list the files the old one was refused before others were added", () => {
	const later = added(added(loaded, medieval, "/a/notes.pdf", false), given.cellBiology, "/b/cells.pdf", true);
	assert.deepEqual(notAdded(later, medieval), ["notes.pdf"]);
	const remade = run(deleted(later, { kind: "class", name: medieval }), { kind: "making", open: true }, { kind: "make", name: medieval }, { kind: "made", view: { shown: "made", name: medieval, pair: 1, classes: given.library } }).workspace;
	assert.deepEqual(notAdded(remade, medieval), []);
});

test("a file being added to one class can be added to another at the same time, and is not called a file already being added", () => {
	const first = run(pick(loaded, given.hydrology), { kind: "drop", paths: ["/a/one.pdf"] }).workspace;
	const second = run(pick(first, medieval), { kind: "drop", paths: ["/a/one.pdf"] }).workspace;
	assert.deepEqual(withClass(view(second), "toast-text").map(texts), []);
	const ended = run(second, { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [{ file: "/a/one.pdf", imported: true, message: "" }] } });
	assert.deepEqual(ended.requests.flatMap((each) => (each.call === "importFiles" ? [[each.className, each.paths]] : [])), [[medieval, ["/a/one.pdf"]]]);
});

test("a question kept for the next start stays kept when another chat of its class is deleted, also as Fathom closes", () => {
	const lost = run(ask(inHydrology1(loaded), "And in winter?"), { kind: "asked", view: { shown: "stopped", message: "Fathom stopped working." } }).workspace;
	const back = run(loaded, { kind: "kept", question: { className: given.hydrology, conversation: 1, question: "And in winter?", mode: "answer", files: [] } }).workspace;
	const other: Target = { kind: "chat", className: given.hydrology, conversation: 2 };
	for (const start of [lost, back]) {
		const kept = unanswered(start);
		assert.equal(kept?.question, "And in winter?");
		assert.deepEqual(unanswered(deleted(start, other)), kept);
		assert.deepEqual(unanswered(run(start, { kind: "remove", target: other }, { kind: "closing" }).workspace), kept);
	}
});

test("moving a chat takes along only its own failed question, not that of the chat with the same number in another class", () => {
	const first = run(ask(inHydrology1(loaded), "And in winter?"), askFailed).workspace;
	const both = run(ask(inCellBiology1(first), "What is a cell wall?"), askFailed).workspace;
	assert.deepEqual(failedQuestions(both), ["And in winter?", "What is a cell wall?"]);
	const moved = run(both, { kind: "move-chat", className: given.hydrology, conversation: 1, to: medieval }, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: medieval, conversation: 7 } }).workspace;
	assert.match(texts(view(moved)), /What is a cell wall\?/);
	assert.equal(askAgainButtons(moved).length, 1);
	const there = openChat(moved, medieval, 7, { ...given.hydrologyConversation1, className: medieval, conversation: 7 } as ConversationView);
	assert.match(texts(view(there)), /And in winter\?/);
	assert.doesNotMatch(texts(view(there)), /What is a cell wall\?/);
});

const firstStep: GuideHint = {
	shown: "hint",
	className: given.hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater reaching the channel [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater seeping in", "Last night's rain"],
};

test("words typed in a chat stay in that chat's class when a guide is under way in the chat of the same number in another class", () => {
	const guiding = run(inHydrology1(loaded), { kind: "guideStart", question: "What is base flow?" }, { kind: "guided", view: firstStep }).workspace;
	const typed = run(inCellBiology1(guiding), typing("What is a cell wall?")).workspace;
	assert.equal(boxOf(typed, given.cellBiology), "What is a cell wall?");
	assert.deepEqual(unsentWords(typed), { [given.cellBiology]: "What is a cell wall?" });
	const back = pick(typed, given.hydrology);
	assert.equal(boxOf(back, given.hydrology), "", "the words are a try in the guide of another class");
	const asked = run(typed, sent(only(withClass(view(typed), "composer")), { question: "What is a cell wall?" }));
	assert.deepEqual(asked.requests.flatMap((each) => (each.call === "ask" || each.call === "guide" ? [[each.call, each.className]] : [])), [["ask", given.cellBiology]]);
});

test("words typed while the first step of a guide on an answer is written are kept when it is stopped or fails from another chat", () => {
	const writing = run(inHydrology1(loaded), { kind: "guideStart", question: given.grounded.question, fromAnswer: true }, typing("Maybe rain"), { kind: "fresh" }).workspace;
	assert.deepEqual(unsentWords(writing), { [given.hydrology]: "Maybe rain" });
	const stopped = run(writing, clicked(only(withClass(view(writing), "stop-answer"))), { kind: "guided", view: { shown: "cancelled" } }).workspace;
	assert.deepEqual(unsentWords(stopped), { [given.hydrology]: "Maybe rain" });
	const failed = run(writing, { kind: "guided", view: { shown: "problem", message: "Claude is busy." } }).workspace;
	assert.deepEqual(unsentWords(failed), { [given.hydrology]: "Maybe rain" });
});

test("a question found in Search opens in its own class after another class was renamed while Search was open", () => {
	const listed = (now: Workspace, className: string, conversations: ConversationsView): Workspace => run(now, { kind: "listed", className, ticket: now.lists[className]?.newest ?? 0, view: conversations }).workspace;
	const launched = run(loaded, { kind: "launch" }).workspace;
	const both = listed(listed(launched, given.hydrology, given.hydrologyConversations), given.cellBiology, given.cellBiologyConversations);
	const wall: AskedQuestion = { className: given.cellBiology, conversation: 1, reply: 2, question: "What is a cell wall made of?" };
	const open = run(both, { kind: "rename-start", target: { kind: "class", name: given.hydrology } }, { kind: "rename", name: "Rivers" }, { kind: "search", open: true }, { kind: "questionsRead", view: { shown: "questions", questions: [wall] } }, { kind: "typed", query: "wall made" }).workspace;
	const rivers = run(open, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	const relisted = listed(rivers, "Rivers", { ...given.hydrologyConversations, className: "Rivers" } as ConversationsView);
	const chosen = run(relisted, { kind: "choose" });
	assert.deepEqual(chosen.requests.flatMap((each) => (each.call === "showConversation" ? [[each.className, each.conversation]] : [])), [[given.cellBiology, 1]]);
});

const notesCard: ReviewCard = { id: 21, question: "Infiltration is water soaking into the _____.", file: "watershed-notes.pdf", documentId: "d-1c0a", unit: "page", pageOrSlide: 6, passageId: "p-0-1-6" };
const slideCard: ReviewCard = { ...notesCard, id: 22, question: "An aquifer holds _____.", file: "groundwater-week-5.pptx", documentId: "d-9f42", unit: "slide", pageOrSlide: 2, passageId: "p-1-0-2" };

function reviewing(now: Workspace, className: string, cards: ReviewCard[]): Workspace {
	const begun = run(pick(now, className), { kind: "tab", tab: "review" }, { kind: "review", message: { kind: "begin", className } }).workspace;
	return run(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: { shown: "started", className, cards, total: cards.length, trouble: null } } }).workspace;
}

test("a review put aside for another class's review asks nothing more from a file whose delete ends meanwhile", () => {
	const removing = run(reviewing(loaded, given.hydrology, [notesCard, slideCard]), { kind: "tab", tab: "files" }, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } }).workspace;
	const id = removing.pending[0]?.id;
	assert.ok(id !== undefined);
	const away = reviewing(removing, given.cellBiology, [{ ...notesCard, id: 31, question: "Every cell has a _____.", file: "cell-structure.pdf", documentId: "d-52b7" }]);
	const gone = run(away, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.match(texts(view(gone)), /Every cell has a/);
	const back = texts(view(run(pick(gone, given.hydrology), { kind: "tab", tab: "review" }).workspace));
	assert.match(back, /An aquifer holds/);
	assert.doesNotMatch(back, /Infiltration is water/);
});

test("a grade that comes late from an ended review does not stop the check of another question in the review begun since", () => {
	const answer = (now: Workspace, words: string): { workspace: Workspace; requests: Request[] } => run(now, { kind: "review", message: { kind: "answer", answer: words } });
	const first = answer(reviewing(loaded, given.hydrology, [notesCard, slideCard]), "soil");
	const ticket = first.requests.flatMap((each) => (each.call === "checkReview" ? [each.ticket] : []))[0];
	assert.ok(ticket !== undefined);
	const ended = run(first.workspace, { kind: "review", message: { kind: "end" } }).workspace;
	const again = answer(reviewing(ended, given.hydrology, [slideCard, notesCard]), "water");
	assert.equal(again.requests.filter((each) => each.call === "checkReview").length, 1);
	const late = run(again.workspace, { kind: "review", message: { kind: "graded", ticket, view: { shown: "result", className: given.hydrology, question: notesCard.id, outcome: "remembered", quote: "Water soaking into the soil.", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: "p-0-1-6", days: 3 } } });
	assert.deepEqual(late.requests.filter((each) => each.call === "stopReview"), []);
	assert.match(texts(view(late.workspace)), /An aquifer holds/);
	assert.equal(nodes(view(late.workspace), (each) => texts(each) === "Stop checking").length > 0, true);
});

test("next start: an answer typed in Review is back in its box, and words in the message boxes stay, also when fewer questions are due than a day's number", () => {
	const wordsLeft = run(pick(run(pick(loaded, given.cellBiology), typing("What is a cell wall?")).workspace, given.hydrology), typing("And in winter?")).workspace;
	const typed = run(reviewing(wordsLeft, given.hydrology, [notesCard]), { kind: "review", message: { kind: "typed", answer: "soil" } }).workspace;
	const overview: Message = { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ name: given.hydrology, due: 1, daily: 6, minutes: 1, total: 1, totalMinutes: 1, topics: [], week: [], next: null }] } } };
	const started = run({ ...opening, drafts: typed.drafts }, { kind: "classes", view: given.library }, overview).workspace;
	const back = reviewing(started, given.hydrology, [notesCard]);
	assert.equal(texts(only(nodes(view(back), (each) => each.attrs["placeholder"] === "Answer from memory"))), "soil");
	assert.deepEqual([boxOf(back, given.hydrology), boxOf(pick(back, given.cellBiology), given.cellBiology)], ["And in winter?", "What is a cell wall?"]);
});
