import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { scratchFolder } from "../checks/scratch.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const electron: unknown = createRequire(import.meta.url)("electron");
assert.equal(typeof electron, "string", "The electron package did not give the path to Electron.");
const helperModule = "gct.library.helper";
const stoppedMessage = "The tutor lost touch with your library. Quit the app and open it again.";
const couldNotStartMessage = "The tutor could not start properly. Quit the app and open it again.";
const noClassesYet = "You have no classes yet.";
const longestWait = 30_000;
const windowTest = { timeout: 60_000 };

const diesAtStartup = `#!/bin/sh
echo "stand-in helper: stopping before it answers" >&2
exit 1
`;

const ignoresEndOfInputAndTerm = `#!/usr/bin/env node
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
let waiting = "";
process.stdin.on("data", (chunk) => {
	waiting += chunk;
	let end = waiting.indexOf("\\n");
	while (end >= 0) {
		const { id } = JSON.parse(waiting.slice(0, end));
		waiting = waiting.slice(end + 1);
		process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: { classes: [{ name: "Stand-in class", files: [] }] }, error: null, notice: null }) + "\\n");
		end = waiting.indexOf("\\n");
	}
});
`;

function pathWithStandInUv(t: TestContext, script: string): string {
	const folder = scratchFolder(t, "window-stand-in-");
	writeFileSync(path.join(folder, "uv"), script, { mode: 0o755 });
	return `${folder}${path.delimiter}${process.env["PATH"] ?? ""}`;
}

interface Reply {
	result?: { result?: { value?: unknown }; exceptionDetails?: unknown };
}

class MainProcess {
	readonly #socket: WebSocket;
	readonly #waiting = new Map<number, (reply: Reply) => void>();
	readonly #pausedOnce: Promise<void>;
	#nextId = 1;

	private constructor(socket: WebSocket) {
		this.#socket = socket;
		this.#pausedOnce = new Promise((resolve) => {
			socket.addEventListener("message", (event) => {
				const reply = JSON.parse(String(event.data)) as Reply & { id?: number; method?: string };
				if (reply.method === "Debugger.paused") {
					resolve();
				}
				if (reply.id !== undefined) {
					this.#waiting.get(reply.id)?.(reply);
					this.#waiting.delete(reply.id);
				}
			});
		});
	}

	static async startPaused(address: string): Promise<MainProcess> {
		const socket = new WebSocket(address);
		await once(socket, "open");
		const main = new MainProcess(socket);
		await main.#send("Debugger.enable");
		await main.#send("Runtime.runIfWaitingForDebugger");
		await main.#pausedOnce;
		await main.#send("Debugger.disable");
		await main.#send("Runtime.runIfWaitingForDebugger");
		return main;
	}

	#send(method: string, params: Record<string, unknown> = {}): Promise<Reply> {
		const id = this.#nextId++;
		const replied = new Promise<Reply>((resolve) => {
			this.#waiting.set(id, resolve);
		});
		this.#socket.send(JSON.stringify({ id, method, params }));
		return replied;
	}

	async evaluate(expression: string): Promise<unknown> {
		const reply = await this.#send("Runtime.evaluate", {
			expression,
			includeCommandLineAPI: true,
			awaitPromise: true,
			returnByValue: true,
		});
		assert.equal(reply.result?.exceptionDetails, undefined, JSON.stringify(reply));
		return reply.result?.result?.value;
	}

	inWindow(expression: string): Promise<unknown> {
		return this.evaluate(
			`(async () => { const { BrowserWindow } = require("electron"); const [shown] = BrowserWindow.getAllWindows(); if (shown === undefined) { return undefined; } return await shown.webContents.executeJavaScript(${JSON.stringify(expression)}); })()`,
		);
	}

	async pageText(): Promise<string> {
		const text = await this.inWindow("document.body.innerText");
		return typeof text === "string" ? text : "";
	}

	close(): void {
		this.#socket.close();
	}
}

interface OpenWindow {
	app: ChildProcess;
	main: MainProcess;
	exited: Promise<unknown>;
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
	const giveUpAt = Date.now() + longestWait;
	let value = await read();
	while (!done(value)) {
		assert.ok(Date.now() < giveUpAt, `Gave up waiting; last seen: ${JSON.stringify(value)}`);
		await sleep(200);
		value = await read();
	}
	return value;
}

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

interface Running {
	pid: number;
	parent: number;
	command: string;
}

function helperProcesses(app: ChildProcess): Running[] {
	const all = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
		.split("\n")
		.map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
		.filter((found) => found !== null)
		.map(([, pid, parent, command]) => ({
			pid: Number(pid),
			parent: Number(parent),
			command: command ?? "",
		}));
	const family = new Set([app.pid]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const each of all) {
			if (family.has(each.parent) && !family.has(each.pid)) {
				family.add(each.pid);
				grew = true;
			}
		}
	}
	return all.filter((each) => family.has(each.pid) && each.command.includes(helperModule));
}

function innermostHelper(app: ChildProcess): Running | undefined {
	const helpers = helperProcesses(app);
	return helpers.find((each) => !helpers.some((other) => other.parent === each.pid));
}

function helperCall(library: string, request: Record<string, unknown>): Record<string, unknown> {
	const replies = execFileSync(
		"uv",
		["run", "--project", repositoryRoot, "python", "-m", helperModule, "--library", library],
		{ cwd: repositoryRoot, input: `${JSON.stringify({ id: 1, ...request })}\n`, encoding: "utf8" },
	);
	return JSON.parse(replies) as Record<string, unknown>;
}

function emptyLibrary(library: string): void {
	execFileSync(
		"uv",
		[
			"run",
			"--project",
			repositoryRoot,
			"python",
			"-c",
			"import sys\nfrom pathlib import Path\nfrom gct.library.store import Library\nwith Library(Path(sys.argv[1])):\n    pass",
			library,
		],
		{ cwd: repositoryRoot },
	);
}

function libraryWithOneClass(t: TestContext, name: string): string {
	const library = path.join(scratchFolder(t, "window-library-"), "lib.sqlite3");
	const reply = helperCall(library, { op: "add-class", name });
	assert.equal(reply["ok"], true, JSON.stringify(reply));
	return library;
}

async function openWindow(
	t: TestContext,
	library: string | undefined,
	environment: Record<string, string | undefined> = process.env,
): Promise<OpenWindow> {
	const userData = scratchFolder(t, "window-user-data-");
	const env: Record<string, string | undefined> = {
		...environment,
		HOME: scratchFolder(t, "window-home-"),
		GCT_LIBRARY: library,
		GCT_PROVIDERS: "standin",
	};
	if (library === undefined) {
		delete env["GCT_LIBRARY"];
	}
	delete env["ELECTRON_RUN_AS_NODE"];
	const app = spawn(
		String(electron),
		[
			"--inspect-brk=0",
			`--user-data-dir=${userData}`,
			path.join(repositoryRoot, "desktop", "main.ts"),
		],
		{ cwd: repositoryRoot, env, stdio: ["ignore", "inherit", "pipe"] },
	);
	const exited = once(app, "exit");
	t.after(async () => {
		if (app.exitCode === null && app.signalCode === null) {
			app.kill("SIGKILL");
			await exited;
		}
		for (const left of helperProcesses(app)) {
			process.kill(left.pid, "SIGKILL");
		}
	});
	const address = await new Promise<string>((resolve, reject) => {
		let seen = "";
		app.stderr.on("data", (chunk: Buffer) => {
			process.stderr.write(chunk);
			seen += chunk.toString();
			const found = /Debugger listening on (ws:\/\/\S+)/.exec(seen);
			if (found?.[1] !== undefined) {
				resolve(found[1]);
			}
		});
		app.on("exit", () => {
			reject(new Error(`The window exited before it could be inspected:\n${seen}`));
		});
	});
	const main = await MainProcess.startPaused(address);
	t.after(() => {
		main.close();
	});
	await waitFor(
		() => main.evaluate(`require("electron").app.isReady()`),
		(ready) => ready === true,
	);
	return { app, main, exited };
}

test("the window lists a class made through the helper", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { main } = await openWindow(t, library);

	const text = await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);

	assert.ok(!text.includes(noClassesYet), text);
});

test("a library with no classes shows the no-classes-yet line", windowTest, async (t) => {
	const library = path.join(scratchFolder(t, "window-library-"), "lib.sqlite3");
	emptyLibrary(library);
	const { main } = await openWindow(t, library);

	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(noClassesYet),
	);
});

test("a new user with no library at the usual place sees the no-classes-yet line", windowTest, async (t) => {
	const { main } = await openWindow(t, undefined);

	const text = await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(noClassesYet) || shown.includes("There is no library"),
	);

	assert.ok(text.includes(noClassesYet), text);
});

test("a GCT_LIBRARY path with no file shows the helper's message naming that path", windowTest, async (t) => {
	const library = path.join(scratchFolder(t, "window-library-"), "mistyped.sqlite3");
	const { main } = await openWindow(t, library);

	const text = await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(noClassesYet) || shown.includes("There is no library"),
	);

	assert.ok(text.includes(`There is no library at ${library}.`), text);
	assert.ok(!text.includes(noClassesYet), text);
});

test("when the helper stops, the window says so and starts no new helper", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { app, main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);
	const helper = innermostHelper(app);
	assert.ok(helper !== undefined, "No helper process was found under the window.");

	process.kill(helper.pid, "SIGKILL");

	const text = await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(stoppedMessage),
	);
	assert.ok(!text.includes("Hydrology 101"), text);
	await sleep(2000);
	assert.deepEqual(helperProcesses(app), []);
	assert.ok((await main.pageText()).includes(stoppedMessage));
});

test("when the helper cannot start, the window says so", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const nothingOnPath = scratchFolder(t, "window-empty-path-");
	const { main } = await openWindow(t, library, { ...process.env, PATH: nothingOnPath });

	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(couldNotStartMessage),
	);
});

test("when uv starts but the helper dies before it answers, the window says it could not start", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { main } = await openWindow(t, library, {
		...process.env,
		PATH: pathWithStandInUv(t, diesAtStartup),
	});

	const text = await waitFor(
		() => main.pageText(),
		(shown) => shown.includes(couldNotStartMessage) || shown.includes(stoppedMessage),
	);

	assert.ok(text.includes(couldNotStartMessage), text);
});

test("the page has no Node and reaches the helper only through the named calls", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);

	const settings = await main.evaluate(
		`(() => { const { BrowserWindow } = require("electron"); const { contextIsolation, sandbox, nodeIntegration, nodeIntegrationInWorker, nodeIntegrationInSubFrames } = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return { contextIsolation, sandbox, nodeIntegration, nodeIntegrationInWorker, nodeIntegrationInSubFrames }; })()`,
	);
	const page = await main.inWindow(
		`({ require: typeof require, process: typeof process, module: typeof module, Buffer: typeof Buffer, global: typeof global, calls: Object.keys(window.tutor) })`,
	);

	assert.deepEqual(settings, {
		contextIsolation: true,
		sandbox: true,
		nodeIntegration: false,
		nodeIntegrationInWorker: false,
		nodeIntegrationInSubFrames: false,
	});
	assert.deepEqual(page, {
		require: "undefined",
		process: "undefined",
		module: "undefined",
		Buffer: "undefined",
		global: "undefined",
		calls: ["listClasses", "onHelperStopped"],
	});
});

test("closing the window ends a helper that ignores end of input and SIGTERM", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { app, main, exited } = await openWindow(t, library, {
		...process.env,
		PATH: pathWithStandInUv(t, ignoresEndOfInputAndTerm),
	});
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Stand-in class"),
	);
	const helpers = helperProcesses(app);
	assert.notDeepEqual(helpers, []);
	t.after(() => {
		for (const left of helpers.filter((each) => isRunning(each.pid))) {
			process.kill(left.pid, "SIGKILL");
		}
	});

	await main.evaluate(
		`(() => { const { BrowserWindow } = require("electron"); BrowserWindow.getAllWindows()[0].close(); })()`,
	);
	main.close();
	await exited;

	assert.deepEqual(
		helpers.filter((each) => isRunning(each.pid)),
		[],
	);
});
