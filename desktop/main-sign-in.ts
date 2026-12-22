import { spawn, type ChildProcess } from "node:child_process";
import type { SignInEnd } from "./preload-bridge.ts";

export interface SignInCommand {
	command: string;
	args: string[];
	cwd: string;
	env: Readonly<Record<string, string | undefined>>;
}

export const signInLimit = 10 * 60 * 1000;
const graceBeforeKill = 2000;

interface Attempt {
	readonly child: ChildProcess;
	readonly ended: Promise<number | null>;
	ours: boolean;
}

interface Running {
	readonly ended: Promise<SignInEnd>;
	readonly finish: (end: SignInEnd) => void;
	timer: ReturnType<typeof setTimeout>;
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
	if (child.pid === undefined) {
		return;
	}
	try {
		process.kill(-child.pid, signal);
	} catch {
		return;
	}
}

function groupGone(child: ChildProcess): boolean {
	if (child.pid === undefined) {
		return true;
	}
	try {
		process.kill(-child.pid, 0);
		return false;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "ESRCH";
	}
}

function groupEnds(child: ChildProcess, within: number): Promise<boolean> {
	const giveUp = Date.now() + within;
	return new Promise((resolve) => {
		const check = setInterval(() => {
			const gone = groupGone(child);
			if (gone || Date.now() >= giveUp) {
				clearInterval(check);
				resolve(gone);
			}
		}, 50);
	});
}

export class ClaudeSignIn {
	readonly #how: SignInCommand;
	readonly #limit: number;
	#attempt: Attempt | undefined;
	#running: Running | undefined;

	constructor(how: SignInCommand, limit: number = signInLimit) {
		this.#how = how;
		this.#limit = limit;
	}

	start(): Promise<SignInEnd> {
		if (this.#running !== undefined) {
			return this.#running.ended;
		}
		let finish: (end: SignInEnd) => void = () => undefined;
		const ended = new Promise<SignInEnd>((resolve) => {
			finish = resolve;
		});
		this.#running = { ended, finish, timer: this.#timer() };
		this.#launch();
		return ended;
	}

	async again(): Promise<void> {
		const running = this.#running;
		const attempt = this.#attempt;
		if (running === undefined || attempt === undefined) {
			return;
		}
		attempt.ours = true;
		await this.#kill(attempt);
		if (this.#running === running) {
			clearTimeout(running.timer);
			running.timer = this.#timer();
			this.#launch();
		}
	}

	cancel(): Promise<void> {
		return this.#end("cancelled");
	}

	stop(): Promise<void> {
		return this.#end("cancelled");
	}

	#timer(): ReturnType<typeof setTimeout> {
		return setTimeout(() => {
			void this.#end("not-finished");
		}, this.#limit);
	}

	#launch(): void {
		const how = this.#how;
		const child = spawn(how.command, how.args, { cwd: how.cwd, env: how.env, detached: true, stdio: ["pipe", "ignore", "ignore"] });
		child.stdin.on("error", () => undefined);
		const attempt: Attempt = {
			child,
			ours: false,
			ended: new Promise((resolve) => {
				child.once("error", () => {
					resolve(null);
				});
				child.once("exit", (code) => {
					resolve(code);
				});
			}),
		};
		this.#attempt = attempt;
		void attempt.ended.then((code) => {
			if (this.#attempt === attempt) {
				this.#attempt = undefined;
			}
			if (!attempt.ours) {
				this.#settle(code === 0 ? "signed-in" : "not-finished");
			}
		});
	}

	async #end(end: SignInEnd): Promise<void> {
		const attempt = this.#attempt;
		if (attempt !== undefined) {
			attempt.ours = true;
		}
		this.#settle(end);
		if (attempt !== undefined) {
			await this.#kill(attempt);
		}
	}

	#settle(end: SignInEnd): void {
		const running = this.#running;
		if (running === undefined) {
			return;
		}
		clearTimeout(running.timer);
		this.#running = undefined;
		running.finish(end);
	}

	async #kill(attempt: Attempt): Promise<void> {
		signalGroup(attempt.child, "SIGTERM");
		if (!(await groupEnds(attempt.child, graceBeforeKill))) {
			signalGroup(attempt.child, "SIGKILL");
			await groupEnds(attempt.child, graceBeforeKill);
		}
		await attempt.ended;
	}
}
