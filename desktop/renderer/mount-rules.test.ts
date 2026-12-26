import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskView, ClassesView, Citation } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { mount } from "./mount.ts";
import type { PageRoot } from "./mount.ts";
import type { Message, Request } from "./workspace.ts";

interface Words {
	data: string;
}

class Page {
	focused: Element | null = null;
	scrolled: Element | undefined;
	readonly tags: string[] = [];
	readonly words: Words[] = [];

	get activeElement(): Element | null {
		return this.focused?.isIn(this) === true ? this.focused : null;
	}

	root: Element | undefined;

	createElement(tag: string): Element {
		this.tags.push(tag);
		return new Element(this, tag);
	}

	createTextNode(data: string): Words {
		const words = { data };
		this.words.push(words);
		return words;
	}
}

class Element {
	readonly ownerDocument: Page;
	readonly tag: string;
	readonly attributes = new Map<string, string>();
	readonly listeners: { type: string; run: (event: object) => void }[] = [];
	childNodes: (Element | Words)[] = [];
	parent: Element | undefined;
	value: string | undefined;

	constructor(page: Page, tag: string) {
		this.ownerDocument = page;
		this.tag = tag;
	}

	isIn(page: Page): boolean {
		return this === page.root || this.parent?.isIn(page) === true;
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name) ?? null;
	}

	setAttribute(name: string, value: string): void {
		this.attributes.set(name, value);
	}

	removeAttribute(name: string): void {
		this.attributes.delete(name);
	}

	addEventListener(type: string, run: (event: object) => void): void {
		this.listeners.push({ type, run });
	}

	fire(type: string, event: object = {}): { prevented: boolean } {
		const seen = { prevented: false };
		for (const { run } of this.listeners.filter((each) => each.type === type)) {
			run({ target: this, preventDefault: () => (seen.prevented = true), ...event });
		}
		return seen;
	}

	requestSubmit(): void {
		this.fire("submit");
	}

	append(...children: (Element | Words)[]): void {
		for (const child of children) {
			this.insertBefore(child, null);
		}
	}

	insertBefore(child: Element | Words, before: Element | Words | null): void {
		this.removeChild(child);
		const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
		this.childNodes.splice(at, 0, child);
		if (child instanceof Element) {
			child.parent = this;
		}
	}

	removeChild(child: Element | Words): void {
		this.childNodes = this.childNodes.filter((each) => each !== child);
		if (child instanceof Element) {
			child.parent = undefined;
		}
	}

	matches(selector: string): boolean {
		return selector.split(",").some((part) => {
			const [, tag = "", rest = ""] = /^\s*([a-z0-9]*)([^\s>]*)\s*$/.exec(part) ?? ["", "none"];
			const asked = [...rest.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)];
			return (
				(tag === "" || tag === this.tag) &&
				asked.map(([whole]) => whole).join("") === rest &&
				asked.every(([, name, attribute = "", value]) => (name === undefined ? this.attributes.has(attribute) && (value === undefined || value === this.getAttribute(attribute)) : (this.getAttribute("class") ?? "").split(" ").includes(name)))
			);
		});
	}

	closest(selector: string): Element | null {
		return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
	}

	querySelectorAll(selector: string): Element[] {
		return this.childNodes.flatMap((child) => (child instanceof Element ? [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)] : []));
	}

	querySelector(selector: string): Element | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	focus(): void {
		this.ownerDocument.focused = this;
	}

	scrollIntoView(): void {
		this.ownerDocument.scrolled = this;
	}
}

function opened(library: ClassesView, className: string): { page: Page; root: Element; dispatch: (message: Message) => void; sent: Request[] } {
	const page = new Page();
	const root = new Element(page, "div");
	page.root = root;
	const sent: Request[] = [];
	const dispatch = mount(root as unknown as PageRoot, (requests) => sent.push(...requests), { later: () => undefined });
	dispatch({ kind: "classes", view: library });
	dispatch({ kind: "pick", className });
	return { page, root, dispatch, sent };
}

function questionBox(root: Element): Element {
	const box = root.querySelector('[name="question"]');
	assert.ok(box !== null, "there is no question box");
	return box;
}

test("HTML and links in an answer, a question, a file's name, a class's name, a page or an error stay the words they are", () => {
	const suggested = "What are the main ideas in";
	const drawn = (nasty: string): { tags: Set<string>; words: string[] } => {
		const citation: Citation = { ...given.notesPage3, file: `${nasty}.pdf` };
		const file = { id: "d-1", filename: citation.file, length: "12 pages", unit: "page" as const, pageCount: 12, addedAt: null, firstPage: nasty };
		const { page, dispatch } = opened({ shown: "classes", classes: [{ name: nasty, pair: 0, pagesCited: 0, files: [file] }] }, nasty);
		const answer: AskView = { shown: "answered", className: nasty, conversation: 1, notice: nasty, reply: { ...given.partial, question: nasty, heading: nasty, answer: `${nasty} [1]\n\n- ${nasty}\n- ${nasty}\n\n\`\`\`\n${nasty}\n\`\`\``, citations: [citation], gaps: [nasty] } };
		dispatch({ kind: "ask", question: nasty });
		dispatch({ kind: "asked", view: answer });
		dispatch({ kind: "gaps", reply: 0 });
		dispatch({ kind: "sources", reply: 0 });
		dispatch({ kind: "open", reply: 0, citation });
		dispatch({ kind: "source", view: { shown: "source", className: nasty, passageId: citation.passageId, file: citation.file, unit: "page", pageOrSlide: 3, pageCount: 12, before: nasty, marked: nasty, after: nasty, picture: null } });
		dispatch({ kind: "guideStart", question: nasty });
		dispatch({ kind: "guided", view: { shown: "hint", className: nasty, notice: nasty, hint: nasty, citations: [], question: nasty, choices: [nasty, "Rain"] } });
		dispatch({ kind: "stopGuide" });
		dispatch({ kind: "ask", question: nasty });
		dispatch({ kind: "asked", view: { shown: "problem", message: nasty } });
		dispatch({ kind: "tab", tab: "files" });
		dispatch({ kind: "stopped", message: nasty });
		dispatch({ kind: "home" });
		return { tags: new Set(page.tags), words: page.words.map((each) => each.data).filter((each) => !each.startsWith(suggested) && each !== "Tab") };
	};
	const plain = drawn("Plain words");
	assert.ok(plain.words.filter((each) => each.includes("Plain words")).length > 20);
	for (const nasty of ['<img src="x" onerror="alert(1)">', "<script>alert(1)</script>", "[here](https://example.com/)", "https://example.com/", "<b>bold</b> &lt;i&gt;"]) {
		const odd = drawn(nasty);
		assert.deepEqual([...odd.tags].filter((tag) => !plain.tags.has(tag)), [], `${nasty} became something on the page`);
		assert.deepEqual(odd.words, plain.words.map((each) => each.replaceAll("Plain words", () => nasty)));
	}
});

test("Return that picks a word while typing Japanese or Chinese does not send the question, and the next Return sends it once", () => {
	const { root, sent } = opened(given.library, given.hydrology);
	const box = questionBox(root);
	const asked = (): string[] => sent.flatMap((each) => (each.call === "ask" ? [each.question] : []));
	box.value = "基底流";
	box.fire("input");
	assert.equal(box.fire("keydown", { key: "Enter", isComposing: true }).prevented, false);
	assert.deepEqual(asked(), []);
	assert.equal(box.fire("keydown", { key: "Enter" }).prevented, true, "Return also starts a new line");
	assert.deepEqual(asked(), ["基底流"]);
});
