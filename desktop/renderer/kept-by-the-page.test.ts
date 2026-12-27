import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskView, GuideHint, KeptDrafts } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { mount } from "./mount.ts";
import type { PageRoot } from "./mount.ts";
import { opening } from "./workspace.ts";
import type { Message, Request } from "./workspace.ts";

class FakeText {
	data: string;
	constructor(data: string) {
		this.data = data;
	}
}

type Child = FakeElement | FakeText;

class FakeElement {
	readonly tagName: string;
	readonly attributes = new Map<string, string>();
	readonly listeners: { type: string; run: (event: never) => void }[] = [];
	childNodes: Child[] = [];
	ownerDocument: FakeDocument;
	#value: string | undefined;

	constructor(document: FakeDocument, tag: string) {
		this.ownerDocument = document;
		this.tagName = tag;
	}

	get textContent(): string {
		return this.childNodes.map((child) => (child instanceof FakeText ? child.data : child.textContent)).join("");
	}

	get value(): string {
		return this.#value ?? (this.tagName === "textarea" ? this.textContent : (this.getAttribute("value") ?? ""));
	}

	set value(text: string) {
		this.#value = text;
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, value);
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null;
	}

	removeAttribute(name: string): void {
		this.attributes.delete(name);
	}

	addEventListener(type: string, run: (event: never) => void): void {
		this.listeners.push({ type, run });
	}

	fire(type: string, event: object = {}): { prevented: boolean } {
		const pressed = { prevented: false };
		for (const each of this.listeners.filter((listener) => listener.type === type)) {
			each.run({ target: this, preventDefault: () => (pressed.prevented = true), ...event } as never);
		}
		return pressed;
	}

	requestSubmit(): void {
		this.fire("submit");
	}

	append(...children: Child[]): void {
		this.childNodes.push(...children);
	}

	insertBefore(child: Child, before: Child | null): void {
		this.removeChild(child);
		this.childNodes.splice(before === null ? this.childNodes.length : this.childNodes.indexOf(before), 0, child);
	}

	removeChild(child: Child): void {
		this.childNodes = this.childNodes.filter((each) => each !== child);
	}

	matches(selector: string): boolean {
		return selector.split(",").some((part) => {
			const text = part.trim();
			const [, name = "", value] = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(text) ?? [];
			if (name !== "") {
				return value === undefined ? this.attributes.has(name) : this.attributes.get(name) === value;
			}
			return text.startsWith(".") ? (this.attributes.get("class") ?? "").split(" ").includes(text.slice(1)) : text === this.tagName;
		});
	}

	querySelectorAll(selector: string): FakeElement[] {
		const all = (each: FakeElement): FakeElement[] => each.childNodes.flatMap((child) => (child instanceof FakeText ? [] : [child, ...all(child)]));
		return all(this).filter((each) => each.matches(selector));
	}

	querySelector(selector: string): FakeElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	focus(): void {
		this.ownerDocument.activeElement = this;
	}

	scrollIntoView(): void {
		this.ownerDocument.scrolledTo.push(this);
	}
}

class FakeDocument {
	activeElement: FakeElement | null = null;
	scrolledTo: FakeElement[] = [];
	createElement(tag: string): FakeElement {
		return new FakeElement(this, tag);
	}
	createTextNode(text: string): FakeText {
		return new FakeText(text);
	}
}

interface Page {
	dispatch: (message: Message) => void;
	root: FakeElement;
	sent: Request[];
}

function started(): Page {
	const root = new FakeElement(new FakeDocument(), "div");
	const sent: Request[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests), { later: () => undefined }, undefined, opening);
	dispatch({ kind: "classes", view: given.library });
	for (const view of [given.cellBiologyConversations, given.hydrologyConversations]) {
		assert.ok(view.shown === "conversations");
		dispatch({ kind: "pick", className: view.className });
		const asked = sent.findLast((each) => each.call === "listConversations");
		assert.ok(asked);
		dispatch({ kind: "listed", className: view.className, ticket: asked.ticket, view });
	}
	return { dispatch, root, sent };
}

function only(found: FakeElement[]): FakeElement {
	assert.equal(found.length, 1, `expected one element, found ${String(found.length)}`);
	const [first] = found;
	assert.ok(first);
	return first;
}

const named = ({ root }: Page, name: string): FakeElement => only(root.querySelectorAll(`[name="${name}"]`));

function type(page: Page, name: string, words: string): FakeElement {
	const field = named(page, name);
	field.value = words;
	field.fire("input");
	return field;
}

const questionsSent = ({ sent }: Page): string[] => sent.flatMap((each) => (each.call === "ask" ? [each.question] : []));
const savedWords = ({ sent }: Page): KeptDrafts | undefined => sent.findLast((each) => each.call === "keepDrafts")?.drafts;

const step: GuideHint = {
	shown: "hint",
	className: given.hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater reaching the channel [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater seeping in", "Last night's rain"],
};

test("words are saved as they are typed, before anything else is pressed: in the message box, in a guide's own answer field and in Review", () => {
	const page = started();
	for (const words of ["W", "What is base fl"]) {
		type(page, "question", words);
		assert.deepEqual(savedWords(page), { [given.hydrology]: words });
	}
	type(page, "question", "");
	assert.deepEqual(savedWords(page), {});

	page.dispatch({ kind: "guideStart", question: "What is base flow?" });
	page.dispatch({ kind: "guided", view: step });
	page.dispatch({ kind: "guideHow", how: "write" });
	for (const words of ["I", "It seeps in"]) {
		type(page, "answer", words);
		assert.deepEqual(Object.values(savedWords(page) ?? {}).map((each) => typeof each === "object" && "guide" in each ? each.guide.typed : ""), [words]);
	}

	const reviewing = started();
	reviewing.dispatch({ kind: "reviewTab", className: given.hydrology });
	reviewing.dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology } });
	const asked = reviewing.sent.findLast((each) => each.call === "startReview");
	assert.ok(asked);
	const { passageId, file, unit, pageOrSlide } = given.notesPage3;
	reviewing.dispatch({ kind: "review", message: { kind: "started", ticket: asked.ticket, view: { shown: "started", className: given.hydrology, cards: [{ passageId, file, unit, pageOrSlide, id: 11, question: "Where does base flow come from?" }], total: 1, trouble: null } } });
	for (const words of ["g", "gr", "groundwater"]) {
		type(reviewing, "answer", words);
		assert.deepEqual(Object.values(savedWords(reviewing) ?? {}), [words]);
	}
});

test("a chat dragged onto a class moves that chat there, and nothing moves on its own class or after a drag that was given up", () => {
	const chatRow = (page: Page, className: string, label: string): FakeElement => only(classItem(page, className).querySelectorAll(".chat-item").filter((each) => each.textContent.startsWith(label)));
	const classItem = ({ root }: Page, className: string): FakeElement => only(root.querySelectorAll(".class").filter((each) => each.querySelector(".class-toggle")?.textContent === className));
	const classRow = (page: Page, className: string): FakeElement => only(classItem(page, className).querySelectorAll(".class-row"));
	const moved = (page: Page): unknown[] => page.sent.flatMap((each) => (each.call === "moveConversation" ? [[each.className, each.conversation, each.to]] : []));
	const data = { types: [], files: [], effectAllowed: "", dropEffect: "", setData: () => undefined };
	const drags = [
		[given.hydrology, given.grounded.question, 1, given.cellBiology],
		[given.hydrology, given.twoParagraphs.question, 2, "Medieval Trade"],
		[given.cellBiology, given.membrane.question, 1, given.hydrology],
	] as const;
	for (const [from, label, number, to] of drags) {
		const page = started();
		chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
		assert.equal(classRow(page, from).fire("dragover").prevented, false, "its own class takes it");
		classRow(page, from).fire("drop");
		assert.deepEqual(moved(page), []);

		chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
		chatRow(page, from, label).fire("dragend");
		assert.equal(classRow(page, to).fire("dragover").prevented, false);
		classRow(page, to).fire("drop");
		assert.deepEqual(moved(page), []);

		chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
		assert.equal(classRow(page, to).fire("dragover").prevented, true, "the class refuses the chat");
		classRow(page, to).fire("drop");
		classRow(page, to).fire("drop");
		assert.deepEqual(moved(page), [[from, number, to]]);
	}
});

test("Tab and the up and down arrows leave words typed in the message box as they are", () => {
	const page = started();
	const field = type(page, "question", "What is ba");
	const suggested = field.getAttribute("placeholder");
	for (const key of ["Tab", "ArrowDown", "ArrowUp"]) {
		assert.equal(field.fire("keydown", { key }).prevented, false, key);
		assert.equal(named(page, "question").value, "What is ba", key);
	}
	assert.equal(named(page, "question").getAttribute("placeholder"), suggested);
	assert.deepEqual(savedWords(page), { [given.hydrology]: "What is ba" });
	assert.deepEqual(questionsSent(page), []);
});

test("Return that picks a word of a language written with an input method, such as Japanese, does not send the half-typed question", () => {
	const page = started();
	const field = type(page, "question", "\u57fa\u5e95\u6d41");
	field.fire("keydown", { key: "Enter", isComposing: true });
	assert.deepEqual(questionsSent(page), []);
	assert.equal(named(page, "question").value, "\u57fa\u5e95\u6d41");
	field.fire("keydown", { key: "Enter", isComposing: false });
	assert.deepEqual(questionsSent(page), ["\u57fa\u5e95\u6d41"]);
});

test("a question picked in Search is the one gone to in a chat where an answer that was not saved stands between the saved ones", () => {
	const page = started();
	page.dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	const loading = page.sent.findLast((each) => each.call === "showConversation");
	assert.ok(loading);
	page.dispatch({ kind: "shown", className: given.hydrology, ticket: loading.ticket, view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.grounded] } });
	const { notSaved } = given;
	assert.ok(notSaved.shown === "unsaved");
	const answers: [string, (question: string) => AskView][] = [
		["Is it measured in winter?", (question) => ({ ...notSaved, reply: { ...given.grounded, question } })],
		["What is recharge?", (question) => given.answered({ ...given.grounded, question }, 1)],
		["What is a spring?", (question) => given.answered({ ...given.grounded, question }, 1)],
	];
	for (const [question, answer] of answers) {
		type(page, "question", question);
		named(page, "question").fire("keydown", { key: "Enter" });
		page.dispatch({ kind: "asked", view: answer(question) });
	}
	for (const [reply, question] of [[1, given.grounded.question], [2, "What is recharge?"], [3, "What is a spring?"]] as const) {
		page.root.ownerDocument.scrolledTo = [];
		page.dispatch({ kind: "question", className: given.hydrology, conversation: 1, reply });
		const went = only(page.root.ownerDocument.scrolledTo.filter((each) => each.getAttribute("data-reply") !== null));
		assert.ok(went.textContent.startsWith(question), `${String(reply)} went to ${went.textContent}`);
	}
});
