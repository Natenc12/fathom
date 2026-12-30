import type { Edge } from "./frame.ts";
import { mathTags } from "./formula.ts";
import { halfTyped } from "./review.ts";
import { frameStyle, view } from "./view.ts";
import type { Dragged, Key, Node } from "./view.ts";
import { cameBack, questionReturned, renameWaits, saysToWait, boxOf, nextGoes, sameBox, goesFirst, guideHere, hearing, listeningNow, openBeside, opening, shutting, sidebarShown, talkOf, update, wantsWords, withoutEnding, heldByAttention, earlierFiles, noticesOf, offeredLast, nothingSaid, paletteSelected, whyNotAsked, signingIn, withWords, draftsToKeep, addedStillComing, lastWordsDue, questionsToKeep } from "./workspace.ts";
import type { Message, Request, Workspace, Target } from "./workspace.ts";
import { bigFilesLast } from "./words.ts";

interface PageEvent {
	readonly target?: unknown;
	readonly key?: string;
	readonly detail?: number;
	readonly timeStamp?: number;
	readonly shiftKey?: boolean;
	readonly metaKey?: boolean;
	readonly ctrlKey?: boolean;
	readonly altKey?: boolean;
	readonly repeat?: boolean;
	readonly isComposing?: boolean;
	readonly inputType?: string;
	readonly clientX?: number;
	readonly clientY?: number;
	readonly pointerId?: number;
	readonly defaultPrevented?: boolean;
	readonly relatedTarget?: unknown;
	readonly dataTransfer?: Transfer | null;
	preventDefault: () => void;
	stopPropagation?: () => void;
}

interface Transfer {
	readonly types: readonly string[];
	readonly files: ArrayLike<unknown>;
	dropEffect: string;
	effectAllowed: string;
	setData: (format: string, data: string) => void;
}

export interface Drops {
	pathsOf: (files: readonly unknown[]) => string[];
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
	readonly offsetTop?: number;
	clientLeft?: number;
	value?: string;
	style?: { animationDelay: string; height: string };
	readonly selectionStart?: number | null;
	readonly selectionEnd?: number | null;
	setSelectionRange?: (start: number, end: number, direction: Direction) => void;
	setAttribute: (name: string, value: string) => void;
	getAttribute: (name: string) => string | null;
	addEventListener: (
		type: "click" | "submit" | "keydown" | "beforeinput" | "input" | "mousedown" | "pointerdown" | "pointermove" | "lostpointercapture" | "pointerover" | "pointerout" | "focusin" | "focusout" | "contextmenu" | "dragstart" | "dragend" | "dragover" | "dragleave" | "drop" | "dragenter" | "scroll",
		listener: (event: PageEvent) => void,
		capture?: boolean,
	) => void;
	closest?: (selector: string) => PageElement | null;
	getBoundingClientRect?: () => Rect;
	computedStyleMap?: () => { get: (property: string) => { toString: () => string } | undefined };
	setPointerCapture?: (pointerId: number) => void;
	getAnimations?: (options?: { subtree: boolean }) => { readonly finished: Promise<unknown> }[];
	append: (...children: (PageElement | PageText)[]) => void;
	readonly childNodes: ArrayLike<PageChild>;
	insertBefore: (child: PageChild, before: PageChild | null) => unknown;
	removeChild: (child: PageChild) => unknown;
	removeAttribute: (name: string) => void;
	querySelector: (selector: string) => PageElement | null;
	querySelectorAll: (selector: string) => Iterable<PageElement>;
	readonly isConnected?: boolean;
	matches?: (selector: string) => boolean;
	focus: (options: { preventScroll: boolean }) => void;
	blur?: () => void;
	scrollIntoView: (options: { block: "nearest" | "center" | "start" | "end" }) => void;
	requestSubmit?: () => void;
	animate?: (frames: { translate: string }[], timing: { duration: number; easing: string }) => unknown;
}

interface PageQuery {
	readonly matches: boolean;
	addEventListener: (type: "change", listener: (event: { readonly matches: boolean }) => void) => void;
}

interface PageDocument {
	readonly activeElement: PageElement | null;
	readonly body?: PageElement | null;
	readonly defaultView?: { matchMedia?: (query: string) => PageQuery; requestAnimationFrame?: (run: () => void) => unknown; innerHeight?: number; getComputedStyle?: (element: PageElement) => { top: string; bottom: string } } | null;
	createElement: (tag: string) => PageElement;
	createElementNS?: (space: string, tag: string) => PageElement;
	createTextNode: (text: string) => PageText;
	execCommand?: (command: "undo") => boolean;
	addEventListener?: (type: "keydown" | "wheel" | "pointerdown", listener: (event: PageEvent) => void) => void;
	getSelection?: () => { readonly isCollapsed: boolean } | null;
}

export interface PageRoot extends PageElement {
	readonly ownerDocument: PageDocument;
}

export type Send = (requests: Request[], reply: (message: Message) => void) => void;

type Dispatch = (message: Message) => void;

export interface Clock {
	later?: (ms: number, run: () => void) => void;
	now?: () => number;
}

const copiedFor = 1600;
const typingPause = 700;
const namePause = 3000;

function later(clock: Clock, ms: number, run: () => void): void {
	if (clock.later === undefined) {
		setTimeout(run, ms);
	} else {
		clock.later(ms, run);
	}
}

const svgTags = new Set(["svg", "g", "path", "circle", "rect", "line"]);
const svgSpace = "http://www.w3.org/2000/svg";
const mathSpace = "http://www.w3.org/1998/Math/MathML";

const pageTurns = new Set(["stepPage", "goToPage", "open-file"]);
const reviewStarts = new Set(["begin", "next", "end"]);

function clearedBy(message: Message): string | undefined {
	if (message.kind === "review") {
		return reviewStarts.has(message.message.kind) ? "answer" : undefined;
	}
	if (pageTurns.has(message.kind)) {
		return "page";
	}
	return message.kind === "send" ? "question" : undefined;
}

function escEnds({ review: { session } }: Workspace): boolean {
	return session === undefined || !halfTyped(session);
}

function pageShowsAlready(now: Workspace, message: Message, next: Workspace): boolean {
	const typed = (message.kind === "draft" && !hearing(now) && next.next === now.next && next.leftByQuit === now.leftByQuit) || message.kind === "tried" || message.kind === "boxUsed" || (message.kind === "review" && message.message.kind === "typed" && escEnds(now) === escEnds(next));
	return typed && next.toast === now.toast && next.earlier === now.earlier;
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

const grownAt = new WeakMap<object, number | undefined>();

function grow(field: PageElement): void {
	if (field.style !== undefined && field.value === "") {
		field.style.height = "";
	} else if (field.style !== undefined && field.scrollHeight !== undefined) {
		field.style.height = "auto";
		field.style.height = `${String(Math.min(field.scrollHeight, 160))}px`;
	}
	grownAt.set(field, field.clientWidth);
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

function toEnd(scroll: PageElement): number {
	return (scroll.scrollHeight ?? 0) - (scroll.clientHeight ?? 0) - (scroll.scrollTop ?? 0);
}

function keepEndClearOf(messageBox: PageElement): void {
	const chat = messageBox.closest?.(".chat") ?? null;
	const scroll = chat?.querySelector(".scroll") ?? null;
	const box = messageBox.getBoundingClientRect?.();
	if (chat === null || scroll === null || box === undefined) {
		return;
	}
	const before = toEnd(scroll);
	chat.setAttribute("style", `--box-height: ${String(box.height)}px`);
	if (before <= nearTheEnd) {
		scroll.scrollTop = (scroll.scrollTop ?? 0) + toEnd(scroll) - before;
	}
}

declare const ResizeObserver: (new (resized: () => void) => { observe: (target: PageElement) => void }) | undefined;

function fitToWidth(chat: PageElement): void {
	const field = chat.querySelector('[name="question"]');
	if (field !== null && field.clientWidth !== grownAt.get(field)) {
		grow(field);
	}
}

const watched = new WeakSet<object>();

function whenResized(target: PageElement, resized: () => void): void {
	if (!watched.has(target) && typeof ResizeObserver !== "undefined") {
		watched.add(target);
		new ResizeObserver(resized).observe(target);
	}
}

function followMessageBox(root: PageRoot): void {
	const messageBox = root.querySelector(".composer");
	if (messageBox === null) {
		return;
	}
	keepEndClearOf(messageBox);
	whenResized(messageBox, () => {
		keepEndClearOf(messageBox);
	});
	const chat = messageBox.closest?.(".chat") ?? null;
	if (chat !== null) {
		fitToWidth(chat);
		whenResized(chat, () => {
			fitToWidth(chat);
		});
	}
}

function keepFocusClearOf(page: PageElement, offer: PageElement, cursor: PageElement | null): void {
	const height = `--offer-height: ${String(offer.getBoundingClientRect?.().height ?? 0)}px`;
	if (page.getAttribute("style") === height) {
		return;
	}
	page.setAttribute("style", height);
	const [over, under] = [offer.getBoundingClientRect?.(), cursor?.getBoundingClientRect?.()];
	if (cursor !== null && over !== undefined && under !== undefined && inside(cursor, ".shelf") && under.top < over.bottom && under.bottom > over.top) {
		cursor.scrollIntoView({ block: "nearest" });
	}
}

function followOffer(root: PageRoot): void {
	const offer = root.querySelector(".files-screen .earlier");
	const page = offer?.closest?.(".scroll") ?? null;
	if (offer === null || page === null) {
		root.querySelector(".files-screen .scroll")?.removeAttribute("style");
		return;
	}
	const keep = (): void => {
		keepFocusClearOf(page, offer, root.ownerDocument.activeElement);
	};
	keep();
	whenResized(offer, keep);
}

const roomKept = new WeakMap<object, { newest: number; all: number }>();

function roomFor(root: PageRoot): number {
	const list = root.querySelector(".toasts");
	const style = list === null ? undefined : root.ownerDocument.defaultView?.getComputedStyle?.(list);
	const [top, bottom] = [Number.parseFloat(style?.top ?? ""), Number.parseFloat(style?.bottom ?? "")];
	const free = (root.ownerDocument.defaultView?.innerHeight ?? 0) - top - bottom - 29;
	return Number.isNaN(free) ? Infinity : free;
}

function keepRoomForNotices(root: PageRoot): void {
	const notices = [...root.querySelectorAll(".toast")];
	const heights = notices.map((each) => each.getBoundingClientRect?.().height ?? 0);
	const newest = heights[0] ?? 0;
	const ends = heights.map((_, at) => heights.slice(0, at + 1).reduce((sum, each) => sum + each + 6, -6));
	const whole = Math.max(1, ends.filter((end) => end <= Math.min(162, roomFor(root))).length);
	const all = ends[whole - 1] ?? 0;
	for (const [at, each] of notices.entries()) {
		if (at === whole - 1) {
			each.setAttribute("data-highest", "true");
		} else {
			each.removeAttribute("data-highest");
		}
	}
	const kept = roomKept.get(root) ?? { newest: 0, all: 0 };
	const less = Math.max(kept.newest - newest, kept.all - all) + (newest === 0 ? 24 : 0);
	const wouldMove = (page: PageElement): boolean => (page.scrollTop ?? 0) > 0 && (page.scrollHeight ?? 0) - (page.clientHeight ?? 0) - (page.scrollTop ?? 0) < less;
	const stays = (kept.newest > newest || kept.all > all) && [...root.querySelectorAll(".scroll, .source-scroll, .topic-scroll")].some(wouldMove);
	const room = stays ? { newest: Math.max(kept.newest, newest), all: Math.max(kept.all, all) } : { newest, all };
	if (room.all === 0 && kept.all === 0) {
		return;
	}
	roomKept.set(root, room);
	root.setAttribute("style", `--newest-notice: ${String(newest)}px; --room-for-newest: ${String(room.newest)}px; --room-for-all: ${String(room.all)}px; --whole-notices: ${String(all)}px`);
}

function followNotices(root: PageRoot, now: Workspace): void {
	keepRoomForNotices(root);
	const list = root.querySelector(".toasts");
	if (list === null) {
		return;
	}
	if (heldByAttention(now) !== true) {
		list.scrollTop = 0;
	}
	for (const each of [list, ...list.querySelectorAll(".toast")]) {
		whenResized(each, () => {
			keepRoomForNotices(root);
		});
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

function typesWords(event: PageEvent): boolean {
	const plain = event.metaKey !== true && event.ctrlKey !== true && event.altKey !== true;
	return plain && event.repeat !== true && event.defaultPrevented !== true && /^\S$/u.test(keyName(event) ?? "");
}

function pressed(made: PageElement, key: Key, event: PageEvent, dispatch: Dispatch, submitForm: () => void, filled: () => void): void {
	const typed = made.value ?? "";
	if (key.whenEmpty === true && typed !== "") {
		return;
	}
	if (key.outsideFields === true && (event.shiftKey === true || event.metaKey === true || event.ctrlKey === true || event.altKey === true || inside(event.target as PageElement | null, "input, textarea"))) {
		return;
	}
	if (key.ignoresHeld === true && event.repeat === true) {
		event.preventDefault();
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
	if (key.leave === true) {
		event.preventDefault();
		for (const question of made.querySelectorAll('[id="review-question"]')) {
			rest(question);
		}
		return;
	}
	if (key.message !== undefined) {
		event.preventDefault();
		dispatch(key.message);
	}
}

function pageNumber(target: unknown): PageElement | null {
	return (target as Partial<PageElement> | null)?.closest?.('[name="page"]') ?? null;
}

function selectPageNumber(target: unknown): void {
	const field = pageNumber(target);
	field?.setSelectionRange?.(0, field.value?.length ?? 0, "none");
}

const drawnAs = new WeakMap<object, Node | string>();
const formOf = new WeakMap<object, Around>();
const listening = new WeakMap<object, Set<string>>();
const entered = new WeakMap<object, string>();
const slidingAway = new WeakSet<object>();
const pressedAfresh = new WeakSet<object>();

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
			if (now.attrs["data-one-click"] === "true" && (event.detail ?? 0) > 1 && !pressedAfresh.has(made)) {
				return;
			}
			if (now.click !== undefined && (now.attrs["data-self-click"] !== "true" || event.target === made)) {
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
	if (node.edge !== undefined) {
		dragEdge(made, node.edge, dispatch);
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
const sized = {
	sidebar: { element: ".sidebar", grows: 1 },
	panel: { element: ".source-panel, .topic-panel", grows: -1 },
} as const;

function dragEdge(made: PageElement, edge: Edge, dispatch: Dispatch): void {
	const { element, grows } = sized[edge];
	const shown = (): number => made.closest?.(".app")?.querySelector(element)?.getBoundingClientRect?.().width ?? 0;
	const start = (x: number): { x: number; chosen: number; width: number; moved: boolean } => ({ x, chosen: Number(made.getAttribute("aria-valuenow")), width: shown(), moved: false });
	let held: ReturnType<typeof start> | undefined;
	const move = (from: ReturnType<typeof start>, x: number): void => {
		from.moved = true;
		dispatch({ kind: "resize", edge, width: from.width + (x - from.x) * grows });
	};
	const letGo = (from: ReturnType<typeof start>): void => {
		const width = shown();
		const slides = made.closest?.(".app")?.getAnimations?.() ?? [];
		if (width > 0 && slides.length === 0) {
			dispatch({ kind: "resize", edge, width: width === from.width ? from.chosen : width });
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
	const space = svgTags.has(node.tag) ? svgSpace : mathTags.has(node.tag) ? mathSpace : undefined;
	const made = space !== undefined && at.page.createElementNS !== undefined ? at.page.createElementNS(space, node.tag) : at.page.createElement(node.tag);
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
	if (node.tag === "textarea" || node.tag === "input") {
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

const slides = (drawn: Node | string | undefined): boolean => typeof drawn === "object" && drawn.slidesAway === true;

function remove(parent: PageElement, child: PageChild, atOnce: boolean): void {
	const running = atOnce || !slides(drawnAs.get(child)) ? [] : (parent.getAnimations?.() ?? []);
	if (running.length === 0) {
		slidingAway.delete(child);
		parent.removeChild(child);
		return;
	}
	slidingAway.add(child);
	(child as PageElement).setAttribute("inert", "");
	void Promise.allSettled(running.map((each) => each.finished)).then(() => {
		if (slidingAway.has(child)) {
			remove(parent, child, true);
		}
	});
}

function patchChildren(parent: PageElement, next: (Node | string)[], at: Patching, form: Around): void {
	const before = Array.from(parent.childNodes);
	const live = before.filter((each) => !slidingAway.has(each));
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
	const takesItsPlace = next.some(slides);
	for (const each of before) {
		if (!kept.has(each)) {
			remove(parent, each, takesItsPlace);
		}
	}
	let passed = 0;
	placed.forEach((child, index) => {
		while (slidingAway.has(parent.childNodes[index + passed] ?? parent)) {
			passed += 1;
		}
		const there = parent.childNodes[index + passed] ?? null;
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
		const untouched = next.tag === "input" && before["value"] !== next.attrs["value"] && made.value === before["value"];
		if ((name !== undefined && name === at.cleared) || untouched) {
			made.value = fieldValue(next) ?? "";
			if (next.tag === "textarea") {
				at.grown.push(made);
			} else {
				made.setSelectionRange?.(0, made.value.length, "none");
			}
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
	return (now.reading !== undefined && now.reading !== before.reading) || (now.viewing !== undefined && now.viewing !== before.viewing);
}

function changesChatOrClass(message: Message | undefined): boolean {
	return ["rename-start", "rename", "renamed-class", "remove", "move-chat", "moved"].includes(message?.kind ?? "");
}

function closesPanel(before: Workspace, now: Workspace): boolean {
	return (before.reading !== undefined && now.reading === undefined) || (before.viewing !== undefined && now.viewing === undefined);
}

function rowsBeside(root: PageRoot, target: Target, cards: boolean): PageElement[] {
	const keyedAs = (selector: string, start: string, within: PageElement = root): PageElement[] => [...within.querySelectorAll(selector)].filter((each) => nodeOf(each)?.key?.startsWith(start) === true);
	switch (target.kind) {
		case "class":
			return cards ? keyedAs(".class-card", "card-") : keyedAs(".class", "class-");
		case "chat":
			return rowOf(root, { kind: "class", name: target.className }, false).flatMap((row) => keyedAs(".chat-item", "chat-", row));
		case "file":
			return keyedAs(".file-card", "file-");
	}
}

function rowAt(rows: PageElement[], target: Target): number {
	const name = target.kind === "class" ? target.name : target.kind === "chat" ? String(target.conversation) : target.id;
	return rows.findIndex((each) => nodeOf(each)?.key?.replace(/^[a-z]+-/, "") === name);
}

function rowOf(root: PageRoot, target: Target, cards: boolean): PageElement[] {
	const rows = rowsBeside(root, target, cards);
	const row = rows[rowAt(rows, target)];
	return row === undefined ? [] : [row];
}

function placesAfterRemoving(root: PageRoot, target: Target, cards: boolean): () => PageElement[] {
	const rows = rowsBeside(root, target, cards);
	const at = Math.max(rowAt(rows, target), 0);
	const nearest = [...rows.slice(at), ...rows.slice(0, at).reverse()];
	return () => [...nearest, ...ownerAndHeading(root, target)];
}

function ownerAndHeading(root: PageRoot, target: Target): PageElement[] {
	return [...(target.kind === "chat" ? rowOf(root, { kind: "class", name: target.className }, false) : []), ...root.querySelectorAll(".main h2")];
}

function placesAfter(root: PageRoot, before: Workspace, now: Workspace, message: Message | undefined, cards: boolean, opener: PageElement | null): (() => PageElement[]) | undefined {
	const rowOrOpener = (target: Target): PageElement[] => [...rowOf(root, target, cards), ...(opener === null ? [] : [opener])];
	const renamed = before.renaming?.target;
	if (renamed !== undefined && now.renaming === undefined && message?.kind !== "remove") {
		const target: Target = message?.kind === "renamed-class" && message.view.shown === "renamed" ? { kind: "class", name: message.view.name } : renamed;
		return () => rowOf(root, target, cards);
	}
	switch (message?.kind) {
		case "rename-start":
			return now.renaming === before.renaming ? () => rowOrOpener(message.target) : undefined;
		case "move-chat":
			return () => [...root.querySelectorAll('[name="rename"]'), ...rowOrOpener({ kind: "chat", className: message.className, conversation: message.conversation })];
		case "undo": {
			const pressed = noticesOf(before).find((each) => each.id === (message.id ?? before.toast?.id));
			const restored = before.pending.find((held) => held.id === pressed?.id)?.target;
			if (restored !== undefined) {
				return () => [...rowOf(root, restored, now.chosen === undefined), ...ownerAndHeading(root, restored)];
			}
			const undone = pressed?.undo;
			return undone?.kind === "unmove" ? () => rowOf(root, { kind: "chat", className: undone.to, conversation: undone.conversation }, false) : undefined;
		}
		case "moved": {
			const { view } = message;
			return view.shown === "moved" ? () => rowOf(root, { kind: "chat", className: view.className, conversation: view.conversation }, false) : undefined;
		}
		case "topic":
		case "sits":
			return () => [...root.querySelectorAll(".topic-row[aria-current]")];
		case "stopRefused":
			return () => [...root.querySelectorAll(".stop-writing")];
		case "review":
			return message.message.kind === "end" ? () => (before.review.session?.phase === "starting" ? [`[data-review="${before.review.session.topic?.scope.documentId ?? ""}"]`, ".rv-text .big-button", ".rv-head h2"] : [".rv-head h2"]).flatMap((place) => [...root.querySelectorAll(place)]) : undefined;
		default:
			return undefined;
	}
}

function standsMeanwhile(root: PageRoot, message: Message | undefined): PageElement | null {
	switch (message?.kind) {
		case "check":
			return root.querySelector(`[name="answer-${String(message.reply)}"]`);
		case "add":
			return root.querySelector(".empty h2[tabindex]");
		case "review":
			return message.message.kind === "answer" ? root.querySelector('.q-card [name="answer"]') : root.querySelector(".review-session .waiting");
		default:
			return null;
	}
}

function placesOn(root: PageRoot, now: Workspace): PageElement[] {
	const inSession = now.tab === "review" && now.review.session?.className === now.chosen;
	return [...root.querySelectorAll('[name="question"]'), ...root.querySelectorAll(inSession ? ".review-session [data-autofocus]" : ".main h2"), ...root.querySelectorAll('.review-session :is([name="answer"], .waiting)')];
}

function opensView(now: Workspace, message: Message | undefined): boolean {
	return message?.kind === "command" && openOver(now).length === 0 && (message.command === "home" || (message.command.startsWith("tab-") && now.chosen !== undefined));
}

function turnChatPage(root: PageRoot, event: PageEvent): void {
	const box = event.target as PageElement | null;
	const by = { PageUp: -1, PageDown: 1 }[keyName(event) ?? ""];
	const page = root.querySelector(".chat > .scroll");
	if (by === undefined || event.shiftKey === true || event.altKey === true || event.metaKey === true || event.ctrlKey === true || page === null || box?.getAttribute("name") !== "question" || (box.scrollHeight ?? 0) > (box.clientHeight ?? 0)) {
		return;
	}
	event.preventDefault();
	const shown = (root.querySelector(".composer .box")?.getBoundingClientRect?.().top ?? 0) - (page.getBoundingClientRect?.().top ?? 0);
	page.scrollTop = (page.scrollTop ?? 0) + by * shown * ofAPage;
}

function neighbours(places: PageElement[], from: PageElement | null): PageElement[] {
	const at = places.findIndex((each) => each === from);
	return at === -1 ? [] : [...places.slice(at + 1), ...places.slice(0, at).reverse()];
}

function placesAfterRow(root: PageRoot, held: PageElement | null): () => PageElement[] {
	const others = neighbours([...root.querySelectorAll(".off-list")], held);
	return () => [...others, ...root.querySelectorAll(".files-title h2")];
}

function placesAfterEarlier(root: PageRoot, now: Workspace, message: Message | undefined, held: PageElement | null, cards: boolean): () => PageElement[] {
	if (message?.kind === "keep-earlier") {
		return () => placesOn(root, now);
	}
	if (message?.kind !== "remove") {
		const file = held?.getAttribute("data-deletes") ?? "";
		return () => [...root.querySelectorAll(`[data-deletes="${file}"]`), ...root.querySelectorAll("#earlier-words"), ...placesOn(root, now)];
	}
	const rows = neighbours([...root.querySelectorAll(".delete-earlier")], held);
	const beyond = now.tab === "files" ? placesAfterRemoving(root, message.target, cards) : () => placesOn(root, now);
	return () => [...rows, ...root.querySelectorAll(".delete-earlier"), ...beyond()];
}

function offered(now: Workspace): string {
	return now.chosen === undefined ? "" : earlierFiles(now, now.chosen).map(({ earlier }) => earlier.id).join();
}

function rest(place: PageElement): void {
	const spot = place.querySelector(".class-row") ?? place;
	if (!["button", "input", "textarea"].includes(nodeOf(spot)?.tag ?? "")) {
		spot.setAttribute("tabindex", "-1");
	}
	spot.focus({ preventScroll: true });
	if (spot.matches?.(":focus-visible") === true) {
		spot.scrollIntoView({ block: "nearest" });
	}
}

function reviewArea(root: PageRoot): { page: PageElement | null; top: number; bottom: number } {
	const page = root.querySelector(".review-screen .scroll");
	const area = page?.getBoundingClientRect?.();
	const padding = Number.parseFloat(page?.computedStyleMap?.().get("scroll-padding-bottom")?.toString() ?? "");
	return { page, top: area?.top ?? 0, bottom: (area?.bottom ?? 0) - (Number.isNaN(padding) ? 0 : padding) };
}

function restInReview(root: PageRoot, place: PageElement): void {
	const { top, bottom } = reviewArea(root);
	const result = root.querySelector(".feedback");
	const starts = result ?? root.querySelector(".q-card .trouble") ?? root.querySelector("#review-question");
	place.focus({ preventScroll: true });
	place.scrollIntoView({ block: "nearest" });
	starts?.scrollIntoView({ block: "nearest" });
	const [from, to] = [result?.getBoundingClientRect?.().top, place.getBoundingClientRect?.().bottom];
	if (result !== null && from !== undefined && to !== undefined && (from < top - 1 || to > bottom + 1)) {
		rest(result);
		result.scrollIntoView({ block: "start" });
	}
}

function resultShown(now: Workspace): string | undefined {
	const { session } = now.review;
	const covered = openOver(now).length > 0 || (now.tight && openBeside(now) !== undefined);
	return now.tab === "review" && session?.className === now.chosen && session?.phase === "graded" && !covered ? `${String(session.ticket)}-${String(session.at)}` : undefined;
}

function keepResult(root: PageRoot): (before: Workspace) => (now: Workspace, held: PageElement | null) => void {
	let seen: { result: string; cursor: number; top: number; height: number | undefined } | undefined;
	const places = (): PageElement[] => [...root.querySelectorAll(".review-session :is(button, textarea, .feedback)")];
	const see = (result: string, cursor: PageElement | null): void => {
		const { page } = reviewArea(root);
		const at = places().findIndex((each) => each === cursor);
		seen = { result, cursor: at === -1 && seen?.result === result ? seen.cursor : at, top: page?.scrollTop ?? 0, height: page?.clientHeight };
	};
	return (before) => {
		const was = resultShown(before);
		if (was !== undefined && (seen?.result === was || inside(root.ownerDocument.activeElement, ".review-session"))) {
			see(was, root.ownerDocument.activeElement);
		}
		return (now, held) => {
			const lands = root.ownerDocument.activeElement;
			const is = resultShown(now);
			if (lands === null || lands === held || !inside(lands, ".review-session")) {
				return;
			}
			if (is !== undefined && seen?.result === is) {
				const { page } = reviewArea(root);
				const { cursor, top: left, height } = seen;
				const place = places()[cursor] ?? lands;
				if (place.matches?.(".feedback") === true) {
					place.setAttribute("tabindex", "-1");
				}
				place.focus({ preventScroll: true });
				if (page !== null) {
					page.scrollTop = left;
				}
				if (page?.clientHeight !== height) {
					place.scrollIntoView({ block: "nearest" });
				}
				return;
			}
			const next = is === undefined ? lands : root.querySelector(".review-session [data-autofocus]");
			if (next !== null && inside(next, "[data-autofocus], [data-sign-in]")) {
				restInReview(root, next);
			}
			if (is !== undefined) {
				see(is, root.ownerDocument.activeElement);
			}
		};
	};
}

function restOnTopicTitle(root: PageRoot): void {
	for (const title of root.querySelectorAll(".topic-panel h2")) {
		rest(title);
	}
}

function pageArea(button: PageElement): PageElement | null {
	return button.closest?.(".source-panel")?.querySelector(".source-scroll") ?? null;
}

function panelOpener(root: PageRoot, from: PageElement | null): PageElement | null {
	if (from === null) {
		return null;
	}
	const opened = nodeOf(from)?.click;
	if (opened?.kind !== "openPage") {
		return from;
	}
	for (const button of root.querySelectorAll(".page-tile, .citing-page")) {
		const next = nodeOf(button)?.click;
		if (next?.kind === "openPage" && next.passage === opened.passage && button.getAttribute("data-link") === from.getAttribute("data-link")) {
			button.scrollIntoView({ block: "nearest" });
			return button;
		}
	}
	return root.querySelector(".topic-row[aria-current]");
}

function keepInView(root: PageRoot, seen: PageElement | null, moving: () => readonly unknown[]): void {
	followMessageBox(root);
	seen?.scrollIntoView({ block: "nearest" });
	if (moving().length > 0) {
		root.ownerDocument.defaultView?.requestAnimationFrame?.(() => {
			keepInView(root, seen, moving);
		});
	}
}

function openInList(now: Workspace): string | undefined {
	return now.chosen === undefined || !sidebarShown(now) ? undefined : `${now.chosen}\u0000${String(talkOf(now, now.chosen).conversation)}`;
}

function showInList(root: PageRoot, row: string | undefined, renamed: string | undefined): void {
	const list = root.querySelector(".tree");
	const rows = (selector: string): PageElement[] => [...(list?.querySelectorAll(selector) ?? [])];
	const seen = row === undefined ? rows(".class").find((each) => nodeOf(each)?.key === `class-${renamed ?? ""}`)?.querySelector(".class-row") : rows(row).at(-1);
	if (seen) {
		keepInView(root, seen, () => list?.getAnimations?.({ subtree: true }) ?? []);
	}
}

function placeOnMap(root: PageRoot): (() => void) | undefined {
	const list = root.querySelector(".map-screen .scroll");
	const below = (row: PageElement): number => (row.getBoundingClientRect?.().top ?? 0) - (list?.getBoundingClientRect?.().top ?? 0);
	const inView = (row: PageElement | null): boolean => row !== null && below(row) >= 0 && below(row) < (list?.clientHeight ?? 0);
	const cursor = inside(root.ownerDocument.activeElement, ".topic-row") ? root.ownerDocument.activeElement : null;
	const row = [cursor, root.querySelector(".topic-row:hover")].find(inView) ?? [...root.querySelectorAll(".topic-row")].find((each) => below(each) >= 0);
	if (list === null || row == null) {
		return undefined;
	}
	const was = below(row);
	return () => {
		const is = row.isConnected === true ? below(row) : was;
		if (is !== was) {
			list.scrollTop = (list.scrollTop ?? 0) + is - was;
		}
	};
}

function draw(root: PageRoot, now: Workspace, dispatch: Dispatch, message: Message | undefined, drag: Around["drag"], pageOpened: boolean): void {
	const at: Patching = { page: root.ownerDocument, dispatch, cleared: message === undefined ? undefined : clearedBy(message), grown: [], fresh: [] };
	const mapDrawn = root.querySelector(".topic-row") !== null;
	const mapStays = mapDrawn ? placeOnMap(root) : undefined;
	const atOnce = message === undefined || message.kind === "narrow" || message.kind === "tight" || (message.kind === "command" && message.command !== "toggle-sidebar");
	root.querySelector(".app")?.setAttribute("data-slides", String(!atOnce));
	patchChildren(root, [view(now)], at, { submit: () => undefined, drag });
	for (const field of at.grown) {
		grow(field);
	}
	for (const field of at.fresh) {
		const end = field.value?.length ?? 0;
		field.setSelectionRange?.(end, end, "none");
		if (nodeOf(field)?.attrs["data-grow"] === "true") {
			grow(field);
		}
	}
	followMessageBox(root);
	startEntrances(root, message?.kind === "command");
	mapStays?.();
	if (!mapDrawn || message?.kind === "topic") {
		root.querySelector(".topic-row[aria-current], .topic-row[data-return]")?.scrollIntoView({ block: message?.kind === "sits" ? "center" : "nearest" });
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
			keepInView(root, root.querySelector('.cite[aria-pressed="true"]'), () => root.querySelector(".app")?.getAnimations?.() ?? []);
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
		case "topic":
		case "sits":
			if (now.tight) {
				restOnTopicTitle(root);
			}
			return;
		case "search":
		case "making":
		case "menu":
		case "menu-move":
			autofocused()?.focus({ preventScroll: true });
			return;
		case "modes":
			root.querySelector('.mode-menu [aria-checked="true"]')?.focus({ preventScroll: true });
			return;
		case "adding":
			(fileFilter(root) ?? root.querySelector(".plus .menu-item:not([disabled])"))?.focus({ preventScroll: true });
			return;
		case "aim": {
			const field = message.fromFilter === true ? fileFilter(root) : null;
			field?.setSelectionRange?.(0, field.value?.length ?? 0, "none");
			backToFiles(root, now);
			return;
		}
		case "filter": {
			const field = fileFilter(root);
			if (field !== null && field.value !== message.words) {
				field.value = message.words;
			}
			backToFiles(root, now);
			root.querySelector(".file-rows .menu-item")?.scrollIntoView({ block: "nearest" });
			return;
		}
		case "rename-start": {
			const field = root.querySelector('[name="rename"]');
			field?.focus({ preventScroll: true });
			if (now.renaming?.target === message.target) {
				const name = field?.value ?? "";
				field?.setSelectionRange?.(0, message.target.kind === "file" ? withoutEnding(name).length : name.length, "none");
			}
			return;
		}
		case "command": {
			const opens = message.command === "search" || message.command === "new-class" || message.command === "back" || (now.making && now.chosen === undefined);
			if (opens) {
				focusWhatOpened(message.command === "back");
			} else if (message.command !== "add-files") {
				if (now.listOver) {
					root.querySelector(".sidebar-button")?.focus({ preventScroll: true });
				} else {
					focusQuestion();
				}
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
		case "stop":
			(root.querySelector('[name="question"]') ?? root.querySelector(".files-title h2"))?.focus({ preventScroll: true });
			return;
		case "removeFailed":
			(root.querySelector('[name="question"]') ?? root.querySelector(".empty h2"))?.focus({ preventScroll: true });
			return;
		case "workOut":
		case "stopTry":
			root.querySelector(`[name="answer-${String(message.reply)}"]`)?.focus({ preventScroll: true });
			return;
		case "typed":
		case "move": {
			const row = root.querySelector('#palette-results [aria-selected="true"]');
			const first = root.querySelector("#palette-results > li");
			(row === null || row === root.querySelector('#palette-results [role="option"]') ? first : row)?.scrollIntoView({ block: "nearest" });
			return;
		}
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
		case "unsaved-chat":
		case "askAgain":
		case "reask":
		case "reaskRefused":
		case "answerInstead":
		case "stopAsk":
		case "notYet":
		case "mode":
		case "tab":
			focusQuestion();
			return;
		case "kept":
			if (root.ownerDocument.activeElement?.getAttribute("name") !== "name") {
				focusQuestion();
			}
			root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: "end" });
			return;
		case "review": {
			if (message.message.kind === "stopAdd") {
				root.querySelector(`[data-adds="${String(message.message.reply)}"]`)?.focus({ preventScroll: true });
			}
			if (message.message.kind === "stopCheck") {
				root.querySelector('.q-card [name="answer"]')?.focus({ preventScroll: true });
			}
			if (message.message.kind === "next" || message.message.kind === "begin" || (message.message.kind === "end" && now.review.session?.phase === "asking")) {
				autofocused()?.focus({ preventScroll: true });
			}
			return;
		}
		case "shown":
			if (message.className === now.chosen) {
				root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: cameBack(now, message.className) ? "end" : "nearest" });
			}
			return;
		case "topic-shut":
			root.querySelector("[data-return]")?.focus({ preventScroll: true });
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

function guideOnScreen(now: Workspace): number | undefined {
	return now.chosen === undefined || now.tab !== "ask" ? undefined : guideHere(now, now.chosen)?.id;
}

function opensGuide(before: Workspace, now: Workspace): boolean {
	const guide = guideOnScreen(now);
	return guide !== undefined && guide !== guideOnScreen(before);
}

function questionHere(before: Workspace, now: Workspace): Workspace["asking"] {
	const question = now.asking ?? before.asking;
	const guideShown = question?.guide === undefined || [before, now].some((each) => guideHere(each, question.className)?.id === question.guide);
	return question?.className === now.chosen && question?.away === undefined && guideShown ? question : undefined;
}

function lastAnswer(root: PageRoot): PageElement | undefined {
	return [...root.querySelectorAll(".replies > li")].findLast((each) => each.getAttribute("data-coming") === null);
}

function showNextBelow(root: PageRoot): void {
	const answer = lastAnswer(root);
	root.querySelector(".replies > li:last-child")?.scrollIntoView({ block: "end" });
	const chatStarts = root.querySelector(".chat > .scroll")?.getBoundingClientRect?.().top ?? 0;
	if ((answer?.getBoundingClientRect?.().top ?? 0) < chatStarts) {
		(answer?.querySelector(".answer") ?? answer)?.scrollIntoView({ block: "start" });
	}
}

function followQuestion(root: PageRoot, before: Workspace, now: Workspace, message: Message | undefined, reading: boolean): void {
	const question = questionHere(before, now);
	if (message?.kind === "sendNext") {
		if (question !== undefined && !reading) {
			showNextBelow(root);
		}
		return;
	}
	const sentOrAnswered = (now.asking === undefined) !== (before.asking === undefined);
	if (!sentOrAnswered || question === undefined || (reading && now.asking === undefined)) {
		return;
	}
	showLatest(root, now, question, now.asking === undefined);
}

function showLatest(root: PageRoot, now: Workspace, question: { className: string; guide?: number | undefined }, answered: boolean): void {
	const guiding = question.guide !== undefined;
	const last = answered ? lastAnswer(root) : root.querySelector(".replies > li:last-child");
	last?.scrollIntoView({ block: answered && !guiding ? "nearest" : "end" });
	const questionStarts = last?.getBoundingClientRect?.().top ?? 0;
	const chatStarts = root.querySelector(".chat > .scroll")?.getBoundingClientRect?.().top ?? 0;
	const answer = last?.querySelector(".answer");
	const answerStarts = answer?.getBoundingClientRect?.().top ?? 0;
	const boxStarts = root.querySelector(".composer .box")?.getBoundingClientRect?.().top ?? Infinity;
	if (answered && !guiding && (questionStarts < chatStarts - 1 || answerStarts + nearTheEnd > boxStarts)) {
		answer?.scrollIntoView({ block: "nearest" });
	}
	if (answered) {
		last?.querySelector(".answer ~ .failed-acts")?.scrollIntoView({ block: "nearest" });
	}
	if (answered && guiding && guideHere(now, question.className)?.failed === undefined) {
		root.querySelector(".guide-panel")?.scrollIntoView({ block: "nearest" });
	}
}

interface Reader {
	reading: () => boolean;
	drawn: (before: Workspace, now: Workspace, message: Message | undefined, reading: boolean) => void;
	scrolled: (now: Workspace) => void;
	goToAnswer: (now: Workspace, byKey: boolean) => void;
}

function followReader(root: PageRoot): Reader {
	let away = false;
	let last = { top: 0, width: 0 };
	let unread = new Set<string>();
	const look = (page: PageElement): typeof last => ({ top: page.scrollTop ?? 0, width: page.clientWidth ?? 0 });
	const latest = (now: Workspace): PageElement | null => {
		const last = lastAnswer(root);
		return last?.querySelector(guideOnScreen(now) !== undefined && last.getAttribute("data-reply") === "guide" ? ".guide-panel" : ".answer") ?? null;
	};
	const reading = (): boolean => {
		const page = root.querySelector(".chat > .scroll");
		if (page === null) {
			return false;
		}
		const at = look(page);
		const scrolledUp = at.width === last.width && at.top < last.top;
		away = toEnd(page) > nearTheEnd && (away || scrolledUp);
		last = at;
		return away;
	};
	const inSight = (now: Workspace): boolean => {
		const starts = latest(now)?.getBoundingClientRect?.().top ?? Infinity;
		const boxStarts = root.querySelector(".composer .box")?.getBoundingClientRect?.().top ?? 0;
		const page = root.querySelector(".chat > .scroll");
		return page === null || toEnd(page) <= nearTheEnd || starts + nearTheEnd <= boxStarts;
	};
	const offer = (now: Workspace): void => {
		const chat = root.querySelector(".chat");
		const button = root.querySelector(".to-answer");
		const place = now.tab === "ask" ? placeOf(now) : undefined;
		if (chat === null || place === undefined) {
			return;
		}
		if (unread.has(place) && inSight(now)) {
			unread.delete(place);
		}
		if (unread.has(place)) {
			chat.setAttribute("data-unread", "");
			return;
		}
		if (button !== null && root.ownerDocument.activeElement === button) {
			root.querySelector('[name="question"]')?.focus({ preventScroll: true });
		}
		chat.removeAttribute("data-unread");
	};
	return {
		reading,
		drawn: (before, now, message, wasReading) => {
			const after = (place: string): string | undefined => placeAfter(place, before, message);
			const was = placeOf(before);
			const to = placeOf(now);
			unread = new Set([...unread].flatMap((place) => after(place) ?? []));
			const page = root.querySelector(".chat > .scroll");
			const sent = now.asking !== undefined && before.asking === undefined;
			if (page !== null && (sent || to !== (was === undefined ? undefined : after(was)))) {
				last = look(page);
				away = (!sent || message?.kind === "sendNext") && toEnd(page) > nearTheEnd;
			}
			if (page !== null) {
				whenResized(page, reading);
			}
			if (sent && message?.kind !== "sendNext") {
				unread.delete(to ?? "");
			}
			const answer = (message?.kind === "asked" || message?.kind === "guided") && message.view.shown !== "cancelled";
			if (answer && wasReading && to !== undefined && questionHere(before, now) !== undefined) {
				unread.add(to);
			}
			offer(now);
		},
		scrolled: (now) => {
			reading();
			offer(now);
		},
		goToAnswer: (now, byKey) => {
			const className = now.chosen ?? "";
			const place = latest(now) ?? root.querySelector(".replies > li:last-child");
			if (byKey && place !== null) {
				rest(place);
			} else {
				(root.querySelector('.guide-free [name="answer"]') ?? root.querySelector('[name="question"]'))?.focus({ preventScroll: true });
			}
			showLatest(root, now, { className, guide: guideHere(now, className)?.id }, true);
			unread.delete(placeOf(now) ?? "");
			offer(now);
		},
	};
}

function chatPlace(now: Workspace, className: string): string | undefined {
	const { conversation, newChat = 0, opening, failed } = talkOf(now, className);
	return opening !== undefined || failed !== undefined || nothingSaid(now, className) ? undefined : askPlace(className, conversation ?? -newChat);
}

function guidePlace(now: Workspace, id: number): string | undefined {
	const guide = now.guides.find((each) => each.id === id);
	return guide && askPlace(guide.className, guide.conversation ?? -(guide.newChat ?? 0));
}

function answeredPlace(before: Workspace, message: Message | undefined, now: Workspace, { className, guide, away }: NonNullable<Workspace["asking"]>): string | undefined {
	if (guide !== undefined) {
		return guidePlace(before, guide);
	}
	const saved = message?.kind === "asked" && message.view.shown === "answered" ? message.view.conversation : undefined;
	return away === undefined ? chatPlace(now, className) : askPlace(className, saved ?? away.conversation ?? -(away.newChat ?? 0));
}

function askPlace(className: string, conversation: number | undefined): string {
	return `ask\u0000${className}\u0000${String(conversation)}`;
}

function placeOf(now: Workspace): string | undefined {
	const { chosen, tab } = now;
	if (chosen === undefined) {
		return undefined;
	}
	if (tab === "ask") {
		return chatPlace(now, chosen);
	}
	const { session } = now.review;
	const card = tab === "review" && session?.className === chosen ? `${String(session.ticket)}-${String(session.at)}` : "";
	return `${tab}\u0000${chosen}\u0000${card}`;
}

function startAtPageTop(root: PageRoot, { reading: was }: Workspace, { reading: is }: Workspace, message: Message | undefined): void {
	const turned = was?.source !== undefined && was.source === is?.source && was.page !== is.page;
	if (turned || message?.kind === "open" || message?.kind === "showPage") {
		root.querySelector(".source-body")?.scrollIntoView({ block: "start" });
	}
}

function halfTypedInSight(root: PageRoot, name: string): PageElement | null {
	const top = root.querySelector(".chat > .scroll")?.getBoundingClientRect?.().top ?? 0;
	const bottom = root.querySelector(".composer")?.getBoundingClientRect?.().top ?? 0;
	const field = root.querySelector(`[name="${name}"][data-half-typed]`);
	const box = field?.getBoundingClientRect?.();
	return box !== undefined && box.top >= top && box.bottom <= bottom ? field : null;
}

function keepPickedInSight(root: PageRoot, before: Workspace, now: Workspace): void {
	const placeIn = (each: Workspace): number => paletteSelected(each) + (whyNotAsked(each) === undefined ? 0 : 1);
	if (before.palette !== undefined && now.palette !== undefined && placeIn(before) !== placeIn(now) && root.querySelector(".palette:active") === null) {
		root.querySelector('#palette-results [aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
	}
}

function questionToShow(now: Workspace, shown: WeakSet<object>): { reply: number } | undefined {
	if (now.chosen === undefined || now.tab !== "ask") {
		return undefined;
	}
	const { goTo, opening, failed } = talkOf(now, now.chosen);
	return goTo === undefined || opening !== undefined || failed !== undefined || shown.has(goTo) ? undefined : goTo;
}

function placeAfter(place: string, before: Workspace, message: Message | undefined): string | undefined {
	const [tab = "", className = "", rest = ""] = place.split("\u0000");
	if (message?.kind === "renamed-class" && message.view.shown === "renamed" && message.name === className) {
		return `${tab}\u0000${message.view.name}\u0000${rest}`;
	}
	if (message?.kind === "moved" && message.view.shown === "moved" && place === askPlace(message.from, message.number)) {
		return askPlace(message.view.className, message.view.conversation);
	}
	if (message?.kind === "removed" && message.view.shown === "done") {
		const target = before.pending.find((held) => held.id === message.id)?.target;
		const gone = target?.kind === "class" ? target.name === className : target?.kind === "chat" && place === askPlace(target.className, target.conversation);
		return gone ? undefined : place;
	}
	return place;
}

function rekeyed<Held>(places: Map<string, Held>, after: (place: string) => string | undefined): Map<string, Held> {
	return new Map(
		[...places].flatMap(([place, held]): [string, Held][] => {
			const key = after(place);
			return key === undefined ? [] : [[key, held]];
		}),
	);
}

function sizeOf(file: unknown): number {
	return typeof file === "object" && file !== null && "size" in file && typeof file.size === "number" ? file.size : 0;
}

const showsItsOwnPlace = new Set(["sits", "drop", "chose"]);
const ofAPage = 0.875;
const scrollKeys = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function keepPlaces(root: PageRoot): (before: Workspace, now: Workspace, message: Message | undefined) => () => void {
	let left = new Map<string, { message: number; past: number }>();
	let unseen = new Map<string, { className: string; guide?: number | undefined }>();
	let turn = 0;
	const questionsShown = new WeakSet();
	const messageTops = (): number[] => [...root.querySelectorAll(".replies > li")].map((each) => each.offsetTop ?? 0);
	for (const kind of ["wheel", "pointerdown", "keydown"] as const) {
		root.ownerDocument.addEventListener?.(kind, (event) => {
			if (event.key === undefined ? inside(event.target as PageElement | null, ".scroll") : scrollKeys.has(event.key)) {
				turn += 1;
			}
		});
	}
	return (before, now, message) => {
		const after = (place: string): string | undefined => placeAfter(place, before, message);
		const was = placeOf(before);
		const from = was === undefined ? undefined : after(was);
		const to = placeOf(now);
		const sent = before.asking === undefined && now.asking !== undefined;
		const answered = now.asking === undefined ? before.asking : undefined;
		if (from !== to || sent || answered !== undefined) {
			turn += 1;
		}
		const thisTurn = turn;
		left = rekeyed(left, after);
		unseen = rekeyed(unseen, after);
		const leaving = root.querySelector(".scroll")?.scrollTop;
		if (from !== undefined && from !== to && leaving !== undefined) {
			const tops = messageTops();
			const reading = tops.findLastIndex((top) => top <= leaving);
			left.set(from, { message: reading, past: leaving - (tops[reading] ?? 0) });
		}
		for (const card of now.failedAsks.filter(({ id }) => before.failedAsks.every((each) => each.id !== id))) {
			const place = askPlace(card.className, card.conversation ?? -(card.newChat ?? 0));
			if (place !== to) {
				unseen.set(place, { className: card.className });
			}
		}
		const answeredIn = answered && answeredPlace(before, message, now, answered);
		if (answered !== undefined && answeredIn !== undefined && answeredIn !== to) {
			unseen.set(answeredIn, answered);
		}
		return () => {
			if (to === undefined) {
				return;
			}
			const question = unseen.get(to);
			unseen.delete(to);
			const goTo = questionToShow(now, questionsShown);
			const showsGuide = goTo === undefined && opensGuide(before, now);
			if (!showsGuide && goTo === undefined && (to === from || sent || showsItsOwnPlace.has(message?.kind ?? ""))) {
				return;
			}
			const place = left.get(to);
			const show = (): void => {
				const page = root.querySelector(".scroll");
				if (page === null || turn !== thisTurn) {
					return;
				}
				if (goTo !== undefined) {
					questionsShown.add(goTo);
					const at = talkOf(now, now.chosen ?? "").replies.findIndex((said) => said.unsaved === null && said.savedIndex === goTo.reply - 1);
					root.querySelector(`[data-reply="${String(at)}"]`)?.scrollIntoView({ block: "start" });
				} else if (showsGuide) {
					(root.querySelector(".guide-panel") ?? root.querySelector(".guide-card"))?.scrollIntoView({ block: "nearest" });
				} else if (place !== undefined) {
					page.scrollTop = (messageTops()[place.message] ?? 0) + place.past;
				}
				if (question !== undefined && !showsGuide && goTo === undefined) {
					showLatest(root, now, question, true);
				}
				if ((goTo ?? place ?? question) !== undefined && (root.querySelector(".app")?.getAnimations?.().length ?? 0) > 0) {
					root.ownerDocument.defaultView?.requestAnimationFrame?.(show);
				}
			};
			show();
		};
	};
}

function keepAnswerFields(root: PageRoot): (before: Workspace, now: Workspace, message: Message | undefined) => () => void {
	let last: string | undefined;
	let left = new Map<string, string>();
	root.addEventListener("focusin", (event) => {
		const field = event.target as PageElement;
		if (inside(field, '[name="question"], .tryi, .guide-free textarea')) {
			last = field.getAttribute("name") ?? undefined;
		}
	});
	return (before, now, message) => {
		const after = (place: string): string | undefined => placeAfter(place, before, message);
		const was = placeOf(before);
		const from = was === undefined ? undefined : after(was);
		const to = placeOf(now);
		left = rekeyed(left, after);
		if (from !== undefined && from !== to && last !== undefined) {
			left.set(from, last);
		}
		const name = from === to || to === undefined || (message?.kind === "command" && message.command === "focus-question") ? undefined : left.get(to);
		return () => {
			const box = root.querySelector('[name="question"]');
			if (name !== undefined && box?.value === "" && root.ownerDocument.activeElement === box) {
				halfTypedInSight(root, name)?.focus({ preventScroll: true });
			}
		};
	};
}

const longestDoubleClick = 2000;
const unsteadyDoubleClick = { ms: 700, px: 5 };
export const gatherFor = 250;
const longestGather = 2000;
const restsPerRedraw = 10;

function sameButton(first: PageElement, button: PageElement | null): boolean {
	const repeats = first.getAttribute("data-repeats");
	return first === button || (repeats !== null && repeats === button?.getAttribute("data-repeats"));
}

function givesWay(button: PageElement | null): boolean {
	return ["send", "send-next", "stop-answer", "quiet-button delete-earlier"].includes(button?.getAttribute("class") ?? "");
}

function pressOnce(root: PageRoot): void {
	let first: PageElement | null = null;
	let began = { time: 0, x: 0, y: 0 };
	let last = 0;
	let ignored = false;
	root.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && event.repeat === true && inside(event.target as PageElement | null, "button")) {
			event.preventDefault();
		}
	});
	root.addEventListener("mousedown", (event) => {
		const button = (event.target as PageElement | null)?.closest?.("button") ?? null;
		const time = event.timeStamp ?? 0;
		const { clientX: x = 0, clientY: y = 0 } = event;
		const unsteady = givesWay(first) && time - began.time <= unsteadyDoubleClick.ms && Math.max(Math.abs(x - began.x), Math.abs(y - began.y)) <= unsteadyDoubleClick.px;
		const over = ignored && ["send", "send-next"].includes(first?.getAttribute("class") ?? "") && time - began.time > unsteadyDoubleClick.ms;
		const again = !over && (unsteady || ((event.detail ?? 0) > 1 && time - last <= longestDoubleClick));
		last = time;
		if (!again) {
			first = button;
			began = { time, x, y };
			if (button !== null) {
				pressedAfresh.add(button);
			}
		}
		ignored = again && (button?.getAttribute("data-one-click") === "true" || (first !== null && !sameButton(first, button)));
		if (ignored) {
			event.preventDefault();
		}
	});
	root.addEventListener("click", (event) => {
		if (ignored && (event.detail ?? 0) > 0) {
			event.preventDefault();
			event.stopPropagation?.();
		}
	}, true);
}

function fileFilter(root: PageRoot): PageElement | null {
	return root.querySelector('[name="filter"]');
}

function backToFiles(root: PageRoot, now: Workspace): void {
	if (now.adding === "files" && root.ownerDocument.activeElement === root.ownerDocument.body) {
		(fileFilter(root) ?? root.querySelector(".file-rows .menu-item"))?.focus({ preventScroll: true });
	}
}

function typeToFindFile(root: PageRoot, dispatch: Dispatch): void {
	root.addEventListener("keydown", (event) => {
		const at = event.target as PageElement | null;
		if (event.key === undefined || event.isComposing === true || event.metaKey === true || event.ctrlKey === true || event.altKey === true || !inside(at, ".menu.files")) {
			return;
		}
		const rows = [...root.querySelectorAll(".file-rows .menu-item")];
		const inField = at === fileFilter(root);
		if (inField && event.key === "Enter") {
			event.preventDefault();
		} else if (inField && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			event.preventDefault();
			const to = rows.at(event.key === "ArrowDown" ? 0 : -1);
			to?.focus({ preventScroll: true });
			to?.scrollIntoView({ block: "nearest" });
		} else if (!inField && event.key === "ArrowUp" && at === rows[0] && fileFilter(root) !== null) {
			event.preventDefault();
			event.stopPropagation?.();
			fileFilter(root)?.focus({ preventScroll: true });
		} else if (!inField && (event.key === "Backspace" ? fileFilter(root) !== null : event.key.length === 1 && event.key !== " ")) {
			if (fileFilter(root) === null) {
				dispatch({ kind: "filter", words: "" });
			}
			const field = fileFilter(root);
			field?.focus({ preventScroll: true });
			field?.setSelectionRange?.(event.key === "Backspace" ? (field.value?.length ?? 0) : 0, field.value?.length ?? 0, "none");
		}
	}, true);
}

const groups = '[role="menu"], [role="tablist"], [role="radiogroup"]';
const groupItems = '[role^="menuitem"], [role="tab"], [role="radio"]';

function moveByKey(root: PageRoot, dispatch: Dispatch): void {
	root.addEventListener("keydown", (event) => {
		const group = (event.target as PageElement | null)?.closest?.(groups) ?? null;
		if (group === null || event.metaKey === true || event.ctrlKey === true) {
			return;
		}
		const menu = group.getAttribute("role") === "menu";
		if (menu && event.key === "Tab") {
			dispatch({ kind: "modes", open: false });
			dispatch({ kind: "adding", open: undefined });
			dispatch({ kind: "menu-close" });
			return;
		}
		const items = [...group.querySelectorAll(groupItems)].filter((each) => each.getAttribute("disabled") === null);
		const at = items.findIndex((each) => each === root.ownerDocument.activeElement);
		const goesTo: Readonly<Record<string, number>> = {
			Home: 0,
			End: items.length - 1,
			[menu ? "ArrowDown" : "ArrowRight"]: at + 1,
			[menu ? "ArrowUp" : "ArrowLeft"]: at - 1,
		};
		const to = goesTo[event.key ?? ""];
		if (to !== undefined) {
			event.preventDefault();
			items.at(to % items.length)?.focus({ preventScroll: true });
			items.at(to % items.length)?.scrollIntoView({ block: "nearest" });
		}
	});
}

const sinceFathomWrote = 0;
const typedKept = 20_000_000;
const signInButtons = "[data-sign-in], .banner.sign-in button, .claude-foot button";

export function mount(root: PageRoot, send: Send, clock: Clock = {}, drops?: Drops, start: Workspace = opening): Dispatch {
	let now = start;
	let drawn = start;
	const drag: Around["drag"] = { current: undefined };
	let spokenOver = "";
	let owed: PageElement | undefined;
	let waitsInBox: { box: PageElement; from: PageElement; forFiles: boolean } | undefined;
	let places: (() => PageElement[]) | undefined;
	let landedOn: PageElement | null = null;
	const typedSince = new WeakMap<object, Map<number, string[]>>();
	let typedElsewhere: { from: Workspace; field: PageElement; typed: Map<number, string[]> } | undefined;
	let onSignIn = false;
	let signInCard: PageElement | null = null;
	let waitsInReview = false;
	let lastKey: string | undefined;
	let justLeft: { answer: PageElement | null } | undefined;
	let movedUnder: { kind: "stopAsk" | "listen" } | undefined;
	let offerChanged: object | undefined;
	let noNameField: { on: PageElement | null; target: Target; typedAt?: number } | undefined;
	let waitsOn: PageElement | undefined;
	let cameFrom: PageElement | null = null;
	let panelFrom: PageElement | null = null;
	let inSight: string | undefined;
	let renamed: string | undefined;
	let pressedByKey = false;
	let filterTyped = 0;
	const leavePlace = keepPlaces(root);
	const leaveAnswer = keepAnswerFields(root);
	const leaveResult = keepResult(root);
	const reader = followReader(root);
	let wasReading = false;
	const questionField = (): PageElement | null => root.querySelector('[name="question"]');
	const selectReturned = (): void => {
		const box = questionField();
		if (box !== null && box === root.ownerDocument.activeElement && questionReturned(now)) {
			box.setSelectionRange?.(0, box.value?.length ?? 0, "none");
		}
	};
	const forgetReplacedWords = (): void => {
		for (const field of root.querySelectorAll("[name]")) {
			if ([...(typedSince.get(field)?.values() ?? [])].some((typed) => typed.at(-1) !== field.value)) {
				typedSince.delete(field);
			}
		}
	};
	const redraw = (dispatch: Dispatch, message: Message | undefined): void => {
		const before = drawn;
		drawn = now;
		const page = root.ownerDocument;
		const goes = opensView(now, message);
		if (goes) {
			page.activeElement?.blur?.();
			owed = undefined;
		}
		const cursor = (): PageElement | null => (page.activeElement === page.body || inside(page.activeElement, '[inert], [data-panel="closed"] [data-edge="panel"]') ? null : page.activeElement);
		const at = cursor();
		if (at === null ? openOver(before).length === 0 : !inside(at, ".palette, .popup, .menu, .make")) {
			cameFrom = at;
		}
		const closes = openOver(before).some((each) => !openOver(now).includes(each));
		const returns = closes || closesPanel(before, now);
		const paint = (): void => {
			if (message?.kind === "guided" && questionField() !== null) {
				owed = undefined;
			}
			const held = page.activeElement;
			const hadBox = questionField() !== null;
			if (!onSignIn && (message?.kind === "signIn" || message?.kind === "status" || message?.kind === "signInEnded") && inside(held, signInButtons)) {
				onSignIn = true;
				signInCard = held?.closest?.(".reply") ?? null;
			}
			if (message?.kind === "review" && ["begin", "answer", "next"].includes(message.message.kind)) {
				waitsInReview = inside(held, ".review-screen");
			}
			const stopHeld = [held, owed].find((each) => inside(each ?? null, ".stop-check, .stop-writing") || (message?.kind !== "stopAsk" && inside(each ?? null, ".stop-answer:not(:disabled)"))) ?? undefined;
			const reply = held?.closest?.(".reply") ?? null;
			const stopsIn = inside(held, ".stop-check") ? (held?.closest?.(".try-form, .answer-acts") ?? null) : null;
			const cards = inside(cameFrom, ".class-card");
			const afterRemoving = inside(held, ".earlier") && before.tab === now.tab && before.chosen === now.chosen ? placesAfterEarlier(root, now, message, held, cards) : message?.kind === "remove" ? placesAfterRemoving(root, message.target, cards) : inside(held, ".off-list") && now.tab === "files" && before.chosen === now.chosen ? placesAfterRow(root, held) : undefined;
			const quoted = held !== null && inside(held, ".quote-actions") ? pageArea(held) : null;
			const leavesBox = inside(held, ".toast, .aims");
			const otherPicks = neighbours([...root.querySelectorAll(".aim")], held?.closest?.(".aim") ?? null);
			const middle = root.querySelector(".begin .box")?.getBoundingClientRect?.().top;
			const returnToPlace = leavePlace(before, now, message);
			const returnToAnswer = leaveAnswer(before, now, message);
			const returnToResult = leaveResult(before);
			wasReading = reader.reading();
			draw(root, now, dispatch, message, drag, opensPage(before, now));
			followOffer(root);
			forgetReplacedWords();
			returnToPlace();
			if (message?.kind === "topic" && pressedByKey) {
				restOnTopicTitle(root);
			}
			const shown = message?.kind === "reveal" && pressedByKey ? [...root.querySelectorAll(`[data-reply="${String(message.reply)}"] .is-shown .worked-step`)].at(-1) : undefined;
			if (shown !== undefined) {
				rest(shown);
			}
			const open = openInList(now);
			const opens = open !== undefined && (goesFirst(before, now) || (open !== inSight && message?.kind !== "asked" && !changesChatOrClass(message)));
			const opened = message?.kind === "pick" ? '[aria-current="true"]' : "[aria-current]";
			const listed = message?.kind === "classes";
			showInList(root, message?.kind === "rename-start" ? ".editing" : opens ? opened : undefined, listed ? renamed : undefined);
			inSight = open;
			renamed = message?.kind === "renamed-class" && message.view.shown === "renamed" ? message.view.name : listed ? undefined : renamed;
			if (inside(cursor(), ".source-panel") && !inside(cameFrom, ".source-panel")) {
				panelFrom = cameFrom;
			}
			if (onSignIn && (cursor() === null || cursor()?.getAttribute("disabled") !== null)) {
				const next = signInCard?.querySelector("[data-sign-in]:not([disabled])") ?? [...root.querySelectorAll("[data-sign-in]:not([disabled])")].at(-1) ?? root.querySelector(".banner.sign-in button") ?? (signingIn(now) ? null : (questionField() ?? root.querySelector(".main h2")));
				if (next !== null) {
					rest(next);
				}
			}
			onSignIn &&= signingIn(now);
			const land = (): void => {
				for (const place of cursor() === null ? (places?.() ?? []) : []) {
					rest(place);
					if (cursor() !== null) {
						places = undefined;
						landedOn = cursor();
						return;
					}
				}
			};
			if (cursor() === null) {
				const owedGone = now.tab === "files" && owed?.isConnected === false;
				const arrives = goes || (now.chosen !== undefined && owed?.isConnected !== true && (before.tab !== now.tab || message?.kind === "command" || owedGone));
				places = afterRemoving ?? placesAfter(root, before, now, message, cards, cameFrom) ?? (arrives ? () => placesOn(root, now) : places);
				if (held?.isConnected === true) {
					held.focus({ preventScroll: true });
				}
			}
			if (returns && cursor() === null && !changesChatOrClass(message)) {
				const card = now.viewing === undefined && before.viewing !== undefined ? root.querySelector(`[data-file="${before.viewing.id}"]`) : null;
				const returnTo = closes ? cameFrom : (card ?? panelOpener(root, panelFrom));
				(message?.kind === "made" ? root.querySelector(".empty h2") : returnTo)?.focus({ preventScroll: true });
				land();
				const place = questionField() ?? (before.making ? root.querySelector(".new-open") : null) ?? root.querySelector(".main h2");
				if (cursor() === null && place !== null) {
					rest(place);
				}
			}
			const boxCame = !hadBox && questionField() !== null && before.tab === now.tab && before.chosen === now.chosen;
			if (boxCame && (cursor() === null || inside(cursor(), ".main") || inside(cursor(), ".class-toggle[aria-current]")) && page.getSelection?.()?.isCollapsed !== false) {
				questionField()?.focus({ preventScroll: true });
			}
			const phase = before.review.session?.phase;
			const reviewReady = (phase === "starting" || phase === "checking" || phase === "writing") && before.review.session?.ticket === now.review.session?.ticket && phase !== now.review.session?.phase;
			if (reviewReady && openOver(now).length === 0 && page.getSelection?.()?.isCollapsed !== false) {
				const current = cursor() === waitsOn || cursor()?.matches?.("#review-question") === true ? null : cursor();
				if (current === null ? waitsInReview || now.reading === undefined : phase === "checking" && current.getAttribute("name") === "answer") {
					const session = root.querySelector(".review-session");
					((current === null ? session?.querySelector("[data-sign-in]") : null) ?? session?.querySelector("[data-autofocus]"))?.focus({ preventScroll: true });
				}
			}
			land();
			const stop = [held, owed].find((each) => each?.isConnected === false && nodeOf(each)?.click?.kind === "stop");
			if (stop !== undefined && stop === owed) {
				owed = undefined;
			}
			if (now.tight && cursor() === null && openOver(now).length === 0 && (inside(held, ".sidebar") || inside(cameFrom, ".sidebar"))) {
				root.querySelector(".sidebar-button")?.focus({ preventScroll: true });
			}
			for (const place of leavesBox || stop !== undefined ? [...otherPicks, questionField(), ...root.querySelectorAll(".main h2"), root.querySelector(".sidebar-button")] : []) {
				if (cursor() === null && place !== null) {
					rest(place);
				}
			}
			if (cursor() === null && stopsIn !== null) {
				stopsIn.querySelector(".tryi, [data-adds]")?.focus({ preventScroll: true });
				owed = cursor() === null ? owed : undefined;
			}
			const answer = reply?.querySelector(".worked-answer") ?? null;
			if (cursor() === null && answer !== null) {
				rest(answer);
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
			if (waitsInBox !== undefined && (message?.kind === "guided" || (waitsInBox.from.getAttribute("disabled") === null && !(waitsInBox.forFiles && addedStillComing(now))) || !waitsInBox.from.isConnected)) {
				const { box, from } = waitsInBox;
				waitsInBox = undefined;
				if (page.activeElement === box && box.selectionStart === box.selectionEnd && page.getSelection?.()?.isCollapsed !== false) {
					const problem = message?.kind === "asked" && message.view.shown === "answered" ? root.querySelector(".replies > li:last-child .worked.made-up") : null;
					if (problem !== null) {
						rest(problem);
					} else {
						(message?.kind === "guided" ? root.querySelector('.guide-free [name="answer"]') : from)?.focus({ preventScroll: true });
					}
				}
			}
			const stepAsked = now.asking?.guide !== undefined && before.asking === undefined;
			const practiceAsked = message?.kind === "practice" && now.asking !== undefined && before.asking === undefined;
			const filesAsked = message?.kind === "addHere" && now.choosing !== undefined && before.choosing === undefined;
			const box = questionField();
			if ((stepAsked || filesAsked || practiceAsked) && held !== null && box !== null && (cursor() === null || cursor()?.getAttribute("disabled") !== null)) {
				owed = undefined;
				box.focus({ preventScroll: true });
				waitsInBox = practiceAsked && !pressedByKey ? undefined : { box, from: held, forFiles: filesAsked };
			}
			if (cursor() === null && quoted?.isConnected === true) {
				quoted.focus({ preventScroll: true });
			}
			const meanwhile = cursor() === null || cursor()?.getAttribute("disabled") !== null ? standsMeanwhile(root, message) : null;
			if (meanwhile !== null && openOver(now).length === 0) {
				owed = undefined;
				rest(meanwhile);
				waitsOn = meanwhile;
				waitsInReview = inside(meanwhile, ".review-screen");
			}
			if ((message?.kind === "chose" || message?.kind === "chooserFailed") && cursor()?.matches?.(".empty h2") === true) {
				root.querySelector(".add-files")?.focus({ preventScroll: true });
			}
			if (cursor() === null && inside(held, ".stop-answer, .stop-writing, .not-yet, .send-next")) {
				(questionField() ?? root.querySelector("[data-autofocus], .rv-text .big-button"))?.focus({ preventScroll: true });
			}
			if (message?.kind === "answerSaved" && ["saved", "gone"].includes(message.view.shown) && cursor() === null && openOver(now).length === 0 && [held, owed].some((each) => each?.matches?.(".save-answer") === true)) {
				owed = undefined;
				questionField()?.focus({ preventScroll: true });
			}
			if (owed !== undefined) {
				pageArea(owed)?.focus({ preventScroll: true });
			}
			returnToAnswer();
			const stopGone = stopHeld !== undefined && (!stopHeld.isConnected || (stopHeld === held && page.activeElement !== held));
			const toAnswer = lastKey !== "Escape" && inside(held, "button") && page.activeElement !== held && inside(page.activeElement, '[name="answer"], .tryi');
			if (stopGone || toAnswer) {
				const left = { answer: stopGone ? null : page.activeElement };
				justLeft = left;
				later(clock, unsteadyDoubleClick.ms, () => {
					justLeft = justLeft === left ? undefined : justLeft;
				});
			}
			followQuestion(root, before, now, message, wasReading);
			reader.drawn(before, now, message, wasReading);
			followNotices(root, now);
			returnToResult(now, held);
			keepPickedInSight(root, before, now);
			startAtPageTop(root, before, now, message);
		};
		paint();
	};
	let kept = JSON.stringify(questionsToKeep(now));
	const keepUnanswered = (dispatch: Dispatch): void => {
		const question = questionsToKeep(now);
		const words = JSON.stringify(question);
		if (words !== kept) {
			kept = words;
			send([{ call: "keepQuestion", question }], dispatch);
		}
	};
	let savedDrafts = JSON.stringify(draftsToKeep(now));
	const keepDrafts = (dispatch: Dispatch): void => {
		const drafts = draftsToKeep(now);
		const words = JSON.stringify(drafts);
		if (words !== savedDrafts) {
			savedDrafts = words;
			send([{ call: "keepDrafts", drafts }], dispatch);
		}
	};
	let waitsToBeDrawn = false;
	const timeNow = clock.now ?? (() => performance.now());
	let gathers = gatherFor;
	const drawTogether = (arrived: Message): void => {
		if (waitsToBeDrawn) {
			return;
		}
		waitsToBeDrawn = true;
		later(clock, gathers, () => {
			waitsToBeDrawn = false;
			if (now !== drawn) {
				const began = timeNow();
				redraw(dispatch, arrived);
				gathers = Math.min(longestGather, Math.max(gatherFor, Math.round((timeNow() - began) * restsPerRedraw)));
			}
		});
	};
	const undoLast = (): void => {
		const page = root.ownerDocument;
		const at = page.activeElement;
		const notice = offeredLast(now);
		const typed = at === null ? undefined : typedSince.get(at)?.get(notice?.id ?? sinceFathomWrote);
		if (typed !== undefined && typed.length > 1 && typed.at(-1) === at?.value) {
			const before = String(typedFields(root));
			page.execCommand?.("undo");
			if (String(typedFields(root)) !== before) {
				return;
			}
		}
		if (notice === undefined) {
			return;
		}
		dispatch({ kind: "menu-close" });
		const goesBack = notice.undo?.kind === "restore" && at !== null && at === landedOn;
		if (goesBack) {
			at.blur?.();
		}
		dispatch({ kind: "undo", id: notice.id });
		if (goesBack && page.activeElement === page.body) {
			at.focus({ preventScroll: true });
		}
	};
	const heldOff = (kind: "stopAsk" | "listen"): void => {
		const held = { kind };
		movedUnder = held;
		later(clock, unsteadyDoubleClick.ms, () => {
			movedUnder = movedUnder === held ? undefined : movedUnder;
		});
	};
	root.addEventListener("mousedown", (event) => {
		const button = (event.target as PageElement | null)?.closest?.("button") ?? null;
		if (button !== null && movedUnder !== undefined && nodeOf(button)?.click?.kind === movedUnder.kind) {
			event.preventDefault();
		}
	});
	root.addEventListener("click", (event) => {
		if (offerChanged !== undefined && inside(event.target as PageElement | null, ".earlier")) {
			event.preventDefault();
			event.stopPropagation?.();
		}
	}, true);
	const dispatch: Dispatch = (message) => {
		if (message.kind === movedUnder?.kind) {
			return;
		}
		if (message.kind === "command" && message.command === "focus-question") {
			waitsInBox = undefined;
		}
		if (message.kind === "command" && message.command === "undo") {
			undoLast();
			return;
		}
		if (message.kind === "to-answer") {
			reader.goToAnswer(now, pressedByKey);
			return;
		}
		const pageCount = message.kind === "progress" && message.progress.step === "read" && message.progress.number < message.progress.of;
		if (message.kind === "peeked" || pageCount) {
			now = update(now, message).workspace;
			drawTogether(message);
			return;
		}
		if (message.kind === "listen" && !listeningNow(now) && !lastWordsDue(now)) {
			spokenOver = questionReturned(now) ? "" : spacedForSpeech(questionField()?.value ?? "");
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
				now = now.chosen === undefined ? now : withWords(now, now.chosen, field.value);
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
			root.querySelector(`[data-edge="${message.edge}"]`)?.setAttribute("aria-valuenow", String(now.frame[message.edge]));
			return;
		}
		const filterWas = now.filter;
		const moved = update(now, message);
		const step = moved.workspace.announcement === now.announcement ? moved : { ...moved, workspace: { ...moved.workspace, announcedAt: Date.now() } };
		if (lastWordsDue(now) && listeningNow(step.workspace) && !lastWordsDue(step.workspace)) {
			spokenOver = questionReturned(now) ? "" : spacedForSpeech(questionField()?.value ?? "");
		}
		if (message.kind === "attend") {
			now = step.workspace;
			followNotices(root, now);
			send(step.requests ?? [], dispatch);
			return;
		}
		if (pageShowsAlready(now, message, step.workspace)) {
			now = step.workspace;
			keepDrafts(dispatch);
			keepUnanswered(dispatch);
			return;
		}
		const requests = step.requests ?? [];
		if (step.workspace !== now) {
			const previous = now;
			const couldSendNext = root.querySelector(".send-next") !== null && boxOf(previous, previous.chosen) !== "";
			now = step.workspace;
			redraw(dispatch, message);
			if (message.kind === "rename-start") {
				noNameField = now.renaming === undefined ? { on: root.ownerDocument.activeElement, target: message.target } : undefined;
			}
			if (["classes", "made", "removed", "renamed-file"].includes(message.kind) && offered(previous) !== offered(now)) {
				const change = {};
				offerChanged = change;
				later(clock, unsteadyDoubleClick.ms, () => {
					offerChanged = offerChanged === change ? undefined : offerChanged;
				});
			}
			if (message.kind === "sendNext") {
				heldOff("stopAsk");
			} else if (couldSendNext && previous.asking !== undefined && now.asking === undefined) {
				heldOff("listen");
			}
			const field = questionField();
			const before = boxOf(previous, previous.chosen);
			const stays = message.kind === "renamed-class" || sameBox(previous, now);
			const draft = boxOf(now, now.chosen);
			const wordsStay = previous.chosen === now.chosen && draft !== "" && field?.value === draft;
			if (field !== null && !stays && !wordsStay) {
				const typed = typedSince.get(field);
				typedSince.delete(field);
				typedElsewhere = field.value !== draft ? undefined : typed === undefined ? typedElsewhere : { from: previous, field, typed };
				if (typedElsewhere?.field === field && sameBox(typedElsewhere.from, now)) {
					typedSince.set(field, typedElsewhere.typed);
				}
			}
			if (field !== null && field.value !== draft && (!stays || field.value === before)) {
				field.value = draft;
				spokenOver = spacedForSpeech(draft);
				grow(field);
				selectReturned();
				if (!wasReading && (message.kind === "asked" || message.kind === "guided")) {
					root.querySelector(".replies > li:last-child .answer")?.scrollIntoView({ block: "nearest" });
				}
			}
			if (previous.chosen === now.chosen && questionReturned(previous) && !questionReturned(now)) {
				field?.setSelectionRange?.(draft.length, draft.length, "none");
			}
			const nameBox = root.querySelector('[name="name"]');
			const end = nameBox?.value?.length ?? 0;
			if (message.kind === "make" || (previous.refusedName !== undefined && now.refusedName === undefined)) {
				nameBox?.setSelectionRange?.(0, end, "none");
			} else if (message.kind === "made" && now.namesSent.length === 0 && nameBox?.selectionStart === 0 && nameBox.selectionEnd === end) {
				nameBox.setSelectionRange?.(end, end, "none");
			}
		}
		if (message.kind === "filter" && step.workspace.filter !== filterWas) {
			const typed = (filterTyped += 1);
			later(clock, typingPause, () => {
				if (typed === filterTyped) {
					dispatch({ kind: "filtered" });
				}
			});
		}
		if (message.kind === "copied" && message.ok) {
			later(clock, copiedFor, () => {
				dispatch({ kind: "uncopy" });
			});
		}
		keepDrafts(dispatch);
		keepUnanswered(dispatch);
		if (requests.length > 0) {
			send(requests, dispatch);
		}
		if (nextGoes(now)) {
			dispatch({ kind: "sendNext" });
		}
	};
	const boxUsed = (): void => {
		if (questionReturned(now)) {
			dispatch({ kind: "boxUsed" });
		}
	};
	const follow = (query: string, seen: (matches: boolean) => Message): void => {
		const asked = root.ownerDocument.defaultView?.matchMedia?.(query);
		if (asked !== undefined) {
			now = update(now, seen(asked.matches)).workspace;
			asked.addEventListener("change", (event) => {
				dispatch(seen(event.matches));
			});
		}
	};
	follow("(prefers-color-scheme: dark)", (matches) => ({ kind: "lookSeen", look: matches ? "dark" : "light" }));
	follow("(width < 880px)", (narrow) => ({ kind: "narrow", narrow }));
	follow("(width < 520px)", (tight) => ({ kind: "tight", tight, typing: tight && inside(root.ownerDocument.activeElement, ".main input, .main textarea") }));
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
			dispatch({ kind: "drop", paths: drops?.pathsOf(bigFilesLast(Array.from(event.dataTransfer?.files ?? []), sizeOf)) ?? [] });
		}
	});
	root.addEventListener("beforeinput", (event) => {
		const field = event.target as PageElement | null;
		if (field?.value === undefined) {
			return;
		}
		const { value } = field;
		const since = typedSince.get(field);
		if (event.inputType === "historyRedo" && since?.get(sinceFathomWrote)?.at(-1) !== value) {
			event.preventDefault();
			return;
		}
		typedSince.set(field, new Map([sinceFathomWrote, ...noticesOf(now).map(({ id }) => id)].map((id) => [id, since?.get(id) ?? [value]])));
	});
	root.addEventListener("input", (event) => {
		waitsInBox = undefined;
		justLeft = undefined;
		typedElsewhere = undefined;
		const field = event.target as PageElement | null;
		const { value } = field ?? {};
		if (field === null || value === undefined) {
			return;
		}
		for (const typed of typedSince.get(field)?.values() ?? []) {
			if (event.inputType === "historyUndo") {
				typed.splice(Math.max(typed.lastIndexOf(value, -2), 0));
			}
			typed.push(value);
			let size = typed.reduce((sum, text) => sum + text.length, 0);
			while (size > typedKept) {
				size -= typed.shift()?.length ?? size;
			}
		}
	}, true);
	root.addEventListener("keydown", (event) => {
		lastKey = event.key;
		if (event.target === questionField() && /^(Arrow|Home|End)/.test(event.key ?? "")) {
			boxUsed();
		}
		if (event.key !== "Enter") {
			justLeft = undefined;
		} else if (justLeft !== undefined && (justLeft.answer ?? event.target) === event.target) {
			event.preventDefault();
			event.stopPropagation?.();
			return;
		}
		if (event.repeat !== true && event.target === waitsInBox?.box) {
			waitsInBox = undefined;
		}
		turnChatPage(root, event);
		if (inside(event.target as PageElement | null, "#review-question") && event.key?.length === 1 && event.metaKey !== true && event.ctrlKey !== true) {
			root.querySelector('.q-card [name="answer"]')?.focus({ preventScroll: false });
		}
	}, true);
	root.addEventListener("pointerdown", (event) => {
		lastKey = undefined;
		noNameField = undefined;
		if (event.target === questionField()) {
			boxUsed();
		}
		waitsInBox = undefined;
		waitsInReview &&= inside(event.target as PageElement | null, ".review-screen");
		places = undefined;
		onSignIn &&= inside(event.target as PageElement | null, signInButtons);
		if (!inside(event.target as PageElement | null, ".mode, .plus")) {
			dispatch({ kind: "modes", open: false });
			dispatch({ kind: "adding", open: undefined });
		}
		if (now.listOver && !inside(event.target as PageElement | null, ".sidebar, .sidebar-button, .popup, .menu-scrim, .toast")) {
			dispatch({ kind: "list-away" });
		}
		if (!inside(event.target as PageElement | null, ".review-screen")) {
			owed = inside(owed ?? null, ".review-screen") ? undefined : owed;
		}
	});
	root.ownerDocument.addEventListener?.("keydown", (event) => {
		const beside = openBeside(now);
		const covered = openOver(now).some((each) => each !== "making" && each !== "renaming");
		const at = event.target as PageElement | null;
		if (noNameField !== undefined) {
			const { target, typedAt } = noNameField;
			const told = saysToWait(now, target);
			const over = typedAt === undefined ? !told || !renameWaits(now, target) : !told && timeNow() - typedAt > namePause;
			noNameField = over ? undefined : noNameField;
		}
		if (noNameField !== undefined && openOver(now).length === 0) {
			const typed = noNameField.typedAt !== undefined;
			const ends = ["Enter", "Escape", "Tab"].includes(event.key ?? "") && event.repeat !== true;
			noNameField = ends ? undefined : typesWords(event) ? { ...noNameField, typedAt: timeNow() } : noNameField;
			if (typed && (event.key === "Enter" || event.key === " ")) {
				event.preventDefault();
			}
			if (!ends) {
				return;
			}
		}
		if (typesWords(event) && !inside(at, "input, textarea") && openOver(now).length === 0 && !now.listOver && !(now.tight && beside !== undefined)) {
			const box = questionField();
			box?.setSelectionRange?.(box.selectionEnd ?? 0, box.selectionEnd ?? 0, "none");
			box?.focus({ preventScroll: true });
			return;
		}
		const taken = event.defaultPrevented === true || covered || inside(event.target as PageElement | null, "input, textarea");
		if ((now.listOver || beside !== undefined) && !taken && keyName(event) === "Escape") {
			event.preventDefault();
			dispatch(now.listOver || beside === undefined ? { kind: "sidebar" } : shutting[beside]);
		}
	});
	pressOnce(root);
	root.addEventListener("scroll", () => {
		reader.scrolled(now);
	}, true);
	root.addEventListener("click", (event) => {
		pressedByKey = (event.detail ?? 0) === 0;
	}, true);
	root.addEventListener("click", (event) => {
		selectPageNumber(event.target);
	});
	root.addEventListener("focusout", (event) => {
		const field = pageNumber(event.target);
		if (field !== null && field !== root.ownerDocument.activeElement) {
			field.value = field.getAttribute("value") ?? "";
		}
	});
	typeToFindFile(root, dispatch);
	moveByKey(root, dispatch);
	let pointed = false;
	const attend = (): void => {
		const on = pointed || inside(root.ownerDocument.activeElement, ".toast");
		const held = heldByAttention(now);
		if (held !== undefined && on !== held) {
			dispatch({ kind: "attend", on });
		}
	};
	root.addEventListener("pointerover", (event) => {
		placePreview(event.target);
		pointed = inside(event.target as PageElement | null, ".toast");
		attend();
	});
	root.addEventListener("pointerout", (event) => {
		pointed = inside((event.relatedTarget ?? null) as PageElement | null, ".toast");
		attend();
	});
	root.addEventListener("focusin", (event) => {
		if (event.target === questionField()) {
			selectReturned();
		}
		owed = undefined;
		if (event.target !== noNameField?.on) {
			noNameField = undefined;
		}
		if (event.target !== waitsInBox?.box) {
			waitsInBox = undefined;
		}
		waitsInReview &&= inside(event.target as PageElement | null, ".review-screen");
		places = undefined;
		onSignIn &&= inside(event.target as PageElement | null, signInButtons);
		placePreview(event.target);
		const focused = event.target as PageElement;
		if (focused.matches?.(".aim-x:focus-visible") === true) {
			focused.closest?.(".aim")?.scrollIntoView({ block: "nearest" });
		}
		attend();
	});
	root.addEventListener("focusout", attend);
	send([{ call: "listClasses", ticket: now.classTicket }, { call: "status" }, { call: "look" }], dispatch);
	return dispatch;
}
