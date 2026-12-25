import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { ClaudeSignIn, type SignInCommand } from "./main-sign-in.ts";

function standIn(t: TestContext, script: string): { how: SignInCommand; started: () => number[] } {
	let started = (): number[] => [];
	t.after(() => {
		for (const pid of started().filter(alive)) {
			process.kill(pid, "SIGKILL");
		}
	});
	const folder = scratchFolder(t, "sign-in-");
	const record = path.join(folder, "started");
	const prelude = `
		const { appendFileSync, readFileSync } = require("node:fs");
		const record = ${JSON.stringify(record)};
		appendFileSync(record, process.pid + "\\n");
		const attempt = readFileSync(record, "utf8").trim().split("\\n").length;
		const wait = () => setInterval(() => undefined, 60_000);
		console.log("Opening browser to sign in\u2026");
		console.log("If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=true&client_id=stand-in&response_type=code");
		process.stdout.write("Paste code here if prompted > ");
	`;
	started = (): number[] => {
		try {
			return readFileSync(record, "utf8").trim().split("\n").filter(Boolean).map(Number);
		} catch {
			return [];
		}
	};
	return { how: { command: process.execPath, args: ["-e", prelude + script], cwd: folder, env: process.env }, started };
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function pauseOutsideMockedTimeouts(): Promise<void> {
	return new Promise((resolve) => {
		const once = setInterval(() => {
			clearInterval(once);
			resolve();
		}, 10);
	});
}

async function until(done: () => boolean, what: string): Promise<void> {
	const giveUp = Date.now() + 10_000;
	while (!done()) {
		if (Date.now() > giveUp) {
			assert.fail(`gave up waiting until ${what}`);
		}
		await pauseOutsideMockedTimeouts();
	}
}

async function startedOnce(started: () => number[], count = 1): Promise<number[]> {
	await until(() => started().length >= count, `${String(count)} started`);
	return started();
}

async function gone(pid: number): Promise<void> {
	await until(() => !alive(pid), `${String(pid)} ended`);
}

test("sign-in to Claude (issue #418's plan): the program ending with 0 means signed in, and any other ending means the sign-in did not finish", { timeout: 30_000 }, async (t) => {
	const finished = standIn(t, "process.exit(0);");
	const failed = standIn(t, "process.exit(1);");

	assert.equal(await new ClaudeSignIn(finished.how).start(), "signed-in");
	assert.equal(await new ClaudeSignIn(failed.how).start(), "not-finished");
	assert.equal(await new ClaudeSignIn({ ...finished.how, command: path.join(finished.how.cwd, "missing") }).start(), "not-finished");
});

test("sign-in to Claude (issue #418's plan): the sign-in's input stays open, because the module ends Claude's sign-in when its input closes", { timeout: 30_000 }, async (t) => {
	const { how } = standIn(t, `process.stdin.on("end", () => process.exit(1)); process.stdin.resume(); setTimeout(() => process.exit(0), 500);`);

	assert.equal(await new ClaudeSignIn(how).start(), "signed-in");
});

test("sign-in to Claude (issue #418's plan): one sign-in runs at a time, and a second press joins the one already running", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "wait();");
	const signIn = new ClaudeSignIn(how);

	const first = signIn.start();
	const second = signIn.start();
	const [pid] = await startedOnce(started);
	await signIn.cancel();

	assert.equal(first, second);
	assert.equal(await first, "cancelled");
	assert.equal(started().length, 1);
	assert.ok(pid !== undefined && !alive(pid));
});

test("sign-in to Claude (issue #418's plan): Cancel ends the whole process group, the program and anything it started, and says cancelled", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(
		t,
		`const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => undefined, 60000)"], { stdio: "ignore" });
		appendFileSync(record, child.pid + "\\n");
		wait();`,
	);
	const signIn = new ClaudeSignIn(how);

	const ended = signIn.start();
	const [program, grandchild] = await startedOnce(started, 2);
	await signIn.cancel();

	assert.equal(await ended, "cancelled");
	assert.ok(program !== undefined && grandchild !== undefined);
	await gone(grandchild);
	assert.equal(alive(program), false);
	assert.equal(alive(grandchild), false);
});

const withStubbornChild = `require("node:child_process").spawn(process.execPath, ["-e", "process.on('SIGTERM', () => undefined); require('node:fs').appendFileSync(process.argv[1], process.pid + '\\\\n'); setInterval(() => undefined, 60000);", record], { stdio: "ignore" });
	wait();`;

test("sign-in to Claude (issue #418's plan): Cancel and quitting end a program that ignores the polite stop, and return only once the whole group is gone", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, withStubbornChild);
	const signIn = new ClaudeSignIn(how);

	const ended = signIn.start();
	const [program, stubborn] = await startedOnce(started, 2);
	await signIn.stop();

	assert.equal(await ended, "cancelled");
	assert.ok(program !== undefined && stubborn !== undefined);
	assert.equal(alive(program), false);
	assert.equal(alive(stubborn), false);
});

test("sign-in to Claude (issue #418's plan): Open the page again ends the running sign-in and starts a fresh one, and the window still hears how the sign-in ends", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "if (attempt === 1) { wait(); } else { process.exit(0); }");
	const signIn = new ClaudeSignIn(how);

	const ended = signIn.start();
	const [first] = await startedOnce(started);
	await signIn.again();

	assert.equal(await ended, "signed-in");
	assert.equal(started().length, 2);
	assert.ok(first !== undefined && !alive(first));
});

test("two quick presses of Open the page again start one replacement and Cancel ends it", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "setTimeout(() => process.exit(1), 15000);");
	const signIn = new ClaudeSignIn(how);
	const ended = signIn.start();
	await startedOnce(started);
	await Promise.all([signIn.again(), signIn.again()]);
	await startedOnce(started, 2);
	await signIn.cancel();

	assert.equal(await ended, "cancelled");
	assert.equal(started().length, 2);
	assert.deepEqual(started().filter(alive), []);
});

test("Open the page again just before the deadline gives the replacement ten minutes from launch", { timeout: 30_000 }, async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const tenMinutes = 10 * 60 * 1000;
	for (const cancel of [false, true]) {
		const { how, started } = standIn(t, "wait();");
		const signIn = new ClaudeSignIn(how);
		const ended = signIn.start();
		const status = (): Promise<string> => Promise.race([ended, Promise.resolve("still waiting")]);
		await startedOnce(started);
		t.mock.timers.tick(tenMinutes - 1);
		const reopening = signIn.again();
		t.mock.timers.tick(2);
		await reopening;
		assert.equal(await status(), "still waiting");
		await startedOnce(started, 2);
		t.mock.timers.tick(tenMinutes - 1);
		assert.equal(await status(), "still waiting");
		if (cancel) {
			await signIn.cancel();
		} else {
			t.mock.timers.tick(1);
		}
		assert.equal(await status(), cancel ? "cancelled" : "not-finished");
		await signIn.stop();
		assert.equal(started().length, 2);
		assert.deepEqual(started().filter(alive), []);
	}
});

test("quitting while reopening waits for the old program's child and starts no replacement", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, withStubbornChild);
	const signIn = new ClaudeSignIn(how);
	const ended = signIn.start();
	const [program, stubborn] = await startedOnce(started, 2);
	assert.ok(program !== undefined && stubborn !== undefined);
	const reopening = signIn.again();
	await gone(program);
	await signIn.stop();
	const stillRunningAtQuit = alive(stubborn);
	await reopening;

	assert.equal(stillRunningAtQuit, false);
	assert.equal(await ended, "cancelled");
	assert.equal(started().length, 2);
});

test("a failed replacement finishes the sign-in and allows a new attempt", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "if (attempt === 1) { wait(); } else { process.exit(attempt === 2 ? 1 : 0); }");
	const signIn = new ClaudeSignIn(how);
	const ended = signIn.start();
	await startedOnce(started);
	await signIn.again();

	assert.equal(await ended, "not-finished");
	assert.equal(await signIn.start(), "signed-in");
	assert.equal(started().length, 3);
});

test("a sign-in requested during cancellation starts once and can itself be cancelled before launch", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "if (attempt === 1) { wait(); } else { process.exit(0); }");
	const signIn = new ClaudeSignIn(how);
	const first = signIn.start();
	await startedOnce(started);
	const stopping = signIn.cancel();
	const queued = signIn.start();
	const cancelled = signIn.cancel();
	const fresh = signIn.start();
	assert.equal(signIn.start(), fresh);
	await Promise.all([stopping, cancelled]);

	assert.equal(await first, "cancelled");
	assert.equal(await queued, "cancelled");
	assert.equal(await fresh, "signed-in");
	assert.equal(started().length, 2);
});

test("sign-in to Claude (issue #418's plan): a sign-in still waiting after 10 minutes is ended and did not finish", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "wait();");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const tenMinutes = 10 * 60 * 1000;

	const ended = new ClaudeSignIn(how).start();
	const [pid] = await startedOnce(started);
	t.mock.timers.tick(tenMinutes - 1);
	const early = await Promise.race([ended, Promise.resolve("still waiting")]);
	t.mock.timers.tick(1);

	assert.equal(early, "still waiting");
	assert.equal(await ended, "not-finished");
	assert.ok(pid !== undefined);
	await gone(pid);
});

test("sign-in to Claude (issue #418's plan): quitting Fathom ends a sign-in that is still waiting, and quitting with none running does nothing", { timeout: 30_000 }, async (t) => {
	const { how, started } = standIn(t, "wait();");
	const signIn = new ClaudeSignIn(how);

	await signIn.stop();
	const ended = signIn.start();
	const [pid] = await startedOnce(started);
	await signIn.stop();

	assert.equal(await ended, "cancelled");
	assert.ok(pid !== undefined && !alive(pid));
});
