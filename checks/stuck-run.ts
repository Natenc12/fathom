import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const lookingMs = 15_000;
const mostNodesSampled = 4;
const mostSampleLines = 80;
const shownOfEachEnd = 160;

const bothEnds = (line: string): string => (line.length <= 2 * shownOfEachEnd ? line : `${line.slice(0, shownOfEachEnd)} … ${line.slice(-shownOfEachEnd)}`);

interface Running {
	pid: number;
	parent: number;
	line: string;
}

function outputOf(command: string, args: string[]): Promise<string> {
	const asked = new Promise<string>((done) => {
		execFile(command, args, { timeout: lookingMs, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
			done(error === null ? stdout : `${command} failed: ${error.message}`);
		});
	});
	return Promise.race([asked, sleep(lookingMs + 1000, `${command} did not end`)]);
}

function startedBy(pid: number, all: readonly Running[]): Running[] {
	return all.filter(({ parent }) => parent === pid).flatMap((each) => [each, ...startedBy(each.pid, all)]);
}

export async function processesUnder(pid: number): Promise<Running[]> {
	const listed = await outputOf("ps", ["-axww", "-o", "pid=,ppid=,stat=,etime=,command="]);
	const all = listed.split("\n").flatMap((line) => {
		const [, own, parent] = /^\s*(\d+)\s+(\d+)\s/.exec(line) ?? [];
		return own === undefined || parent === undefined ? [] : [{ pid: Number(own), parent: Number(parent), line: bothEnds(line.trim()) }];
	});
	return [...all.filter((each) => each.pid === pid), ...startedBy(pid, all)];
}

export async function whereNodeIsStuck(running: readonly Running[]): Promise<string> {
	if (process.platform !== "darwin") {
		return "";
	}
	const nodes = running.filter(({ line }) => /\bnode\b/.test(line)).slice(-mostNodesSampled);
	const samples = await Promise.all(nodes.map(async ({ pid }) => `Where process ${String(pid)} is:\n${(await outputOf("sudo", ["-n", "sample", String(pid), "1", "-file", "/dev/stdout"])).split("\n").slice(0, mostSampleLines).join("\n")}`));
	return samples.join("\n\n");
}

export function killOutright(pid: number): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch {
		return;
	}
}
