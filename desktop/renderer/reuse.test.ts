import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { CheckView, ClassesView, ClaudeView, GuideHint, GuideView, ImportView, ReviewAddView, ReviewCard, ReviewStartView, SavedReply, ShownFile, SignInEnd } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import type { Node } from "./view.ts";
import { opening, update, type Message, type Request, type Target, type Workspace } from "./workspace.ts";

const sessions = 33;
const steps = 45;

const { view } = await import("./view.ts");
const another = "./view.ts?another-copy";
const { view: rebuilt } = (await import(another)) as typeof import("./view.ts");

const typedIn: Partial<Record<string, unknown>> = { input: "a new name", menu: { x: 10, y: 10 }, clickAt: { x: 10, y: 10 }, submit: { rename: "a new name", name: "a new name", answer: "my try" } };
const words = (node: Node): string => JSON.stringify(node, (key, value: unknown) => (typeof value === "function" ? [String(value), (value as (given: unknown) => unknown)(typedIn[key] ?? {})] : value));

function every(node: Node, found: Node[] = []): Node[] {
	found.push(node);
	for (const child of node.children) {
		if (typeof child !== "string") {
			every(child, found);
		}
	}
	return found;
}

const isAnswer = ({ key }: Node): boolean => key?.startsWith("reply-") === true;
const keptAmong = (nodes: Node[]): Node[] => nodes.filter((each) => isAnswer(each) || each.key?.startsWith("outline-"));

function withNothingDrawn(now: Workspace): Workspace {
	const talk = now.talks[now.chosen ?? ""];
	const anew = { ...now, maps: structuredClone(now.maps) };
	return talk === undefined || now.chosen === undefined ? anew : { ...anew, talks: { ...now.talks, [now.chosen]: { ...talk, replies: talk.replies.map((said) => ({ ...said })) } } };
}

function randomly(seed: number): <Item>(from: readonly Item[]) => Item {
	let state = seed;
	return (from) => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		const item = from[Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000) * from.length)];
		assert.ok(item !== undefined);
		return item;
	};
}

const hebrewFile = "\u05de\u05d9\u05dd \u05d1\u05e0\u05d7\u05dc.pdf";
const hebrewClass = "\u05de\u05d3\u05e2\u05d9 \u05d4\u05de\u05d9\u05dd";
const rightToLeft: SavedReply = { ...given.grounded, question: "\u05de\u05d4 \u05d6\u05d4?", answer: "\u05de\u05d9 \u05ea\u05d4\u05d5\u05dd [1].", citations: [{ ...given.notesPage3, file: hebrewFile }] };
const notInPicked: SavedReply = { ...given.refusal, question: "Is there a solved problem?", nothingMatched: false, pickedFiles: ["watershed-notes.pdf"], askedAt: "2026-12-16T09:00:00+00:00" };
const savedReplies: SavedReply[] = [given.grounded, given.twoParagraphs, given.fromSpeakerNotes, given.partial, given.refusal, given.flagged, given.solvedExample, given.practiceProblem, rightToLeft, notInPicked];
const [solved, practice] = [6, 7];
const trouble = { shown: "problem", message: "It did not work." } as const;
const guideStep: GuideHint = { shown: "hint", className: given.hydrology, notice: null, hint: "Look at the dry weeks [1].", question: "Where does base flow come from?", choices: ["Groundwater", "Rain"], citations: [given.notesPage3] };
const card: ReviewCard = { id: 21, question: "What feeds a river in dry weeks?", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3, passageId: given.notesPage3.passageId };

function filesOfRivers(change: (files: ShownFile[]) => ShownFile[]): ClassesView {
	const { library } = given;
	assert.ok(library.shown === "classes");
	return { ...library, classes: library.classes.map((each) => (each.name === given.hydrology ? { ...each, files: change(each.files) } : each)) };
}

const withLaterFile = filesOfRivers((files) => files.flatMap((each, index) => (index === 0 ? [each, { ...each, id: "d-later", filename: hebrewFile, addedAt: "2026-12-20T10:00:00+00:00" }] : [each])));
const libraries: ClassesView[] = [given.library, given.library, withLaterFile, filesOfRivers(() => []), trouble];
const sources = [given.page3, given.slide7Source, given.slide7NotesSource, given.page9Missing, given.page3Pictured];

function repliesTo(request: Request, one: <Item>(from: readonly Item[]) => Item): Message[] {
	switch (request.call) {
		case "ask":
			return [{ kind: "stage", stage: { stage: "writing" } }, { kind: "late" }, one<Message>([{ kind: "asked", view: { shown: "answered", className: request.className, conversation: request.conversation ?? 4, notice: null, reply: one(savedReplies) } }, { kind: "asked", view: { shown: "unsaved", className: request.className, notice: null, reply: one(savedReplies), message: "The answer could not be saved." } }, { kind: "asked", view: given.askProblem }, { kind: "asked", view: { ...trouble, signedOut: true } }])];
		case "stopAsk":
			return [one<Message>([{ kind: "asked", view: { shown: "cancelled" } }, { kind: "guided", view: { shown: "cancelled" } }, { kind: "stopRefused", request }])];
		case "stopCheckAnswer":
			return [one<Message>([{ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply - 1, view: { shown: "cancelled" } }, { kind: "stopRefused", request }])];
		case "stopAddReview":
			return [one<Message>([{ kind: "review", message: { kind: "added", className: request.className, passageId: request.passageId, view: { shown: "cancelled" } } }, { kind: "stopRefused", request }])];
		case "stopReview":
			return [{ kind: "stopRefused", request }];
		case "stopImport":
			return one<Message[]>([[{ kind: "imported", view: { shown: "done", className: given.hydrology, files: [], stopped: true } }], [{ kind: "stopRefused", request }]]);
		case "guide":
			return [{ kind: "guided", view: one<GuideView>([{ ...guideStep, className: request.className }, { ...guideStep, className: request.className }, { shown: "refusal", className: request.className, notice: null, gaps: ["volcanoes"] }, { shown: "unchecked", className: request.className, notice: null, reasons: ["x"] }, trouble]) }];
		case "addReview":
			return [{ kind: "review", message: { kind: "added", className: request.className, passageId: request.passageId, view: one<ReviewAddView>([{ shown: "added", className: request.className, added: true }, { shown: "added", className: request.className, added: false }, trouble]) } }];
		case "startReview":
			return [{ kind: "review", message: { kind: "started", ticket: request.ticket, view: one<ReviewStartView>([{ shown: "started", className: request.className, cards: [card], total: 1, trouble: null }, trouble]) } }];
		case "checkReview":
			return [{ kind: "review", message: { kind: "graded", ticket: request.ticket, view: { shown: "result", className: request.className, question: request.question, outcome: "missed", quote: "", file: card.file, unit: card.unit, pageOrSlide: card.pageOrSlide, passageId: card.passageId, days: 1 } } }];
		case "status":
			return [{ kind: "status", view: { shown: "ready", claude: one<ClaudeView>([{ state: "ready", email: null, plan: null }, { state: "signed-out" }]) } }];
		case "signIn":
			return [{ kind: "signInEnded", end: one<SignInEnd>(["signed-in", "not-finished", "cancelled"]) }];
		case "startListening":
			return [{ kind: "heard", heard: { heard: "listening" } }, { kind: "heard", heard: { heard: "text", text: "And in winter?", final: true } }];
		case "stopListening":
			return [{ kind: "listeningEnded" }];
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
			return [{ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply - 1, view: one([{ shown: "checked", verdict: "correct", feedback: "Yes." }, { shown: "checked", verdict: "not yet", feedback: "Look at the units." }, { shown: "problem", message: "It could not be checked." }]) }];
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
				{ kind: "imported", view: one<ImportView>([given.mixedImportDone, { shown: "done", className: request.className, stopped: false, files: request.paths.map((file, index) => ({ file, imported: index > 0 || one([true, false]), message: "" })) }]) },
			];
		case "renameFile":
			return [{ kind: "renamed-file", className: request.className, id: request.fileId, view: { shown: "renamed", name: `Renamed ${request.name}` } }];
		case "renameClass":
			return [{ kind: "renamed-class", name: request.name, view: { shown: "renamed", name: request.to } }];
		case "listClasses":
			return [{ kind: "classes", ticket: request.ticket, view: one(libraries) }];
		case "renameConversation":
			return [{ kind: "renamed-chat", className: request.className, view: { shown: "renamed", name: request.name } }];
		case "hold":
			return [{ kind: "expired", id: request.id }];
		case "deleteClass":
		case "deleteFile":
		case "deleteConversation":
			return [{ kind: "removed", id: request.id, view: one([{ shown: "done" }, { shown: "problem", message: "It was not deleted." }]) }];
		case "moveConversation":
			return [{ kind: "moved", from: request.className, number: request.conversation, undoing: request.undoing, view: one([{ shown: "moved", className: request.to, conversation: request.want ?? 9 }, { shown: "problem", message: "It was not moved." }]) }];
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
	{ kind: "rename", name: hebrewClass },
	{ kind: "rename", name: hebrewFile },
	{ kind: "undo" },
	{ kind: "undo" },
	{ kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology },
	{ kind: "move-chat", className: given.cellBiology, conversation: 9, to: given.hydrology },
	{ kind: "back" },
	{ kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } },
	{ kind: "review", message: { kind: "stopAdd", className: given.hydrology, passageId: given.notesPage3.passageId, reply: 0 } },
	...[solved, practice].flatMap((reply): Message[] => [{ kind: "workOut", reply }, { kind: "tried", reply, answer: "2" }, { kind: "check", reply, answer: "3" }, { kind: "stopTry", reply }, { kind: "reveal", reply, all: true }]),
];

type Next = Message | ((now: Workspace) => Message);

const scriptedNow = (next: Next | undefined, now: Workspace): Message | undefined => (typeof next === "function" ? next(now) : next);

const presses = ({ click, input, menu, submit }: Node): Next[] => [
	...(click === undefined ? [] : [click]),
	...(input === undefined ? [] : [() => input("a new name")]),
	...(menu === undefined ? [] : [() => menu({ x: 10, y: 10 })]),
	...(submit === undefined ? [] : [() => submit({ rename: "a new name", name: "a new name", answer: "my try" })]),
];

const unasked: Message[] = [
	...[0.001, 0.1, 3, 24, 48, 24 * 400].map((hours): Message => ({ kind: "clock", clock: { at: Date.parse(given.grounded.askedAt) + hours * 3_600_000, hour: 9 } })),
	{ kind: "status", view: { shown: "ready", claude: { state: "signed-out" } } },
	{ kind: "status", view: { shown: "ready", claude: { state: "ready", email: null, plan: null } } },
	{ kind: "mode", mode: "example" },
	{ kind: "mode", mode: "answer" },
	{ kind: "aim", className: given.hydrology, id: "d-1c0a" },
	{ kind: "fresh" },
	{ kind: "sendNext" },
	{ kind: "stopAsk" },
	{ kind: "stop" },
	{ kind: "listen" },
	{ kind: "pick", className: given.hydrology },
	{ kind: "review", message: { kind: "begin", className: given.hydrology } },
	{ kind: "review", message: { kind: "answer", answer: "groundwater" } },
	{ kind: "drop", paths: ["/files/c.pdf"] },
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

const tryEnds = (view: CheckView): Message[] => [
	{ kind: "workOut", reply: practice },
	{ kind: "check", reply: practice, answer: "2" },
	{ kind: "checked", className: given.hydrology, conversation: 1, reply: practice, view },
	{ kind: "tried", reply: practice, answer: "3" },
];

const scripted: Next[][] = [
	[{ kind: "rename-start", target: notes }, { kind: "rename", name: "Newer.pdf" }],
	[{ kind: "rename-start", target: rivers }, { kind: "rename", name: "Rivers" }],
	[{ kind: "drop", paths: ["/files/a.pdf"] }],
	[{ kind: "remove", target: notes }, { kind: "remove", target: slides }, { kind: "undo" }, { kind: "undo" }],
	[{ kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "back" }, { kind: "open", reply: 1, citation: given.slide7 }, { kind: "back" }],
	[{ kind: "workOut", reply: solved }, { kind: "tried", reply: solved, answer: "2" }, { kind: "check", reply: solved, answer: "2" }, { kind: "stopTry", reply: solved }],
	[{ kind: "workOut", reply: practice }, { kind: "check", reply: practice, answer: "2" }, { kind: "stopTry", reply: practice }],
	tryEnds({ shown: "checked", verdict: "correct", feedback: "Yes." }),
	tryEnds({ shown: "checked", verdict: "not yet", feedback: "Look at the units." }),
	tryEnds(trouble),
	[{ kind: "mode", mode: "example" }, { kind: "send", question: notInPicked.question }, { kind: "asked", view: given.answered(notInPicked, 1) }, { kind: "remove", target: notes }, { kind: "undo" }],
	[{ kind: "workOut", reply: practice }, { kind: "reveal", reply: practice }, { kind: "reveal", reply: practice, all: true }],
	[{ kind: "review", message: { kind: "add", className: given.hydrology, passageId: given.notesPage3.passageId } }, { kind: "review", message: { kind: "stopAdd", className: given.hydrology, passageId: given.notesPage3.passageId, reply: 0 } }],
	[{ kind: "send", question: "And in winter?" }, { kind: "chat", className: given.hydrology, conversation: 2 }, { kind: "draft", question: "And in spring?" }, { kind: "send", question: "And in spring?" }],
	[{ kind: "send", question: "And in winter?" }, { kind: "stopAsk" }],
	[{ kind: "classes", view: withLaterFile }, { kind: "send", question: "And in winter?" }, { kind: "sources", reply: 0 }],
	[
		{ kind: "send", question: "And in winter?" },
		{ kind: "pick", className: given.cellBiology },
		{ kind: "asked", view: given.answered(given.grounded, 1) },
		({ ready }) => ({ kind: "openReady", id: ready[0]?.id ?? 0 }),
	],
	[{ kind: "status", view: { shown: "ready", claude: { state: "signed-out" } } }, { kind: "signIn" }],
	[{ kind: "move-chat", className: given.hydrology, conversation: 1, to: given.cellBiology }],
	[{ kind: "rename-start", target: rivers }, { kind: "rename", name: hebrewClass }],
	[{ kind: "rename-start", target: notes }, { kind: "rename", name: hebrewFile }],
	[{ kind: "addHere", reply: 4, question: given.refusal.question }, { kind: "drop", paths: ["/files/c.pdf"] }, { kind: "stop" }],
	unasked.filter(({ kind }) => kind === "clock"),
	[{ kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "back" }, { kind: "tab", tab: "map" }, { kind: "topic", id: "0-0" }, { kind: "tab", tab: "ask" }],
	[{ kind: "open", reply: 0, citation: given.notesPage3 }, { kind: "back" }, { kind: "home" }, { kind: "pick", className: given.hydrology }],
	[{ kind: "addHere", reply: 4, question: given.refusal.question }, { kind: "chose", paths: ["/files/c.pdf"] }, { kind: "drop", paths: ["/files/d.pdf"] }, { kind: "tab", tab: "ask" }],
	[
		{ kind: "rename-start", target: rivers },
		{ kind: "rename", name: "Rivers" },
		{ kind: "pick", className: given.cellBiology },
		{ kind: "send", question: "What is a cell?" },
		{ kind: "pick", className: given.hydrology },
		{ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } },
	],
	[{ kind: "send", question: given.refusal.question }, { kind: "asked", view: given.answered(given.refusal, 1) }, { kind: "classes", view: withLaterFile }, { kind: "classes", view: given.library }],
	[{ kind: "addHere", reply: 4, question: given.refusal.question }, { kind: "chose", paths: [] }],
	[
		{ kind: "addHere", reply: 4, question: given.refusal.question },
		{ kind: "chose", paths: ["/files/c.pdf"] },
		{ kind: "progress", progress: { step: "started", file: "/files/c.pdf", batch: 1 } },
		{ kind: "stop" },
		({ stopping }) => (stopping === undefined ? { kind: "stop" } : { kind: "stopRefused", request: stopping }),
		{ kind: "addHere", reply: 9, question: notInPicked.question },
		{ kind: "chose", paths: ["/files/d.pdf"] },
	],
	[
		{ kind: "workOut", reply: practice },
		{ kind: "check", reply: practice, answer: "2" },
		{ kind: "addHere", reply: 4, question: given.refusal.question },
		{ kind: "chose", paths: ["/files/c.pdf"] },
		{ kind: "checked", className: given.hydrology, conversation: 1, reply: practice, view: { shown: "checked", verdict: "correct", feedback: "Yes." } },
	],
	[{ kind: "heldWords", words: { [`${given.hydrology}\u00001\u0000${String(solved)}`]: "0.2 million" } }],
	[
		{ kind: "fresh" },
		{ kind: "send", question: given.refusal.question },
		{ kind: "asked", view: given.answered(given.refusal) },
		{ kind: "moved", from: given.hydrology, number: 1, undoing: false, view: { shown: "moved", className: given.cellBiology, conversation: 9 } },
	],
];

const looks: Record<string, RegExp> = {
	"a try being checked": /Checking\u2026/,
	"a check being stopped": /"Stopping\u2026"/,
	"a right try": /That is right/,
	"a wrong try": /Not yet\. Look/,
	"a try that could not be checked": /try-result trouble/,
	"an example given up": /"Answer: "/,
	"an answer going into Review": /Adding to Review/,
	"an answer in Review": /Added to Review/,
	"an answer that could not go into Review": /"data-state":"failed"/,
	"nothing can be asked": /"aria-label":"Guide me through this"[^}]*"disabled"/,
	"files being chosen for it": /Choose PDF or PowerPoint/,
	"files being added for it": /Adding files: |Waiting for other files/,
	"files waiting for a check": /Waiting for a check to finish/,
	"asked just now": /"Just now"/,
	"asked minutes ago": /minutes ago/,
	"asked hours ago": /hours ago/,
	"asked yesterday": /"Yesterday"/,
	"asked in another year": /Dec 1[45], 2026/,
	"a renamed file": /Renamed /,
	"a name right to left": /"dir":"rtl"/,
	"a newer file to look in": /the files it searched|files Fathom searched/,
	"an example that was not found": /"Answer now"/,
	"an answer that was not saved": /could not be saved/,
	"a source open beside it": /"aria-pressed":"true"/,
	"a source just closed": /data-return/,
	"a passage peeked at": /preview-text/,
};

test("an answer or a file on the Map reused from the last redraw is what a new drawing would give, whatever is pressed and whatever arrives in between", (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse(given.grounded.askedAt) });
	const reused = { answers: 0, mapFiles: 0 };
	const met = new Set<string>();
	const unseen = new Set(Object.keys(looks));
	for (let seed = 1; seed <= sessions; seed++) {
		const one = randomly(seed);
		let now = opening;
		const arriving: Message[] = [{ kind: "classes", view: given.library }, { kind: "chat", className: given.hydrology, conversation: 1 }];
		const script = [...(scripted[seed - 1] ?? [])];
		const done: string[] = [];
		const known = new WeakMap<Node, string>();
		for (let step = 0; step < steps; step++) {
			const page = view(now);
			t.mock.timers.tick(3_600_000);
			const nodes = every(page);
			const drawn = keptAmong(nodes);
			const anew = drawn.some((each) => known.has(each)) ? keptAmong(every(rebuilt(withNothingDrawn(now)))) : drawn;
			assert.equal(drawn.length, anew.length);
			for (const [index, kept] of drawn.entries()) {
				const again = anew[index];
				assert.ok(again);
				const looked = known.get(kept);
				if (looked === undefined) {
					const shown = words(kept);
					for (const look of [...unseen]) {
						if (isAnswer(kept) && looks[look]?.test(shown) === true) {
							unseen.delete(look);
						}
					}
					known.set(kept, shown);
				} else {
					reused[isAnswer(kept) ? "answers" : "mapFiles"] += 1;
					const after = `session ${String(seed)} after ${done.slice(-6).join(", ")}`;
					assert.equal(looked, words(again), after);
					assert.equal(looked, words(kept), `${after}: what was kept was changed`);
				}
			}
			const buttons = nodes.flatMap(presses);
			const inReplies = drawn.filter(isAnswer).flatMap((each) => every(each)).flatMap(({ click }) => (click === undefined ? [] : [click]));
			const opens = now.ready.map(({ id }): Message => ({ kind: "openReady", id }));
			const waits = arriving.length > 0 && (step < 6 || (script.length === 0 && one([true, true, false])));
			const message = waits ? arriving.shift() : script.length > 0 ? scriptedNow(script.shift(), now) : scriptedNow(one(one<Next[]>([buttons, inReplies.length > 0 ? inReplies : buttons, unasked, changesToWhatItCites, ...(opens.length > 0 ? [opens] : [])])), now);
			assert.ok(message !== undefined);
			done.push(message.kind);
			met.add(message.kind);
			const { workspace, requests = [] } = update(now, message);
			now = workspace;
			for (const request of requests) {
				arriving[request.call.startsWith("stop") ? "unshift" : "push"](...repliesTo(request, one));
			}
		}
	}
	assert.ok(reused.answers > sessions * steps, `answers were reused ${String(reused.answers)} times`);
	assert.ok(reused.mapFiles > 0, "files on the Map were reused");
	const mustMeet = ["asked", "peeked", "open", "copied", "renamed-file", "renamed-class", "removed", "undo", "moved", "checked", "imported", "stopTry", "stopRefused", "openReady", "clock", "status", "signInEnded", "sendNext", "move-chat", "guided", "heard"];
	assert.deepEqual(mustMeet.filter((kind) => !met.has(kind)), [], "the sessions met everything that changes how an answer looks");
	assert.deepEqual([...unseen], [], "the sessions drew an answer in every state");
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
