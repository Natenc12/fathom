import type { Citation, ExampleBody, ExamplePart, Frame, GuideHint, ImportStep, MapFile, MapTopic, ReviewClass, ReviewOutcome, ReviewTopic, SavedReply, ShownFile, SourcePicture, SourceView, Unit } from "./contract.ts";
import { addedLine, addingLine, addKey, alreadyLine, busy, cardOf, gradeLine, needsSignIn, halfTyped, wholeFile } from "./review.ts";
import type { Adding, QuizTopic, ReviewSession } from "./review.ts";
import { aimedFiles, answerComing, askingElsewhere, askingHere, cameBack, citedWords, cannotAsk, chosenTopic, boxOf, unsentWordsKept, failedHere, failedWords, fileProgress, filesToAskAgain, filesWaitFor, reviewLine, reviewWaitsFor, firstAsked, guideHere, guidesShown, guideLoading, guiding, guidingOn, mapOf, noFiles, notCovered, shownThumbnails, sitsAt, thumbKey, topicProgress, topicQuestion, topicsOf, triedOnce, unsavedElsewhere, waitingLine, chatName, chatsOf, classNamed, copyable, filesOf, hintsFor, lastAnswerIs, latestChat, listeningNow, madeUp, nothingSaid, openChat, signingIn, pagesCitedIn, pairOf, paletteResults, peekKey, pickedFilesWords, speakerNotes, stoppable, overviewOf, talkOf, unfinished, where, workedOf, lookingInFiles, foundNothing, paletteSelected, rowKey, whyNotAsked, canUndo, noticesOf, filesToAnswerFrom, mayFindMore, offeredLast, opensReady, readyShown, readyText, noSolvedProblem, signedOutHere, checkedWords, finishedWithNothingAdded, nothingToGuide, refusalText, saysSignedOut, stepsShown, uncheckedAnswer, uncheckedStep, addedFromHere, waysOnFrom, choosingHere, latestImports, importsOf, outcomesOf, queuedPaths, canWait, nextWaits, changesWait, newlyAdded, modeOf, filesInBeforeThoseUnderACard, earlierFiles, earlierWords, summaryOf, filesInBox, waitsElsewhere, askAgainHelps, filesToPick, leftOut, noFileMatches, savingAnswer } from "./workspace.ts";
import { lineAppearsAfter } from "./pacing.ts";
import { apart, blocksOf, direction, hasRightToLeft, inPieces, sourceRows, quoteParts } from "./prose.ts";
import { drawn as drawnFormula } from "./formula.ts";
import { formulasIn, hasFormula, inPlainWords } from "./latex.ts";
import type { Formula } from "./latex.ts";
import { linksIn } from "./workspace.ts";
import type { Block, Direction, PageText } from "./prose.ts";
import { edgeLimits } from "./frame.ts";
import type { Edge } from "./frame.ts";
import { dropTarget, nextLine, unansweredElsewhere, openBeside, plural, reviewEnd, shutting, sidebarShown, anotherRound, dueIn, filesCovered, hasQuestions } from "./workspace.ts";
import type { FailedAsk, GuideHow, Guided, Message, Mode, Pick as Found, Placed, Ready, Said, Tab, Target, Workspace, Toast, WaysOn, Importing } from "./workspace.ts";

export interface Point {
	x: number;
	y: number;
}

export interface Dragged {
	className: string;
	conversation: number;
}

export interface Key {
	message?: Message;
	fill?: string;
	whenEmpty?: boolean;
	submit?: boolean;
	leave?: boolean;
	outsideFields?: boolean;
	ignoresHeld?: boolean;
}

export interface Node {
	tag: string;
	key?: string;
	attrs: Readonly<Record<string, string>>;
	children: (Node | string)[];
	click?: Message;
	clickAt?: (at: Point) => Message;
	menu?: (at: Point) => Message;
	drag?: Dragged;
	drops?: (dragged: Dragged) => Message | undefined;
	submit?: (fields: Readonly<Record<string, string>>) => Message;
	input?: (value: string) => Message;
	keys?: Readonly<Record<string, Key>>;
	edge?: Edge;
	slidesAway?: true;
}

type Child = Node | string | false | undefined;

export function h(tag: string, attrs: Readonly<Record<string, string>>, ...children: Child[]): Node {
	const drawn = children.filter((child) => child !== false && child !== undefined);
	return { tag, attrs, children: tag === "textarea" ? drawn : drawn.flatMap((child) => (typeof child === "string" ? inPieces(child).map((piece) => (typeof piece === "string" ? piece : h("bdi", { dir: piece.dir }, piece.name))) : [child])) };
}

function keyed(key: string, node: Node): Node {
	return { ...node, key };
}

function keyedIf(key: string, node: Node | false): Node | false {
	return node === false ? false : keyed(key, node);
}

function withBehaviour(node: Node, behaviour: Pick<Node, "click" | "clickAt" | "menu" | "drag" | "drops" | "submit" | "input" | "keys">): Node {
	return { ...node, ...behaviour };
}

const frameIcons = {
	down: "M4 6l4 4 4-4",
	search: "M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9zM10.5 10.5l3 3",
	home: "M2.5 7 8 2.5 13.5 7v6.5h-4V10h-3v3.5h-4z",
	plus: "M8 3v10M3 8h10",
	compose: "M7 3H3v10h10V9M12 2.5l1.5 1.5L8 9.5H6.5V8z",
	sidebar: "M4 3h8a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3zM6.5 3v10",
	close: "M4 4l8 8M12 4l-8 8",
	prev: "M9.5 3.5l-4 4.5 4 4.5",
	next: "M6.5 3.5l4 4.5-4 4.5",
	mic: "M8 2a2 2 0 0 0-2 2v4a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2zM3.8 7.5a4.2 4.2 0 0 0 8.4 0M8 11.7V14",
	send: "M3.3 8 8 3.3 12.7 8M8 12.7V3.3",
} as const;

const icons = {
	...frameIcons,
	go: "M6 3l5 5-5 5",
	ask: "M2.5 3.5h11V11H7l-3.5 2.5V11h-1z",
	folder: "M2 4.5h4l1.5 1.5H14v6.5H2z",
	map: "M8 3v3M8 10v3M3.5 8h9M8 5.2a1.4 1.4 0 1 0 0 .01M3 8a1.2 1.2 0 1 0 0 .01M13 8a1.2 1.2 0 1 0 0 .01M8 11a1.4 1.4 0 1 0 0 .01",
	link: "M6.5 9.5l3-3M5 7.5 3.8 8.7a2.1 2.1 0 0 0 3 3L8 10.5M11 8.5l1.2-1.2a2.1 2.1 0 0 0-3-3L8 5.5",
	page: "M4 2h5l3 3v9H4zM9 2v3h3",
	files: "M13.3 4.7h-2a1.3 1.3 0 0 1-1.3-1.3V1.3M6 12a1.3 1.3 0 0 1-1.3-1.3V2.7A1.3 1.3 0 0 1 6 1.3h4.7l2.6 2.7v6.7A1.3 1.3 0 0 1 12 12zM2 5.1v8.5a1.1 1.1 0 0 0 1.1 1.1h6.5",
	check: "M3.5 8.5l3 3 6-7",
	warning: "M8 2.5 14 13H2zM8 6.5v3M8 11.2v.1",
	more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
	list: "M6 4h7M6 8h7M6 12h7M3 4h.01M3 8h.01M3 12h.01",
	pencil: "M10.5 2.5l3 3-7.5 7.5H3v-3z",
	trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8",
	arrow: "M2.5 8h9M8.5 4.5L12 8l-3.5 3.5",
	stop: "M4.5 4.5h7v7h-7z",
	upload: "M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10",
	uploadTray: "M8 2v8M11.3 5.3 8 2 4.7 5.3M14 10v2.7a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 12.7V10",
	undo: "M5.5 4L3 6.5 5.5 9M3 6.5h6a3.5 3.5 0 0 1 0 7H6",
	redo: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5M13.5 2.5v3h-3",
	bubble: "M6.2 13.1A5.8 5.8 0 1 0 3.2 10.5L2 14z",
	compass: "M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM10.5 5.5 9 9l-3.5 1.5L7 7z",
	book: "M8 4.5C6.7 3.4 4.8 3 2 3v9.5c2.8 0 4.7.4 6 1.5 1.3-1.1 3.2-1.5 6-1.5V3c-2.8 0-4.7.4-6 1.5zM8 4.5V14",
} as const;

type IconName = keyof typeof icons;

function icon(name: IconName, size = 16, attrs: Readonly<Record<string, string>> = {}): Node {
	return h(
		"svg",
		{ class: "icon", viewBox: "0 0 16 16", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": name in frameIcons ? "1.17" : "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", ...attrs },
		h("path", { d: icons[name] }),
	);
}

function press(label: string, click: Message, attrs: Readonly<Record<string, string>> = {}, ...children: Child[]): Node {
	return withBehaviour(h("button", { type: "button", ...attrs }, ...(children.length === 0 ? [label] : children)), { click });
}

function iconButton(name: IconName, tip: string, click: Message, attrs: Readonly<Record<string, string>> = {}): Node {
	return press(tip, click, { class: "icon-button", "aria-label": tip, "data-tip": tip, ...attrs }, icon(name));
}

function headingAt(level: number): Readonly<Record<string, string>> {
	return { role: "heading", "aria-level": String(level) };
}

function status(kind: "working" | "trouble" | "note", text: string, attrs: Readonly<Record<string, string>> = {}): Node {
	return h("p", { class: kind, role: kind === "trouble" ? "alert" : "status", ...attrs }, text);
}

type FormulaDrawn = (formula: Formula) => Child[];

function piecesOf(text: string, words: (text: string) => Child[] = (each) => [each], formula: FormulaDrawn = (each) => [drawnFormula(each)]): Child[] {
	return formulasIn(text).flatMap((piece) => (typeof piece === "string" ? words(piece) : formula(piece)));
}

function withFormulas(text: string, formula?: FormulaDrawn): Child[] {
	return beside(piecesOf(text, undefined, formula));
}

const isCite = (child: Child): child is Node => typeof child === "object" && child.attrs["class"] === "cite-wrap";
const isFormula = (child: Child): child is Node => typeof child === "object" && /^formula(?: display)?$/.test(child.attrs["class"] ?? "");
const opensBefore = /(?<=^|\s)[([{"'\u201c\u2018\u00ab]+$/;
const staysAfter = /^(?:[-\u2010\u2011'\u2019]?\p{Script=Latin}+)?[.,;:!?)\]}"'\u201d\u2019\u00bb%\u2026]*/u;

function beside(children: Child[]): Child[] {
	const drawn = children.filter((each) => each !== "");
	const left = drawn.map((each, at) => (isCite(each) && isCite(drawn[at + 1]) ? { ...each, attrs: { ...each.attrs, "data-next": "cite" } } : each));
	const placed: Child[] = [];
	const takeCites = (): Node[] => {
		const end = left.findIndex((each) => !isCite(each));
		return left.splice(0, end === -1 ? left.length : end).filter(isCite);
	};
	const cutFrom = (list: Child[], at: number, stays: RegExp): string => {
		const text = list.at(at);
		const cut = typeof text === "string" ? (stays.exec(text)?.[0] ?? "") : "";
		if (typeof text === "string" && cut !== "") {
			list.splice(at, 1, at === 0 ? text.slice(cut.length) : text.slice(0, -cut.length));
		}
		return cut;
	};
	for (let each = left.shift(); each !== undefined; each = left.shift()) {
		if (!isFormula(each)) {
			placed.push(each);
			continue;
		}
		const cites = takeCites();
		if (each.attrs["class"] === "formula display") {
			placed.push(cites.length === 0 ? each : { ...each, children: [...each.children, h("span", { class: "formula-cites" }, ...cites)] });
			continue;
		}
		const [before, after] = [cutFrom(placed, -1, opensBefore), cutFrom(left, 0, staysAfter)];
		const later = left[0] === "" ? [left.shift(), ...takeCites()].filter(isCite) : [];
		const together = [before, each, ...cites, after, ...later].filter((part) => part !== "");
		placed.push(together.length === 1 ? each : h("span", { class: "formula-end", style: `--beside: ${String(cites.length + later.length + after.length / 4)}` }, ...together));
	}
	return placed.filter((each) => each !== "");
}

function pointed(items: string[]): Node {
	return h("ul", { dir: direction(items.join("\n")) }, ...items.map((item) => h("li", {}, ...(hasRightToLeft(item) ? [h("bdi", { dir: direction(item) }, ...withFormulas(item))] : withFormulas(item)))));
}

function asked(question: string): Node {
	const lines = question.split("\n");
	return lines.length > 1 && hasRightToLeft(question)
		? h("p", { class: "question", ...headingAt(2) }, ...lines.map((line) => h("span", { class: "line", dir: "auto" }, line === "" ? "\n" : line)))
		: h("p", { class: "question", ...headingAt(2), dir: "auto" }, question);
}

function limitedTo(files: string[] = []): Node | false {
	const names = files.length > 3 ? [...files.slice(0, 2).map(apart), `${String(files.length - 2)} more files`] : files.map(apart);
	const words = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
	return files.length > 0 && h("p", { class: "limited", title: files.join("\n") }, `Asked only about ${words}`);
}

function listed(heading: string, items: string[]): Child {
	return items.length > 0 && h("div", { class: "listed" }, h("p", {}, heading), pointed(items));
}

const classColours = ["blue", "green", "violet", "orange", "pink"] as const;

const classShapes = [
	h("path", { d: "M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" }),
	h("path", { d: "M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41l-7.59-7.59a2.41 2.41 0 0 0-3.41 0Z" }),
	h("path", { d: "M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" }),
	h("circle", { cx: "12", cy: "12", r: "9.5" }),
	h("rect", { x: "3", y: "3", width: "18", height: "18", rx: "3" }),
] as const;

function colourOf(now: Workspace, name: string): string {
	const pair = pairOf(now, name);
	const round = Math.floor(pair / classShapes.length);
	return `var(--class-${classColours[(pair + round) % classColours.length] ?? classColours[0]})`;
}

function swatch(now: Workspace, name: string, size = 16): Node {
	return h(
		"svg",
		{ class: "swatch", viewBox: "0 0 24 24", width: String(size), height: String(size), style: `--swatch: ${colourOf(now, name)}`, "aria-hidden": "true" },
		classShapes[pairOf(now, name) % classShapes.length] ?? classShapes[0],
	);
}

function moreButton(label: string, target: Target): Node {
	return withBehaviour(h("button", { type: "button", class: "icon-button small more", "aria-label": label, "aria-haspopup": "menu", "data-tip": "More" }, icon("more", 14)), {
		clickAt: ({ x, y }) => ({ kind: "menu", target, x, y }),
	});
}

function renameField(label: string, value: string, refused: string | undefined): Node {
	return withBehaviour(
		h(
			"form",
			{ class: "rename" },
			withBehaviour(h("input", { name: "rename", dir: "auto", value, "aria-label": label, autocomplete: "off", spellcheck: "false" }), {
				keys: { Escape: { message: { kind: "rename-cancel" } } },
			}),
			refused !== undefined && h("p", { class: "refused", role: "alert" }, refused),
		),
		{ submit: (fields) => ({ kind: "rename", name: fields["rename"] ?? "" }) },
	);
}

function renamingChat(now: Workspace, className: string, conversation: number): boolean {
	const target = now.renaming?.target;
	return target?.kind === "chat" && target.className === className && target.conversation === conversation;
}

function nameLabel(name: string): Node {
	return h("span", { class: "label", dir: direction(name), title: name }, name);
}

function newWords(ready: readonly Ready[]): string[] {
	return [...new Set(ready.map(({ what }) => `new ${what}`))];
}

function notAnswered(count: number): string[] {
	return count === 0 ? [] : [`${counted(count, "question")} not answered`];
}

function classRow(now: Workspace, name: string, hasChats: boolean): Node {
	const here = name === now.chosen;
	const asking = answerComing(now, name);
	const open = now.expanded[name] === true;
	const due = here ? 0 : dueIn(now, name);
	const ready = readyShown(now).filter((each) => each.className === name && each.what !== "card");
	const failed = open ? 0 : unansweredElsewhere(now, name).length;
	const marks = [...(ready.length > 0 ? ["New"] : failed > 0 ? ["Not answered"] : []), ...(due > 0 && failed === 0 ? [`${String(due)} due`] : [])].join(" \u00b7 ");
	const says = [...(due > 0 ? [`${String(due)} due`] : []), ...newWords(ready), ...notAnswered(failed)];
	const target: Target = { kind: "class", name };
	const renaming = now.renaming?.target.kind === "class" && now.renaming.target.name === name;
	const goes: Message = !here ? { kind: "pick", className: name } : asking ? { kind: "tab", tab: "ask" } : { kind: "fresh", className: name };
	const parts = renaming
		? [h("div", { class: "class-toggle editing" }, swatch(now, name), renameField(`Rename ${name}`, name, now.renaming?.refused))]
		: [
				press(name, goes, { class: "class-toggle", "data-one-click": "true", ...(here ? { "aria-current": "true" } : {}), ...(says.length > 0 ? { "aria-label": [name, ...says].join(", ") } : {}) }, swatch(now, name), nameLabel(name)),
				hasChats && withBehaviour(h("button", { type: "button", class: "class-fold", "aria-expanded": String(open), "aria-label": `${open ? "Hide" : "Show"} chats in ${name}` }, icon("down", 14)), { click: { kind: "fold", className: name } }),
				marks !== "" && h("small", { class: ready.length > 0 ? "due unseen" : "due", "aria-hidden": "true" }, marks),
				moreButton(`More for ${name}`, target),
				iconButton("compose", `New chat in ${name}`, { kind: "fresh", className: name }, { class: "icon-button add", "data-tip": "New chat" }),
			];
	return withBehaviour(h("div", { class: "class-row" }, ...parts), {
		menu: ({ x, y }) => ({ kind: "menu", target, x, y }),
		drops: (dragged) => (dragged.className === name ? undefined : { kind: "move-chat", className: dragged.className, conversation: dragged.conversation, to: name }),
	});
}

interface Told {
	ready: Ready[];
	failed: number;
}

function classTree(now: Workspace, name: string): Node {
	const here = name === now.chosen;
	const open = now.expanded[name] === true;
	const chats = chatsOf(now, name);
	const view = now.lists[name]?.view;
	const { conversation, newChat } = talkOf(now, name);
	const notListed = chats.some((chat) => chat.number === conversation) ? undefined : firstAsked(now, name);
	const chatOpen = here && now.tab === "ask";
	const item = (key: string, current: boolean, attrs: Readonly<Record<string, string>>, ...children: Child[]): Node => keyed(key, h("li", { class: "chat-item", ...attrs, ...(open || current ? {} : { inert: "" }) }, ...children));
	const marked = (current: boolean): Readonly<Record<string, string>> => (current ? { "aria-current": "page" } : {});
	const underWay = (guided: Guided | undefined): boolean => guided !== undefined && guided.ended === undefined;
	const unanswered = unansweredElsewhere(now, name);
	const toldOf = (number: number | null, newChat?: number): Told => ({
		ready: now.ready.filter((each) => each.className === name && each.what !== "files" && each.what !== "card" && each.conversation === number && each.newChat === newChat),
		failed: unanswered.filter((each) => each.conversation === number && each.newChat === newChat).length,
	});
	const rowName = (label: string, guided: Guided | undefined, { ready, failed }: Told): Readonly<Record<string, string>> => ({ "aria-label": [`Chat: ${label}`, ...(underWay(guided) ? ["Guide me, not finished"] : []), ...newWords(ready), ...notAnswered(failed)].join(", ") });
	const tag = (guided: Guided | undefined, { ready, failed }: Told): Child => {
		const mark = (name: string, words: string): Node => h("small", { class: name, "aria-hidden": "true" }, words);
		return failed > 0 ? mark("unanswered", "Not answered") : ready.length > 0 ? mark("unseen", "New") : underWay(guided) && mark("guiding", "Guide me");
	};
	const guideOpen = chatOpen ? undefined : guideHere(now, name);
	const chatRow = (chat: { number: number; firstQuestion: string; title: string | null }): Node => {
		const label = chatName(chat);
		const current = chatOpen && chat.number === conversation;
		const target: Target = { kind: "chat", className: name, conversation: chat.number };
		const guided = current ? undefined : guidesShown(now).find((each) => each.className === name && each.conversation === chat.number);
		const parts = renamingChat(now, name, chat.number)
			? [h("div", { class: "chat-row editing" }, renameField(`Rename ${label}`, label, undefined))]
			: [
					press(label, { kind: "chat", className: name, conversation: chat.number }, { class: "chat-row", "data-one-click": "true", ...rowName(label, guided, toldOf(chat.number)), ...marked(current) }, nameLabel(label), tag(guided, toldOf(chat.number))),
					moreButton(`More for ${label}`, target),
				];
		return withBehaviour(item(`chat-${String(chat.number)}`, current, { draggable: "true" }, ...parts), {
			menu: ({ x, y }) => ({ kind: "menu", target, x, y }),
			drag: { className: name, conversation: chat.number },
		});
	};
	const rows = [
		notListed !== undefined &&
			item("not-listed", chatOpen, {}, press(notListed, here ? { kind: "tab", tab: "ask" } : { kind: "pick", className: name }, { class: "draft-row", ...rowName(notListed, guideOpen, toldOf(conversation, newChat)), ...marked(chatOpen) }, nameLabel(notListed), tag(guideOpen, toldOf(conversation, newChat)))),
		...unsavedElsewhere(now, name).map(({ newChat, question, guided }) =>
			item(`unsaved-${String(newChat)}`, false, {}, press(question, { kind: "unsaved-chat", className: name, newChat }, { class: "draft-row", "data-one-click": "true", ...rowName(question, guided, toldOf(null, newChat)) }, nameLabel(question), tag(guided, toldOf(null, newChat)))),
		),
		...chats.map(chatRow),
	].filter((row) => row !== false);
	return keyed(
		`class-${name}`,
		h(
			"li",
			{ class: "class", "data-open": String(open), ...(here ? { "data-chosen": "true" } : {}) },
			classRow(now, name, rows.length > 0),
			rows.length > 0 && h("ul", { class: "chats" }, ...rows),
			(open || here) && view !== undefined && view.shown !== "conversations" && status("trouble", view.message),
		),
	);
}

function makeForm(now: Workspace): Node {
	return withBehaviour(
		h(
			"form",
			{ class: "make" },
			withBehaviour(h("input", { name: "name", dir: "auto", placeholder: "Class name, like Hydrology", "aria-label": "New class name", autocomplete: "off", "data-autofocus": "true" }), {
				input: (name) => ({ kind: "naming", name }),
				keys: { Escape: { message: { kind: "making", open: false } } },
			}),
			now.refusedName !== undefined && h("p", { class: "refused", role: "alert" }, now.refusedName),
		),
		{ submit: (fields) => ({ kind: "make", name: fields["name"] ?? "" }) },
	);
}

function comingClasses(now: Workspace): Node | false {
	const names = [...(changesWait(now) ? now.namesSent : []), ...now.namesWaiting];
	return names.length > 0 && h("ul", { class: "coming", "aria-label": "Classes made once Fathom has finished what it is doing" }, ...names.map((name) => h("li", {}, h("span", { class: "coming-shape", "aria-hidden": "true" }), nameLabel(name), h("small", {}, "Waiting"))));
}

function stopWords(now: Workspace): string {
	const [current, waiting] = [unfinished(now) ? now.importing?.className : undefined, queuedPaths(now).length];
	const also = waiting === 0 ? "" : `${current === undefined ? "" : ", and "}${counted(waiting, "waiting file")}`;
	return `Stop adding ${current === undefined ? "" : `files to ${apart(current)}`}${also}`;
}

function stopsOnFiles(now: Workspace, className: string): boolean {
	return unfinished(now) ? now.importing?.className === className : queuedPaths(now, className).length > 0;
}

function importLine(now: Workspace): Node | false {
	const waiting = queuedPaths(now).length;
	const importing = unfinished(now) ? now.importing : undefined;
	const className = importing?.className ?? now.queue.find((each) => queuedPaths(now, each.className).length > 0)?.className;
	if (className === undefined || (now.tab === "files" && now.chosen !== undefined && stopsOnFiles(now, now.chosen))) {
		return false;
	}
	const done = importing?.steps.reduce((sum, step) => sum + (step.step === "finished" ? 1 : step.step === "read" ? step.number / step.of / 2 : step.step === "ready" ? 0.5 + step.percent / 200 : 0), 0) ?? 0;
	const holds = filesWaitFor(now);
	const words = now.stopping ? "Stopping\u2026" : importing === undefined ? `${counted(waiting, "file")} waiting` : [holds === undefined ? progressWords(importing) : `${counted(importing.paths.length, "file")} waiting for ${holds}`, waiting > 0 && holds !== undefined ? `${String(waiting)} more` : waiting > 0 && `${String(waiting)} waiting`].filter((part) => part !== false).join(" \u00b7 ");
	return h(
		"div",
		{ class: "adding" },
		h("span", { class: "adding-words" }, h("span", { class: "adding-name", title: `Adding files to ${apart(className)}` }, holds === undefined ? "Adding to " : "Files for ", h("b", { dir: direction(className) }, className)), h("small", {}, words)),
		press("Stop", { kind: "stop" }, { class: "act", "aria-label": stopWords(now), title: stopWords(now), ...(stoppedAlready(now) ? { disabled: "" } : {}) }),
		h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round((100 * done) / (importing?.paths.length ?? 1)))}%` })),
	);
}

function stoppedAlready(now: Workspace): boolean {
	return now.stopping !== undefined && now.queue.length === 0;
}

function progressWords(importing: Importing): string {
	return `${String(Math.max(1, importing.steps.length))} of ${counted(importing.paths.length, "file")}`;
}

function joined(): Node {
	return h("div", { class: "joined", "aria-hidden": "true" });
}

function sidebar(now: Workspace): Node {
	const { classes, chosen } = now;
	const names = classNamed(now);
	return h(
		"aside",
		{ class: "sidebar", id: "side", "aria-label": "Sidebar", ...(sidebarShown(now) ? {} : { inert: "" }) },
		press("Search", { kind: "search", open: true }, { class: "search" }, icon("search"), h("span", { class: "label" }, "Search")),
		h("div", { class: "home-place" }, chosen === undefined && joined(), press("Home", { kind: "home" }, { class: "nav-row", ...(chosen === undefined ? { "aria-current": "page" } : {}) }, icon("home"), h("span", { class: "label" }, "Home"))),
		h("div", { class: "section-head" }, h("span", {}, "Classes"), iconButton("plus", "New class", { kind: "making", open: true })),
		now.making && makeForm(now),
		keyedIf("coming", comingClasses(now)),
		classes === undefined && h("p", { class: "working" }, "Opening your library…"),
		h("div", { class: "tree-place" }, chosen !== undefined && joined(), h("nav", { class: "tree", "aria-label": "Classes" }, h("ul", {}, ...names.map((name) => classTree(now, name))))),
		keyedIf("adding", sidebarShown(now) && importLine(now)),
		keyedIf("claude-foot", claudeFoot(now)),
	);
}

export const addressMeans = (address: string): string => `Claude\u2019s own settings on this Mac send your questions through ${address}.`;

function claudeFoot(now: Workspace): Node | false {
	const { claude } = now;
	if (claude === undefined || claude.state === "unused") {
		return false;
	}
	const dot = h("span", { class: "dot", "aria-hidden": "true" });
	if (signingIn(now)) {
		return h("div", { class: "claude-foot signing-in" }, dot, h("span", {}, "Signing in\u2026"));
	}
	switch (claude.state) {
		case "ready":
			return h("div", { class: "claude-foot ready" }, dot, h("span", {}, "Claude ready", claude.email !== null && h("span", { class: "who", title: claude.email }, claude.email), claude.address !== undefined && h("span", { class: "who through", title: addressMeans(claude.address) }, `through ${claude.address}`)));
		case "signed-out":
			return h("div", { class: "claude-foot signed-out" }, dot, h("span", {}, "Not signed in"), press("Sign in", { kind: "signIn" }, { class: "act" }));
		case "unknown":
			return h("div", { class: "claude-foot unknown", role: "status" }, dot, h("span", {}, "Couldn\u2019t check"), press("Try again", { kind: "recheck" }, { class: "act", ...(now.checking ? { disabled: "" } : {}) }));
	}
}

export const signedOutBanner = "Fathom can\u2019t answer yet: Claude isn\u2019t signed in on this Mac.";
export const signInUnfinished = "Fathom can\u2019t answer yet: the sign-in to Claude didn\u2019t finish.";
export const signInWaiting = "Finish signing in on the Claude page in your browser. Fathom carries on by itself.";

function claudeBanner(now: Workspace): Node | false {
	if (signingIn(now)) {
		return h(
			"div",
			{ class: "banner sign-in signing-in" },
			h("span", { class: "dot", "aria-hidden": "true" }),
			h("p", { role: "status" }, signInWaiting),
			now.signIn === "running" && h("div", { class: "banner-buttons" }, press("Open the page again", { kind: "signInAgain" }, { class: "quiet-button" }), press("Cancel", { kind: "cancelSignIn" }, { class: "quiet-button" })),
		);
	}
	if (now.signIn === "failed") {
		return h("div", { class: "banner sign-in" }, icon("warning", 16), h("p", { role: "alert" }, signInUnfinished), !signedOutHere(now) && press("Try again", { kind: "signIn" }, { class: "primary-small" }));
	}
	if (saysSignedOut(now)) {
		return h("div", { class: "banner sign-in" }, icon("warning", 16), h("p", { role: "alert" }, signedOutBanner), press("Sign in to Claude", { kind: "signIn" }, { class: "primary-small" }));
	}
	return false;
}

function signInFirst(now: Workspace, again: Node): Node {
	const look = { class: again.attrs["class"] ?? "", "data-sign-in": "" };
	if (signingIn(now)) {
		return h("button", { type: "button", ...look, disabled: "" }, "Signing in\u2026");
	}
	return now.claude?.state === "ready" ? { ...again, attrs: { ...again.attrs, ...look } } : press("Sign in to Claude", { kind: "signIn" }, look);
}

const tabs: { tab: Tab; label: string; shortcut: string; glyph: keyof typeof actGlyphs }[] = [
	{ tab: "ask", label: "Ask", shortcut: "⌘1", glyph: "ask" },
	{ tab: "review", label: "Review", shortcut: "⌘2", glyph: "again" },
	{ tab: "map", label: "Map", shortcut: "⌘3", glyph: "pin" },
	{ tab: "files", label: "Files", shortcut: "⌘4", glyph: "folder" },
];

function titleLine(now: Workspace, className: string): Node[] {
	const named = sidebarShown(now) ? [] : [swatch(now, className), keyed("class-name", h("span", { class: "class-name", dir: direction(className), title: className }, className))];
	const chat = now.tab === "ask" ? openChat(now, className) : undefined;
	if (chat === undefined) {
		return named;
	}
	const { title, saved } = chat;
	const label = h("span", { class: "label", dir: direction(title) }, title);
	return [
		...named,
		...(named.length > 0 ? [keyed("slash", h("span", { class: "slash", "aria-hidden": "true" }, "/"))] : []),
		saved === undefined
			? h("span", { class: "chat-name", title }, label)
			: withBehaviour(h("button", { type: "button", class: "chat-name", "data-one-click": "true", "aria-haspopup": "menu", title }, label, icon("down", 14)), {
					clickAt: ({ x, y }) => ({ kind: "menu", target: { kind: "chat", className, conversation: saved }, x, y }),
				}),
	];
}

function header(now: Workspace): Node {
	const { chosen } = now;
	const crumb = h("div", { class: "crumb" }, ...(chosen === undefined ? [] : titleLine(now, chosen)));
	const tabBar =
		chosen === undefined
			? false
			: h(
					"div",
					{ class: "tabs", role: "tablist", "aria-label": "Views" },
					...tabs.map(({ tab, label, shortcut, glyph }) => {
						const due = tab === "review" ? dueIn(now, chosen) : 0;
						const says = (between: string): string => (due === 0 ? label : `${label}${between}${String(due)} due`);
						return press(label, { kind: "tab", tab }, { class: "tab", role: "tab", "data-one-click": "true", "aria-selected": String(tab === now.tab), tabindex: tab === now.tab ? "0" : "-1", "aria-label": says(", "), "data-tip": `${says(" \u00b7 ")}  ${shortcut}` }, actGlyph(glyph, 16));
					}),
				);
	const actions = h(
		"div",
		{ class: "head-actions" },
		keyedIf("new-chat", chosen !== undefined && !sidebarShown(now) && iconButton("compose", "New chat  ⌘N", { kind: "fresh" }, { "aria-label": "New chat", "data-one-click": "true" })),
	);
	return h("header", { class: "head" }, crumb, keyedIf("tabs", tabBar), actions);
}

function preview(now: Workspace, className: string, citation: Citation): Node {
	const peek = now.peeks[peekKey(className, citation.passageId)];
	const excerpt = peek?.shown === "source" ? citedWords(peek.marked) : undefined;
	return h(
		"span",
		{ class: "preview", dir: "ltr", role: "tooltip", "data-side": "above" },
		h("span", { class: "preview-where" }, h("b", { dir: direction(citation.file) }, citation.file), ` · ${where(citation)}`),
		excerpt !== undefined && excerpt !== "" && h("q", { class: "preview-text", dir: direction(excerpt) }, excerpt),
	);
}

function citeButton(now: Workspace, className: string, citation: Citation, reply: number): Node {
	const at = (place: { reply: number; citation?: Citation } | undefined): boolean => place?.reply === reply && place.citation?.number === citation.number;
	return h(
		"span",
		{ class: "cite-wrap", "data-words": ` [${String(citation.number)}]` },
		press(
			String(citation.number),
			{ kind: "open", reply, citation },
			{
				class: "cite",
				"aria-label": `Source ${String(citation.number)}: ${citation.file}, ${where(citation)}`,
				"aria-pressed": String(at(now.reading)),
				...(at(now.returnTo) ? { "data-return": "true" } : {}),
			},
		),
		preview(now, className, citation),
	);
}

function paragraphsOf(text: string): string[] {
	return text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== "");
}

type Linked = (text: string, isCode?: boolean) => Child[];

function linker(now: Workspace, className: string, said: Pick<SavedReply, "plainBrackets" | "citations">, index: number): Linked {
	let bracket = -1;
	const cited = (mark: string): Node | undefined => {
		bracket += 1;
		const plain = said.plainBrackets?.includes(bracket) ?? false;
		const citation = plain ? undefined : said.citations.find((each) => `[${String(each.number)}]` === mark.trimStart());
		return citation && citeButton(now, className, citation, index);
	};
	const words = (text: string): Child[] => text.split(/((?<! ) *\[\d+\])/).map((piece, at) => (at % 2 === 0 ? piece : (cited(piece) ?? piece)));
	const formula = ({ tex, display }: Formula): Child[] => {
		const cites: Node[] = [];
		const alone = tex.replace(/\[\d+\]/g, (mark) => {
			const cite = cited(mark);
			cites.push(...(cite === undefined ? [] : [cite]));
			return cite === undefined ? mark : "";
		});
		return [drawnFormula({ tex: alone, display }), ...cites];
	};
	return (text, isCode) => beside(isCode === true ? words(text) : piecesOf(text, words, formula));
}

function wordsIn(blocks: Block[]): string {
	return blocks.map((block) => (block.kind === "list" ? wordsIn(block.items.flatMap((item) => item.blocks)) : block.kind === "text" ? block.text : "")).join("\n");
}

function written(blocks: Block[], linked: Linked, side?: Direction): Node[] {
	return blocks.map((block) => {
		if (block.kind === "text") {
			return h("p", { class: "text", dir: direction(block.text) }, ...linked(block.text));
		}
		if (block.kind === "code") {
			return h("pre", { class: "code", dir: "ltr", role: "group", "aria-label": "Code" }, h("code", {}, ...linked(block.text, true)));
		}
		const numbered = block.items[0]?.number !== undefined;
		const bullets = side ?? direction(wordsIn(block.items.flatMap((item) => item.blocks)));
		return h(numbered ? "ol" : "ul", { class: "points", dir: bullets }, ...block.items.map(({ number, blocks: inside }) => h("li", number === undefined ? {} : { value: String(number) }, ...written(inside, linked, bullets))));
	});
}

function copiedNow(now: Workspace, className: string, index: number): boolean {
	return now.copied?.className === className && now.copied.conversation === talkOf(now, className).conversation && now.copied.reply === index;
}

function copyButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	if (!copyable(reply)) {
		return false;
	}
	const done = copiedNow(now, className, index);
	return actButton(done ? "Copied" : "Copy", { kind: "copy", reply: index }, done ? "check" : "copy");
}

function firstCitedWithWords(reply: SavedReply): Citation | undefined {
	return reply.citations.find((each) => !each.passageId.startsWith("page:")) ?? reply.citations[0];
}

function reviewButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	const cited = firstCitedWithWords(reply);
	if (!copyable(reply) || cited === undefined) {
		return false;
	}
	const line = now.review.adds[addKey(className, cited.passageId)];
	const settled = line === addedLine || line === alreadyLine;
	const failed = line !== undefined && !settled && line !== addingLine;
	return actButton(line ?? "Add to Review", { kind: "review", message: { kind: "add", className, passageId: cited.passageId } }, settled ? "check" : failed ? "warning" : "review", { "data-adds": String(index), ...(failed ? { "data-state": "failed" } : {}) });
}

function addingTo(now: Workspace, className: string, reply: SavedReply): Adding | undefined {
	const cited = firstCitedWithWords(reply);
	return cited === undefined ? undefined : now.review.adding[addKey(className, cited.passageId)];
}

function stopAddButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	const cited = firstCitedWithWords(reply);
	const adding = addingTo(now, className, reply);
	if (!copyable(reply) || cited === undefined || adding === undefined) {
		return false;
	}
	const name = adding.stopping === undefined ? "Stop adding to Review" : "Stopping…";
	return keyed("stop-add", press(name, { kind: "review", message: { kind: "stopAdd", className, passageId: cited.passageId, reply: index } }, { class: "stop-check", "data-one-click": "true", "aria-label": name, "data-tip": name, "data-tip-above": "", ...(adding.stopping === undefined ? {} : { disabled: "" }) }, icon("stop", 14)));
}

function sitsButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	return sitsAt(now, className, reply) !== undefined && actButton("Where this sits", { kind: "sits", reply: index }, "pin", { "aria-label": "Where this sits on the Map", ...(now.returnTo?.reply === index && now.returnTo.citation === undefined ? { "data-return": "true" } : {}) });
}

function guideButton(now: Workspace, className: string, reply: SavedReply): Child {
	return copyable(reply) && actButton("Guide me through this", { kind: "guideStart", question: reply.understoodAs ?? reply.question, fromAnswer: true }, "guide", cannotAsk(now, className) ? { disabled: "" } : {});
}

const actGlyphs = {
	ask: [h("path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" })],
	again: [h("path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }), h("path", { d: "M21 3v5h-5" }), h("path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }), h("path", { d: "M8 16H3v5" })],
	folder: [h("path", { d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" })],
	copy: [h("rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }), h("path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" })],
	review: [h("path", { d: "M8 12h8" }), h("path", { d: "M12 8v8" }), h("circle", { cx: "12", cy: "12", r: "10" })],
	check: [h("path", { d: "M20 6 9 17l-5-5" })],
	warning: [h("path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }), h("path", { d: "M12 9v4" }), h("path", { d: "M12 17h.01" })],
	pin: [h("path", { d: "M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z" }), h("path", { d: "M15 5.764v15" }), h("path", { d: "M9 3.236v15" })],
	open: [h("path", { d: "M7 7h10v10" }), h("path", { d: "M7 17 17 7" })],
	guide: [h("path", { d: "m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z" }), h("circle", { cx: "12", cy: "12", r: "10" })],
} as const;

function actGlyph(glyph: keyof typeof actGlyphs, size: number): Node {
	return h("svg", { viewBox: "0 0 24 24", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "icon" }, ...actGlyphs[glyph]);
}

function actButton(name: string, click: Message, glyph: keyof typeof actGlyphs, attrs: Readonly<Record<string, string>> = {}): Node {
	return press(name, click, { "aria-label": name, "data-tip": name, "data-tip-above": "", ...attrs }, actGlyph(glyph, 14));
}

export function askedWords(iso: string, now: Workspace): string {
	const then = Date.parse(iso);
	if (now.clock === undefined || Number.isNaN(then)) {
		return "";
	}
	const minutes = Math.max(0, Math.floor((now.clock.at - then) / 60_000));
	if (minutes < 1) {
		return "Just now";
	}
	if (minutes < 60) {
		return `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} ago`;
	}
	const day = (at: number): number => {
		const date = new Date(at);
		return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
	};
	const calendarDays = day(now.clock.at) - day(then);
	if (calendarDays < 1) {
		const hours = Math.floor(minutes / 60);
		return `${String(hours)} ${hours === 1 ? "hour" : "hours"} ago`;
	}
	return calendarDays === 1 ? "Yesterday" : new Date(then).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(new Date(then).getFullYear() === new Date(now.clock.at).getFullYear() ? {} : { year: "numeric" }) });
}

function actsRow(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	const buttons = [copyButton(now, className, index, reply), reviewButton(now, className, index, reply), sitsButton(now, className, index, reply), guideButton(now, className, reply), stopAddButton(now, className, index, reply)];
	const asked = askedWords(reply.askedAt, now);
	const cited = firstCitedWithWords(reply);
	const announced = copiedNow(now, className, index) ? "Copied" : cited === undefined ? "" : addingTo(now, className, reply)?.stopping !== undefined ? "Stopping…" : (now.review.adds[addKey(className, cited.passageId)] ?? "");
	return buttons.some((each) => each !== false) && h("div", { class: "answer-acts" }, ...buttons, asked !== "" && h("span", { class: "asked-at" }, asked), h("span", { class: "sr-only", role: "status", "aria-live": "polite" }, announced));
}

function worked(now: Workspace, className: string, part: ExamplePart, reply: SavedReply, index: number): Child[] {
	const blocks = blocksOf(part.text);
	const last = blocks.at(-1);
	const ending = last?.kind === "text" ? last.text : "";
	const cited = part.citations.flatMap((number) => reply.citations.filter((each) => each.number === number));
	return [...written(ending === "" ? blocks : blocks.slice(0, -1), (text, isCode) => (isCode === true ? [text] : withFormulas(text))), (ending !== "" || cited.length > 0) && h("p", { class: "text", dir: direction(ending) }, ...beside([...piecesOf(ending), ...cited.map((each) => citeButton(now, className, each, index))]))];
}

function tryBox(now: Workspace, className: string, index: number, unsaved: boolean): Node | false {
	const { attempt, trying, typed = "", checked } = workedOf(now, className, index);
	if (!trying && attempt === undefined) {
		return false;
	}
	const pending = attempt !== undefined && attempt.view === undefined;
	const stopWords = attempt?.stopping === undefined ? "Stop checking" : "Stopping…";
	const view = attempt?.view;
	const right = view?.shown === "checked" && view.verdict === "correct";
	const halfTyped = !pending && !unsaved && typed.trim() !== "" && (attempt === undefined || typed !== checked);
	const result =
		view === undefined
			? false
			: view.shown !== "checked"
				? h("span", { class: "try-result trouble" }, view.message)
				: right
					? h("span", { class: "try-result correct" }, icon("check", 14), checkedWords(view))
					: h("span", { class: "try-result missed" }, hasFormula(view.feedback) ? h("span", {}, ...withFormulas(checkedWords(view))) : checkedWords(view));
	return h(
		"div",
		{ class: "try" },
		!right &&
			withBehaviour(
				h(
					"form",
					{ class: "try-form" },
					withBehaviour(h("input", { name: `answer-${String(index)}`, class: "tryi", dir: "auto", value: typed, placeholder: unsaved ? "Not saved, so it cannot be checked" : "Your answer", autocomplete: "off", "aria-label": "Your answer", ...(halfTyped ? { "data-half-typed": "" } : {}), ...(unsaved ? { disabled: "" } : {}) }), {
						input: (answer) => ({ kind: "tried", reply: index, answer }),
						keys: { Enter: { submit: true, ignoresHeld: true } },
					}),
					pending && keyed("stop-try", press(stopWords, { kind: "stopTry", reply: index }, { class: "quiet-button stop-check", "data-one-click": "true", "aria-label": stopWords, "data-tip": stopWords, "data-tip-above": "", ...(attempt.stopping !== undefined ? { disabled: "" } : {}) }, icon("stop", 14), h("span", { class: "stop-words" }, stopWords))),
					h("button", { type: "submit", class: "main-button check-button", "data-one-click": "true", ...(pending || unsaved ? { disabled: "" } : {}) }, pending ? "Checking…" : "Check"),
					pending && h("span", { class: "sr-only", role: "status" }, attempt.stopping !== undefined ? "Stopping…" : ""),
				),
				{ submit: (fields) => ({ kind: "check", reply: index, answer: fields[`answer-${String(index)}`] ?? "" }) },
			),
		result,
	);
}

function workedStep(now: Workspace, className: string, reply: SavedReply, index: number, part: ExamplePart, label: string, shown: boolean, entering: string | undefined): TrackStep {
	const answer = label === "=";
	if (!shown) {
		return {
			mark: answer ? "answer" : "hidden",
			label,
			body: h("div", { class: "worked-step" }, h("span", { class: "sr-only" }, answer ? "Answer, not shown yet" : `Step ${label}, not shown yet`), h("span", { class: "worked-bar", "aria-hidden": "true" })),
		};
	}
	return {
		mark: "shown",
		label,
		body: h("div", { class: `worked-step${answer ? " worked-answer" : ""}`, role: "group", "aria-label": answer ? "Answer" : `Step ${label}`, ...(entering === undefined ? {} : { "data-enter": entering }) }, answer && h("span", { class: "sr-only" }, "Answer: "), ...worked(now, className, part, reply, index)),
	};
}

function exampleView(now: Workspace, className: string, reply: SavedReply, example: ExampleBody, index: number, unsaved: boolean): Node {
	const made = example.kind === "practice";
	const total = example.steps.length;
	const progress = workedOf(now, className, index);
	const { attempt, trying } = progress;
	const solved = attempt?.view?.shown === "checked" && attempt.view.verdict === "correct";
	const shown = stepsShown(example, progress);
	const count = `${String(total)} ${total === 1 ? "step" : "steps"}`;
	const next = shown < total ? `Show step ${String(shown + 1)}` : "Show the answer";
	const key = `${className}-${String(index)}`;
	const steps = [
		...example.steps.map((step, at) => workedStep(now, className, reply, index, step, String(at + 1), at < shown, at === shown - 1 && at > 0 ? `step-${key}-${String(at)}` : undefined)),
		workedStep(now, className, reply, index, example.answer, "=", shown > total, shown > total ? `answer-${key}` : undefined),
	];
	return h(
		"div",
		{ class: `worked ${made ? "made-up" : "from-files"}`, ...(made ? { role: "group", "aria-label": "Practice problem" } : {}) },
		h("p", { class: "worked-top", ...(made ? headingAt(2) : {}) }, `${made ? "Try one more" : "Worked example"} · ${count}`),
		made && h("p", { class: "made-up-label" }, icon("warning", 13), `${madeUp} · no page to check it against`),
		h("div", { class: "soft-panel worked-problem" }, ...worked(now, className, example.problem, reply, index)),
		tracker(steps, false),
		h(
			"div",
			{ class: "worked-acts" },
			shown <= total && press(next, { kind: "reveal", reply: index }, { class: "main-button reveal" }, next),
			!solved && !trying && attempt === undefined && press("Work it out yourself", { kind: "workOut", reply: index }, { class: "outline-button work-out" }, icon("pencil", 14), "Work it out yourself"),
			shown < total && press("Show the answer", { kind: "reveal", reply: index, all: true }, { class: "show-answer" }, "Show the answer"),
		),
		tryBox(now, className, index, unsaved),
	);
}

function practiceRow(now: Workspace, className: string, reply: SavedReply, index: number): Child {
	const unsaved = talkOf(now, className).conversation === null;
	return (
		reply.example?.kind === "example" &&
		h(
			"div",
			{ class: "practice-row" },
			press("Practice problem", { kind: "practice", reply: index }, { class: "outline-button practice-button", "aria-label": "Practice problem, made up by Claude", ...(unsaved || cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("plus", 14), "Practice problem"),
			h("span", { class: "practice-note" }, unsaved ? "Not saved, so it cannot have a practice problem" : "Made up by Claude, no page to check it against"),
		)
	);
}

function shortPlace(citation: Citation): string {
	return citation.unit === "page" ? `p. ${String(citation.pageOrSlide)}` : where(citation);
}

function sourcesRow(now: Workspace, index: number, said: Said, after: Child[] = [], below: Child[] = []): Child {
	return sourcesFold(now, index, said.reply.citations, said.sourcesOpen === true, { kind: "sources", reply: index }, after, below);
}

function sourcesFold(now: Workspace, index: number, citations: readonly Citation[], open: boolean, toggle: Message, after: Child[] = [], below: Child[] = []): Child {
	if (citations.length === 0 && after.length === 0) {
		return false;
	}
	const files = [...new Set(citations.map((citation) => citation.file))];
	const count = `${String(citations.length)} ${citations.length === 1 ? "source" : "sources"}`;
	const line = press(
		count,
		toggle,
		{ class: "sources-line", "aria-expanded": String(open), "aria-label": count },
		h("b", {}, count),
		h("span", { class: "dot", "aria-hidden": "true" }, "\u00b7"),
		h("span", { class: "names" }, files.map(apart).join(", ")),
		icon("down", 14),
	);
	const pill = (citation: Citation): Node => {
		const reading = now.reading?.reply === index && now.reading.citation.number === citation.number;
		return h(
			"li",
			{},
			press(
				`${String(citation.number)}  ${citation.file}, ${where(citation)}`,
				{ kind: "open", reply: index, citation },
				{ class: "source-pill", "aria-pressed": String(reading), "aria-label": `Source ${String(citation.number)}: ${citation.file}, ${where(citation)}` },
				h("span", { class: "pill-tag" }, String(citation.number)),
				h("span", { class: "pill-file", dir: direction(citation.file), title: citation.file }, citation.file),
				h("span", { class: "pill-place" }, shortPlace(citation)),
			),
		);
	};
	return h(
		"div",
		{ class: "sources-fold" },
		h("div", { class: "sources-top" }, citations.length > 0 && line, ...after),
		open && citations.length > 0 && h("ul", { class: "sources", "aria-label": "Sources" }, ...citations.map(pill)),
		...below,
	);
}

function importHere(now: Workspace, className: string, batch: number): Child[] {
	if (now.queue.some((each) => each.className === className && each.batch === batch)) {
		return [h("p", { class: "working" }, "Waiting for other files to be added first\u2026")];
	}
	const importing = importsOf(now, className).find((each) => each.batch === batch);
	if (importing === undefined) {
		return [];
	}
	if (importing.result !== undefined) {
		return [importSummary(now, className, [importing]) || troubleNote([importing]), earlierNote(now, className), partlyRead(now, className, [importing])];
	}
	const holds = filesWaitFor(now);
	if (holds !== undefined) {
		return [h("div", { class: "import-here" }, h("p", { class: "working" }, h("span", {}, `Waiting for ${holds} to finish\u2026`)), stopAdding(now, "Stop adding"))];
	}
	const total = String(importing.paths.length);
	const finished = importing.steps.filter((step) => step.step === "finished").length;
	const count = h("span", { class: "read-count", "data-widest": total }, h("span", {}, String(finished)));
	return [
		h("div", { class: "import-here" }, h("p", { class: "working" }, h("span", {}, "Adding files: ", count, ` of ${total} read\u2026`)), stopAdding(now, "Stop adding")),
		partlyRead(now, className, [importing]),
	];
}

function stopAdding(now: Workspace, ...children: Child[]): Node {
	return press("Stop adding", { kind: "stop" }, { class: "quiet-button", "aria-label": stopWords(now), title: stopWords(now), ...(stoppedAlready(now) ? { disabled: "" } : {}) }, ...children);
}

function partlyAnswered(now: Workspace, className: string, said: Said, index: number): { line: Child[]; box: Child[] } {
	const open = said.gapsOpen === true;
	const again = mayFindMore(now, className, said);
	const line = press(
		"Partly answered",
		{ kind: "gaps", reply: index },
		{ class: "partly-line", "aria-expanded": String(open), "aria-label": "Partly answered from your files" },
		h("span", {}, "Partly answered"),
		icon("down", 14),
	);
	const box = keyedIf(
		`gaps-${String(index)}`,
		open && h("div", { class: "partly-box" }, h("p", { class: "partly-title" }, notCovered(said.reply, again)), pointed(said.reply.gaps), askAgainHelps(now, className, said) && askAgain(now, className, { kind: "reaskRefused", reply: index }), leftOut(now, className, said) && askAll(now, className, { kind: "reaskRefused", reply: index, all: true })),
	);
	return { line: [line], box: [box] };
}

function askAgain(now: Workspace, className: string, message: Message): Node {
	return press("Ask again", message, { class: "again-button", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("redo", 14), "Ask again");
}

function askAll(now: Workspace, className: string, message: Message): Node {
	const { length } = filesInBeforeThoseUnderACard(now, className);
	const words = length === 1 ? "Ask your other file" : `Ask all ${counted(length, "file")}`;
	return press(words, message, { class: "again-button", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("files", 14), words);
}

function answerNow(now: Workspace, className: string, message: Message, filesGone: boolean): Node {
	return press("Answer now", message, { class: "again-button", ...(cannotAsk(now, className) || filesGone ? { disabled: "" } : {}) }, "Answer now");
}

function addThatCover(now: Workspace, reply: number, question: string): Node {
	return press("Add files that cover it", { kind: "addHere", reply, question }, { class: "cover-button", ...(now.choosing !== undefined ? { disabled: "" } : {}) }, icon("plus", 14), "Add files that cover it");
}

function addedUnder(now: Workspace, className: string, reply: number, question?: string): Child[] {
	return [
		choosingHere(now, className, reply, question) && h("p", { class: "working", role: "status" }, "Choose PDF or PowerPoint files to add\u2026"),
		...(now.addedFrom !== undefined && addedFromHere(now, className, reply, question) ? importHere(now, className, now.addedFrom.batch) : []),
	];
}

function replyView(now: Workspace, className: string, said: Said, index: number, fresh: boolean): Node {
	const { reply, unsaved } = said;
	const partly = reply.state === "PARTIAL" && reply.example === null ? partlyAnswered(now, className, said, index) : undefined;
	const offersAskAgain = reply.state === "INTEGRITY_FLAGGED" || ((reply.state === "REFUSAL" || (partly !== undefined && said.gapsOpen === true)) && mayFindMore(now, className, said));
	const found: Child[] = reply.state === "REFUSAL"
		? [
				h("p", { class: "text" }, refusalText(now, className, said)),
				h(
					"div",
					{ class: "refused-acts" },
					noSolvedProblem(said) && answerNow(now, className, { kind: "answerInstead", reply: index }, filesToAnswerFrom(now, className, said) === undefined),
					leftOut(now, className, said) && askAll(now, className, { kind: "reaskRefused", reply: index, all: true }),
					askAgainHelps(now, className, said) && askAgain(now, className, { kind: "reaskRefused", reply: index }),
					addThatCover(now, index, reply.question),
				),
				...addedUnder(now, className, index, reply.question),
			]
		: reply.state === "INTEGRITY_FLAGGED"
			? [
					h("p", { class: "text" }, `${uncheckedAnswer} Your files may still cover it. Try asking again.`),
					askAgain(now, className, { kind: "reask", question: reply.question, understoodAs: reply.understoodAs }),
				]
		: reply.example !== null
			? [
					exampleView(now, className, reply, reply.example, index, unsaved !== null),
					sourcesRow(now, index, said),
					practiceRow(now, className, reply, index),
					actsRow(now, className, index, reply),
				]
			: [
				...written(blocksOf(reply.answer), linker(now, className, reply, index)),
				sourcesRow(now, index, said, partly?.line, partly?.box),
				partly === undefined && listed(`${notCovered(reply, mayFindMore(now, className, said))}:`, reply.gaps),
				actsRow(now, className, index, reply),
			];
	return keyed(`reply-${className}-${String(index)}`, h(
		"li",
		{ class: "reply", "data-reply": String(index) },
		reply.example?.kind !== "practice" && asked(reply.question),
		reply.example?.kind !== "practice" && limitedTo(reply.pickedFiles),
		h(
			"article",
			{ class: `answer state-${reply.state.toLowerCase()}`, ...(fresh ? { "data-enter": `answer-${className}-${String(index)}-${reply.question}` } : {}) },
			reply.state === "REFUSAL"
				? h("p", { class: "not-answered" }, "Not answered")
				: reply.state === "INTEGRITY_FLAGGED"
					? h("p", { class: "not-checked" }, "Not checked")
					: reply.state !== "GROUNDED" && reply.state !== "MADE_UP" && partly === undefined && h("p", { class: "heading" }, reply.heading),
			...found,
			said.notice !== undefined && h("p", { class: "note" }, said.notice),
			unsaved !== null && h("p", { class: "unsaved" }, unsaved),
			unsaved !== null && said.kept !== undefined && said.gone === undefined && press(savingAnswer(now, said) ? "Saving\u2026" : "Save", { kind: "saveAnswer", reply: index }, { class: "again-button save-answer", "data-one-click": "true", ...(savingAnswer(now, said) ? { disabled: "" } : {}) }),
			unsaved !== null && said.gone === "answer" && !offersAskAgain && askAgain(now, className, { kind: "reaskRefused", reply: index }),
		),
	));
}

const modes: { mode: Mode; name: string; line: string; tile: IconName }[] = [
	{ mode: "answer", name: "Answer now", line: "A cited answer from your files", tile: "bubble" },
	{ mode: "guide", name: "Guide me", line: "Hints first, full answer on request", tile: "compass" },
	{ mode: "example", name: "Worked example", line: "Step by step from a solved problem in your files", tile: "book" },
];

function addingFirst(now: Workspace, className: string): boolean {
	return noFiles(now, className) && (addingNow(now, className) || queuedPaths(now, className).length > 0);
}

function addingSeveral(now: Workspace, className: string): boolean {
	return importsOf(now, className).some((each) => each.result === undefined && each.paths.length > 1);
}

function firstFileIn(now: Workspace, className: string): string {
	return addingSeveral(now, className) ? "the first file is in" : "adding finishes";
}

function addingNow(now: Workspace, className: string): boolean {
	return importsOf(now, className).some((each) => each.result === undefined || each.listing === true);
}

const filesWithoutSearch = 6;

function filePicker(now: Workspace, className: string): Node {
	const all = filesOf(now, className);
	const aimed = aimedFiles(now, className);
	const { found, alsoPicked } = filesToPick(now, className);
	const words = now.filter ?? "";
	const [first] = words.trim() === "" ? [] : found;
	const row = (file: ShownFile): Node => {
		const on = aimed.includes(file);
		const label = h("span", { class: "label" }, h("b", { class: "name", dir: direction(file.filename) }, file.filename), h("small", {}, file.length));
		return keyed(`pick-${file.id}`, press(file.filename, { kind: "aim", className, id: file.id }, { class: `menu-item${file === first ? " first" : ""}`, role: "menuitemcheckbox", "aria-checked": String(on) }, h("span", { class: "tile" }, icon("page", 15)), label, file === first && h("kbd", { "aria-hidden": "true" }, "\u21b5"), on && icon("check", 14, { class: "icon tick" })));
	};
	const field = withBehaviour(h("input", { name: "filter", dir: "auto", value: words, placeholder: "Find a file", "aria-label": "Find a file", autocomplete: "off", spellcheck: "false" }), {
		input: (typed) => ({ kind: "filter", words: typed }),
		keys: { Enter: { ignoresHeld: true, message: first === undefined ? { kind: "filter", words } : { kind: "aim", className, id: first.id, fromFilter: true } } },
	});
	return h(
		"div",
		{ class: `menu files${all.length > filesWithoutSearch ? " many" : ""}`, "data-enter": "menu" },
		(all.length > filesWithoutSearch || now.filter !== undefined) && keyed("find", h("div", { class: "find" }, icon("search", 14), field)),
		h(
			"div",
			{ class: "file-rows", role: "menu", "aria-label": `Files in ${className}` },
			...found.map(row),
			found.length === 0 && h("p", { class: "none" }, noFileMatches(now)),
			alsoPicked.length > 0 && keyed("also", h("div", { class: "also", role: "group", "aria-label": "Picked" }, h("p", { "aria-hidden": "true" }, "Picked"), ...alsoPicked.map(row))),
		),
	);
}

function composer(now: Workspace, className: string): Node {
	const trying = guideHere(now, className)?.step !== undefined;
	const empty = noFiles(now, className);
	const listening = listeningNow(now);
	const hints = listening || trying || empty || modeOf(now, className) === "guide" ? [] : hintsFor(now, className);
	const suggestion = hints.length === 0 || now.asking !== undefined ? undefined : hints[now.hint % hints.length];
	const blocked = cannotAsk(now, className);
	const field = withBehaviour(
		h(
			"textarea",
			{
				name: "question",
				dir: "auto",
				rows: "1",
				...(now.voice !== undefined && now.voice.phase !== "unavailable" ? { class: "hearing" } : {}),
				...(suggestion === undefined ? {} : { "data-suggests": "true" }),
				placeholder: addingFirst(now, className) ? `You can ask once ${firstFileIn(now, className)}` : empty ? `Add a file first, then ask about ${apart(className)}` : listening ? "" : unsentWordsKept(now, className) ? "Your unsent words are kept" : trying ? (guideHere(now, className)?.how === "write" ? "Type your try" : "Type your try, or pick above") : modeOf(now, className) === "guide" ? "What do you want to work out?" : modeOf(now, className) === "example" ? "Name a topic to see a solved example" : (suggestion ?? `Ask about ${apart(className)}`),
				"aria-label": trying ? "Your try" : "Your question",
				"data-grow": "true",
				...(empty ? { disabled: "" } : {}),
			},
			boxOf(now, className),
		),
		{
			input: (question) => ({ kind: "draft", question }),
			keys: {
				Enter: { submit: true, ignoresHeld: true },
				Tab: suggestion === undefined ? {} : { fill: suggestion, whenEmpty: true },
				ArrowDown: { message: { kind: "hint", step: 1 }, whenEmpty: true },
				ArrowUp: { message: { kind: "hint", step: -1 }, whenEmpty: true },
			},
		},
	);
	const session = guideHere(now, className);
	const locked = guiding(now, className);
	const writing = guideLoading(now, className);
	const shownMode = locked ? "guide" : modeOf(now, className);
	const shownName = modes.find((each) => each.mode === shownMode)?.name ?? "Answer now";
	const modeName = { "aria-label": `Mode: ${shownName}${locked ? ", locked while you are being guided" : ""}`, ...(locked ? { "data-tip": "Locked while you are being guided" } : {}) };
	const mode = h(
		"div",
		{ class: "mode" },
		press(shownName, { kind: "modes", open: !now.modes }, { class: "mode-button", "aria-haspopup": "menu", "aria-expanded": String(now.modes), ...modeName }, h("span", {}, shownName), icon("down", 14)),
		now.modes &&
			h(
				"div",
				{ class: "menu mode-menu", role: "menu", "aria-label": "Mode", "data-enter": "menu" },
				...modes.map((each) => {
					const tile = h("span", { class: "tile" }, icon(each.tile));
					const name = h("b", { class: "name" }, each.name);
					const body: Child[] = [tile, h("span", { class: "label" }, name, h("small", {}, each.line))];
					const { mode: chosenMode } = each;
					const on = chosenMode === shownMode;
					return press(each.name, { kind: "mode", mode: chosenMode }, { class: "menu-item", role: "menuitemradio", "aria-checked": String(on), ...(locked ? { "aria-disabled": "true" } : {}) }, ...body, on && icon("check", 14, { class: "icon tick" }));
				}),
				locked &&
					press(
						"Stop guiding",
						{ kind: "stopGuide" },
						{ class: "menu-item", role: "menuitem", ...(writing ? { "aria-disabled": "true" } : {}) },
						h("span", { class: "tile" }, icon("stop")),
						h("span", { class: "label" }, h("b", { class: "name" }, "Stop guiding"), h("small", {}, writing ? "Wait for this step, or press Stop first" : "The mode is locked while you are being guided")),
					),
			),
	);
	const files = filesOf(now, className);
	const aimed = locked ? files.filter((file) => session?.files?.includes(file.id) === true) : filesInBox(now, className);
	const fixed = locked || waitsElsewhere(now, className) !== undefined;
	const adding = now.adding;
	const tileOf = (name: IconName): Node => h("span", { class: "tile" }, icon(name, 15));
	const pickFrom = h(
		"span",
		{ class: "label" },
		h("b", { class: "name" }, "Ask about specific files"),
		h("small", {}, locked ? "Locked while you are being guided" : fixed ? "Your waiting question keeps its own files" : files.length === 0 ? "This class has no files yet" : `Pick from your ${counted(files.length, "file")} in ${apart(className)}`),
	);
	const plus = h(
		"div",
		{ class: "plus" },
		press("Add or choose files", { kind: "adding", open: adding === undefined ? "menu" : undefined }, { class: "plus-button", "aria-haspopup": "menu", "aria-expanded": String(adding !== undefined), "aria-label": "Add or choose files", "data-tip": "Add or choose files" }, icon("plus", 16)),
		adding === "menu" &&
			h(
				"div",
				{ class: "menu", role: "menu", "aria-label": "Files", "data-enter": "menu" },
				press("Add files", { kind: "add" }, { class: "menu-item", role: "menuitem", ...(now.choosing !== undefined ? { disabled: "" } : {}) }, tileOf("uploadTray"), h("span", { class: "label" }, h("b", { class: "name" }, "Add files"), h("small", {}, `PDF or PowerPoint, saved to ${apart(className)}`))),
				press("Ask about specific files", { kind: "adding", open: "files" }, { class: "menu-item", role: "menuitem", ...(files.length > 0 && !fixed ? {} : { disabled: "" }) }, tileOf("files"), pickFrom),
			),
		adding === "files" && filePicker(now, className),
	);
	const aims = keyedIf(
		"aims",
		aimed.length > 0 &&
			h(
				"div",
				{ class: "aims", role: "group", "aria-label": "Asking only about" },
				...aimed.map((file) =>
					keyed(`aim-${file.id}`, h("span", { class: "aim" }, icon("page", 13), h("span", { class: "aim-name", dir: direction(file.filename), title: file.filename }, file.filename), !fixed && press(`Stop limiting questions to ${file.filename}`, { kind: "aim", className, id: file.id }, { class: "aim-x", "data-repeats": "unpick", "aria-label": `Stop limiting questions to ${file.filename}` }, icon("close", 11)))),
				),
			),
	);
	const voice = now.voice;
	const mic = press(
		"Ask by voice",
		{ kind: "listen" },
		{
			class: `mic${listening ? " on" : ""}`,
			"aria-label": "Ask by voice",
			"aria-pressed": String(listening),
			"data-tip": listening ? "Stop  Esc" : "Ask by voice",
			...(blocked && !listening ? { disabled: "" } : {}),
		},
		icon("mic", 16),
	);
	const heard = voice?.phase === "unavailable" ? h("p", { class: "voice-note", role: "alert" }, icon("warning", 14), h("span", {}, voice.message)) : undefined;
	const level = voice?.phase === "listening" ? voice.level : 0;
	const hearing = h(
		"span",
		{ class: "hear", role: "status" },
		h("span", {}, voice?.phase === "starting" ? "Starting…" : "Listening"),
		h("span", { class: "meter", "aria-hidden": "true", "data-meter": "", style: `--level: ${String(level)}` }, ...[0.5, 0.8, 1, 0.8, 0.5].map((weight) => h("i", { style: `--weight: ${String(weight)}` }))),
	);
	const { asking } = now;
	const stops = `Stop ${stoppable(now, className)}`;
	const stop = (): Node => keyed("stop", press(stops, { kind: "stopAsk" }, { class: "stop-answer", "aria-label": stops, "data-tip": stops, ...(asking?.stopping !== undefined ? { disabled: "" } : {}) }, icon("stop", 16)));
	const elsewhere = askingElsewhere(now, className);
	const waits = nextWaits(now, className);
	const line = waits === undefined ? [keyed("still", h("span", { role: "status" }, elsewhere ?? ""))] : [keyed("waits", h("span", {}, waits)), keyed("not-yet", press("Don\u2019t send yet", { kind: "notYet" }, { class: "not-yet" }))];
	const stillAnswering = keyedIf("still-answering", (waits ?? elsewhere) !== undefined && h("div", { class: "still-answering" }, ...line, elsewhere !== undefined && stop()));
	const mayWait = waits === undefined && canWait(now, className);
	const send = askingHere(now, className) ? stop() : keyed("send", h("button", { type: "submit", class: "send", "aria-label": "Send", "data-tip": "Send  ↵", ...(blocked && !mayWait ? { disabled: "" } : {}) }, icon("send", 16)));
	const sendNext = keyedIf("send-next", mayWait && askingHere(now, className) && h("button", { type: "submit", class: "send-next" }, "Send next", h("kbd", { "aria-hidden": "true" }, "↵")));
	return withBehaviour(
		h(
			"form",
			{ class: "composer" },
			h("div", { class: "box" }, aims, keyed("field", h("div", { class: "field" }, field, listening && hearing, suggestion !== undefined && h("span", { class: "ghost", "aria-hidden": "true" }, h("span", { class: "ghost-text" }, suggestion), h("kbd", { class: "tab-hint" }, "Tab")))), heard, stillAnswering, keyed("box-row", h("div", { class: "box-row" }, h("div", { class: "lead" }, plus, mode), h("div", { class: "actions" }, mic, sendNext, send)))),
		),
		{ keys: listening ? { Escape: { message: { kind: "unlisten" } } } : adding !== undefined ? { Escape: { message: (now.filter ?? "") !== "" ? { kind: "filter", words: "" } : { kind: "adding", open: undefined } } } : now.modes ? { Escape: { message: { kind: "modes", open: false } } } : {}, submit: (fields) => ({ kind: "send", question: fields["question"] ?? "" }) },
	);
}

type TrackMark = "done" | "current" | "shown" | "hidden" | "answer";

interface TrackStep {
	mark: TrackMark;
	label: string;
	body: Child;
}

const lit = (mark: TrackMark): boolean => mark === "done" || mark === "current" || mark === "shown";

function tracker(steps: TrackStep[], trail: boolean): Node {
	return h(
		"ol",
		{ class: "track" },
		...steps.map((step, at) => {
			const next = steps[at + 1];
			const line = next === undefined ? (trail ? "dashed" : "none") : lit(step.mark) && lit(next.mark) ? "solid" : "dashed";
			const dot = h("b", {}, step.label);
			return h("li", { class: `track-step is-${step.mark}`, "data-line": line }, h("span", { class: "track-dot", "aria-hidden": "true" }, dot), step.body);
		}),
	);
}

function choiceButtons(now: Workspace, className: string, step: GuideHint): Node {
	const off = cannotAsk(now, className) ? { disabled: "" } : {};
	return h(
		"div",
		{ class: "choices", role: "group", "aria-label": "Choices" },
		...step.choices.map((choice, at) => press(choice, { kind: "say", text: choice }, { class: "choice", ...(hasFormula(choice) ? { "aria-label": inPlainWords(choice) } : {}), ...off }, h("kbd", { "aria-hidden": "true" }, String.fromCharCode(65 + at)), h("span", { dir: direction(choice) }, ...withFormulas(choice, (each) => [drawnFormula(each, true)])))),
	);
}

function freeResponse(now: Workspace, className: string, guided: Guided): Node {
	const blocked = cannotAsk(now, className);
	const off = blocked ? { disabled: "" } : {};
	const ready = guided.typed.trim() !== "" && !blocked;
	return withBehaviour(
		h(
			"form",
			{ class: "guide-free" },
			withBehaviour(h("textarea", { name: "answer", dir: "auto", rows: "3", placeholder: "Answer in your own words", "aria-label": "Your answer", ...(ready ? { "data-half-typed": "" } : {}), ...off }, guided.typed), { input: (text) => ({ kind: "guideTyped", text }), keys: { Enter: { submit: true, ignoresHeld: true } } }),
			h("button", { type: "submit", class: "guide-send", "aria-label": "Send your answer", "data-tip": "Send  ↵", ...(ready ? { "data-ready": "" } : {}), ...off }, icon("send", 16)),
		),
		{ submit: (fields) => ({ kind: "say", text: fields["answer"] ?? "" }) },
	);
}

function howSwitch(guided: Guided): Node {
	const option = (how: GuideHow, name: string, glyph: IconName): Node =>
		press(name, { kind: "guideHow", how }, { class: `how-pick${guided.how === how ? " on" : ""}`, role: "radio", "aria-checked": String(guided.how === how), tabindex: guided.how === how ? "0" : "-1", "aria-label": name, "data-tip": name }, icon(glyph, 15));
	return h("div", { class: "how", role: "radiogroup", "aria-label": "How to answer" }, option("choose", "Multiple choice", "list"), option("write", "Free response", "pencil"));
}

function earlierStep(past: Guided["shown"][number], at: number): TrackStep {
	return {
		mark: "done",
		label: String(at + 1),
		body: h("div", { class: "guide-past" }, h("p", { class: "guide-step" }, ...withFormulas(`Step ${String(at + 1)} · ${apart(past.question)}`)), h("p", { class: "guide-said", dir: "auto" }, ...withFormulas(past.said ?? "Asked for a hint"))),
	};
}

function currentStep(now: Workspace, className: string, guided: Guided, step: GuideHint, asking: boolean): TrackStep {
	const at = guided.shown.length;
	const off = cannotAsk(now, className) ? { disabled: "" } : {};
	return {
		mark: "current",
		label: String(at + 1),
		body: h(
			"div",
			{ class: "soft-panel guide-panel" },
			h("div", { class: "guide-head" }, h("p", { class: "guide-question", dir: direction(step.question) }, ...withFormulas(step.question)), howSwitch(guided)),
			h("p", { class: "text hint", dir: direction(step.hint) }, ...linker(now, className, step, -(at + 1))(step.hint)),
			guided.how === "choose" ? choiceButtons(now, className, step) : freeResponse(now, className, guided),
			h(
				"div",
				{ class: "guide-acts" },
				press("Give me a hint", { kind: "anotherHint" }, { class: "guide-act", "data-repeats": "hint", ...off }),
				triedOnce(guided) && press("Explain it to me", { kind: "explain" }, { class: "guide-act", ...off }),
				press("Stop guiding", { kind: "stopGuide" }, { class: "guide-act quiet", ...(asking ? { disabled: "" } : {}) }),
			),
		),
	};
}

function waysOn(now: Workspace, className: string, guided: Guided, { answer, again }: WaysOn): Child[] {
	const refused = guided.ended?.shown === "refusal";
	return [
		h(
			"div",
			{ class: "refused-acts" },
			refused && answer !== undefined && answerNow(now, className, { kind: "guideAnswer" }, answer === "off"),
			refused && guided.files !== undefined && filesInBeforeThoseUnderACard(now, className).some(({ id }) => guided.files?.includes(id) !== true) && askAll(now, className, { kind: "guideAgain", all: true }),
			again && askAgain(now, className, { kind: "guideAgain" }),
			refused && addThatCover(now, -guided.id, guided.question),
		),
		...(refused ? addedUnder(now, className, -guided.id) : []),
	];
}

function guideCard(now: Workspace, className: string, guided: Guided): Node {
	const { step } = guided;
	const asking = guideLoading(now, className);
	const ways = waysOnFrom(now, guided);
	const steps = [...guided.shown.map(earlierStep), ...(step === undefined ? [] : [currentStep(now, className, guided, step, asking)])];
	return h(
		"li",
		{ class: "reply guide", "data-reply": "guide", ...(asking && step === undefined ? { "data-coming": "" } : {}) },
		asked(guided.question),
		h(
			"article",
			{ class: `answer guide-card${guided.ended?.shown === "refusal" ? " state-refusal" : ""}`, "aria-label": "Guide me", "data-enter": `guide-${className}-${String(guided.shown.length)}-${guided.question}` },
			steps.length > 0 && tracker(steps, step !== undefined),
			step !== undefined && sourcesFold(now, -(guided.shown.length + 1), step.citations, guided.sourcesOpen, { kind: "guideSources" }),
			guided.ended?.shown === "refusal" && h("p", { class: "text" }, nothingToGuide(now, guided)),
			guided.ended?.shown === "refusal" && listed(`Not covered by ${guided.files !== undefined ? pickedFilesWords(guided.files.length) : ways.newFiles ? "the files it searched" : "your files"}:`, guided.ended.gaps),
			guided.ended?.shown === "unchecked" && h("p", { class: "text" }, uncheckedStep),
			guided.ended?.shown === "unchecked" && listed("Why it could not be checked:", guided.ended.reasons),
			...paragraphsOf(guided.failed ?? "").map((paragraph) => h("p", { class: "trouble failed" }, paragraph)),
			guided.notice !== undefined && h("p", { class: "note" }, guided.notice),
			asking && h("p", { class: "waiting", role: "status", "data-enter": `guide-waiting-${className}-${String(guided.shown.length)}` }, h("span", {}, waitingLine(now, className))),
			...(guided.ended === undefined ? addedUnder(now, className, -guided.id) : waysOn(now, className, guided, ways)),
			step === undefined && h("div", { class: "acts" }, press("Stop guiding", { kind: "stopGuide" }, { class: "guide-act quiet", ...(asking ? { disabled: "" } : {}) })),
		),
	);
}

function counted(total: number, unit: string): string {
	return `${total.toLocaleString("en-US")} ${unit}${total === 1 ? "" : "s"}`;
}

function holding(files: ShownFile[]): string {
	if (files.length === 0) {
		return "No files yet";
	}
	const total = (unit: Unit): number => files.filter((file) => file.unit === unit).reduce((sum, file) => sum + file.pageCount, 0);
	const parts = (["page", "slide"] as const).map((unit): [string, number] => [unit, total(unit)]).filter(([, count]) => count > 0);
	return [counted(files.length, "file"), ...parts.map(([unit, count]) => counted(count, unit))].join(" \u00b7 ");
}

function holdingWhileAdding(now: Workspace, className: string, files: ShownFile[]): string {
	const importing = importsOf(now, className).find((each) => each.result === undefined);
	const waiting = queuedPaths(now, className).length;
	const holds = filesWaitFor(now);
	const adding = importing === undefined ? undefined : now.stopping ? "Stopping\u2026" : holds === undefined ? `Adding ${progressWords(importing)}` : `${counted(importing.paths.length, "file")} waiting for ${holds} to finish`;
	const queued = waiting === 0 ? undefined : importing === undefined ? `${counted(waiting, "file")} waiting to be added` : `${String(waiting)} more waiting`;
	const parts = [adding, queued].filter((part) => part !== undefined);
	return [...(files.length === 0 && parts.length > 0 ? [] : [holding(files)]), ...parts].join(" \u00b7 ");
}

function beginning(now: Workspace, className: string): Node {
	const bare = noFiles(now, className);
	const adding = addingFirst(now, className);
	const holds = addingNow(now, className) ? filesWaitFor(now) : undefined;
	const queued = !addingNow(now, className) || holds !== undefined;
	const lead = holds !== undefined ? `They are added once ${holds === "Review" ? "Review" : holds.replace(/^an? /, "the ")} is finished. Then you can ask about them here.` : queued ? "They are added after the files Fathom is adding now. Then you can ask about them here." : `${addingSeveral(now, className) ? "Once the first file is in, you can ask while the rest are added." : "Once this finishes, you can ask about what was added."} The Files tab shows how far it is.`;
	return h(
		"div",
		{ class: "empty" },
		swatch(now, className, 28),
		h("h2", bare ? { tabindex: "-1" } : {}, adding ? (queued ? "Your files are waiting" : now.stopping ? "Stopping…" : "Adding files…") : bare ? `${apart(className)} has no files yet` : `Ask about ${apart(className)}`),
		!bare && press(holding(filesOf(now, className)), { kind: "tab", tab: "files" }, { class: "holds" }),
		bare && h("p", { class: "empty-lead" }, adding ? lead : "Add the PDF and PowerPoint files for this class. Fathom answers only from them."),
		keyedIf("add-files", bare && !adding && press("Add files", { kind: "add" }, { class: "add-files", ...(now.choosing === undefined ? {} : { disabled: "" }) })),
	);
}

function failedCard(now: Workspace, failed: FailedAsk): Node {
	const { id, className, question, mode } = failed;
	const message = failedWords(now, failed);
	const entering = { "data-enter": `failed-${String(id)}` };
	const card = failed.stopped === true
		? h("p", { class: "note", ...entering }, message)
		: failed.signedOut === true
			? h("article", { class: "answer claude-needed", ...entering }, h("p", {}, message), h("div", { class: "row" }, signInFirst(now, press("Ask again", { kind: "askAgain", id }, { class: "primary-small", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }))))
			: mode === "guide"
				? h("article", { class: "answer guide-card", "aria-label": "Guide me", ...entering }, h("p", { class: "trouble failed" }, message))
				: h("article", { class: "answer state-error", ...entering }, ...paragraphsOf(message).map((paragraph) => h("p", { class: "text" }, paragraph)));
	const picksGone = failed.files.length > 0 && !noFiles(now, className) && filesToAskAgain(now, failed).length === 0;
	return keyed(
		`failed-${String(id)}`,
		h(
			"li",
			{ class: mode === "guide" ? "reply guide" : "reply" },
			asked(question),
			card,
			picksGone && h("p", { class: "note" }, `${failed.files.length === 1 ? "The file you picked is" : "The files you picked are"} no longer in this class. Ask again searches all its files.`),
			h(
				"div",
				{ class: "failed-acts" },
				failed.signedOut !== true && press("Ask again", { kind: "askAgain", id }, { class: "again-button", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("redo", 14), "Ask again"),
				press("Remove", { kind: "removeFailed", id }, { class: "again-button", "aria-label": `Remove \u201c${question}\u201d` }),
			),
		),
	);
}

interface Noted {
	from: (now: Workspace) => unknown;
	value: unknown;
}

interface DrawnReply {
	read: readonly Noted[];
	className: string;
	index: number;
	fresh: boolean;
	node: Node;
}

let drawnReplies: ReadonlyMap<Said, DrawnReply> = new Map();

function noting(now: Workspace, read: Map<PropertyKey, Noted>): Workspace {
	const note = (key: PropertyKey, from: Noted["from"]): unknown => {
		const value = from(now);
		read.set(key, { from, value });
		return value;
	};
	const peeks = new Proxy(now.peeks, {
		get: (_, name) => note(`peeks ${String(name)}`, (at) => Reflect.get(at.peeks, name)),
		ownKeys: () => {
			note("peeks", (at) => at.peeks);
			return Reflect.ownKeys(now.peeks);
		},
	});
	return new Proxy(now, { get: (_, name) => (name === "peeks" ? peeks : note(name, (at) => Reflect.get(at, name))) });
}

function drawReplies(now: Workspace, className: string, replies: readonly Said[]): Node[] {
	const drawn = new Map<Said, DrawnReply>();
	const nodes = replies.map((said, index) => {
		const fresh = index === replies.length - 1;
		const before = drawnReplies.get(said);
		if (before?.className === className && before.index === index && before.fresh === fresh && before.read.every(({ from, value }) => from(now) === value)) {
			drawn.set(said, before);
			return before.node;
		}
		const read = new Map<PropertyKey, Noted>();
		const node = replyView(noting(now, read), className, said, index, fresh);
		drawn.set(said, { read: [...read.values()], className, index, fresh, node });
		return node;
	});
	drawnReplies = drawn;
	return nodes;
}

function conversation(now: Workspace, className: string): Node {
	const { replies, opening, failed: notOpened } = talkOf(now, className);
	const asking = answerComing(now, className) ? now.asking : undefined;
	const failed = failedHere(now, className);
	const guide = guideHere(now, className);
	const left = now.leftByQuit?.className === className ? now.leftByQuit : undefined;
	const back = cameBack(now, className);
	const fresh = nothingSaid(now, className);
	const begins = fresh && !back;
	const lastAnswer = lastAnswerIs(now, className);
	return h(
		"section",
		{ class: begins ? "chat begin" : "chat", id: "conversation", "aria-label": "Conversation" },
		h(
			"div",
			{ class: "scroll", id: "scroll" },
			h(
				"div",
				{ class: "column" },
				begins && beginning(now, className),
				h(
					"ol",
					{ class: "replies" },
					...drawReplies(now, className, replies).flatMap((reply, index) => [
						...failed.filter((each) => each.after === index).map((each) => failedCard(now, each)),
						reply,
					]),
					...failed.filter((each) => each.after >= replies.length).map((each) => failedCard(now, each)),
					guide !== undefined && keyed(`guide-${String(guide.id)}`, guideCard(now, className, guide)),
					asking &&
						h(
							"li",
							{ class: "reply pending", "data-coming": "" },
							asked(asking.question),
							limitedTo(asking.picked),
							h("p", { class: "waiting", role: "status", "data-enter": `waiting-${className}-${asking.question}`, "data-enter-delay": String(lineAppearsAfter) }, h("span", {}, waitingLine(now, className))),
						),
					left &&
						h(
							"li",
							{ class: "reply" },
							asked(left.question),
							status("note", noFiles(now, className) ? left.withoutFiles : left.message),
							back && noFiles(now, className) && beginning(now, className),
						),
				),
					opening !== undefined && status("working", "Opening this chat…"),
				notOpened !== undefined && notOpened !== now.trouble && h("p", { class: "trouble failed", role: "alert" }, notOpened),
			),
		),
		keyedIf("to-answer", lastAnswer !== undefined && press(lastAnswer, { kind: "to-answer" }, { class: "to-answer", "aria-label": `${lastAnswer}, go to it` }, lastAnswer, icon("arrow", 14))),
		!(fresh && noFiles(now, className)) && composer(now, className),
	);
}

function badgeOf(name: string): string {
	const ending = /\.(?=\d*[a-z])([a-z0-9]{1,4})$/i.exec(name)?.[1]?.toUpperCase();
	return ending === "PPTX" ? "PPT" : (ending ?? "FILE");
}

function fileRow(kind: string, file: string, state: string, ...after: Child[]): Node {
	const name = file.split("/").pop() ?? file;
	const type = badgeOf(name);
	return h("li", { class: `file ${kind}` }, h("span", { class: `cover ${type === "PPT" ? "slides" : "pages"}`, "aria-hidden": "true" }, type), h("span", { class: "file-text" }, h("span", { class: "name", dir: direction(name) }, name), h("span", { class: "muted" }, state.replaceAll(name, () => apart(name)))), ...after);
}

function notAdded(now: Workspace, imports: Importing[]): Node[] {
	const problems = imports.flatMap(({ batch, className, steps }) => steps.flatMap((step) => (step.step === "finished" && (!step.imported || finishedWithNothingAdded(step)) ? [{ ...step, batch, className }] : [])));
	return problems.map(({ batch, className, file, imported, message }, at) => {
		const gone = imported && !filesOf(now, className).some(({ filename }) => message.startsWith(`${filename} is `));
		const same = problems.slice(0, at).filter((each) => each.batch === batch && each.file === file).length;
		const label = `Take ${file.split("/").pop() ?? file} off the list`;
		const off = press(label, { kind: "off-list", batch, file }, { class: "icon-button small off-list", "aria-label": label, "data-tip": "Take off the list" }, icon("close", 14));
		return keyed(`not-added-${String(batch)}-${String(same)}-${file}`, fileRow(`${imported ? "unchanged" : "failed"} removable`, file, gone ? "This file was already in the class, so nothing was added." : message, off));
	});
}

function partlyRead(now: Workspace, className: string, imports: Importing[]): Child {
	const steps = imports.flatMap((each) => each.steps);
	const files = filesOf(now, className);
	const rows = steps.flatMap((step) => (step.step === "finished" ? files.filter((file) => file.id === step.partlyRead).map((file) => fileRow("partly", file.filename, step.message)) : []));
	return keyedIf("partly-read", rows.length > 0 && h("ul", { class: "file-list", "aria-label": "Files Fathom could read only in part" }, ...rows));
}

function typeOf(filename: string): string {
	return filename.toLowerCase().endsWith(".pptx") ? "PPT" : "PDF";
}

function coverParts(firstPage: string): { title: string; rest: string } {
	const text = firstPage.trim();
	const sentence = /^(.*?[.!?])(?:\s+|$)/.exec(text)?.[1] ?? text;
	return { title: sentence, rest: text.slice(sentence.length).trim() };
}

function coverPicture(unit: Unit, firstPage: string): Node {
	const kind = unit === "slide" ? "slides" : "pages";
	const { title, rest } = coverParts(firstPage);
	return h("span", { class: `cover-band ${kind}`, "aria-hidden": "true" }, h("span", { class: `cover-page ${kind}` }, h("span", { class: "cover-heading", dir: direction(title) }, title), rest !== "" && h("span", { class: "cover-text", dir: direction(rest) }, rest)));
}

function addedOn(addedAt: string | null, now: Workspace): string | undefined {
	const date = addedAt === null ? undefined : new Date(addedAt);
	if (date === undefined || Number.isNaN(date.getTime())) {
		return undefined;
	}
	const sameYear = now.clock === undefined || new Date(now.clock.at).getFullYear() === date.getFullYear();
	return date.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

function renamingFile(now: Workspace, className: string, id: string): boolean {
	const target = now.renaming?.target;
	return target?.kind === "file" && target.className === className && target.id === id;
}

function fileCard(now: Workspace, className: string, file: ShownFile): Node {
	const target: Target = { kind: "file", className, id: file.id, filename: file.filename };
	if (renamingFile(now, className, file.id)) {
		return keyed(`renaming-${file.id}`, h("li", { class: "file-card editing" }, renameField(`Rename ${file.filename}`, file.filename, now.renaming?.refused)));
	}
	const added = addedOn(file.addedAt, now);
	return keyed(`file-${file.id}`, withBehaviour(
		h(
			"li",
			{ class: "file-card" },
			press(
				file.filename,
				{ kind: "open-file", id: file.id },
				{ class: "file-open", "aria-label": `Open ${file.filename}`, "aria-pressed": String(now.viewing?.id === file.id), "data-file": file.id },
				coverPicture(file.unit, file.firstPage),
				h("span", { class: "file-meta" }, h("b", { class: "file-name", dir: direction(file.filename), title: file.filename }, file.filename), h("small", {}, [typeOf(file.filename), file.length, added].filter((part) => part !== undefined).join(" \u00b7 "))),
			),
			moreButton(`More for ${file.filename}`, target),
		),
		{ menu: ({ x, y }) => ({ kind: "menu", target, x, y }) },
	));
}

function progressCard(now: Workspace, step: ImportStep): Node {
	const done = step.step === "finished";
	const allRead = step.step === "read" && step.number === step.of;
	const percent = step.step === "read" ? Math.round((step.number / step.of) * 100) : step.step === "ready" ? step.percent : done ? 100 : 0;
	const state = step.step === "ready" ? `Getting it ready, ${String(percent)}%` : allRead ? "Getting it ready\u2026" : step.step === "read" ? `Reading ${step.unit} ${String(step.number)} of ${String(step.of)}` : done ? "Added" : "Starting\u2026";
	const bar = !done && h("span", { class: "bar", "aria-hidden": "true" }, h("span", allRead ? { class: "fill moving" } : { class: "fill", style: `width: ${String(percent)}%` }));
	return comingCard(`loading${done ? " added" : ""}`, step.file, now.stopping && !done ? "Stopping\u2026" : state, bar);
}

function comingCard(kind: string, path: string, state: string, bar: Child = false): Node {
	const name = path.split("/").pop() ?? path;
	const pages = name.toLowerCase().endsWith(".pptx") ? "slides" : "pages";
	return h(
		"li",
		{ class: `file-card ${kind}`, "aria-label": `${name}: ${state}` },
		h("div", { class: "file-open" }, h("span", { class: `cover-band ${pages}`, "aria-hidden": "true" }, h("span", { class: `cover-page ${pages}` }, h("span", { class: "cover-fill" }))), h("span", { class: "file-meta" }, h("b", { class: "file-name", dir: direction(name), title: name }, name), h("small", {}, state)), bar),
	);
}

function troubleNote(imports: Importing[]): Node | false {
	const message = latestImports(imports).flatMap(({ result }) => (result === undefined || result.shown === "done" ? [] : [result.message])).at(-1);
	return message !== undefined && h("p", { class: "trouble" }, message);
}

function importSummary(now: Workspace, className: string, imports: Importing[]): Node | false {
	const counts = summaryOf(now, className, imports);
	return counts !== undefined && h("span", { class: "note" }, counts.words);
}

function earlierNote(now: Workspace, className: string): Child {
	const taken = earlierFiles(now, className);
	const targets = taken.map(({ earlier: { id, filename } }): Target => ({ kind: "file", className, id, filename }));
	const [target, ...others] = targets;
	if (target === undefined) {
		return false;
	}
	const names = taken.map(({ earlier }) => apart(earlier.filename));
	const [name = ""] = names;
	const many = others.length > 0;
	const described = { "aria-describedby": "earlier-words earlier-lost" };
	const about = targets.map((each) => (each.kind === "file" ? each.id : "")).join();
	return keyed(
		"earlier",
		h(
			"div",
			{ class: "earlier", role: "group", "aria-label": "Names that were taken" },
			h("p", { id: "earlier-words" }, earlierWords(className, taken)),
			h("p", { class: "muted", id: "earlier-lost" }, `Deleting ${many ? "a file" : "the one"} that was already there also deletes its Review questions and your progress on them, and answers that cite it can no longer open its pages.`),
			many && h("ul", { "aria-label": "Files that were already there" }, ...targets.map((each, at) => keyed(`earlier-${taken[at]?.earlier.id ?? ""}`, h("li", {}, h("span", { class: "name", dir: direction(each.kind === "file" ? each.filename : "") }, names[at] ?? ""), press("Delete", { kind: "remove", target: each, others: [] }, { class: "quiet-button delete-earlier", "data-deletes": taken[at]?.earlier.id ?? "", "aria-label": `Delete the ${names[at] ?? ""} that was already there` }))))),
			h(
				"div",
				{ class: "earlier-acts" },
				keyed(
					`delete-${about}`,
					many
						? press(`Delete the ${String(targets.length)} that were already there`, { kind: "remove", target, others }, { class: "quiet-button", ...described })
						: press(`Delete the ${name} that was already there`, { kind: "remove", target, others }, { class: "quiet-button delete-earlier", "data-deletes": about, ...described }),
				),
				keyed(`keep-${about}`, press(many ? "Keep all" : "Keep both", { kind: "keep-earlier" }, { class: "quiet-button", ...described })),
			),
		),
	);
}

function filesScreen(now: Workspace, className: string): Node {
	const files: ShownFile[] = filesOf(now, className);
	const imports = outcomesOf(now, className);
	const importing = imports.find((each) => each.result === undefined);
	const progress = importing?.steps.filter((step) => (step.step !== "finished" || newlyAdded(step)) && importing.listed?.includes(step.file) !== true) ?? [];
	const notBegun = importing === undefined || now.stopping ? [] : importing.paths.filter((path) => now.importing?.steps.some((step) => step.file === path) !== true);
	const waiting = [...notBegun, ...queuedPaths(now, className)];
	const holds = filesWaitFor(now);
	const problems = notAdded(now, imports);
	const picking = now.choosing?.className === className && h("span", { class: "working", role: "status" }, "Choose PDF or PowerPoint files to add\u2026");
	const said = picking || (importing === undefined && queuedPaths(now, className).length === 0 && importSummary(now, className, imports));
	const off = now.choosing === undefined ? {} : { disabled: "" };
	const addTile = press("Add files", { kind: "add" }, { class: "file-card add-tile", ...off }, icon("plus", 18), h("span", {}, "Add files"), h("small", {}, "PDF or PowerPoint, or drop them anywhere"));
	return h(
		"section",
		{ class: "files-screen", id: "files", "aria-label": "Files" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h(
					"div",
					{ class: "files-head" },
					h("div", { class: "files-title" }, h("h2", { tabindex: "-1" }, "Files"), h("p", { class: "muted" }, holdingWhileAdding(now, className, files), said && h("span", {}, " \u00b7 ", said))),
					stopsOnFiles(now, className)
						? keyed("stop-adding", stopAdding(now, icon("stop", 14), h("span", {}, "Stop adding")))
						: keyed("add-files", press("Add files", { kind: "add" }, { class: "quiet-button", ...off }, icon("plus", 14), h("span", {}, "Add files"))),
				),
				keyedIf("adding-trouble", troubleNote(imports)),
				keyedIf("not-added", problems.length > 0 && h("ul", { class: "file-list", "aria-label": "Files that were not added" }, ...problems)),
				earlierNote(now, className),
				partlyRead(now, className, imports),
				h("ul", { class: "shelf", "aria-label": "Files in this class" }, ...files.map((file) => fileCard(now, className, file)), ...progress.map((step) => progressCard(now, step)), ...waiting.map((path) => comingCard("queued", path, holds === undefined ? "Waiting" : `Waiting for ${holds}`)), keyed("shelf-add", h("li", { class: "shelf-add" }, addTile))),
				files.length === 0 && progress.length === 0 && waiting.length === 0 && imports.length === 0 && picking === false && h("p", { class: "muted shelf-note" }, "PDF and PowerPoint files. Fathom reads them page by page. You can also drop them anywhere on this window."),
			),
		),
	);
}

function ring(fraction: number, size: number): Node {
	const percent = String(Math.round(fraction * 100));
	return h(
		"svg",
		{ viewBox: "0 0 20 20", width: String(size), height: String(size), class: "ring", role: "img", "aria-label": `${percent}% of topics asked about` },
		h("circle", { cx: "10", cy: "10", r: "7.5", class: "ring-track", fill: "none", "stroke-width": "2.5" }),
		fraction > 0 && h("circle", { cx: "10", cy: "10", r: "7.5", class: "ring-value", fill: "none", "stroke-width": "2.5", pathLength: "100", "stroke-dasharray": `${percent} 100`, "stroke-linecap": "round", transform: "rotate(-90 10 10)" }),
	);
}

function pagesOf(file: MapFile, topic: MapTopic): string {
	const unit = file.unit;
	return topic.firstPage === topic.lastPage ? `${unit} ${String(topic.firstPage)}` : `${unit}s ${String(topic.firstPage)}\u2013${String(topic.lastPage)}`;
}

function linkedTopics(now: Workspace, className: string, id: string): { out: { placed: Placed; page: number }[]; into: { placed: Placed; page: number }[] } {
	const links = mapOf(now, className)?.links ?? [];
	if (links.length === 0) {
		return { out: [], into: [] };
	}
	const topics = topicsOf(now, className);
	const own = topics.findIndex(({ topic }) => topic.id === id);
	const other = (place: number, page: number): { placed: Placed; page: number }[] => {
		const placed = topics[place];
		return placed === undefined ? [] : [{ placed, page }];
	};
	const all = linksIn(links);
	return { out: all.flatMap(({ from, to, page }) => (from === own ? other(to, page) : [])), into: all.flatMap(({ from, to, page }) => (to === own ? other(from, page) : [])) };
}

function topicRow(file: MapFile, topic: MapTopic, selected: "data-return" | "aria-current" | undefined, linkMark: boolean): Node {
	const done = topicProgress(topic);
	return keyed(`topic-${String(topic.firstPage)}`, h(
		"li",
		{},
		press(
			topic.title,
			{ kind: "topic", id: topic.id },
			{ class: "topic-row", "aria-label": `${topic.title}, ${pagesOf(file, topic)}, ${topic.questions > 0 ? "asked about" : "not asked yet"}${linkMark ? ", linked to another file" : ""}`, ...(selected === undefined ? {} : { [selected]: "true" }) },
			h("span", { class: "topic-dot", "data-state": topic.questions > 0 ? "asked" : "new", "aria-hidden": "true" }),
			h("span", { class: "label", dir: direction(topic.title) }, topic.title),
			linkMark && h("span", { class: "link-mark", "data-tip": "Linked to another file", "aria-hidden": "true" }, icon("link", 14)),
			h("small", { class: "span" }, pagesOf(file, topic)),
			h("span", { class: "mini-bar", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round(done * 100))}%` })),
		),
	));
}

const ringSize = 72;

function reviewRing(outcomes: (ReviewOutcome | undefined)[], total: number, centre: Child[]): Node {
	const parts = Math.max(total, 1);
	const share = 100 / parts;
	const segments = Array.from({ length: parts }, (_unused, at) =>
		h("circle", {
			class: `seg ${outcomes[at] === "remembered" ? "ok" : outcomes[at] === "missed" ? "no" : "off"}`,
			cx: "36",
			cy: "36",
			r: "30",
			pathLength: "100",
			"stroke-dasharray": `${String(share - 3)} ${String(100 - share + 3)}`,
			"stroke-dashoffset": String(-(at * share + 1.5)),
		}),
	);
	return h(
		"div",
		{ class: "rv-ring" },
		h("svg", { viewBox: `0 0 ${String(ringSize)} ${String(ringSize)}`, "aria-hidden": "true" }, h("g", { transform: "rotate(-90 36 36)", fill: "none", "stroke-width": "6" }, ...segments)),
		...centre,
	);
}

function sessionLength(now: Workspace, info: ReviewClass): string {
	const [questions, minutes] = now.claude?.state === "signed-out" ? [Math.min(info.due, info.daily), info.minutes] : [info.total, info.totalMinutes];
	const which = questions < info.due ? `${String(questions)} of the ${String(info.due)} questions due` : questions > info.due ? `${String(info.due)} due and ${plural(questions - info.due, "new question")}` : plural(questions, "question");
	return `${which} · about ${plural(minutes, "minute")}`;
}

function beginButton(className: string, label: string, disabled: boolean, topic?: QuizTopic): Node {
	return press(label, { kind: "review", message: { kind: "begin", className, ...(topic === undefined ? {} : { topic }) } }, { class: "big-button", ...(disabled ? { disabled: "" } : {}) });
}

function againButton(now: Workspace, session: ReviewSession): Node {
	const again = beginButton(session.className, "Try again", false, session.topic);
	const button = needsSignIn(session) ? signInFirst(now, again) : again;
	return { ...button, attrs: { ...button.attrs, "data-autofocus": "true" } };
}

function weekBars(info: ReviewClass): Node {
	const most = Math.max(1, ...info.week.map((day) => day.count));
	return h(
		"section",
		{ class: "rv-panel" },
		h("h4", {}, "Coming up"),
		h(
			"div",
			{ class: "week", role: "img", "aria-label": `Questions due each day this week: ${info.week.map((day) => `${day.label} ${String(day.count)}`).join(", ")}` },
			...info.week.map((day, at) =>
				h("div", { class: at === 0 ? "day today" : "day" }, h("span", { class: "n" }, String(day.count)), h("i", { style: `height: ${String(Math.round((day.count / most) * 56))}px` }), h("small", {}, at === 0 ? "Today" : day.label)),
			),
		),
	);
}

function stateLine(topic: MapTopic): string {
	if (topic.questions === 0) {
		return "Not asked about yet";
	}
	const asked = `Asked about in ${String(topic.questions)} ${topic.questions === 1 ? "answer" : "answers"}`;
	return `${asked} \u00b7 ${String(topic.pagesCited)} of ${String(topic.pages.length)} pages cited`;
}

function pageTile(now: Workspace, className: string, placed: Placed, page: { page: number; passage: string | null }): Node {
	const thumb = now.thumbs[thumbKey(className, placed.file.filename, page.page, placed.file.documentId)];
	const face = thumb === undefined ? h("span", { class: "thumb blank", "aria-hidden": "true" }) : h("img", { class: "thumb", src: thumb.src, width: String(thumb.width), height: String(thumb.height), alt: "", decoding: "async" });
	const label = `${placed.file.unit} ${String(page.page)}`;
	return page.passage === null
		? h("li", {}, h("span", { class: "page-tile" }, face, h("small", {}, label)))
		: h("li", {}, press(label, { kind: "openPage", file: placed.file.filename, unit: placed.file.unit, page: page.page, passage: page.passage }, { class: "page-tile", "aria-label": `Open ${placed.file.filename}, ${label}` }, face, h("small", {}, label)));
}

function linkedRows(here: Placed, rows: { placed: Placed; page: number; outgoing: boolean }[]): Child {
	return (
		rows.length > 0 &&
		h(
			"div",
			{ class: "detail-block" },
			h("h3", {}, "Linked in your files"),
			h(
				"ul",
				{ class: "link-list" },
				...rows.map((row) => {
					const citing = row.outgoing ? here : row.placed;
					const passage = citing.topic.pages.find((each) => each.page === row.page)?.passage ?? null;
					const where = `${citing.file.unit} ${String(row.page)}`;
					return h(
						"li",
						{},
						press(row.placed.topic.title, { kind: "topic", id: row.placed.topic.id }, { class: "link-row" }, icon("link", 14), h("span", { class: "label" }, h("b", { dir: direction(row.placed.topic.title) }, row.placed.topic.title), h("small", {}, `${apart(citing.file.filename)}, ${where} names both`))),
						passage !== null && press(where, { kind: "openPage", file: citing.file.filename, unit: citing.file.unit, page: row.page, passage }, { class: "citing-page", "aria-label": `Open ${citing.file.filename}, ${where}`, "data-link": row.placed.topic.id, "data-tip": `Open ${apart(citing.file.filename)}` }, where),
					);
				}),
			),
		)
	);
}

function topicState(topic: ReviewTopic): string {
	if (topic.questions === 0) {
		return topic.left > 0 ? "No questions yet" : "Nothing to ask about";
	}
	return `${plural(topic.questions, "question")}${topic.due > 0 ? `, ${String(topic.due)} due` : topic.left > 0 ? "" : ", nothing left today"}`;
}

function reviewFileRow(className: string, topic: ReviewTopic): Node {
	const parts = [
		h("span", { class: "topic-name", dir: direction(topic.file) }, topic.file),
		h("span", { class: "pips", role: "img", "aria-label": `Strength ${String(topic.strength)} of 5` }, ...[0, 1, 2, 3, 4].map((at) => h("i", at < topic.strength ? { class: "on" } : {}))),
		h("small", {}, topicState(topic)),
	];
	if (topic.due === 0 && topic.left === 0) {
		return h("li", { class: "topic" }, ...parts);
	}
	const label = `Review ${topic.file}, ${topicState(topic).replace(/^N/, "n")}${topic.questions === 0 ? "" : `, strength ${String(topic.strength)} of 5`}`;
	const begin: Message = { kind: "review", message: { kind: "begin", className, topic: wholeFile(topic.file, topic.documentId, topic.pages) } };
	return h("li", {}, press(topic.file, begin, { class: "topic", "aria-label": label, "data-tip": "Review this file", "data-review": topic.documentId }, ...parts, icon("go", 14)));
}

function reviewFileRows(className: string, { topics }: ReviewClass): Node | false {
	return (
		topics.length > 0 &&
		h(
			"section",
			{ class: "rv-panel" },
			h("h4", {}, "Review one file"),
			h(
				"ul",
				{ class: "rv-topics" },
				...topics.map((topic) => reviewFileRow(className, topic)),
			),
		)
	);
}

function topicDetail(now: Workspace, className: string): Node | false {
	const placed = chosenTopic(now, className);
	if (placed === undefined) {
		return false;
	}
	const { file, topic } = placed;
	const { out, into } = linkedTopics(now, className, topic.id);
	const more = topic.pages.length - shownThumbnails;
	const count = topic.pages.length;
	const asking = cannotAsk(now, className) ? { disabled: "" } : {};
	const guiding = guidingOn(now, className, placed) !== undefined && !answerComing(now, className) ? {} : asking;
	return h(
		"aside",
		{ class: "topic-panel", id: "topic", "aria-label": "Topic" },
		h(
			"div",
			{ class: "topic-head" },
			h("span", { class: "state", "data-state": topic.questions > 0 ? "asked" : "new" }, h("i", { class: "topic-dot", "data-state": topic.questions > 0 ? "asked" : "new", "aria-hidden": "true" }), stateLine(topic)),
			h("h2", { dir: direction(topic.title) }, topic.title),
			h("small", { class: "where" }, `${apart(file.filename)} \u00b7 ${pagesOf(file, topic)}`),
			h("span", { class: "mini-bar wide", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round(topicProgress(topic) * 100))}%` })),
			press("Close topic", shutting.topic, { class: "icon-button back", "aria-label": "Close topic", "data-tip": "Close  Esc" }, icon("close", 16)),
		),
		keyed(
			`topic-${topic.id}`,
			h(
			"div",
			{ class: "topic-scroll" },
			h(
				"div",
				{ class: "detail-block" },
				h("h3", {}, `On ${String(count)} ${count === 1 ? file.unit : `${file.unit}s`}`),
				h("ul", { class: "page-tiles" }, ...topic.pages.slice(0, shownThumbnails).map((page) => pageTile(now, className, placed, page))),
				more > 0 && h("p", { class: "muted" }, `and ${String(more)} more ${more === 1 ? file.unit : `${file.unit}s`}`),
			),
			linkedRows(placed, [...out.map((row) => ({ ...row, outgoing: true })), ...into.map((row) => ({ ...row, outgoing: false }))]),
			h(
				"div",
				{ class: "topic-actions" },
				press("Ask about it", { kind: "askIn", className, question: topicQuestion(placed) }, { class: "primary-small", ...asking }, "Ask about it"),
				press("Guide me", { kind: "fromTopic", mode: "guide" }, { class: "quiet-button", ...guiding }, "Guide me"),
				press("Quiz me", { kind: "fromTopic", mode: "quiz" }, { class: "quiet-button", ...(busy(now.review.session) ? { disabled: "" } : {}) }, "Quiz me"),
			),
		),
		),
	);
}

const noneLinked: ReadonlySet<string> = new Set();
const linkedOnce = new WeakMap<number[], { readonly files: MapFile[]; readonly made: ReadonlySet<string> }>();

function linkedIn({ files, links }: { files: MapFile[]; links: number[] }): ReadonlySet<string> {
	const known = linkedOnce.get(links);
	if (known?.files === files) {
		return known.made;
	}
	const places = files.flatMap((file) => file.topics);
	const made = new Set([...new Set(linksIn(links).flatMap(({ from, to }) => [from, to]))].flatMap((place) => places[place]?.id ?? []));
	linkedOnce.set(links, { files, made });
	return made;
}

interface OutlinedFile {
	readonly chosen: string | undefined;
	readonly selected: "data-return" | "aria-current";
	readonly linked: ReadonlySet<string>;
	readonly node: Node;
}

const outlined = new WeakMap<MapFile, OutlinedFile>();

function outlineFile(file: MapFile, chosenAnywhere: string | undefined, selected: OutlinedFile["selected"], linked: ReadonlySet<string>): Node {
	const chosen = file.topics.some((topic) => topic.id === chosenAnywhere) ? chosenAnywhere : undefined;
	const was = outlined.get(file);
	if (was?.linked === linked && was.chosen === chosen && (chosen === undefined || was.selected === selected)) {
		return was.node;
	}
	const node = keyed(`outline-${file.documentId ?? file.filename}`, h(
		"li",
		{ class: "outline-file" },
		h("div", { class: "outline-head" }, ring(fileProgress(file), 20), h("span", { class: `cover ${file.unit === "slide" ? "slides" : "pages"}`, "aria-hidden": "true" }, file.unit === "slide" ? "PPT" : "PDF"), h("span", { class: "file-text" }, h("span", { class: "name", ...headingAt(3), dir: direction(file.filename) }, file.filename), h("span", { class: "muted" }, `${String(file.topics.filter((topic) => topic.questions > 0).length)} of ${String(file.topics.length)} topics asked about`))),
		h("ul", { class: "topics", "aria-label": `Topics in ${file.filename}` }, ...file.topics.map((topic) => topicRow(file, topic, topic.id === chosen ? selected : undefined, linked.has(topic.id)))),
	));
	outlined.set(file, { chosen, selected, linked, node });
	return node;
}

function mapScreen(now: Workspace, className: string): Node {
	const view = now.maps[className]?.view;
	const map = mapOf(now, className);
	const files = filesOf(now, className);
	const topics = topicsOf(now, className);
	const chosen = chosenTopic(now, className)?.topic.id;
	const selected = now.topicShut[className] === true ? "data-return" : "aria-current";
	const linked = map === undefined ? noneLinked : linkedIn(map);
	return h(
		"section",
		{ class: "map-screen", id: "map", "aria-label": "Map" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h("div", { class: "files-head" }, h("div", {}, h("h2", {}, "Map"), h("p", { class: "muted" }, map === undefined ? (view === undefined ? "Reading your files\u2026" : "") : `${String(topics.length)} ${topics.length === 1 ? "topic" : "topics"} in ${String(map.files.length)} ${map.files.length === 1 ? "file" : "files"}, in course order`))),
				map !== undefined && h("p", { class: "legend", "aria-label": "Key" }, h("span", {}, h("i", { class: "topic-dot", "data-state": "asked", "aria-hidden": "true" }), "Asked about"), h("span", {}, h("i", { class: "topic-dot", "data-state": "new", "aria-hidden": "true" }), "Not asked yet"), h("span", {}, icon("link", 14), "Linked to another file")),
				view === undefined && files.length > 0 && status("working", "Drawing the map\u2026"),
				view !== undefined && view.shown !== "map" && status("trouble", view.message),
				files.length === 0 && topics.length === 0 && h("div", { class: "empty" }, h("span", { class: "empty-mark", "aria-hidden": "true" }, icon("map", 20)), h("h2", {}, "Nothing to map yet"), h("p", {}, "Add files and Fathom lays their topics out in course order."), press("Add files", { kind: "tab", tab: "files" }, { class: "quiet-button" }, icon("folder", 14), "Add files")),
				map !== undefined &&
					h(
						"ol",
						{ class: "outline", "aria-label": "Course outline" },
						...map.files.map((file) => outlineFile(file, chosen, selected, linked)),
					),
			),
		),
	);
}

function reviewStart(now: Workspace, className: string): Node {
	const info = overviewOf(now, className);
	const files = filesOf(now, className).length;
	const addFiles = "Add files to this class to start reviewing.";
	if (info === undefined && now.review.overviewProblem === undefined && noFiles(now, className) && !addingFirst(now, className)) {
		return h("div", { class: "column wide" }, h("div", { class: "rv-text" }, h("h2", {}, "Review"), h("p", { class: "muted" }, addFiles), beginButton(className, "Start review", true)));
	}
	if (info === undefined) {
		return h("div", { class: "column wide" }, now.review.overviewProblem === undefined ? status("working", "Opening Review…") : status("trouble", now.review.overviewProblem));
	}
	const covered = hasQuestions(info) ? filesCovered(info) : undefined;
	const nothingLeft = files > 0 && info.due === 0 && info.topics.length > 0 && info.topics.every((topic) => topic.left === 0);
	const caughtUp = nothingLeft && hasQuestions(info);
	const heading = info.due > 0 ? "Today\u2019s review" : caughtUp ? "All caught up" : nothingLeft ? "Nothing to review yet" : covered === undefined ? "Review" : "Nothing due today";
	const line =
		files === 0
			? addingFirst(now, className)
				? `You can start reviewing once ${firstFileIn(now, className)}.`
				: addFiles
			: info.due > 0
				? [sessionLength(now, info), ...(covered === undefined ? [] : [covered])].join(". ")
				: covered !== undefined || caughtUp
					? `${covered ?? "There is nothing left to write questions from."} ${nextLine(info)}`
					: nothingLeft
						? "Fathom found nothing in this class\u2019s files to write questions from."
						: "Fathom writes questions from your pages and brings each one back just before you would forget it.";
	const label = info.due > 0 || covered === undefined ? "Start review" : "New questions";
	return h(
		"div",
		{ class: "column wide", "data-enter": `review-start-${className}` },
		h(
			"div",
			{ class: "rv-head" },
			reviewRing([], Math.min(info.due, info.daily), [h("b", {}, String(info.due)), h("small", {}, "due")]),
			h("div", { class: "rv-text" }, h("h2", {}, heading), h("p", { class: "muted" }, line), !nothingLeft && beginButton(className, label, files === 0)),
		),
		files > 0 && h("div", { class: "rv-grid" }, weekBars(info), reviewFileRows(className, info)),
	);
}

function pips(session: ReviewSession): Node {
	return h(
		"div",
		{ class: "pip-strip", role: "img", "aria-label": `Question ${String(session.at + 1)} of ${String(session.total)}` },
		...Array.from({ length: Math.max(session.total, session.cards.length) }, (_none, at) => at).map((at) => {
			const outcome = session.results[at];
			return h("i", { class: outcome === "remembered" ? "ok" : outcome === "missed" ? "no" : at === session.at ? "cur" : "" });
		}),
	);
}

function questionCard(now: Workspace, session: ReviewSession): Node | false {
	const card = cardOf(session);
	if (card === undefined) {
		return false;
	}
	const { graded, phase } = session;
	const graded_ = (phase === "graded" || phase === "writing") && graded !== undefined;
	const { passageId, file, unit, pageOrSlide, part } = graded_ ? graded : card;
	const citation: Citation = { number: 0, passageId, file, unit, pageOrSlide, ...(part === undefined ? {} : { part }) };
	const place = where(citation);
	const label = `${file}, ${place}`;
	const last = session.at + 1 >= session.total;
	const field = withBehaviour(
		h(
			"textarea",
			{
				name: "answer",
				dir: "auto",
				rows: "2",
				placeholder: "Answer from memory",
				"aria-label": "Your answer",
				...(hasFormula(card.question) ? { "aria-description": inPlainWords(card.question) } : { "aria-describedby": "review-question" }),
				...(phase === "asking" ? { "data-autofocus": "true" } : {}),
				...(graded_ || phase === "checking" ? { readonly: "" } : {}),
			},
			session.typed,
		),
		{ input: (answer) => ({ kind: "review", message: { kind: "typed", answer } }), keys: { Enter: { submit: true, ignoresHeld: true } } },
	);
	const feedback = graded_
		? keyed("feedback", h(
				"div",
				{ class: `feedback ${graded.outcome === "remembered" ? "ok" : "no"}`, "data-enter": `feedback-${String(session.ticket)}-${String(card.id)}`, role: "group", "aria-label": "Result" },
				h("b", {}, graded.outcome === "remembered" ? icon("check", 14) : false, gradeLine(graded)),
				h("p", { class: "quote-line" }, "Your notes say: ", h("q", { class: "quote", dir: direction(graded.quote) }, graded.quote)),
				press(
					label,
					{ kind: "showPage", citation },
					{ class: "source-card", "aria-label": `Show ${label}` },
					h("span", { class: `cover-thumb ${unit === "slide" ? "slides" : ""}`.trim() }, icon("page", 12)),
					h("span", { class: "label" }, h("b", { dir: direction(file) }, file), h("span", { class: "place" }, ` · ${place}`)),
				),
			))
		: false;
	const actions = phase === "writing"
		? h("div", { class: "q-actions" }, h("p", { class: "waiting", "data-enter": `writing-${String(session.ticket)}-${String(card.id)}`, "data-enter-delay": "200" }, reviewLine(now, session, "Writing the next question…")))
		: graded_
		? h(
				"div",
				{ class: "q-actions" },
				press("Next", { kind: "review", message: { kind: "next" } }, { class: "big-button", "data-autofocus": "true" }, last ? "See how it went" : "Next question", h("kbd", {}, "↵")),
			)
		: h(
				"div",
				{ class: "q-actions" },
				keyed(
					"check",
					needsSignIn(session)
						? signInFirst(now, h("button", { type: "submit", class: "big-button" }, "Try again", h("kbd", {}, "↵")))
						: h("button", { type: "submit", class: "big-button", ...(phase === "checking" ? { disabled: "" } : {}) }, phase === "checking" ? "Checking…" : "Check", phase === "checking" ? false : h("kbd", {}, "↵")),
				),
				phase === "checking" && press("Stop checking", { kind: "review", message: { kind: "stopCheck" } }, { class: "quiet-button stop-check", ...(session.stopping ? { disabled: "" } : {}) }, icon("stop", 14), session.stopping ? "Stopping…" : "Stop checking"),
				phase === "checking" && h("span", { class: "sr-only", role: "status" }, session.stopping ? "Stopping…" : ""),
				keyed("show-page", press("Show the page", { kind: "showPage", citation }, { class: "quiet-button", "aria-label": `Show the page, ${label}` })),
				keyed("not-known", press("I don\u2019t know", { kind: "review", message: { kind: "answer", answer: null } }, { class: "link-button", ...(phase === "checking" ? { disabled: "" } : {}) })),
			);
	return withBehaviour(
		h(
			"form",
			{ class: "q-card", "data-enter": `card-${String(session.ticket)}-${String(card.id)}` },
			h("p", { class: "q-source" }, icon("page", 13), h("span", {}, `From ${apart(file)}, ${place}`)),
			h("h3", { id: "review-question", dir: direction(card.question) }, ...withFormulas(card.question)),
			field,
			session.message !== undefined && h("p", { class: "trouble" }, session.message),
			feedback,
			actions,
		),
		{ submit: (fields) => ({ kind: "review", message: { kind: "answer", answer: fields["answer"] ?? "" } }) },
	);
}

function doneCard(now: Workspace, session: ReviewSession): Node {
	const total = session.cards.length;
	const { heading, summary } = reviewEnd(now, session);
	const round = needsSignIn(session) ? undefined : anotherRound(now, session);
	const buttons = h(
		"div",
		{ class: "q-actions center" },
		needsSignIn(session) && againButton(now, session),
		press("Back to Ask", { kind: "tab", tab: "ask" }, needsSignIn(session) ? { class: "quiet-button" } : { class: "big-button", "data-autofocus": "true" }),
		round !== undefined && keyed("another-round", press("Another round on this file", { kind: "review", message: { kind: "begin", className: session.className, topic: round } }, { class: "quiet-button" })),
		press("Back to Review", { kind: "review", message: { kind: "end" } }, { class: "quiet-button" }),
	);
	return h(
		"div",
		{ class: "done", "data-enter": `done-${String(session.ticket)}` },
		reviewRing(session.results, total, [icon("check", 18)]),
		h("h2", {}, heading),
		h("p", { class: "muted" }, summary),
		buttons,
	);
}

function sessionView(now: Workspace, session: ReviewSession): Node {
	if (session.phase === "starting") {
		const waits = reviewWaitsFor(now, session);
		const [label, ...mark]: [string, ...Child[]] = waits === undefined ? ["Stop writing", icon("stop", 14)] : ["Cancel"];
		return h(
			"div",
			{ class: "review-session" },
			h("p", { class: "waiting", "data-enter": `starting-${String(session.ticket)}`, "data-enter-delay": "200" }, h("span", {}, reviewLine(now, session, "Writing questions from your pages…"))),
			keyed("stop-writing", h("div", { class: "q-actions", "data-enter": `stop-writing-${String(session.ticket)}`, "data-enter-delay": "200" }, press(label, { kind: "review", message: { kind: "end" } }, { class: "quiet-button stop-writing" }, ...mark, label))),
		);
	}
	if (session.phase === "failed" || (session.phase === "done" && session.again === true)) {
		return h(
			"div",
			{ class: "review-session" },
			h("p", { class: "trouble" }, session.message ?? "The questions could not be made."),
			h("div", { class: "q-actions" }, againButton(now, session), press("Close", { kind: "review", message: { kind: "end" } }, { class: "quiet-button" })),
		);
	}
	if (session.phase === "done") {
		return h("div", { class: "review-session" }, doneCard(now, session));
	}
	const escEnds = now.reading === undefined && session.phase !== "checking" && !halfTyped(session);
	const end: Message = { kind: "review", message: { kind: "end" } };
	return withBehaviour(
		h(
			"div",
			{ class: "review-session" },
			h(
				"div",
				{ class: "r-top" },
				pips(session),
				h("span", { class: "r-count" }, `${String(session.at + 1)} of ${String(session.total)}`),
				iconButton("close", escEnds ? "End review  Esc" : "End review", end, { "aria-label": "End review", "data-one-click": "true" }),
			),
			questionCard(now, session),
		),
		{ keys: { Escape: escEnds ? { message: end } : now.reading === undefined ? { leave: true } : { message: { kind: "back" } } } },
	);
}

function reviewScreen(now: Workspace, className: string): Node {
	const { session } = now.review;
	const mine = session?.className === className ? session : undefined;
	return h(
		"section",
		{ class: "review-screen", id: "review", "aria-label": "Review" },
		h("div", { class: "scroll" }, mine === undefined ? reviewStart(now, className) : h("div", { class: "column" }, sessionView(now, mine))),
	);
}

function homeDue(now: Workspace): Node | false {
	const lines = classNamed(now).filter((name) => dueIn(now, name) > 0);
	const [first] = [...lines].sort((a, b) => dueIn(now, b) - dueIn(now, a));
	if (first === undefined) {
		return false;
	}
	const total = lines.reduce((sum, name) => sum + dueIn(now, name), 0);
	return h(
		"div",
		{ class: "due-today" },
		h("p", {}, `${plural(total, "question")} due today`),
		press("Review", { kind: "reviewTab", className: first }, { class: "quiet-button", "aria-label": `Review the questions due${lines.length > 1 ? `, starting with ${first}` : ` in ${first}`}` }),
	);
}

function greeting(now: Workspace): string {
	const hour = now.clock?.hour;
	if (hour === undefined) {
		return "Welcome back";
	}
	return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function ago(iso: string, now: Workspace): string {
	const then = Date.parse(iso);
	if (now.clock === undefined || Number.isNaN(then)) {
		return "";
	}
	const minutes = Math.max(0, Math.round((now.clock.at - then) / 60_000));
	if (minutes < 1) {
		return "just now";
	}
	if (minutes < 60) {
		return `${String(minutes)} min ago`;
	}
	const hours = Math.round(minutes / 60);
	if (hours < 24) {
		return `${String(hours)} h ago`;
	}
	const days = Math.round(hours / 24);
	return days < 7 ? `${String(days)} ${days === 1 ? "day" : "days"} ago` : new Date(then).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function classCard(now: Workspace, name: string): Node {
	const files = filesOf(now, name);
	const pages = files.reduce((sum, file) => sum + file.pageCount, 0);
	const used = Math.min(pagesCitedIn(now, name), pages);
	const share = pages === 0 ? 0 : Math.round((used / pages) * 100);
	const due = dueIn(now, name);
	const target: Target = { kind: "class", name };
	const colour = colourOf(now, name);
	return keyed(`card-${name}`, withBehaviour(
		h(
			"li",
			{ class: "class-card" },
			press(
				name,
				{ kind: "pick", className: name },
				{ class: "card-open", "aria-label": `Open ${name}` },
				h("span", { class: "card-cover", style: `--swatch: ${colour}`, "aria-hidden": "true" }, h("svg", { viewBox: "0 0 200 60", preserveAspectRatio: "none" }, h("path", { d: "M0 38 C30 20 60 52 100 34 S170 18 200 36 V60 H0Z" }))),
				h("span", { class: "card-body" }, h("b", { class: "card-name", dir: direction(name) }, name), h("small", {}, `${holding(files)}${due > 0 ? ` \u00b7 ${String(due)} due` : ""}`), h("span", { class: "bar", role: "img", "aria-label": `${String(share)}% of this class's pages used in your answers`, "data-tip": "Pages your answers have drawn on" }, h("span", { class: "fill", style: `width: ${String(share)}%` }))),
			),
			moreButton(`More for ${name}`, target),
		),
		{ menu: ({ x, y }) => ({ kind: "menu", target, x, y }) },
	));
}

function homeScreen(now: Workspace): Node {
	const names = classNamed(now);
	const none = now.classes?.shown === "classes" && names.length === 0;
	const latest = latestChat(now);
	const opensLatest: Message | undefined = latest && { kind: "chat", className: latest.className, conversation: latest.chat.number };
	const resume =
		latest === undefined || opensLatest === undefined
			? false
			: press(
					chatName(latest.chat),
					opensLatest,
					{ class: "resume", "aria-label": `Resume: ${chatName(latest.chat)}` },
					h("span", { class: "resume-tile", "aria-hidden": "true" }, icon("ask", 16)),
					h("span", { class: "resume-text" }, h("b", {}, `Pick up ${apart(latest.className)}`), h("small", {}, [apart(chatName(latest.chat)), ago(latest.chat.lastAskedAt, now)].filter((part) => part !== "").join(" \u00b7 "))),
					h("span", { class: "resume-go", "aria-hidden": "true" }, "Resume"),
				);
	return h(
		"section",
		{ class: "home", id: "home", "aria-label": "Home" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h("h2", { class: "page-title" }, none ? "Make your first class" : greeting(now)),
				!none && names.length > 0 && h("p", { class: "home-sub" }, names.length === 1 ? "1 class" : `${String(names.length)} classes`),
				now.classes === undefined && status("working", "Opening your library\u2026"),
				now.classes !== undefined && now.classes.shown !== "classes" && status("trouble", now.classes.message),
				now.classes?.shown === "problem" && press("Try again", { kind: "openAgain" }, { class: "primary-small", ...(now.openingAgain ? { disabled: "" } : {}) }),
				none && h("p", { class: "muted" }, "A class holds the course files you study from, like Hydrology."),
				resume,
				homeDue(now),
				h("ul", { class: "cards" }, ...names.map((name) => classCard(now, name)), h("li", { class: "class-card new" }, press("New class", { kind: "making", open: true }, { class: "card-open new-open" }, icon("plus", 18), h("span", { class: "card-name" }, "New class")))),
			),
		),
	);
}

function textPage(source: PageText): Node {
	const { rows, first, last } = sourceRows(source);
	return h(
		"div",
		{ class: "page" },
		...rows.map((row) =>
			h(
				"div",
				{ class: row.number >= first && row.number <= last ? "row marked" : "row" },
				h("span", { class: "n", "aria-hidden": "true" }, String(row.number)),
				h("span", { class: "t", dir: direction(row.pieces.map((piece) => piece.text).join("")) }, ...row.pieces.map((piece) => (piece.marked ? h("mark", {}, piece.text) : piece.text))),
			),
		),
	);
}

function pageWords(unit: Unit, text: string, pictured: boolean): Child[] {
	return text.trim() === ""
		? [h("p", { class: "muted" }, `Fathom found no text on this ${unit}. It may be a scan, a picture or damaged.`)]
		: [pictured && h("p", { class: "reader-label" }, `Text on this ${unit}`), textPage({ before: text, marked: "", after: "" })];
}

function turnedWords({ page, texts, drawn }: NonNullable<Workspace["reading"]>): Child[] {
	const read = texts[page];
	if (read === undefined) {
		return [];
	}
	return read.shown === "page" ? pageWords(read.unit, read.text, true) : [typeof drawn[page] === "object" && h("p", { class: "muted" }, read.message)];
}

function pagePicture(picture: SourcePicture, file: string, unit: Unit, page: number): Node {
	const percent = (fraction: number): string => `${(fraction * 100).toFixed(2)}%`;
	return h(
		"figure",
		{ class: "page-picture", style: `aspect-ratio: ${String(picture.width)} / ${String(picture.height)}` },
		h("img", { src: picture.src, width: String(picture.width), height: String(picture.height), alt: `${unit[0]?.toUpperCase() ?? ""}${unit.slice(1)} ${String(page)} of ${file}`, decoding: "sync" }),
		...picture.marks.map((mark) =>
			h("span", { class: "passage-mark", style: `left: ${percent(mark.left)}; top: ${percent(mark.top)}; width: ${percent(mark.right - mark.left)}; height: ${percent(mark.bottom - mark.top)}`, "aria-hidden": "true" }),
		),
	);
}

function inPreview(file: string): boolean {
	return file.toLowerCase().endsWith(".pdf");
}

function pageBox(unit: Unit, page: number, pageCount: number): Node {
	return withBehaviour(
		h(
			"form",
			{ class: "page-box" },
			h("span", { "aria-hidden": "true" }, unit === "slide" ? "Slide" : "Page"),
			h("input", { name: "page", value: String(page), inputmode: "numeric", autocomplete: "off", "aria-label": `Go to ${unit}, 1 to ${String(pageCount)}`, style: `width: calc(${String(String(pageCount).length)}ch + 14px)` }),
			h("span", { "aria-hidden": "true" }, `of ${String(pageCount)}`),
		),
		{ submit: ({ page: typed = "" }) => ({ kind: "goToPage", page: /^\s*-?\d+\s*$/.test(typed) ? Number(typed) : page }) },
	);
}

function pageAt(unit: Unit, page: number, pageCount: number): string {
	return `${unit === "slide" ? "Slide" : "Page"} ${String(page)} of ${String(pageCount)}`;
}

function pageLine(said: string, box: Node, after: Child): Node {
	return h("div", { class: "where" }, h("span", { class: "sr-only", id: "beside-page", "aria-live": "polite" }, said), box, after);
}

function pageArrows(unit: Unit, page: number, pageCount: number): Node[] {
	const arrow = (by: -1 | 1, tip: string, name: IconName): Node =>
		press(tip, { kind: "stepPage", by }, { class: "icon-button", "aria-label": tip, "data-tip": tip, ...(page + by < 1 || page + by > pageCount ? { disabled: "" } : {}) }, icon(name, 16));
	return [arrow(-1, `Previous ${unit}`, "prev"), arrow(1, `Next ${unit}`, "next")];
}

function pageKeys(pageCount: number, waiting: boolean): Readonly<Record<string, Key>> {
	const turn = (message: Message): Key => ({ message, outsideFields: true, ignoresHeld: waiting });
	const back = turn({ kind: "stepPage", by: -1 });
	const on = turn({ kind: "stepPage", by: 1 });
	return { ArrowLeft: back, PageUp: back, ArrowRight: on, PageDown: on, Home: turn({ kind: "goToPage", page: 1 }), End: turn({ kind: "goToPage", page: pageCount }) };
}

function pageArea(file: string): Readonly<Record<string, string>> {
	return { class: "source-scroll", role: "group", tabindex: "0", "aria-label": `${inPreview(file) ? "Pages" : "Slides"} of ${file}` };
}

function openButton(file: string): Node {
	const opener = inPreview(file) ? "Open in Preview" : "Open file";
	return h("div", { class: "page-acts" }, press(opener, { kind: "preview" }, { class: "icon-button", "aria-label": opener, "data-tip": opener }, actGlyph("open", 18)));
}

function pictureOf(reading: NonNullable<Workspace["reading"]>, source: Extract<SourceView, { shown: "source" }>): Node {
	const { page } = reading;
	const cited = page === source.pageOrSlide;
	const shown = cited ? source.picture : (reading.drawn[page] ?? null);
	if (typeof shown === "object" && shown !== null) {
		return pagePicture(shown, source.file, source.unit, page);
	}
	const size = source.picture === null ? "" : `aspect-ratio: ${String(source.picture.width)} / ${String(source.picture.height)}`;
	return h("div", { class: "picture-wait", role: "status", style: size }, shown ?? `Drawing ${source.unit} ${String(page)}…`);
}

function sameNameNow(now: Workspace, className: string, citation: Citation): ShownFile | undefined {
	const [file, ...others] = classNamed(now).flatMap((name) => filesOf(now, name)).filter((each) => each.filename === citation.file);
	return file !== undefined && others.length === 0 && filesOf(now, className).includes(file) && citation.pageOrSlide <= file.pageCount ? file : undefined;
}

function sourceBody(now: Workspace, reading: NonNullable<Workspace["reading"]>, source: SourceView): Node {
	const { className, citation } = reading;
	if (source.shown === "missing") {
		const cited = `Cited from ${apart(citation.file)}, ${where(citation)}.`;
		const file = sameNameNow(now, className, citation);
		const words = file === undefined ? source.message : `Fathom no longer has the copy of ${apart(citation.file)} this came from. The one in this class now may be different.`;
		const page = citation.pageOrSlide;
		return h("div", { class: "missing" }, h("p", {}, words), h("p", { class: "muted" }, cited), file !== undefined && press(`Open ${citation.unit} ${String(page)}`, { kind: "open-file", id: file.id, page }, { class: "quiet-button" }));
	}
	if (source.shown !== "source") {
		return status("trouble", source.message);
	}
	const copied = now.copied?.className === className && now.copied.reply === -1;
	const pictured = source.picture !== null || source.wordsOnly === true;
	const noun = source.unit === "slide" ? "slide" : "page";
	const notes = source.part === "notes";
	const onCited = reading.page === source.pageOrSlide;
	const quoted = onCited && source.marked !== "";
	const words = source.marked === "" ? pageWords(source.unit, `${source.before}${source.after}`, false) : [textPage(source)];
	return h(
		"div",
		{ class: "source-body", "data-enter": `source-${className}-${citation.passageId}` },
		onCited && notes && h("p", { class: "part-label" }, "Speaker notes"),
		onCited && !quoted && h("p", { class: "muted" }, `This ${noun} has no text of its own, so the answer was read from its picture.`),
		quoted && h("blockquote", { class: "cited-quote", dir: direction(citedWords(source.marked)) }, ...quoteParts(source.marked, notes ? "notes" : source.unit).map((part) => h("p", { dir: direction(part) }, part))),
		quoted && h("div", { class: "quote-actions" }, press(copied ? "Copied" : "Copy quote", { kind: "copyQuote" }, { class: "icon-button", "aria-label": "Copy quote", "data-tip": copied ? "Copied" : "Copy quote" }, actGlyph(copied ? "check" : "copy", 16))),
		quoted && pictured && h("p", { class: "reader-label" }, notes ? "The slide these notes belong to" : `Where it sits on ${noun} ${String(source.pageOrSlide)}`),
		pictured && keyed("picture", pictureOf(reading, source)),
		pictured && keyed("page-acts", openButton(source.file)),
		pictured && reading.opened !== undefined && h("p", { class: "reader-hint", role: "status" }, `${inPreview(source.file) ? "Opened in Preview" : "Opened"}. Go to ${noun} ${String(reading.opened)}.`),
		quoted && pictured && source.unit === "slide" && keyed("picture-note", h("p", { class: "picture-note" }, notes ? "Speaker notes are not on the slide, so its picture carries no mark." : "A slide is one passage, so its picture carries no mark.")),
		...(pictured ? [] : words),
		onCited && source.wordsOnly === true && h("div", { class: "words-meanwhile", "data-enter": `words-${citation.passageId}`, "data-enter-delay": "200" }, ...words),
		...(onCited ? [] : turnedWords(reading)),
	);
}

function evidence(now: Workspace, reading: NonNullable<Workspace["reading"]>): Node {
	const { citation, page, source } = reading;
	const file = source?.shown === "source" ? source.file : citation.file;
	const pictured = source?.shown === "source" && (source.picture !== null || source.wordsOnly === true) ? source : undefined;
	const turning = pictured === undefined ? {} : pageKeys(pictured.pageCount, page !== pictured.pageOrSlide && reading.drawn[page] === undefined);
	const ofNotes = source?.shown === "source" && source.part === "notes" && page === source.pageOrSlide ? ` · ${speakerNotes}` : "";
	const place = source?.shown === "source" ? `${pageAt(source.unit, page, source.pageCount)}${ofNotes}` : where(citation);
	return withBehaviour(
		h(
			"aside",
			{ class: "source-panel reader", id: "evidence", "aria-label": "Source" },
			h(
				"div",
				{ class: "source-head" },
				h("div", { class: "source-name" }, h("div", { class: "source-line" }, h("b", { class: "source-title", id: "beside-name", ...headingAt(2), dir: direction(file) }, file), citation.number > 0 && h("span", { class: "source-tag", "aria-label": `Source ${String(citation.number)}` }, String(citation.number))), pictured === undefined ? h("small", { class: source?.shown === "source" ? "where" : "place", id: "beside-page" }, place) : pageLine(place, pageBox(pictured.unit, page, pictured.pageCount), ofNotes !== "" && h("span", { class: "of-class", "aria-hidden": "true" }, ofNotes.trim()))),
				...(pictured === undefined ? [] : pageArrows(pictured.unit, page, pictured.pageCount)),
				keyed("close-source", press("Back to conversation", { kind: "back" }, { class: "icon-button back", "aria-label": "Close source", "aria-describedby": "beside-name beside-page", "data-tip": "Close  Esc" }, icon("close", 16))),
			),
			h("div", pageArea(file), source === undefined ? h("p", { class: "waiting", role: "status", "data-enter": `opening-${citation.passageId}`, "data-enter-delay": "200" }, `Opening ${where(citation)}…`) : sourceBody(now, reading, source)),
		),
		{ keys: { Escape: { message: { kind: "back" } }, ...turning } },
	);
}

function paletteIcon(message: Message): IconName {
	switch (message.kind) {
		case "chat":
		case "unsaved-chat":
		case "question":
		case "askIn":
			return "ask";
		case "open":
		case "open-file":
			return "page";
		default:
			return "go";
	}
}

function rowName({ label, hint, chat, page }: Found): Record<string, string> {
	if (page !== undefined) {
		return { "aria-label": [apart(label), apart(page.file), page.place, ...(page.elsewhere ? [apart(hint)] : []), ...(page.title.length > 0 && page.snippet.length > 0 ? [apart(page.snippet.join(""))] : [])].join(", ") };
	}
	return chat === undefined ? {} : { "aria-label": `${apart(label)}, asked in the chat \u201c${apart(chat)}\u201d, ${apart(hint)}` };
}

function pageRow({ title, snippet, file, place }: NonNullable<Found["page"]>): Node {
	const line = (name: string, pieces: string[]): Node | false => pieces.length > 0 && h("span", { class: name, dir: direction(pieces.join("")) }, ...pieces.map((piece, at) => (at % 2 === 1 ? h("mark", {}, piece) : piece)));
	return h(
		"span",
		{ class: "asked" },
		h("span", { class: "found-words", dir: direction([...title, " ", ...snippet].join("")) }, line("found-title", title), title.length > 0 && snippet.length > 0 && " ", line("found-line", snippet)),
		h("span", { class: "found-place" }, h("span", { class: "found-file", dir: direction(file) }, file), h("span", {}, ` \u00b7 ${place}`)),
	);
}

function searchPalette(now: Workspace): Node | false {
	const { palette } = now;
	if (palette === undefined) {
		return false;
	}
	const results = paletteResults(now);
	const selected = paletteSelected(now);
	const blocked = whyNotAsked(now);
	const readingQuestions = results.length === 0 && blocked === undefined && palette.questions === undefined ? "Looking through your questions…" : "";
	const failed = palette.pages?.failed;
	const notSearched = failed === undefined ? "" : "Your files could not be searched.";
	const nothing = failed === undefined && foundNothing(now) ? "Nothing matches" : "";
	const none = notSearched || readingQuestions || (results.length === 0 && blocked === undefined && lookingInFiles(now) ? "Looking through your files…" : nothing);
	const firstPage = results.findIndex((result) => result.page !== undefined);
	const field = withBehaviour(
		h("input", { name: "query", dir: "auto", placeholder: "Search or ask anything…", "aria-label": "Search", autocomplete: "off", "data-autofocus": "true", role: "combobox", "aria-expanded": "true", "aria-controls": "palette-results", ...(blocked === undefined ? {} : { "aria-describedby": "palette-blocked" }), ...(results[selected] === undefined ? {} : { "aria-activedescendant": `palette-option-${String(selected)}` }) }),
		{
			input: (query) => ({ kind: "typed", query }),
			keys: {
				ArrowDown: { message: { kind: "move", step: 1 } },
				ArrowUp: { message: { kind: "move", step: -1 } },
				Tab: { message: { kind: "move", step: 1 } },
				"Shift+Tab": { message: { kind: "move", step: -1 } },
				Escape: { message: { kind: "search", open: false } },
				Enter: { message: { kind: "choose" } },
			},
		},
	);
	return withBehaviour(
		h(
			"div",
			{ class: "scrim", "data-self-click": "true" },
			h(
				"div",
				{ class: "palette", role: "dialog", "aria-label": "Search" },
				field,
				h(
					"ul",
					{ id: "palette-results", role: "listbox" },
					blocked !== undefined && h("li", { class: "none", role: "presentation" }, h("span", { id: "palette-blocked", role: "status" }, blocked)),
					...results.flatMap((result, at) => [
						...(at === firstPage ? [keyed("in-your-files", h("li", { class: "heading", role: "presentation" }, "In your files"))] : []),
						keyed(rowKey(result), withBehaviour(
								h(
									"li",
									{ role: "option", id: `palette-option-${String(at)}`, "aria-selected": String(at === selected), ...rowName(result) },
									icon(paletteIcon(result.message), 14),
									result.page !== undefined
										? pageRow(result.page)
										: result.chat === undefined
										? h("span", { class: "label", dir: direction(result.label) }, result.label)
										: h("span", { class: "asked" }, h("span", { class: "label", dir: direction(result.label) }, result.label), h("span", { class: "in-chat" }, `in \u201c${apart(result.chat)}\u201d`)),
									result.page?.elsewhere !== false && h("small", { dir: direction(result.hint) }, result.hint),
									at === selected && h("kbd", { "aria-hidden": "true" }, "↵"),
								),
								{ click: { kind: "choose", at } },
							)),
					]),
					none !== "" && h("li", { class: "none", "aria-hidden": "true" }, none),
				),
				h("p", { class: "sr-only", "aria-live": "polite" }, failed === "problem" ? notSearched : readingQuestions || nothing),
			),
		),
		{ click: { kind: "search", open: false } },
	);
}

function viewer(viewing: NonNullable<Workspace["viewing"]>): Node {
	const { view: page } = viewing;
	const loaded = page?.shown === "page" ? page : undefined;
	const pageCount = loaded?.pageCount ?? viewing.pageCount;
	const { unit } = viewing;
	const body =
		page === undefined
			? h("p", { class: "waiting", role: "status", "data-enter": `file-${viewing.id}-${String(viewing.page)}`, "data-enter-delay": "200" }, `Opening ${unit} ${String(viewing.page)}\u2026`)
			: loaded === undefined
				? status("trouble", page.shown === "page" ? "" : page.message)
				: h(
						"div",
						{ class: "source-body", "data-enter": `file-${viewing.id}-${String(viewing.page)}` },
						loaded.picture !== undefined && pagePicture(loaded.picture, loaded.file, loaded.unit, loaded.pageOrSlide),
						...pageWords(loaded.unit, loaded.text, loaded.picture !== undefined),
					);
	return withBehaviour(
		h(
			"aside",
			{ class: "source-panel", id: "evidence", "aria-label": "File" },
			h(
				"div",
				{ class: "source-head" },
				h("div", { class: "source-name" }, h("b", { class: "source-title", id: "beside-name", ...headingAt(2), dir: direction(viewing.file) }, viewing.file), pageLine(pageAt(unit, viewing.page, pageCount), pageBox(unit, viewing.page, pageCount), h("span", { class: "of-class" }, `\u00b7 ${apart(viewing.className)}`))),
				...pageArrows(unit, viewing.page, pageCount),
				press("Close file", { kind: "close-file" }, { class: "icon-button back", "aria-label": "Close file", "aria-describedby": "beside-name beside-page", "data-tip": "Close  Esc" }, icon("close", 16)),
			),
			h("div", pageArea(viewing.file), body),
		),
		{ keys: { Escape: { message: { kind: "close-file" } }, ...pageKeys(pageCount, page === undefined) } },
	);
}

function menuItems(now: Workspace, menu: NonNullable<Workspace["menu"]>): Node[] {
	const { target } = menu;
	const item = (label: string, name: IconName, click: Message, attrs: Readonly<Record<string, string>> = {}): Node =>
		press(label, click, { class: "menu-item", role: "menuitem", ...attrs }, icon(name, 14), h("span", { class: "label" }, label));
	if (menu.moving && target.kind === "chat") {
		const others = classNamed(now).filter((name) => name !== target.className);
		return [
			h("p", { class: "menu-title" }, "Move to"),
			...others.map((name, at) => press(name, { kind: "move-chat", className: target.className, conversation: target.conversation, to: name }, { class: "menu-item", role: "menuitem", title: name, ...(at === 0 ? { "data-autofocus": "true" } : {}) }, swatch(now, name), h("span", { class: "label", dir: direction(name) }, name))),
		];
	}
	switch (target.kind) {
		case "chat": {
			const others = classNamed(now).filter((name) => name !== target.className);
			return [
				item("Rename", "pencil", { kind: "rename-start", target }, { "data-autofocus": "true" }),
				others.length === 0 ? h("button", { type: "button", class: "menu-item", role: "menuitem", disabled: "", "data-tip": "Make another class first" }, icon("arrow", 14), h("span", { class: "label" }, "Move to another class")) : item("Move to another class", "arrow", { kind: "menu-move" }),
				item("Delete", "trash", { kind: "remove", target }, { class: "menu-item danger" }),
			];
		}
		case "class":
			return [item("Rename", "pencil", { kind: "rename-start", target }, { "data-autofocus": "true" }), item("Delete", "trash", { kind: "remove", target }, { class: "menu-item danger" })];
		case "file":
			return [item("Open", "page", { kind: "open-file", id: target.id }, { "data-autofocus": "true" }), item("Review this file", "redo", { kind: "reviewFile", id: target.id }, busy(now.review.session) ? { disabled: "" } : {}), item("Rename", "pencil", { kind: "rename-start", target }), item("Delete", "trash", { kind: "remove", target }, { class: "menu-item danger" })];
	}
}

function menuView(now: Workspace): Node | false {
	const { menu } = now;
	if (menu === undefined) {
		return false;
	}
	const items = menuItems(now, menu);
	const room = Math.max(190, items.length * 29 + 24);
	return withBehaviour(
		h(
			"div",
			{ class: "menu-scrim", "data-self-click": "true" },
			withBehaviour(h("div", { class: "popup", role: "menu", "aria-label": "Actions", style: `left: min(${String(Math.round(menu.x))}px, calc(100vw - 232px)); top: min(${String(Math.round(menu.y))}px, max(8px, calc(100vh - ${String(room)}px)))`, "data-enter": `menu-${String(menu.moving)}` }, ...items), {
				keys: { Escape: { message: { kind: "menu-close" } } },
			}),
		),
		{ click: { kind: "menu-close" }, menu: () => ({ kind: "menu-close" }) },
	);
}

function toastsView(now: Workspace): Node | false {
	const shown = noticesOf(now).filter((toast) => toast.undo === undefined || canUndo(now, toast)).reverse();
	return shown.length > 0 && h("div", { class: "toasts" }, ...shown.map((toast, at) => toastView(toast, opensReady(now, toast), toast.id === offeredLast(now)?.id, shown.length - 1 - at)));
}

function toastView({ id, text, name = text, undo }: Toast, ready: Ready | undefined, answersKey: boolean, under: number): Node {
	return keyed(`toast-${String(id)}`, h("div", { class: "toast", "data-enter": `toast-${String(id)}` }, h("span", { class: "toast-text" }, text), under > 0 && h("span", { class: "toast-more", "aria-hidden": "true" }, `${String(under)} more`), ready !== undefined && press("Open", { kind: "openReady", id: ready.id }, { class: "toast-undo toast-open", "aria-label": `Open: ${readyText(ready)}` }, "Open"), undo !== undefined && press("Undo", { kind: "undo", id }, { class: "toast-undo", "aria-label": `Undo: ${name}`, ...(answersKey ? { "aria-keyshortcuts": "Meta+Z", "data-tip": "Undo  ⌘Z", "data-tip-above": "" } : {}) }, icon("undo", 14), h("span", {}, "Undo"))));
}

function dropOverlay(now: Workspace): Node | false {
	if (!now.dropping) {
		return false;
	}
	const target = dropTarget(now);
	return h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("div", { class: "drop-card" }, icon("upload", 22), h("b", {}, target === undefined ? "Open a class first" : `Drop to add to ${apart(target)}`), h("small", {}, target === undefined ? "Then drop PDF or PowerPoint files here" : "PDF and PowerPoint files")));
}

export function frameStyle(frame: Frame): string {
	return `--sidebar-width: ${String(frame.sidebar)}px; --panel-width: ${String(frame.panel)}px`;
}

function dragEdge(now: Workspace, edge: Edge, label: string, sized: string): Node {
	const { least, most } = edgeLimits[edge];
	return { ...h("div", { class: "drag-edge", "data-edge": edge, role: "separator", tabindex: "0", "aria-label": label, "aria-orientation": "vertical", "aria-controls": sized, "aria-valuenow": String(now.frame[edge]), "aria-valuemin": String(least), "aria-valuemax": String(most) }), key: `edge-${edge}`, edge };
}

export function view(now: Workspace): Node {
	const { chosen, reading, tab, viewing } = now;
	const main =
		chosen === undefined ? homeScreen(now) : tab === "files" ? filesScreen(now, chosen) : tab === "review" ? reviewScreen(now, chosen) : tab === "map" ? mapScreen(now, chosen) : conversation(now, chosen);
	const beside = openBeside(now);
	const panel =
		beside === "source" && reading !== undefined
			? keyed(`source-${reading.className}-${reading.citation.passageId}`, evidence(now, reading))
			: beside === "file" && viewing !== undefined
				? keyed(`file-${viewing.id}`, viewer(viewing))
				: beside === "topic" && chosen !== undefined && keyedIf(`topic-panel-${chosen}`, topicDetail(now, chosen));
	return h(
		"div",
		{ class: "app", "data-sidebar": sidebarShown(now) ? "open" : "closed", "data-panel": beside === undefined ? "closed" : "open", "data-tight": String(now.tight), style: frameStyle(now.frame) },
		h("div", { class: "titlebar" }),
		iconButton("sidebar", "Show or hide sidebar", { kind: "sidebar" }, { class: "icon-button sidebar-button", "data-one-click": "true", "aria-pressed": String(sidebarShown(now)) }),
		sidebar(now),
		h(
			"main",
			{ class: "main" },
			header(now),
			keyedIf("adding", !sidebarShown(now) && importLine(now)),
			now.trouble !== undefined && keyed("banner", h("div", { class: "banner" }, icon("warning", 16), h("p", { role: "alert" }, now.trouble))),
			keyedIf("claude-banner", claudeBanner(now)),
			keyed("content", h("div", { class: "content" }, keyed(`screen-${chosen === undefined ? "home" : tab}`, main))),
		),
		dragEdge(now, "sidebar", "Sidebar width", "side"),
		keyedIf("search", searchPalette(now)),
		keyedIf("menu", menuView(now)),
		keyedIf("toasts", toastsView(now)),
		keyedIf("drop", dropOverlay(now)),
		panel !== false && { ...panel, slidesAway: true },
		dragEdge(now, "panel", "Right sidebar width", beside === "topic" ? "topic" : "evidence"),
		keyed("announcement", h("p", { class: "sr-only", role: "status", "aria-live": "polite" }, now.announcement)),
	);
}
