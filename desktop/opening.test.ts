import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { Refusal } from "./install.ts";
import { onlyCopy, openOnceReady, whyItCannotOpen } from "./opening.ts";

function failure(code: string, file?: string): Error {
	return Object.assign(new Error(`${code}: it did not work`), { code, ...(file === undefined ? {} : { path: file }) });
}

test("an app that cannot start says why in plain words, instead of running on with no window", async () => {
	const said: string[] = [];
	const refuse = (message: string): void => {
		said.push(message);
	};
	await openOnceReady(
		Promise.resolve(),
		() => {
			throw failure("ENOSPC");
		},
		refuse,
	);
	await openOnceReady(Promise.reject(failure("EIO")), () => assert.fail("started before the app was ready"), refuse);
	assert.deepEqual(said, [whyItCannotOpen(failure("ENOSPC")), whyItCannotOpen(failure("EIO"))]);
	let started = 0;
	await openOnceReady(Promise.resolve(), () => started++, refuse);
	assert.equal(started, 1);
	assert.equal(said.length, 2);
});

test("a full disk and a folder that cannot be changed each say what to do, and anything else keeps its own words", () => {
	for (const code of ["ENOSPC", "EDQUOT"]) {
		const said = whyItCannotOpen(failure(code, "/Users/me/Library/Fathom/preload.js"));
		assert.match(said, /disk is full.*Free up some space, then open Fathom again/);
		assert.doesNotMatch(said, /E[A-Z]{4}|preload/);
	}
	for (const code of ["EACCES", "EPERM", "EROFS"]) {
		const said = whyItCannotOpen(failure(code, "/Users/me/Library/Fathom/preload.js.tmp"));
		assert.match(said, /\n\/Users\/me\/Library\/Fathom\n/);
		assert.doesNotMatch(said, /E[A-Z]{4}|preload/);
	}
	assert.match(whyItCannotOpen(new Error("no such display")), /went wrong while Fathom was opening.*no such display/s);
	assert.equal(whyItCannotOpen(new Refusal("This copy of the tutor is incomplete.")), "This copy of the tutor is incomplete.");
});

test("only one copy of Fathom is open: a second closes itself and brings the first forward, or opens it again while it is quitting", async (t) => {
	const folder = scratchFolder(t);
	const did: string[] = [];
	const window = { closed: false, small: true };
	const refuse = (message: string): void => {
		did.push(message);
	};
	const program = { execPath: process.execPath, args: process.argv.slice(1) };
	const copy = (first: boolean) => {
		const events = new EventEmitter();
		const app = {
			requestSingleInstanceLock: (given: object) => {
				assert.deepEqual(given, program);
				return first;
			},
			on: (event: "second-instance", listener: (event: unknown, args: string[], folder: string, program: unknown) => void) => events.on(event, listener),
			focus: () => did.push("focus"),
			relaunch: (given?: { execPath: string; args: string[] }) => did.push(`opens ${given === undefined ? "itself" : [path.basename(given.execPath), ...given.args].join(" ")} again`),
			quit: () => did.push("quit"),
		};
		const second = async (given: unknown = program): Promise<string[]> => {
			events.emit("second-instance", {}, [], folder, given);
			await new Promise((resolve) => setImmediate(resolve));
			return did.splice(0);
		};
		return { app, second };
	};
	const open = () =>
		Promise.resolve({
			isDestroyed: () => window.closed,
			isMinimized: () => window.small,
			restore: () => did.push("restore"),
			show: () => did.push("show"),
		});

	onlyCopy(copy(false).app, path.join(folder, "new"), () => assert.fail("a second copy opens nothing"), refuse);
	assert.deepEqual(did.splice(0), ["quit"]);
	assert.deepEqual(readdirSync(path.join(folder, "new")), []);

	const first = copy(true);
	onlyCopy(first.app, folder, open, refuse);
	assert.deepEqual(await first.second(), ["restore", "show", "focus"]);
	window.small = false;
	assert.deepEqual(await first.second(), ["show", "focus"]);
	window.closed = true;
	const newer = path.join(folder, "Newer Fathom");
	writeFileSync(newer, "");
	assert.deepEqual(await first.second({ execPath: newer, args: ["--quiet"] }), ["opens Newer Fathom --quiet again"], "the copy that was just opened, not the one that is closing");
	assert.deepEqual(await first.second(), [], "once is enough");
	for (const given of [0, null, {}, { execPath: newer }, { execPath: newer, args: [1] }, { execPath: path.join(folder, "gone"), args: [] }]) {
		const other = copy(true);
		onlyCopy(other.app, folder, open, refuse);
		assert.deepEqual(await other.second(given), ["opens itself again"]);
	}

	const failed = copy(true);
	onlyCopy(failed.app, folder, () => Promise.resolve(undefined), refuse);
	assert.deepEqual(await failed.second(), []);
});

test("a folder that cannot be written is not taken for a second copy, and Fathom says why it cannot open", (t) => {
	const folder = scratchFolder(t);
	writeFileSync(path.join(folder, "file"), "");
	const did: string[] = [];
	onlyCopy(
		{ requestSingleInstanceLock: () => false, on: () => undefined, focus: () => undefined, relaunch: () => undefined, quit: () => did.push("quit") },
		path.join(folder, "file", "Fathom"),
		() => assert.fail("opened without the folder"),
		(message) => did.push(message),
	);
	assert.equal(did.length, 1);
	assert.match(did[0] ?? "", /went wrong while Fathom was opening/);
});

test("the app opens its window only as the one copy, and says why when it cannot", () => {
	const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");
	assert.match(main, /onlyCopy\(app, app\.getPath\("userData"\), \(\) => openOnceReady\(app\.whenReady\(\), \(\) => start\(setup\), refused\), refused\);/);
	assert.equal(main.match(/\bstart\(setup\)/g)?.length, 1, "nothing else starts it");
});
