import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { chosenFiles, Helper, LibraryCalls, type Outcome } from "./main-helper.ts";
import { bridgeName, channels, type ImportStep } from "./preload-bridge.ts";

type Progress = Record<string, unknown>;

interface Sent {
	fields: Record<string, unknown>;
	progress: (progress: Progress) => void;
	answer: (outcome: Outcome) => void;
}

class StandInHelper {
	readonly sent: Sent[] = [];

	request(fields: Record<string, unknown>, onProgress?: (progress: Progress) => void) {
		return new Promise<Outcome>((answer) => {
			this.sent.push({ fields, progress: onProgress ?? (() => undefined), answer });
		});
	}

	ops(): unknown[] {
		return this.sent.map((each) => each.fields["op"]);
	}

	answer(position: number, ok: boolean, result: unknown, error: string | null = null): void {
		this.sent[position]?.answer({ reply: { ok, result, error } });
	}
}

const listed = {
	classes: [
		{
			name: "Hydrology",
			files: [
				{ filename: "hydrology-notes.pdf", page_count: 4, unit: "page", length: "4 pages" },
				{ filename: "one-slide.pptx", page_count: 1, unit: "slide", length: "1 slide" },
			],
		},
	],
};

const shownClasses = {
	shown: "classes",
	classes: [
		{
			name: "Hydrology",
			files: [
				{ filename: "hydrology-notes.pdf", length: "4 pages" },
				{ filename: "one-slide.pptx", length: "1 slide" },
			],
		},
	],
};

const settled = () => new Promise((resolve) => setImmediate(resolve));

test("making a class writes it and a fresh list to the helper together, and answers with both", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const made = calls.addClass("Hydrology");

	assert.deepEqual(
		helper.sent.map((each) => each.fields),
		[{ op: "add-class", name: "Hydrology" }, { op: "list" }],
	);
	helper.answer(0, true, { class: "Hydrology", new_library: false });
	helper.answer(1, true, listed);
	assert.deepEqual(await made, { shown: "made", name: "Hydrology", classes: shownClasses });
	const listing = calls.listClasses();
	helper.answer(2, true, listed);
	assert.deepEqual(await listing, shownClasses);
});

test("a class the library refuses comes back with the helper's own words", async () => {
	const helper = new StandInHelper();
	const refusal = "There is already a class called Hydrology.";

	const made = new LibraryCalls(helper).addClass("hydrology");
	helper.answer(0, false, {}, refusal);
	helper.answer(1, true, listed);

	assert.deepEqual(await made, { shown: "problem", message: refusal });
});

test("an import passes on each step the helper reports, refusals in the helper's own words", async () => {
	const helper = new StandInHelper();
	const steps: ImportStep[] = [];
	const refusal = "notes.txt is not a PDF or PowerPoint (.pptx) file.";

	const imported = new LibraryCalls(helper).importFiles("Hydrology", ["/a.pdf", "/notes.txt"], (step) => {
		steps.push(step);
	});
	await settled();
	const [sent] = helper.sent;
	assert.ok(sent);
	assert.deepEqual(sent.fields, { op: "import", class: "Hydrology", files: ["/a.pdf", "/notes.txt"] });
	const progress = { id: 1, type: "progress" };
	sent.progress({ ...progress, step: "started", file: "/a.pdf" });
	sent.progress({ ...progress, step: "read", file: "/a.pdf", unit: "page", number: 1, of: 4 });
	sent.progress({ ...progress, step: "finished", file: "/a.pdf", imported: true, message: "Imported a.pdf (4 pages).", length: "4 pages" });
	sent.progress({ ...progress, step: "finished", file: "/notes.txt", imported: false, message: refusal, length: null });
	helper.answer(0, false, { class: "Hydrology", files: [] }, refusal);

	assert.deepEqual(await imported, { shown: "done" });
	assert.deepEqual(steps, [
		{ step: "started", file: "/a.pdf" },
		{ step: "read", file: "/a.pdf", unit: "page", number: 1, of: 4 },
		{ step: "finished", file: "/a.pdf", imported: true, message: "Imported a.pdf (4 pages).", length: "4 pages" },
		{ step: "finished", file: "/notes.txt", imported: false, message: refusal, length: null },
	]);
});

test("an import into a class the library cannot find comes back with the helper's own words", async () => {
	const helper = new StandInHelper();
	const refusal = "There is no class called Geology.";

	const imported = new LibraryCalls(helper).importFiles("Geology", ["/a.pdf"], () => undefined);
	await settled();
	helper.answer(0, false, {}, refusal);

	assert.deepEqual(await imported, { shown: "problem", message: refusal });
});

test("a second import, in any class, waits until the first ends, and nothing slips between a class and its list", async () => {
	const helper = new StandInHelper();
	const calls = new LibraryCalls(helper);

	const first = calls.importFiles("Hydrology", ["/a.pdf"], () => undefined);
	const second = calls.importFiles("Geology", ["/b.pdf"], () => undefined);
	await settled();
	assert.deepEqual(helper.ops(), ["import"]);

	void calls.addClass("Botany");
	helper.answer(0, true, { class: "Hydrology", files: [] });
	assert.deepEqual(await first, { shown: "done" });
	await settled();

	assert.deepEqual(helper.ops(), ["import", "add-class", "list", "import"]);
	assert.equal(helper.sent[3]?.fields["class"], "Geology");
	helper.answer(3, true, { class: "Geology", files: [] });
	assert.deepEqual(await second, { shown: "done" });
});

test("the helper process's progress lines reach the request they belong to, before its reply", async () => {
	const standIn = `
		const lines = require("node:readline").createInterface({ input: process.stdin });
		lines.on("line", (line) => {
			const { id } = JSON.parse(line);
			const say = (message) => process.stdout.write(JSON.stringify({ id, ...message }) + "\\n");
			say({ type: "progress", step: "started", file: "/a.pdf" });
			say({ type: "progress", step: "finished", file: "/a.pdf", imported: true, message: "Imported a.pdf (1 page).", length: "1 page" });
			say({ type: "reply", ok: true, result: { class: "Hydrology", files: [] }, error: null });
		});
	`;
	const helper = new Helper({ command: process.execPath, args: ["-e", standIn], cwd: import.meta.dirname }, () => undefined);
	const steps: ImportStep[] = [];
	try {
		const imported = await new LibraryCalls(helper).importFiles("Hydrology", ["/a.pdf"], (step) => {
			steps.push(step);
		});
		assert.deepEqual(imported, { shown: "done" });
		assert.deepEqual(steps, [
			{ step: "started", file: "/a.pdf" },
			{ step: "finished", file: "/a.pdf", imported: true, message: "Imported a.pdf (1 page).", length: "1 page" },
		]);
	} finally {
		await helper.stop();
	}
});

test("the file picker asks for one or more PDF and PowerPoint files, and a cancel chooses none", async () => {
	const asked: unknown[] = [];
	const picked = await chosenFiles((options) => {
		asked.push(options);
		return Promise.resolve({ canceled: false, filePaths: ["/a.pdf", "/b.pptx"] });
	});
	const cancelled = await chosenFiles(() => Promise.resolve({ canceled: true, filePaths: ["/a.pdf"] }));

	assert.deepEqual(picked, ["/a.pdf", "/b.pptx"]);
	assert.deepEqual(cancelled, []);
	assert.deepEqual(asked, [
		{
			properties: ["openFile", "multiSelections"],
			filters: [{ name: "PDF and PowerPoint", extensions: ["pdf", "pptx"] }],
		},
	]);
});

test("the preload gives the page only the named calls, each on its own channel", async () => {
	const exposed: Record<string, Record<string, (...args: unknown[]) => unknown>> = {};
	const invoked: unknown[][] = [];
	const listened: Record<string, (event: unknown, value: unknown) => void> = {};
	const electron = {
		contextBridge: {
			exposeInMainWorld: (name: string, value: Record<string, (...args: unknown[]) => unknown>) => {
				exposed[name] = value;
			},
		},
		ipcRenderer: {
			invoke: (...args: unknown[]) => {
				invoked.push(args);
				return Promise.resolve("answered");
			},
			on: (channel: string, listener: (event: unknown, value: unknown) => void) => {
				listened[channel] = listener;
			},
		},
	};
	const source = stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, "preload.ts"), "utf8"));
	runInNewContext(source, { require: (name: string) => (name === "electron" ? electron : undefined) });

	assert.deepEqual(Object.keys(exposed), [bridgeName]);
	const bridge = exposed[bridgeName] ?? {};
	assert.deepEqual(Object.keys(bridge).sort(), [
		"addClass",
		"chooseFiles",
		"importFiles",
		"listClasses",
		"onHelperStopped",
		"onImportProgress",
	]);
	assert.equal(await bridge["listClasses"]?.(), "answered");
	await bridge["addClass"]?.("Hydrology");
	await bridge["chooseFiles"]?.();
	await bridge["importFiles"]?.("Hydrology", ["/a.pdf"], 7);
	assert.deepEqual(invoked, [
		[channels.listClasses],
		[channels.addClass, "Hydrology"],
		[channels.chooseFiles],
		[channels.importFiles, "Hydrology", ["/a.pdf"], 7],
	]);
	const heard: unknown[] = [];
	bridge["onImportProgress"]?.((progress: unknown) => heard.push(progress));
	bridge["onHelperStopped"]?.((message: unknown) => heard.push(message));
	listened[channels.importProgress]?.({ sender: "main" }, { step: "started", file: "/a.pdf", batch: 7 });
	listened[channels.helperStopped]?.({ sender: "main" }, "The tutor lost touch with your library.");
	assert.deepEqual(heard, [
		{ step: "started", file: "/a.pdf", batch: 7 },
		"The tutor lost touch with your library.",
	]);
});
