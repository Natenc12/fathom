import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationView, GuideHint, KeptQuestion } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { opening, update } from "./workspace.ts";
import type { Message, Request, Target, Workspace } from "./workspace.ts";

function texts(node: Node | string): string {
	return typeof node === "string" ? node : node.children.map(texts).join("");
}

function nodes(node: Node | string, wanted: (each: Node) => boolean): Node[] {
	return typeof node === "string" ? [] : [...(wanted(node) ? [node] : []), ...node.children.flatMap((child) => nodes(child, wanted))];
}

function withClass(now: Workspace, name: string): Node[] {
	return nodes(view(now), (each) => (each.attrs["class"] ?? "").split(" ").includes(name));
}

function only(found: Node[]): Node {
	const [first, ...others] = found;
	assert.ok(first !== undefined && others.length === 0, `expected one node, found ${String(found.length)}`);
	return first;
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

function press(now: Workspace, node: Node): { workspace: Workspace; requests: Request[] } {
	assert.ok(node.click, `${texts(node)} does nothing when clicked`);
	return run(now, node.click);
}

function pressMenu(now: Workspace, target: Target, ...items: string[]): { workspace: Workspace; requests: Request[] } {
	const open = run(now, { kind: "menu", target, x: 10, y: 10 });
	return items.reduce((left, words) => press(left.workspace, only(withClass(left.workspace, "menu-item").filter((each) => texts(each) === words))), open);
}

function send(now: Workspace, question: string): Workspace {
	const { submit } = only(withClass(now, "composer"));
	assert.ok(submit, "the message box sends nothing");
	return run(now, { kind: "draft", question }, submit({ question })).workspace;
}

function pick(now: Workspace, className: string): { workspace: Workspace; requests: Request[] } {
	return press(now, only(withClass(now, "class-toggle").filter((each) => texts(each) === className)));
}

function openChat(now: Workspace, chat: ConversationView & { shown: "conversation" }): Workspace {
	const { className, conversation } = chat;
	const row = only(withClass(now, "chat-row").filter(({ click }) => click?.kind === "chat" && click.className === className && click.conversation === conversation));
	const { workspace, requests } = press(now, row);
	const asked = requests.find((each) => each.call === "showConversation");
	return asked === undefined ? workspace : run(workspace, { kind: "shown", className, ticket: asked.ticket, view: chat }).workspace;
}

function failing(now: Workspace, question: string): Workspace {
	return run(send(now, question), { kind: "asked", view: given.askProblem }, { kind: "draft", question: "" }).workspace;
}

function failedQuestions(now: Workspace): string[] {
	return withClass(now, "reply").filter(({ attrs }) => attrs["data-reply"] === undefined).filter((each) => nodes(each, ({ tag }) => tag === "button").some((each) => texts(each) === "Ask again")).flatMap((each) => nodes(each, ({ attrs }) => attrs["class"] === "question").map(texts));
}

function chat(shown: ConversationView): ConversationView & { shown: "conversation" } {
	assert.ok(shown.shown === "conversation");
	return shown;
}

const hydrology1 = chat(given.hydrologyConversation1);
const hydrology2 = chat(given.hydrologyConversation2);
const biology1 = chat(given.cellBiologyConversation1);
const loaded = run(opening, { kind: "classes", view: given.library }).workspace;

function withChatsListed(start: Workspace): Workspace {
	const hydrology = pick(start, given.hydrology);
	const biology = pick(hydrology.workspace, given.cellBiology);
	const lists = [...hydrology.requests, ...biology.requests].flatMap((each) => (each.call === "listConversations" ? [each] : []));
	return run(biology.workspace, ...lists.map(({ className, ticket }): Message => ({ kind: "listed", className, ticket, view: className === given.hydrology ? given.hydrologyConversations : given.cellBiologyConversations }))).workspace;
}

const listed = withChatsListed(loaded);

test("a failed question is there to ask again only in the chat it was asked in, not in another chat of its class or in the chat with the same number in another class", () => {
	const failed = failing(openChat(listed, hydrology1), "And in winter?");
	assert.deepEqual(failedQuestions(failed), ["And in winter?"]);
	assert.deepEqual(failedQuestions(openChat(failed, hydrology2)), []);
	const inBiology = openChat(failed, biology1);
	assert.deepEqual(failedQuestions(inBiology), []);
	assert.deepEqual(failedQuestions(openChat(inBiology, hydrology1)), ["And in winter?"]);
});

test("a failed question stays in its own class when another class gets a new name", () => {
	const failed = failing(openChat(listed, hydrology1), "And in winter?");
	const renaming = pressMenu(failed, { kind: "class", name: given.cellBiology }, "Rename").workspace;
	const renamed = run(renaming, { kind: "rename", name: "Cells" }, { kind: "renamed-class", name: given.cellBiology, view: { shown: "renamed", name: "Cells" } }).workspace;
	assert.equal(withClass(renamed, "class-toggle").filter((each) => texts(each) === "Cells").length, 1);
	assert.deepEqual(failedQuestions(renamed), ["And in winter?"]);
});

test("deleting a chat takes only its own failed question along, not one in another chat of the class or in the chat with the same number in another class", () => {
	const failedIn = [hydrology1, hydrology2, biology1].reduce((now, each) => failing(openChat(now, each), `Asked in ${each.className} ${String(each.conversation)}?`), listed);
	const deleting = pressMenu(failedIn, { kind: "chat", className: given.hydrology, conversation: 1 }, "Delete");
	const held = deleting.requests.find((each) => each.call === "hold");
	assert.ok(held);
	const deleted = run(deleting.workspace, { kind: "expired", id: held.id }, { kind: "removed", id: held.id, view: { shown: "done" } }).workspace;
	assert.deepEqual(failedQuestions(openChat(deleted, hydrology2)), ["Asked in Hydrology 2?"]);
	assert.deepEqual(failedQuestions(openChat(deleted, biology1)), ["Asked in Cell Biology 1?"]);
	assert.deepEqual(deleted.failedAsks.map((each) => each.question), ["Asked in Hydrology 2?", "Asked in Cell Biology 1?"]);
});

test("moving a chat to another class leaves the failed question of another chat, and of the chat with the same number in a third class, where they are", () => {
	const failedIn = [hydrology2, biology1].reduce((now, each) => failing(openChat(now, each), `Asked in ${each.className} ${String(each.conversation)}?`), listed);
	const moving = pressMenu(failedIn, { kind: "chat", className: given.hydrology, conversation: 1 }, "Move to another class", "Medieval Trade").workspace;
	const moved = run(moving, { kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 7 } }).workspace;
	assert.deepEqual(failedQuestions(openChat(moved, hydrology2)), ["Asked in Hydrology 2?"]);
	assert.deepEqual(failedQuestions(openChat(moved, biology1)), ["Asked in Cell Biology 1?"]);
});

test("a question Fathom was closed on is there to ask again in its old chat when another class was opened first, also with other words waiting in the message box", () => {
	const kept: KeptQuestion = { className: given.hydrology, conversation: 1, question: "What is base flow?", mode: "answer", files: [] };
	for (const words of ["", "And quick flow?"]) {
		const start = withChatsListed({ ...loaded, drafts: { [given.hydrology]: words } });
		const back = run(start, { kind: "kept", question: kept }).workspace;
		assert.deepEqual(withClass(back, "toast-text").map(texts), ["Fathom closed before your question in Hydrology was answered. Go back to it to try again."]);
		const there = openChat(back, hydrology1);
		assert.deepEqual(failedQuestions(there), ["What is base flow?"]);
		assert.deepEqual(nodes(view(there), (each) => each.attrs["name"] === "question").map(texts), [words]);
	}
});

test("an answer in one new chat leaves the failed question of another new chat in that chat, with its row in the class list", () => {
	const failed = failing(pick(listed, given.hydrology).workspace, "What is base flow?");
	const asked = send(run(failed, { kind: "fresh" }).workspace, "What is recharge?");
	const answered = run(asked, { kind: "asked", view: given.answered({ ...given.grounded, question: "What is recharge?" }) }).workspace;
	assert.deepEqual(failedQuestions(answered), []);
	const row = only(withClass(answered, "draft-row").filter((each) => texts(each).startsWith("What is base flow?")));
	assert.deepEqual(failedQuestions(press(answered, row).workspace), ["What is base flow?"]);
});

test("answers half typed in the reviews of three classes are all there on the way back", () => {
	const typed: Record<string, string> = { [given.hydrology]: "ground", "Medieval Trade": "wool", [given.cellBiology]: "wall" };
	const inReview = (now: Workspace, className: string): Workspace => run(now, { kind: "reviewTab", className }).workspace;
	const answering = Object.entries(typed).reduce((now, [className, answer]) => {
		const begun = run(inReview(now, className), { kind: "review", message: { kind: "begin", className } });
		const asked = begun.requests.find((each) => each.call === "startReview");
		assert.ok(asked);
		const card = { id: 11, question: `What matters in ${className}?`, file: "notes.pdf", unit: "page" as const, pageOrSlide: 3, passageId: "p-1" };
		return run(begun.workspace, { kind: "review", message: { kind: "started", ticket: asked.ticket, view: { shown: "started", className, cards: [card], total: 1, trouble: null } } }, { kind: "review", message: { kind: "typed", answer } }).workspace;
	}, loaded);
	for (const [className, answer] of Object.entries(typed)) {
		assert.deepEqual(nodes(view(inReview(answering, className)), (each) => each.attrs["name"] === "answer").map(texts), [answer], className);
	}
});

test("stopping the check of a try typed in the message box puts the guide back just as it was before the try", () => {
	const step: GuideHint = {
		shown: "hint",
		className: given.hydrology,
		notice: null,
		hint: "Reread what the notes say about groundwater reaching the channel [1].",
		citations: [given.notesPage3],
		question: "Where does base flow come from?",
		choices: ["Groundwater seeping in", "Last night's rain"],
	};
	const inHydrology = pick(loaded, given.hydrology).workspace;
	const guiding = run(send(run(inHydrology, { kind: "mode", mode: "guide" }).workspace, "What is base flow?"), { kind: "guided", view: step }).workspace;
	const trying = send(guiding, "It seeps up");
	const stopped = run(press(trying, only(withClass(trying, "stop-answer"))).workspace, { kind: "guided", view: { shown: "cancelled" } }).workspace;
	assert.deepEqual(withClass(stopped, "guide-card"), withClass(guiding, "guide-card"));
});
