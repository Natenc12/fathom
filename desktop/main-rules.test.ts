import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { scratchFolder } from "../checks/scratch.ts";
import { LibraryCalls, type Outcome } from "./main-helper.ts";
import { Listening, type ListenerCommand } from "./main-listen.ts";
import { pageCalls, type PageCall, type PageEvent } from "./main-page.ts";
import { ClaudeSignIn } from "./main-sign-in.ts";
import { channels, type Heard } from "./preload-bridge.ts";
import { restoredState } from "./window-state.ts";

type Fields = Record<string, unknown>;

const topicPages = { file: "watershed-notes.pdf", firstPage: 9, lastPage: 12 };
const step = { hint: "Look at the stream.", question: "What feeds it?", said: null };

function page(closed = false): { calls: Record<string, PageCall>; event: PageEvent; asked: Fields[]; progress: ((fields: Fields) => void)[]; shown: string[] } {
	const asked: Fields[] = [];
	const progress: ((fields: Fields) => void)[] = [];
	const shown: string[] = [];
	const helper = {
		request: (fields: Fields, onProgress?: (fields: Fields) => void): Promise<Outcome> => {
			asked.push(fields);
			if (onProgress !== undefined) {
				progress.push(onProgress);
			}
			return Promise.resolve({ stopped: "The stand-in never answers." });
		},
	};
	const nothing = (): Promise<void> => Promise.resolve();
	const calls = pageCalls(
		new LibraryCalls(helper),
		() => Promise.resolve([]),
		{ look: () => ({ choice: "light", shown: "light" }), set: () => ({ choice: "light", shown: "light" }), frame: () => ({ sidebar: 264, panel: 360 }), setFrame: () => undefined },
		{ start: nothing, stop: nothing },
		{ start: () => Promise.resolve("cancelled"), again: nothing, cancel: nothing },
		{
			keep: () => {
				throw new Error("EACCES: /Users/student/Library/question.json");
			},
			unanswered: () => Promise.reject(new Error("EACCES: /Users/student/Library/question.json")),
		},
	);
	const event = { senderFrame: { url: "tutor://app/" }, sender: { isDestroyed: () => closed, send: (channel: string) => shown.push(channel) } };
	return { calls, event, asked, progress, shown };
}

test("each part of a call from the window is checked by itself, and one wrong part keeps the whole call from the library", { timeout: 20_000 }, async () => {
	const { calls, event, asked } = page();
	const wrong: [string, unknown[], Record<number, unknown[]>][] = [
		[channels.importFiles, ["Hydrology", ["/a.pdf"], 7], { 0: [7], 1: ["/a.pdf", [7]], 2: ["7"] }],
		[channels.renameClass, ["Hydrology", "Rivers"], { 0: [7], 1: [7] }],
		[channels.deleteFile, ["Hydrology", "d1"], { 0: [7], 1: [7] }],
		[channels.renameFile, ["Hydrology", "d1", "week1.pdf"], { 0: [7], 1: [7], 2: [7] }],
		[channels.readPage, ["Hydrology", "d1", 2], { 0: [7], 1: [7], 2: ["2", 1.5] }],
		[channels.renameConversation, ["Hydrology", 1, "Base flow"], { 0: [7], 1: ["1"], 2: [7] }],
		[channels.deleteConversation, ["Hydrology", 1], { 0: [7], 1: [null] }],
		[channels.moveConversation, ["Hydrology", 1, "Geology", 2], { 0: [7], 1: ["1"], 2: [7], 3: ["2"] }],
		[channels.ask, ["Hydrology", "What is base flow?", 1, "example", ["d1"]], { 0: [7], 1: [7], 2: ["1"], 3: ["quiz"], 4: ["d1", [7]] }],
		[channels.checkAnswer, ["Hydrology", 1, 2, "0.2"], { 0: [7], 1: ["1"], 2: [0.5], 3: [7] }],
		[channels.guide, ["Hydrology", "What is base flow?", "next", [step], ["d1"], 1], { 0: [7], 1: [7], 2: ["gentle"], 3: [step, [null], [{ ...step, hint: 7 }], [{ ...step, question: 7 }], [{ ...step, said: 7 }]], 4: ["d1", [7]], 5: ["1"] }],
		[channels.showConversation, ["Hydrology", 1], { 0: [7], 1: [1.5] }],
		[channels.openSource, ["Hydrology", "p-1"], { 0: [7], 1: [7] }],
		[channels.pagePicture, ["Hydrology", "p-1", 4], { 0: [7], 1: [7], 2: [0, 1.5, "4"] }],
		[channels.openInPreview, ["Hydrology", "p-1", 4], { 0: [7], 1: [7], 2: [0, 1.5, "4"] }],
		[channels.thumbnails, ["Hydrology", "watershed-notes.pdf", [3, 4]], { 0: [7], 1: [7], 2: [3, ["3"], Array.from({ length: 25 }, (_none, at) => at)] }],
		[channels.startReview, ["Hydrology", topicPages], { 0: [7], 1: ["watershed-notes.pdf", { ...topicPages, file: 7 }, { ...topicPages, firstPage: 0 }, { ...topicPages, lastPage: 12.5 }, { ...topicPages, lastPage: 8 }] }],
		[channels.moreReview, ["Hydrology", topicPages], { 0: [7], 1: ["watershed-notes.pdf", { ...topicPages, firstPage: 0 }] }],
		[channels.checkReview, ["Hydrology", 3, "soil"], { 0: [7], 1: ["3"], 2: [7] }],
		[channels.addReview, ["Hydrology", "p-1"], { 0: [7], 1: [7] }],
	];
	for (const [channel, right, parts] of wrong) {
		const call = calls[channel];
		assert.ok(call !== undefined);
		for (const [at, values] of Object.entries(parts)) {
			for (const value of values) {
				const args = right.map((each, where) => (where === Number(at) ? value : each));
				await assert.rejects(call(event, ...args), /needs/, `${channel} took ${JSON.stringify(args)}`);
			}
		}
		assert.deepEqual(asked, [], `${channel} asked the library something with a wrong part`);
		void call(event, ...right);
		await pause(0);
		assert.equal(asked.splice(0).length, 1, `${channel} was refused though every part is right`);
	}
});

test("the least, the most and every choice the window can send is taken, not refused as malformed", async () => {
	const { calls, event } = page();
	for (const [channel, args] of [
		...["light", "dark", "system"].map((look) => [channels.setLook, [look]] as const),
		...[undefined, null, "example", "practice"].map((mode) => [channels.ask, ["Hydrology", "What is base flow?", null, mode]] as const),
		...["next", "hint"].map((move) => [channels.guide, ["Hydrology", "What is base flow?", move, [step, { ...step, said: "Rain" }], null]] as const),
		...[null, { ...topicPages, firstPage: 1, lastPage: 1 }].flatMap((scope) => [[channels.startReview, ["Hydrology", scope]], [channels.moreReview, ["Hydrology", scope]]] as const),
		[channels.checkReview, ["Hydrology", 3, null]],
		[channels.pagePicture, ["Hydrology", "p-1", 1]],
		[channels.thumbnails, ["Hydrology", "watershed-notes.pdf", Array.from({ length: 24 }, (_none, at) => at + 1)]],
	] as const) {
		await assert.doesNotReject(async () => calls[channel]?.(event, ...args), `${channel} refused ${JSON.stringify(args)}`);
	}
});

test("progress from an import, an answer or a guided step is not sent to a window that has closed", async () => {
	for (const [closed, expected] of [[true, []], [false, [channels.importProgress, channels.askStage, channels.askStage]]] as const) {
		const { calls, event, progress, shown } = page(closed);
		void calls[channels.importFiles]?.(event, "Hydrology", ["/a.pdf"], 7);
		void calls[channels.ask]?.(event, "Hydrology", "What is base flow?", null);
		void calls[channels.guide]?.(event, "Hydrology", "What is base flow?", "next", []);
		await pause(0);
		assert.equal(progress.length, 3);
		for (const told of progress) {
			told({ step: "started", file: "/a.pdf" });
			told({ step: "ask", stage: "writing", citations: null });
		}
		assert.deepEqual([...shown].sort(), [...expected].sort());
	}
});

test("a saved question that cannot be read or written is told in plain words, without the file's place or the error's own words", async () => {
	const { calls, event } = page();
	const plain = { message: "Fathom couldn’t access the saved question." };
	await assert.rejects(async () => calls[channels.keepQuestion]?.(event, null), plain);
	await assert.rejects(async () => calls[channels.keptQuestion]?.(event), plain);
});

test("a window saved where no screen can show its title bar, or with a place that is not numbers, opens in its first place", () => {
	const screen = { x: 0, y: 25, width: 1440, height: 875 };
	const comesBack = (bounds: Record<string, unknown>): boolean => restoredState(JSON.stringify({ bounds: { x: 100, y: 100, width: 1100, height: 760, ...bounds } }), [screen]) !== undefined;
	for (const seen of [{}, { y: 17 }, { y: 851 }, { x: 1280 }, { x: -940 }, { width: 760, height: 520 }]) {
		assert.equal(comesBack(seen), true, `${JSON.stringify(seen)} was dropped`);
	}
	for (const lost of [{ y: 16 }, { y: 852 }, { x: 1281 }, { x: -941 }, { width: 759 }, { height: 519 }, { x: null }, { y: "100" }, { width: null }, { height: "760" }]) {
		assert.equal(comesBack(lost), false, `${JSON.stringify(lost)} was restored`);
	}
});

function speechHelper(t: TestContext, body: string): () => Promise<ListenerCommand> {
	const script = path.join(scratchFolder(t, "speech-"), "helper.mjs");
	writeFileSync(script, `const say = (event) => console.log(JSON.stringify(event));\n${body}`);
	return () => Promise.resolve({ command: process.execPath, args: [script] });
}

async function until(done: () => boolean): Promise<void> {
	const end = Date.now() + 10_000;
	while (!done()) {
		assert.ok(Date.now() < end, "it never got there");
		await pause(10);
	}
}

for (const [when, ignores] of [["asked to stop", ""], ["asked to stop and told to end", 'process.on("SIGTERM", () => say({ event: "text", text: "told to end", final: false }));']] as const) {
	test(`a speech helper that ignores being ${when} is ended anyway, so the microphone does not stay on`, { timeout: 20_000 }, async (t) => {
		const heard: Heard[] = [];
		const listening = new Listening(speechHelper(t, `${ignores}\nsay({ event: "text", text: String(process.pid), final: false });\nsetTimeout(() => undefined, 15_000);`), (what) => heard.push(what), 200);
		await listening.start();
		await until(() => heard.length > 0);
		const [first] = heard;
		assert.ok(first?.heard === "text");
		const asked = Date.now();
		await listening.stop();
		assert.ok(Date.now() - asked < 10_000, "it ended only by itself");
		assert.throws(() => process.kill(Number(first.text), 0), { code: "ESRCH" });
		assert.deepEqual(heard.slice(1), ignores === "" ? [] : [{ heard: "text", text: "told to end", final: false }]);
	});
}

test("pressing the microphone off before its helper is ready starts no helper", async (t) => {
	const heard: Heard[] = [];
	const ready = Promise.withResolvers<ListenerCommand>();
	const listening = new Listening(() => ready.promise, (what) => heard.push(what));
	const starting = listening.start();
	await pause(0);
	await listening.stop();
	ready.resolve(await speechHelper(t, 'say({ event: "listening" });')());
	await starting;
	await pause(500);
	assert.deepEqual(heard, []);
});

test("a sign-in program that is not there ends the sign-in as not finished, and it can be tried again", { timeout: 20_000 }, async (t) => {
	const cwd = scratchFolder(t, "sign-in-");
	const signIn = new ClaudeSignIn({ command: path.join(cwd, "not-there"), args: [], cwd, env: {} }, 4000);
	const began = Date.now();
	assert.equal(await signIn.start(), "not-finished");
	assert.equal(await signIn.start(), "not-finished");
	assert.ok(Date.now() - began < 4000, "it ended only at its time limit");
	await signIn.stop();
});

test("Stop adding stops the import that is running, and asks nothing when none is", async () => {
	const asked: Fields[] = [];
	const imports: ((outcome: Outcome) => void)[] = [];
	const library = new LibraryCalls({
		request: (fields, _onProgress, onSent) => {
			asked.push(fields);
			onSent?.(40 + asked.length);
			return fields["op"] === "import" ? new Promise((end) => imports.push(end)) : Promise.resolve({ reply: { ok: true, result: {}, error: null } });
		},
	});
	await library.stopImport();
	assert.deepEqual(asked, []);
	const adding = library.importFiles("Hydrology", ["/a.pdf"], () => undefined);
	await pause(0);
	await library.stopImport();
	assert.deepEqual(asked.splice(0), [{ op: "import", class: "Hydrology", files: ["/a.pdf"] }, { op: "stop-import", target: 41 }]);
	imports[0]?.({ reply: { ok: true, result: { files: [], stopped: true }, error: null } });
	await adding;
	await library.stopImport();
	assert.deepEqual(asked, []);
});
