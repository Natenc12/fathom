import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type {
	AddClassView,
	ClassesView,
	ImportStep,
	ImportView,
	ShownClass,
	ShownFile,
} from "./preload-bridge.ts";

export const couldNotStart =
	"The tutor could not start properly. Quit the app and open it again.";
export const stoppedWorking =
	"The tutor lost touch with your library. Quit the app and open it again.";

const graceBeforeTerm = 3000;
const graceBeforeKill = 2000;

interface Reply {
	ok: boolean;
	result: unknown;
	error: string | null;
}

type Outcome = { reply: Reply } | { stopped: string };

type Line =
	| { id: unknown; reply: Reply }
	| { id: unknown; progress: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedLine(line: string): Line | undefined {
	let found: unknown;
	try {
		found = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (!isRecord(found)) {
		return undefined;
	}
	if (found["type"] === "progress") {
		return { id: found["id"], progress: found };
	}
	if (found["type"] !== "reply" || typeof found["ok"] !== "boolean") {
		return undefined;
	}
	const error = found["error"];
	return {
		id: found["id"],
		reply: {
			ok: found["ok"],
			result: found["result"],
			error: typeof error === "string" ? error : null,
		},
	};
}

function shownFile(found: unknown): ShownFile | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { filename, length } = found;
	return typeof filename === "string" && typeof length === "string"
		? { filename, length }
		: undefined;
}

function shownClass(found: unknown): ShownClass | undefined {
	if (!isRecord(found) || typeof found["name"] !== "string" || !Array.isArray(found["files"])) {
		return undefined;
	}
	const listed: unknown[] = found["files"];
	const files = listed.map(shownFile);
	return files.every((file) => file !== undefined)
		? { name: found["name"], files }
		: undefined;
}

function shownClasses(result: unknown): ShownClass[] | undefined {
	if (!isRecord(result) || !Array.isArray(result["classes"])) {
		return undefined;
	}
	const listed: unknown[] = result["classes"];
	const classes = listed.map(shownClass);
	return classes.every((each) => each !== undefined) ? classes : undefined;
}

const unfinished =
	"Something went wrong in the tutor and this request was not finished. Try again, and if it keeps happening, quit and open the app again.";

export function isNewUserWithNoLibrary(): boolean {
	const chosen = process.env["GCT_LIBRARY"]?.trim() ?? "";
	return chosen === "" && !existsSync(path.join(homedir(), "tutor.sqlite3"));
}

export function classesView(outcome: Outcome): ClassesView {
	if ("stopped" in outcome) {
		return { shown: "stopped", message: outcome.stopped };
	}
	const { reply } = outcome;
	if (!reply.ok && isNewUserWithNoLibrary()) {
		return { shown: "classes", classes: [] };
	}
	const classes = reply.ok ? shownClasses(reply.result) : undefined;
	if (classes !== undefined) {
		return { shown: "classes", classes };
	}
	return {
		shown: "problem",
		message:
			reply.error ??
			"Something went wrong in the tutor and your classes could not be listed. Quit the app and open it again.",
	};
}

export function addClassView(outcome: Outcome, listed: Outcome): AddClassView {
	if ("stopped" in outcome) {
		return { shown: "stopped", message: outcome.stopped };
	}
	const { reply } = outcome;
	const made = isRecord(reply.result) ? reply.result["class"] : undefined;
	if (reply.ok && typeof made === "string") {
		return { shown: "made", name: made, classes: classesView(listed) };
	}
	return { shown: "problem", message: reply.error ?? unfinished };
}

export function importView(outcome: Outcome): ImportView {
	if ("stopped" in outcome) {
		return { shown: "stopped", message: outcome.stopped };
	}
	const { reply } = outcome;
	if (isRecord(reply.result) && Array.isArray(reply.result["files"])) {
		return { shown: "done" };
	}
	return { shown: "problem", message: reply.error ?? unfinished };
}

export function importStep(progress: Record<string, unknown>): ImportStep | undefined {
	const { step, file } = progress;
	if (typeof file !== "string") {
		return undefined;
	}
	if (step === "started") {
		return { step, file };
	}
	if (step === "read") {
		const { unit, number, of } = progress;
		return typeof unit === "string" && typeof number === "number" && typeof of === "number"
			? { step, file, unit, number, of }
			: undefined;
	}
	if (step === "finished") {
		const { message, length } = progress;
		return typeof message === "string" && (typeof length === "string" || length === null)
			? { step, file, message, length }
			: undefined;
	}
	return undefined;
}

export interface HelperCommand {
	command: string;
	args: string[];
	cwd: string;
}

export class Helper {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #pending = new Map<number, (outcome: Outcome) => void>();
	readonly #progress = new Map<number, (progress: Record<string, unknown>) => void>();
	readonly #exited: Promise<void>;
	#nextId = 1;
	#answered = false;
	#stopping = false;
	#stoppedBecause: string | undefined;

	constructor(how: HelperCommand, onStopped: (message: string) => void) {
		this.#child = spawn(how.command, how.args, {
			cwd: how.cwd,
			env: process.env,
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#child.stderr.pipe(process.stderr);
		this.#child.stdin.on("error", () => undefined);
		createInterface({ input: this.#child.stdout }).on("line", (line) => {
			this.#received(line);
		});
		this.#exited = new Promise((resolve) => {
			const ended = (): void => {
				if (this.#stoppedBecause !== undefined) {
					return;
				}
				const message = this.#answered ? stoppedWorking : couldNotStart;
				this.#stoppedBecause = message;
				for (const settle of this.#pending.values()) {
					settle({ stopped: message });
				}
				this.#pending.clear();
				this.#progress.clear();
				if (!this.#stopping) {
					onStopped(message);
				}
				resolve();
			};
			this.#child.on("error", ended);
			this.#child.on("exit", ended);
		});
	}

	request(
		fields: Record<string, unknown>,
		onProgress?: (progress: Record<string, unknown>) => void,
	): Promise<Outcome> {
		if (this.#stoppedBecause !== undefined) {
			return Promise.resolve({ stopped: this.#stoppedBecause });
		}
		const id = this.#nextId++;
		return new Promise((resolve) => {
			this.#pending.set(id, resolve);
			if (onProgress !== undefined) {
				this.#progress.set(id, onProgress);
			}
			this.#child.stdin.write(`${JSON.stringify({ ...fields, id })}\n`);
		});
	}

	async stop(): Promise<void> {
		this.#stopping = true;
		if (this.#stoppedBecause === undefined) {
			this.#child.stdin.end();
			if (!(await this.#exitsWithin(graceBeforeTerm))) {
				this.#child.kill("SIGTERM");
				if (!(await this.#exitsWithin(graceBeforeKill))) {
					this.#child.kill("SIGKILL");
				}
			}
		}
		await this.#exited;
	}

	#exitsWithin(milliseconds: number): Promise<boolean> {
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				resolve(false);
			}, milliseconds);
			void this.#exited.then(() => {
				clearTimeout(timer);
				resolve(true);
			});
		});
	}

	#received(line: string): void {
		const parsed = parsedLine(line);
		if (parsed === undefined || typeof parsed.id !== "number") {
			return;
		}
		this.#answered = true;
		if ("progress" in parsed) {
			this.#progress.get(parsed.id)?.(parsed.progress);
			return;
		}
		const settle = this.#pending.get(parsed.id);
		this.#pending.delete(parsed.id);
		this.#progress.delete(parsed.id);
		settle?.({ reply: parsed.reply });
	}
}
