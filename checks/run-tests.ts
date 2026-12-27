import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, constants, cpus, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { everyTestFile, partCalled, sharesSideBySide, windowChecks } from "./parts.ts";
import { killOutright, whatIsLeftOf, whereNodeIsStuck } from "./stuck-run.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const runsFolder = path.join(tmpdir(), `test-runs-${String(process.getuid?.() ?? "user")}`);

const runName = /-(\d+)-(\d+)$/;

const nameShortEnoughForChromesSocketOnLinux = 6;

const longestRun = 12 * 60 * 60 * 1000;

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
}

function isOver(run: string): boolean {
	const [, pid, started] = runName.exec(run) ?? [];
	if (pid === undefined || started === undefined) {
		return false;
	}
	return (
		Number(pid) === process.pid ||
		!isAlive(Number(pid)) ||
		Date.now() - Number(started) > longestRun
	);
}

function removeFolder(folder: string): void {
	rmSync(folder, { recursive: true, force: true });
}

function removeEndedRuns(): void {
	for (const run of readdirSync(runsFolder).filter(isOver)) {
		removeFolder(path.join(runsFolder, run));
	}
}

function startRun(): string {
	mkdirSync(runsFolder, { recursive: true });
	removeEndedRuns();
	const project = path.basename(repositoryRoot).replace(/[^A-Za-z0-9_.]+/g, "_").slice(0, nameShortEnoughForChromesSocketOnLinux);
	const folder = path.join(runsFolder, `${project}-${String(process.pid)}-${String(Date.now())}`);
	mkdirSync(folder);
	return folder;
}

const [option, name = "", ...others] = process.argv.slice(2);

const part = option === "--part" ? partCalled(name, repositoryRoot) : undefined;

async function idleProcessors(): Promise<number> {
	const spent = (): { idle: number; all: number } => {
		const times = cpus().map((each) => each.times);
		const idle = times.reduce((sum, each) => sum + each.idle, 0);
		return { idle, all: times.reduce((sum, { user, nice, sys, irq }) => sum + user + nice + sys + irq, idle) };
	};
	const before = spent();
	await sleep(1000);
	const after = spent();
	return (availableParallelism() * (after.idle - before.idle)) / Math.max(1, after.all - before.all);
}

const named = part === undefined ? process.argv.slice(2) : [...others, ...part.files];

const asked = named.length === 0 ? everyTestFile(repositoryRoot) : named;

const askedFrom = named.length === 0 ? repositoryRoot : process.cwd();

const inRepository = (file: string): string => path.relative(repositoryRoot, path.resolve(askedFrom, file));

const eachFileInItsOwnProcess = !asked.some((each) => each.includes("test-isolation"));

const hasWindowChecks = eachFileInItsOwnProcess && asked.some((file) => windowChecks.includes(inRepository(file)));

const processors = part === undefined && hasWindowChecks ? await idleProcessors() : availableParallelism();

const runFolder = startRun();

const files = asked.flatMap((file) => {
	const real = path.resolve(askedFrom, file);
	const share = part?.shareOf(inRepository(file)) ?? "1/1";
	const shares = eachFileInItsOwnProcess ? sharesSideBySide(inRepository(file), processors, share) : [share];
	if (shares.every((each) => each === "1/1")) {
		return [file];
	}
	return shares.map((share, before) => {
		const shareOfIt = path.join(runFolder, `${path.basename(file, ".test.ts")}-${String(before + 1)}.test.mjs`);
		writeFileSync(shareOfIt, `process.env.FATHOM_WINDOW_SHARE = ${JSON.stringify(share)};\nprocess.argv[1] = ${JSON.stringify(real)};\nawait import(${JSON.stringify(pathToFileURL(real).href)});\n`);
		return shareOfIt;
	});
});

const sharedOut = asked.filter((file) => !files.includes(file)).length;

const atOnce = sharedOut === 0 ? [] : [`--test-concurrency=${String(part === undefined ? availableParallelism() - 1 + sharedOut : availableParallelism())}`];

const limitSeconds = Number(process.env["FATHOM_TEST_LIMIT_SECONDS"] ?? 0);

const reporters = limitSeconds === 0 || asked.some((each) => each.startsWith("--test-reporter")) ? [] : ["spec", pathToFileURL(path.join(import.meta.dirname, "unfinished-tests.ts")).href].flatMap((each) => [`--test-reporter=${each}`, "--test-reporter-destination=stdout"]);

const tests = spawn(process.execPath, ["--test", ...reporters, ...atOnce, ...files], {
	cwd: askedFrom,
	stdio: "inherit",
	env: { ...process.env, TMPDIR: runFolder, TMP: runFolder, TEMP: runFolder, FATHOM_WINDOW_SHARE: "1/1" },
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
	process.on(signal, () => {
		tests.kill(signal);
	});
}

const endingMs = 10_000;

let closed = false;

let ranOut = false;

async function endAStuckRun(runner: number): Promise<void> {
	ranOut = true;
	console.error(`\nThe tests had not ended after ${String(limitSeconds)} seconds, so they are ended here. Still running:`);
	const { started, said } = await whatIsLeftOf(runner);
	console.error(said);
	console.error(await whereNodeIsStuck(started, runFolder));
	tests.kill("SIGTERM");
	const giveUpAt = Date.now() + endingMs;
	while (!closed && Date.now() < giveUpAt) {
		await sleep(50);
	}
	for (const pid of [...started.map((each) => each.pid), ...(closed ? [] : [runner])]) {
		killOutright(pid);
	}
	await sleep(500);
	try {
		removeFolder(runFolder);
	} finally {
		process.exit(1);
	}
}

const { pid } = tests;

const limit = limitSeconds === 0 || pid === undefined ? undefined : setTimeout(() => void endAStuckRun(pid), limitSeconds * 1000);

tests.on("error", (error) => {
	clearTimeout(limit);
	removeFolder(runFolder);
	console.error(error);
	process.exitCode = 1;
});

tests.on("close", (code, signal) => {
	closed = true;
	if (ranOut) {
		return;
	}
	clearTimeout(limit);
	removeFolder(runFolder);
	process.exitCode = code ?? 128 + (signal === null ? 0 : constants.signals[signal]);
});
