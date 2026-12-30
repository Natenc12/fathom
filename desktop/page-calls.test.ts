import assert from "node:assert/strict";
import { test } from "node:test";
import { maxThumbnails, pageCalls, type PageEvent } from "./main-page.ts";
import { channels, type AskStage, type ImportProgress } from "./preload-bridge.ts";
import { chatWords } from "./renderer/words.ts";

type Collaborators = Parameters<typeof pageCalls>;

interface Argument {
	good: unknown[];
	bad: unknown[];
}

interface Channel {
	arguments: Argument[];
	reaches?: string;
	before?: (sent: unknown[]) => unknown[];
	with?: (sent: unknown[]) => unknown[];
}

const page: PageEvent = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => false, send: () => undefined } };

function recorder<Kind extends object>(reached: unknown[][], empty: Kind, before = ""): Kind {
	return new Proxy(empty, {
		get: (_empty, name) => (...args: unknown[]): Promise<object> => {
			reached.push([`${before}${String(name)}`, ...args]);
			return Promise.resolve({});
		},
	});
}

const nothing = (): void => undefined;
const ofImport = { begin: () => ({ step: nothing, ended: nothing }), stopping: () => nothing, classGone: nothing, libraryStarted: nothing, closing: nothing, waitsFor: () => true };

function wired(): { calls: ReturnType<typeof pageCalls>; library: Collaborators[0]; reached: unknown[][] } {
	const reached: unknown[][] = [];
	const library = recorder(reached, {} as Collaborators[0]);
	const chooseFiles = (): Promise<string[]> => {
		reached.push(["chooseFiles"]);
		return Promise.resolve([]);
	};
	const appearance = recorder(reached, {} as Collaborators[2]);
	const voice = recorder(reached, {} as Collaborators[3], "voice.");
	const signIn = recorder(reached, {} as Collaborators[4], "signIn.");
	const questions = recorder(reached, {} as Collaborators[5]);
	const imports: Collaborators[6] = {
		...ofImport,
		left: () => {
			reached.push(["left"]);
			return Promise.resolve(null);
		},
		waiting: (lots) => {
			reached.push(["waiting", lots]);
		},
		refused: (files) => {
			reached.push(["refused", files]);
		},
	};
	const calls = pageCalls(library, chooseFiles, appearance, voice, signIn, questions, imports);
	return { calls, library, reached };
}

const notText = [7, null, undefined];
const notWhole = [1.5, "1", null, undefined];

function text(...good: string[]): Argument {
	return { good, bad: notText };
}

function changed(base: Record<string, unknown>, good: Record<string, unknown[]>, bad: Record<string, unknown[]>): Argument {
	const each = (changes: Record<string, unknown[]>): unknown[] => Object.entries(changes).flatMap(([field, values]) => values.map((value) => ({ ...base, [field]: value })));
	return { good: [base, ...each(good)], bad: each(bad) };
}

const className = text("Hydrology");
const wholeNumber: Argument = { good: [4], bad: notWhole };
const pageNumber: Argument = { good: [3, 1], bad: [...notWhole, 0] };
const documentId: Argument = { good: [undefined, "d-1"], bad: [7, null, "", " "] };
const badLists = ["d-1", {}, ["d-1", 7]];

const turn = changed({ hint: "Look at the graph.", question: "What rises?", said: "The river" }, { said: [null, ""] }, { hint: notText, question: notText, said: [7, undefined] });
const turns: Argument = { good: [[], ...turn.good.map((each) => [each]), turn.good], bad: [null, undefined, {}, [null], ["The river"], ...turn.bad.map((each) => [turn.good[0], each])] };

const pages = changed(
	{ file: "notes.pdf", firstPage: 2, lastPage: 5 },
	{ firstPage: [1, 5], documentId: ["d-1"] },
	{ file: notText, firstPage: [...notWhole, 0, 6], lastPage: [...notWhole, 5.5, "5", 1], documentId: [7, null, "", " "] },
);
const scope: Argument = {
	good: [...pages.good, null],
	bad: [...pages.bad, undefined, "notes.pdf", { firstPage: 2, lastPage: 5 }, { file: "notes.pdf", lastPage: 5 }, { file: "notes.pdf", firstPage: 2 }],
};

const kept = changed(
	{ className: "Hydrology", conversation: 4, question: "What is base flow?", mode: "answer", files: ["d-1"] },
	{ conversation: [null], mode: ["guide", "example", "practice"], files: [[], ["d-1", "d-2"]], chatGone: [true], stopped: [true], onCard: [true], followUp: [true], newChat: [1] },
	{ className: notText, conversation: [1.5, "4", undefined], question: notText, mode: ["quiz", null, undefined], files: [null, undefined, ...badLists], chatGone: [false, null, "yes"], stopped: [false, null], onCard: [false, "yes"], followUp: [false, "yes"], newChat: [null, "1"] },
);

const withOthers: Argument = {
	good: [...kept.good, ...[[], kept.good].map((others) => ({ ...(kept.good[0] as object), others }))],
	bad: [...kept.bad, ...[null, "And in winter?", [null], ...kept.bad.map((each) => [kept.good[0], each])].map((others) => ({ ...(kept.good[0] as object), others }))],
};

const step = changed(
	{ shown: "hint", className: "Hydrology", notice: null, hint: "Reread page 3 [1].", citations: [{ number: 1, passageId: "p-3", file: "notes.pdf", unit: "page", pageOrSlide: 3 }], question: "Where does it come from?", choices: ["Groundwater", "Rain"] },
	{ notice: ["Searched by words only."], understoodAs: ["Base flow"], plainBrackets: [[2]], citations: [[]] },
	{ shown: ["answered"], className: notText, notice: [7, undefined], understoodAs: [7, null], hint: notText, plainBrackets: [2, ["2"]], citations: [null, [null], [{ number: 1 }]], question: notText, choices: [null, ["Rain", 7]] },
);

const guide = changed(
	{ shown: [turn.good[0]], step: step.good[0], files: ["d-1"], fromAnswer: false, followUp: true, how: "write", typed: "", box: "It seeps" },
	{ shown: [[]], step: step.good, files: [undefined], how: ["choose"], triedUnchecked: [true] },
	{ shown: turns.bad, step: [...step.bad, null], files: [null, ...badLists], fromAnswer: ["no", undefined], followUp: ["yes", undefined], how: ["guess", undefined], typed: notText, box: notText, triedUnchecked: [false, "yes"] },
);
const inBox = (kept: unknown): unknown => ({ Hydrology: { words: "What is base flow?", guide: kept } });

const drafts: Argument = {
	good: [...guide.good.map(inBox), { Hydrology: { words: "And in winter?", files: ["d-1"] } }, {}, { Hydrology: "And in winter?" }],
	bad: [...guide.bad.map(inBox), inBox(null), null, undefined, "And in winter?", [], { Hydrology: 7 }, { Hydrology: { words: "And in winter?" } }, { Hydrology: { words: 7, files: [] } }, ...badLists.map((files) => ({ Hydrology: { words: "", files } }))],
};

const lot = changed({ className: "Hydrology", paths: ["/a.pdf"] }, { paths: [[]] }, { className: notText, paths: [null, undefined, "/a.pdf", ["/a.pdf", 7]] });
const lots: Argument = { good: [[], ...lot.good.map((each) => [each]), lot.good], bad: [null, undefined, {}, [null], ["/a.pdf"], ...lot.bad.map((each) => [lot.good[0], each])] };

const notAdded = changed(
	{ className: "Hydrology", files: [{ file: "a.pdf", message: "This file cannot be opened." }] },
	{ files: [[]] },
	{ className: notText, files: [null, undefined, "a.pdf", [null], ["a.pdf"], [{ file: 7, message: "" }], [{ file: "a.pdf" }]] },
);
const refusedFiles: Argument = { good: [[], ...notAdded.good.map((each) => [each]), notAdded.good], bad: [null, undefined, {}, [null], ...notAdded.bad.map((each) => [notAdded.good[0], each])] };

const frame = changed(
	{ sidebar: 264, panel: 360 },
	{ sidebar: [220, 360], panel: [300, 520], sidebarHidden: [true, false] },
	{ sidebar: [219, 361, "264", undefined], panel: [299, 521, "360", undefined], sidebarHidden: ["yes", null] },
);

const pageOfPassage = [className, text("p-1"), pageNumber];
const exactly = (length: number): number[] => Array.from({ length }, (_, at) => at + 1);

const { calls, library, reached } = wired();

const every: Record<Exclude<keyof typeof channels, "importProgress" | "importTold" | "askStage" | "helperStopped" | "command" | "heard">, Channel> = {
	listClasses: { arguments: [] },
	addClass: { arguments: [className] },
	chooseFiles: { arguments: [] },
	importFiles: { arguments: [className, { good: [["/a.pdf"], ["/a.pdf", "/b.pptx"]], bad: ["/a.pdf", null, undefined, ["/a.pdf", 7]] }, { good: [7], bad: ["7", null, undefined] }], with: (sent) => sent.slice(0, 2) },
	stopImport: { arguments: [] },
	leftImport: { arguments: [], reaches: "left" },
	noteWaiting: { arguments: [lots], reaches: "waiting" },
	noteRefused: { arguments: [refusedFiles], reaches: "refused" },
	renameClass: { arguments: [className, text("Rivers")], before: ([name, to]) => ["classRenaming", name, to] },
	deleteClass: { arguments: [className] },
	deleteFile: { arguments: [className, text("d-1")] },
	renameFile: { arguments: [className, text("d-1"), text("week-1.pdf")] },
	readPage: { arguments: [className, text("d-1"), wholeNumber] },
	renameConversation: { arguments: [className, wholeNumber, text("Rivers")] },
	deleteConversation: { arguments: [className, wholeNumber], before: ([name, conversation]) => ["chatLeaving", chatWords(String(name), Number(conversation))] },
	moveConversation: { arguments: [className, wholeNumber, text("Cell Biology"), { good: [undefined, 2], bad: [1.5, "2", null] }] },
	listConversations: { arguments: [className] },
	ask: {
		arguments: [
			className,
			text("What is base flow?"),
			{ good: [4, null], bad: [1.5, "4", undefined] },
			{ good: [undefined, null, "example", "practice"], bad: ["answer", "guide", 7] },
			{ good: [undefined, [], ["d-1", "d-2"]], bad: [null, ...badLists] },
		],
		with: ([name, question, conversation, mode, files]) => [name, question, conversation, mode ?? undefined, files, true],
	},
	stopAsk: { arguments: [] },
	askedQuestions: { arguments: [] },
	keepDrafts: { arguments: [drafts] },
	findPages: { arguments: [text("base flow", ""), { good: ["Hydrology", null], bad: [7, undefined] }, { good: [[], ["d-1"]], bad: [null, undefined, ...badLists] }], with: ([query, name, without]) => [query, name ?? undefined, without] },
	heldWords: { arguments: [], with: () => [library] },
	keptDrafts: { arguments: [], reaches: "drafts" },
	keepQuestion: { arguments: [{ good: [...withOthers.good, null], bad: [...withOthers.bad, undefined, "What is base flow?", []] }], reaches: "keep" },
	keptQuestion: { arguments: [], reaches: "unanswered", with: () => [library] },
	checkAnswer: { arguments: [className, wholeNumber, { good: [2], bad: notWhole }, text("0.2 million")] },
	guide: {
		arguments: [
			className,
			text("What is base flow?"),
			{ good: ["next", "hint"], bad: ["explain", null, undefined] },
			turns,
			{ good: [undefined, null, [], ["d-1", "d-2"]], bad: badLists },
			{ good: [undefined, 4], bad: [1.5, "4", null] },
		],
		with: ([name, question, move, earlier, files, conversation]) => [name, question, move, earlier, files ?? undefined, conversation, true],
	},
	showConversation: { arguments: [className, wholeNumber] },
	openSource: { arguments: [className, text("p-1"), { good: [undefined, true], bad: [false, null, "yes"] }], with: ([name, passage, wordsOnly]) => [name, passage, ...(wordsOnly === true ? [true] : [])] },
	pagePicture: { arguments: pageOfPassage },
	openInPreview: { arguments: pageOfPassage },
	courseMap: { arguments: [className] },
	thumbnails: { arguments: [className, text("notes.pdf"), { good: [[3, 4], [], exactly(maxThumbnails)], bad: [3, null, undefined, [3, 1.5], [3, "4"], exactly(maxThumbnails + 1)] }, documentId] },
	reviewOverview: { arguments: [] },
	startReview: { arguments: [className, scope] },
	moreReview: { arguments: [className, scope] },
	checkReview: { arguments: [className, wholeNumber, { good: ["Groundwater", "", null], bad: [7, undefined] }, text("p-1")] },
	saveAnswer: { arguments: [className, { good: [null, 4], bad: [1.5, "4", undefined] }, text("answer-1")] },
	stopReview: { arguments: [className, { good: ["start", "more", "check"], bad: ["add", null, undefined] }] },
	stopCheckAnswer: { arguments: [className, wholeNumber, { good: [2], bad: notWhole }] },
	addReview: { arguments: [className, text("p-1")] },
	stopAddReview: { arguments: [className, text("p-1")] },
	status: { arguments: [] },
	signIn: { arguments: [], reaches: "signIn.start" },
	signInAgain: { arguments: [], reaches: "signIn.again" },
	cancelSignIn: { arguments: [], reaches: "signIn.cancel" },
	look: { arguments: [] },
	setLook: { arguments: [{ good: ["light", "dark", "system"], bad: ["blue", null, undefined] }], reaches: "set" },
	frame: { arguments: [] },
	setFrame: { arguments: [{ good: frame.good, bad: [...frame.bad, null, undefined, 264] }] },
	startListening: { arguments: [], reaches: "voice.start" },
	stopListening: { arguments: [], reaches: "voice.stop" },
};

test("every channel the page can call is in the table", () => {
	assert.deepEqual(Object.keys(every).map((name) => channels[name as keyof typeof every]).sort(), Object.keys(calls).sort());
});

for (const [name, channel] of Object.entries(every)) {
	const call = calls[channels[name as keyof typeof every]];
	const usual = channel.arguments.map(({ good }) => good[0]);
	const oneChanged = (kind: "good" | "bad"): unknown[][] => channel.arguments.flatMap((argument, at) => argument[kind].map((value) => usual.with(at, value)));

	test(`${name} passes on every form of its arguments the page may send, in order`, async () => {
		assert.ok(call);
		for (const sent of channel.arguments.length === 0 ? [[]] : oneChanged("good")) {
			reached.length = 0;
			await call(page, ...sent);
			const passedOn = reached.map((each) => each.filter((value) => typeof value !== "function"));
			assert.deepEqual(passedOn, [...(channel.before === undefined ? [] : [channel.before(sent)]), [channel.reaches ?? name, ...(channel.with?.(sent) ?? sent)]], JSON.stringify(sent));
		}
	});

	if (channel.arguments.length > 0) {
		test(`${name} refuses a call with one argument wrong, and nothing is done`, async () => {
			assert.ok(call);
			for (const sent of oneChanged("bad")) {
				reached.length = 0;
				await assert.rejects(call(page, ...sent), /needs/, JSON.stringify(sent));
				assert.deepEqual(reached, [], JSON.stringify(sent));
			}
		});
	}
}

function isReport(value: unknown): value is (step: AskStage | ImportProgress) => void {
	return typeof value === "function";
}

const reports: [name: "ask" | "guide" | "importFiles", sent: unknown[], on: string, step: AskStage | ImportProgress][] = [
	["ask", ["Hydrology", "What is base flow?", null], channels.askStage, { stage: "searching" }],
	["guide", ["Hydrology", "What is base flow?", "next", []], channels.askStage, { stage: "searching" }],
	["importFiles", ["Hydrology", ["/a.pdf"], 7], channels.importProgress, { batch: 7, step: "read", file: "/a.pdf", unit: "page", number: 1, of: 2 }],
];

for (const [name, sent, on, step] of reports) {
	test(`how far ${name} is goes to the window that asked, and nowhere once that window is closed`, async () => {
		const got: unknown[] = [];
		let closed = false;
		const window: PageEvent = { ...page, sender: { isDestroyed: () => closed, send: (channel, progress) => got.push([channel, progress]) } };
		const told = name === "importFiles" ? [[channels.importTold, 7]] : [];
		const call = calls[channels[name]];
		assert.ok(call);
		reached.length = 0;
		await call(window, ...sent);
		const report = reached[0]?.find(isReport);
		assert.ok(report);
		report(step);
		assert.deepEqual(got, [...told, [on, step]]);
		closed = true;
		report(step);
		assert.deepEqual(got, [...told, [on, step]]);
	});
}

test("the end of an import is not told to a window that closed meanwhile", async () => {
	const got: unknown[] = [];
	let closed = false;
	const call = calls[channels.importFiles];
	assert.ok(call);
	const adding = call({ ...page, sender: { isDestroyed: () => closed, send: (channel, progress) => got.push([channel, progress]) } }, "Hydrology", ["/a.pdf"], 7);
	closed = true;
	await adding;
	assert.deepEqual(got, []);
});
