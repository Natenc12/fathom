import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { SavedReply } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import type { Node } from "./view.ts";
import { opening, update, type Message, type Request, type Target } from "./workspace.ts";

const sessions = 40;

const { view } = await import("./view.ts");
const another = "./view.ts?another-copy";
const { view: rebuilt } = (await import(another)) as typeof import("./view.ts");

const words = (node: Node): string => JSON.stringify(node, (_, value: unknown) => (typeof value === "function" ? String(value) : value));

function every(node: Node): Node[] {
	return [node, ...node.children.flatMap((child) => (typeof child === "string" ? [] : every(child)))];
}

const repliesIn = (page: Node): Node[] => every(page).filter((each) => each.key?.startsWith("reply-"));

function randomly(seed: number): <Item>(from: readonly Item[]) => Item {
	let state = seed;
	return (from) => {
		state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
		const item = from[Math.floor((state / 0x80000000) * from.length)];
		assert.ok(item !== undefined);
		return item;
	};
}

const savedReplies: SavedReply[] = [given.grounded, given.twoParagraphs, given.fromSpeakerNotes, given.partial, given.refusal, given.flagged, given.solvedExample, given.practiceProblem];
const sources = [given.page3, given.slide7Source, given.slide7NotesSource, given.page9Missing, given.page3Pictured];

function repliesTo(request: Request, one: <Item>(from: readonly Item[]) => Item): Message[] {
	switch (request.call) {
		case "ask":
			return [{ kind: "stage", stage: { stage: "writing" } }, { kind: "late" }, one<Message>([{ kind: "asked", view: { ...given.answered(one(savedReplies), request.conversation ?? 4) } }, { kind: "asked", view: given.notSaved }, { kind: "asked", view: given.askProblem }])];
		case "listConversations":
			return [{ kind: "listed", className: request.className, ticket: request.ticket, view: request.className === given.cellBiology ? given.cellBiologyConversations : given.hydrologyConversations }];
		case "showConversation":
			return [{ kind: "shown", className: request.className, ticket: request.ticket, view: { shown: "conversation", className: request.className, conversation: request.conversation, replies: savedReplies.map((reply) => ({ ...reply })) } }];
		case "openSource":
			return [{ kind: "source", view: { ...one(sources), className: request.className, passageId: request.passageId } }];
		case "peekSource":
			return [{ kind: "peeked", view: Object.assign({}, one([given.page3, given.slide7Source]), { passageId: request.passageId }) }];
		case "copy":
			return [{ kind: "copied", reply: request.reply, ok: one([true, false]) }, { kind: "uncopy" }];
		case "checkAnswer":
			return [{ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply, view: one([{ shown: "checked", verdict: "correct", feedback: "Yes." }, { shown: "checked", verdict: "not yet", feedback: "Look at the units." }, { shown: "problem", message: "It could not be checked." }]) }];
		case "courseMap":
			return [{ kind: "mapped", className: request.className, ticket: request.ticket, view: given.hydrologyMap }];
		case "chooseFiles":
			return [{ kind: "chose", paths: one([[], ["/files/a.pdf"], ["/files/watershed-notes.pdf", "/files/b.pptx"]]) }];
		case "importFiles":
			return [
				...request.paths.flatMap((file): Message[] => [
					{ kind: "progress", progress: { step: "started", file, batch: request.batch } },
					{ kind: "progress", progress: { step: "read", file, unit: "page", number: 2, of: 5, batch: request.batch } },
					{ kind: "progress", progress: { step: "finished", file, imported: true, message: "Added", length: "5 pages", batch: request.batch } },
				]),
				{ kind: "imported", view: given.mixedImportDone },
			];
		case "renameFile":
			return [{ kind: "renamed-file", className: request.className, id: request.fileId, view: { shown: "renamed", name: `Renamed ${request.name}` } }];
		case "renameClass":
			return [{ kind: "renamed-class", name: request.name, view: { shown: "renamed", name: request.to } }];
		case "listClasses":
			return [{ kind: "classes", ticket: request.ticket, view: given.library }];
		case "renameConversation":
			return [{ kind: "renamed-chat", className: request.className, view: { shown: "renamed", name: request.name } }];
		case "hold":
			return [{ kind: "expired", id: request.id }];
		case "deleteClass":
		case "deleteFile":
		case "deleteConversation":
			return [{ kind: "removed", id: request.id, view: one([{ shown: "done" }, { shown: "problem", message: "It was not deleted." }]) }];
		case "moveConversation":
			return [{ kind: "moved", from: request.className, number: request.conversation, undoing: request.undoing, view: one([{ shown: "moved", className: request.to, conversation: 9 }, { shown: "problem", message: "It was not moved." }]) }];
		default:
			return [];
	}
}

const rivers: Target = { kind: "class", name: given.hydrology };
const notes: Target = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" };
const slides: Target = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" };
const targets: Target[] = [rivers, { kind: "chat", className: given.hydrology, conversation: 1 }, notes, slides];

const changesToWhatItCites: Message[] = [
	...targets.flatMap((target): Message[] => [{ kind: "remove", target }, { kind: "rename-start", target }]),
	{ kind: "rename", name: "Newer.pdf" },
	{ kind: "rename", name: "Another name" },
	{ kind: "undo" },
	{ kind: "undo" },
	{ kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology },
	{ kind: "move-chat", className: given.cellBiology, conversation: 9, to: given.hydrology },
	{ kind: "back" },
	...[5, 6, 7].flatMap((reply): Message[] => [{ kind: "workOut", reply }, { kind: "check", reply, answer: "3" }]),
];

const unasked: Message[] = [
	{ kind: "clock", clock: { at: Date.parse("2026-12-26T09:00:00-06:00"), hour: 9 } },
	{ kind: "narrow", narrow: true },
	{ kind: "narrow", narrow: false },
	{ kind: "tight", tight: true },
	{ kind: "tight", tight: false },
	{ kind: "lookSeen", look: "dark" },
	{ kind: "draft", question: "And quick flow?" },
	{ kind: "draft", question: "" },
	{ kind: "send", question: "How is it measured?" },
	{ kind: "chat", className: given.hydrology, conversation: 1 },
	{ kind: "chat", className: given.hydrology, conversation: 2 },
	{ kind: "chat", className: given.cellBiology, conversation: 1 },
];

const scripted: Message[][] = [
	[{ kind: "rename-start", target: notes }, { kind: "rename", name: "Newer.pdf" }],
	[{ kind: "rename-start", target: rivers }, { kind: "rename", name: "Rivers" }],
	[{ kind: "drop", paths: ["/files/a.pdf"] }],
	[{ kind: "remove", target: notes }, { kind: "remove", target: slides }, { kind: "undo" }, { kind: "undo" }],
	[{ kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "back" }, { kind: "open", reply: 1, citation: given.slide7 }, { kind: "back" }],
];

test("an answer reused from the last redraw is the answer a new drawing would give, whatever is pressed and whatever arrives in between", () => {
	let reused = 0;
	const met = new Set<string>();
	for (let seed = 1; seed <= sessions; seed++) {
		const one = randomly(seed);
		let now = opening;
		const arriving: Message[] = [{ kind: "classes", view: given.library }, { kind: "chat", className: given.hydrology, conversation: 1 }];
		const script = [...(scripted[seed - 1] ?? [])];
		const done: string[] = [];
		let before = new Set<Node>();
		for (let step = 0; step < 60; step++) {
			const page = view(now);
			assert.equal(words(page), words(rebuilt(structuredClone(now))), `session ${String(seed)} after ${done.slice(-6).join(", ")}`);
			const drawn = repliesIn(page);
			reused += drawn.filter((each) => before.has(each)).length;
			before = new Set(drawn);
			const buttons = every(page).flatMap(({ click, input, menu, submit }): Message[] => [
				...(click === undefined ? [] : [click]),
				...(input === undefined ? [] : [input("a new name")]),
				...(menu === undefined ? [] : [menu({ x: 10, y: 10 })]),
				...(submit === undefined ? [] : [submit({ rename: "a new name", name: "a new name", answer: "my try" })]),
			]);
			const inReplies = drawn.flatMap(every).flatMap(({ click }) => (click === undefined ? [] : [click]));
			const waits = arriving.length > 0 && (step < 6 || (script.length === 0 && one([true, true, false])));
			const message = waits ? arriving.shift() : script.length > 0 ? script.shift() : one([buttons, inReplies.length > 0 ? inReplies : buttons, unasked, changesToWhatItCites].map(one));
			assert.ok(message);
			done.push(message.kind);
			met.add(message.kind);
			const { workspace, requests = [] } = update(now, message);
			now = workspace;
			arriving.push(...requests.flatMap((request) => repliesTo(request, one)));
		}
	}
	assert.ok(reused > sessions * 60, `answers were reused ${String(reused)} times`);
	const mustMeet = ["asked", "peeked", "open", "copied", "renamed-file", "renamed-class", "removed", "undo", "moved", "checked", "imported"];
	assert.deepEqual(mustMeet.filter((kind) => !met.has(kind)), [], "the sessions met everything that changes how an answer looks");
});

test("the answers of chats that are not open any more are let go", async () => {
	setFlagsFromString("--expose-gc");
	const collect = runInNewContext("gc") as () => void;
	let now = opening;
	const chats: WeakRef<object>[] = [];
	const take = (message: Message): Request[] => {
		const { workspace, requests = [] } = update(now, message);
		now = workspace;
		view(now);
		return requests;
	};
	take({ kind: "classes", view: given.library });
	for (let turn = 0; turn < 20; turn++) {
		const className = turn % 2 === 0 ? given.hydrology : given.cellBiology;
		const conversation = 1 + (Math.floor(turn / 2) % 2);
		for (const request of take({ kind: "chat", className, conversation })) {
			if (request.call === "showConversation") {
				take({ kind: "shown", className, ticket: request.ticket, view: { shown: "conversation", className, conversation, replies: [{ ...given.twoParagraphs }] } });
				const [said] = now.talks[className]?.replies ?? [];
				assert.ok(said);
				chats.push(new WeakRef(said));
			}
		}
	}
	assert.ok(chats.length >= 20);
	await new Promise((done) => { setImmediate(done); });
	collect();
	assert.ok(chats.filter((each) => each.deref() !== undefined).length <= 4, "only the chats last open in each class are kept");
});
