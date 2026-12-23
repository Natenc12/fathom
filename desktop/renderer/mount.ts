import { frameStyle, view } from "./view.ts";
import type { Dragged, Key, Node } from "./view.ts";
import { hearing, listeningNow, opening, unanswered, update, wantsWords } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

interface PageEvent {
	readonly target?: unknown;
	readonly key?: string;
	readonly detail?: number;
	readonly shiftKey?: boolean;
	readonly metaKey?: boolean;
	readonly ctrlKey?: boolean;
	readonly isComposing?: boolean;
	readonly clientX?: number;
	readonly clientY?: number;
	readonly pointerId?: number;
	readonly relatedTarget?: unknown;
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
	data: string;
}

type PageChild = PageElement | PageText;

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
	scrollHeight?: number;
	scrollTop?: number;
	clientHeight?: number;
	clientWidth?: number;
	clientLeft?: number;
	value?: string;
	style?: { animationDelay: string; height: string };
	readonly selectionStart?: number | null;
	readonly selectionEnd?: number | null;
	setSelectionRange?: (start: number, end: number, direction: Direction) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	addEventListener: (
		type: "click" | "submit" | "keydown" | "input" | "pointerdown" | "pointermove" | "lostpointercapture" | "pointerover" | "focusin" | "contextmenu" | "dragstart" | "dragend" | "dragover" | "dragleave" | "drop" | "dragenter",
		listener: (event: PageEvent) => void,
	) => void;
	closest?: (selector: string) => PageElement | null;
	getBoundingClientRect?: () => Rect;
	setPointerCapture?: (pointerId: number) => void;
	append: (...children: (PageElement | PageText)[]) => void;
	readonly childNodes: ArrayLike<PageChild>;
	insertBefore: (child: PageChild, before: PageChild | null) => unknown;
	removeChild: (child: PageChild) => unknown;
	removeAttribute: (name: string) => void;
	querySelector: (selector: string) => PageElement | null;
	querySelectorAll: (selector: string) => Iterable<PageElement>;
	focus: (options: { preventScroll: boolean }) => void;
	scrollIntoView: (options: { block: "nearest" | "center" | "end" }) => void;
	requestSubmit?: () => void;
	animate?: (frames: { translate: string }[], timing: { duration: number; easing: string }) => unknown;
}

interface DarkQuery {
	readonly matches: boolean;
	addEventListener: (type: "change", listener: (event: { readonly matches: boolean }) => void) => void;
}

interface PageDocument {
	readonly activeElement: PageElement | null;
	readonly body?: PageElement | null;
	readonly defaultView?: { matchMedia?: (query: string) => DarkQuery } | null;
	createElement: (tag: string) => PageElement;
	createElementNS?: (space: string, tag: string) => PageElement;
	createTextNode: (text: string) => PageText;
	startViewTransition?: (change: () => void) => unknown;
	getSelection?: () => { readonly isCollapsed: boolean } | null;
}

export interface PageRoot extends PageElement {
	readonly ownerDocument: PageDocument;
}

export type Send = (requests: Request[], reply: (message: Message) => void) => void;

type Dispatch = (message: Message) => void;

export interface Clock {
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

const reviewStarts = new Set(["begin", "next", "end"]);

function clearedBy(message: Message): string | undefined {
	if (message.kind === "review") {
		return reviewStarts.has(message.message.kind) ? "answer" : undefined;
	}
	return message.kind === "send" ? "question" : undefined;
}

function pageShowsAlready(now: Workspace, message: Message, next: Workspace): boolean {
	return (message.kind === "draft" && !hearing(now) && next.failedAsk === now.failedAsk) || (message.kind === "review" && message.message.kind === "typed");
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

const settled = 60_000;

function grow(field: PageElement): void {
	if (field.style !== undefined && field.value === "") {
		field.style.height = "";
	} else if (field.style !== undefined && field.scrollHeight !== undefined) {
		field.style.height = "auto";
		field.style.height = `${String(Math.min(field.scrollHeight, 160))}px`;
	}
	const messageBox = field.closest?.(".composer") ?? null;
	if (messageBox !== null) {
		keepEndClearOf(messageBox);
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
	const messageBox = wrap?.closest?.(".chat")?.querySelector(".composer") ?? null;
	const chip = wrap?.getBoundingClientRect?.();
	const room = frame?.getBoundingClientRect?.();
	const size = preview?.getBoundingClientRect?.();
	if (preview === null || chip === undefined || room === undefined || size === undefined) {
		return;
	}
	const visibleRight = frame?.clientWidth === undefined ? room.right : room.left + (frame.clientLeft ?? 0) + frame.clientWidth;
	const centred = chip.left + chip.width / 2 - size.width / 2;
	const left = Math.max(room.left + previewGap, Math.min(centred, visibleRight - previewGap - size.width));
	const visibleBottom = messageBox?.getBoundingClientRect?.().top ?? room.bottom;
	const fitsBelow = chip.bottom + previewGap + size.height <= visibleBottom;
	preview.setAttribute("style", `--nudge: ${String(Math.round(left - centred))}px`);
	preview.setAttribute("data-side", fitsBelow ? "below" : "above");
}

const nearTheEnd = 40;

function keepEndClearOf(messageBox: PageElement): void {
	const chat = messageBox.closest?.(".chat") ?? null;
	const scroll = chat?.querySelector(".scroll") ?? null;
	const box = messageBox.getBoundingClientRect?.();
	if (chat === null || scroll === null || box === undefined) {
		return;
	}
	const toEnd = (): number => (scroll.scrollHeight ?? 0) - (scroll.clientHeight ?? 0) - (scroll.scrollTop ?? 0);
	const before = toEnd();
	chat.setAttribute("style", `--box-height: ${String(box.height)}px`);
	if (before <= nearTheEnd) {
		scroll.scrollTop = (scroll.scrollTop ?? 0) + toEnd() - before;
	}
}

declare const ResizeObserver: (new (resized: () => void) => { observe: (target: PageElement) => void }) | undefined;

const watched = new WeakSet<object>();

function followMessageBox(root: PageRoot): void {
	const messageBox = root.querySelector(".composer");
	if (messageBox === null) {
		return;
	}
	keepEndClearOf(messageBox);
	if (watched.has(messageBox)) {
		return;
	}
	watched.add(messageBox);
	if (typeof ResizeObserver !== "undefined") {
		new ResizeObserver(() => {
			keepEndClearOf(messageBox);
		}).observe(messageBox);
	}
}

function slideFrom(top: number, root: PageRoot): void {
	const box = root.querySelector(".composer .box");
	const now = box?.getBoundingClientRect?.().top ?? top;
	if (root.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true) {
		box?.animate?.([{ translate: `0 ${String(top - now)}px` }, { translate: "0 0" }], { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
	}
}

export function keyName(event: PageEvent): string | undefined {
	if (event.key === undefined || event.isComposing === true) {
		return undefined;
	}
	if (event.key === "Tab" && event.shiftKey === true) {
		return "Shift+Tab";
	}
	if (event.key === "Enter" && (event.metaKey === true || event.ctrlKey === true)) {
		return "Meta+Enter";
	}
	return event.shiftKey === true && (event.key === "Enter" || event.key === "Tab") ? undefined : event.key;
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

const drawnAs = new WeakMap<object, Node | string>();
const formOf = new WeakMap<object, Around>();
const listening = new WeakMap<object, Set<string>>();
const entered = new WeakMap<object, string>();

interface Patching {
	page: PageDocument;
	dispatch: Dispatch;
	cleared: string | undefined;
	grown: PageElement[];
	fresh: PageElement[];
}

function nodeOf(made: PageElement): Node | undefined {
	const found = drawnAs.get(made);
	return typeof found === "string" ? undefined : found;
}

function fieldValue(node: Node): string | undefined {
	if (node.tag === "textarea") {
		return node.children.filter((child): child is string => typeof child === "string").join("");
	}
	return node.tag === "input" ? node.attrs["value"] : undefined;
}

function listen(made: PageElement, type: Parameters<PageElement["addEventListener"]>[0], run: (node: Node, event: PageEvent) => void): void {
	const types = listening.get(made) ?? new Set<string>();
	listening.set(made, types);
	if (types.has(type)) {
		return;
	}
	types.add(type);
	made.addEventListener(type, (event) => {
		const node = nodeOf(made);
		if (node !== undefined) {
			run(node, event);
		}
	});
}

function wire(made: PageElement, node: Node, dispatch: Dispatch): void {
	const form = (): Around => formOf.get(made) ?? { submit: () => undefined, drag: { current: undefined } };
	if (node.click !== undefined || node.clickAt !== undefined) {
		listen(made, "click", (now, event) => {
			const endsDoubleClick = now.attrs["data-one-click"] === "true" && (event.detail ?? 0) > 1;
			if (now.click !== undefined && !endsDoubleClick && (now.attrs["data-self-click"] !== "true" || event.target === made)) {
				dispatch(now.click);
			}
			if (now.clickAt !== undefined) {
				const box = made.getBoundingClientRect?.();
				dispatch(now.clickAt({ x: box?.left ?? 0, y: box?.bottom ?? 0 }));
			}
		});
	}
	if (node.menu !== undefined) {
		listen(made, "contextmenu", (now, event) => {
			if (now.menu !== undefined) {
				event.preventDefault();
				dispatch(now.menu({ x: event.clientX ?? 0, y: event.clientY ?? 0 }));
			}
		});
	}
	if (node.drag !== undefined) {
		listen(made, "dragstart", (now, event) => {
			form().drag.current = now.drag;
			if (now.drag !== undefined && event.dataTransfer !== undefined && event.dataTransfer !== null) {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", "chat");
			}
		});
		listen(made, "dragend", () => {
			form().drag.current = undefined;
		});
	}
	if (node.drops !== undefined) {
		listen(made, "dragover", (now, event) => {
			const held = form().drag.current;
			if (held !== undefined && now.drops?.(held) !== undefined) {
				event.preventDefault();
				made.setAttribute("data-drop", "over");
			}
		});
		listen(made, "dragleave", () => {
			made.setAttribute("data-drop", "off");
		});
		listen(made, "drop", (now, event) => {
			const held = form().drag.current;
			const dropped = held === undefined ? undefined : now.drops?.(held);
			form().drag.current = undefined;
			made.setAttribute("data-drop", "off");
			if (dropped !== undefined) {
				event.preventDefault();
				dispatch(dropped);
			}
		});
	}
	if (node.submit !== undefined) {
		listen(made, "submit", (now, event) => {
			event.preventDefault();
			if (now.submit !== undefined) {
				dispatch(now.submit(Object.fromEntries(typedFields(made))));
			}
		});
	}
	if (node.input !== undefined || node.attrs["data-grow"] === "true") {
		listen(made, "input", (now) => {
			if (now.input !== undefined) {
				dispatch(now.input(made.value ?? ""));
			}
			if (now.attrs["data-grow"] === "true") {
				grow(made);
			}
		});
	}
	if (node.edge === true) {
		dragEdge(made, dispatch);
	}
	if (node.keys !== undefined) {
		listen(made, "keydown", (now, event) => {
			const name = keyName(event);
			const keys = now.keys;
			const key = name === undefined || keys === undefined ? undefined : (keys[name] ?? (name === "Meta+Enter" ? keys["Enter"] : undefined));
			if (key !== undefined) {
				pressed(made, key, event, dispatch, () => {
					form().submit();
				}, () => {
					if (now.input !== undefined) {
						dispatch(now.input(made.value ?? ""));
					}
				});
			}
		});
	}
}

const arrowStep = 10;

function dragEdge(made: PageElement, dispatch: Dispatch): void {
	const shown = (): number => made.closest?.(".app")?.querySelector(".sidebar")?.getBoundingClientRect?.().width ?? 0;
	const start = (x: number): { x: number; chosen: number; width: number; moved: boolean } => ({ x, chosen: Number(made.getAttribute("aria-valuenow")), width: shown(), moved: false });
	let held: ReturnType<typeof start> | undefined;
	const move = (from: ReturnType<typeof start>, x: number): void => {
		from.moved = true;
		dispatch({ kind: "resize", width: from.width + x - from.x });
	};
	const letGo = (from: ReturnType<typeof start>): void => {
		const width = shown();
		if (width > 0) {
			dispatch({ kind: "resize", width: width === from.width ? from.chosen : width });
		}
		dispatch({ kind: "resized" });
	};
	listen(made, "pointerdown", (_, event) => {
		event.preventDefault();
		made.setPointerCapture?.(event.pointerId ?? 0);
		held = start(event.clientX ?? 0);
	});
	listen(made, "pointermove", (_, event) => {
		if (held !== undefined) {
			move(held, event.clientX ?? 0);
		}
	});
	listen(made, "lostpointercapture", () => {
		if (held?.moved === true) {
			letGo(held);
		}
		held = undefined;
	});
	listen(made, "keydown", (_, event) => {
		if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
			event.preventDefault();
			const from = start(0);
			move(from, event.key === "ArrowRight" ? arrowStep : -arrowStep);
			letGo(from);
		}
	});
}

function formFor(made: PageElement, node: Node, form: Around): Around {
	return node.submit === undefined ? form : { ...form, submit: () => made.requestSubmit?.() };
}

function create(node: Node, at: Patching, form: Around): PageElement {
	const made = svgTags.has(node.tag) && at.page.createElementNS !== undefined ? at.page.createElementNS(svgSpace, node.tag) : at.page.createElement(node.tag);
	for (const [name, value] of Object.entries(node.attrs)) {
		made.setAttribute(name, value);
	}
	drawnAs.set(made, node);
	formOf.set(made, form);
	wire(made, node, at.dispatch);
	const own = formFor(made, node, form);
	for (const child of node.children) {
		made.append(typeof child === "string" ? text(child, at) : create(child, at, own));
	}
	if (node.attrs["data-grow"] === "true") {
		at.fresh.push(made);
	}
	return made;
}

function text(words: string, at: Patching): PageText {
	const made = at.page.createTextNode(words);
	drawnAs.set(made, words);
	return made;
}

function sameKind(live: PageChild, next: Node | string): boolean {
	const was = drawnAs.get(live);
	if (was === undefined) {
		return false;
	}
	if (typeof was === "string" || typeof next === "string") {
		return typeof was === "string" && typeof next === "string";
	}
	const enterWas = was.attrs["data-enter"];
	const enterNow = next.attrs["data-enter"];
	const reEnters = enterWas !== undefined && enterNow !== undefined && enterWas !== enterNow;
	return was.tag === next.tag && was.key === next.key && was.attrs["name"] === next.attrs["name"] && !reEnters;
}

function patchChildren(parent: PageElement, next: (Node | string)[], at: Patching, form: Around): void {
	const live = Array.from(parent.childNodes);
	const keyed = new Map<string, PageChild>();
	const loose: (PageChild | undefined)[] = [];
	for (const each of live) {
		const was = drawnAs.get(each);
		const key = was === undefined || typeof was === "string" ? undefined : was.key;
		if (key === undefined) {
			loose.push(each);
		} else {
			keyed.set(key, each);
		}
	}
	let cursor = 0;
	const placed = next.map((child): PageChild => {
		const key = typeof child === "string" ? undefined : child.key;
		let reuse: PageChild | undefined;
		if (key !== undefined) {
			const found = keyed.get(key);
			if (found !== undefined && sameKind(found, child)) {
				reuse = found;
				keyed.delete(key);
			}
		} else {
			for (let look = cursor; look < loose.length; look++) {
				const candidate = loose[look];
				if (candidate !== undefined && sameKind(candidate, child)) {
					reuse = candidate;
					loose[look] = undefined;
					cursor = look + 1;
					break;
				}
			}
		}
		if (typeof child === "string") {
			if (reuse === undefined) {
				return text(child, at);
			}
			if (drawnAs.get(reuse) !== child) {
				(reuse as PageText).data = child;
				drawnAs.set(reuse, child);
			}
			return reuse;
		}
		if (reuse === undefined) {
			return create(child, at, form);
		}
		patch(reuse as PageElement, child, at, form);
		return reuse;
	});
	const kept = new Set(placed);
	for (const each of live) {
		if (!kept.has(each)) {
			parent.removeChild(each);
		}
	}
	placed.forEach((child, index) => {
		const there = parent.childNodes[index] ?? null;
		if (there !== child) {
			parent.insertBefore(child, there);
		}
	});
}

function patch(made: PageElement, next: Node, at: Patching, form: Around): void {
	const was = nodeOf(made);
	if (was === next) {
		return;
	}
	const before = was?.attrs ?? {};
	for (const [name, value] of Object.entries(next.attrs)) {
		if (before[name] !== value) {
			made.setAttribute(name, value);
		}
	}
	for (const name of Object.keys(before)) {
		if (!(name in next.attrs)) {
			made.removeAttribute(name);
			if (name === "data-enter") {
				entered.delete(made);
			}
		}
	}
	drawnAs.set(made, next);
	formOf.set(made, form);
	wire(made, next, at.dispatch);
	if (next.tag === "textarea" || next.tag === "input") {
		const name = next.attrs["name"];
		if (name !== undefined && name === at.cleared) {
			made.value = fieldValue(next) ?? "";
			at.grown.push(made);
		}
		if (next.tag === "textarea") {
			return;
		}
	}
	patchChildren(made, next.children, at, formFor(made, next, form));
}

function startEntrances(root: PageRoot, quiet: boolean): void {
	for (const each of root.querySelectorAll("[data-enter]")) {
		const key = each.getAttribute("data-enter") ?? "";
		if (entered.get(each) === key) {
			continue;
		}
		entered.set(each, key);
		const delay = Number(each.getAttribute("data-enter-delay") ?? "0");
		if (each.style !== undefined) {
			each.style.animationDelay = `${String(quiet ? delay - settled : delay)}ms`;
		}
	}
}

function openOver(now: Workspace): string[] {
	return (["palette", "menu", "modes", "adding", "renaming", "making"] as const).filter((each) => now[each] !== undefined && now[each] !== false);
}

function inside(place: PageElement | null, selector: string): boolean {
	return (place?.closest?.(selector) ?? null) !== null;
}

function opensPage(before: Workspace, now: Workspace): boolean {
	return now.reading !== undefined && now.reading !== before.reading;
}

function changesChatOrClass(message: Message | undefined): boolean {
	return ["rename-start", "rename", "renamed-class", "remove", "move-chat", "moved"].includes(message?.kind ?? "");
}

function closesPanel(before: Workspace, now: Workspace): boolean {
	return (before.reading !== undefined && now.reading === undefined) || (before.viewing !== undefined && now.viewing === undefined);
}

function draw(root: PageRoot, now: Workspace, dispatch: Dispatch, message: Message | undefined, drag: Around["drag"], pageOpened: boolean): void {
	const at: Patching = { page: root.ownerDocument, dispatch, cleared: message === undefined ? undefined : clearedBy(message), grown: [], fresh: [] };
	const mapDrawn = root.querySelector(".topic-row") !== null;
	patchChildren(root, [view(now)], at, { submit: () => undefined, drag });
	for (const field of at.grown) {
		grow(field);
	}
	for (const field of at.fresh) {
		const end = field.value?.length ?? 0;
		field.setSelectionRange?.(end, end, "none");
		grow(field);
	}
	followMessageBox(root);
	startEntrances(root, message?.kind === "command");
	if (!mapDrawn || message?.kind === "topic") {
		root.querySelector(".topic-row[aria-current]")?.scrollIntoView({ block: message?.kind === "sits" ? "center" : "nearest" });
	}
	const focusQuestion = (): void => {
		root.querySelector('[name="question"]')?.focus({ preventScroll: true });
	};
	const autofocused = (): PageElement | null => root.querySelector(".palette [data-autofocus], .popup [data-autofocus]") ?? root.querySelector("[data-autofocus]");
	const focusPanel = (): void => {
		root.querySelector(".back")?.focus({ preventScroll: true });
	};
	const focusWhatOpened = (returning: boolean): void => {
		const target = autofocused() ?? (returning ? root.querySelector("[data-return]") : null);
		if (target === null) {
			focusQuestion();
		} else {
			target.focus({ preventScroll: true });
		}
	};
	switch (message?.kind) {
		case "open":
		case "showPage":
		case "openPage":
			root.querySelector('.cite[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
			focusPanel();
			return;
		case "open-file":
			if (!inside(root.ownerDocument.activeElement, ".source-panel")) {
				focusPanel();
			}
			return;
		case "source":
			root.querySelector(".row.marked")?.scrollIntoView({ block: "center" });
			return;
		case "search":
		case "making":
		case "menu":
		case "menu-move":
			autofocused()?.focus({ preventScroll: true });
			return;
		case "adding":
			root.querySelector(".plus .files .menu-item")?.focus({ preventScroll: true });
			return;
		case "rename-start": {
			const field = root.querySelector('[name="rename"]');
			field?.focus({ preventScroll: true });
			field?.setSelectionRange?.(0, field.value?.length ?? 0, "none");
			return;
		}
		case "command": {
			const opens = message.command === "search" || message.command === "new-class" || message.command === "back";
			if (opens) {
				focusWhatOpened(message.command === "back");
			} else {
				focusQuestion();
			}
			return;
		}
		case "guideHow":
			root.querySelector('[name="answer"]')?.focus({ preventScroll: true });
			return;
		case "guided":
		case "stopGuide":
		case "explain": {
			const page = root.ownerDocument;
			const nowhere = page.activeElement === null || page.activeElement === page.body;
			const textSelected = page.getSelection?.()?.isCollapsed === false;
			if (nowhere && !textSelected) {
				(root.querySelector('.guide-free [name="answer"]') ?? root.querySelector('[name="question"]'))?.focus({ preventScroll: true });
			}
			return;
		}
		case "workOut":
			root.querySelector(`[name="answer-${String(message.reply)}"]`)?.focus({ preventScroll: true });
			return;
		case "typed":
		case "move":
			root.querySelector('#palette-results [aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
			return;
		case "choose":
			if (pageOpened) {
				focusPanel();
			} else {
				focusWhatOpened(false);
			}
			return;
		case "listen":
		case "unlisten":
		case "fresh":
		case "pick":
		case "send":
		case "chat":
		case "mode":
		case "tab":
			focusQuestion();
			return;
		case "kept":
			focusQuestion();
			root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: "end" });
			return;
		case "review": {
			if (["started", "graded", "next", "begin"].includes(message.message.kind)) {
				autofocused()?.focus({ preventScroll: true });
			}
			return;
		}
		case "shown":
			if (message.className === now.chosen) {
				root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: now.failedAsk?.leftByQuit !== undefined ? "end" : "nearest" });
			}
			return;
		case "back": {
			const returnTo = root.querySelector("[data-return]");
			(returnTo ?? autofocused())?.focus({ preventScroll: true });
			returnTo?.scrollIntoView({ block: "center" });
			return;
		}
		default:
			return;
	}
}

function followQuestion(root: PageRoot, before: Workspace, now: Workspace): void {
	const question = now.asking ?? before.asking;
	const sentOrAnswered = (now.asking === undefined) !== (before.asking === undefined);
	if (!sentOrAnswered || question === undefined || question.className !== now.chosen) {
		return;
	}
	const answered = now.asking === undefined;
	const guiding = question.guide === true;
	const last = root.querySelector(".replies > li:last-child");
	last?.scrollIntoView({ block: answered && !guiding ? "nearest" : "end" });
	const questionStarts = last?.getBoundingClientRect?.().top ?? 0;
	const chatStarts = root.querySelector(".chat > .scroll")?.getBoundingClientRect?.().top ?? 0;
	if (answered && !guiding && questionStarts < chatStarts - 1) {
		last?.querySelector(".answer")?.scrollIntoView({ block: "nearest" });
	}
	if (answered && guiding && now.guides[question.className]?.failed === undefined) {
		root.querySelector(".guide-panel")?.scrollIntoView({ block: "nearest" });
	}
}

export function mount(root: PageRoot, send: Send, clock: Clock = {}, drops?: Drops, start: Workspace = opening): Dispatch {
	let now = start;
	let drawn = start;
	const drag: Around["drag"] = { current: undefined };
	let spokenOver = "";
	let owed: PageElement | undefined;
	let cameFrom: PageElement | null = null;
	let panelFrom: PageElement | null = null;
	const questionField = (): PageElement | null => root.querySelector('[name="question"]');
	const redraw = (dispatch: Dispatch, message: Message | undefined): void => {
		const before = drawn;
		drawn = now;
		const slides = message !== undefined && message.kind !== "command" && (before.reading !== undefined) !== (now.reading !== undefined);
		const page = root.ownerDocument;
		const cursor = (): PageElement | null => (page.activeElement === page.body ? null : page.activeElement);
		const at = cursor();
		if (at === null ? openOver(before).length === 0 : !inside(at, ".palette, .popup, .menu, .make")) {
			cameFrom = at;
		}
		const closes = openOver(before).some((each) => !openOver(now).includes(each));
		const returnTo = closes ? cameFrom : panelFrom;
		const returns = closes || closesPanel(before, now);
		const paint = (): void => {
			if (message?.kind === "guided" && questionField() !== null) {
				owed = undefined;
			}
			const held = page.activeElement;
			const hadBox = questionField() !== null;
			const middle = root.querySelector(".begin .box")?.getBoundingClientRect?.().top;
			draw(root, now, dispatch, message, drag, opensPage(before, now));
			if (inside(cursor(), ".source-panel") && !inside(cameFrom, ".source-panel")) {
				panelFrom = cameFrom;
			}
			if (returns && cursor() === null && !changesChatOrClass(message)) {
				(message?.kind === "made" ? root.querySelector(".empty h2") : returnTo)?.focus({ preventScroll: true });
				if (cursor() === null) {
					questionField()?.focus({ preventScroll: true });
				}
			}
			const boxCame = !hadBox && questionField() !== null && before.tab === now.tab && before.chosen === now.chosen;
			if (boxCame && (cursor() === null || inside(cursor(), ".main")) && page.getSelection?.()?.isCollapsed !== false) {
				questionField()?.focus({ preventScroll: true });
			}
			if (middle !== undefined && before.asking === undefined && now.asking !== undefined) {
				slideFrom(middle, root);
			}
			if (owed?.getAttribute("disabled") === null) {
				const back = owed;
				owed = undefined;
				back.focus({ preventScroll: true });
			} else if (held !== null && held === page.activeElement && held.getAttribute("disabled") !== null) {
				owed = held;
			}
			followQuestion(root, before, now);
		};
		if (slides && page.startViewTransition !== undefined) {
			page.startViewTransition(paint);
		} else {
			paint();
		}
	};
	let kept = JSON.stringify(unanswered(now));
	const keepUnanswered = (dispatch: Dispatch): void => {
		const question = unanswered(now);
		const words = JSON.stringify(question);
		if (words !== kept) {
			kept = words;
			send([{ call: "keepQuestion", question }], dispatch);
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
		if (message.kind === "resize") {
			now = update(now, message).workspace;
			root.querySelector(".app")?.setAttribute("style", frameStyle(now.frame));
			root.querySelector(".drag-edge")?.setAttribute("aria-valuenow", String(now.frame.sidebar));
			return;
		}
		const step = update(now, message);
		if (pageShowsAlready(now, message, step.workspace)) {
			now = step.workspace;
			keepUnanswered(dispatch);
			return;
		}
		const requests = step.requests ?? [];
		if (step.workspace !== now) {
			const previous = now;
			now = step.workspace;
			const dictationEnded = hearing(previous) && now.voice?.phase !== previous.voice?.phase;
			redraw(dispatch, message);
			const shown = dictationEnded && questionField()?.value !== previous.draft ? questionField()?.value : undefined;
			if (shown !== undefined) {
				now = { ...now, draft: shown };
			}
			const field = questionField();
			if (field?.value === previous.draft && now.draft !== previous.draft) {
				field.value = now.draft;
				spokenOver = spacedForSpeech(now.draft);
				grow(field);
				if (message.kind === "asked" || message.kind === "guided") {
					root.querySelector(".replies > li:last-child .answer")?.scrollIntoView({ block: "nearest" });
				}
			}
			const nameBox = root.querySelector('[name="name"]');
			const end = nameBox?.value?.length ?? 0;
			if (message.kind === "make" || (previous.refusedName !== undefined && now.refusedName === undefined)) {
				nameBox?.setSelectionRange?.(0, end, "none");
			} else if (message.kind === "made" && now.namesSent.length === 0 && nameBox?.selectionStart === 0 && nameBox.selectionEnd === end) {
				nameBox.setSelectionRange?.(end, end, "none");
			}
		}
		if (message.kind === "copied" && message.ok) {
			later(clock, copiedFor, () => {
				dispatch({ kind: "uncopy" });
			});
		}
		keepUnanswered(dispatch);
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
	draw(root, now, dispatch, undefined, drag, false);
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
	root.addEventListener("pointerdown", (event) => {
		if (!inside(event.target as PageElement | null, ".mode, .plus")) {
			dispatch({ kind: "modes", open: false });
			dispatch({ kind: "adding", open: undefined });
		}
	});
	root.addEventListener("pointerover", (event) => {
		placePreview(event.target);
	});
	root.addEventListener("focusin", (event) => {
		owed = undefined;
		placePreview(event.target);
	});
	send([{ call: "listClasses" }, { call: "status" }, { call: "look" }], dispatch);
	return dispatch;
}
