import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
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
	return libraryWithClasses(t, [name]);
}

function libraryWithClasses(t: TestContext, names: string[]): string {
	const library = path.join(scratchFolder(t, "window-library-"), "lib.sqlite3");
	for (const name of names) {
		const reply = helperCall(library, { op: "add-class", name });
		assert.equal(reply["ok"], true, JSON.stringify(reply));
	}
	return library;
}

interface Printed {
	status: number | null;
	stdout: string;
	stderr: string;
}

function terminal(library: string, ...args: string[]): Printed {
	return spawnSync("uv", ["run", "--project", repositoryRoot, "tutor", ...args], {
		cwd: repositoryRoot,
		env: { ...process.env, GCT_LIBRARY: library, GCT_PROVIDERS: "standin" },
		encoding: "utf8",
	});
}

function lastLine(text: string): string {
	return text.trim().split("\n").at(-1) ?? "";
}

const writeCourse = `
import sys
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

folder = Path(sys.argv[1])
pdf = canvas.Canvas(str(folder / "hydrology-notes.pdf"), pagesize=(612, 792))
for number in range(1, int(sys.argv[2]) + 1):
    pdf.drawString(72, 700, f"Page {number}: groundwater feeds the base flow of a river.")
    pdf.showPage()
pdf.save()
deck = Presentation()
for text in ("Rain that soaks in recharges the aquifer.", "A stream gauge measures flow."):
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1)).text_frame.text = text
deck.save(str(folder / "groundwater-slides.pptx"))
(folder / "notes.txt").write_text("These notes are plain text.")
`;

interface Course {
	pdf: string;
	pptx: string;
	notes: string;
}

function courseFiles(t: TestContext, pdfPages = 4): Course {
	const folder = scratchFolder(t, "window-course-");
	execFileSync(
		"uv",
		["run", "--project", repositoryRoot, "python", "-c", writeCourse, folder, String(pdfPages)],
		{ cwd: repositoryRoot },
	);
	return {
		pdf: path.join(folder, "hydrology-notes.pdf"),
		pptx: path.join(folder, "groundwater-slides.pptx"),
		notes: path.join(folder, "notes.txt"),
	};
}

async function dropFiles(main: MainProcess, paths: string[]): Promise<void> {
	await main.evaluate(
		`(async () => { const { BrowserWindow } = require("electron"); const contents = BrowserWindow.getAllWindows()[0].webContents; const at = await contents.executeJavaScript('(() => { const area = document.getElementById("files-area").getBoundingClientRect(); return { x: area.x + 20, y: area.y + 20 }; })()'); if (!contents.debugger.isAttached()) { contents.debugger.attach("1.3"); } const data = { items: [], files: ${JSON.stringify(paths)}, dragOperationsMask: 1 }; for (const type of ["dragEnter", "dragOver", "drop"]) { await contents.debugger.sendCommand("Input.dispatchDragEvent", { type, x: at.x, y: at.y, data }); } })()`,
	);
}

const watchRows = `(() => { window.seenRows = []; const note = () => { const shown = document.getElementById("picked-name").textContent; for (const item of document.querySelectorAll("#files li")) { const seen = shown + ": " + item.textContent; if (!window.seenRows.includes(seen)) { window.seenRows.push(seen); } } }; new MutationObserver(note).observe(document.getElementById("library"), { subtree: true, childList: true, characterData: true }); return true; })()`;

async function seenRows(main: MainProcess): Promise<string[]> {
	const seen = await main.inWindow("window.seenRows");
	return Array.isArray(seen) ? seen.map(String) : [];
}

function firstIndex(seen: string[], matches: (row: string) => boolean): number {
	return seen.findIndex(matches);
}

async function classesShown(main: MainProcess): Promise<unknown> {
	return main.inWindow(
		`({ classes: [...document.querySelectorAll("#classes button")].map((each) => each.textContent), picked: document.querySelector('#classes button[aria-current="true"]')?.textContent ?? null, heading: document.getElementById("files-area").hidden ? null : document.getElementById("picked-name").textContent })`,
	);
}

async function makeClassInWindow(main: MainProcess, name: string): Promise<void> {
	await main.inWindow(
		`(() => { document.getElementById("new-class").click(); document.getElementById("new-class-name").value = ${JSON.stringify(name)}; document.getElementById("make-class").click(); return true; })()`,
	);
}

async function newClassIsOff(main: MainProcess): Promise<unknown> {
	return main.inWindow(`document.getElementById("new-class").disabled`);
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
		calls: [
			"listClasses",
			"addClass",
			"droppedPaths",
			"chooseFiles",
			"importFiles",
			"onImportProgress",
			"onHelperStopped",
		],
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

test("a class made in the window is listed and picked at once", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);

	await makeClassInWindow(main, "Geology");

	const shown = await waitFor(
		() => classesShown(main),
		(seen) => JSON.stringify(seen).includes("Geology"),
	);
	assert.deepEqual(shown, {
		classes: ["Geology", "Hydrology 101"],
		picked: "Geology",
		heading: "Geology",
	});
	assert.match(terminal(library, "list").stdout, /^Geology\n {2}\(no files yet\)$/m);
});

test("a class name the library refuses shows the Terminal's message", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);

	for (const name of ["hydrology 101", "   "]) {
		const printed = terminal(library, "add-class", name);
		assert.equal(printed.status, 1, printed.stdout + printed.stderr);
		const message = printed.stderr.trim();
		assert.notEqual(message, "");

		await makeClassInWindow(main, name);

		await waitFor(
			() => main.inWindow(`document.getElementById("new-class-problem").textContent`),
			(shown) => shown === message,
		);
		assert.deepEqual(await classesShown(main), {
			classes: ["Hydrology 101"],
			picked: "Hydrology 101",
			heading: "Hydrology 101",
		});
	}
});

test("a dropped PDF and PowerPoint count up page by page and slide by slide, then show their counts", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { pdf, pptx } = courseFiles(t);
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);
	await main.inWindow(watchRows);

	await dropFiles(main, [pdf, pptx]);
	const offWhileImporting = await newClassIsOff(main);

	const seen = await waitFor(
		() => seenRows(main),
		(rows) =>
			rows.includes("Hydrology 101: hydrology-notes.pdf (4 pages)") &&
			rows.includes("Hydrology 101: groundwater-slides.pptx (2 slides)"),
	);
	const pdfCounting = firstIndex(seen, (row) =>
		/^Hydrology 101: hydrology-notes\.pdf — Importing… page [1-4] of 4$/.test(row),
	);
	const pdfDone = seen.indexOf("Hydrology 101: hydrology-notes.pdf (4 pages)");
	const pptxWaiting = seen.indexOf("Hydrology 101: groundwater-slides.pptx — Waiting…");
	const pptxCounting = firstIndex(seen, (row) =>
		/^Hydrology 101: groundwater-slides\.pptx — Importing… slide [12] of 2$/.test(row),
	);
	const pptxDone = seen.indexOf("Hydrology 101: groundwater-slides.pptx (2 slides)");
	assert.ok(pdfCounting >= 0 && pdfCounting < pdfDone, JSON.stringify(seen));
	assert.ok(pptxWaiting >= 0 && pptxWaiting < pptxCounting, JSON.stringify(seen));
	assert.ok(pptxCounting < pptxDone, JSON.stringify(seen));
	assert.equal(offWhileImporting, true);
	await waitFor(
		() => newClassIsOff(main),
		(off) => off === false,
	);
	const listed = terminal(library, "list").stdout;
	assert.ok(listed.includes("  hydrology-notes.pdf (4 pages)\n"), listed);
	assert.ok(listed.includes("  groundwater-slides.pptx (2 slides)\n"), listed);
});

test("a dropped file the library refuses shows the Terminal's message while the other file imports", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { pdf, notes } = courseFiles(t);
	const printed = terminal(libraryWithOneClass(t, "Hydrology 101"), "import", "Hydrology 101", notes);
	assert.equal(printed.status, 1, printed.stdout + printed.stderr);
	const refusal = lastLine(printed.stdout);
	assert.match(refusal, /^notes\.txt /);
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);
	await main.inWindow(watchRows);

	await dropFiles(main, [notes, pdf]);

	const seen = await waitFor(
		() => seenRows(main),
		(rows) => rows.includes("Hydrology 101: hydrology-notes.pdf (4 pages)"),
	);
	const refused = seen.indexOf(`Hydrology 101: notes.txt — ${refusal}`);
	const pdfCounting = firstIndex(seen, (row) =>
		row.startsWith("Hydrology 101: hydrology-notes.pdf — Importing… page"),
	);
	assert.ok(refused >= 0, JSON.stringify(seen));
	assert.ok(refused < pdfCounting, JSON.stringify(seen));
	const finalText = await main.inWindow(`document.getElementById("files").innerText`);
	assert.equal(
		finalText,
		`notes.txt — ${refusal}\nhydrology-notes.pdf (4 pages)`,
	);
});

test("Add files… imports what the file picker returns", windowTest, async (t) => {
	const library = libraryWithOneClass(t, "Hydrology 101");
	const { pptx } = courseFiles(t);
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);
	await main.evaluate(
		`(() => { const { dialog } = require("electron"); globalThis.pickerOpened = 0; dialog.showOpenDialog = async () => { globalThis.pickerOpened += 1; return { canceled: false, filePaths: [${JSON.stringify(pptx)}] }; }; return true; })()`,
	);

	await main.inWindow(`(() => { document.getElementById("add-files").click(); return true; })()`);

	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("groundwater-slides.pptx (2 slides)"),
	);
	assert.equal(await main.evaluate("globalThis.pickerOpened"), 1);
	assert.ok(
		terminal(library, "list").stdout.includes("  groundwater-slides.pptx (2 slides)\n"),
	);

	await makeClassInWindow(main, "Geology");
	await waitFor(
		() => classesShown(main),
		(seen) => JSON.stringify(seen).includes(`"picked":"Geology"`),
	);
	await main.inWindow(
		`(() => { [...document.querySelectorAll("#classes button")].find((each) => each.textContent === "Hydrology 101").click(); return true; })()`,
	);
	assert.equal(
		await main.inWindow(`document.getElementById("files").innerText`),
		"groundwater-slides.pptx (2 slides)",
	);
});

async function pickClass(main: MainProcess, name: string): Promise<void> {
	await main.inWindow(
		`(() => { [...document.querySelectorAll("#classes button")].find((each) => each.textContent === ${JSON.stringify(name)}).click(); return true; })()`,
	);
}

test("files dropped while an import runs, on the same class or another, wait their turn, and classes can still be picked", windowTest, async (t) => {
	const library = libraryWithClasses(t, ["Geology", "Hydrology 101"]);
	const { pdf, pptx, notes } = courseFiles(t, 150);
	const folder = path.dirname(pdf);
	const printed = terminal(
		libraryWithOneClass(t, "Hydrology 101"),
		"import",
		"Hydrology 101",
		notes,
		folder,
	);
	const [notesRefusal = "", folderRefusal = ""] = printed.stdout.trim().split("\n").slice(-2);
	assert.match(notesRefusal, /^notes\.txt /);
	assert.equal(folderRefusal.startsWith(`${folder} is a folder`), true, printed.stdout);
	const { main } = await openWindow(t, library);
	await waitFor(
		() => main.pageText(),
		(shown) => shown.includes("Hydrology 101"),
	);
	await main.inWindow(watchRows);

	await dropFiles(main, [pdf]);
	await dropFiles(main, [pptx]);
	await pickClass(main, "Hydrology 101");
	await dropFiles(main, [notes, folder]);

	const seen = await waitFor(
		() => seenRows(main),
		(rows) =>
			rows.includes(`Hydrology 101: notes.txt — ${notesRefusal}`) &&
			rows.includes(`Hydrology 101: ${path.basename(folder)} — ${folderRefusal}`),
	);
	assert.ok(seen.includes("Geology: groundwater-slides.pptx — Waiting…"), JSON.stringify(seen));
	const waiting = seen.indexOf("Hydrology 101: notes.txt — Waiting…");
	const refused = seen.indexOf(`Hydrology 101: notes.txt — ${notesRefusal}`);
	assert.ok(waiting >= 0 && waiting < refused, JSON.stringify(seen));
	await pickClass(main, "Geology");
	const files = await waitFor(
		() => main.inWindow(`document.getElementById("files").innerText`),
		(shown) => typeof shown === "string" && shown.includes("(2 slides)"),
	);
	assert.equal(files, "hydrology-notes.pdf (150 pages)\ngroundwater-slides.pptx (2 slides)");
});
