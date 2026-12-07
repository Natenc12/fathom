import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { ClassesView } from "./preload-bridge.ts";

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

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedReply(line: string): { id: unknown; reply: Reply } | undefined {
	let found: unknown;
	try {
		found = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (!isRecord(found) || found["type"] !== "reply" || typeof found["ok"] !== "boolean") {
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

function classNames(result: unknown): string[] | undefined {
	if (!isRecord(result) || !Array.isArray(result["classes"])) {
		return undefined;
	}
	const classes: unknown[] = result["classes"];
	const names = classes.map((each) => (isRecord(each) ? each["name"] : undefined));
	return names.every((name) => typeof name === "string") ? names : undefined;
}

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
		return { shown: "classes", names: [] };
	}
	const names = reply.ok ? classNames(reply.result) : undefined;
	if (names !== undefined) {
		return { shown: "classes", names };
	}
	return {
		shown: "problem",
		message:
			reply.error ??
			"Something went wrong in the tutor and your classes could not be listed. Quit the app and open it again.",
	};
}

export interface HelperCommand {
	command: string;
	args: string[];
	cwd: string;
	env: Record<string, string>;
}

export const helperModule = "gct.library.helper";
export const bundledPython = ["python", "bin", "python3"] as const;
export const bundledModels = "models";

export interface Install {
	packaged: boolean;
	resources: string;
	repositoryRoot: string;
	home: string;
}

export function helperCommand(install: Install): HelperCommand {
	if (!install.packaged) {
		return {
			command: "uv",
			args: ["run", "--project", install.repositoryRoot, "python", "-m", helperModule],
			cwd: install.repositoryRoot,
			env: {},
		};
	}
	return {
		command: path.join(install.resources, ...bundledPython),
		args: ["-I", "-B", "-m", helperModule],
		cwd: install.home,
		env: { GCT_MODEL_DIR: path.join(install.resources, bundledModels) },
	};
}

export class Helper {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #pending = new Map<number, (outcome: Outcome) => void>();
	readonly #exited: Promise<void>;
	#nextId = 1;
	#answered = false;
	#stopping = false;
	#stoppedBecause: string | undefined;

	constructor(how: HelperCommand, onStopped: (message: string) => void) {
		this.#child = spawn(how.command, how.args, {
			cwd: how.cwd,
			env: { ...process.env, ...how.env },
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
				if (!this.#stopping) {
					onStopped(message);
				}
				resolve();
			};
			this.#child.on("error", ended);
			this.#child.on("exit", ended);
		});
	}

	request(fields: Record<string, unknown>): Promise<Outcome> {
		if (this.#stoppedBecause !== undefined) {
			return Promise.resolve({ stopped: this.#stoppedBecause });
		}
		const id = this.#nextId++;
		return new Promise((resolve) => {
			this.#pending.set(id, resolve);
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
		const parsed = parsedReply(line);
		if (parsed === undefined || typeof parsed.id !== "number") {
			return;
		}
		this.#answered = true;
		const settle = this.#pending.get(parsed.id);
		this.#pending.delete(parsed.id);
		settle?.({ reply: parsed.reply });
	}
}
