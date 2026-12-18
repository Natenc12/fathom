import { opening, update, view } from "./workspace.ts";
import type { Message, Node, Request, Workspace } from "./workspace.ts";

interface PageEvent {
	preventDefault: () => void;
}

interface PageText {
	readonly data: string;
}

type Direction = "forward" | "backward" | "none";

interface PageElement {
	readonly id: string;
	readonly tagName: string;
	readonly textContent: string | null;
	scrollTop: number;
	value?: string;
	readonly selectionStart?: number | null;
	readonly selectionEnd?: number | null;
	readonly selectionDirection?: Direction | null;
	setSelectionRange?: (start: number, end: number, direction: Direction) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	addEventListener: (type: "click" | "submit", listener: (event: PageEvent) => void) => void;
	append: (...children: (PageElement | PageText)[]) => void;
	replaceChildren: (...children: PageElement[]) => void;
	querySelector: (selector: string) => PageElement | null;
	querySelectorAll: (selector: string) => Iterable<PageElement>;
	focus: (options: { preventScroll: boolean }) => void;
	scrollIntoView: (options: { block: "nearest" | "center" }) => void;
}

interface PageDocument {
	readonly activeElement: PageElement | null;
	createElement: (tag: string) => PageElement;
	createTextNode: (text: string) => PageText;
}

export interface PageRoot extends PageElement {
	readonly ownerDocument: PageDocument;
}

export type Send = (request: Request, reply: (message: Message) => void) => void;

type Dispatch = (message: Message) => void;

interface Held {
	control: string;
	at: number;
}

interface Caret {
	start: number;
	end: number;
	direction: Direction;
	top: number;
}

const clearedOnSend: Partial<Record<Message["kind"], string>> = { ask: "question", make: "name" };

function typedFields(within: PageElement): [string, string][] {
	return [...within.querySelectorAll("[name]")].flatMap((field): [string, string][] => {
		const name = field.getAttribute("name");
		return name === null || field.value === undefined ? [] : [[name, field.value]];
	});
}

const controls = "button, input, textarea";

function controlOf(element: PageElement): string {
	return `${element.tagName} ${element.getAttribute("name") ?? element.getAttribute("aria-label") ?? element.textContent ?? ""}`;
}

function sameControls(root: PageRoot, control: string): PageElement[] {
	return [...root.querySelectorAll(controls)].filter((each) => controlOf(each) === control);
}

function heldBy(root: PageRoot, element: PageElement | null): Held | undefined {
	if (element === null) {
		return undefined;
	}
	const control = controlOf(element);
	const at = sameControls(root, control).indexOf(element);
	return at < 0 ? undefined : { control, at };
}

function caretIn(element: PageElement | null): Caret | undefined {
	const start = element?.selectionStart;
	const end = element?.selectionEnd;
	if (element === null || typeof start !== "number" || typeof end !== "number") {
		return undefined;
	}
	return { start, end, direction: element.selectionDirection ?? "none", top: element.scrollTop };
}

function build(page: PageDocument, node: Node, dispatch: Dispatch): PageElement {
	const made = page.createElement(node.tag);
	for (const [name, value] of Object.entries(node.attrs)) {
		made.setAttribute(name, value);
	}
	const { click, submit } = node;
	if (click !== undefined) {
		made.addEventListener("click", () => {
			dispatch(click);
		});
	}
	if (submit !== undefined) {
		made.addEventListener("submit", (event) => {
			event.preventDefault();
			dispatch(submit(Object.fromEntries(typedFields(made))));
		});
	}
	made.append(...node.children.map((child) => (typeof child === "string" ? page.createTextNode(child) : build(page, child, dispatch))));
	return made;
}

function draw(root: PageRoot, now: Workspace, dispatch: Dispatch, message: Message | undefined, owed: Held | undefined): Held | undefined {
	const scrolled = [...root.querySelectorAll("[id]")].map((each): [string, number] => [each.id, each.scrollTop]);
	const typed = typedFields(root);
	const active = root.ownerDocument.activeElement;
	const mine = heldBy(root, active);
	const held = mine ?? owed;
	const caret = mine === undefined ? undefined : caretIn(active);
	const cleared = message === undefined ? undefined : clearedOnSend[message.kind];
	root.replaceChildren(build(root.ownerDocument, view(now), dispatch));
	for (const [id, top] of scrolled) {
		const found = root.querySelector(`[id="${id}"]`);
		if (found !== null) {
			found.scrollTop = top;
		}
	}
	for (const [name, value] of typed) {
		const found = root.querySelector(`[name="${name}"]`);
		if (found !== null && name !== cleared) {
			found.value = value;
		}
	}
	const regained = held === undefined ? undefined : sameControls(root, held.control)[held.at];
	regained?.focus({ preventScroll: true });
	if (regained !== undefined && caret !== undefined) {
		regained.setSelectionRange?.(caret.start, caret.end, caret.direction);
		regained.scrollTop = caret.top;
	}
	const stillOwed = regained !== undefined && regained.getAttribute("disabled") !== null ? held : undefined;
	switch (message?.kind) {
		case "open":
			root.querySelector('.cite[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
			root.querySelector(".back")?.focus({ preventScroll: true });
			return undefined;
		case "source":
			root.querySelector(".row.marked")?.scrollIntoView({ block: "center" });
			return stillOwed;
		case "fresh":
			root.querySelector('[name="question"]')?.focus({ preventScroll: true });
			return undefined;
		case "ask":
		case "asked":
		case "shown":
			root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: "nearest" });
			return stillOwed;
		case "back": {
			const returnTo = root.querySelector("[data-return]");
			returnTo?.focus({ preventScroll: true });
			returnTo?.scrollIntoView({ block: "center" });
			return undefined;
		}
		default:
			return stillOwed;
	}
}

export function mount(root: PageRoot, send: Send): Dispatch {
	let now = opening;
	let owed: Held | undefined;
	const dispatch: Dispatch = (message) => {
		const step = update(now, message);
		now = step.workspace;
		owed = draw(root, now, dispatch, message, owed);
		if (step.request !== undefined) {
			send(step.request, dispatch);
		}
	};
	owed = draw(root, now, dispatch, undefined, owed);
	send({ call: "listClasses" }, dispatch);
	return dispatch;
}
