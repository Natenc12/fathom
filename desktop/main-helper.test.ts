import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { couldNotStart, Helper, stopOnceWindowsClose, stoppedWorking, type HelperCommand } from "./main-helper.ts";

const endsByItselfAfterAWhile = "setTimeout(() => process.exit(0), 30_000);";
const endsWhenItsInputCloses = 'process.stdin.on("end", () => process.exit(0));';
const ignoresTheSignalToEnd = 'process.on("SIGTERM", () => undefined);';

function standIn(script: string): HelperCommand {
	return { command: process.execPath, args: ["-e", script], cwd: import.meta.dirname, env: process.env };
}

function repliesWithTheProgramItStarts({ onNextRequest = "", helper = "", program = "" }): HelperCommand {
	const started = `${program} ${endsByItselfAfterAWhile} console.log("ready");`;
	return standIn(`
		${helper}
		${endsByItselfAfterAWhile}
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.once("line", (line) => {
			const { id } = JSON.parse(line);
			const program = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(started)}]);
			program.stdout.once("data", () => {
				process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: program.pid, error: null }) + "\\n");
			});
			lines.on("line", () => { ${onNextRequest} });
		});
	`);
}

async function programStartedBy(helper: Helper): Promise<number> {
	const answer = await helper.request({ op: "ask" });
	assert.ok("reply" in answer && typeof answer.reply.result === "number");
	return answer.reply.result;
}

function isRunning(pid: number): boolean {
	const state = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
	return state !== "" && !state.startsWith("Z");
}

async function endsSoon(pid: number): Promise<boolean> {
	const until = Date.now() + 5_000;
	while (isRunning(pid) && Date.now() < until) {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return !isRunning(pid);
}

for (const [when, scripts, graces] of [
	["the helper is still busy", {}, { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100, beforeKill: 60_000 }],
	["the helper and the program it started ignore the signal to end", { helper: ignoresTheSignalToEnd, program: ignoresTheSignalToEnd }, { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100, beforeKill: 500 }],
	["the helper ends when told to but the program it started ignores that", { program: ignoresTheSignalToEnd }, { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100, beforeKill: 500 }],
	["the helper ends by itself but the program it started runs on and ignores the signal to end", { helper: endsWhenItsInputCloses, program: ignoresTheSignalToEnd }, { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 60_000, beforeKill: 500 }],
] as const) {
	test(`quitting leaves nothing running, and does not tell the window that the tutor stopped, when ${when}`, { timeout: 20_000 }, async () => {
		const told: string[] = [];
		const helper = new Helper(repliesWithTheProgramItStarts(scripts), (message) => told.push(message), graces);
		const program = await programStartedBy(helper);
		const unanswered = helper.request({ op: "ask" });

		await helper.stop();

		assert.equal(isRunning(program), false, "the program the helper started is still running");
		assert.deepEqual(await unanswered, { stopped: stoppedWorking });
		assert.deepEqual(told, []);
	});
}

test("quitting tells the helper so before its input closes, so a delete behind slow work is saved and not lost", { timeout: 20_000 }, async () => {
	const helper = new Helper(
		standIn(`
			${endsWhenItsInputCloses}
			let waiting;
			require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
				const { id, op } = JSON.parse(line);
				if (op === "delete-class") {
					waiting = id;
				} else if (op === "quit") {
					process.stdout.write(JSON.stringify({ id: waiting, type: "reply", ok: true, result: "deleted", error: null }) + "\\n");
				}
			});
		`),
		() => undefined,
	);
	const importing = helper.request({ op: "import" });
	const deleting = helper.request({ op: "delete-class" });

	await helper.stop();

	const answer = await deleting;
	assert.ok("reply" in answer && answer.reply.result === "deleted");
	assert.ok("stopped" in (await importing));
});

test("quitting lets the helper finish the request it is working on", { timeout: 20_000 }, async () => {
	const helper = new Helper(
		standIn(`
			require("node:readline").createInterface({ input: process.stdin }).once("line", (line) => {
				const { id } = JSON.parse(line);
				process.stdin.once("end", () => {
					setTimeout(() => process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: "added", error: null }) + "\\n"), 200);
					setTimeout(() => process.exit(0), 400);
				});
			});
		`),
		() => undefined,
	);
	const working = helper.request({ op: "add" });

	await helper.stop();

	const answer = await working;
	assert.ok("reply" in answer && answer.reply.result === "added");
});

const answersAtItsOwnPace = standIn(`
	let last = Promise.resolve();
	require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
		const { id, op, takes } = JSON.parse(line);
		const taken = (op === "status" ? Promise.resolve() : last).then(() => new Promise((resolve) => setTimeout(resolve, takes)));
		last = op === "status" ? last : taken;
		taken.then(() => process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: null, error: null }) + "\\n"));
	});
`);

for (const [what, requests, graces, answered] of [
	["waits for a pack the helper is working on, and gives the delete behind it the usual time", [{ op: "pack", takes: 1500 }, { op: "delete-class", takes: 0 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 1000 }, [true, true]],
	["waits for a pack also while a sign-in check asked for before it is still open", [{ op: "status", takes: 60_000 }, { op: "pack", takes: 1500 }, { op: "delete-class", takes: 0 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 1000 }, [false, true, true]],
	["does not wait for a pack that never ends", [{ op: "pack", takes: 60_000 }, { op: "delete-class", takes: 0 }], { forPacking: 100, forDeleting: 100, beforeTerm: 100 }, [false, false]],
	["does not wait longer for a pack behind an answer still being written", [{ op: "ask", takes: 60_000 }, { op: "pack", takes: 0 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100 }, [false, false]],
	["does not wait longer for an answer behind a pack", [{ op: "pack", takes: 100 }, { op: "ask", takes: 60_000 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100 }, [true, false]],
	["waits longer for a delete the helper is working on, and for the one behind it", [{ op: "delete-class", takes: 700 }, { op: "delete-file", takes: 700 }], { forPacking: 100, forDeleting: 60_000, beforeTerm: 100 }, [true, true]],
	["does not wait for a delete that never ends", [{ op: "delete-class", takes: 60_000 }], { forPacking: 60_000, forDeleting: 100, beforeTerm: 100 }, [false]],
	["does not wait longer for a delete behind an answer still being written", [{ op: "ask", takes: 60_000 }, { op: "delete-class", takes: 0 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100 }, [false, false]],
	["does not wait longer for an answer behind a delete", [{ op: "delete-class", takes: 300 }, { op: "ask", takes: 60_000 }], { forPacking: 60_000, forDeleting: 60_000, beforeTerm: 100 }, [true, false]],
] as const) {
	test(`quitting ${what}`, { timeout: 20_000 }, async () => {
		const helper = new Helper(answersAtItsOwnPace, () => undefined, { ...graces, beforeKill: 5000 });
		const outcomes = requests.map((fields) => helper.request(fields));

		await helper.stop();

		assert.deepEqual((await Promise.all(outcomes)).map((outcome) => "reply" in outcome), answered);
	});
}

test("a helper that dies in the middle of a request says so to every waiting request, to every later one and once to the window, and leaves no program running", { timeout: 20_000 }, async () => {
	const told: string[] = [];
	const helper = new Helper(repliesWithTheProgramItStarts({ onNextRequest: "process.exit(1);" }), (message) => told.push(message));
	const program = await programStartedBy(helper);

	const tooLongToSendAtOnce = "x".repeat(4_000_000);
	const waiting = [helper.request({ op: "ask" }), helper.request({ op: "ask", question: tooLongToSendAtOnce })];
	assert.deepEqual(await Promise.all(waiting), [{ stopped: stoppedWorking }, { stopped: stoppedWorking }]);
	assert.deepEqual(await helper.request({ op: "list" }), { stopped: stoppedWorking });
	assert.ok(await endsSoon(program), "the program the helper started is still running");
	await helper.stop();
	assert.deepEqual(told, [stoppedWorking]);
});

for (const [which, how] of [
	["is missing", { ...standIn(""), command: "/nonexistent/python" }],
	["ends before it answers anything", standIn("process.exit(1);")],
] as const) {
	test(`a helper that ${which} is reported as one that could not start, and the app can still quit`, { timeout: 20_000 }, async () => {
		const told: string[] = [];
		const helper = new Helper(how, (message) => told.push(message));

		assert.deepEqual(await helper.request({ op: "list" }), { stopped: couldNotStart });
		assert.deepEqual(await helper.request({ op: "list" }), { stopped: couldNotStart });
		await helper.stop();
		assert.deepEqual(told, [couldNotStart]);
	});
}

function isPrevented(events: EventEmitter, event: string): boolean {
	let prevented = false;
	events.emit(event, {
		preventDefault: () => {
			prevented = true;
		},
	});
	return prevented;
}

test("quitting closes the window at once, and the app ends when the helper has stopped", async () => {
	const steps: string[] = [];
	const events = new EventEmitter();
	await new Promise<void>((ended) => {
		const quit = (): void => {
			if (isPrevented(events, "before-quit")) {
				return;
			}
			if (!steps.includes("window closed")) {
				steps.push("window closed");
			}
			if (!isPrevented(events, "will-quit")) {
				steps.push("app ended");
				ended();
			}
		};
		stopOnceWindowsClose({ on: (event, listener) => events.on(event, listener), quit }, async () => {
			steps.push("helper told to stop");
			await new Promise((resolve) => setTimeout(resolve, 50));
			steps.push("helper stopped");
		});
		quit();
	});

	assert.deepEqual(steps, ["window closed", "helper told to stop", "helper stopped", "app ended"]);
});

for (const [when, stop] of [
	["there is nothing left to stop", () => Promise.resolve()],
	["the helper takes a while to stop", () => new Promise((resolve) => setTimeout(resolve, 50))],
] as const) {
	test(`one quit ends the app when ${when}, though Electron loses a quit asked for while it handles another`, { timeout: 5_000 }, async (t) => {
		const events = new EventEmitter();
		let handling = false;
		let lost = 0;
		await new Promise<void>((ended, failed) => {
			const givenUp = setTimeout(() => {
				failed(new Error(`the app is still running, and lost ${String(lost)} quit`));
			}, 2_000);
			t.after(() => {
				clearTimeout(givenUp);
			});
			const quit = (): void => {
				if (handling) {
					lost += 1;
					return;
				}
				handling = true;
				if (!isPrevented(events, "will-quit")) {
					ended();
				}
				setImmediate(() => {
					handling = false;
				});
			};
			stopOnceWindowsClose({ on: (event, listener) => events.on(event, listener), quit }, stop);
			quit();
		});
		assert.equal(lost, 0);
	});
}
