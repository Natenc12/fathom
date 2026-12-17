import { opening, update, view } from "./workspace.ts";
import type { Message, Node, Request, Workspace } from "./workspace.ts";

interface PageEvent {
	preventDefault: () => void;
}

interface PageText {
	readonly data: string;
}

interface PageElement {
	readonly id: string;
	scrollTop: number;
	value?: string;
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

const clearedOnSend: Partial<Record<Message["kind"], string>> = { ask: "question", make: "name" };

function typedFields(within: PageElement): [string, string][] {
	return [...within.querySelectorAll("[name]")].flatMap((field): [string, string][] => {
		const name = field.getAttribute("name");
		return name === null || field.value === undefined ? [] : [[name, field.value]];
	});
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

function draw(root: PageRoot, now: Workspace, dispatch: Dispatch, message: Message | undefined): void {
	const scrolled = [...root.querySelectorAll("[id]")].map((each): [string, number] => [each.id, each.scrollTop]);
	const typed = typedFields(root);
	const focused = root.ownerDocument.activeElement?.getAttribute("name") ?? null;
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
	if (focused !== null) {
		root.querySelector(`[name="${focused}"]`)?.focus({ preventScroll: true });
	}
	switch (message?.kind) {
		case "open":
			root.querySelector('.cite[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
			return;
		case "source":
			root.querySelector(".row.marked")?.scrollIntoView({ block: "center" });
			return;
		case "ask":
		case "asked":
			root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: "nearest" });
			return;
		case "back": {
			const returnTo = root.querySelector("[data-return]");
			returnTo?.focus({ preventScroll: true });
			returnTo?.scrollIntoView({ block: "center" });
			return;
		}
		default:
			return;
	}
}

export function mount(root: PageRoot, send: Send): Dispatch {
	let now = opening;
	const dispatch: Dispatch = (message) => {
		const step = update(now, message);
		now = step.workspace;
		draw(root, now, dispatch, message);
		if (step.request !== undefined) {
			send(step.request, dispatch);
		}
	};
	draw(root, now, dispatch, undefined);
	send({ call: "listClasses" }, dispatch);
	return dispatch;
}
