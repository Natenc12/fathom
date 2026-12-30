import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskView, GuideHint, KeptDrafts, ReviewCard, ReviewResultView } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { mount, placePreview, gatherFor } from "./mount.ts";
import type { PageRoot, Rect } from "./mount.ts";
import { fromKept, opening } from "./workspace.ts";
import { guideKey } from "./words.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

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
	children: Child[] = [];
	scrollTop = 0;
	#value: string | undefined;
	selectionStart = 0;
	selectionEnd = 0;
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

	get value(): string {
		return this.#value ?? (this.tagName === "TEXTAREA" ? this.textContent : (this.getAttribute("value") ?? ""));
	}

	set value(text: string) {
		this.#value = text;
		this.setSelectionRange(text.length, text.length);
	}

	setSelectionRange(start: number, end: number): void {
		this.selectionStart = start;
		this.selectionEnd = end;
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, value);
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null;
	}

	readonly listeners: { type: string; run: (event: never) => void }[] = [];

	addEventListener(type: string, run: (event: never) => void): void {
		this.listeners.push({ type, run });
	}

	fire(type: string, event: object | number = {}): void {
		const given = typeof event === "number" ? { button: event } : event;
		for (const each of this.listeners.filter((listener) => listener.type === type)) {
			each.run({ button: 0, preventDefault: () => undefined, ...given } as never);
		}
	}

	requestSubmit(): void {
		this.fire("submit");
	}

	append(...children: Child[]): void {
		this.children.push(...children);
	}

	get childNodes(): Child[] {
		return this.children;
	}

	insertBefore(child: Child, before: Child | null): void {
		this.children = this.children.filter((each) => each !== child);
		const at = before === null ? -1 : this.children.indexOf(before);
		if (at < 0) {
			this.children.push(child);
		} else {
			this.children.splice(at, 0, child);
		}
	}

	removeChild(child: Child): void {
		this.children = this.children.filter((each) => each !== child);
	}

	removeAttribute(name: string): void {
		this.attributes.delete(name);
	}

	matches(selector: string): boolean {
		return selector.split(",").some((part) => {
			const text = part.trim();
			const named = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(text);
			if (named?.[1] !== undefined) {
				const found = this.attributes.get(named[1]);
				return named[2] === undefined ? found !== undefined : found === named[2];
			}
			return text.startsWith(".") ? (this.attributes.get("class") ?? "").split(" ").includes(text.slice(1)) : text === this.tagName.toLowerCase();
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
		this.ownerDocument.scrolledTo.push(this);
	}
}

class FakeDocument {
	activeElement: FakeElement | null = null;
	scrolledTo: FakeElement[] = [];
	readonly keydowns: ((event: object) => void)[] = [];
	defaultView: { matchMedia: (query: string) => { matches: boolean; addEventListener: (type: string, listener: (event: { matches: boolean }) => void) => void } } | null = null;
	macChanges: ((event: { matches: boolean }) => void)[] = [];
	addEventListener(_type: "keydown", run: (event: object) => void): void {
		this.keydowns.push(run);
	}
	createElement(tag: string): FakeElement {
		return new FakeElement(this, tag);
	}
	createTextNode(text: string): FakeText {
		return new FakeText(text);
	}
}

function started(macIsDark = false, start = opening): { dispatch: (message: Message) => void; root: FakeElement; timers: { ms: number; run: () => void }[]; sent: Request[] } {
	const document = new FakeDocument();
	const mac = { matches: macIsDark, addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => document.macChanges.push(listener) };
	document.defaultView = { matchMedia: (query) => (query.includes("prefers-color-scheme") ? mac : { matches: false, addEventListener: () => undefined }) };
	const root = new FakeElement(document, "div");
	const timers: { ms: number; run: () => void }[] = [];
	const sent: Request[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests), { later: (ms, run) => timers.push({ ms, run }) }, undefined, start);
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	return { dispatch, root, timers, sent };
}

function focused(root: FakeElement): FakeElement | null {
	return root.ownerDocument.activeElement;
}

test("search: choosing a file puts the cursor on the opened file's Close button, as opening it from its card does", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "search", open: true });
	dispatch({ kind: "typed", query: "watershed notes" });
	dispatch({ kind: "choose" });
	const close = root.querySelector(".back");
	assert.ok(close);
	assert.equal(focused(root), close);

	root.ownerDocument.activeElement = null;
	dispatch({ kind: "close-file" });
	assert.equal(focused(root)?.getAttribute("aria-label"), "Open watershed-notes.pdf", "closing it leaves the cursor on its card");
});

test("search: how many pages came waits until words are four seconds old, counted from when they were said", (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
	const { dispatch, sent, root } = started();
	const file = given.library.shown === "classes" ? given.library.classes.find((each) => each.name === given.hydrology)?.files[0] : undefined;
	assert.ok(file);
	const said = (): string | undefined => root.querySelectorAll(".sr-only").at(-1)?.textContent;
	dispatch({ kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } });
	const deleted = said();
	assert.match(deleted ?? "", /^Deleted/);
	t.mock.timers.tick(1500);
	dispatch({ kind: "search", open: true });
	dispatch({ kind: "typed", query: "krebs" });
	dispatch({ kind: "pagesFound", query: "krebs", look: 0, view: { shown: "pages", pages: [{ fileId: file.id, page: 1, title: [], snippet: ["Krebs"] }] } });
	t.mock.timers.tick(1000);
	dispatch({ kind: "typingRested", typed: 1, at: Date.now() });
	assert.equal(said(), deleted);
	assert.deepEqual(sent.at(-1), { call: "restAfterTyping", typed: 1, wait: 1500 });
	t.mock.timers.tick(1500);
	dispatch({ kind: "typingRested", typed: 1, at: Date.now() });
	assert.equal(said(), "1 page in your files");
});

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

test("search: Tab and Shift+Tab move the selected row and leave the cursor in the field, while Shift+Tab in the question box moves back as in any field", () => {
	const { dispatch, root } = started();
	const press = (shiftKey: boolean): boolean => {
		let stopped = false;
		focused(root)?.fire("keydown", { key: "Tab", shiftKey, preventDefault: () => (stopped = true) });
		return stopped;
	};
	const selected = (): number => root.querySelectorAll('[role="option"]').findIndex((each) => each.getAttribute("aria-selected") === "true");
	assert.equal(press(true), false);
	assert.equal(focused(root)?.value, "");

	dispatch({ kind: "command", command: "search" });
	assert.deepEqual([press(false), selected()], [true, 1]);
	assert.deepEqual([press(false), selected()], [true, 2]);
	assert.deepEqual([press(true), selected()], [true, 1]);
});

test("motion (brief): a page opened by a click animates from its start, and one opened by a keyboard command is already settled", () => {
	const delay = (root: FakeElement): number => Number(root.querySelector('[data-enter="review-start-Hydrology"]')?.style.animationDelay.replace("ms", ""));
	const known: Message = { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ name: given.hydrology, due: 6, daily: 6, minutes: 5, total: 6, totalMinutes: 5, topics: [], week: [], next: null, minutesFor: [] }] } } };
	const clicked = started();
	clicked.dispatch(known);
	clicked.dispatch({ kind: "tab", tab: "review" });
	assert.ok(delay(clicked.root) >= -1);

	const keyboard = started();
	keyboard.dispatch(known);
	keyboard.dispatch({ kind: "command", command: "tab-review" });
	assert.ok(delay(keyboard.root) <= -60_000 + 1);
});

function readingSource(start = opening): ReturnType<typeof started> {
	const open = started(false, start);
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
	const slides = (open: ReturnType<typeof started>): string | null | undefined => open.root.querySelector(".app")?.getAttribute("data-slides");
	const clicked = readingSource();
	assert.equal(slides(clicked), "true");
	clicked.dispatch({ kind: "back" });
	assert.equal(slides(clicked), "true");

	const keyboard = readingSource();
	keyboard.dispatch({ kind: "command", command: "back" });
	assert.equal(slides(keyboard), "false");

	const resized = readingSource();
	resized.dispatch({ kind: "narrow", narrow: true });
	assert.equal(slides(resized), "false", "a window made narrower never squeezes the chat for the length of a slide");
});

test("motion (approved design): the class list slides away and back by its button and by the menu, the button keeps the cursor for a second press, and each time is saved", () => {
	const open = started();
	const button = open.root.querySelector(".sidebar-button") ?? assert.fail("there is no button for the class list");
	const app = open.root.querySelector(".app") ?? assert.fail("nothing is drawn");
	const shown = (): (string | null | undefined)[] => [app.getAttribute("data-sidebar"), app.getAttribute("data-slides"), open.root.querySelector(".sidebar")?.getAttribute("inert")];
	button.focus();
	for (const drawn of [["closed", "true", ""], ["open", "true", null]]) {
		button.fire("click");
		assert.deepEqual(shown(), drawn);
		assert.equal(focused(open.root), button);
	}
	open.dispatch({ kind: "command", command: "toggle-sidebar" });
	assert.deepEqual(shown(), ["closed", "true", ""]);
	assert.deepEqual(
		open.sent.filter((each) => each.call === "setFrame").map(({ frame }) => frame),
		[true, false, true].map((sidebarHidden) => ({ sidebar: 264, panel: 360, sidebarHidden })),
	);
});

test("a class list that was hidden when Fathom was closed is hidden from the first thing drawn", () => {
	const root = new FakeElement(new FakeDocument(), "div");
	const sent: Request[] = [];
	mount(root as unknown as PageRoot, (requests) => sent.push(...requests), {}, undefined, { ...opening, frame: { sidebar: 300, panel: 360, sidebarHidden: true } });
	assert.deepEqual(["data-sidebar", "data-slides"].map((each) => root.querySelector(".app")?.getAttribute(each)), ["closed", null], "and it does not slide away first");
	assert.deepEqual(sent.map(({ call }) => call), ["listClasses", "status", "look"], "opening saves nothing");
});

function sliding(open: ReturnType<typeof started>): { panels: () => (string | null)[]; ends: () => Promise<void> } {
	const slide = Promise.withResolvers<undefined>();
	Object.assign(open.root.querySelector(".app") ?? assert.fail("nothing is drawn"), { getAnimations: () => [{ finished: slide.promise }] });
	return {
		panels: () => open.root.querySelectorAll(".source-panel").map((each) => each.getAttribute("inert")),
		ends: async () => {
			slide.resolve(undefined);
			await new Promise((resolve) => setImmediate(resolve));
		},
	};
}

test("a closed right sidebar stays, out of reach, until its slide has ended, through a redraw in between, and goes at once when nothing slides", async () => {
	const still = readingSource();
	still.dispatch({ kind: "back" });
	assert.equal(still.root.querySelector(".source-panel"), null);

	const closing = readingSource();
	const { panels, ends } = sliding(closing);
	closing.dispatch({ kind: "back" });
	closing.dispatch({ kind: "drop-over", over: true });
	assert.deepEqual(panels(), [""]);
	await ends();
	assert.deepEqual(panels(), []);
});

test("a source opened during the slide, or while another is open, is the only one there, and it stays", async () => {
	const open = readingSource();
	const { panels, ends } = sliding(open);
	open.dispatch({ kind: "back" });
	open.dispatch({ kind: "open", reply: 0, citation: given.notesPage3 });
	assert.deepEqual(panels(), [null]);
	assert.equal(focused(open.root)?.getAttribute("aria-label"), "Close source");
	await ends();
	assert.deepEqual(panels(), [null]);
	open.dispatch({ kind: "open", reply: 0, citation: { ...given.notesPage3, passageId: "p-other" } });
	assert.deepEqual(panels(), [null]);
});

test("closing a source leaves both edges where they are in the page, because moving the one that is held would end its drag", () => {
	const open = readingSource();
	const app = open.root.querySelector(".app") ?? assert.fail("nothing is drawn");
	sliding(open);
	const moved: Child[] = [];
	const insert = app.insertBefore.bind(app);
	app.insertBefore = (child, before) => {
		moved.push(child);
		insert(child, before);
	};
	open.dispatch({ kind: "back" });
	assert.deepEqual(moved, []);
	const parts = app.children.map((each) => (each instanceof FakeElement ? (each.getAttribute("data-edge") ?? each.getAttribute("class")) : ""));
	assert.deepEqual(parts, ["titlebar", "icon-button sidebar-button", "sidebar", "main", "sidebar", "source-panel reader", "panel", "sr-only"]);
});

function dragging(start = opening, side: "sidebar" | "panel" = "sidebar"): { open: ReturnType<typeof started>; edge: FakeElement; shown: () => string | undefined; room: { most: number } } {
	const open = side === "sidebar" ? started(false, start) : readingSource(start);
	const app = open.root.querySelector(".app") ?? assert.fail("nothing is drawn");
	const edge = open.root.querySelector(`[data-edge="${side}"]`) ?? assert.fail(`the ${side} has no edge to drag`);
	const room = { most: 1000 };
	const shown = (): string | undefined => new RegExp(`--${side}-width: \\d+px`).exec(app.getAttribute("style") ?? "")?.[0];
	const sized = open.root.querySelector(side === "sidebar" ? ".sidebar" : ".source-panel") ?? assert.fail(`there is no ${side}`);
	Object.assign(edge, { closest: () => app });
	Object.assign(sized, { getBoundingClientRect: () => ({ width: Math.min(room.most, Number(/\d+/.exec(shown() ?? "")?.[0])) }) });
	return { open, edge, shown, room };
}

test("the class list's edge follows the pointer, an answer that arrives in the middle leaves the width alone, and letting go saves it once", () => {
	const { open, edge, shown } = dragging();
	const saved = (): Request[] => open.sent.filter((request) => request.call === "setFrame");
	edge.fire("pointermove", { clientX: 900 });
	assert.equal(shown(), "--sidebar-width: 264px", "a pointer that only passes over moves nothing");
	edge.fire("pointerdown", { clientX: 266 });
	edge.fire("pointermove", { clientX: 290 });
	edge.fire("pointermove", { clientX: 326 });
	assert.equal(shown(), "--sidebar-width: 324px");
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	assert.equal(shown(), "--sidebar-width: 324px");
	edge.fire("pointermove", { clientX: 316 });
	assert.equal(shown(), "--sidebar-width: 314px");
	assert.deepEqual(saved(), []);
	edge.fire("lostpointercapture");
	assert.deepEqual(saved(), [{ call: "setFrame", frame: { sidebar: 314, panel: 360 } }]);
	assert.equal(edge.getAttribute("aria-valuenow"), "314");
	edge.fire("pointermove", { clientX: 900 });
	edge.fire("pointerdown", { clientX: 316 });
	edge.fire("lostpointercapture");
	assert.equal(saved().length, 1, "a press without a move saves nothing");
	assert.equal(shown(), "--sidebar-width: 314px");
});

test("an edge the window has no room to move keeps the width that was chosen, and one it can move part of the way keeps what is shown", () => {
	const { open, edge, shown, room } = dragging({ ...opening, frame: { sidebar: 340, panel: 360 } });
	assert.equal(shown(), "--sidebar-width: 340px", "the first thing drawn has the width that was saved");
	room.most = 240;
	edge.fire("keydown", { key: "ArrowRight" });
	assert.equal(shown(), "--sidebar-width: 340px");
	room.most = 246;
	edge.fire("pointerdown", { clientX: 246 });
	room.most = 270;
	edge.fire("pointermove", { clientX: 330 });
	edge.fire("lostpointercapture");
	assert.equal(shown(), "--sidebar-width: 270px");
	edge.fire("keydown", { key: "ArrowLeft" });
	assert.deepEqual(open.sent.at(-1), { call: "setFrame", frame: { sidebar: 260, panel: 360 } });
});

test("a class list hidden by its shortcut in the middle of a drag, or hidden and shown again, keeps the width it was dragged to, let go during the slide or after it", () => {
	for (const { hidden, left, slides } of [{ hidden: true, left: 0, slides: false }, { hidden: true, left: 220, slides: true }, { hidden: false, left: 222, slides: true }]) {
		const { open, edge, shown, room } = dragging();
		edge.fire("pointerdown", { clientX: 266 });
		edge.fire("pointermove", { clientX: 302 });
		open.dispatch({ kind: "command", command: "toggle-sidebar" });
		if (!hidden) {
			open.dispatch({ kind: "command", command: "toggle-sidebar" });
		}
		room.most = left;
		if (slides) {
			sliding(open);
		}
		edge.fire("lostpointercapture");
		assert.equal(shown(), "--sidebar-width: 300px", `with ${String(left)}px of the list on the screen`);
		assert.deepEqual(open.sent.at(-1), { call: "setFrame", frame: { sidebar: 300, panel: 360, sidebarHidden: hidden } });
	}
});

test("the right sidebar's edge makes it wider to the left, by pointer and by key, beside the class list's own width, and closing it in the middle of a drag keeps the width", () => {
	const { open, edge, shown } = dragging({ ...opening, frame: { sidebar: 300, panel: 400 } }, "panel");
	assert.equal(shown(), "--panel-width: 400px", "the first thing drawn has the width that was saved");
	edge.fire("pointerdown", { clientX: 900 });
	edge.fire("pointermove", { clientX: 860 });
	assert.equal(shown(), "--panel-width: 440px");
	edge.fire("lostpointercapture");
	edge.fire("keydown", { key: "ArrowRight" });
	assert.equal(shown(), "--panel-width: 430px");
	assert.equal(edge.getAttribute("aria-valuenow"), "430");
	edge.fire("pointerdown", { clientX: 870 });
	edge.fire("pointermove", { clientX: 820 });
	open.dispatch({ kind: "command", command: "back" });
	edge.fire("lostpointercapture");
	assert.deepEqual(
		open.sent.filter((request) => request.call === "setFrame").map(({ frame }) => frame),
		[440, 430, 480].map((panel) => ({ sidebar: 300, panel })),
	);
});

test("Esc shuts the right sidebar from anywhere on the page, but not while words are typed, a menu is open or something nearer took the key", () => {
	const open = started();
	open.dispatch({ kind: "tab", tab: "map" });
	open.dispatch({ kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap });
	const shown = (): boolean => open.root.querySelector(".topic-panel") !== null;
	const esc = (event: object = {}): void => {
		open.root.ownerDocument.keydowns.forEach((run) => {
			run({ key: "Escape", target: null, preventDefault: () => undefined, ...event });
		});
	};
	esc({ defaultPrevented: true });
	esc({ target: { closest: (selector: string) => (selector === "input, textarea" ? {} : null) } });
	esc({ key: "a" });
	const covers: [Message, Message][] = [
		[{ kind: "search", open: true }, { kind: "search", open: false }],
		[{ kind: "menu", target: { kind: "class", name: given.hydrology }, x: 10, y: 10 }, { kind: "menu-close" }],
		[{ kind: "modes", open: true }, { kind: "modes", open: false }],
		[{ kind: "adding", open: "menu" }, { kind: "adding", open: undefined }],
	];
	for (const [opened, closed] of covers) {
		open.dispatch(opened);
		esc();
		open.dispatch(closed);
		assert.equal(shown(), true, `Esc under what is open (${opened.kind})`);
	}
	esc();
	assert.equal(shown(), false);
	assert.equal(focused(open.root)?.getAttribute("data-return"), "true", "the cursor is on the topic that was shown");
	const nameFields: Message[] = [
		{ kind: "making", open: true },
		{ kind: "rename-start", target: { kind: "class", name: given.hydrology } },
	];
	for (const naming of nameFields) {
		open.dispatch({ kind: "topic", id: "0-0" });
		open.dispatch(naming);
		assert.equal(shown(), true);
		esc();
		assert.equal(shown(), false, `Esc outside the name field (${naming.kind})`);
	}
});

function rect(left: number, right: number, top: number, bottom: number): Rect {
	return { left, right, top, bottom, width: right - left, height: bottom - top };
}

function placedBeside(chip: Rect, conversation: Rect, { visibleWidth, messageBox }: { visibleWidth?: number; messageBox?: Rect } = {}): Map<string, string> {
	const set = new Map<string, string>();
	const preview = { getBoundingClientRect: () => rect(0, 250, 0, 123.4), setAttribute: (name: string, value: string) => set.set(name, value) };
	const frame = { getBoundingClientRect: () => conversation, ...(visibleWidth === undefined ? {} : { clientWidth: visibleWidth, clientLeft: 0 }) };
	const chat = { querySelector: (selector: string) => (selector === ".composer" && messageBox !== undefined ? { getBoundingClientRect: () => messageBox } : null) };
	const wrap = {
		getBoundingClientRect: () => chip,
		querySelector: (selector: string) => (selector === ".preview" ? preview : null),
		closest: (selector: string) => (selector === ".scroll" ? frame : selector === ".chat" ? chat : null),
	};
	placePreview({ closest: (selector: string) => (selector === ".cite-wrap" ? wrap : null) });
	return set;
}

function readingFile(): { open: ReturnType<typeof started>; box: () => FakeElement; press: (key: string, event?: object) => void; asked: () => number[]; answer: () => void } {
	const open = started();
	const asks = (): Extract<Request, { call: "readPage" }>[] => open.sent.filter((each) => each.call === "readPage");
	const answer = (): void => {
		const last = asks().at(-1) ?? assert.fail("no page was asked for");
		open.dispatch({ kind: "paged", ticket: last.ticket, view: { shown: "page", className: given.hydrology, id: last.fileId, file: "watershed-notes.pdf", unit: "page", pageOrSlide: last.page, pageCount: 12, text: `Words of page ${String(last.page)}.` } });
	};
	const press = (key: string, event: object = {}): void => {
		open.root.querySelector(".source-panel")?.fire("keydown", { key, target: null, ...event });
	};
	open.dispatch({ kind: "open-file", id: "d-1c0a" });
	answer();
	return { open, box: () => open.root.querySelector('[name="page"]') ?? assert.fail("there is no page box"), press, asked: () => asks().map((each) => each.page), answer };
}

test("page keys: the arrows, Page Up and Page Down turn pages in the right sidebar, Home and End go to the ends, and none does while words are typed or with Shift, Option or Command", () => {
	const { box, press, asked, answer } = readingFile();
	for (const [key, page] of [["ArrowRight", 2], ["PageDown", 3], ["ArrowLeft", 2], ["PageUp", 1], ["End", 12], ["Home", 1]] as const) {
		press(key);
		answer();
		assert.equal(asked().at(-1), page, key);
		assert.equal(box().getAttribute("value"), String(page), key);
	}
	const before = asked().length;
	press("ArrowRight", { target: { closest: (selector: string) => (selector === "input, textarea" ? {} : null) } });
	for (const held of ["shiftKey", "altKey", "metaKey", "ctrlKey"]) {
		press("ArrowRight", { [held]: true });
	}
	assert.equal(asked().length, before);
});

test("page keys: a held key turns a page only once the one before it is shown, and quick separate presses all count", () => {
	const { press, asked, answer } = readingFile();
	press("ArrowRight");
	for (let at = 0; at < 30; at++) {
		press("ArrowRight", { repeat: true });
	}
	assert.deepEqual(asked(), [1, 2]);
	answer();
	assert.deepEqual(asked(), [1, 2], "nothing was waiting in line");
	press("ArrowRight", { repeat: true });
	assert.deepEqual(asked(), [1, 2, 3]);
	press("ArrowRight");
	press("ArrowRight");
	answer();
	assert.deepEqual(asked(), [1, 2, 3, 5]);
});

test("holding Enter on a button presses it once", () => {
	const { root } = started();
	const button = { closest: (selector: string) => (selector === "button" ? button : null) };
	const enter = (repeat: boolean): boolean => {
		let prevented = false;
		root.fire("keydown", { key: "Enter", target: button, repeat, preventDefault: () => { prevented = true; } });
		return prevented;
	};
	assert.deepEqual([enter(false), enter(true)], [false, true]);
});

test("page keys: in the source panel they turn pages too, and a held key waits for the picture of each page", () => {
	const open = readingSource();
	open.dispatch({ kind: "source", view: given.page3Pictured });
	const asked = (): number[] => open.sent.flatMap((each) => (each.call === "drawPage" ? [each.page] : []));
	const press = (key: string, repeat = false): void => {
		open.root.querySelector(".source-panel")?.fire("keydown", { key, target: null, repeat });
	};
	const drew = (page: number): void => {
		open.dispatch({ kind: "drew", className: given.hydrology, passageId: given.notesPage3.passageId, page, view: { shown: "picture", picture: { src: `data:image/webp;base64,PAGE${String(page)}`, width: 1000, height: 1294, marks: [] } } });
	};
	const shown = (): string | null | undefined => open.root.querySelector('[name="page"]')?.getAttribute("value");
	press("ArrowRight");
	for (let at = 0; at < 30; at++) {
		press("ArrowRight", true);
	}
	assert.deepEqual([shown(), asked()], ["4", [4]]);
	drew(4);
	press("ArrowRight", true);
	drew(5);
	assert.deepEqual([shown(), asked()], ["5", [4, 5]]);
	for (const [key, page] of [["PageUp", "4"], ["ArrowLeft", "3"], ["PageDown", "4"], ["End", "12"], ["Home", "1"]] as const) {
		press(key);
		assert.equal(shown(), page, key);
	}
	assert.deepEqual(asked(), [4, 5, 12, 1], "a separate press does not wait for page 12");
	press("ArrowRight", true);
	drew(12);
	press("ArrowRight", true);
	assert.deepEqual([shown(), asked()], ["1", [4, 5, 12, 1]], "a held key waits for page 1, which is on show");
	drew(1);
	press("ArrowRight", true);
	assert.deepEqual([shown(), asked()], ["2", [4, 5, 12, 1, 2]]);
});

test("page box: Enter leaves the page opened in the box with its number selected, words that are no number give way to the page on show, and so does a number left without Enter", () => {
	const { open, box, asked, answer } = readingFile();
	const enter = (typed: string): void => {
		box().value = typed;
		open.root.querySelector(".page-box")?.fire("submit");
	};
	enter("80");
	answer();
	assert.equal(asked().at(-1), 12);
	assert.deepEqual([box().value, box().selectionStart, box().selectionEnd], ["12", 0, 2]);
	enter("abc");
	assert.equal(box().value, "12");
	box().value = "7";
	box().focus();
	open.root.fire("focusout", { target: { closest: () => box() } });
	assert.equal(box().value, "7", "the cursor is still in the box when another app comes to the front");
	open.root.ownerDocument.activeElement = null;
	open.root.fire("focusout", { target: { closest: () => box() } });
	assert.equal(box().value, "12");
	assert.equal(asked().at(-1), 12);
});

test("page box: pressing a source's number again puts its page back in the box, and a page that arrives takes the place of an untouched number, never of a half-typed one", () => {
	const open = readingSource();
	const box = (): FakeElement => open.root.querySelector('[name="page"]') ?? assert.fail("there is no page box");
	open.dispatch({ kind: "source", view: given.page3Pictured });
	open.dispatch({ kind: "stepPage", by: 1 });
	open.dispatch({ kind: "stepPage", by: 1 });
	assert.equal(box().value, "5");
	open.dispatch({ kind: "open", reply: 0, citation: given.notesPage3 });
	assert.equal(box().value, "3");
	open.dispatch({ kind: "stepPage", by: 1 });
	box().value = "1";
	open.dispatch({ kind: "open", reply: 0, citation: given.notesPage3 });
	assert.equal(box().value, "1");

	const reader = readingFile();
	reader.press("ArrowRight");
	reader.answer();
	assert.equal(reader.box().value, "2");
	reader.press("ArrowRight");
	reader.box().value = "7";
	reader.answer();
	assert.equal(reader.box().value, "7");
	reader.open.root.fire("focusout", { target: { closest: () => reader.box() } });
	assert.equal(reader.box().value, "3");
});

test("citation preview (approved preview): the preview opens centred under its chip, slides inside the conversation at its edge, and opens above a chip near its bottom", () => {
	const wholeChat = rect(212, 1000, 52, 526);
	const besideSource = rect(212, 660, 52, 526);
	assert.deepEqual([...placedBeside(rect(547.1, 568.1, 152, 176), wholeChat)], [["style", "--nudge: 0px"], ["data-side", "below"]]);
	assert.deepEqual([...placedBeside(rect(287.3, 308.3, 200, 224), besideSource)], [["style", "--nudge: 47px"], ["data-side", "below"]]);
	assert.deepEqual([...placedBeside(rect(592, 613, 416.2, 440.2), wholeChat)], [["style", "--nudge: 0px"], ["data-side", "above"]]);
});

test("citation preview (goal): beside a scroll bar the Mac always shows, a preview at the conversation's right edge slides clear of the bar instead of under it", () => {
	const narrowChatBox = rect(212, 800, 52, 606);
	const widthBesideItsBar = 573;
	const chipAtItsRightEdge = rect(700.484375, 719.484375, 315.1875, 342.1875);
	assert.deepEqual([...placedBeside(chipAtItsRightEdge, narrowChatBox, { visibleWidth: widthBesideItsBar })], [["style", "--nudge: -58px"], ["data-side", "below"]]);
});

test("citation preview: the message box lies over the end of the conversation, so a preview that would reach behind the box opens above its chip", () => {
	const chat = rect(212, 1000, 52, 588);
	const side = (messageBoxTop: number): string | undefined => placedBeside(rect(592, 613, 376, 400), chat, { messageBox: rect(300, 912, messageBoxTop, 620) }).get("data-side");
	assert.deepEqual([side(532), side(531)], ["below", "above"]);
});

test("copy (goal): the Copy button keeps the cursor while it says Copied, and goes back to Copy by itself", () => {
	const open = started();
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	const copyButton = (): FakeElement => {
		const found = open.root.querySelectorAll("button").find((each) => each.getAttribute("aria-label") === "Copy" || each.getAttribute("aria-label") === "Copied");
		assert.ok(found);
		return found;
	};
	copyButton().focus();
	open.dispatch({ kind: "copy", reply: 0 });
	assert.equal(open.sent.at(-1)?.call, "copy");
	open.dispatch({ kind: "copied", reply: 0, ok: true });
	assert.equal(copyButton().getAttribute("aria-label"), "Copied");
	assert.equal(focused(open.root), copyButton());
	assert.deepEqual(open.timers.map((each) => each.ms), [1600]);
	open.timers[0]?.run();
	assert.equal(copyButton().getAttribute("aria-label"), "Copy");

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

function submitName(root: FakeElement, field: "name" | "rename", text: string): void {
	const box = root.querySelector(`[name="${field}"]`);
	assert.ok(box, `no ${field} box is drawn`);
	box.value = text;
	root.querySelectorAll("form").find((each) => each.all().includes(box))?.fire("submit");
}

const renameHydrology: Message = { kind: "rename-start", target: { kind: "class", name: given.hydrology } };
const renameNotes: Message = { kind: "rename-start", target: { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } };

test("class and file names (review): a name refused for a new class, a class or a file is still in its box beside the reason, was there while the library was asked, and can be sent again", () => {
	const refusal = { shown: "problem", message: "Choose another name." } as const;
	const asked: { field: "name" | "rename"; opens: Message[]; refused: Message }[] = [
		{ field: "name", opens: [{ kind: "making", open: true }], refused: { kind: "made", view: refusal } },
		{ field: "rename", opens: [renameHydrology], refused: { kind: "renamed-class", name: given.hydrology, view: refusal } },
		{ field: "rename", opens: [{ kind: "tab", tab: "files" }, renameNotes], refused: { kind: "renamed-file", className: given.hydrology, id: "d-1c0a", view: refusal } },
	];
	for (const { field, opens, refused } of asked) {
		const { dispatch, root, sent } = started();
		opens.forEach(dispatch);
		submitName(root, field, "Fall Hydrology 2026");
		assert.equal(root.querySelector(`[name="${field}"]`)?.value, "Fall Hydrology 2026", refused.kind);

		dispatch(refused);
		assert.ok(root.textContent.includes("Choose another name."), refused.kind);
		assert.equal(root.querySelector(`[name="${field}"]`)?.value, "Fall Hydrology 2026", refused.kind);

		const before = sent.length;
		submitName(root, field, "Fall Hydrology 2026");
		assert.equal(sent.length, before + 1, refused.kind);
	}
});

test("class and file names (review): Enter pressed again before a class's new name is answered sends nothing more, and after a refusal the same name can be sent again", () => {
	const { dispatch, root, sent } = started();
	const renames = (): number => sent.filter((each) => each.call === "renameClass").length;
	dispatch(renameHydrology);
	submitName(root, "rename", "Rivers");
	submitName(root, "rename", "Rivers");
	assert.equal(renames(), 1);

	dispatch({ kind: "renamed-class", name: given.hydrology, view: { shown: "problem", message: "A class called 'Rivers' already exists; choose another name." } });
	submitName(root, "rename", "Rivers");
	assert.equal(renames(), 2);
});

test("class and file names (review): Enter pressed again before a new class's name is answered asks once, while another name is still asked, and once it is answered the same name can be sent again", () => {
	const { dispatch, root, sent } = started();
	const made = (): string[] => sent.flatMap((each) => (each.call === "addClass" ? [each.name] : []));
	dispatch({ kind: "making", open: true });
	submitName(root, "name", "Rivers");
	submitName(root, "name", "Rivers ");
	assert.deepEqual(made(), ["Rivers"]);

	const refused: Message = { kind: "made", view: { shown: "problem", message: "A class called 'Rivers' already exists; choose another name." } };
	dispatch(refused);
	submitName(root, "name", "Rivers");
	submitName(root, "name", "Rivers 2");
	submitName(root, "name", "Rivers 2");
	assert.deepEqual(made(), ["Rivers", "Rivers", "Rivers 2"]);

	dispatch(refused);
	dispatch({ kind: "made", view: { shown: "made", name: "Rivers 2", pair: 3, classes: given.library } });
	dispatch({ kind: "making", open: true });
	submitName(root, "name", "Rivers 2");
	assert.deepEqual(made(), ["Rivers", "Rivers", "Rivers 2", "Rivers 2"]);
});

test("class and file names (review): the next class name typed replaces the one sent before it, while a name just refused can be added to", () => {
	const making: Message = { kind: "making", open: true };
	const refused: Message = { kind: "made", view: { shown: "problem", message: "A class called 'Rivers' already exists; choose another name." } };
	const cases: { steps: (string | Message)[]; asks: string[]; left: string }[] = [
		{ steps: ["Rivers", "Soil", "Oceans"], asks: ["Rivers", "Soil", "Oceans"], left: "Oceans" },
		{ steps: ["Rivers", making, "Soil"], asks: ["Rivers", "Soil"], left: "Soil" },
		{ steps: ["Rivers", "Soil", "Rivers", "Oceans"], asks: ["Rivers", "Soil", "Oceans"], left: "Oceans" },
		{ steps: ["Rivers", refused, " 2"], asks: ["Rivers", "Rivers 2"], left: "Rivers 2" },
		{ steps: ["Rivers", refused, making, "Soil"], asks: ["Rivers", "Soil"], left: "Soil" },
		{ steps: ["Rivers", "Soil", refused, "Oceans"], asks: ["Rivers", "Soil", "Oceans"], left: "Oceans" },
	];
	for (const { steps, asks, left } of cases) {
		const { dispatch, root, sent } = started();
		dispatch(making);
		for (const step of steps) {
			const box = root.querySelector('[name="name"]');
			assert.ok(box);
			if (typeof step === "string") {
				submitName(root, "name", box.value.slice(0, box.selectionStart) + step + box.value.slice(box.selectionEnd));
			} else {
				dispatch(step);
			}
		}
		assert.deepEqual(sent.flatMap((each) => (each.call === "addClass" ? [each.name] : [])), asks);
		assert.equal(root.querySelector('[name="name"]')?.value, left);
	}
});

test("class and file names (review): a name refused while the next is being typed, or after its own cursor was moved, leaves the cursor where it is", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "making", open: true });
	submitName(root, "name", "Rivers");
	const box = root.querySelector('[name="name"]');
	assert.ok(box);
	for (const [typed, at] of [["So", 1], ["Rivers", 3]] as const) {
		box.value = typed;
		box.setSelectionRange(at, at);
		dispatch({ kind: "made", view: { shown: "problem", message: "Choose another name." } });
		assert.deepEqual([box.value, box.selectionStart, box.selectionEnd], [typed, at, at]);
	}
});

test("class and file names (review): Rename selects a file's name without its ending, and the whole name of a class or a chat", () => {
	const { dispatch, root, sent } = started();
	const listing = sent.findLast((each) => each.call === "listConversations");
	assert.ok(listing);
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing.ticket, view: given.hydrologyConversations });
	const selected = (): string | undefined => {
		const box = root.querySelector('[name="rename"]');
		return box?.value.slice(box.selectionStart, box.selectionEnd);
	};
	dispatch(renameHydrology);
	assert.equal(selected(), given.hydrology);
	dispatch({ kind: "rename-start", target: { kind: "chat", className: given.hydrology, conversation: 1 } });
	assert.equal(selected(), given.grounded.question);
	dispatch({ kind: "tab", tab: "files" });
	dispatch(renameNotes);
	assert.equal(selected(), "watershed-notes");
	dispatch({ kind: "rename-start", target: { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } });
	assert.equal(selected(), "groundwater-week-5");
});

test("class and file names (review): choosing Rename on a second file opens a box of its own, not the one holding the name typed for the first", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "tab", tab: "files" });
	dispatch(renameNotes);
	const first = root.querySelector('[name="rename"]');
	assert.ok(first);
	first.value = "week-1.pdf";

	dispatch({ kind: "rename-start", target: { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } });
	const second = root.querySelector('[name="rename"]');
	assert.ok(second);
	assert.equal(second.getAttribute("value"), "groundwater-week-5.pptx");
	assert.notEqual(second.value, "week-1.pdf");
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
	open.dispatch({ kind: "workOut", reply: 0 });
	open.dispatch({ kind: "workOut", reply: 1 });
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
	forms[1]?.fire("submit");
	assert.deepEqual(open.sent.filter((each) => each.call === "checkAnswer"), [{ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 2, answer: "0.3 million" }]);
});

test("question box (review): sending a question from the box empties it, in Answer now and in Guide me, so a second Enter cannot send it again", () => {
	for (const mode of ["answer", "guide"] as const) {
		const { dispatch, root, sent } = started();
		dispatch({ kind: "mode", mode });
		const box = root.querySelector('[name="question"]');
		assert.ok(box, "the question box is missing");
		box.value = "What is base flow?";

		dispatch({ kind: "send", question: "What is base flow?" });

		assert.deepEqual(sent.map((request) => request.call).filter((call) => call === "ask" || call === "guide"), [mode === "guide" ? "guide" : "ask"]);
		assert.equal(root.querySelector('[name="question"]')?.value, "");
	}
});

function startedListening(typed: string): { dispatch: (message: Message) => void; root: FakeElement; sent: string[] } {
	const document = new FakeDocument();
	const root = new FakeElement(document, "div");
	const sent: string[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests.map((request) => request.call).filter((call) => call !== "keepDrafts")), {});
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	const box = root.querySelector('[name="question"]');
	assert.ok(box);
	box.value = typed;
	dispatch({ kind: "listen" });
	dispatch({ kind: "heard", heard: { heard: "listening" } });
	return { dispatch, root, sent };
}

function questionBox(root: FakeElement): string {
	return root.querySelector('[name="question"]')?.value ?? "";
}

test("voice input (brief): heard words appear in the question box after what was already typed, each partial result replacing the last, and nothing is asked", () => {
	const { dispatch, root, sent } = startedListening("Explain");
	sent.length = 0;

	dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	assert.equal(questionBox(root), "Explain what is");
	dispatch({ kind: "heard", heard: { heard: "text", text: "what is base flow", final: false } });
	assert.equal(questionBox(root), "Explain what is base flow");
	dispatch({ kind: "heard", heard: { heard: "text", text: "What is base flow?", final: true } });
	assert.equal(questionBox(root), "Explain What is base flow?");
	assert.deepEqual(sent, []);

	dispatch({ kind: "heard", heard: { heard: "stopped" } });
	assert.equal(questionBox(root), "Explain What is base flow?");
	assert.equal(root.querySelector("[data-meter]"), null);
});

test("voice input (brief): words spoken into an empty box start at its beginning, and what is typed after a pause is kept by the next redraw", () => {
	const { dispatch, root } = startedListening("");
	dispatch({ kind: "heard", heard: { heard: "text", text: "what is base flow", final: false } });
	assert.equal(questionBox(root), "what is base flow");
	dispatch({ kind: "heard", heard: { heard: "level", level: 0.5 } });
	dispatch({ kind: "modes", open: true });
	assert.equal(questionBox(root), "what is base flow");
});

test("voice input (brief): level readings move the meter without redrawing the page", () => {
	const { dispatch, root } = startedListening("");
	const meter = root.querySelector("[data-meter]");
	assert.ok(meter);
	assert.equal(meter.getAttribute("style"), "--level: 0");

	dispatch({ kind: "heard", heard: { heard: "level", level: 0.7 } });

	assert.equal(root.querySelector("[data-meter]"), meter);
	assert.equal(meter.getAttribute("style"), "--level: 0.7");
});

function heardFinal(text: string): Message {
	return { kind: "heard", heard: { heard: "text", text, final: true } };
}

test("voice input (review): the helper's last words arriving just after Return, or after Esc then Return, do not refill the box with the question that was sent, in Answer now and in Guide me", () => {
	for (const mode of ["answer", "guide"] as const) {
		for (const stopFirst of [false, true]) {
			const { dispatch, root } = startedListening("");
			dispatch({ kind: "mode", mode });
			dispatch({ kind: "heard", heard: { heard: "text", text: "what is base flow", final: false } });
			if (stopFirst) {
				dispatch({ kind: "unlisten" });
			}
			dispatch({ kind: "send", question: questionBox(root) });
			assert.equal(questionBox(root), "", `${mode}, stopped first: ${String(stopFirst)}`);

			dispatch(heardFinal("What is base flow?"));

			assert.equal(questionBox(root), "", `${mode}, stopped first: ${String(stopFirst)}`);
		}
	}
});

test("voice input (review): words from a stopped session never reach another class's box, and a quick stop then start does not double them", () => {
	const left = startedListening("");
	left.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	left.dispatch({ kind: "home" });
	left.dispatch({ kind: "pick", className: given.hydrology });
	left.dispatch(heardFinal("What is base flow?"));
	assert.equal(questionBox(left.root), "what is");

	const quick = startedListening("");
	quick.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	quick.dispatch({ kind: "unlisten" });
	quick.dispatch({ kind: "listen" });
	quick.dispatch(heardFinal("What is base flow?"));
	assert.equal(questionBox(quick.root), "What is base flow?");
});

test("voice input: the last words of a dictation reach the box when the microphone is pressed again before they come, and the next dictation goes on after them", () => {
	const { dispatch, root } = startedListening("Explain");
	dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	dispatch({ kind: "listen" });
	dispatch({ kind: "listen" });
	dispatch(heardFinal("What is base flow?"));
	assert.equal(questionBox(root), "Explain What is base flow?");
	dispatch({ kind: "listeningEnded" });
	dispatch({ kind: "heard", heard: { heard: "listening" } });
	dispatch({ kind: "heard", heard: { heard: "text", text: "in summer", final: false } });
	assert.equal(questionBox(root), "Explain What is base flow? in summer");
	dispatch({ kind: "listen" });
	dispatch(heardFinal("In summer."));
	assert.equal(questionBox(root), "Explain What is base flow? In summer.");
});

for (const presses of [2, 3]) {
	test(`voice input: after typing or opening another class, the last words of the dictation before stay out of the box when the microphone is pressed ${String(presses)} times quickly`, () => {
		for (const leave of ["typing", "another class"]) {
			const { dispatch, root } = startedListening("");
			dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
			if (leave === "typing") {
				typeQuestion(root, "mine");
			} else {
				dispatch({ kind: "pick", className: given.cellBiology });
			}
			const left = questionBox(root);
			for (let press = 0; press < presses; press++) {
				dispatch({ kind: "listen" });
			}
			assert.equal(questionField(root)?.getAttribute("class"), presses === 3 ? "hearing" : null, leave);
			dispatch(heardFinal("What is base flow?"));
			assert.equal(questionBox(root), left, leave);
			assert.equal(left, leave === "typing" ? "mine" : "", leave);
		}
	});
}

test("voice input: the last words still come after a third quick press, and a dictation that gave none keeps the words shown when the next one is heard", () => {
	const third = startedListening("");
	third.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	for (let press = 0; press < 3; press++) {
		third.dispatch({ kind: "listen" });
	}
	third.dispatch(heardFinal("What is base flow?"));
	assert.equal(questionBox(third.root), "What is base flow?");

	for (const next of [{ kind: "listeningEnded" }, { kind: "heard", heard: { heard: "listening" } }] as const) {
		const none = startedListening("");
		none.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
		none.dispatch({ kind: "listen" });
		none.dispatch({ kind: "listen" });
		none.dispatch(next);
		none.dispatch({ kind: "heard", heard: { heard: "listening" } });
		none.dispatch({ kind: "heard", heard: { heard: "text", text: "base flow", final: false } });
		assert.equal(questionBox(none.root), "what is base flow", next.kind);
	}
});

test("voice input (review): after Esc or a second press the session's last words are still typed once, and nothing after them", () => {
	const { dispatch, root } = startedListening("Explain");
	dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	dispatch({ kind: "unlisten" });
	dispatch({ kind: "heard", heard: { heard: "text", text: "partial that is not last", final: false } });
	assert.equal(questionBox(root), "Explain what is");

	dispatch(heardFinal("What is base flow?"));
	assert.equal(questionBox(root), "Explain What is base flow?");
	dispatch(heardFinal("something stray"));
	assert.equal(questionBox(root), "Explain What is base flow?");
});

test("voice input: a word corrected after stopping stays corrected when the helper's last words arrive, and pressing the microphone again adds after it", () => {
	const { dispatch, root, sent } = startedListening("");
	dispatch({ kind: "heard", heard: { heard: "text", text: "What is bass flow", final: false } });
	dispatch({ kind: "listen" });
	sent.length = 0;

	const box = typeQuestion(root, "What is base flow");
	assert.deepEqual(sent, []);
	dispatch(heardFinal("What is bass flow"));
	assert.equal(questionField(root), box);
	assert.equal(box.value, "What is base flow");

	dispatch({ kind: "listen" });
	dispatch({ kind: "heard", heard: { heard: "listening" } });
	dispatch({ kind: "heard", heard: { heard: "text", text: "in summer", final: false } });
	assert.equal(box.value, "What is base flow in summer");
	assert.deepEqual(sent, ["startListening"]);
});

for (const phase of ["starting", "listening"]) {
	test(`voice input: Tab moves on without taking a hidden suggestion or ending dictation while ${phase}`, () => {
		const { dispatch, root, sent } = started();
		dispatch({ kind: "listen" });
		if (phase === "listening") {
			dispatch({ kind: "heard", heard: { heard: "listening" } });
		}
		assert.equal(root.querySelector(".ghost"), null);
		const box = questionField(root);
		assert.ok(box);
		assert.equal(focused(root), box);
		sent.length = 0;
		let prevented = false;
		box.fire("keydown", { key: "Tab", preventDefault: () => (prevented = true) });
		assert.equal(prevented, false);
		assert.equal(box.value, "");
		assert.deepEqual(sent, []);

		if (phase === "starting") {
			dispatch({ kind: "heard", heard: { heard: "listening" } });
		}
		dispatch(heardFinal("What is base flow?"));
		assert.equal(questionBox(root), "What is base flow?");
	});
}

test("voice input: typing while the microphone is starting or on stops it once, and nothing heard after that replaces what was typed", () => {
	for (const on of [false, true]) {
		const { dispatch, root, sent } = started();
		dispatch({ kind: "listen" });
		if (on) {
			dispatch({ kind: "heard", heard: { heard: "listening" } });
			dispatch({ kind: "heard", heard: { heard: "text", text: "What is base flow", final: false } });
		}
		sent.length = 0;

		const typed = `${questionBox(root)} in week 2`;
		typeQuestion(root, typed);
		typeQuestion(root, `${typed}?`);
		assert.deepEqual(sent.filter((each) => each.call !== "keepDrafts"), [{ call: "stopListening" }]);
		assert.equal(root.querySelector("[data-meter]"), null);

		dispatch({ kind: "heard", heard: { heard: "listening" } });
		dispatch({ kind: "heard", heard: { heard: "text", text: "What is base flow really", final: false } });
		dispatch(heardFinal("What is base flow, really?"));
		assert.equal(questionBox(root), `${typed}?`);
	}
});

test("voice input: after a stop with nothing said, the first typed letter takes the box out of its dictation look", () => {
	const { dispatch, root } = startedListening("");
	dispatch({ kind: "listen" });
	assert.equal(questionField(root)?.getAttribute("class"), "hearing");

	const box = typeQuestion(root, "W");
	assert.equal(questionField(root), box);
	assert.equal(box.value, "W");
	assert.equal(box.getAttribute("class"), null);
});

test("voice input: once the listener has ended after a stop, words that never became final stay in the box as if typed, and a new dictation is left alone", () => {
	const { dispatch, root } = startedListening("");
	dispatch({ kind: "heard", heard: { heard: "text", text: "what is base", final: false } });
	dispatch({ kind: "listen" });
	assert.equal(questionField(root)?.getAttribute("class"), "hearing");
	dispatch({ kind: "listeningEnded" });
	assert.equal(questionField(root)?.getAttribute("class"), null);
	assert.equal(questionField(root)?.value, "what is base");

	dispatch({ kind: "listen" });
	dispatch({ kind: "listeningEnded" });
	assert.equal(questionField(root)?.getAttribute("class"), "hearing", "the end of the last dictation stopped the new one");
	dispatch({ kind: "heard", heard: { heard: "listening" } });
	dispatch({ kind: "listeningEnded" });
	assert.equal(questionField(root)?.getAttribute("class"), "hearing");
});

test("keys (review fix): Cmd-Enter still sends a question from the Ask box and the review answer box", () => {
	const { dispatch, root, sent } = started();
	const question = root.querySelector('[name="question"]');
	assert.ok(question);
	question.value = "What is base flow?";
	question.fire("keydown", { key: "Enter", metaKey: true });
	assert.deepEqual(
		sent.flatMap((each) => (each.call === "ask" ? [each.question] : [])),
		["What is base flow?"],
	);

	dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology } });
	const ticket = sent.flatMap((each) => (each.call === "startReview" ? [each.ticket] : []))[0];
	assert.ok(ticket !== undefined);
	dispatch({ kind: "tab", tab: "review" });
	dispatch({
		kind: "review",
		message: {
			kind: "started",
			ticket,
			view: { shown: "started", className: given.hydrology, trouble: null, total: 1, cards: [{ id: 5, question: "Q?", file: "a.pdf", unit: "page", pageOrSlide: 1, passageId: "p-1" }] },
		},
	});
	const answer = root.querySelector('[name="answer"]');
	assert.ok(answer);
	answer.value = "groundwater";
	answer.fire("keydown", { key: "Enter", metaKey: true });
	assert.deepEqual(sent.filter((each) => each.call === "checkReview"), [{ call: "checkReview", className: given.hydrology, question: 5, passageId: "p-1", answer: "groundwater", ticket }]);
});

function questionField(root: FakeElement): FakeElement | null {
	return root.querySelector('[name="question"]');
}

function typeQuestion(root: FakeElement, text: string): FakeElement {
	const box = questionField(root);
	assert.ok(box, "no question box is drawn");
	box.value = text;
	box.fire("input");
	return box;
}

function askCalls(sent: Request[]): string[] {
	return sent.flatMap((each) => (each.call === "ask" || each.call === "guide" ? [each.question] : []));
}

function awayAndBack(open: { dispatch: (message: Message) => void; root: FakeElement }, away: "map" | "files" | "review"): void {
	open.dispatch({ kind: "tab", tab: away });
	assert.equal(questionField(open.root), null, `the question box is still drawn on the ${away} tab`);
	open.dispatch({ kind: "tab", tab: "ask" });
}

test("question box (goal): a question typed in the Ask box is still there, with the cursor after it, after the Map, Files or Review tab and back, and Enter then sends it once", () => {
	const open = started();
	typeQuestion(open.root, "What is base flow?");

	for (const away of ["map", "files", "review"] as const) {
		awayAndBack(open, away);
		const box = questionField(open.root);
		assert.ok(box, away);
		assert.equal(box.value, "What is base flow?", away);
		assert.equal(focused(open.root), box, away);
		assert.equal(box.selectionStart, "What is base flow?".length, away);
	}
	assert.deepEqual(askCalls(open.sent), []);

	questionField(open.root)?.fire("keydown", { key: "Enter" });
	assert.deepEqual(askCalls(open.sent), ["What is base flow?"]);
	assert.equal(questionField(open.root)?.value, "");
});

test("question box: letters typed are kept without working out the whole page again, also while notices show", () => {
	const { dispatch, root, sent } = started();
	let drawings = 0;
	Object.defineProperty(root, "childNodes", {
		get() {
			drawings += 1;
			return root.children;
		},
	});
	const drawingsWhenTyped = (text: string): number => {
		const before = drawings;
		typeQuestion(root, text);
		assert.equal(drafts(sent).at(-1)?.[given.hydrology], text);
		return drawings - before;
	};
	assert.deepEqual(["W", "Wh"].map(drawingsWhenTyped), [0, 0]);
	for (const conversation of [1, 2]) {
		dispatch({ kind: "remove", target: { kind: "chat", className: given.hydrology, conversation } });
	}
	assert.ok(drawings > 0, "a deleted chat is taken off the page, and that is counted");
	assert.deepEqual(["Why", "Why?"].map(drawingsWhenTyped), [0, 0]);
});

test("a notice that something must be typed first goes with the first letter, in the message box, a practice problem and Review", () => {
	const { dispatch, root } = started();
	const notices = (): string => root.querySelector(".toasts")?.textContent ?? "";
	dispatch({ kind: "send", question: "" });
	assert.match(notices(), /Type a question first\./);
	typeQuestion(root, "W");
	assert.doesNotMatch(notices(), /Type a question first/);

	const typeAnswer = (box: FakeElement | null | undefined): void => {
		assert.match(notices(), /Type your answer first\./);
		assert.ok(box);
		box.value = "s";
		box.fire("input");
		assert.doesNotMatch(notices(), /Type your answer first/);
	};
	dispatch({ kind: "asked", view: given.answered(given.practiceProblem) });
	dispatch({ kind: "workOut", reply: 0 });
	const practice = root.querySelector(".try-form");
	practice?.fire("submit");
	typeAnswer(practice?.querySelector("input"));

	dispatch({ kind: "tab", tab: "review" });
	dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology } });
	const card: ReviewCard = { id: 21, question: "Infiltration is water soaking into the _____.", file: "watershed-notes.pdf", documentId: "d-1c0a", unit: "page", pageOrSlide: 6, passageId: "p-0-1-6" };
	dispatch({ kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [card], total: 1, trouble: null } } });
	dispatch({ kind: "review", message: { kind: "answer", answer: "" } });
	typeAnswer(root.querySelector('[name="answer"]'));
});

test("question box (goal): a question sent from the box does not come back after another tab and back, in Answer now and in Guide me", () => {
	for (const mode of ["answer", "guide"] as const) {
		const open = started();
		open.dispatch({ kind: "mode", mode });
		typeQuestion(open.root, "What is base flow?");
		questionField(open.root)?.fire("keydown", { key: "Enter" });
		assert.equal(questionField(open.root)?.value, "", mode);

		awayAndBack(open, "map");

		assert.equal(questionField(open.root)?.value, "", mode);
		assert.deepEqual(askCalls(open.sent), ["What is base flow?"], mode);
	}
});

test("question box (review): a question that failed is back in the box, grown to fit it, still there after opening another chat, and left on its card by a new chat, where Ask again sends it", () => {
	for (const failed of [given.askProblem, { shown: "stopped", message: "Fathom stopped working." }] as const) {
		const open = started();
		typeQuestion(open.root, "What is base flow?").fire("keydown", { key: "Enter" });
		const box = questionField(open.root);
		assert.ok(box);
		assert.equal(box.value, "");

		Object.assign(box, { scrollHeight: 105 });
		open.dispatch({ kind: "asked", view: failed });
		assert.equal(questionField(open.root)?.value, "What is base flow?", failed.shown);
		assert.equal(questionField(open.root)?.style.height, "105px", failed.shown);
		open.dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
		assert.equal(questionField(open.root)?.value, "What is base flow?", failed.shown);
		open.dispatch({ kind: "fresh" });
		assert.equal(questionField(open.root)?.value, "", "a new chat leaves it on its card");

		open.root.querySelector(".draft-row")?.fire("click");
		pressAskAgain(open.root);
		assert.deepEqual(askCalls(open.sent), ["What is base flow?", "What is base flow?"], failed.shown);
		assert.equal(questionField(open.root)?.value, "", failed.shown);
	}
});

function keptCalls(sent: Request[]): (string | null)[] {
	return sent.flatMap((each) => (each.call === "keepQuestion" ? [each.question?.question ?? null] : []));
}

test("quit while Claude answers: a question is kept before it is sent, once, and let go when its answer is in", () => {
	const open = started();
	typeQuestion(open.root, "What is base flow?").fire("keydown", { key: "Enter" });
	assert.deepEqual(open.sent.slice(-2).map((each) => each.call), ["keepQuestion", "ask"]);
	open.dispatch({ kind: "stage", stage: { stage: "writing" } });
	assert.deepEqual(keptCalls(open.sent), ["What is base flow?"]);
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	assert.deepEqual(keptCalls(open.sent), ["What is base flow?", null]);
	open.dispatch({ kind: "tab", tab: "files" });
	assert.deepEqual(keptCalls(open.sent), ["What is base flow?", null]);
});

test("quit while Claude answered: a question on its own card stays saved while other words are changed, erased or sent, until Ask again or Remove", () => {
	for (const conversation of [1, null]) {
		const reopened = (): ReturnType<typeof started> => {
			const open = started(false, { ...opening, drafts: { [given.hydrology]: "And quick flow?" } });
			open.dispatch({ kind: "home" });
			open.dispatch({ kind: "kept", question: { className: given.hydrology, conversation, question: "What is base flow?", mode: "answer", files: [] } });
			const chat = open.sent.find((each) => each.call === "showConversation");
			if (chat !== undefined) {
				open.dispatch({ kind: "shown", className: given.hydrology, ticket: chat.ticket, view: given.hydrologyConversation1 });
			}
			typeQuestion(open.root, "How do dams work?");
			typeQuestion(open.root, "");
			assert.deepEqual(keptCalls(open.sent), ["What is base flow?"]);
			return open;
		};
		const press = (open: ReturnType<typeof started>, words: string): void => {
			const button = open.root.querySelectorAll("button").findLast((each) => each.textContent === words);
			assert.ok(button, words);
			button.fire("click");
		};

		const removed = reopened();
		press(removed, "Remove");
		assert.deepEqual(keptCalls(removed.sent), ["What is base flow?", null]);

		const again = reopened();
		press(again, "Ask again");
		again.dispatch({ kind: "asked", view: given.answered(given.grounded) });
		assert.equal(keptCalls(again.sent).at(-1), null);

		const other = reopened();
		typeQuestion(other.root, "How do dams work?").fire("keydown", { key: "Enter" });
		other.dispatch({ kind: "asked", view: given.answered(given.grounded) });
		assert.deepEqual(keptCalls(other.sent), ["What is base flow?", "How do dams work?", "What is base flow?"]);
	}
});

test("several kept questions are saved together, and removing one saves the rest", () => {
	const open = started();
	const lost = { className: given.hydrology, conversation: null, mode: "answer" as const, files: [], newChat: 1 };
	open.dispatch({ kind: "home" });
	open.dispatch({ kind: "kept", question: { ...lost, question: "What is base flow?", others: [{ ...lost, question: "What is recharge?" }] } });
	const saved = (): string[][] => open.sent.flatMap((each) => (each.call === "keepQuestion" ? [each.question === null ? [] : [each.question, ...(each.question.others ?? [])].map((one) => one.question)] : []));
	assert.deepEqual(saved(), [["What is base flow?", "What is recharge?"]]);
	const remove = open.root.querySelectorAll("button").find((each) => each.textContent === "Remove");
	assert.ok(remove);
	remove.fire("click");
	assert.deepEqual(saved(), [["What is base flow?", "What is recharge?"], ["What is base flow?"]]);
});

test("quit while Claude answered: a question that came back is saved once more when it is first edited, typed or dictated, not at each letter", () => {
	const kept = { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer" as const, files: [] };
	const typed = started();
	const spokenTo = started();
	for (const open of [typed, spokenTo]) {
		open.dispatch({ kind: "home" });
		open.dispatch({ kind: "kept", question: kept });
	}
	typeQuestion(typed.root, "What is base flow i");
	typeQuestion(typed.root, "What is base flow in");
	[...micOn, spoken(false), spoken(true)].forEach(spokenTo.dispatch);
	for (const { sent } of [typed, spokenTo]) {
		assert.deepEqual(sent.flatMap((each) => (each.call === "keepQuestion" ? [each.question] : [])), [kept, { ...kept, onCard: true }]);
	}
});

test("practice recovery clears the saved question only after its chat opens and leaves a newer question alone", () => {
	const question = { className: given.hydrology, conversation: 1, question: "Sediment", mode: "practice" as const, files: [] };
	for (const newer of [false, true]) {
		const { dispatch, sent, root } = started();
		dispatch({ kind: "home" });
		dispatch({ kind: "kept", question });
		const opening = sent.find((each) => each.call === "showConversation");
		assert.ok(opening);
		assert.deepEqual(keptCalls(sent), ["Sediment"]);
		assert.equal(questionField(root)?.value, "");
		if (newer) {
			dispatch({ kind: "pick", className: given.cellBiology });
			typeQuestion(root, "Why do cells divide?").fire("keydown", { key: "Enter" });
		}
		dispatch({ kind: "shown", className: given.hydrology, ticket: opening.ticket, view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.solvedExample] } });
		dispatch({ kind: "closing" });
		assert.deepEqual(keptCalls(sent), ["Sediment", newer ? "Why do cells divide?" : null]);
	}
});

test("quit while Claude answered: the question that came back is in the box with the cursor after it, Enter sends it, and emptying the box leaves it on its card", () => {
	const question = { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer", files: [] } as const;
	const reopened = (): ReturnType<typeof started> => {
		const open = started();
		open.dispatch({ kind: "home" });
		open.dispatch({ kind: "kept", question: { ...question, files: [] } });
		return open;
	};
	const open = reopened();
	const box = questionField(open.root);
	assert.ok(box);
	assert.equal(box.value, "What is base flow?");
	assert.equal(focused(open.root), box);
	assert.deepEqual(askCalls(open.sent), []);
	assert.ok(open.root.querySelector('[class="note"]'));
	box.fire("keydown", { key: "Enter" });
	assert.deepEqual(askCalls(open.sent), ["What is base flow?"]);
	assert.equal(open.root.querySelector('[class="note"]'), null, "the line about it goes");

	const emptied = reopened();
	const field = typeQuestion(emptied.root, "");
	assert.deepEqual(emptied.sent.findLast((each) => each.call === "keepQuestion"), { call: "keepQuestion", question: { ...question, onCard: true } });
	assert.equal(emptied.root.querySelectorAll('[class="failed-acts"]').length, 1);
	assert.equal(focused(emptied.root), field);
	field.fire("keydown", { key: "Enter" });
	assert.deepEqual(askCalls(emptied.sent), [], "the empty box sends nothing");
});

test("quit while Claude answered: a class name being typed when the question comes back keeps its words and the keyboard", () => {
	const open = started();
	open.dispatch({ kind: "home" });
	open.dispatch({ kind: "making", open: true });
	const name = focused(open.root);
	assert.equal(name?.getAttribute("name"), "name");
	name.value = "Chem";
	open.dispatch({ kind: "kept", question: { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer", files: [] } });
	assert.equal(questionField(open.root)?.value, "What is base flow?");
	assert.equal(focused(open.root), name);
	assert.equal(name.value, "Chem");
});

test("quit while Claude answered: words typed in another class leave a question that came back in its box, and it is on its card once that box is emptied", () => {
	const open = started();
	open.dispatch({ kind: "home" });
	open.dispatch({ kind: "kept", question: { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer", files: [] } });
	open.dispatch({ kind: "pick", className: given.cellBiology });
	typeQuestion(open.root, "How do cells divide?");
	open.dispatch({ kind: "pick", className: given.hydrology });
	assert.deepEqual(keptCalls(open.sent), ["What is base flow?"]);
	typeQuestion(open.root, "");
	assert.deepEqual(keptCalls(open.sent), ["What is base flow?", "What is base flow?"]);
	assert.equal(open.root.querySelectorAll('[class="failed-acts"]').length, 1);
});

test("quit while Claude answered: the line above the box goes as soon as the question is edited or typed over, and its card comes, with the new words and the cursor left in the box", () => {
	const open = started();
	open.dispatch({ kind: "home" });
	open.dispatch({ kind: "kept", question: { className: given.hydrology, conversation: null, question: "What is base flow?", mode: "answer", files: [] } });
	const line = (): FakeElement | null => open.root.querySelector('[class="note"]');
	assert.ok(line());
	for (const words of ["What is base flow in winter?", "H"]) {
		const box = typeQuestion(open.root, words);
		assert.equal(line(), null);
		assert.equal(open.root.querySelectorAll('[class="failed-acts"]').length, 1);
		assert.equal(questionField(open.root), box);
		assert.equal(box.value, words);
		assert.equal(focused(open.root), box);
	}
});

test("question box (review): a failed question does not replace words typed while it was being answered, and a practice problem that failed puts nothing in the box", () => {
	for (const [typed, left] of [["And quick flow?", "And quick flow?"], ["  ", "What is base flow?"]] as const) {
		const typing = started();
		typeQuestion(typing.root, "What is base flow?").fire("keydown", { key: "Enter" });
		typeQuestion(typing.root, typed);
		typing.dispatch({ kind: "asked", view: given.askProblem });
		assert.equal(questionField(typing.root)?.value, left);
	}

	const practising = started();
	practising.dispatch({ kind: "asked", view: given.answered(given.solvedExample) });
	practising.dispatch({ kind: "practice", reply: 0 });
	assert.equal(askCalls(practising.sent).length, 1);
	practising.dispatch({ kind: "asked", view: given.askProblem });
	assert.equal(questionField(practising.root)?.value, "");
});

test("question box (review): a question that fails after another class, or Home, was opened is not put in the box there, and Enter there asks nothing", () => {
	for (const away of [{ kind: "pick", className: given.cellBiology }, { kind: "home" }] satisfies Message[]) {
		const { dispatch, root, sent } = started();
		typeQuestion(root, "What is base flow?").fire("keydown", { key: "Enter" });
		dispatch(away);
		dispatch({ kind: "asked", view: given.askProblem });
		dispatch({ kind: "pick", className: given.cellBiology });

		assert.equal(questionField(root)?.value, "", away.kind);
		questionField(root)?.fire("keydown", { key: "Enter" });
		assert.deepEqual(askCalls(sent), ["What is base flow?"], away.kind);
	}
});

const guideBusy: Message = { kind: "guided", view: { shown: "problem", message: "Claude is busy." } };

test("question box (review): a question that could not start Guide me is back in the box, grown to fit it, still there after opening another chat, and left on its card by a new chat, where Ask again starts Guide me with it", () => {
	for (const failed of [guideBusy, { kind: "guided", view: { shown: "stopped", message: "Fathom stopped working." } }] satisfies Message[]) {
		const open = started();
		open.dispatch({ kind: "mode", mode: "guide" });
		typeQuestion(open.root, "How is it measured?").fire("keydown", { key: "Enter" });
		const box = questionField(open.root);
		assert.ok(box);
		assert.equal(box.value, "");

		Object.assign(box, { scrollHeight: 105 });
		open.dispatch(failed);
		assert.equal(questionField(open.root)?.value, "How is it measured?", failed.view.shown);
		assert.equal(questionField(open.root)?.style.height, "105px", failed.view.shown);
		open.dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
		assert.equal(questionField(open.root)?.value, "How is it measured?", failed.view.shown);
		open.dispatch({ kind: "fresh" });
		assert.equal(questionField(open.root)?.value, "", "a new chat leaves it on its card");

		open.root.querySelector(".draft-row")?.fire("click");
		pressAskAgain(open.root);
		assert.deepEqual(open.sent.flatMap((each) => (each.call === "guide" ? [each.question] : [])), ["How is it measured?", "How is it measured?"], failed.view.shown);
		assert.equal(questionField(open.root)?.value, "", failed.view.shown);
	}
});

test("screen reader: the line that says how a question ended is the same element before and after, so its new words are read out", () => {
	const { dispatch, root } = started();
	const region = (): FakeElement => root.querySelectorAll(".sr-only").at(-1) ?? assert.fail("nothing says how a question ended");
	const before = region();
	dispatch({ kind: "send", question: "What is base flow?" });
	assert.equal(before.textContent, "");
	dispatch({ kind: "asked", view: { shown: "problem", message: "Claude is busy." } });
	assert.equal(region(), before);
	assert.equal(before.textContent, "Claude is busy. Your question is back in the message box.");
});

test("question box: a Guide me try typed there is back in the box when the step fails, grown to fit it, and Enter sends it as the try again", () => {
	const hint: Message = { kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } };
	const open = started();
	open.dispatch({ kind: "guideStart", question: "What is base flow?" });
	open.dispatch(hint);
	typeQuestion(open.root, "Water from underground").fire("keydown", { key: "Enter" });
	const box = questionField(open.root);
	assert.ok(box);
	assert.equal(box.value, "");

	Object.assign(box, { scrollHeight: 105 });
	open.dispatch(guideBusy);
	assert.equal(questionField(open.root)?.value, "Water from underground");
	assert.equal(questionField(open.root)?.style.height, "105px");

	questionField(open.root)?.fire("keydown", { key: "Enter" });
	assert.deepEqual(open.sent.flatMap((each) => (each.call === "guide" ? [each.turns.at(-1)?.said] : [])), [undefined, "Water from underground", "Water from underground"]);
	assert.equal(questionField(open.root)?.value, "");
});

test("question box (review): when Guide me fails, the box keeps words typed meanwhile, and nothing is put in another class's box, after a later hint, or after Guide me through this", () => {
	const hint: Message = { kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } };
	const typed: Message = { kind: "send", question: "What is base flow?" };
	const cases: { name: string; steps: Message[]; left: string }[] = [
		{ name: "words typed meanwhile", steps: [typed, { kind: "draft", question: "And quick flow?" }], left: "And quick flow?" },
		{ name: "another class", steps: [typed, { kind: "pick", className: given.cellBiology }], left: "" },
		{ name: "a later hint", steps: [typed, hint, { kind: "anotherHint" }], left: "" },
		{ name: "Guide me through this", steps: [{ kind: "guideStart", question: "What is base flow?", fromAnswer: true }], left: "" },
	];
	for (const { name, steps, left } of cases) {
		const { dispatch, root } = started();
		dispatch({ kind: "mode", mode: "guide" });
		steps.forEach(dispatch);
		dispatch(guideBusy);
		awayAndBack({ dispatch, root }, "map");
		assert.equal(root.textContent.includes("Claude is busy."), name !== "another class", name);
		assert.equal(questionField(root)?.value, left, name);
	}
});

const micOn: Message[] = [{ kind: "listen" }, { kind: "heard", heard: { heard: "listening" } }];
const spoken = (final: boolean): Message => ({ kind: "heard", heard: { heard: "text", text: "In rivers", final } });

function pressAskAgain(root: FakeElement): void {
	const button = root.querySelectorAll("button").find((each) => each.textContent === "Ask again");
	assert.ok(button, "no Ask again button is drawn");
	button.fire("click");
}

test("failed ask: Ask again and Remove leave the cursor in the message box, not nowhere", () => {
	for (const words of ["Ask again", "Remove"]) {
		const open = started();
		typeQuestion(open.root, "What is base flow?").fire("keydown", { key: "Enter" });
		open.dispatch({ kind: "asked", view: given.askProblem });
		const pressed = open.root.querySelectorAll("button").find((each) => each.textContent === words);
		assert.ok(pressed, words);
		pressed.focus();
		pressed.fire("click");
		assert.equal(focused(open.root), questionField(open.root), words);
	}
});

test("Ask again under a refusal and under an answer that could not be checked leaves the cursor in the message box, not nowhere, in Answer now and in Guide me", () => {
	for (const reply of [{ ...given.refusal, askedAt: "2026-12-01T09:00:00+00:00" }, given.flagged]) {
		for (const mode of ["answer", "guide"] as const) {
			const { dispatch, root } = started();
			dispatch({ kind: "asked", view: given.answered(reply) });
			dispatch({ kind: "mode", mode });
			const pressed = root.querySelectorAll("button").find((each) => each.textContent === "Ask again");
			assert.ok(pressed, reply.state);
			pressed.focus();
			pressed.fire("click");
			assert.equal(focused(root), questionField(root), `${reply.state}, ${mode}`);
		}
	}
});

test("question box (review): Ask again, after signing in, takes the failed question out of the box, also with the microphone on, and keeps words spoken in its place or typed there", () => {
	const askedAgain = (typed: string, meanwhile: Message[] = []): Opened => {
		const open = started();
		typeQuestion(open.root, "What is base flow?").fire("keydown", { key: "Enter" });
		open.dispatch({ kind: "asked", view: { shown: "problem", message: "Claude isn't signed in on this Mac.", signedOut: true } });
		typeQuestion(open.root, typed);
		open.dispatch({ kind: "status", view: { shown: "ready", claude: { state: "ready", email: "you@example.com", plan: "max" } } });
		meanwhile.forEach(open.dispatch);
		pressAskAgain(open.root);
		assert.deepEqual(askCalls(open.sent), ["What is base flow?", "What is base flow?"]);
		return open;
	};

	assert.equal(questionField(askedAgain("What is base flow?").root)?.value, "");
	assert.equal(questionField(askedAgain("What is base flow? ").root)?.value, "");
	assert.equal(questionField(askedAgain("And quick flow?").root)?.value, "And quick flow?");

	const listening = askedAgain("What is base flow?", micOn);
	assert.equal(questionField(listening.root)?.value, "");
	listening.dispatch(spoken(true));
	assert.ok(!questionBox(listening.root).includes("What is base flow?"));

	const speaking = askedAgain("What is base flow?", [...micOn, spoken(false)]);
	assert.equal(questionField(speaking.root)?.value, "In rivers");
	speaking.dispatch({ kind: "heard", heard: { heard: "stopped" } });
	awayAndBack(speaking, "map");
	assert.equal(questionField(speaking.root)?.value, "In rivers");
});

test("question box (review): Ask again on an answer that could not be checked takes a question that failed out of the box, in Answer now, in Guide me and with the microphone on, and keeps words spoken in its place", () => {
	const flagged = { ...given.flagged, question: "How is it measured?", understoodAs: "How is base flow measured?" };
	const cases: { meanwhile: Message[]; left: string; asks: string }[] = [
		{ meanwhile: [], left: "", asks: "How is it measured?" },
		{ meanwhile: [{ kind: "mode", mode: "guide" }], left: "", asks: "How is base flow measured?" },
		{ meanwhile: micOn, left: "", asks: "How is it measured?" },
		{ meanwhile: [...micOn, spoken(false)], left: "In rivers", asks: "How is it measured?" },
	];
	for (const { meanwhile, left, asks } of cases) {
		const { dispatch, root, sent } = started();
		dispatch({ kind: "asked", view: given.answered(flagged) });
		pressAskAgain(root);
		dispatch({ kind: "asked", view: given.askProblem });
		assert.equal(questionField(root)?.value, "How is it measured?");

		meanwhile.forEach(dispatch);
		pressAskAgain(root);
		assert.equal(questionField(root)?.value, left);
		awayAndBack({ dispatch, root }, "map");
		assert.equal(questionField(root)?.value, left);
		assert.deepEqual(askCalls(sent), ["How is it measured?", asks]);
	}
});

test("question box (review): asking the failed question again from search takes it out of the box, while another question or a practice problem leaves it there", () => {
	const searched = (query: string): string | undefined => {
		const { dispatch, root, sent } = started();
		typeQuestion(root, "What is base flow?").fire("keydown", { key: "Enter" });
		dispatch({ kind: "asked", view: given.askProblem });
		dispatch({ kind: "search", open: true });
		dispatch({ kind: "typed", query });
		dispatch({ kind: "choose" });
		assert.deepEqual(askCalls(sent), ["What is base flow?", query.trim()]);
		return questionField(root)?.value;
	};
	assert.equal(searched("What is base flow? "), "");
	assert.equal(searched("What is quick flow?"), "What is base flow?");

	const practising = started();
	practising.dispatch({ kind: "asked", view: given.answered(given.solvedExample) });
	typeQuestion(practising.root, given.solvedExample.question);
	practising.dispatch({ kind: "practice", reply: 0 });
	assert.deepEqual(askCalls(practising.sent), [given.solvedExample.question]);
	assert.equal(questionField(practising.root)?.value, given.solvedExample.question);
});

test("question box (review): deleting a class takes the words in its box with it, a failed question or not, and Undo brings them back", () => {
	const remove = (name: string): Message => ({ kind: "remove", target: { kind: "class", name } });
	const leftAfterDelete = (typed: string, meanwhile: Message[], failed: Message = { kind: "asked", view: given.askProblem }): string | undefined => {
		const { dispatch, root, sent } = started();
		dispatch({ kind: "mode", mode: failed.kind === "guided" ? "guide" : "answer" });
		typeQuestion(root, "What is base flow?").fire("keydown", { key: "Enter" });
		dispatch(failed);
		typeQuestion(root, typed);
		[remove(given.hydrology), ...meanwhile].forEach(dispatch);
		const id = sent.flatMap((each) => (each.call === "hold" ? [each.id] : [])).at(-1);
		assert.ok(id !== undefined);
		dispatch({ kind: "expired", id });
		dispatch({ kind: "removed", id, view: { shown: "done" } });
		if (questionField(root) === null) {
			dispatch({ kind: "pick", className: given.cellBiology });
		}
		return questionField(root)?.value;
	};

	assert.equal(leftAfterDelete("What is base flow?", []), "");
	assert.equal(leftAfterDelete("What is base flow? ", []), "");
	assert.equal(leftAfterDelete("What is base flow?", [{ kind: "pick", className: given.cellBiology }]), "");
	assert.equal(leftAfterDelete("What is base flow?", [{ kind: "undo" }, { kind: "pick", className: given.hydrology }, remove(given.cellBiology)]), "What is base flow?");
	assert.equal(leftAfterDelete("And quick flow?", []), "");
	assert.equal(leftAfterDelete("What is base flow?", [], guideBusy), "");
	assert.equal(leftAfterDelete("And quick flow?", [], guideBusy), "");
	const hint: Message = { kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } };
	assert.equal(leftAfterDelete("What is base flow?", [], hint), "");
});

function mountedAt(start: Workspace): { dispatch: (message: Message) => void; root: FakeElement; sent: Request[] } {
	const root = new FakeElement(new FakeDocument(), "div");
	const sent: Request[] = [];
	return { dispatch: mount(root as unknown as PageRoot, (requests) => sent.push(...requests), {}, undefined, start), root, sent };
}

const drafts = (sent: Request[]): KeptDrafts[] => sent.flatMap((each) => (each.call === "keepDrafts" ? [each.drafts] : []));

test("files that wait are told as they change: when they are added, still as they are sent to be added, and on Stop", () => {
	const { dispatch, sent } = started();
	const told = (): string[] => sent.flatMap((each) => (each.call === "noteWaiting" ? [each.waiting.map((lot) => `${lot.className}: ${lot.paths.join()}`).join("; ")] : each.call === "importFiles" ? [`adding ${each.paths.join()}`] : []));
	dispatch({ kind: "pick", className: given.hydrology });
	dispatch({ kind: "drop", paths: ["/a/one.pdf"] });
	dispatch({ kind: "drop", paths: ["/a/two.pdf"] });
	dispatch({ kind: "pick", className: given.cellBiology });
	dispatch({ kind: "drop", paths: ["/b/cells.pdf"] });
	const both = `${given.hydrology}: /a/two.pdf; ${given.cellBiology}: /b/cells.pdf`;
	assert.deepEqual(told(), ["adding /a/one.pdf", `${given.hydrology}: /a/two.pdf`, both]);
	dispatch({ kind: "imported", view: { shown: "done", className: given.hydrology, files: [{ file: "/a/one.pdf", imported: true, message: "" }], stopped: false } });
	assert.deepEqual(told().slice(3), [both, "adding /a/two.pdf"]);
	dispatch({ kind: "stop" });
	assert.deepEqual(told().slice(5), [""]);
});

test("rename that has to wait: the letters meant for the new name and the Return after them go nowhere, and letters reach the message box again after Return, Esc, Tab, a press or a cursor that moved", () => {
	const { dispatch, root, sent } = started();
	const type = (key: string): { prevented: boolean; reachesBox: boolean } => {
		let prevented = false;
		root.ownerDocument.activeElement = null;
		root.ownerDocument.keydowns.forEach((run) => {
			run({ key, target: null, preventDefault: () => (prevented = true) });
		});
		return { prevented, reachesBox: focused(root) === questionField(root) };
	};
	typeQuestion(root, "Where does base flow come from?");
	dispatch({ kind: "send", question: "Where does base flow come from?" });
	const refused = (): void => {
		dispatch({ kind: "rename-start", target: { kind: "class", name: given.hydrology } });
		assert.equal(root.querySelector('[name="rename"]'), null);
	};
	refused();
	assert.deepEqual(type(" "), { prevented: false, reachesBox: false }, "nothing is typed yet");
	assert.deepEqual(["N", "e", "w"].map(type), Array(3).fill({ prevented: false, reachesBox: false }));
	assert.deepEqual(type(" "), { prevented: true, reachesBox: false }, "a space in the name presses nothing");
	assert.deepEqual(type("Enter"), { prevented: true, reachesBox: false }, "Return after the name presses nothing");
	assert.equal(type("x").reachesBox, true, "the name is over");
	refused();
	assert.deepEqual(type("Enter"), { prevented: false, reachesBox: false }, "a Return with nothing typed is the row's own");
	const others: [string, () => void][] = [
		["Esc", () => type("Escape")],
		["Tab", () => type("Tab")],
		["a press", () => { root.fire("pointerdown", { target: null }); }],
		["a cursor that moved", () => { root.fire("focusin", { target: root.querySelector(".mode-button") }); }],
	];
	for (const [what, act] of others) {
		refused();
		assert.equal(type("x").reachesBox, false, what);
		act();
		assert.equal(type("x").reachesBox, true, what);
	}
	assert.equal(askCalls(sent).length, 1);
});

test("rename that has to wait: a question typed later reaches the message box, once the class is free or the notice has gone, and after letters of a name once the notice has gone and the student paused", () => {
	const target = { kind: "class", name: given.hydrology } as const;
	const after = (steps: (page: { dispatch: (message: Message) => void; wait: (ms: number) => void; noticeGoes: () => void; type: () => boolean }) => void): boolean => {
		const root = new FakeElement(new FakeDocument(), "div");
		let at = 0;
		const sent: Request[] = [];
		const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests), { now: () => at });
		const type = (): boolean => {
			root.ownerDocument.activeElement = null;
			root.ownerDocument.keydowns.forEach((run) => {
				run({ key: "W", target: null, preventDefault: () => undefined });
			});
			return focused(root) === questionField(root);
		};
		dispatch({ kind: "classes", view: given.library });
		dispatch({ kind: "pick", className: given.hydrology });
		dispatch({ kind: "send", question: "Where does base flow come from?" });
		dispatch({ kind: "rename-start", target });
		const noticeGoes = (): void => {
			const hold = sent.findLast((each) => each.call === "hold");
			assert.ok(hold);
			dispatch({ kind: "expired", id: hold.id });
		};
		steps({ dispatch, wait: (ms) => (at += ms), noticeGoes, type });
		return type();
	};
	const answer: Message = { kind: "asked", view: given.answered(given.grounded) };
	assert.equal(after(() => undefined), false);
	assert.equal(after(({ dispatch }) => { dispatch(answer); }), true, "the class is free");
	assert.equal(after(({ noticeGoes }) => { noticeGoes(); }), true, "the notice has gone");
	assert.equal(after(({ type, dispatch }) => { type(); dispatch(answer); }), false, "in the middle of a name the class becomes free");
	assert.equal(after(({ type, noticeGoes, wait }) => { type(); noticeGoes(); wait(2000); }), false, "in the middle of a name the notice goes");
	assert.equal(after(({ type, noticeGoes, wait }) => { type(); noticeGoes(); wait(4000); }), true, "long after a name");
});

test("question box: each class has its own words, there after another class, chat, tab or Home, and Enter sends only the words of the class that is open", () => {
	const { dispatch, root, sent } = started();
	typeQuestion(root, "What is base fl");
	dispatch({ kind: "pick", className: given.cellBiology });
	assert.equal(questionField(root)?.value, "");
	questionField(root)?.fire("keydown", { key: "Enter" });
	assert.deepEqual(askCalls(sent), []);
	typeQuestion(root, "What is a cell wall?");
	for (const away of [{ kind: "pick", className: given.cellBiology }, { kind: "home" }, { kind: "tab", tab: "files" }] satisfies Message[]) {
		dispatch(away);
		dispatch({ kind: "pick", className: given.hydrology });
		assert.equal(questionField(root)?.value, "What is base fl", away.kind);
	}
	dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	dispatch({ kind: "fresh" });
	assert.equal(questionField(root)?.value, "What is base fl");
	assert.deepEqual(drafts(sent).at(-1), { [given.hydrology]: "What is base fl", [given.cellBiology]: "What is a cell wall?" });

	dispatch({ kind: "pick", className: given.cellBiology });
	questionField(root)?.fire("keydown", { key: "Enter" });
	assert.deepEqual(askCalls(sent), ["What is a cell wall?"]);
	assert.deepEqual(drafts(sent).at(-1), { [given.hydrology]: "What is base fl" });
});

test("question box: the words saved from last time are in their class's box, and only changed words are saved again", () => {
	const { dispatch, root, sent } = started(false, { ...opening, drafts: { [given.hydrology]: "What is base fl", Geology: "Words of a class that is gone" } });
	assert.equal(questionField(root)?.value, "What is base fl");
	assert.deepEqual(drafts(sent), [{ [given.hydrology]: "What is base fl" }]);
	dispatch({ kind: "pick", className: given.cellBiology });
	assert.equal(questionField(root)?.value, "");
	assert.equal(drafts(sent).length, 1);
	assert.deepEqual(drafts(started(false, { ...opening, drafts: { [given.hydrology]: "What is base fl" } }).sent), []);
});

test("question box: the first class of a library", () => {
	const step = { shown: "hint", className: given.hydrology, notice: null, hint: "Reread page 3 [1].", citations: [{ number: 1, passageId: "p-3", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3 }], question: "Where does it come from?", choices: ["Groundwater"] } satisfies GuideHint;
	const guide = { words: "What feeds a river?", guide: { shown: [], step, fromAnswer: false, followUp: false, how: "write", typed: "", box: "It seeps" } } satisfies KeptDrafts[string];
	const kept: KeptDrafts = { [given.hydrology]: "What is ba", [given.cellBiology]: "What is a cell", [guideKey(given.hydrology, null, 5)]: guide, [guideKey(given.hydrology, 1)]: guide };
	const made = (newLibrary: boolean): Message => ({ kind: "made", view: { shown: "made", name: given.hydrology, pair: 0, classes: given.library, newLibrary } });
	const start = { ...opening, ...fromKept(kept) };

	const fresh = mountedAt(start);
	fresh.dispatch({ kind: "classes", view: { shown: "problem", message: "Gone." } });
	assert.deepEqual(drafts(fresh.sent), [], "words were dropped before a new library was started");
	fresh.dispatch(made(true));
	assert.equal(questionField(fresh.root)?.value, "");
	assert.deepEqual(drafts(fresh.sent).at(-1), {});

	const there = mountedAt(start);
	there.dispatch({ kind: "classes", view: { shown: "problem", message: "Busy." } });
	there.dispatch(made(false));
	assert.equal(questionField(there.root)?.value, "");
	assert.deepEqual(drafts(there.sent).at(-1), { [given.cellBiology]: "What is a cell" }, "a class just made has no words from before it");

	const open = mountedAt(start);
	open.dispatch({ kind: "classes", view: given.library });
	open.dispatch({ kind: "kept", question: { className: given.cellBiology, conversation: null, question: "What is a membrane?", mode: "answer", files: [] } });
	open.dispatch({ kind: "pick", className: given.hydrology });
	typeQuestion(open.root, "What is base flow");
	open.dispatch(made(true));
	assert.deepEqual(drafts(open.sent).at(-1), { [given.hydrology]: "What is base flow" });
	assert.equal(open.sent.findLast((each) => each.call === "keepQuestion")?.question ?? null, null);
});

test("question box: the files picked for unsent words are saved with them, also when only the picks change, and are back beside the words at the next start", () => {
	const chips = (root: FakeElement): string => root.querySelector(".aims")?.textContent ?? "";
	const { dispatch, root, sent } = started();
	dispatch({ kind: "aim", className: given.hydrology, id: "d-1c0a" });
	assert.deepEqual(drafts(sent), [], "picks alone are no unsent question");
	typeQuestion(root, "What is base fl");
	assert.deepEqual(drafts(sent).at(-1), { [given.hydrology]: { words: "What is base fl", files: ["d-1c0a"] } });
	const kept = drafts(sent).at(-1) ?? {};
	const next = started(false, { ...opening, ...fromKept(kept) });
	assert.equal(questionField(next.root)?.value, "What is base fl");
	assert.match(chips(next.root), /watershed-notes\.pdf/);
	assert.deepEqual(drafts(next.sent), []);
	next.dispatch({ kind: "aim", className: given.hydrology, id: "d-1c0a" });
	assert.deepEqual(drafts(next.sent).at(-1), { [given.hydrology]: { words: "What is base fl", files: [] } });
});

test("the list of files to pick (issue 967): how many match is said once the typing pauses, not at every letter, and Escape empties the field", () => {
	const { dispatch, root, timers } = started();
	const said = (): string => root.querySelectorAll(".sr-only").map((each) => each.textContent).join("");
	dispatch({ kind: "adding", open: "files" });
	dispatch({ kind: "filter", words: "" });
	const field = root.querySelector('[name="filter"]');
	assert.ok(field);
	for (const words of ["g", "gr", "gro", "gr"]) {
		field.value = words;
		field.fire("input");
	}
	const waiting = timers.splice(0);
	waiting.slice(0, -1).forEach(({ run }) => {
		run();
	});
	assert.doesNotMatch(said(), /match/);
	waiting.at(-1)?.run();
	assert.match(said(), /1 file matches\./);
	root.querySelector(".composer")?.fire("keydown", { key: "Escape" });
	assert.deepEqual([field.value, root.querySelectorAll(".file-rows").length], ["", 1]);
	root.querySelector(".composer")?.fire("keydown", { key: "Escape" });
	assert.equal(root.querySelectorAll(".file-rows").length, 0);
});

test("question box: dictated words are saved in the class they were spoken in, and a dictation left by opening another class keeps the words heard so far there", () => {
	const spokenThere = started();
	typeQuestion(spokenThere.root, "Explain");
	[...micOn, spoken(true)].forEach(spokenThere.dispatch);
	assert.deepEqual(drafts(spokenThere.sent).at(-1), { [given.hydrology]: "Explain In rivers" });

	const left = started(false, { ...opening, drafts: { [given.cellBiology]: "What is a cell wall?" } });
	typeQuestion(left.root, "Explain");
	[...micOn, spoken(false), { kind: "pick", className: given.cellBiology } as const].forEach(left.dispatch);
	assert.equal(questionField(left.root)?.value, "What is a cell wall?");
	left.dispatch(spoken(true));
	assert.deepEqual(drafts(left.sent).at(-1), { [given.cellBiology]: "What is a cell wall?", [given.hydrology]: "Explain In rivers" });
	left.dispatch({ kind: "pick", className: given.hydrology });
	assert.equal(questionField(left.root)?.value, "Explain In rivers");
});

test("question box: a dictation of a Guide me try left by opening another chat stops, keeps the words heard so far with the guide, and puts none in the other chat's box", () => {
	const { dispatch, root, sent } = started();
	typeQuestion(root, "What is runoff?");
	dispatch({ kind: "guideStart", question: "What is base flow?" });
	assert.equal(questionField(root)?.value, "");
	dispatch({ kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes.", citations: [], question: "Where does it come from?", choices: ["Groundwater", "Rain"] } });
	typeQuestion(root, "Maybe");
	[...micOn, spoken(false), { kind: "fresh" } as const].forEach(dispatch);
	assert.equal(questionField(root)?.value, "What is runoff?");
	assert.equal(sent.filter((each) => each.call === "stopListening").length, 1);
	dispatch(spoken(true));
	assert.equal(questionField(root)?.value, "What is runoff?");
	const kept = drafts(sent).at(-1) ?? {};
	assert.equal(kept[given.hydrology], "What is runoff?");
	assert.deepEqual(fromKept(kept).guides.map((each) => each.box), ["Maybe In rivers"]);
});

test("question box: words heard so far are saved while the dictation still runs, so quitting then keeps them", () => {
	const { dispatch, root, sent } = started();
	typeQuestion(root, "Explain");
	[...micOn, spoken(false)].forEach(dispatch);
	assert.deepEqual(drafts(sent).at(-1), { [given.hydrology]: "Explain In rivers" });
});

test("question box: closing Fathom drops the words of a class whose delete is still held or being sent once the library has deleted it, and keeps them if it could not", () => {
	for (const [expired, refused] of [[false, false], [true, false], [false, true], [true, true]]) {
		const { dispatch, root, sent } = started(false, { ...opening, drafts: { [given.cellBiology]: "What is a cell wall?" } });
		typeQuestion(root, "What is base fl");
		dispatch({ kind: "remove", target: { kind: "class", name: given.hydrology } });
		if (expired) {
			const held = sent.find((each) => each.call === "hold");
			assert.ok(held);
			dispatch({ kind: "expired", id: held.id });
			assert.equal(sent.at(-1)?.call, "deleteClass");
		}
		const both = { [given.cellBiology]: "What is a cell wall?", [given.hydrology]: "What is base fl" };
		dispatch({ kind: "closing" });
		assert.deepEqual(drafts(sent).at(-1), both);
		const last = sent.findLast((each) => each.call === "deleteClass");
		assert.ok(last);
		dispatch({ kind: "removed", id: last.id, view: refused ? { shown: "problem", message: "The disk is full." } : { shown: "done" } });
		assert.deepEqual(drafts(sent).at(-1), refused ? both : { [given.cellBiology]: "What is a cell wall?" });
	}
});

test("first files on Ask: the message box that comes with a class's first file takes the cursor, but not from the name of a new class, a search or selected text", () => {
	const listed = given.library.shown === "classes" ? given.library.classes : [];
	const [file] = listed.flatMap((each) => each.files);
	assert.ok(file);
	const filed: Message = { kind: "classes", view: { shown: "classes", classes: listed.map((each) => (each.name === "Medieval Trade" ? { ...each, files: [file] } : each)) } };
	const cursorOnceFiled = (meanwhile: Message[], textSelected = false, from = '[aria-label="Ask"]', within = ".main"): string | null | undefined => {
		const { dispatch, root } = started();
		Object.assign(root.ownerDocument, { getSelection: () => ({ isCollapsed: !textSelected }) });
		dispatch({ kind: "pick", className: "Medieval Trade" });
		const pressed = root.querySelector(from);
		assert.ok(pressed);
		Object.assign(pressed, { closest: (selector: string) => (selector === within ? pressed : null) });
		pressed.focus();
		meanwhile.forEach(dispatch);
		assert.equal(questionField(root), null);
		assert.notEqual(focused(root)?.getAttribute("name"), "question");
		dispatch(filed);
		assert.ok(questionField(root));
		return focused(root)?.getAttribute("name");
	};

	assert.equal(cursorOnceFiled([]), "question");
	assert.equal(cursorOnceFiled([{ kind: "making", open: true }]), "name");
	assert.equal(cursorOnceFiled([{ kind: "command", command: "search" }]), "query");
	assert.equal(cursorOnceFiled([], true), null);
	const row = ".class-toggle[aria-current]";
	assert.equal(cursorOnceFiled([], false, '[aria-current="true"]', row), "question", "a class opened with a press on its name keeps the cursor there, and files dropped on it do not take it");
	assert.equal(cursorOnceFiled([], false, '[aria-label="New class"]', ".section-head"), null, "a cursor elsewhere in the class list stays");
});

test("question box (goal): typing records the text without redrawing the page, and a suggestion filled with Tab is kept like typed text", () => {
	const typing = started();
	const box = questionField(typing.root);
	assert.ok(box);
	box.focus();
	typeQuestion(typing.root, "What is ba");
	assert.equal(questionField(typing.root), box);
	assert.equal(focused(typing.root), box);

	const filling = started();
	const suggestion = filling.root.querySelectorAll("span").find((each) => each.getAttribute("class") === "ghost-text")?.textContent;
	assert.ok(suggestion, "no suggestion is shown in an empty box");
	questionField(filling.root)?.fire("keydown", { key: "Tab" });
	assert.equal(questionField(filling.root)?.value, suggestion);
	awayAndBack(filling, "map");
	assert.equal(questionField(filling.root)?.value, suggestion);
});

test("question box: Shift+Tab in the empty box moves back like in any field, and does not type the suggestion", () => {
	const open = started();
	let stopped = false;
	questionField(open.root)?.fire("keydown", { key: "Tab", shiftKey: true, preventDefault: () => (stopped = true) });
	assert.equal(questionField(open.root)?.value, "");
	assert.equal(stopped, false);
});

test("question box: Shift+Enter starts a new line and sends nothing", () => {
	const open = started();
	let stopped = false;
	typeQuestion(open.root, "What is base flow?").fire("keydown", { key: "Enter", shiftKey: true, preventDefault: () => (stopped = true) });
	assert.deepEqual(askCalls(open.sent), []);
	assert.equal(stopped, false);
});

test("question box (goal): a typed question is still in the box after going Home and opening the class again", () => {
	const open = started();
	typeQuestion(open.root, "What is base flow?");
	open.dispatch({ kind: "home" });
	assert.equal(questionField(open.root), null);
	open.dispatch({ kind: "pick", className: given.hydrology });
	assert.equal(questionField(open.root)?.value, "What is base flow?");
});

test("voice input (goal): a finished dictation stays in the box after another tab and back, and leaving mid-dictation keeps the words heard so far", () => {
	const finished = started();
	typeQuestion(finished.root, "Explain");
	finished.dispatch({ kind: "listen" });
	finished.dispatch({ kind: "heard", heard: { heard: "listening" } });
	finished.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	finished.dispatch(heardFinal("What is base flow?"));
	finished.dispatch({ kind: "heard", heard: { heard: "stopped" } });
	awayAndBack(finished, "map");
	assert.equal(questionField(finished.root)?.value, "Explain What is base flow?");

	const interrupted = started();
	typeQuestion(interrupted.root, "Explain");
	interrupted.dispatch({ kind: "listen" });
	interrupted.dispatch({ kind: "heard", heard: { heard: "listening" } });
	interrupted.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
	awayAndBack(interrupted, "map");
	interrupted.dispatch(heardFinal("What is base flow?"));
	assert.equal(questionField(interrupted.root)?.value, "Explain what is");
});

test("voice input (review fix): a dictation that ends with no last words, the helper stopping by itself or Stop with no reply, keeps the words shown in the box after another tab and back", () => {
	const ended = (end: Message): string => {
		const open = started();
		typeQuestion(open.root, "Explain");
		open.dispatch({ kind: "listen" });
		open.dispatch({ kind: "heard", heard: { heard: "listening" } });
		open.dispatch({ kind: "heard", heard: { heard: "text", text: "what is", final: false } });
		open.dispatch(end);
		assert.equal(questionField(open.root)?.value, "Explain what is", end.kind);
		awayAndBack(open, "map");
		return questionField(open.root)?.value ?? "";
	};

	assert.equal(ended({ kind: "heard", heard: { heard: "stopped" } }), "Explain what is");
	assert.equal(ended({ kind: "unlisten" }), "Explain what is");
});

const baseFlowQuestion: ReviewCard = {
	id: 11,
	question: "Fill in the missing word: Base flow is the part of stream flow that comes from _____ seeping into the channel.",
	file: given.notesPage3.file,
	unit: given.notesPage3.unit,
	pageOrSlide: given.notesPage3.pageOrSlide,
	passageId: given.notesPage3.passageId,
};

const quickFlowQuestion: ReviewCard = {
	id: 12,
	question: "Fill in the missing word: Quick flow is the _____ response of a stream to a storm.",
	file: given.notesPage9.file,
	unit: given.notesPage9.unit,
	pageOrSlide: given.notesPage9.pageOrSlide,
	passageId: given.notesPage9.passageId,
};

const baseFlowRemembered: ReviewResultView = {
	shown: "result",
	className: given.hydrology,
	question: baseFlowQuestion.id,
	outcome: "remembered",
	quote: "Base flow is the part of stream flow that comes from groundwater seeping into the channel.",
	file: baseFlowQuestion.file,
	unit: baseFlowQuestion.unit,
	pageOrSlide: baseFlowQuestion.pageOrSlide,
	passageId: baseFlowQuestion.passageId,
	days: 3,
};

type Opened = ReturnType<typeof started>;

function ticketOf(sent: Request[], call: "startReview" | "checkReview" | "moreReview"): number {
	const found = sent.flatMap((each) => (each.call === call ? [each.ticket] : [])).at(-1);
	assert.ok(found !== undefined, `nothing asked the helper for ${call}`);
	return found;
}

function startingReview(): Opened {
	const open = started();
	open.dispatch({ kind: "reviewTab", className: given.hydrology });
	open.dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology } });
	open.root.ownerDocument.activeElement = null;
	return open;
}

function quizAsking(cards: ReviewCard[]): Opened {
	const open = startingReview();
	const ticket = ticketOf(open.sent, "startReview");
	open.dispatch({ kind: "review", message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards, total: 2, trouble: null } } });
	return open;
}

function answerBox(root: FakeElement): FakeElement | null {
	return root.querySelector('[name="answer"]');
}

function typeAnswer(root: FakeElement, text: string): void {
	const box = answerBox(root);
	assert.ok(box, "no answer box is drawn");
	box.value = text;
	box.fire("input");
}

function checkAndGrade(open: Opened): void {
	answerBox(open.root)?.fire("keydown", { key: "Enter", metaKey: true });
	open.dispatch({ kind: "review", message: { kind: "graded", ticket: ticketOf(open.sent, "checkReview"), view: baseFlowRemembered } });
}

function leaveAndReturn(open: Opened): void {
	open.dispatch({ kind: "tab", tab: "map" });
	assert.equal(answerBox(open.root), null, "the answer box is still drawn on the Map tab");
	open.dispatch({ kind: "tab", tab: "review" });
}

function waitingForQuestion(): Opened {
	const open = quizAsking([baseFlowQuestion]);
	typeAnswer(open.root, "groundwater");
	checkAndGrade(open);
	const next = focused(open.root);
	assert.ok(next);
	assert.match(next.textContent, /^Next question/);
	next.fire("click");
	assert.ok(!open.root.all().includes(next));
	open.root.ownerDocument.activeElement = null;
	return open;
}

function moreQuestions(open: Opened, card: ReviewCard | null): void {
	open.dispatch({ kind: "review", message: { kind: "more", ticket: ticketOf(open.sent, "moreReview"), view: { shown: "more", className: given.hydrology, card, trouble: null } } });
}

test("Review: pressing Next before the question is ready puts the cursor in its answer box when it arrives", () => {
	const open = waitingForQuestion();
	moreQuestions(open, quickFlowQuestion);
	const box = answerBox(open.root);
	assert.ok(box);
	assert.equal(focused(open.root), box);
});

test("Review: when no more questions arrive after Next, Back to Ask takes the cursor", () => {
	const open = waitingForQuestion();
	moreQuestions(open, null);
	assert.equal(focused(open.root)?.textContent, "Back to Ask");
});

test("Review: a late question leaves the cursor in Search or the class list and respects selected text", () => {
	const search = waitingForQuestion();
	search.dispatch({ kind: "command", command: "search" });
	moreQuestions(search, quickFlowQuestion);
	assert.equal(focused(search.root)?.getAttribute("name"), "query");

	const list = waitingForQuestion();
	const button = list.root.querySelector('[aria-label="New class"]');
	assert.ok(button);
	button.focus();
	moreQuestions(list, quickFlowQuestion);
	assert.equal(focused(list.root), button);

	const selected = waitingForQuestion();
	Object.assign(selected.root.ownerDocument, { getSelection: () => ({ isCollapsed: false }) });
	moreQuestions(selected, quickFlowQuestion);
	assert.equal(focused(selected.root), null);
});

test("Review: a late question cannot take focus behind an open Search with no active field", () => {
	const open = waitingForQuestion();
	open.dispatch({ kind: "command", command: "search" });
	open.root.ownerDocument.activeElement = null;
	moreQuestions(open, quickFlowQuestion);
	assert.ok(open.root.querySelector(".palette"));
	assert.equal(focused(open.root), null);
});

test("Review: neither the first question nor a grade takes the cursor back from the sidebar", () => {
	const open = startingReview();
	const button = open.root.querySelector('[aria-label="New class"]');
	assert.ok(button);
	button.focus();
	open.dispatch({ kind: "review", message: { kind: "started", ticket: ticketOf(open.sent, "startReview"), view: { shown: "started", className: given.hydrology, cards: [baseFlowQuestion], total: 1, trouble: null } } });
	assert.ok(answerBox(open.root));
	assert.equal(focused(open.root), button);
	answerBox(open.root)?.focus();
	typeAnswer(open.root, "groundwater");
	answerBox(open.root)?.fire("keydown", { key: "Enter", metaKey: true });
	button.focus();
	open.dispatch({ kind: "review", message: { kind: "graded", ticket: ticketOf(open.sent, "checkReview"), view: baseFlowRemembered } });
	assert.ok(open.root.querySelector(".feedback"));
	assert.equal(focused(open.root), button);
});

test("Review: with the source open a grade follows the answer box but leaves the source controls alone", () => {
	for (const reading of [true, false]) {
		const open = quizAsking([baseFlowQuestion]);
		open.root.all().find((node) => node.textContent === "Show the page")?.fire("click");
		const back = open.root.querySelector(".back");
		assert.ok(back);
		answerBox(open.root)?.focus();
		typeAnswer(open.root, "groundwater");
		answerBox(open.root)?.fire("keydown", { key: "Enter", metaKey: true });
		if (reading) {
			back.focus();
		}
		open.dispatch({ kind: "review", message: { kind: "graded", ticket: ticketOf(open.sent, "checkReview"), view: baseFlowRemembered } });
		if (reading) {
			assert.equal(focused(open.root), back);
		} else {
			assert.match(focused(open.root)?.textContent ?? "", /^Next question/);
		}
	}
});

test("Review: a question prepared before Next leaves focus alone until Next is pressed", () => {
	const open = quizAsking([baseFlowQuestion]);
	typeAnswer(open.root, "groundwater");
	checkAndGrade(open);
	const next = focused(open.root);
	assert.ok(next);
	open.root.ownerDocument.activeElement = null;
	moreQuestions(open, quickFlowQuestion);
	assert.equal(focused(open.root), null);
	next.fire("click");
	assert.equal(focused(open.root)?.getAttribute("name"), "answer");
});

test("quiz answer box (goal): an answer typed in a Review question is still in its box after another tab and back, before and after Check", () => {
	const open = quizAsking([baseFlowQuestion]);
	typeAnswer(open.root, "groundwater");

	leaveAndReturn(open);
	assert.equal(answerBox(open.root)?.value, "groundwater", "before Check");
	assert.equal(answerBox(open.root)?.getAttribute("readonly"), null, "before Check");

	checkAndGrade(open);
	assert.deepEqual(
		open.sent.flatMap((each) => (each.call === "checkReview" ? [each.answer] : [])),
		["groundwater"],
	);
	leaveAndReturn(open);
	assert.equal(answerBox(open.root)?.value, "groundwater", "after Check");
	assert.equal(answerBox(open.root)?.getAttribute("readonly"), "", "after Check");
	assert.ok(open.root.querySelectorAll(".feedback").some((each) => each.getAttribute("class") === "feedback ok"), "after Check");
});

test("quiz answer box (goal): the next question, one still being written when Next is pressed, and a topic quiz started while a Review question holds a typed answer each open with an empty box", () => {
	const ready = quizAsking([baseFlowQuestion, quickFlowQuestion]);
	typeAnswer(ready.root, "groundwater");
	checkAndGrade(ready);
	ready.dispatch({ kind: "review", message: { kind: "next" } });
	assert.equal(ready.root.querySelector("h3")?.textContent, quickFlowQuestion.question);
	assert.equal(answerBox(ready.root)?.value, "");
	leaveAndReturn(ready);
	assert.equal(answerBox(ready.root)?.value, "");

	const writing = quizAsking([baseFlowQuestion]);
	typeAnswer(writing.root, "groundwater");
	checkAndGrade(writing);
	writing.dispatch({ kind: "review", message: { kind: "next" } });
	leaveAndReturn(writing);
	writing.dispatch({ kind: "review", message: { kind: "more", ticket: ticketOf(writing.sent, "moreReview"), view: { shown: "more", className: given.hydrology, card: quickFlowQuestion, trouble: null } } });
	assert.equal(writing.root.querySelector("h3")?.textContent, quickFlowQuestion.question);
	assert.equal(answerBox(writing.root)?.value, "");

	const held = quizAsking([baseFlowQuestion]);
	typeAnswer(held.root, "groundwater");
	held.dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology, topic: { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 } } } });
	held.dispatch({ kind: "review", message: { kind: "started", ticket: ticketOf(held.sent, "startReview"), view: { shown: "started", className: given.hydrology, cards: [quickFlowQuestion], total: 1, trouble: null } } });
	assert.equal(held.root.querySelector("h3")?.textContent, quickFlowQuestion.question);
	assert.equal(answerBox(held.root)?.value, "");
});

test("quiz answer box: deleting the file a question came from opens the next question with an empty box, and deleting another file keeps the typed answer", () => {
	const otherFile: ReviewCard = { ...quickFlowQuestion, file: "groundwater-week-5.pptx", unit: "slide" };
	const open = quizAsking([baseFlowQuestion, otherFile]);
	const fileDeleted = (filename: string): void => {
		open.dispatch({ kind: "remove", target: { kind: "file", className: given.hydrology, id: filename, filename } });
		const id = open.sent.flatMap((each) => (each.call === "hold" ? [each.id] : [])).at(-1);
		assert.ok(id !== undefined);
		open.dispatch({ kind: "expired", id });
		open.dispatch({ kind: "removed", id, view: { shown: "done" } });
	};
	typeAnswer(open.root, "groundwater");
	fileDeleted("reading-list.pdf");
	assert.equal(answerBox(open.root)?.value, "groundwater");
	fileDeleted(baseFlowQuestion.file);
	assert.equal(open.root.querySelector("h3")?.textContent, otherFile.question);
	assert.equal(answerBox(open.root)?.value, "");
});

test("quiz answer box (goal): keeping a typed answer does not redraw the page on each key, so the box being typed in is never swapped for a new one", () => {
	const open = quizAsking([baseFlowQuestion]);
	const box = answerBox(open.root);
	assert.ok(box);
	box.focus();

	typeAnswer(open.root, "ground");

	assert.equal(answerBox(open.root), box);
	assert.equal(focused(open.root), box);
});

test("files dropped on the window (issue 590) reach the bridge as a plain list, because a FileList loses its files on the way to the preload", () => {
	const root = new FakeElement(new FakeDocument(), "div");
	const handed: unknown[] = [];
	mount(root as unknown as PageRoot, () => undefined, undefined, {
		pathsOf: (files) => {
			handed.push(files);
			return [];
		},
	});
	const fileList = { 0: "notes.pdf", 1: "slides.pptx", length: 2 };

	root.fire("drop", { dataTransfer: { types: ["Files"], files: fileList } });

	assert.deepEqual(handed, [["notes.pdf", "slides.pptx"]]);

	const [book, lecture, atlas, notes] = [9_000_000, 40, 30_000_000, 20].map((size) => ({ size }));
	root.fire("drop", { dataTransfer: { types: ["Files"], files: [atlas, lecture, book, notes] } });
	assert.deepEqual(handed[1], [lecture, notes, book, atlas], "a textbook does not keep the lectures waiting");
});

test("held presses (review): a progress message arriving between the press and the release of Undo does not replace the button, so the click lands", () => {
	const document = new FakeDocument();
	const root = new FakeElement(document, "div");
	let listing = 0;
	const waiting: (() => void)[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => {
		for (const request of requests) {
			if (request.call === "listConversations" && request.className === given.hydrology) {
				listing = request.ticket;
			}
		}
	}, { later: (_ms, run) => waiting.push(run) });
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing, view: given.hydrologyConversations });
	dispatch({ kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } });
	dispatch({ kind: "drop", paths: ["/files/big.pdf"] });
	const undo = root.querySelectorAll("button").find((each) => each.getAttribute("class") === "toast-undo");
	assert.ok(undo);

	root.fire("mousedown");
	dispatch({ kind: "progress", progress: { step: "read", file: "/files/big.pdf", unit: "page", number: 4, of: 400, batch: 1 } });
	waiting.at(-1)?.();
	assert.match(root.textContent, /4 of 400/, "the page count is drawn while the mouse is down");
	const underPointer = root.querySelectorAll("button").find((each) => each.getAttribute("class") === "toast-undo");
	assert.equal(underPointer, undo, "a progress message replaced the button while the mouse was down");
	root.fire("mouseup");
	underPointer.fire("click");
	root.fire("click");
	assert.equal(root.querySelectorAll("button").find((each) => each.getAttribute("class") === "toast-undo"), undefined, "Undo did not take effect");
	assert.match(root.textContent, /page 4 of 400|4 of 400/);
});

test("patching (review): an error banner appearing keeps the question box and the screen beside it, and a tab change opens a new screen instead of reusing the old one", () => {
	const { dispatch, root } = started();
	const box = root.querySelector('[name="question"]');
	const content = root.querySelector('[class="content"]');
	const chat = content?.children[0];
	assert.ok(box !== null && chat !== undefined);

	dispatch({ kind: "stopped", message: "The helper stopped." });
	assert.equal(root.querySelector('[class="banner"]') === null, false);
	assert.equal(root.querySelector('[name="question"]'), box);
	assert.equal(root.querySelector('[class="content"]'), content);

	dispatch({ kind: "tab", tab: "files" });
	assert.notEqual(root.querySelector('[class="content"]')?.children[0], chat);
});

test("Guide me (AS-15): pressing the pencil puts the cursor in the answer box, so the student can type straight away", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "mode", mode: "guide" });
	dispatch({ kind: "draft", question: "What is base flow?" });
	dispatch({ kind: "send", question: "What is base flow?" });
	dispatch({ kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } });
	assert.notEqual(focused(root)?.getAttribute("name"), "answer");

	dispatch({ kind: "guideHow", how: "write" });

	assert.equal(focused(root)?.getAttribute("name"), "answer");
});

test("worked example (AS-16): pressing Work it out yourself puts the cursor in that example's answer box", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "asked", view: given.answered(given.solvedExample) });
	dispatch({ kind: "asked", view: given.answered(given.solvedExample) });
	assert.equal(root.querySelector('[name="answer-1"]'), null);

	dispatch({ kind: "workOut", reply: 1 });

	assert.equal(focused(root)?.getAttribute("name"), "answer-1");
});

test("worked example: an answer being typed is still in its box after another tab, chat or class, until Fathom is quit", () => {
	const { dispatch, root, sent } = started();
	const chat = (): void => {
		dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
		const ticket = sent.flatMap((each) => (each.call === "showConversation" ? [each.ticket] : [])).at(-1);
		assert.ok(ticket !== undefined);
		dispatch({ kind: "shown", className: given.hydrology, ticket, view: { shown: "conversation", className: given.hydrology, conversation: 1, replies: [given.solvedExample, given.solvedExample] } });
	};
	const box = (index: number): FakeElement | null => root.querySelector(`[name="answer-${String(index)}"]`);
	chat();
	dispatch({ kind: "workOut", reply: 0 });
	dispatch({ kind: "workOut", reply: 1 });
	const field = box(0);
	assert.ok(field);
	field.value = "20 minus 12";
	field.fire("input");
	assert.equal(box(0), field);
	for (const away of [{ kind: "tab", tab: "files" }, { kind: "fresh" }, { kind: "pick", className: given.cellBiology }] satisfies Message[]) {
		dispatch(away);
		if (away.kind === "tab") {
			dispatch({ kind: "tab", tab: "ask" });
		} else {
			chat();
		}
		assert.deepEqual([box(0)?.getAttribute("value"), box(1)?.getAttribute("value")], ["20 minus 12", ""], away.kind);
	}
});

test("the second press of a double click leaves the cursor in the message box and presses nothing that came up where the first button was, while two clicks on two buttons both count", () => {
	const { dispatch, root, sent } = started();
	const listing = sent.findLast((each) => each.call === "listConversations");
	assert.ok(listing);
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing.ticket, view: given.hydrologyConversations });
	const press = (selector: string, detail: number, timeStamp: number): { cursorMay: string; cursor: string | null | undefined; pressed: boolean } => {
		const on = root.querySelector(selector);
		assert.ok(on, selector);
		const target = { closest: () => (on.tagName === "BUTTON" ? on : null) };
		const seen = { cursorMay: "move", pressed: true };
		root.fire("mousedown", { target, detail, timeStamp, preventDefault: () => (seen.cursorMay = "stay") });
		if (seen.cursorMay === "move") {
			on.focus();
		}
		root.fire("click", { target, detail, stopPropagation: () => (seen.pressed = false) });
		if (seen.pressed) {
			on.fire("click", { detail });
		}
		return { ...seen, cursor: focused(root)?.getAttribute("name") };
	};
	const [ask, map, more, words] = ['[aria-label="Ask"]', '[aria-label="Map"]', '[aria-label="More for Hydrology"]', ".crumb"];
	const nothing = { cursorMay: "stay", cursor: "question", pressed: false };

	press(map, 1, 0);
	assert.deepEqual(press(ask, 1, 50), { cursorMay: "move", cursor: "question", pressed: true }, "a quick click on another button counts");
	assert.deepEqual(press(ask, 2, 100), nothing);
	assert.deepEqual(press(ask, 3, 150), nothing);
	assert.deepEqual(press(words, 4, 200), nothing, "the button is no longer under the pointer");
	press(".chat-row", 1, 5000);
	assert.deepEqual(press(".chat-row", 2, 5100), nothing);

	press(".search", 1, 10_000);
	assert.deepEqual(press(more, 2, 10_100), { ...nothing, cursor: "query" }, "the first button opened something over the second");
	assert.equal(press(more, 2, 20_000).pressed, true, "a first press that never reached the page, as when it brings the window to the front, costs no click");
	press(words, 1, 30_000);
	assert.equal(press(words, 2, 30_100).cursorMay, "move", "a double click on words selects one");
	assert.equal(press(more, 4, 30_300).pressed, true, "a first press beside a menu only closes it, so the next one counts on the button there");

	const step: Message = { kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } };
	dispatch({ kind: "fresh" });
	dispatch({ kind: "guideStart", question: "What is base flow?" });
	dispatch(step);
	press(".guide-act", 1, 35_000);
	dispatch(step);
	assert.equal(press(".guide-act", 2, 35_300).pressed, true, "Give me a hint counts again on the next step, where it is a new button");

	press(map, 1, 40_000);
	assert.deepEqual(press(ask, 2, 50_000), { cursorMay: "move", cursor: "question", pressed: true }, "Ask opens too when the page saw only the second press");
	assert.deepEqual(press(ask, 3, 50_100), nothing);
});

test("the second click of a double click does nothing on the four icons, New chat, a chat's title or the button that hides the class list", () => {
	const { dispatch, root, sent } = started();
	const listing = sent.findLast((each) => each.call === "listConversations");
	assert.ok(listing);
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing.ticket, view: given.hydrologyConversations });
	dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	const opening = sent.findLast((each) => each.call === "showConversation");
	assert.ok(opening);
	dispatch({ kind: "shown", className: given.hydrology, ticket: opening.ticket, view: given.hydrologyConversation1 });
	dispatch({ kind: "sidebar" });
	const click = (selector: string, detail: number): void => {
		const found = root.querySelector(selector);
		assert.ok(found, selector);
		found.fire("click", { detail });
	};
	const newChat = '[aria-label="New chat"]';
	const seen = (): Record<string, number> => ({ menus: root.querySelectorAll(".popup").length, replies: root.querySelectorAll(".replies").length, newChat: root.querySelectorAll(newChat).length });
	const before = seen();
	click(".chat-name", 2);
	click(newChat, 2);
	click('[aria-label="Map"]', 2);
	click(".sidebar-button", 2);
	assert.deepEqual(seen(), before);
	click(".chat-name", 1);
	assert.equal(seen()["menus"], 1);
});

test("a question found in Search is still gone to when another tab was opened before its chat had loaded, or the chat loaded only at the second try, and only once", () => {
	const { root, dispatch, sent } = started(false, opening);
	const loads = (view: typeof given.hydrologyConversation1): void => {
		const loading = sent.findLast((each) => each.call === "showConversation");
		assert.ok(loading);
		dispatch({ kind: "shown", className: given.hydrology, ticket: loading.ticket, view });
	};
	const wentTo = (): (string | null)[] => {
		const went = root.ownerDocument.scrolledTo.map((each) => each.getAttribute("data-reply")).filter((each) => each !== null);
		root.ownerDocument.scrolledTo = [];
		return went;
	};
	dispatch({ kind: "question", className: given.hydrology, conversation: 1, reply: 2 });
	dispatch({ kind: "tab", tab: "files" });
	loads(given.hydrologyConversation1);
	assert.deepEqual(wentTo(), []);
	dispatch({ kind: "tab", tab: "ask" });
	assert.deepEqual(wentTo(), ["1"]);
	dispatch({ kind: "tab", tab: "files" });
	dispatch({ kind: "tab", tab: "ask" });
	assert.deepEqual(wentTo(), []);

	dispatch({ kind: "question", className: given.hydrology, conversation: 1, reply: 3 });
	loads({ shown: "problem", message: "It could not be read." });
	assert.deepEqual(wentTo(), []);
	dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	loads(given.hydrologyConversation1);
	assert.deepEqual(wentTo(), ["2"]);
	dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	loads(given.hydrologyConversation1);
	assert.deepEqual(wentTo(), []);
});

test("a question found in Search in a chat with a guide under way is scrolled to, not the guide's step, and the guide stays", () => {
	const { root, dispatch, sent } = started(false, opening);
	const opens = sent.length;
	dispatch({ kind: "chat", className: given.hydrology, conversation: 1 });
	const loading = sent.slice(opens).find((each) => each.call === "showConversation");
	assert.ok(loading);
	dispatch({ kind: "shown", className: given.hydrology, ticket: loading.ticket, view: given.hydrologyConversation1 });
	dispatch({ kind: "guideStart", question: "What is base flow?" });
	dispatch({ kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } });
	for (const away of [{ kind: "tab", tab: "ask" }, { kind: "home" }] satisfies Message[]) {
		dispatch(away);
		root.ownerDocument.scrolledTo = [];
		dispatch({ kind: "question", className: given.hydrology, conversation: 1, reply: 2 });
		const inChat = root.ownerDocument.scrolledTo.filter((each) => each.getAttribute("data-reply") !== null || each.getAttribute("class") === "guide-panel");
		assert.deepEqual(inChat.map((each) => each.getAttribute("data-reply")), ["1"], away.kind);
		assert.equal(root.querySelectorAll(".guide-panel").length, 1);
	}
});

test("a double click on another class's name brings back what was open there, also when its second click lands on a chat, and one click more on the name goes to its new chat page", () => {
	const { dispatch, root, sent } = started();
	const listing = sent.findLast((each) => each.call === "listConversations");
	assert.ok(listing);
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing.ticket, view: given.hydrologyConversations });
	dispatch({ kind: "guideStart", question: "What is base flow?" });
	dispatch({ kind: "guided", view: { shown: "hint", className: given.hydrology, notice: null, hint: "Reread the notes [1].", citations: [given.notesPage3], question: "Where does base flow come from?", choices: ["Groundwater", "Rain"] } });
	const press = (row: string, words: string, detail: number): void => {
		const found = root.querySelectorAll(row).find((each) => each.textContent === words);
		assert.ok(found, words);
		found.fire("click", { detail });
	};
	const guides = (): number => root.querySelectorAll(".guide-panel").length;
	press(".class-toggle", given.cellBiology, 1);
	assert.equal(guides(), 0);
	press(".class-toggle", given.hydrology, 1);
	press(".class-toggle", given.hydrology, 2);
	press(".chat-row", given.grounded.question, 2);
	assert.equal(guides(), 1);
	press(".class-toggle", given.hydrology, 1);
	assert.equal(guides(), 0);
	press(".chat-row", given.grounded.question, 1);
	assert.deepEqual(sent.flatMap((each) => (each.call === "showConversation" ? [each.conversation] : [])), [1]);
});

test("what is opened or renamed is brought into sight in the class list, also once a hidden list is back and once a new name has moved its class, and an answer, another page or deleting the open chat moves nothing", () => {
	const { dispatch, root, sent } = started();
	const listing = sent.findLast((each) => each.call === "listConversations");
	assert.ok(listing);
	dispatch({ kind: "listed", className: given.hydrology, ticket: listing.ticket, view: given.hydrologyConversations });
	const shownBy = (...messages: Message[]): string[] => {
		root.ownerDocument.scrolledTo = [];
		messages.forEach(dispatch);
		const rows = root.querySelector(".tree")?.all() ?? [];
		return root.ownerDocument.scrolledTo.filter((each) => rows.includes(each)).map((each) => `${each.getAttribute("class") ?? ""} ${each.querySelector("input")?.getAttribute("value") ?? each.textContent}`);
	};
	const toggle: Message = { kind: "command", command: "toggle-sidebar" };
	const cells: Message = { kind: "pick", className: given.cellBiology };
	assert.deepEqual(shownBy(cells), ["class-toggle Cell Biology"]);
	const secondChat: Message = { kind: "chat", className: given.hydrology, conversation: 2 };
	const secondRow = `chat-row ${given.twoParagraphs.question}`;
	assert.deepEqual(shownBy(secondChat), [secondRow], "only the chat's own row, so a chat in sight does not move the list");
	assert.deepEqual(shownBy({ kind: "tab", tab: "files" }, { kind: "tab", tab: "ask" }), []);
	assert.deepEqual(shownBy(cells, { kind: "pick", className: given.hydrology }), ["class-toggle Cell Biology", "class-toggle Hydrology"], "a class's name stays in sight, however far down the chat last open there is");
	assert.deepEqual(shownBy({ kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 2 } }), []);
	dispatch({ kind: "undo" });
	dispatch(secondChat);
	assert.deepEqual(shownBy({ kind: "fresh" }), ["class-toggle Hydrology"]);
	assert.deepEqual(shownBy({ kind: "send", question: given.grounded.question }, { kind: "asked", view: given.answered(given.grounded) }), []);

	assert.deepEqual(shownBy(toggle, cells), []);
	assert.deepEqual(shownBy(toggle), ["class-toggle Cell Biology"]);
	assert.deepEqual(shownBy(toggle, { kind: "rename-start", target: { kind: "chat", className: given.hydrology, conversation: 1 } }), [`chat-row editing ${given.grounded.question}`]);

	dispatch({ kind: "rename-start", target: { kind: "class", name: given.hydrology } });
	dispatch({ kind: "rename", name: "Water" });
	const classes = given.library.shown === "classes" ? given.library.classes : [];
	const reordered: Message = { kind: "classes", view: { shown: "classes", classes: classes.map((each) => (each.name === given.hydrology ? { ...each, name: "Water" } : each)).reverse() } };
	assert.deepEqual(shownBy({ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Water" } }), []);
	assert.deepEqual(shownBy(reordered), ["class-row Water"]);
	assert.deepEqual(shownBy(reordered), []);
});

test("Cmd-Z whose undo of typing changes no text, though the browser says it undid something, presses the Undo on screen in the same press", () => {
	const { dispatch, root } = started();
	dispatch({ kind: "remove", target: { kind: "class", name: given.cellBiology } });
	const box = root.querySelector('[name="question"]') ?? assert.fail("there is no message box");
	box.focus();
	const page = Object.assign(root.ownerDocument, {
		undone: 0,
		execCommand: () => {
			page.undone += 1;
			root.fire("input", { target: box, inputType: "historyUndo" });
			return true;
		},
	});
	root.fire("beforeinput", { target: box });
	box.value = "What is";
	root.fire("input", { target: box, inputType: "insertText" });
	dispatch({ kind: "command", command: "undo" });
	assert.equal(page.undone, 1);
	assert.equal(root.querySelector(".toast-undo"), null);
	assert.equal(box.value, "What is");
});

test("Cmd-Z goes back through every edit of a box, one at a time or many in one step of the browser, and does nothing past the oldest text kept of very long ones", () => {
	const undoneAfter = (edits: number, stride: number, letters: number): { undone: number; left: number } => {
		const { dispatch, root } = started();
		const box = root.querySelector('[name="question"]') ?? assert.fail("there is no message box");
		box.focus();
		const page = Object.assign(root.ownerDocument, {
			undone: 0,
			execCommand: () => {
				page.undone += 1;
				box.value = "a".repeat(Math.max(box.value.length - stride * letters, 0));
				root.fire("input", { target: box, inputType: "historyUndo" });
				return true;
			},
		});
		for (let edit = 1; edit <= edits; edit += 1) {
			root.fire("beforeinput", { target: box });
			box.value = "a".repeat(edit * letters);
			root.fire("input", { target: box, inputType: "insertText" });
		}
		for (let press = 0; press <= edits; press += 1) {
			dispatch({ kind: "command", command: "undo" });
		}
		return { undone: page.undone, left: box.value.length / letters };
	};
	assert.deepEqual(undoneAfter(1000, 1, 1), { undone: 1000, left: 0 });
	assert.deepEqual(undoneAfter(1000, 250, 1), { undone: 4, left: 0 });
	assert.deepEqual(undoneAfter(9, 1, 1_000_000), { undone: 1, left: 8 }, "9 and 8 million characters are kept, 7 more are not");
});

test("Esc right after typing the first words of a review answer puts the cursor on the question, keeps the words and does not end the review", () => {
	const { root } = quizAsking([baseFlowQuestion]);
	const endTip = (): string | null | undefined => root.querySelector('[aria-label="End review"]')?.getAttribute("data-tip");
	assert.match(endTip() ?? "", /Esc/);
	typeAnswer(root, "ground");
	assert.doesNotMatch(endTip() ?? "", /Esc/);
	root.querySelector(".review-session")?.fire("keydown", { key: "Escape", preventDefault: () => undefined });
	assert.equal(focused(root)?.getAttribute("id"), "review-question");
	assert.equal(answerBox(root)?.value, "ground");
});

test("a double click on End review ends only the quiz on top, and the cursor is in the answer that comes back", () => {
	const open = quizAsking([baseFlowQuestion]);
	typeAnswer(open.root, "ground");
	open.dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology, topic: { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 7, lastPage: 7 } } } });
	const ticket = ticketOf(open.sent, "startReview");
	open.dispatch({ kind: "review", message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards: [{ ...baseFlowQuestion, id: 77 }], total: 1, trouble: null } } });
	open.root.querySelector('[aria-label="End review"]')?.focus();
	for (const detail of [1, 2]) {
		open.root.querySelector('[aria-label="End review"]')?.fire("click", { detail });
	}
	assert.equal(answerBox(open.root)?.getAttribute("value") ?? answerBox(open.root)?.value, "ground");
	assert.equal(focused(open.root)?.getAttribute("name"), "answer");
});

function sourceArrives(passageId: string): Message {
	assert.ok(given.page3.shown === "source");
	return { kind: "peeked", view: { ...given.page3, passageId } };
}

function answeredWithSources(): ReturnType<typeof started> {
	const open = started();
	open.dispatch({ kind: "send", question: "What is base flow?" });
	open.dispatch({ kind: "asked", view: given.answered(given.grounded) });
	return open;
}

test("a long chat's sources are drawn together, not with one redraw each", () => {
	const { dispatch, root, timers } = answeredWithSources();
	const before = timers.length;
	const words = (): string => root.querySelector(".preview-text")?.textContent ?? "";
	for (let each = 0; each < 400; each++) {
		dispatch(sourceArrives(`other-${String(each)}`));
	}
	dispatch(sourceArrives(given.page3.passageId));
	const waiting = timers.slice(before);
	assert.deepEqual([words(), waiting.map(({ ms }) => ms)], ["", [gatherFor]], "nothing is drawn yet, and one redraw is on its way");

	waiting[0]?.run();
	assert.notEqual(words(), "");
	assert.equal(root.querySelector(".app")?.getAttribute("data-slides"), "true", "a side panel that is still sliding open keeps sliding");
	dispatch(sourceArrives("later"));
	assert.equal(timers.length, before + 2, "a source that comes later is drawn too");

	dispatch({ kind: "draft", question: "And quick flow?" });
	dispatch({ kind: "tab", tab: "files" });
	root.querySelector(".app")?.setAttribute("data-slides", "not drawn since");
	timers.at(-1)?.run();
	assert.equal(root.querySelector(".app")?.getAttribute("data-slides"), "not drawn since", "sources that another redraw already drew are not drawn again");
});

test("the slower the last redraw was, the longer the next sources are gathered, up to two seconds", () => {
	const root = new FakeElement(new FakeDocument(), "div");
	const timers: { ms: number; run: () => void }[] = [];
	let time = 0;
	let costs = 0;
	const now = (): number => (time += costs);
	const dispatch = mount(root as unknown as PageRoot, () => undefined, { later: (ms, run) => timers.push({ ms, run }), now });
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	const waits = [1, 80, 900, 1].map((cost, at) => {
		dispatch(sourceArrives(`first-${String(at)}`));
		const waiting = timers.at(-1);
		costs = cost;
		waiting?.run();
		return waiting?.ms;
	});
	dispatch(sourceArrives("last"));
	assert.deepEqual([...waits, timers.at(-1)?.ms], [gatherFor, gatherFor, 800, 2000, gatherFor]);
});

test("the pages of files being added are drawn together, so typing does not wait behind them, while a file's last page and its end show at once", () => {
	const { dispatch, root, timers } = started();
	dispatch({ kind: "drop", paths: ["/files/big.pdf"] });
	const before = timers.length;
	const read = (number: number): void => {
		dispatch({ kind: "progress", progress: { step: "read", file: "/files/big.pdf", unit: "page", number, of: 400, batch: 1 } });
	};
	for (let number = 1; number <= 300; number++) {
		read(number);
	}
	const waiting = timers.slice(before);
	assert.doesNotMatch(root.textContent, /of 400/, "nothing is drawn yet");
	assert.deepEqual(waiting.map(({ ms }) => ms), [gatherFor], "one redraw is on its way");
	waiting[0]?.run();
	assert.match(root.textContent, /300 of 400/, "it shows the newest page");

	read(301);
	assert.equal(timers.length, before + 2, "a page read later is drawn too");
	read(400);
	assert.doesNotMatch(root.textContent, /of 400/);
	assert.match(root.textContent, /Getting it ready/);
	root.querySelector(".app")?.setAttribute("data-slides", "not drawn since");
	timers.at(-1)?.run();
	assert.equal(root.querySelector(".app")?.getAttribute("data-slides"), "not drawn since", "pages that another redraw already drew are not drawn again");
	dispatch({ kind: "progress", progress: { step: "finished", file: "/files/big.pdf", imported: false, message: "big.pdf could not be read.", length: null, batch: 1 } });
	assert.match(root.textContent, /big\.pdf could not be read/);
});

test("a source that came but is not drawn yet opens without being asked for again", () => {
	const { dispatch, sent } = answeredWithSources();
	dispatch(sourceArrives(given.page3.passageId));
	const citation = given.grounded.citations.find((each) => each.passageId === given.page3.passageId);
	assert.ok(citation);
	dispatch({ kind: "open", reply: 0, citation });
	assert.deepEqual(sent.filter((each) => each.call === "openSource"), []);
});

test("next question: when the answer lands the waiting question goes in the same moment, once, the box is empty with the cursor still in it, and what is kept for a quit follows", () => {
	const { dispatch, root, sent } = started();
	const box = (): FakeElement => root.querySelector('[name="question"]') ?? assert.fail("there is no message box");
	const sendWords = (words: string): void => {
		box().value = words;
		dispatch({ kind: "draft", question: words });
		dispatch({ kind: "send", question: words });
	};
	sendWords("What is base flow?");
	sendWords("And in summer?");
	dispatch({ kind: "send", question: "And in summer?" });
	const calls = (): string[] => sent.flatMap((each) => (each.call === "ask" || each.call === "stopAsk" ? [each.call === "ask" ? each.question : "stop"] : []));
	assert.deepEqual([calls(), box().value, focused(root)], [["What is base flow?"], "And in summer?", box()]);
	const before = sent.length;
	dispatch({ kind: "asked", view: given.answered(given.grounded) });
	assert.deepEqual([calls(), box().value, focused(root)], [["What is base flow?", "And in summer?"], "", box()]);
	const kept = sent.slice(before).flatMap((each): unknown[] => (each.call === "keepQuestion" ? [each.question?.question] : each.call === "keepDrafts" ? [each.drafts] : each.call === "ask" ? ["ask"] : []));
	assert.deepEqual(kept, [undefined, {}, "And in summer?", "ask"]);
	dispatch({ kind: "asked", view: given.answered(given.grounded) });
	assert.equal(calls().length, 2);
});

test("next question: words typed on in the box take the waiting question back, and an edit in the same instant as the answer keeps them there unsent", () => {
	const { dispatch, root, sent } = started();
	for (const words of ["What is base flow?", "And in summer?"]) {
		dispatch({ kind: "draft", question: words });
		dispatch({ kind: "send", question: words });
	}
	assert.match(root.querySelector(".still-answering")?.textContent ?? "", /^Sends when this answer is ready/);
	dispatch({ kind: "draft", question: "And in summer? Or" });
	assert.equal(root.querySelector(".still-answering"), null);
	dispatch({ kind: "asked", view: given.answered(given.grounded) });
	assert.equal(sent.filter((each) => each.call === "ask").length, 1);
	assert.equal(root.querySelector('[name="question"]')?.value, "And in summer? Or");
});

test("next question: a Stop meant for the answer that has just landed does not stop the question that went by itself, and a press where Send next stood does not start dictation, for the length of a double click", () => {
	const passes = (timers: { ms: number; run: () => void }[]): void => {
		timers.filter(({ ms }) => ms === 700).forEach(({ run }) => {
			run();
		});
	};
	const { dispatch, sent, timers } = started();
	const calls = (call: Request["call"]): number => sent.filter((each) => each.call === call).length;
	for (const words of ["What is base flow?", "And in summer?"]) {
		dispatch({ kind: "draft", question: words });
		dispatch({ kind: "send", question: words });
	}
	passes(timers.splice(0));
	dispatch({ kind: "asked", view: given.answered(given.grounded) });
	dispatch({ kind: "stopAsk" });
	assert.equal(calls("stopAsk"), 0);
	passes(timers.splice(0));
	dispatch({ kind: "stopAsk" });
	assert.equal(calls("stopAsk"), 1);

	dispatch({ kind: "draft", question: "And in spring?" });
	dispatch({ kind: "asked", view: given.answered(given.grounded) });
	dispatch({ kind: "listen" });
	assert.equal(calls("startListening"), 0);
	passes(timers.splice(0));
	dispatch({ kind: "listen" });
	assert.equal(calls("startListening"), 1);
});

function startedWithChats(): Opened {
	const open = started();
	for (const view of [given.cellBiologyConversations, given.hydrologyConversations]) {
		assert.ok(view.shown === "conversations");
		open.dispatch({ kind: "pick", className: view.className });
		const asked = open.sent.findLast((each) => each.call === "listConversations" && each.className === view.className);
		assert.ok(asked?.call === "listConversations");
		open.dispatch({ kind: "listed", className: view.className, ticket: asked.ticket, view });
	}
	return open;
}

function only(found: FakeElement[]): FakeElement {
	assert.equal(found.length, 1, `expected one element, found ${String(found.length)}`);
	const [first] = found;
	assert.ok(first);
	return first;
}

const fieldNamed = ({ root }: Opened, name: string): FakeElement => only(root.querySelectorAll(`[name="${name}"]`));

function typeInto(page: Opened, name: string, words: string): FakeElement {
	const field = fieldNamed(page, name);
	field.value = words;
	field.fire("input");
	return field;
}

function prevents(element: FakeElement, type: string, event: object = {}): boolean {
	let prevented = false;
	element.fire(type, { ...event, preventDefault: () => (prevented = true) });
	return prevented;
}

const writtenStep: GuideHint = {
	shown: "hint",
	className: given.hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater reaching the channel [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater seeping in", "Last night's rain"],
};

test("words are saved as they are typed, before anything else is pressed: in the message box, in a guide's own answer field and in Review", () => {
	const page = startedWithChats();
	for (const words of ["W", "What is base fl"]) {
		typeInto(page, "question", words);
		assert.deepEqual(drafts(page.sent).at(-1), { [given.hydrology]: words });
	}
	typeInto(page, "question", "");
	assert.deepEqual(drafts(page.sent).at(-1), {});

	page.dispatch({ kind: "guideStart", question: "What is base flow?" });
	page.dispatch({ kind: "guided", view: writtenStep });
	page.dispatch({ kind: "guideHow", how: "write" });
	for (const words of ["I", "It seeps in"]) {
		typeInto(page, "answer", words);
		assert.deepEqual(Object.values(drafts(page.sent).at(-1) ?? {}).map((each) => typeof each === "object" && "guide" in each ? each.guide.typed : ""), [words]);
	}

	const reviewing = startedWithChats();
	reviewing.dispatch({ kind: "reviewTab", className: given.hydrology });
	reviewing.dispatch({ kind: "review", message: { kind: "begin", className: given.hydrology } });
	const asked = reviewing.sent.findLast((each) => each.call === "startReview");
	assert.ok(asked);
	const { passageId, file, unit, pageOrSlide } = given.notesPage3;
	reviewing.dispatch({ kind: "review", message: { kind: "started", ticket: asked.ticket, view: { shown: "started", className: given.hydrology, cards: [{ passageId, file, unit, pageOrSlide, id: 11, question: "Where does base flow come from?" }], total: 1, trouble: null } } });
	for (const words of ["g", "gr", "groundwater"]) {
		typeInto(reviewing, "answer", words);
		assert.deepEqual(Object.values(drafts(reviewing.sent).at(-1) ?? {}), [words]);
	}
});

test("a chat dragged onto a class moves that chat there, whichever chat is open, and nothing moves on its own class or after a drag that was given up", () => {
	const chatRow = (page: Opened, className: string, label: string): FakeElement => only(classItem(page, className).querySelectorAll(".chat-item").filter((each) => each.textContent.startsWith(label)));
	const classItem = ({ root }: Opened, className: string): FakeElement => only(root.querySelectorAll(".class").filter((each) => each.querySelector(".class-toggle")?.textContent === className));
	const classRow = (page: Opened, className: string): FakeElement => only(classItem(page, className).querySelectorAll(".class-row"));
	const moved = (page: Opened): unknown[] => page.sent.flatMap((each) => (each.call === "moveConversation" ? [[each.className, each.conversation, each.to]] : []));
	const data = { types: [], files: [], effectAllowed: "", dropEffect: "", setData: () => undefined };
	const drags = [
		[given.hydrology, given.grounded.question, 1, given.cellBiology],
		[given.hydrology, given.twoParagraphs.question, 2, "Medieval Trade"],
		[given.cellBiology, given.membrane.question, 1, given.hydrology],
	] as const;
	const open = [undefined, given.hydrologyConversation1, given.hydrologyConversation2, given.cellBiologyConversation1];
	for (const view of open) {
		for (const [from, label, number, to] of drags) {
			const page = startedWithChats();
			if (view?.shown === "conversation") {
				page.dispatch({ kind: "chat", className: view.className, conversation: view.conversation });
				const loading = page.sent.findLast((each) => each.call === "showConversation");
				assert.ok(loading);
				page.dispatch({ kind: "shown", className: view.className, ticket: loading.ticket, view });
			}
			chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
			assert.equal(prevents(classRow(page, from), "dragover"), false, "its own class takes it");
			classRow(page, from).fire("drop");
			assert.deepEqual(moved(page), []);

			chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
			chatRow(page, from, label).fire("dragend");
			assert.equal(prevents(classRow(page, to), "dragover"), false);
			classRow(page, to).fire("drop");
			assert.deepEqual(moved(page), []);

			chatRow(page, from, label).fire("dragstart", { dataTransfer: data });
			assert.equal(prevents(classRow(page, to), "dragover"), true, "the class refuses the chat");
			classRow(page, to).fire("drop");
			assert.deepEqual(moved(page), [[from, number, to]]);
		}
	}
});

test("Tab and the up and down arrows leave words typed in the message box as they are", () => {
	const page = startedWithChats();
	const field = typeInto(page, "question", "What is ba");
	const suggested = field.getAttribute("placeholder");
	for (const key of ["Tab", "ArrowDown", "ArrowUp"]) {
		assert.equal(prevents(field, "keydown", { key }), false, key);
		assert.equal(fieldNamed(page, "question").value, "What is ba", key);
	}
	assert.equal(fieldNamed(page, "question").getAttribute("placeholder"), suggested);
	assert.deepEqual(drafts(page.sent).at(-1), { [given.hydrology]: "What is ba" });
	assert.deepEqual(askCalls(page.sent), []);
});

test("Return that picks a word of a language written with an input method, such as Japanese, does not send the half-typed question", () => {
	const page = startedWithChats();
	const field = typeInto(page, "question", "\u57fa\u5e95\u6d41");
	field.fire("keydown", { key: "Enter", isComposing: true });
	assert.deepEqual(askCalls(page.sent), []);
	assert.equal(fieldNamed(page, "question").value, "\u57fa\u5e95\u6d41");
	field.fire("keydown", { key: "Enter", isComposing: false });
	assert.deepEqual(askCalls(page.sent), ["\u57fa\u5e95\u6d41"]);
});

test("a question picked in Search is the one gone to in a chat where an answer that was not saved stands between the saved ones", () => {
	const page = startedWithChats();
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
		typeInto(page, "question", question);
		fieldNamed(page, "question").fire("keydown", { key: "Enter" });
		page.dispatch({ kind: "asked", view: answer(question) });
	}
	for (const [reply, question] of [[1, given.grounded.question], [2, "What is recharge?"], [3, "What is a spring?"]] as const) {
		page.root.ownerDocument.scrolledTo = [];
		page.dispatch({ kind: "question", className: given.hydrology, conversation: 1, reply });
		const went = only(page.root.ownerDocument.scrolledTo.filter((each) => each.getAttribute("data-reply") !== null));
		assert.ok(went.textContent.startsWith(question), `${String(reply)} went to ${went.textContent}`);
	}
});

function savingAnUnsavedAnswer(): { page: Opened; pressed: FakeElement } {
	const page = startedWithChats();
	const { notSaved } = given;
	assert.ok(notSaved.shown === "unsaved");
	typeInto(page, "question", "What is base flow?");
	fieldNamed(page, "question").fire("keydown", { key: "Enter" });
	page.dispatch({ kind: "asked", view: { ...notSaved, kept: "u1" } });
	const pressed = page.root.querySelector(".save-answer");
	assert.ok(pressed);
	pressed.focus();
	pressed.fire("click");
	assert.equal(pressed.getAttribute("disabled"), "");
	page.root.ownerDocument.activeElement = null;
	return { page, pressed };
}

test("the cursor goes to the question box when Save goes with the words it stood under, and back to Save when the answer is still not saved", () => {
	const { page } = savingAnUnsavedAnswer();
	page.dispatch({ kind: "answerSaved", answer: "u1", view: { shown: "saved", className: given.hydrology, conversation: 4 } });
	assert.equal(page.root.querySelector(".save-answer"), null);
	assert.equal(focused(page.root)?.getAttribute("name"), "question");

	const again = savingAnUnsavedAnswer();
	again.page.dispatch({ kind: "answerSaved", answer: "u1", view: { shown: "problem", message: "The disk is full." } });
	assert.equal(focused(again.page.root), again.pressed);
	assert.equal(again.pressed.getAttribute("disabled"), null);
});

test("an answer saved while the student types somewhere else leaves the cursor there", () => {
	const { page } = savingAnUnsavedAnswer();
	page.dispatch({ kind: "command", command: "search" });
	page.dispatch({ kind: "answerSaved", answer: "u1", view: { shown: "saved", className: given.hydrology, conversation: 4 } });
	assert.equal(focused(page.root)?.getAttribute("name"), "query");
});
