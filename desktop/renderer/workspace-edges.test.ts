import assert from "node:assert/strict";
import { test } from "node:test";
import type { GuideHint, GuideView } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { view, type Node } from "./view.ts";
import { opening, talkOf, update, type Message, type Request, type Target, type Workspace } from "./workspace.ts";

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

function ticketOf(requests: Request[], call: "listConversations" | "showConversation"): number {
	const found = requests.find((request) => request.call === call);
	assert.ok(found?.call === call, `nothing asked for ${call}`);
	return found.ticket;
}

const { hydrology, cellBiology } = given;
const picked = run(opening, { kind: "classes", view: given.library }, { kind: "pick", className: hydrology });
const inHydrology = run(picked.workspace, { kind: "listed", className: hydrology, ticket: ticketOf(picked.requests, "listConversations"), view: given.hydrologyConversations }).workspace;
const openingChat1 = run(inHydrology, { kind: "chat", className: hydrology, conversation: 1 });
const chat1Ticket = ticketOf(openingChat1.requests, "showConversation");
const inChat1 = run(openingChat1.workspace, { kind: "shown", className: hydrology, ticket: chat1Ticket, view: given.hydrologyConversation1 }).workspace;

function chat(conversation: number, className = hydrology): Target {
	return { kind: "chat", className, conversation };
}

function file(id: string, filename: string): Target {
	return { kind: "file", className: hydrology, id, filename };
}

test("deleting another chat leaves the open one open, and deleting the open one closes it", () => {
	const other = run(inChat1, { kind: "remove", target: chat(2) }).workspace;
	assert.deepEqual(talkOf(other, hydrology), talkOf(inChat1, hydrology));
	const open = run(inChat1, { kind: "remove", target: chat(1) }).workspace;
	assert.deepEqual([talkOf(open, hydrology).conversation, talkOf(open, hydrology).replies], [null, []]);
});

test("deleting another file leaves the file being read open, and deleting that file closes it", () => {
	const reading = run(inHydrology, { kind: "open-file", id: "d-1c0a", page: 1 }).workspace;
	assert.equal(reading.viewing?.id, "d-1c0a");
	assert.deepEqual(run(reading, { kind: "remove", target: file("d-9f42", "groundwater-week-5.pptx") }).workspace.viewing, reading.viewing);
	assert.equal(run(reading, { kind: "remove", target: file("d-1c0a", "watershed-notes.pdf") }).workspace.viewing, undefined);
});

test("moving the open chat of a class you have left keeps you where you are, and moving the one in front of you takes you along", () => {
	const move: Message = { kind: "moved", from: hydrology, number: 1, undoing: false, view: { shown: "moved", className: "Medieval Trade", conversation: 5 } };
	const away = run(inChat1, { kind: "pick", className: cellBiology }, move);
	assert.equal(away.workspace.chosen, cellBiology);
	assert.equal(talkOf(away.workspace, hydrology).conversation, null);
	assert.equal(away.requests.some((request) => request.call === "showConversation"), false);
	const along = run(inChat1, move);
	assert.equal(along.workspace.chosen, "Medieval Trade");
	assert.equal(talkOf(along.workspace, "Medieval Trade").conversation, 5);
});

test("a deleted chat is off its class's list as soon as it is gone, before the list is read again", () => {
	const removing = run(inHydrology, { kind: "remove", target: chat(2) }).workspace;
	const id = removing.toast?.id;
	assert.ok(id !== undefined);
	const gone = run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	const list = gone.lists[hydrology]?.view;
	assert.ok(list?.shown === "conversations");
	assert.deepEqual(list.conversations.map((each) => each.number), [3, 1]);
});

const hint: GuideHint = {
	shown: "hint",
	className: hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater", "Rain"],
};
const guiding = run(inHydrology, { kind: "guideStart", question: "What is base flow?" }).workspace;
const keywordOnly = "This used keyword search only.";

function guideNow(now: Workspace): { step: unknown; ended: unknown; pending: unknown; failed: unknown } {
	const found = now.guides.find((each) => each.className === hydrology);
	assert.ok(found);
	const { step, ended, pending, failed } = found;
	return { step, ended, pending, failed };
}

test("Guide me: a hint after a failed try takes the failure's place, and the last word takes the hint's", () => {
	const failed = run(guiding, { kind: "guided", view: hint }, { kind: "say", text: "Rain" }, { kind: "guided", view: { shown: "problem", message: "Claude did not answer." } }).workspace;
	assert.equal(guideNow(failed).failed, "Claude did not answer.");
	const next = { ...hint, question: "What lasts through a dry week?" };
	const helped = run(failed, { kind: "say", text: "Groundwater" }, { kind: "guided", view: next }).workspace;
	assert.deepEqual(guideNow(helped), { step: next, ended: undefined, pending: undefined, failed: undefined });

	const ended: GuideView = { shown: "refusal", className: hydrology, notice: null, gaps: [] };
	for (const before of [helped, failed]) {
		const over: Workspace = run(before, { kind: "say", text: "Groundwater" }, { kind: "guided", view: ended }).workspace;
		assert.deepEqual(guideNow(over), { step: undefined, ended, pending: undefined, failed: undefined });
	}
});

function timesShown(now: Workspace, words: string): number {
	const texts = (node: Node | string): string[] => (typeof node === "string" ? [node] : node.children.flatMap(texts));
	return texts(view(now)).filter((each) => each === words).length;
}

test("a notice that comes with a hint or a saved answer is on screen, and goes with the next one that has none", () => {
	const hinted = run(guiding, { kind: "guided", view: { ...hint, notice: keywordOnly } }).workspace;
	assert.equal(timesShown(hinted, keywordOnly), 1);
	const nextHint = run(hinted, { kind: "say", text: "Rain" }, { kind: "guided", view: hint }).workspace;
	assert.equal(timesShown(nextHint, keywordOnly), 0);

	const answer = given.answered(given.grounded);
	assert.ok(answer.shown === "answered");
	const asked = run(inHydrology, { kind: "ask", question: "What is base flow?" }, { kind: "asked", view: { ...answer, notice: keywordOnly } }).workspace;
	assert.equal(timesShown(asked, keywordOnly), 1);
	const nextAnswer = run(asked, { kind: "ask", question: "And quick flow?" }, { kind: "asked", view: answer }).workspace;
	assert.equal(timesShown(nextAnswer, keywordOnly), 0);
});

test("a question still on its way when its class is renamed goes on waiting under the new name", () => {
	const asking = run(inHydrology, { kind: "rename-start", target: { kind: "class", name: hydrology } }, { kind: "ask", question: "What is base flow?" }).workspace;
	const renamed = run(asking, { kind: "rename", name: "Rivers" }, { kind: "renamed-class", name: hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.deepEqual(renamed.asking, { ...asking.asking, className: "Rivers" });
});

test("a chat read for another class or number than the one being opened is not shown", () => {
	for (const view of [given.hydrologyConversation2, given.cellBiologyConversation1]) {
		assert.deepEqual(run(openingChat1.workspace, { kind: "shown", className: hydrology, ticket: chat1Ticket, view }).workspace, openingChat1.workspace);
	}
	assert.equal(talkOf(inChat1, hydrology).replies.length, 3);
});
