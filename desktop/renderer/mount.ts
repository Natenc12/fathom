import { view } from "./view.ts";
import type { Dragged, Key, Node } from "./view.ts";
import { listeningNow, opening, update, wantsWords } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

interface PageEvent {
	readonly target?: unknown;
	readonly key?: string;
	readonly shiftKey?: boolean;
	readonly metaKey?: boolean;
	readonly ctrlKey?: boolean;
	readonly isComposing?: boolean;
	readonly clientX?: number;
	readonly clientY?: number;
	readonly relatedTarget?: unknown;
	readonly button?: number;
	readonly dataTransfer?: Transfer | null;
	preventDefault: () => void;
}

interface Transfer {
	readonly types: readonly string[];
	readonly files: unknown;
	dropEffect: string;
	effectAllowed: string;
	setData: (format: string, data: string) => void;
}

export interface Drops {
	pathsOf: (files: unknown) => string[];
}

interface PageText {
	readonly data: string;
}

type Direction = "forward" | "backward" | "none";

export interface Rect {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
	readonly width: number;
	readonly height: number;
}

interface PageElement {
	readonly id: string;
	readonly tagName: string;
	readonly textContent: string | null;
	scrollTop: number;
	scrollHeight?: number;
	value?: string;
	style?: { animationDelay: string; height: string };
	readonly selectionStart?: number | null;
	readonly selectionEnd?: number | null;
	readonly selectionDirection?: Direction | null;
	setSelectionRange?: (start: number, end: number, direction: Direction) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	addEventListener: (
		type: "click" | "mousedown" | "mouseup" | "submit" | "keydown" | "input" | "pointerover" | "focusin" | "contextmenu" | "dragstart" | "dragend" | "dragover" | "dragleave" | "drop" | "dragenter",
		listener: (event: PageEvent) => void,
	) => void;
	closest?: (selector: string) => PageElement | null;
	getBoundingClientRect?: () => Rect;
	append: (...children: (PageElement | PageText)[]) => void;
	replaceChildren: (...children: PageElement[]) => void;
	querySelector: (selector: string) => PageElement | null;
	querySelectorAll: (selector: string) => Iterable<PageElement>;
	focus: (options: { preventScroll: boolean }) => void;
	scrollIntoView: (options: { block: "nearest" | "center" }) => void;
	requestSubmit?: () => void;
}

interface DarkQuery {
	readonly matches: boolean;
	addEventListener: (type: "change", listener: (event: { readonly matches: boolean }) => void) => void;
}

interface PageDocument {
	readonly activeElement: PageElement | null;
	readonly defaultView?: { matchMedia?: (query: string) => DarkQuery } | null;
	createElement: (tag: string) => PageElement;
	createElementNS?: (space: string, tag: string) => PageElement;
	createTextNode: (text: string) => PageText;
	startViewTransition?: (change: () => void) => unknown;
}

export interface PageRoot extends PageElement {
	readonly ownerDocument: PageDocument;
}

export type Send = (requests: Request[], reply: (message: Message) => void) => void;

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

export interface Clock {
	now: () => number;
	later?: (ms: number, run: () => void) => void;
}

const copiedFor = 1600;

function later(clock: Clock, ms: number, run: () => void): void {
	if (clock.later === undefined) {
		setTimeout(run, ms);
	} else {
		clock.later(ms, run);
	}
}

const svgTags = new Set(["svg", "g", "path", "circle", "rect", "line"]);
const svgSpace = "http://www.w3.org/2000/svg";

const clearedOnSend: Partial<Record<Message["kind"], string>> = { send: "question", make: "name", rename: "rename" };

const reviewStarts = new Set(["begin", "next", "end"]);

function clearedBy(message: Message): string | undefined {
	if (message.kind === "review") {
		return reviewStarts.has(message.message.kind) ? "answer" : undefined;
	}
	return clearedOnSend[message.kind];
}

function pageShowsAlready(message: Message): boolean {
	return message.kind === "draft" || (message.kind === "review" && message.message.kind === "typed");
}

function takesWords(now: Workspace): boolean {
	return now.voice?.phase === "listening" || now.voice?.phase === "finishing";
}

interface Around {
	submit: () => void;
	drag: { current: Dragged | undefined };
}

function typedFields(within: PageElement): [string, string][] {
	return [...within.querySelectorAll("[name]")].flatMap((field): [string, string][] => {
		const name = field.getAttribute("name");
		return name === null || field.value === undefined ? [] : [[name, field.value]];
	});
}

const controls = "button, input, textarea";
const settled = 60_000;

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

function grow(field: PageElement): void {
	if (field.style !== undefined && field.value === "") {
		field.style.height = "";
		return;
	}
	if (field.style !== undefined && field.scrollHeight !== undefined) {
		field.style.height = "auto";
		field.style.height = `${String(Math.min(field.scrollHeight, 160))}px`;
	}
}

function spacedForSpeech(typed: string): string {
	return typed === "" || /\s$/.test(typed) ? typed : `${typed} `;
}

const previewGap = 8;

export function placePreview(target: unknown): void {
	const wrap = (target as Partial<PageElement> | null)?.closest?.(".cite-wrap") ?? null;
	const preview = wrap?.querySelector(".preview") ?? null;
	const frame = wrap?.closest?.(".scroll") ?? null;
	const chip = wrap?.getBoundingClientRect?.();
	const room = frame?.getBoundingClientRect?.();
	const size = preview?.getBoundingClientRect?.();
	if (preview === null || chip === undefined || room === undefined || size === undefined) {
		return;
	}
	const centred = chip.left + chip.width / 2 - size.width / 2;
	const left = Math.max(room.left + previewGap, Math.min(centred, room.right - previewGap - size.width));
	const fitsBelow = chip.bottom + previewGap + size.height <= room.bottom;
	preview.setAttribute("style", `--nudge: ${String(Math.round(left - centred))}px`);
	preview.setAttribute("data-side", fitsBelow ? "below" : "above");
}

export function keyName(event: PageEvent): string | undefined {
	if (event.key === undefined || event.isComposing === true) {
		return undefined;
	}
	if (event.key === "Enter" && (event.metaKey === true || event.ctrlKey === true)) {
		return "Meta+Enter";
	}
	return event.key === "Enter" && event.shiftKey === true ? undefined : event.key;
}

function pressed(made: PageElement, key: Key, event: PageEvent, dispatch: Dispatch, submitForm: () => void, filled: () => void): void {
	const typed = made.value ?? "";
	if (key.whenEmpty === true && typed !== "") {
		return;
	}
	if (key.fill !== undefined) {
		event.preventDefault();
		made.value = key.fill;
		made.setSelectionRange?.(key.fill.length, key.fill.length, "none");
		grow(made);
		filled();
		return;
	}
	if (key.submit === true) {
		event.preventDefault();
		submitForm();
		return;
	}
	if (key.message !== undefined) {
		event.preventDefault();
		dispatch(key.message);
	}
}

function build(page: PageDocument, node: Node, dispatch: Dispatch, form: Around): PageElement {
	const made = svgTags.has(node.tag) && page.createElementNS !== undefined ? page.createElementNS(svgSpace, node.tag) : page.createElement(node.tag);
	for (const [name, value] of Object.entries(node.attrs)) {
		made.setAttribute(name, value);
	}
	const { click, clickAt, menu, drag, drops, submit, input, keys } = node;
	const ownForm: Around = submit === undefined ? form : { ...form, submit: () => made.requestSubmit?.() };
	if (click !== undefined) {
		const onlySelf = node.attrs["data-self-click"] === "true";
		made.addEventListener("click", (event) => {
			if (!onlySelf || event.target === made) {
				dispatch(click);
			}
		});
	}
	if (clickAt !== undefined) {
		made.addEventListener("click", () => {
			const box = made.getBoundingClientRect?.();
			dispatch(clickAt({ x: box?.left ?? 0, y: box?.bottom ?? 0 }));
		});
	}
	if (menu !== undefined) {
		made.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			dispatch(menu({ x: event.clientX ?? 0, y: event.clientY ?? 0 }));
		});
	}
	if (drag !== undefined) {
		made.addEventListener("dragstart", (event) => {
			form.drag.current = drag;
			if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", "chat");
			}
		});
		made.addEventListener("dragend", () => {
			form.drag.current = undefined;
		});
	}
	if (drops !== undefined) {
		made.addEventListener("dragover", (event) => {
			const held = form.drag.current;
			if (held !== undefined && drops(held) !== undefined) {
				event.preventDefault();
				made.setAttribute("data-drop", "over");
			}
		});
		made.addEventListener("dragleave", () => {
			made.setAttribute("data-drop", "off");
		});
		made.addEventListener("drop", (event) => {
			const held = form.drag.current;
			const dropped = held === undefined ? undefined : drops(held);
			form.drag.current = undefined;
			if (dropped !== undefined) {
				event.preventDefault();
				dispatch(dropped);
			}
		});
	}
	if (submit !== undefined) {
		made.addEventListener("submit", (event) => {
			event.preventDefault();
			dispatch(submit(Object.fromEntries(typedFields(made))));
		});
	}
	const changed = (): void => {
		if (input !== undefined) {
			dispatch(input(made.value ?? ""));
		}
	};
	if (input !== undefined) {
		made.addEventListener("input", changed);
	}
	if (node.attrs["data-grow"] === "true") {
		made.addEventListener("input", () => {
			grow(made);
		});
	}
	if (keys !== undefined) {
		made.addEventListener("keydown", (event) => {
			const name = keyName(event);
			const key = name === undefined ? undefined : (keys[name] ?? (name === "Meta+Enter" ? keys["Enter"] : undefined));
			if (key !== undefined) {
				pressed(made, key, event, dispatch, ownForm.submit, changed);
			}
		});
	}
	made.append(...node.children.map((child) => (typeof child === "string" ? page.createTextNode(child) : build(page, child, dispatch, ownForm))));
	return made;
}

function continueEntrances(root: PageRoot, seen: Map<string, number>, clock: Clock, quiet: boolean): void {
	const now = clock.now();
	const live = new Set<string>();
	for (const each of root.querySelectorAll("[data-enter]")) {
		const key = each.getAttribute("data-enter") ?? "";
		live.add(key);
		if (!seen.has(key)) {
			seen.set(key, quiet ? now - settled : now);
		}
		const since = seen.get(key) ?? now;
		const delay = Number(each.getAttribute("data-enter-delay") ?? "0");
		if (each.style !== undefined) {
			each.style.animationDelay = `${String(delay - (now - since))}ms`;
		}
	}
	for (const key of [...seen.keys()]) {
		if (!live.has(key)) {
			seen.delete(key);
		}
	}
}

function draw(root: PageRoot, now: Workspace, dispatch: Dispatch, message: Message | undefined, owed: Held | undefined, seen: Map<string, number>, clock: Clock, drag: Around["drag"]): Held | undefined {
	const scrolled = [...root.querySelectorAll("[id]")].map((each): [string, number] => [each.id, each.scrollTop]);
	const typed = typedFields(root);
	const active = root.ownerDocument.activeElement;
	const mine = heldBy(root, active);
	const held = mine ?? owed;
	const caret = mine === undefined ? undefined : caretIn(active);
	const cleared = message === undefined ? undefined : clearedBy(message);
	root.replaceChildren(build(root.ownerDocument, view(now), dispatch, { submit: () => undefined, drag }));
	for (const [id, top] of scrolled) {
		const found = root.querySelector(`[id="${id}"]`);
		if (found !== null) {
			found.scrollTop = top;
		}
	}
	const restored = new Set<string>();
	for (const [name, value] of typed) {
		const found = root.querySelector(`[name="${name}"]`);
		if (found !== null && name !== cleared) {
			found.value = value;
			grow(found);
			restored.add(name);
		}
	}
	for (const field of root.querySelectorAll('[data-grow="true"]')) {
		if (!restored.has(field.getAttribute("name") ?? "")) {
			const end = field.value?.length ?? 0;
			field.setSelectionRange?.(end, end, "none");
			grow(field);
		}
	}
	continueEntrances(root, seen, clock, message?.kind === "command");
	const regained = held === undefined ? undefined : sameControls(root, held.control)[held.at];
	regained?.focus({ preventScroll: true });
	if (regained !== undefined && caret !== undefined) {
		regained.setSelectionRange?.(caret.start, caret.end, caret.direction);
		regained.scrollTop = caret.top;
	}
	const stillOwed = regained !== undefined && regained.getAttribute("disabled") !== null ? held : undefined;
	const focusQuestion = (): void => {
		root.querySelector('[name="question"]')?.focus({ preventScroll: true });
	};
	const focusWhatOpened = (returning: boolean): void => {
		const target = root.querySelector("[data-autofocus]") ?? (returning ? root.querySelector("[data-return]") : null);
		if (target === null) {
			focusQuestion();
		} else {
			target.focus({ preventScroll: true });
		}
	};
	switch (message?.kind) {
		case "open":
			root.querySelector('.cite[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
			root.querySelector(".back")?.focus({ preventScroll: true });
			return undefined;
		case "source":
			root.querySelector(".row.marked")?.scrollIntoView({ block: "center" });
			return stillOwed;
		case "search":
		case "making":
		case "menu":
			root.querySelector("[data-autofocus]")?.focus({ preventScroll: true });
			return undefined;
		case "rename-start": {
			const field = root.querySelector('[name="rename"]');
			field?.focus({ preventScroll: true });
			field?.setSelectionRange?.(0, field.value?.length ?? 0, "none");
			return undefined;
		}
		case "command": {
			const opens = message.command === "search" || message.command === "new-class" || message.command === "back";
			if (opens) {
				focusWhatOpened(message.command === "back");
			} else {
				focusQuestion();
			}
			return undefined;
		}
		case "choose":
			focusWhatOpened(false);
			return undefined;
		case "listen":
		case "unlisten":
		case "fresh":
		case "pick":
		case "chat":
		case "tab":
			focusQuestion();
			return undefined;
		case "review": {
			if (["started", "graded", "next", "begin"].includes(message.message.kind)) {
				root.querySelector("[data-autofocus]")?.focus({ preventScroll: true });
			}
			return undefined;
		}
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

const releaseWait = 50;

export function mount(root: PageRoot, send: Send, clock: Clock = { now: () => Date.now() }, drops?: Drops): Dispatch {
	let now = opening;
	let drawn = opening;
	const drag: Around["drag"] = { current: undefined };
	let owed: Held | undefined;
	let pressing = false;
	let waiting: { message: Message | undefined } | undefined;
	const seen = new Map<string, number>();
	let spokenOver = "";
	const questionField = (): PageElement | null => root.querySelector('[name="question"]');
	const redraw = (dispatch: Dispatch, message: Message | undefined): void => {
		const before = drawn;
		drawn = now;
		const slides = message !== undefined && message.kind !== "command" && (before.reading !== undefined) !== (now.reading !== undefined);
		const page = root.ownerDocument;
		const paint = (): void => {
			owed = draw(root, now, dispatch, message, owed, seen, clock, drag);
		};
		if (slides && page.startViewTransition !== undefined) {
			page.startViewTransition(paint);
		} else {
			paint();
		}
	};
	const dispatch: Dispatch = (message) => {
		if (message.kind === "listen" && !listeningNow(now)) {
			spokenOver = spacedForSpeech(questionField()?.value ?? "");
		}
		if (message.kind === "heard" && message.heard.heard === "text") {
			if (!wantsWords(now, message.heard)) {
				return;
			}
			const field = questionField();
			if (field !== null) {
				field.value = spokenOver + message.heard.text;
				field.setSelectionRange?.(field.value.length, field.value.length, "none");
				grow(field);
			}
		}
		if (message.kind === "heard" && message.heard.heard === "level") {
			now = update(now, message).workspace;
			for (const meter of root.querySelectorAll("[data-meter]")) {
				meter.setAttribute("style", `--level: ${String(message.heard.level)}`);
			}
			return;
		}
		if (pageShowsAlready(message)) {
			now = update(now, message).workspace;
			return;
		}
		const step = update(now, message);
		const requests = step.requests ?? [];
		if (step.workspace !== now) {
			const previous = now;
			now = step.workspace;
			const dictationEnded = takesWords(previous) && now.voice?.phase !== previous.voice?.phase;
			if (pressing) {
				waiting = { message };
			} else {
				redraw(dispatch, message);
				const shown = dictationEnded ? questionField()?.value : undefined;
				if (shown !== undefined) {
					now = update(now, { kind: "draft", question: shown }).workspace;
				}
			}
		}
		if (message.kind === "copied" && message.ok) {
			later(clock, copiedFor, () => {
				dispatch({ kind: "uncopy" });
			});
		}
		if (requests.length > 0) {
			send(requests, dispatch);
		}
	};
	const dark = root.ownerDocument.defaultView?.matchMedia?.("(prefers-color-scheme: dark)");
	if (dark !== undefined) {
		const shown = (matches: boolean): Message => ({ kind: "lookSeen", look: matches ? "dark" : "light" });
		now = update(now, shown(dark.matches)).workspace;
		dark.addEventListener("change", (event) => {
			dispatch(shown(event.matches));
		});
	}
	const release = (): void => {
		pressing = false;
		const owedDraw = waiting;
		waiting = undefined;
		if (owedDraw !== undefined && now !== drawn) {
			redraw(dispatch, owedDraw.message);
		}
	};
	owed = draw(root, now, dispatch, undefined, owed, seen, clock, drag);
	const carriesFiles = (event: PageEvent): boolean => event.dataTransfer?.types.includes("Files") === true;
	root.addEventListener("dragenter", (event) => {
		if (carriesFiles(event)) {
			event.preventDefault();
			dispatch({ kind: "drop-over", over: true });
		}
	});
	root.addEventListener("dragover", (event) => {
		if (carriesFiles(event)) {
			event.preventDefault();
			if (event.dataTransfer !== undefined && event.dataTransfer !== null) {
				event.dataTransfer.dropEffect = "copy";
			}
		}
	});
	root.addEventListener("dragleave", (event) => {
		if (carriesFiles(event) && event.relatedTarget === null) {
			dispatch({ kind: "drop-over", over: false });
		}
	});
	root.addEventListener("drop", (event) => {
		if (carriesFiles(event)) {
			event.preventDefault();
			dispatch({ kind: "drop", paths: drops?.pathsOf(event.dataTransfer?.files) ?? [] });
		}
	});
	root.addEventListener("mousedown", (event) => {
		if ((event.button ?? 0) === 0) {
			pressing = true;
		}
	});
	root.addEventListener("mouseup", () => {
		if (pressing) {
			setTimeout(release, releaseWait);
		}
	});
	root.addEventListener("click", () => {
		if (pressing) {
			release();
		}
	});
	root.addEventListener("dragend", release);
	root.addEventListener("pointerover", (event) => {
		placePreview(event.target);
	});
	root.addEventListener("focusin", (event) => {
		placePreview(event.target);
	});
	send([{ call: "listClasses" }, { call: "status" }, { call: "look" }], dispatch);
	return dispatch;
}
