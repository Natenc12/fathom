import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appFolder } from "../install.ts";

const marker = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
const knownVersion = 1;
const off = "0".charCodeAt(0);
const on = "1".charCodeAt(0);

export const developerSwitches = { runAsNode: 0, nodeOptions: 2, nodeInspect: 3 } as const;

export function electronFramework(app: string): string {
	return path.join(app, "Contents", "Frameworks", "Electron Framework.framework", "Versions", "A", "Electron Framework");
}

function switchBoards(program: Buffer): Buffer[] {
	const boards: Buffer[] = [];
	for (let at = program.indexOf(marker); at >= 0; at = program.indexOf(marker, at + 1)) {
		const start = at + marker.length;
		const [version, length = 0] = program.subarray(start, start + 2);
		if (version !== knownVersion || length <= developerSwitches.nodeInspect) {
			throw new Error("This Electron keeps its developer switches in a way this build does not know.");
		}
		boards.push(program.subarray(start + 2, start + 2 + length));
	}
	if (boards.length === 0) {
		throw new Error("This Electron has no developer switches where this build looks for them.");
	}
	return boards;
}

export function developerSwitchesOn(program: Buffer): string[] {
	const boards = switchBoards(program);
	return Object.entries(developerSwitches)
		.filter(([, position]) => boards.some((board) => board[position] !== off))
		.map(([name]) => name);
}

export function wrongModes(file: string): { file: string; fitting: number }[] {
	const found = lstatSync(file);
	if (found.isSymbolicLink()) {
		return [];
	}
	const mode = found.mode & 0o777;
	const fitting = found.isDirectory() || (mode & 0o100) !== 0 ? 0o755 : 0o644;
	const inside = found.isDirectory() ? readdirSync(file).flatMap((name) => wrongModes(path.join(file, name))) : [];
	return mode === fitting ? inside : [...inside, { file, fitting }];
}

export function openToEveryoneButChangedByNone(app: string): void {
	for (const { file, fitting } of wrongModes(app)) {
		chmodSync(file, fitting);
	}
}

export function turnOffDeveloperSwitches(file: string): void {
	const program = readFileSync(file);
	for (const board of switchBoards(program)) {
		for (const [name, position] of Object.entries(developerSwitches)) {
			if (board[position] !== on && board[position] !== off) {
				throw new Error(`This Electron no longer has the ${name} switch.`);
			}
			board[position] = off;
		}
	}
	writeFileSync(file, program);
}

export function sign(app: string): void {
	execFileSync("/usr/bin/xattr", ["-cr", app], { stdio: "inherit" });
	execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
	checkSignature(app);
}

export function checkSignature(app: string): void {
	execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
}

const trialCode = `
const { app } = require("electron");
const { writeFileSync } = require("node:fs");
writeFileSync(process.env.FATHOM_TRIAL_RESULT, String(process.type));
app.dock?.hide();
app.whenReady().then(() => { writeFileSync(process.env.FATHOM_TRIAL_RESULT, "ready"); app.exit(0); });
`;

const asPlainNode = `require("node:fs").writeFileSync(process.env.FATHOM_TRIAL_RESULT, "ran other code")`;

export function trialStart(app: string, executable: string, folder: string, environment: Readonly<Record<string, string>> = {}): string {
	const copy = path.join(folder, "Trial.app");
	const result = path.join(folder, "result.txt");
	rmSync(copy, { recursive: true, force: true });
	rmSync(result, { force: true });
	cpSync(app, copy, { recursive: true, verbatimSymlinks: true });
	const code = path.join(copy, "Contents", "Resources", appFolder);
	rmSync(code, { recursive: true, force: true });
	mkdirSync(code);
	writeFileSync(path.join(code, "package.json"), JSON.stringify({ name: "trial", main: "main.js" }));
	writeFileSync(path.join(code, "main.js"), trialCode);
	execFileSync(path.join(copy, "Contents", "MacOS", executable), [`--user-data-dir=${path.join(folder, "settings")}`, "-e", asPlainNode], {
		env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: folder, TMPDIR: folder, ...environment, FATHOM_TRIAL_RESULT: result },
		stdio: "ignore",
		timeout: 60_000,
		killSignal: "SIGKILL",
	});
	return existsSync(result) ? readFileSync(result, "utf8") : "nothing";
}
