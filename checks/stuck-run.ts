import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const lookingMs = 15_000;
const mostNodesSampled = 4;
const mostSampleLines = 80;
const shownOfEachEnd = 160;

const bothEnds = (line: string): string => (line.length <= 2 * shownOfEachEnd ? line : `${line.slice(0, shownOfEachEnd)} … ${line.slice(-shownOfEachEnd)}`);

interface Running {
	pid: number;
	parent: number;
	group: number;
	line: string;
}

interface Left {
	started: Running[];
	said: string;
}

function outputOf(command: string, args: string[]): Promise<string> {
	const asked = new Promise<string>((done, fail) => {
		execFile(command, args, { timeout: lookingMs, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
			if (error === null) {
				done(stdout);
			} else {
				fail(new Error(error.message));
			}
		});
	});
	const givenUp = sleep(lookingMs + 1000).then((): never => {
		throw new Error(`${command} did not end`);
	});
	return Promise.race([asked, givenUp]);
}

const orWhy = (asked: Promise<string>): Promise<string> => asked.catch((error: unknown) => `could not look: ${String(error)}`);

function startedBy(pid: number, all: readonly Running[]): Running[] {
	return all.filter(({ parent }) => parent === pid).flatMap((each) => [each, ...startedBy(each.pid, all)]);
}

export async function whatIsLeftOf(runner: number): Promise<Left> {
	let listed: string;
	try {
		listed = await outputOf("ps", ["-axww", "-o", "pid=,ppid=,pgid=,stat=,etime=,command="]);
	} catch (error) {
		return { started: [], said: `the tests' own process ${String(runner)}, and no list of the others: ${String(error)}` };
	}
	const all = listed.split("\n").flatMap((line) => {
		const [, pid, parent, group] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s/.exec(line) ?? [];
		return pid === undefined ? [] : [{ pid: Number(pid), parent: Number(parent), group: Number(group), line: bothEnds(line.trim()) }];
	});
	const own = all.find((each) => each.pid === runner);
	const started = [...(own === undefined ? [] : [own]), ...startedBy(runner, all)];
	const beside = all.filter((each) => each.group === own?.group && each.pid !== process.pid && each.parent !== process.pid && !started.includes(each));
	const lines = (some: readonly Running[]): string => some.map(({ line }) => line).join("\n");
	return { started, said: `${lines(started)}${beside.length === 0 ? "" : `\nIn the same group, so perhaps left by a test that ended:\n${lines(beside)}`}` };
}

export async function whereNodeIsStuck(started: readonly Running[], folder: string): Promise<string> {
	if (process.platform !== "darwin") {
		return "";
	}
	const [runner, ...others] = started.filter(({ line }) => /\bnode\b/.test(line));
	const nodes = runner === undefined ? [] : [runner, ...others.slice(-mostNodesSampled)];
	const sampled = async ({ pid }: Running): Promise<string> => {
		const file = path.join(folder, `sample-${String(pid)}.txt`);
		await outputOf("sudo", ["-n", "sample", String(pid), "1", "-file", file]);
		return readFileSync(file, "utf8").split("\n").slice(0, mostSampleLines).join("\n");
	};
	const samples = await Promise.all(nodes.map(async (each) => `Where process ${String(each.pid)} is:\n${await orWhy(sampled(each))}`));
	return samples.join("\n\n");
}

export function killOutright(pid: number): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch {
		return;
	}
}
