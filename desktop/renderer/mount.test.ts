import assert from "node:assert/strict";
import { test } from "node:test";
import * as given from "./fixtures/study.ts";
import { mount } from "./mount.ts";
import type { PageRoot } from "./mount.ts";
import type { Message } from "./workspace.ts";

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

	addEventListener(): void {
		return;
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
	createElement(tag: string): FakeElement {
		return new FakeElement(this, tag);
	}
	createTextNode(text: string): FakeText {
		return new FakeText(text);
	}
}

function started(): { dispatch: (message: Message) => void; root: FakeElement; time: { now: number } } {
	const document = new FakeDocument();
	const root = new FakeElement(document, "div");
	const time = { now: 1_000_000 };
	const dispatch = mount(root as unknown as PageRoot, () => undefined, { now: () => time.now });
	dispatch({ kind: "classes", view: given.library });
	dispatch({ kind: "pick", className: given.hydrology });
	return { dispatch, root, time };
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
