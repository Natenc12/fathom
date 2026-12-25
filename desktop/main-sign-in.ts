import { spawn, type ChildProcess } from "node:child_process";
import { endGroup } from "./main-process-group.ts";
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
	readonly timer: ReturnType<typeof setTimeout>;
}

interface Running {
	readonly ended: Promise<SignInEnd>;
	readonly finish: (end: SignInEnd) => void;
}

export class ClaudeSignIn {
	readonly #how: SignInCommand;
	readonly #limit: number;
	#attempt: Attempt | undefined;
	#running: Running | undefined;
	#stopping: Promise<void> | undefined;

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
		const running = { ended, finish };
		this.#running = running;
		if (this.#stopping === undefined) {
			this.#launch();
		} else {
			void this.#stopping.then(() => {
				if (this.#running === running) {
					this.#launch();
				}
			});
		}
		return ended;
	}

	async again(): Promise<void> {
		const running = this.#running;
		if (running === undefined || this.#attempt === undefined) {
			return this.#stopping;
		}
		await this.#kill();
		if (this.#running === running) {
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
			timer: this.#timer(),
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
				clearTimeout(attempt.timer);
				this.#attempt = undefined;
				this.#settle(code === 0 ? "signed-in" : "not-finished");
			}
		});
	}

	#end(end: SignInEnd): Promise<void> {
		this.#settle(end);
		return this.#kill();
	}

	#settle(end: SignInEnd): void {
		const running = this.#running;
		if (running === undefined) {
			return;
		}
		this.#running = undefined;
		running.finish(end);
	}

	#kill(): Promise<void> {
		const attempt = this.#attempt;
		if (attempt === undefined) {
			return this.#stopping ?? Promise.resolve();
		}
		clearTimeout(attempt.timer);
		this.#attempt = undefined;
		this.#stopping = Promise.all([endGroup(attempt.child, graceBeforeKill), attempt.ended]).then(() => {
			this.#stopping = undefined;
		});
		return this.#stopping;
	}
}
