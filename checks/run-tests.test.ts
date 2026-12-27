import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { everyTestFile, othersOnMainsMacs, partCalled, parts, partsOnAMac, partsOnLinux, programs, redrawPartsOnAMac, rest, sharesSideBySide, startsPrograms, whatLinuxShowsToo, whatOnlyAMacShows, windowChecks, windowPartsOnAMac } from "./parts.ts";
import { scratchFolder } from "./scratch.ts";
import { dealer, needsAMac } from "./window-browser/share.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const runTests = path.join(repositoryRoot, "checks", "run-tests.ts");

const runner = "node checks/run-tests.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

test("the project's test script runs the tests through checks/run-tests.ts", () => {
	const manifest: unknown = JSON.parse(readFileSync(path.join(repositoryRoot, "package.json"), "utf8"));
	const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
	const testScript = isRecord(scripts) ? scripts["test"] : undefined;

	assert.ok(
		testScript === runner || (typeof testScript === "string" && testScript.startsWith(`${runner} `)),
		`package.json's "test" script must be "${runner}", followed by any arguments for node --test. It gives each run its own temp folder and deletes it afterwards, even when the run is stopped. Bare "node --test" leaves behind whatever the tests put in the temp folder.`,
	);
});

interface Machine {
	temp: string;
	fixtures: string;
	ready: string;
}

function machine(t: TestContext): Machine {
	const root = scratchFolder(t, "run-tests-");
	const temp = path.join(root, "temp");
	const fixtures = path.join(root, "fixtures");
	mkdirSync(temp);
	mkdirSync(fixtures);
	return { temp, fixtures, ready: path.join(root, "ready.json") };
}

function fixture(where: Machine, name: string, body: string): string {
	const file = path.join(where.fixtures, `${name}.test.mjs`);
	writeFileSync(
		file,
		[
			'import { mkdirSync, renameSync, writeFileSync } from "node:fs";',
			'import { tmpdir } from "node:os";',
			'import path from "node:path";',
			'import { test } from "node:test";',
			"",
			body,
			"",
		].join("\n"),
	);
	return file;
}

const makesAFolderWithMkdir = `test("makes a folder with plain mkdir", () => {
	const folder = path.join(tmpdir(), "made-with-mkdir");
	mkdirSync(folder);
	writeFileSync(path.join(folder, "left.txt"), "something\\n");
	writeFileSync(process.env.READY_FILE, folder);
});`;

const waitingTestMustSayReadyWithinMs = 60_000;

const waitingTestLastsMs = 120_000;

const stoppedTestMustEndWithinMs = waitingTestLastsMs / 4;

const stoppedRunMustCloseWithinMs = waitingTestLastsMs / 4;

const waitsForever = `test("makes a folder, says it is ready, then waits", async () => {
	mkdirSync(path.join(tmpdir(), "made-before-the-stop"));
	writeFileSync(process.env.READY_FILE + ".part", JSON.stringify({ test: process.pid, runner: process.ppid }));
	renameSync(process.env.READY_FILE + ".part", process.env.READY_FILE);
	await new Promise((resolve) => setTimeout(resolve, ${String(waitingTestLastsMs)}));
});`;

function environment(where: Machine): NodeJS.ProcessEnv {
	const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT"));
	return { ...outside, TMPDIR: where.temp, TMP: where.temp, TEMP: where.temp, READY_FILE: where.ready };
}

function runSync(where: Machine, ...files: string[]): number | null {
	return spawnSync(process.execPath, [runTests, ...files], {
		cwd: repositoryRoot,
		env: environment(where),
		stdio: "ignore",
	}).status;
}

function leftIn(folder: string): string[] {
	return readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();
}

function leftBehind(where: Machine): string[] {
	return leftIn(where.temp).filter((entry) => !/^test-runs[^/\\]*$/.test(entry));
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function happensWithin(ms: number, hasHappened: () => boolean): Promise<boolean> {
	const giveUpAt = performance.now() + ms;
	while (!hasHappened()) {
		if (performance.now() > giveUpAt) {
			return false;
		}
		await sleep(50);
	}
	return true;
}

function killIfRunning(pid: number): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
			throw error;
		}
	}
}

async function stoppedRun(
	where: Machine,
	stopName: string,
	stop: (run: { pid: number }, ready: { test: number; runner: number }) => void,
): Promise<void> {
	const run = spawn(process.execPath, [runTests, fixture(where, "waits", waitsForever)], {
		cwd: repositoryRoot,
		env: environment(where),
		stdio: "ignore",
	});
	let closed = false;
	const ended = new Promise<void>((resolve) =>
		run.once("close", () => {
			closed = true;
			resolve();
		}),
	);
	assert.ok(
		await happensWithin(waitingTestMustSayReadyWithinMs, () => existsSync(where.ready)),
		"the waiting test never said it was ready",
	);
	const ready: unknown = JSON.parse(readFileSync(where.ready, "utf8"));
	assert.ok(isRecord(ready) && typeof ready["test"] === "number" && typeof ready["runner"] === "number");
	assert.ok(run.pid !== undefined);
	stop({ pid: run.pid }, { test: ready["test"], runner: ready["runner"] });
	if (await happensWithin(stoppedRunMustCloseWithinMs, () => closed)) {
		return;
	}
	for (const pid of [run.pid, ready["runner"], ready["test"]]) {
		killIfRunning(pid);
	}
	await ended;
	assert.fail(
		`${stopName}: the run was still running ${String(stoppedRunMustCloseWithinMs / 1000)} s after it was stopped. A stopped run must stop its tests and close, not wait for them to end on their own.`,
	);
}

test("a folder a test makes with plain mkdir in the temp folder is gone after the run", (t) => {
	const where = machine(t);

	assert.equal(runSync(where, fixture(where, "mkdir", makesAFolderWithMkdir)), 0);

	const made = readFileSync(where.ready, "utf8");
	assert.ok(made.startsWith(path.join(where.temp, "test-runs")), made);
	assert.equal(existsSync(made), false);
	assert.deepEqual(leftBehind(where), []);
});

test("a failing test fails the run, and a passing one passes it", (t) => {
	const where = machine(t);

	assert.equal(runSync(where, fixture(where, "fails", 'test("fails", () => { throw new Error("no"); });')), 1);
	assert.equal(runSync(where, fixture(where, "passes", 'test("passes", () => {});')), 0);
});

test("a run stopped with SIGINT or SIGTERM stops its tests and leaves nothing in the temp folder", async (t) => {
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		const where = machine(t);
		let testProcess = 0;

		await stoppedRun(where, signal, (run, ready) => {
			testProcess = ready.test;
			process.kill(run.pid, signal);
		});

		assert.deepEqual(leftBehind(where), [], signal);
		assert.ok(
			await happensWithin(stoppedTestMustEndWithinMs, () => !isAlive(testProcess)),
			`${signal}: the stopped run's test process was still running ${String(stoppedTestMustEndWithinMs / 1000)} s after the run closed`,
		);
	}
});

const neverComes = "waits for something that never comes";

const holdsOnToItsProcess = (says: string): string => `test("ends", () => {});
test(${JSON.stringify(says)}, async () => {
	process.on("SIGTERM", () => {});
	writeFileSync(process.env.READY_FILE, String(process.pid));
	await new Promise((resolve) => setTimeout(resolve, ${String(waitingTestLastsMs)}));
});`;

const limitSeconds = 10;

function stuckRun(where: Machine, bin?: string): { status: number | null; stdout: string; stderr: string; stuck: number } {
	const ends = fixture(where, "ends", 'test("passes", () => {});');
	const breaks = fixture(where, "breaks", 'test("goes wrong early", () => { throw new Error("the reason why"); });');
	const run = spawnSync(process.execPath, [runTests, ends, breaks, fixture(where, "stuck", holdsOnToItsProcess(neverComes))], {
		cwd: repositoryRoot,
		env: { ...environment(where), FATHOM_TEST_LIMIT_SECONDS: String(limitSeconds), ...(bin === undefined ? {} : { PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` }) },
		encoding: "utf8",
		timeout: waitingTestLastsMs / 2,
	});
	return { ...run, stuck: Number(readFileSync(where.ready, "utf8")) };
}

test("a run that does not end within its limit fails, says which test and which processes were left, and ends them", async (t) => {
	const where = machine(t);
	const { status, stdout, stderr, stuck } = stuckRun(where);
	t.after(() => {
		killIfRunning(stuck);
	});

	assert.equal(status, 1, stderr);
	assert.match(stderr, new RegExp(`had not ended after ${String(limitSeconds)} seconds[^]*\\n${String(stuck)} .*stuck\\.test\\.mjs`));
	const [, unfinished = "", failed = ""] = stdout.split(/Started and not finished:|Failed before that:/);
	assert.match(failed, /breaks\.test\.mjs: goes wrong early\nError: the reason why/);
	assert.match(unfinished, new RegExp(`stuck\\.test\\.mjs: ${neverComes}`));
	assert.doesNotMatch(unfinished, /ends\.test\.mjs|: ends$/m);
	assert.ok(await happensWithin(stoppedTestMustEndWithinMs, () => !isAlive(stuck)), "the stuck test process was left running");
	assert.deepEqual(leftBehind(where), []);
});

test("a run that does not end within its limit ends, and says so, also when the processes cannot be listed", (t) => {
	const where = machine(t);
	const bin = scratchFolder(t, "no-ps-");
	writeFileSync(path.join(bin, "ps"), "#!/bin/sh\nexit 7\n", { mode: 0o755 });
	const { status, stdout, stderr, stuck } = stuckRun(where, bin);
	t.after(() => {
		killIfRunning(stuck);
	});

	assert.equal(status, 1, stderr);
	assert.match(stderr, /no list of the others: .*ps/);
	assert.match(stdout, new RegExp(`stuck\\.test\\.mjs: ${neverComes}`));
});

test("a run that ends within its limit is judged by its tests", (t) => {
	const where = machine(t);
	const limited = (body: string): number | null =>
		spawnSync(process.execPath, [runTests, fixture(where, "limited", body)], { cwd: repositoryRoot, env: { ...environment(where), FATHOM_TEST_LIMIT_SECONDS: "60" }, stdio: "ignore", timeout: 30_000 }).status;

	assert.equal(limited('test("passes", () => {});'), 0);
	assert.equal(limited('test("fails", () => { throw new Error("no"); });'), 1);
});

test("a run killed outright leaves its folder, and the next run deletes it", async (t) => {
	const where = machine(t);

	await stoppedRun(where, "SIGKILL", (run, ready) => {
		for (const pid of [run.pid, ready.runner, ready.test]) {
			process.kill(pid, "SIGKILL");
		}
	});
	assert.ok(leftBehind(where).some((entry) => entry.endsWith("made-before-the-stop")));

	assert.equal(runSync(where, fixture(where, "passes", 'test("passes", () => {});')), 0);

	assert.deepEqual(leftBehind(where), []);
});

const filesNodeRunsAsTests = [
	/(^|\/)test\/.+\.[cm]?[jt]s$/,
	/(^|\/)test\.[cm]?[jt]s$/,
	/(^|\/)test-[^/]+\.[cm]?[jt]s$/,
	/[._-]test\.[cm]?[jt]s$/,
];

test("every test file is in one of CI's parts, and a part that does not exist is refused", () => {
	const tracked = spawnSync("git", ["ls-files"], { cwd: repositoryRoot, encoding: "utf8" }).stdout.split("\n");
	const tests = tracked.filter((file) => filesNodeRunsAsTests.some((each) => each.test(file)) && existsSync(path.join(repositoryRoot, file)));
	assert.ok(tests.includes("checks/window-layout.test.ts") && tests.includes("desktop/renderer/workspace.test.ts"), "the test files are found");

	const others = partCalled(rest, repositoryRoot).files.filter((file) => !windowChecks.includes(file));
	assert.deepEqual(partCalled(programs, repositoryRoot).files, startsPrograms, "nothing else runs beside the ones that start programs");
	assert.deepEqual([...others, ...startsPrograms, ...windowChecks].sort(), tests.sort(), "every test file is in the rest, among those that start programs or among the window checks");
	assert.deepEqual(everyTestFile(repositoryRoot).sort(), tests, "a run without a part has every test file");
	assert.throws(() => partCalled("windows-9", repositoryRoot), /no part "windows-9"/);
});

function timesDealt(shares: readonly string[]): number[] {
	const deals = shares.map((share) => dealer(share.replace(whatOnlyAMacShows, "").replace(whatLinuxShowsToo, "")));
	return Array.from({ length: 100 }, (_, nth) => deals.filter((isMine) => isMine(1 + ((nth * 37) % 50))).length);
}

test("a check goes to the share with the least to do, so the slow ones are spread out", () => {
	const seconds = [5, 40, 5, 5, 30, 5, 20, 5, 5, 5];
	const mine = (share: string): number => {
		const isMine = dealer(share);
		return seconds.filter((each) => isMine(each)).reduce((sum, each) => sum + each, 0);
	};
	assert.deepEqual([mine("1/2"), mine("2/2")], [65, 60]);
	assert.deepEqual([mine("1/2,1/2"), mine("1/2,2/2")], [30, 35]);
});

test("each window check of what the window does runs in one of the parts on Linux, and the layout checks run on a Mac", () => {
	const sharesOf = (file: string, among: readonly string[]): string[] => among.map((part) => partCalled(part, repositoryRoot)).flatMap(({ files, shareOf }) => (files.includes(file) ? [shareOf(file)] : []));
	const [layout = "", redraw = ""] = windowChecks;
	const onLinux = sharesOf(redraw, partsOnLinux);
	assert.deepEqual(sharesOf(layout, partsOnLinux), []);
	const onMacs = [sharesOf(layout, partsOnAMac), sharesOf(redraw, partsOnAMac)];
	assert.deepEqual(onMacs.map((each) => each.length), [windowPartsOnAMac.length, redrawPartsOnAMac.length]);
	assert.ok(onMacs.flat().every((share) => share.startsWith(whatOnlyAMacShows)));
	const others = sharesOf(redraw, othersOnMainsMacs);
	assert.ok(others.every((share) => share.startsWith(whatLinuxShowsToo)));
	for (const shares of [onLinux, others, ...onMacs]) {
		assert.deepEqual(timesDealt(shares), Array.from({ length: 100 }, () => 1));
	}
	assert.ok(needsAMac(path.join(repositoryRoot, "checks/window-layout.test.ts"), "a check", "async () => {}"));
	for (const file of windowChecks) {
		const code = readFileSync(path.join(repositoryRoot, file), "utf8");
		assert.match(code, /^import \{ test \} from "\.\/window-browser\/share\.ts";$/m);
		assert.match(code, /^import \{ type TestContext \} from "node:test";$/m, "every check goes through the share");
	}
	for (const wrong of ["", "0/2", "3/2", "1", "a/b", "1/2,", "1/2,3/2"]) {
		assert.throws(() => dealer(wrong), /not a share/);
	}
});

test("a check of something that a Mac does its own way runs on a Mac for a pull request too", () => {
	const redraw = path.join(repositoryRoot, "checks/window-redraw.test.ts");
	for (const run of [
		"await page.key('k', 'KeyK', 75, command)",
		"await page.key('Enter', 'Enter', 13, 4)",
		"await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel' })",
		"await swipe(page, 200)",
		"button.matches(':focus-visible')",
		"{ name: 'prefers-reduced-motion', value: 'reduce' }",
		"getComputedStyle(box).font",
	]) {
		assert.ok(needsAMac(redraw, "a check", run), run);
	}
	assert.ok(needsAMac(redraw, "the second press of a double click does nothing", ""));
	assert.ok(!needsAMac(redraw, "a check", "await page.key('Tab', 'Tab', 9); await page.click('.back')"));
});

test("the window checks of one share run in that share only, all of them run without a part, and a share left in the environment changes nothing", (t) => {
	const where = machine(t);
	const names = ["a", "b", "c", "d", "e"];
	const shareModule = path.join(repositoryRoot, "checks", "window-browser", "share.ts");
	const file = fixture(
		where,
		"shares",
		`const { test: shared } = await import(${JSON.stringify(shareModule)});
const { appendFileSync } = await import("node:fs");
for (const name of ${JSON.stringify(names)}) {
	shared(name, { skip: false }, () => appendFileSync(process.env.READY_FILE, name));
}`,
	);
	const ranBy = (command: string[], share: string): string => {
		writeFileSync(where.ready, "");
		const run = spawnSync(process.execPath, [...command, file], { cwd: repositoryRoot, env: { ...environment(where), FATHOM_WINDOW_SHARE: share }, stdio: "ignore" });
		assert.equal(run.status, 0);
		return readFileSync(where.ready, "utf8");
	};
	assert.equal(ranBy(["--test"], "1/2"), "ace");
	assert.equal(ranBy(["--test"], "2/2"), "bd");
	assert.equal(ranBy([runTests], "2/2"), "abcde");
	const swipes = fixture(
		where,
		"swipes",
		`const { test: shared } = await import(${JSON.stringify(shareModule)});
const { appendFileSync } = await import("node:fs");
shared("types", { skip: false }, () => appendFileSync(process.env.READY_FILE, "types"));
shared("swipes", { skip: false }, () => appendFileSync(process.env.READY_FILE, "swipes"));
shared("opens", { skip: false }, () => appendFileSync(process.env.READY_FILE, "opens"));
shared("turns the wheel", { skip: false }, () => appendFileSync(process.env.READY_FILE, "wheel"));`,
	);
	const onMac = (share: string): string => {
		writeFileSync(where.ready, "");
		assert.equal(spawnSync(process.execPath, ["--test", swipes], { env: { ...environment(where), FATHOM_WINDOW_SHARE: `${whatOnlyAMacShows}${share}` }, stdio: "ignore" }).status, 0);
		return readFileSync(where.ready, "utf8");
	};
	assert.deepEqual([onMac("1/2"), onMac("2/2"), onMac("1/1")], ["swipes", "wheel", "swipeswheel"]);
});

function withoutChrome(where: Machine): string {
	const noChrome = path.join(where.fixtures, "no-chrome.mjs");
	writeFileSync(
		noChrome,
		`import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.existsSync;
fs.existsSync = (file) => !/google.chrome/i.test(String(file)) && real(file);
syncBuiltinESMExports();
`,
	);
	return noChrome;
}

test("with more than two idle processors each window check is in one of the processes side by side, and none is left out", (t) => {
	for (const file of windowChecks) {
		for (const whole of ["1/1", "2/2", `${whatOnlyAMacShows}1/2`]) {
			assert.deepEqual(sharesSideBySide(file, 2, whole), [whole], "a busy or small machine runs one process for each file");
			const shares = sharesSideBySide(file, 2.1, whole);
			assert.ok(shares.length > 1, file);
			assert.ok(shares.every((share) => share.startsWith(whatOnlyAMacShows) === whole.startsWith(whatOnlyAMacShows)));
			assert.deepEqual(timesDealt(shares), timesDealt([whole]), whole);
		}
	}
	assert.deepEqual(sharesSideBySide("checks/scratch.test.ts", 8), ["1/1"]);

	const where = machine(t);
	const quick = { ...environment(where), NODE_OPTIONS: `--import=${withoutChrome(where)}`, FATHOM_REQUIRE_BROWSER: "" };
	const checksRunBy = (command: string[], share = "", files: readonly string[] = []): string[] => {
		const { stdout } = spawnSync(process.execPath, [...command, "--test-reporter=tap", ...files], { cwd: repositoryRoot, env: { ...quick, FATHOM_WINDOW_SHARE: share }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
		return [...stdout.matchAll(/^ok \d+ - (.+?) # SKIP/gm)].map(([, check = ""]) => check).sort();
	};
	const inParts = (names: readonly string[]): string[] => names.flatMap((name) => checksRunBy([runTests, "--part", name])).sort();
	const all = checksRunBy(["--test"], "1/1", windowChecks);
	assert.ok(all.length > 100, "the window checks are found");
	assert.deepEqual(checksRunBy([runTests], "", windowChecks), all);
	assert.deepEqual(checksRunBy([runTests, "--test-isolation=none"], "", windowChecks), all);
	assert.deepEqual(inParts(partsOnLinux), checksRunBy(["--test"], "1/1", ["checks/window-redraw.test.ts"]));
	const inRest = checksRunBy(["--test"], partCalled(rest, repositoryRoot).shareOf("checks/window-redraw.test.ts"), ["checks/window-redraw.test.ts"]);
	assert.ok(inRest.length > 0);
	const onEveryMac = [...inParts(windowPartsOnAMac), ...inRest].sort();
	assert.deepEqual(onEveryMac, checksRunBy(["--test"], `${whatOnlyAMacShows}1/1`, windowChecks));
	assert.deepEqual([...onEveryMac, ...inParts(othersOnMainsMacs)].sort(), all, "a run on main has each window check on a Mac, once");
});

test("a part whose machine has no Chrome fails when CI requires one, and only skips its window checks on a computer of your own", async (t) => {
	const where = machine(t);
	const noChrome = withoutChrome(where);
	const status = async (required: string, wanted: string[]): Promise<number | null> => {
		const run = spawn(process.execPath, [runTests, ...wanted], {
			cwd: repositoryRoot,
			env: { ...environment(where), NODE_OPTIONS: `--import=${noChrome}`, FATHOM_REQUIRE_BROWSER: required },
			stdio: "ignore",
		});
		await once(run, "close");
		return run.exitCode;
	};
	const opensAWindow = [...partCalled(rest, repositoryRoot).files.filter((file) => !windowChecks.includes(file)), ...startsPrograms].filter((file) => /^import .+ from ".*window-browser\/browser\.ts";$/m.test(readFileSync(path.join(repositoryRoot, file), "utf8")));
	assert.deepEqual(opensAWindow, ["checks/window-browser.test.ts"]);
	assert.ok(!startsPrograms.some((file) => opensAWindow.includes(file)), "no Chrome has to answer in time beside the speech helper's compiler");
	for (const wanted of [...parts.filter((part) => part !== programs && part !== rest).map((part) => ["--part", part]), opensAWindow]) {
		assert.deepEqual(await Promise.all([status("1", wanted), status("", wanted)]), [1, 0], wanted.join(" "));
	}
});

test("CI runs every part, the ones that need a Mac on a Mac", () => {
	const workflow = readFileSync(path.join(repositoryRoot, ".github", "workflows", "ci.yml"), "utf8");
	const jobs = new Map(workflow.split(/^ {2}(?=[a-z-]+:$)/m).map((job) => [job.slice(0, job.indexOf(":")), job]));
	const windows = jobs.get("desktop-windows") ?? "";
	const [, onMain = "", onAPullRequest = ""] = /^ {8}include: .+ && '(.+)' \|\| '(.+)'\) \}\}$/m.exec(windows) ?? [];
	const partsIn = (list: string): string[] => (JSON.parse(list) as { part: string }[]).map(({ part }) => part);
	assert.deepEqual([partsIn(onMain), partsIn(onAPullRequest)], [[...partsOnLinux, ...othersOnMainsMacs], partsOnLinux]);
	assert.deepEqual(/^ {8}part: \[(.+)\]$/m.exec(jobs.get("desktop-parts") ?? "")?.[1]?.split(", "), partsOnAMac);
	for (const job of [windows, jobs.get("desktop-parts") ?? ""]) {
		assert.match(job, /^ {6}- run: node checks\/run-tests\.ts --part \$\{\{ matrix\.part \}\}$/m);
	}
});

test("a run of a part that does not exist fails instead of running nothing", (t) => {
	const where = machine(t);
	const refused = spawnSync(process.execPath, [runTests, "--part", "nothing"], { cwd: repositoryRoot, env: environment(where), encoding: "utf8" });
	assert.notEqual(refused.status, 0);
	assert.match(refused.stderr, /There is no part "nothing"/);
});
