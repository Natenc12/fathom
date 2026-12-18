import assert from "node:assert/strict";
import { test } from "node:test";
import * as given from "./fixtures/study.ts";
import { mount, placePreview } from "./mount.ts";
import type { PageRoot, Rect } from "./mount.ts";
import type { Message, Request } from "./workspace.ts";

class FakeText {
	readonly data: string;
	constructor(data: string) {
		this.data = data;
	}
}

type Child = FakeElement | FakeText;

class FakeElement {
	readonly tagName: string;
	readonly attributes = new Map<string, string>();
	children: Child[] = [];
	scrollTop = 0;
	value = "";
	style = { animationDelay: "", height: "" };
	ownerDocument: FakeDocument;

	constructor(document: FakeDocument, tag: string) {
		this.ownerDocument = document;
		this.tagName = tag.toUpperCase();
	}

	get id(): string {
		return this.attributes.get("id") ?? "";
	}

	get textContent(): string {
		return this.children.map((child) => (child instanceof FakeText ? child.data : child.textContent)).join("");
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, value);
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null;
	}

	listeners = new Map<string, ((event: { preventDefault: () => void }) => void)[]>();

	addEventListener(type: string, listener: (event: { preventDefault: () => void }) => void): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}

	append(...children: Child[]): void {
		this.children.push(...children);
	}

	replaceChildren(...children: FakeElement[]): void {
		this.children = children;
	}

	matches(selector: string): boolean {
		return selector.split(",").some((part) => {
			const text = part.trim();
			const named = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(text);
			if (named?.[1] !== undefined) {
				const found = this.attributes.get(named[1]);
				return named[2] === undefined ? found !== undefined : found === named[2];
			}
			return text === this.tagName.toLowerCase();
		});
	}

	all(): FakeElement[] {
		return this.children.flatMap((child) => (child instanceof FakeText ? [] : [child, ...child.all()]));
	}

	querySelectorAll(selector: string): FakeElement[] {
		return this.all().filter((each) => each.matches(selector));
	}

	querySelector(selector: string): FakeElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	focus(): void {
		this.ownerDocument.activeElement = this;
	}

	scrollIntoView(): void {
		return;
	}
}

class FakeDocument {
	activeElement: FakeElement | null = null;
	slides = 0;
	defaultView: { matchMedia: (query: string) => { matches: boolean; addEventListener: (type: string, listener: (event: { matches: boolean }) => void) => void } } | null = null;
	macChanges: ((event: { matches: boolean }) => void)[] = [];
	startViewTransition(change: () => void): void {
		this.slides++;
		change();
	}
	createElement(tag: string): FakeElement {
		return new FakeElement(this, tag);
	}
	createTextNode(text: string): FakeText {
		return new FakeText(text);
	}
}

function started(macIsDark = false): { dispatch: (message: Message) => void; root: FakeElement; time: { now: number }; timers: { ms: number; run: () => void }[]; sent: Request[] } {
	const document = new FakeDocument();
	document.defaultView = { matchMedia: () => ({ matches: macIsDark, addEventListener: (_type, listener) => document.macChanges.push(listener) }) };
	const root = new FakeElement(document, "div");
	const time = { now: 1_000_000 };
	const timers: { ms: number; run: () => void }[] = [];
	const sent: Request[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests), { now: () => time.now, later: (ms, run) => timers.push({ ms, run }) });
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	return { dispatch, root, time, timers, sent };
}

function focused(root: FakeElement): FakeElement | null {
	return root.ownerDocument.activeElement;
}

test("menu commands (review): Search puts the cursor in the search field, not the question box behind it, so typing searches instead of asking", () => {
	const { dispatch, root } = started();
	assert.equal(focused(root)?.getAttribute("name"), "question");
	dispatch({ kind: "command", command: "search" });
	assert.equal(focused(root)?.getAttribute("data-autofocus"), "true");
	assert.notEqual(focused(root)?.getAttribute("name"), "question");
});

test("menu commands (review): New class puts the cursor in the class name field, and choosing a search result leaves it in the opened screen", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "command", command: "new-class" });
	assert.equal(focused(root)?.getAttribute("name"), "name");

	dispatch({ kind: "command", command: "search" });
	dispatch({ kind: "typed", query: "cell" });
	dispatch({ kind: "choose" });
	assert.equal(focused(root)?.getAttribute("name"), "question");
});

test("motion (brief): a tab label opened by a click animates from its start, and one opened by a keyboard command is already settled", () => {
	const delay = (root: FakeElement): number => Number(root.querySelector('[data-enter="tab-name-files"]')?.style.animationDelay.replace("ms", ""));
	const clicked = started();
	clicked.dispatch({ kind: "tab", tab: "files" });
	assert.ok(delay(clicked.root) >= -1);

	const keyboard = started();
	keyboard.dispatch({ kind: "command", command: "tab-files" });
	assert.ok(delay(keyboard.root) <= -60_000 + 1);
});

function readingSource(): ReturnType<typeof started> {
	const open = started();
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	const cite = open.root.querySelectorAll("button").find((each) => each.getAttribute("class")?.split(" ").includes("cite") === true);
	assert.ok(cite);
	open.dispatch({ kind: "open", reply: 0, citation: given.notesPage3 });
	open.dispatch({ kind: "source", view: given.page3 });
	return open;
}

test("menu commands (review): Focus the question box goes to the question box after coming back from a source and while the class name field is open", () => {
	const open = readingSource();
	open.dispatch({ kind: "back" });
	open.dispatch({ kind: "command", command: "focus-question" });
	assert.equal(focused(open.root)?.getAttribute("name"), "question");

	open.dispatch({ kind: "command", command: "new-class" });
	assert.equal(focused(open.root)?.getAttribute("name"), "name");
	open.dispatch({ kind: "command", command: "focus-question" });
	assert.equal(focused(open.root)?.getAttribute("name"), "question");
});

test("motion (brief): closing the source panel slides on a click and does not on a menu shortcut", () => {
	const clicked = readingSource();
	const page = clicked.root.ownerDocument;
	const opened = page.slides;
	assert.equal(opened, 1);
	clicked.dispatch({ kind: "back" });
	assert.equal(page.slides, 2);

	const keyboard = readingSource();
	const before = keyboard.root.ownerDocument.slides;
	keyboard.dispatch({ kind: "command", command: "back" });
	assert.equal(keyboard.root.ownerDocument.slides, before);
});

function rect(left: number, right: number, top: number, bottom: number): Rect {
	return { left, right, top, bottom, width: right - left, height: bottom - top };
}

function placedBeside(chip: Rect, conversation: Rect): Map<string, string> {
	const set = new Map<string, string>();
	const preview = { getBoundingClientRect: () => rect(0, 250, 0, 123.4), setAttribute: (name: string, value: string) => set.set(name, value) };
	const frame = { getBoundingClientRect: () => conversation };
	const wrap = {
		getBoundingClientRect: () => chip,
		querySelector: (selector: string) => (selector === ".preview" ? preview : null),
		closest: (selector: string) => (selector === ".scroll" ? frame : null),
	};
	placePreview({ closest: (selector: string) => (selector === ".cite-wrap" ? wrap : null) });
	return set;
}

test("citation preview (approved preview): the preview opens centred under its chip, slides inside the conversation at its edge, and opens above a chip near its bottom", () => {
	const wholeChat = rect(212, 1000, 52, 526);
	const besideSource = rect(212, 660, 52, 526);
	assert.deepEqual([...placedBeside(rect(547.1, 568.1, 152, 176), wholeChat)], [["style", "--nudge: 0px"], ["data-side", "below"]]);
	assert.deepEqual([...placedBeside(rect(287.3, 308.3, 200, 224), besideSource)], [["style", "--nudge: 47px"], ["data-side", "below"]]);
	assert.deepEqual([...placedBeside(rect(592, 613, 416.2, 440.2), wholeChat)], [["style", "--nudge: 0px"], ["data-side", "above"]]);
});

test("copy (goal): the Copy button keeps the cursor while it says Copied, and goes back to Copy by itself", () => {
	const open = started();
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	const copyButton = (): FakeElement => {
		const found = open.root.querySelectorAll("button").find((each) => each.getAttribute("aria-label") === "Copy answer");
		assert.ok(found);
		return found;
	};
	copyButton().focus();
	open.dispatch({ kind: "copy", reply: 0 });
	assert.equal(open.sent.at(-1)?.call, "copy");
	open.dispatch({ kind: "copied", reply: 0, ok: true });
	assert.equal(copyButton().textContent, "Copied");
	assert.equal(focused(open.root), copyButton());
	assert.deepEqual(open.timers.map((each) => each.ms), [1600]);
	open.timers[0]?.run();
	assert.equal(copyButton().textContent, "Copy");

	open.dispatch({ kind: "copied", reply: 0, ok: false });
	assert.equal(open.timers.length, 1);
});

test("look (goal): the window asks for its saved look at opening, and the look row follows what the window shows, including a change of the Mac's own look", () => {
	const light = started();
	assert.ok(light.sent.some((request) => request.call === "look"));
	const wording = (open: ReturnType<typeof started>): string[] => open.root.querySelectorAll("li").map((each) => each.textContent).filter((text) => text.startsWith("Switch to"));
	light.dispatch({ kind: "search", open: true });
	assert.deepEqual(wording(light), ["Switch to the dark lookView"]);

	const dark = started(true);
	dark.dispatch({ kind: "search", open: true });
	assert.deepEqual(wording(dark), ["Switch to the light lookView"]);
	dark.root.ownerDocument.macChanges.forEach((listener) => {
		listener({ matches: false });
	});
	assert.deepEqual(wording(dark), ["Switch to the dark lookView"]);
});

test("search (goal): choosing the Ask row with nothing typed leaves the cursor in the question box", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "search", open: true });
	dispatch({ kind: "choose", at: 0 });
	assert.equal(focused(root)?.getAttribute("name"), "question");
});

test("worked example (review): with an example and a practice problem on screen, each answer box keeps its own typed text across a redraw and Check sends that box's text", () => {
	const open = started();
	open.dispatch({ kind: "asked", view: given.answered(given.solvedExample) });
	open.dispatch({ kind: "asked", view: given.answered(given.practiceProblem) });
	const boxes = (): FakeElement[] => open.root.querySelectorAll("input").filter((each) => each.getAttribute("class")?.split(" ").includes("tryi") === true);
	assert.equal(boxes().length, 2);
	assert.notEqual(boxes()[0]?.getAttribute("name"), boxes()[1]?.getAttribute("name"));
	const second = boxes()[1];
	assert.ok(second);
	second.value = "0.3 million";

	open.dispatch({ kind: "command", command: "focus-question" });
	assert.equal(boxes()[0]?.value, "");
	assert.equal(boxes()[1]?.value, "0.3 million");

	const forms = open.root.querySelectorAll("form").filter((each) => each.getAttribute("class")?.split(" ").includes("try-form") === true);
	assert.equal(forms.length, 2);
	for (const listener of forms[1]?.listeners.get("submit") ?? []) {
		listener({ preventDefault: () => undefined });
	}
	assert.deepEqual(open.sent.filter((each) => each.call === "checkAnswer"), [{ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 2, at: 1, answer: "0.3 million" }]);
});
