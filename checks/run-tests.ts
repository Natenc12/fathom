import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import path from "node:path";
import { partCalled } from "./parts.ts";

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

const asked = part === undefined ? process.argv.slice(2) : [...others, ...part.files];

const runFolder = startRun();

const tests = spawn(process.execPath, ["--test", ...asked], {
	stdio: "inherit",
	env: { ...process.env, TMPDIR: runFolder, TMP: runFolder, TEMP: runFolder, ...(part?.share === undefined ? {} : { FATHOM_WINDOW_SHARE: part.share }) },
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
	process.on(signal, () => {
		tests.kill(signal);
	});
}

tests.on("error", (error) => {
	removeFolder(runFolder);
	console.error(error);
	process.exitCode = 1;
});

tests.on("close", (code, signal) => {
	removeFolder(runFolder);
	process.exitCode = code ?? 128 + (signal === null ? 0 : constants.signals[signal]);
});
