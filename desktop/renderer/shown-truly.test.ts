import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationsView, ConversationView, GuideHint, SavedReply } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { opening, update } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

type Child = Node | string;

function texts(node: Child): string {
	return typeof node === "string" ? node : node.children.map(texts).join("");
}

function nodes(node: Child, wanted: (each: Node) => boolean): Node[] {
	if (typeof node === "string") {
		return [];
	}
	return [...(wanted(node) ? [node] : []), ...node.children.flatMap((child) => nodes(child, wanted))];
}

function withClass(node: Node, name: string): Node[] {
	return nodes(node, (each) => (each.attrs["class"] ?? "").split(" ").includes(name));
}

function only(found: Node[]): Node {
	assert.equal(found.length, 1, `expected one node, found ${String(found.length)}`);
	const [first] = found;
	assert.ok(first);
	return first;
}

function clicked(node: Node): Message {
	assert.ok(node.click, `${texts(node)} does nothing when clicked`);
	return node.click;
}

function sent(form: Node, fields: Record<string, string>): Message {
	assert.ok(form.submit, "the form sends nothing");
	return form.submit(fields);
}

function run(start: Workspace, ...messages: Message[]): { workspace: Workspace; requests: Request[] } {
	let workspace = start;
	const requests: Request[] = [];
	for (const message of messages) {
		const step = update(workspace, message);
		workspace = step.workspace;
		requests.push(...(step.requests ?? []));
	}
	return { workspace, requests };
}

function press(now: Workspace, node: Node): Workspace {
	return run(now, clicked(node)).workspace;
}

function button(within: Node, words: string): Node {
	return only(nodes(within, (each) => each.tag === "button" && texts(each) === words));
}

const medieval = "Medieval Trade";
const loaded = run(opening, { kind: "classes", view: given.library }).workspace;
const rowsOf = (now: Workspace, name: string): Node => only(withClass(view(now), "class").filter((each) => texts(only(withClass(each, "class-toggle"))) === name));
const pick = (now: Workspace, name: string): Workspace => press(now, only(withClass(rowsOf(now, name), "class-toggle")));

function withLists(...lists: (ConversationsView & { shown: "conversations" })[]): Workspace {
	return lists.reduce((now, shown) => {
		const picked = run(now, clicked(only(withClass(rowsOf(now, shown.className), "class-toggle"))));
		const asked = picked.requests.find((each) => each.call === "listConversations");
		assert.ok(asked, `the chats of ${shown.className} were not asked for`);
		return run(picked.workspace, { kind: "listed", className: shown.className, ticket: asked.ticket, view: shown }).workspace;
	}, loaded);
}

function chats(shown: ConversationsView): ConversationsView & { shown: "conversations" } {
	assert.ok(shown.shown === "conversations");
	return shown;
}

const listed = withLists(chats(given.cellBiologyConversations), chats(given.hydrologyConversations));

function openChat(now: Workspace, className: string, conversation: number, view: ConversationView): Workspace {
	const loading = run(now, { kind: "chat", className, conversation });
	const asked = loading.requests.find((each) => each.call === "showConversation");
	return asked === undefined ? loading.workspace : run(loading.workspace, { kind: "shown", className, ticket: asked.ticket, view }).workspace;
}

function showing(...replies: SavedReply[]): Workspace {
	return openChat(listed, given.hydrology, 1, { shown: "conversation", className: given.hydrology, conversation: 1, replies });
}

const replyAt = (now: Workspace, at: number): Node => only(nodes(view(now), (each) => each.attrs["data-reply"] === String(at)));
const ask = (now: Workspace, question: string): Workspace => run(now, sent(only(withClass(view(now), "composer")), { question })).workspace;

const menuItem = (now: Workspace, words: string): Node => button(only(withClass(view(now), "popup")), words);

function menuAt(now: Workspace, node: Node): Workspace {
	assert.ok(node.clickAt, "it opens no menu");
	return run(now, node.clickAt({ x: 0, y: 0 })).workspace;
}

test("the menus on the open chat's name and on a chat's row act on that chat, not on the one that is open, another one of the class or the one with its number in another class, and a file's menu acts on that file", () => {
	const open = [
		{ className: given.hydrology, conversation: 1, shown: given.hydrologyConversation1, question: given.grounded.question },
		{ className: given.hydrology, conversation: 2, shown: given.hydrologyConversation2, question: given.twoParagraphs.question },
		{ className: given.cellBiology, conversation: 1, shown: given.cellBiologyConversation1, question: given.membrane.question },
	];
	const opened = open.map((each) => openChat(listed, each.className, each.conversation, each.shown));
	for (const [at, { className, conversation, question }] of open.entries()) {
		const row = (now: Workspace): Node => only(nodes(rowsOf(now, className), (each) => each.attrs["aria-label"] === `More for ${question}`));
		const there = opened[at];
		assert.ok(there);
		for (const menu of [menuAt(there, only(withClass(view(there), "chat-name"))), ...[pick(listed, medieval), ...opened].map((now) => menuAt(now, row(now)))]) {
			const target = { kind: "chat", className, conversation };
			assert.deepEqual(press(menu, menuItem(menu, "Delete")).pending.map((each) => each.target), [target]);
			assert.deepEqual(press(menu, menuItem(menu, "Rename")).renaming?.target, target);
			const moving = press(menu, menuItem(menu, "Move to another class"));
			for (const to of [given.hydrology, medieval, given.cellBiology].filter((name) => name !== className)) {
				const moved = run(moving, clicked(menuItem(moving, to))).requests.find((each) => each.call === "moveConversation");
				assert.deepEqual(moved && [moved.className, moved.conversation, moved.to], [className, conversation, to]);
			}
		}
	}

	const onFiles = run(pick(loaded, given.hydrology), { kind: "tab", tab: "files" }).workspace;
	const files = [["d-1c0a", "watershed-notes.pdf"], ["d-9f42", "groundwater-week-5.pptx"]] as const;
	for (const now of [onFiles, ...files.map(([id]) => run(onFiles, { kind: "open-file", id }).workspace)]) {
		for (const [id, filename] of files) {
			const menu = menuAt(now, only(nodes(view(now), (each) => each.attrs["aria-label"] === `More for ${filename}`)));
			const shown = press(menu, menuItem(menu, "Open"));
			assert.deepEqual([shown.viewing?.id, shown.viewing?.file], [id, filename]);
			const target = { kind: "file", className: given.hydrology, id, filename };
			assert.deepEqual(press(menu, menuItem(menu, "Rename")).renaming?.target, target);
			assert.deepEqual(press(menu, menuItem(menu, "Delete")).pending.map((each) => each.target), [target]);
		}
	}
});

test("a click on a row in Search goes to that row, the first, a middle or the last, whichever row the arrow keys had picked", () => {
	const searching = run(listed, { kind: "search", open: true }, { kind: "typed", query: "base flow" }).workspace;
	const rows = (now: Workspace): Node[] => nodes(view(now), (each) => each.attrs["role"] === "option");
	const chatOfRow = (words: string): number => given.hydrologyConversations.shown === "conversations" ? given.hydrologyConversations.conversations.find((each) => words.startsWith(each.firstQuestion))?.number ?? 0 : 0;
	const chatRows = rows(searching).map((row, at) => ({ at, number: chatOfRow(texts(row)) })).filter(({ number }) => number > 0);
	assert.deepEqual(chatRows.map(({ number }) => number).toSorted(), [1, 2]);
	assert.deepEqual(rows(searching).map((row) => chatOfRow(texts(row)) > 0), [true, true, false]);
	for (const steps of [0, 1, 2]) {
		const moved = run(searching, ...Array.from({ length: steps }, (): Message => ({ kind: "move", step: 1 }))).workspace;
		for (const { at, number } of chatRows) {
			const row = rows(moved)[at];
			assert.ok(row);
			const asked = run(moved, clicked(row)).requests.find((each) => each.call === "showConversation");
			assert.deepEqual(asked && [asked.className, asked.conversation], [given.hydrology, number], `row ${String(at)} after ${String(steps)} presses`);
		}
		const last = rows(moved)[2];
		assert.ok(last);
		assert.match(texts(last), /^Ask Hydrology/);
		const asked = run(moved, clicked(last)).requests;
		assert.deepEqual(asked.flatMap((each) => (each.call === "ask" ? [[each.className, each.question]] : [])), [[given.hydrology, "base flow"]]);
		assert.ok(!asked.some((each) => each.call === "showConversation"));
	}
});

test("the preview of a source quotes the words of its own page, in the first answer and in a later one, and one not read ahead quotes nothing", () => {
	const quotes = (now: Workspace): string[][] => withClass(view(now), "preview").map((each) => [texts(only(withClass(each, "preview-where"))), ...withClass(each, "preview-text").map(texts)]);
	const now = showing(given.grounded, given.twoParagraphs);
	const page = ["watershed-notes.pdf · page 3", "Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt."];
	const slide = ["groundwater-week-5.pptx · slide 7", "Why rivers keep running • Groundwater feeds the stream between storms • Base flow carries rivers through dry weeks"];
	const pageRead: Message = { kind: "peeked", view: given.page3 };
	const slideRead: Message = { kind: "peeked", view: given.slide7Source };
	const unread = (each: string[]): string[] => each.slice(0, 1);
	assert.deepEqual(quotes(run(now, pageRead).workspace), [page, unread(slide), page, page, unread(slide)]);
	assert.deepEqual(quotes(run(now, slideRead).workspace), [unread(page), slide, unread(page), unread(page), slide]);
	assert.deepEqual(quotes(run(now, pageRead, slideRead).workspace), [page, slide, page, page, slide]);
});

test("each part of a worked example shows the sources of that part, and none where it has none", () => {
	const { example } = given.solvedExample;
	assert.ok(example);
	const [first, second, third] = example.steps;
	assert.ok(first && second && third);
	const cited: SavedReply = {
		...given.solvedExample,
		citations: [given.notesPage3, given.slide7],
		example: { ...example, problem: { ...example.problem, citations: [2] }, steps: [{ ...first, citations: [1] }, { ...second, citations: [2, 1] }, { ...third, citations: [] }], answer: { ...example.answer, citations: [2] } },
	};
	const now = showing(cited);
	const all = press(now, button(replyAt(now, 0), "Show the answer"));
	const parts = [...withClass(view(all), "worked-problem"), ...withClass(view(all), "worked-step")];
	const sources = parts.map((part) => withClass(part, "cite").map((each) => each.click?.kind === "open" ? `${texts(each)} ${each.click.citation.file}` : ""));
	const [notes, slides] = ["1 watershed-notes.pdf", "2 groundwater-week-5.pptx"];
	assert.deepEqual(sources, [[slides], [notes], [slides, notes], [], [slides]]);
});

test("Partly answered opens what its own answer left out, also under a second partly answered question", () => {
	const gaps = ["Which instruments are used.", "How often it is measured."];
	const now = showing(...gaps.map((gap): SavedReply => ({ ...given.partial, gaps: [gap] })));
	const boxes = (each: Workspace): string[][] => [0, 1].map((at) => withClass(replyAt(each, at), "partly-box").flatMap((box) => nodes(box, ({ tag }) => tag === "li")).map(texts));
	const toggled = (each: Workspace, at: number): Workspace => press(each, only(withClass(replyAt(each, at), "partly-line")));
	assert.deepEqual(boxes(toggled(now, 1)), [[], [gaps[1]]]);
	assert.deepEqual(boxes(toggled(now, 0)), [[gaps[0]], []]);
	assert.deepEqual(boxes(toggled(toggled(toggled(now, 0), 1), 0)), [[], [gaps[1]]]);
});

test("a question Fathom was closed on, and the note under an answer, are shown in their own class and not in a chat of another", () => {
	const question = "What keeps a stream running?";
	const back = run(withLists(chats(given.cellBiologyConversations)), { kind: "home" }, { kind: "kept", question: { className: given.hydrology, conversation: null, question, mode: "answer", files: [] } }).workspace;
	const notice = "This answer used keyword search only, because the search model is not installed.";
	const noted = run(ask(pick(listed, given.hydrology), question), { kind: "asked", view: { shown: "answered", className: given.hydrology, conversation: 4, notice, reply: { ...given.grounded, question } } }).workspace;
	const said = (now: Workspace, className: string): string[] => withClass(only(withClass(view(now), "chat")), "column").map(texts).filter((words) => words.includes(className === given.hydrology ? question : notice));
	for (const now of [back, noted]) {
		assert.equal(now.chosen, given.hydrology);
		assert.equal(said(now, given.hydrology).length, 1);
		for (const elsewhere of [pick(now, given.cellBiology), openChat(now, given.cellBiology, 1, given.cellBiologyConversation1), pick(now, medieval)]) {
			const column = texts(only(withClass(view(elsewhere), "column")));
			assert.doesNotMatch(column, /What keeps a stream running|closed before|keyword search only/);
		}
		assert.equal(said(pick(pick(now, given.cellBiology), given.hydrology), given.hydrology).length, 1);
	}
	assert.match(texts(only(withClass(view(noted), "column"))), /keyword search only/);
});

test("Take off the list takes away its own line when files were refused in three goes: the first go's, the middle one's and the last one's", () => {
	const refusedIn = (now: Workspace, path: string): Workspace => {
		const dropped = run(now, { kind: "drop", paths: [path] });
		const sentNow = dropped.requests.find((each) => each.call === "importFiles");
		assert.ok(sentNow);
		const message = `${path.slice(3)} could not be read. It may be damaged, only partly downloaded, or not really a PDF. Download it again, or open it and save a fresh copy, then add that copy.`;
		return run(dropped.workspace, { kind: "progress", progress: { batch: sentNow.batch, step: "finished", file: path, imported: false, message, length: null } }, { kind: "imported", view: { shown: "done", stopped: false, className: given.hydrology, files: [{ file: path, imported: false, message }] } }).workspace;
	};
	const files = ["one.pdf", "two.pdf", "three.pdf"];
	const now = files.reduce((each, name) => refusedIn(each, `/a/${name}`), pick(loaded, given.hydrology));
	const lines = (each: Workspace): string[] => withClass(view(each), "removable").map((row) => texts(only(withClass(row, "name"))));
	assert.deepEqual(lines(now), files);
	for (const name of files) {
		const row = only(withClass(view(now), "removable").filter((each) => texts(only(withClass(each, "name"))) === name));
		assert.deepEqual(lines(press(now, only(withClass(row, "off-list")))), files.filter((each) => each !== name));
	}
});

const step: GuideHint = {
	shown: "hint",
	className: given.hydrology,
	notice: null,
	hint: "Reread what the notes say about groundwater reaching the channel [1].",
	citations: [given.notesPage3],
	question: "Where does base flow come from?",
	choices: ["Groundwater seeping in", "Last night's rain"],
};

const markedRows = (now: Workspace, mark: "guiding" | "unseen"): [string, string][] =>
	[given.hydrology, medieval, given.cellBiology].flatMap((name) => nodes(rowsOf(now, name), (each) => ["chat-row", "draft-row"].includes(each.attrs["class"] ?? "") && withClass(each, mark).length > 0).map((each): [string, string] => [name, texts(only(withClass(each, "label")))]));

test("the class list marks Guide me on the chat being guided and New on the one with a new answer, not on the chat with its number in another class or on another new chat", () => {
	const guiding = run(openChat(listed, given.hydrology, 1, given.hydrologyConversation1), { kind: "mode", mode: "guide" }).workspace;
	const under = run(ask(guiding, "Why does base flow last?"), { kind: "guided", view: step }).workspace;
	const chat1 = given.grounded.question;
	assert.deepEqual(markedRows(run(under, { kind: "home" }).workspace, "guiding"), [[given.hydrology, chat1]]);
	assert.deepEqual(markedRows(openChat(under, given.cellBiology, 1, given.cellBiologyConversation1), "guiding"), [[given.hydrology, chat1]]);
	assert.deepEqual(markedRows(openChat(under, given.hydrology, 2, given.hydrologyConversation2), "guiding"), [[given.hydrology, chat1]]);

	const inChat1 = ask(openChat(listed, given.hydrology, 1, given.hydrologyConversation1), "And in winter?");
	const saved = run(inChat1, { kind: "home" }, { kind: "asked", view: given.answered({ ...given.grounded, question: "And in winter?" }, 1) }).workspace;
	assert.deepEqual(markedRows(saved, "unseen"), [[given.hydrology, given.grounded.question]]);

	const { notSaved } = given;
	assert.ok(notSaved.shown === "unsaved");
	const failed = run(ask(pick(listed, given.hydrology), "What is recharge?"), { kind: "asked", view: given.askProblem }, { kind: "draft", question: "" }, { kind: "fresh" }).workspace;
	const both = run(ask(failed, "What is a spring?"), { kind: "fresh" }, { kind: "asked", view: { ...notSaved, reply: { ...given.grounded, question: "What is a spring?" } } }).workspace;
	assert.deepEqual(withClass(rowsOf(both, given.hydrology), "draft-row").map((each) => texts(only(withClass(each, "label")))).toSorted(), ["What is a spring?", "What is recharge?"]);
	assert.deepEqual(markedRows(both, "unseen"), [[given.hydrology, "What is a spring?"]]);
});

test("page numbers are those of the page meant: the page to go to in the file opened beside, also when another page was turned to meanwhile, and a Map topic of one page; and Map counts the topics asked about in each file by itself", () => {
	const answers = openChat(listed, given.hydrology, 1, given.hydrologyConversation1);
	const source = run(press(answers, only(withClass(replyAt(answers, 0), "cite").filter((each) => texts(each) === "1"))), { kind: "source", view: given.page3Pictured }).workspace;
	const opened = (now: Workspace, page: number): Workspace => run(now, { kind: "previewed", className: given.hydrology, passageId: given.notesPage3.passageId, page, view: { shown: "done" } }).workspace;
	const hint = (now: Workspace): string => texts(only(withClass(view(now), "reader-hint")));
	const onNext = run(source, { kind: "stepPage", by: 1 }).workspace;
	assert.equal(hint(opened(source, 3)), "Opened in Preview. Go to page 3.");
	assert.equal(hint(opened(onNext, 4)), "Opened in Preview. Go to page 4.");
	assert.equal(hint(opened(onNext, 3)), "Opened in Preview. Go to page 3.");

	const map = given.hydrologyMap;
	assert.ok(map.shown === "map");
	const onMap = run(pick(loaded, given.hydrology), { kind: "tab", tab: "map" });
	const asked = onMap.requests.find((each) => each.call === "courseMap");
	assert.ok(asked);
	const alone = { id: "2-0", title: "Springs", firstPage: 9, lastPage: 9, pages: [{ page: 9, passage: "p-9" }], pagesCited: 0, questions: 0 };
	const drawn = run(onMap.workspace, { kind: "mapped", className: given.hydrology, ticket: asked.ticket, view: { ...map, files: [...map.files, { filename: "springs.pdf", unit: "page", pageCount: 9, topics: [alone] }] } }).workspace;
	const row = only(withClass(view(drawn), "topic-row").filter((each) => texts(only(withClass(each, "label"))) === "Springs"));
	assert.equal(texts(only(withClass(row, "span"))), "page 9");
	assert.equal(texts(only(withClass(only(withClass(view(press(drawn, row)), "topic-panel")), "where"))), "springs.pdf · page 9");
	assert.deepEqual(withClass(view(drawn), "outline-head").map((each) => texts(only(withClass(each, "muted")))), ["1 of 3 topics asked about", "1 of 3 topics asked about", "0 of 1 topics asked about"]);
});

test("Home's line to pick up again names the class of the chat it opens, and how long ago it was last asked in, not when it was begun", () => {
	const resumed = withLists({ ...chats(given.hydrologyConversations), conversations: chats(given.hydrologyConversations).conversations.map((each) => (each.number === 3 ? { ...each, startedAt: "2026-12-13T08:00:00+00:00" } : each)) });
	const at = (iso: string): Workspace => run(resumed, { kind: "home" }, { kind: "clock", clock: { at: Date.parse(iso), hour: 12 } }).workspace;
	const line = (now: Workspace): Node => only(withClass(view(now), "resume"));
	const latest = chats(given.hydrologyConversations);
	const biologyLast = withLists(latest, { ...chats(given.cellBiologyConversations), conversations: chats(given.cellBiologyConversations).conversations.map((each) => ({ ...each, lastAskedAt: "2026-12-18T09:00:00+00:00" })) });
	for (const [now, className, question] of [[listed, given.hydrology, given.flagged.question], [biologyLast, given.cellBiology, given.membrane.question]] as const) {
		const home = run(now, { kind: "home" }).workspace;
		assert.ok(texts(line(home)).startsWith(`Pick up ${className}${question}`), texts(line(home)));
		assert.equal(press(home, line(home)).chosen, className);
	}
	const ago = (iso: string): string => texts(line(at(iso))).split(" \u00b7 ")[1]?.replace("Resume", "") ?? "";
	assert.deepEqual(["2026-12-16T09:32:00Z", "2026-12-16T14:12:00Z", "2026-12-17T10:12:00Z", "2026-12-19T09:12:00Z"].map(ago), ["20 min ago", "5 h ago", "1 day ago", "3 days ago"]);
});

test("Copied is said only of what was copied: not of the cited words when the answer was, nor of an answer in another chat", () => {
	const answers = openChat(listed, given.hydrology, 1, given.hydrologyConversation1);
	const source = press(answers, only(withClass(replyAt(answers, 0), "cite").filter((each) => texts(each) === "1")));
	const open = run(source, { kind: "source", view: given.page3 }).workspace;
	const says = (now: Workspace): string[] => nodes(view(now), (each) => each.tag === "button" && ["Copied", "Copy", "Copy quote"].includes(each.attrs["data-tip"] ?? "")).map((each) => each.attrs["data-tip"] ?? "");
	assert.deepEqual(says(open), ["Copy", "Copy", "Copy quote"]);
	assert.deepEqual(says(run(open, { kind: "copied", reply: 0, ok: true }).workspace), ["Copied", "Copy", "Copy quote"]);
	assert.deepEqual(says(run(open, { kind: "copied", reply: 1, ok: true }).workspace), ["Copy", "Copied", "Copy quote"]);
	assert.deepEqual(says(run(open, { kind: "copied", reply: -1, ok: true }).workspace), ["Copy", "Copy", "Copied"]);
	const copied = run(answers, { kind: "copied", reply: 0, ok: true }).workspace;
	assert.deepEqual(says(openChat(copied, given.hydrology, 2, given.hydrologyConversation2)), ["Copy"]);
	assert.deepEqual(says(openChat(copied, given.cellBiology, 1, given.cellBiologyConversation1)), ["Copy"]);
});

test("Review that cannot be opened says why instead of opening for ever, and is there once it can be", () => {
	const onReview = run(loaded, { kind: "reviewTab", className: given.hydrology }).workspace;
	const words = (now: Workspace): string => texts(only(withClass(view(now), "review-screen")));
	assert.equal(words(onReview), "Opening Review…");
	const message = "The review could not be read: another window is using the library; close it and try again.";
	const failed = run(onReview, { kind: "review", message: { kind: "overview", view: { shown: "problem", message } } }).workspace;
	assert.equal(words(failed), message);
	const classes = [{ name: given.hydrology, due: 2, minutes: 2, total: 2, totalMinutes: 2, daily: 6, week: [], next: null, topics: [], minutesFor: [] }];
	const there = run(failed, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes } } }).workspace;
	assert.match(words(there), /^2due.*Start review/);
	assert.ok(!words(there).includes(message));
});

test("a Review answer that was wrong is marked wrong and a right one right, on the answer and in the row of questions, whichever came first", () => {
	const { passageId, file, unit, pageOrSlide } = given.notesPage3;
	const page = { passageId, file, unit, pageOrSlide };
	const cards = [11, 12, 13].map((id) => ({ ...page, id, question: `Question ${String(id)}` }));
	const begun = run(loaded, { kind: "reviewTab", className: given.hydrology }, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const start = begun.requests.find((each) => each.call === "startReview");
	assert.ok(start);
	const asking = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: start.ticket, view: { shown: "started", className: given.hydrology, cards, total: 3, trouble: null } } }).workspace;
	const answered = (now: Workspace, question: number, outcome: "remembered" | "missed"): Workspace => {
		const checking = run(now, sent(only(withClass(view(now), "q-card")), { answer: "groundwater" }));
		const check = checking.requests.find((each) => each.call === "checkReview");
		assert.ok(check);
		return run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: check.ticket, view: { shown: "result", className: given.hydrology, question, outcome, quote: "Base flow comes from groundwater.", ...page, days: 1 } } }).workspace;
	};
	const marks = (now: Workspace): (string | undefined)[] => only(withClass(view(now), "pip-strip")).children.map((each) => (typeof each === "string" ? each : each.attrs["class"]));
	const wrong = ["feedback no", 0];
	const right = ["feedback ok", 1];
	const result = (now: Workspace): unknown[] => {
		const card = only(withClass(view(now), "feedback"));
		return [card.attrs["class"], nodes(only(nodes(card, (each) => each.tag === "b" && /^(Remembered|Not yet)/.test(texts(each)))), (each) => each.tag === "svg").length];
	};
	for (const [outcomes, pips, feedback] of [
		[["missed", "remembered"], ["no", "ok"], [wrong, right]],
		[["remembered", "missed"], ["ok", "no"], [right, wrong]],
	] as const) {
		assert.deepEqual(marks(asking), ["cur", "", ""]);
		const one = answered(asking, 11, outcomes[0]);
		assert.deepEqual(result(one), feedback[0]);
		assert.deepEqual(marks(one), [pips[0], "", ""]);
		const next = run(one, { kind: "review", message: { kind: "next" } }).workspace;
		assert.deepEqual(marks(next), [pips[0], "cur", ""]);
		const two = answered(next, 12, outcomes[1]);
		assert.deepEqual(result(two), feedback[1]);
		assert.deepEqual(marks(two), [pips[0], pips[1], ""]);
	}
});

test("files that could not be added under a question the files did not cover say why there, and not under another question or in another class", () => {
	const twoRefused = showing(given.refusal, { ...given.refusal, question: "Who drew the first river map?" });
	const troubles = { problem: "rivers-lab.pdf was not saved: the disk is full; free some space and try again.", stopped: "Fathom lost touch with your library. Quit Fathom and open it again." };
	for (const at of [0, 1]) {
		const choosing = press(twoRefused, button(replyAt(twoRefused, at), "Add files that cover it"));
		for (const shown of ["problem", "stopped"] as const) {
			const message = troubles[shown];
			const failed = run(choosing, { kind: "chose", paths: ["/course/rivers-lab.pdf"] }, { kind: "imported", view: { shown, message } }).workspace;
			assert.deepEqual(withClass(replyAt(failed, at), "trouble").map(texts), [message]);
			assert.deepEqual(withClass(replyAt(failed, 1 - at), "trouble"), []);
			const elsewhere = openChat(failed, given.cellBiology, 1, { shown: "conversation", className: given.cellBiology, conversation: 1, replies: [given.refusal, given.refusal] });
			assert.deepEqual(withClass(replyAt(elsewhere, at), "trouble"), []);
		}
	}
});

test("Guide me says what its files did not cover of the files it searched: all of the class, those it had before one was added, or the ones picked", () => {
	assert.ok(given.library.shown === "classes");
	const { classes } = given.library;
	const added = { id: "d-7b2e", filename: "field-notes.pdf", length: "2 pages", unit: "page", pageCount: 2, addedAt: "2026-12-19T17:30:00+00:00", firstPage: "Field notes" } as const;
	const withNewFile = (now: Workspace, name: string): Workspace => run(now, { kind: "classes", view: { shown: "classes", classes: classes.map((each) => (each.name === name ? { ...each, files: [...each.files, added] } : each)) } }).workspace;
	const notCovered = (picked: string[]): Workspace => run(pick(listed, given.hydrology), ...picked.map((id): Message => ({ kind: "aim", className: given.hydrology, id })), { kind: "guideStart", question: "volcanoes" }, { kind: "guided", view: { shown: "refusal", className: given.hydrology, notice: null, gaps: ["volcanoes"] } }).workspace;
	const says = (now: Workspace): string | undefined => /Not covered by [^:]*/.exec(texts(only(withClass(view(now), "guide-card"))))?.[0];
	const all = notCovered([]);
	assert.equal(says(all), "Not covered by your files");
	assert.equal(says(withNewFile(all, given.hydrology)), "Not covered by the files it searched");
	assert.equal(says(withNewFile(all, given.cellBiology)), "Not covered by your files");
	const one = notCovered(["d-1c0a"]);
	assert.equal(says(one), "Not covered by the file you picked");
	assert.equal(says(withNewFile(one, given.hydrology)), "Not covered by the file you picked");
	assert.equal(says(notCovered(["d-1c0a", "d-9f42"])), "Not covered by the files you picked");
});

test("the line that asks to choose files is shown in Files of the class they will go to, not in another class", () => {
	const line = "Choose PDF or PowerPoint files to add\u2026";
	const onFiles = (now: Workspace, name: string): Workspace => run(now, { kind: "pick", className: name }, { kind: "tab", tab: "files" }).workspace;
	const lines = (now: Workspace): string[] => nodes(only(withClass(view(now), "files-screen")), (each) => each.attrs["role"] === "status").map(texts);
	for (const [name, other] of [[given.hydrology, given.cellBiology], [medieval, given.hydrology], [given.cellBiology, medieval]] as const) {
		const files = onFiles(listed, name);
		const choosing = press(files, only(withClass(view(files), "add-tile")));
		assert.deepEqual(lines(choosing), [line]);
		assert.deepEqual(lines(onFiles(choosing, other)), []);
		assert.deepEqual(lines(onFiles(onFiles(choosing, other), name)), [line]);
	}
});
