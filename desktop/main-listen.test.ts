import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { heardFrom, Listening, listenerCommand, listenerDevelopment, listenerFailed, listenerMissing } from "./main-listen.ts";
import type { Heard } from "./preload-bridge.ts";

test("voice input (brief): each line the speech helper prints becomes one thing the window hears, and anything else is ignored", () => {
	assert.deepEqual(heardFrom('{"event":"listening"}'), { heard: "listening" });
	assert.deepEqual(heardFrom('{"event":"level","level":0.25}'), { heard: "level", level: 0.25 });
	assert.deepEqual(heardFrom('{"event":"level","level":7}'), { heard: "level", level: 1 });
	assert.deepEqual(heardFrom('{"event":"text","text":"what is base flow","final":false}'), { heard: "text", text: "what is base flow", final: false });
	assert.deepEqual(heardFrom('{"event":"text","text":"What is base flow?","final":true}'), { heard: "text", text: "What is base flow?", final: true });
	assert.deepEqual(heardFrom('{"event":"unavailable","why":"on-device","message":"This Mac cannot do it."}'), { heard: "unavailable", message: "This Mac cannot do it." });
	assert.deepEqual(heardFrom('{"event":"stopped"}'), { heard: "stopped" });
	for (const line of ["", "not json", "[]", '{"event":"mystery"}', '{"event":"level"}', '{"event":"text","final":true}']) {
		assert.equal(heardFrom(line), undefined, line);
	}
});

function standIn(t: TestContext, body: string): { how: () => Promise<{ command: string; args: string[] }>; starts: () => number } {
	const folder = scratchFolder(t, "listen-");
	const script = path.join(folder, "helper.mjs");
	const started = path.join(folder, "started");
	writeFileSync(started, "");
	writeFileSync(
		script,
		`import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
appendFileSync(${JSON.stringify(started)}, "x");
const say = (event) => console.log(JSON.stringify(event));
const lines = createInterface({ input: process.stdin });
${body}`,
	);
	return {
		how: () => Promise.resolve({ command: process.execPath, args: [script] }),
		starts: () => readFileSync(started, "utf8").length,
	};
}

function until(done: () => boolean): Promise<void> {
	return new Promise((resolve, reject) => {
		const give = setTimeout(() => {
			reject(new Error("the speech stand-in never got there"));
		}, 10_000);
		const tick = setInterval(() => {
			if (done()) {
				clearTimeout(give);
				clearInterval(tick);
				resolve();
			}
		}, 10);
	});
}

const listensUntilTold = `say({ event: "listening" });
say({ event: "level", level: 0.4 });
say({ event: "text", text: "what is base", final: false });
lines.on("line", () => {
	say({ event: "text", text: "What is base flow?", final: true });
	say({ event: "level", level: 0.9 });
	say({ event: "stopped" });
	process.exit(0);
});`;

test("voice input (brief): the helper is started once, its words are passed on as they come, and asking it to stop passes on only the last words, not a late meter reading or stop notice", async (t) => {
	const helper = standIn(t, listensUntilTold);
	const heard: Heard[] = [];
	const listening = new Listening(helper.how, (what) => heard.push(what));

	await listening.start();
	await until(() => heard.some((each) => each.heard === "text"));
	assert.equal(helper.starts(), 1);
	await listening.stop();

	assert.deepEqual(heard, [
		{ heard: "listening" },
		{ heard: "level", level: 0.4 },
		{ heard: "text", text: "what is base", final: false },
		{ heard: "text", text: "What is base flow?", final: true },
	]);
});

test("voice input (brief): starting again while one is listening ends the first before the second begins, so two helpers never listen at once", async (t) => {
	const folder = scratchFolder(t, "listen-order-");
	const journal = path.join(folder, "journal");
	writeFileSync(journal, "");
	const helper = standIn(
		t,
		`appendFileSync(${JSON.stringify(journal)}, "start\\n");
process.on("exit", () => appendFileSync(${JSON.stringify(journal)}, "exit\\n"));
${listensUntilTold}`,
	);
	const heard: Heard[] = [];
	const listening = new Listening(helper.how, (what) => heard.push(what));

	await listening.start();
	await until(() => heard.length === 3);
	await listening.start();
	await until(() => heard.filter((each) => each.heard === "listening").length === 2);
	await listening.stop();

	assert.deepEqual(readFileSync(journal, "utf8").trim().split("\n"), ["start", "exit", "start", "exit"]);
});

for (const [when, wait] of [
	["straight after pressing start", () => undefined],
	["while the command is still being prepared", () => new Promise((resolve) => setImmediate(resolve))],
] as const) {
	test(`voice input (review): stopping ${when} means no helper ever starts`, async (t) => {
		const helper = standIn(t, listensUntilTold);
		const heard: Heard[] = [];
		let release: () => void = () => undefined;
		const slow = new Promise<void>((resolve) => {
			release = resolve;
		});
		const listening = new Listening(
			async () => {
				await slow;
				return helper.how();
			},
			(what) => heard.push(what),
		);

		const starting = listening.start();
		await wait();
		await listening.stop();
		release();
		await starting;
		await new Promise((resolve) => setTimeout(resolve, 100));

		assert.equal(helper.starts(), 0);
		assert.deepEqual(heard, []);
	});
}

for (const [which, onTerm, grace, lastWords] of [
	["does not stop when asked is told to end, and its last words still come through", 'say({ event: "text", text: "Last words", final: true }); process.exit(0);', 1_000, ["Last words"]],
	["will not end when told to is killed", "", 100, []],
] as const) {
	test(`voice input: a helper that ${which}`, { timeout: 20_000 }, async (t) => {
		const helper = standIn(t, `process.on("SIGTERM", () => { ${onTerm} });\nsetTimeout(() => process.exit(0), 30_000);\nsay({ event: "listening" });`);
		const heard: Heard[] = [];
		const listening = new Listening(helper.how, (what) => heard.push(what), grace);

		await listening.start();
		await until(() => heard.length > 0);
		await listening.stop();

		assert.deepEqual(heard, [{ heard: "listening" }, ...lastWords.map((text) => ({ heard: "text", text, final: true }))]);
	});
}

test("voice input (brief): when on-device recognition is unavailable the helper's plain reason reaches the window and nothing else follows", async (t) => {
	const reason = "This Mac cannot recognize speech without sending audio to Apple, so voice input is off.";
	const helper = standIn(t, `say({ event: "unavailable", why: "on-device", message: ${JSON.stringify(reason)} });\nprocess.exit(0);`);
	const heard: Heard[] = [];
	const listening = new Listening(helper.how, (what) => heard.push(what));

	await listening.start();
	await until(() => heard.length > 0);
	await listening.stop();

	assert.deepEqual(heard, [{ heard: "unavailable", message: reason }]);
});

test("voice input (brief): a helper that dies without a word is reported as stopped unexpectedly, never as silence", async (t) => {
	const helper = standIn(t, "process.exit(3);");
	const heard: Heard[] = [];
	const listening = new Listening(helper.how, (what) => heard.push(what));

	await listening.start();
	await until(() => heard.length > 0);

	assert.deepEqual(heard, [{ heard: "unavailable", message: listenerFailed }]);
});

test("voice input (brief): a copy of the app with no speech helper says so instead of doing nothing", async () => {
	const heard: Heard[] = [];
	const missing = new Listening(
		() => Promise.resolve(undefined),
		(what) => heard.push(what),
	);
	await missing.start();
	const broken = new Listening(
		() => Promise.resolve({ command: "/nonexistent/fathom-listen", args: [] }),
		(what) => heard.push(what),
	);
	await broken.start();
	await until(() => heard.length === 2);

	assert.deepEqual(heard, [
		{ heard: "unavailable", message: listenerMissing },
		{ heard: "unavailable", message: listenerMissing },
	]);
});

test("voice input (brief): a development run says plainly that voice input needs the built app and starts no helper", async () => {
	const heard: Heard[] = [];
	const listening = new Listening(() => Promise.resolve(listenerCommand({ kind: "development" })), (what) => heard.push(what));
	await listening.start();

	assert.deepEqual(heard, [{ heard: "unavailable", message: listenerDevelopment }]);
});

test("voice input (brief): stopping when nothing is listening does nothing", async () => {
	const listening = new Listening(
		() => Promise.reject(new Error("must not be asked")),
		() => assert.fail("nothing should be heard"),
	);
	await listening.stop();
});
