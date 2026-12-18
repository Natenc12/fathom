import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Heard } from "./preload-bridge.ts";

export interface ListenerCommand {
	command: string;
	args: string[];
}

export const listenerFile = "fathom-listen";
export const speechFolder = "speech";

export type ListenerSource =
	| { kind: "built"; file: string }
	| { kind: "source"; swift: string; plist: string; into: string };

export function compileArguments(swift: string, plist: string, out: string): string[] {
	return ["-O", "-o", out, swift, "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", plist];
}

export function compileListener(swift: string, plist: string, out: string): Promise<string | undefined> {
	mkdirSync(path.dirname(out), { recursive: true });
	return new Promise((resolve) => {
		execFile("xcrun", ["swiftc", ...compileArguments(swift, plist, out)], { encoding: "utf8", timeout: 300_000 }, (error, _out, stderr) => {
			resolve(error === null ? undefined : `The speech helper did not compile. ${stderr.trim().split("\n").at(-1) ?? ""}`.trim());
		});
	});
}

function isFresh(out: string, swift: string, plist: string): boolean {
	return existsSync(out) && statSync(out).mtimeMs >= Math.max(statSync(swift).mtimeMs, statSync(plist).mtimeMs);
}

export async function listenerCommand(source: ListenerSource): Promise<ListenerCommand | undefined> {
	if (source.kind === "built") {
		return existsSync(source.file) ? { command: source.file, args: [] } : undefined;
	}
	if (!isFresh(source.into, source.swift, source.plist) && (await compileListener(source.swift, source.plist, source.into)) !== undefined) {
		return undefined;
	}
	return { command: source.into, args: [] };
}

export const listenerFailed = "Voice input stopped unexpectedly. Try again, or type your question.";
export const listenerMissing = "Voice input is not part of this copy of the app. Type your question instead.";

const graceBeforeKill = 3000;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function heardFrom(line: string): Heard | undefined {
	let found: unknown;
	try {
		found = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (!isRecord(found)) {
		return undefined;
	}
	switch (found["event"]) {
		case "listening":
			return { heard: "listening" };
		case "level":
			return typeof found["level"] === "number" ? { heard: "level", level: Math.min(1, Math.max(0, found["level"])) } : undefined;
		case "text":
			return typeof found["text"] === "string" ? { heard: "text", text: found["text"], final: found["final"] === true } : undefined;
		case "unavailable":
			return typeof found["message"] === "string" ? { heard: "unavailable", message: found["message"] } : undefined;
		case "stopped":
			return { heard: "stopped" };
		default:
			return undefined;
	}
}

interface Session {
	readonly child: ChildProcessByStdio<Writable, Readable, null>;
	readonly ended: Promise<void>;
	stopping: boolean;
}

export class Listening {
	readonly #how: () => Promise<ListenerCommand | undefined>;
	readonly #send: (heard: Heard) => void;
	#session: Session | undefined;
	#wanted = 0;

	constructor(how: () => Promise<ListenerCommand | undefined>, send: (heard: Heard) => void) {
		this.#how = how;
		this.#send = send;
	}

	async start(): Promise<void> {
		const mine = ++this.#wanted;
		await this.#end();
		const how = await this.#how();
		if (this.#wanted !== mine) {
			return;
		}
		if (how === undefined) {
			this.#send({ heard: "unavailable", message: listenerMissing });
			return;
		}
		const child = spawn(how.command, how.args, { stdio: ["pipe", "pipe", "ignore"] });
		let told = false;
		const tell = (heard: Heard): void => {
			if (session.stopping && heard.heard !== "text") {
				return;
			}
			if (heard.heard === "unavailable" || heard.heard === "stopped") {
				told = true;
			}
			this.#send(heard);
		};
		const session: Session = {
			child,
			stopping: false,
			ended: new Promise<void>((resolve) => {
				child.once("error", () => {
					tell({ heard: "unavailable", message: listenerMissing });
					resolve();
				});
				child.once("close", () => {
					if (!told && !session.stopping) {
						tell({ heard: "unavailable", message: listenerFailed });
					}
					if (this.#session === session) {
						this.#session = undefined;
					}
					resolve();
				});
			}),
		};
		createInterface({ input: child.stdout }).on("line", (line) => {
			const heard = heardFrom(line);
			if (heard !== undefined) {
				tell(heard);
			}
		});
		child.stdin.on("error", () => undefined);
		this.#session = session;
	}

	async stop(): Promise<void> {
		this.#wanted++;
		await this.#end();
	}

	async #end(): Promise<void> {
		const session = this.#session;
		if (session === undefined) {
			return;
		}
		if (!session.stopping) {
			session.stopping = true;
			session.child.stdin.end("stop\n");
			const timer = setTimeout(() => {
				session.child.kill("SIGTERM");
			}, graceBeforeKill);
			const kill = setTimeout(() => {
				session.child.kill("SIGKILL");
			}, graceBeforeKill * 2);
			void session.ended.then(() => {
				clearTimeout(timer);
				clearTimeout(kill);
			});
		}
		await session.ended;
	}
}
