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

test("the menus on the open chat's name and on a chat's row act on that chat, not on another one of the class or the one with its number in another class, and a file's menu acts on that file", () => {
	const open = [
		{ className: given.hydrology, conversation: 1, shown: given.hydrologyConversation1, question: given.grounded.question },
		{ className: given.hydrology, conversation: 2, shown: given.hydrologyConversation2, question: given.twoParagraphs.question },
		{ className: given.cellBiology, conversation: 1, shown: given.cellBiologyConversation1, question: given.membrane.question },
	];
	for (const { className, conversation, shown, question } of open) {
		const there = openChat(listed, className, conversation, shown);
		const row = (now: Workspace): Node => only(nodes(rowsOf(now, className), (each) => each.attrs["aria-label"] === `More for ${question}`));
		const elsewhere = pick(listed, medieval);
		for (const menu of [menuAt(there, only(withClass(view(there), "chat-name"))), menuAt(elsewhere, row(elsewhere))]) {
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
	for (const [id, filename] of [["d-1c0a", "watershed-notes.pdf"], ["d-9f42", "groundwater-week-5.pptx"]] as const) {
		const menu = menuAt(onFiles, only(nodes(view(onFiles), (each) => each.attrs["aria-label"] === `More for ${filename}`)));
		const opened = press(menu, menuItem(menu, "Open"));
		assert.deepEqual([opened.viewing?.id, opened.viewing?.file], [id, filename]);
		const target = { kind: "file", className: given.hydrology, id, filename };
		assert.deepEqual(press(menu, menuItem(menu, "Rename")).renaming?.target, target);
		assert.deepEqual(press(menu, menuItem(menu, "Delete")).pending.map((each) => each.target), [target]);
	}
});

test("a click on a row in Search goes to that row, the first, a middle or the last, whichever row the arrow keys had picked", () => {
	const searching = run(listed, { kind: "search", open: true }, { kind: "typed", query: "base flow" }).workspace;
	const rows = (now: Workspace): Node[] => nodes(view(now), (each) => each.attrs["role"] === "option");
	const chatOfRow = (words: string): number => given.hydrologyConversations.shown === "conversations" ? given.hydrologyConversations.conversations.find((each) => words.startsWith(each.firstQuestion))?.number ?? 0 : 0;
	const chatRows = rows(searching).map((row, at) => ({ at, number: chatOfRow(texts(row)) })).filter(({ number }) => number > 0);
	assert.deepEqual(chatRows.map(({ number }) => number).toSorted(), [1, 2]);
	for (const steps of [0, 1, 2]) {
		const moved = run(searching, ...Array.from({ length: steps }, (): Message => ({ kind: "move", step: 1 }))).workspace;
		for (const { at, number } of chatRows) {
			const row = rows(moved)[at];
			assert.ok(row);
			const asked = run(moved, clicked(row)).requests.find((each) => each.call === "showConversation");
			assert.deepEqual(asked && [asked.className, asked.conversation], [given.hydrology, number], `row ${String(at)} after ${String(steps)} presses`);
		}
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

test("Take off the list takes away its own line when files were refused in two goes, the first go's and the later's", () => {
	const refusedIn = (now: Workspace, path: string): Workspace => {
		const dropped = run(now, { kind: "drop", paths: [path] });
		const sentNow = dropped.requests.find((each) => each.call === "importFiles");
		assert.ok(sentNow);
		const message = "This file cannot be opened.";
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

test("page numbers are those of the page meant: the page to go to in the file opened beside, also when another page was turned to meanwhile, and a Map topic of one page", () => {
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
