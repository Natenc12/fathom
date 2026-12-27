import assert from "node:assert/strict";
import fs, { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { readFrame, readLook, readState, restoredState, savedAfterStill, stateFile, writeFrame, writeLook, writeState, type Rectangle } from "./window-state.ts";

const laptop: Rectangle = { x: 0, y: 0, width: 1512, height: 982 };
const external: Rectangle = { x: 1512, y: 0, width: 2560, height: 1440 };
const saved = { bounds: { x: 1700, y: 80, width: 1200, height: 800 }, maximized: false, fullScreen: false };

test("a window saved on a second display opens there while it is connected, and on the main display once it is unplugged", () => {
	const text = JSON.stringify(saved);
	assert.deepEqual(restoredState(text, [laptop, external]), saved);
	assert.equal(restoredState(text, [laptop]), undefined);
});

test("a window saved smaller than the window minimum, or from a damaged file, is not restored", () => {
	assert.equal(restoredState(JSON.stringify({ ...saved, bounds: { x: 0, y: 0, width: 500, height: 400 } }), [laptop]), undefined);
	assert.equal(restoredState("{not json", [laptop]), undefined);
	assert.equal(restoredState(undefined, [laptop]), undefined);
});

test("saved bounds and the maximised and full-screen flags come back from the file in the app's own folder", (t) => {
	const folder = scratchFolder(t, "window-state-");
	assert.equal(readState(path.join(folder, "none"), [laptop, external]), undefined);
	const state = { ...saved, maximized: true };
	writeState(path.join(folder, "app"), state);
	assert.deepEqual(readState(path.join(folder, "app"), [laptop, external]), state);
});

test("a chosen look is saved beside the window's place, survives the window moving, and is dropped when the Mac is followed again", (t) => {
	const folder = path.join(scratchFolder(t, "window-look-"), "app");
	assert.equal(readLook(folder), undefined);
	writeLook(folder, "dark");
	assert.equal(readLook(folder), "dark");
	writeState(folder, saved);
	assert.equal(readLook(folder), "dark");
	assert.deepEqual(readState(folder, [laptop, external]), saved);
	writeLook(folder, undefined);
	assert.equal(readLook(folder), undefined);
	assert.deepEqual(readState(folder, [laptop, external]), saved);
});

test("a look chosen before the window has ever been placed is kept", (t) => {
	const folder = path.join(scratchFolder(t, "window-look-"), "app");
	writeLook(folder, "light");
	assert.equal(readLook(folder), "light");
	assert.equal(readState(folder, [laptop]), undefined);
});

test("the sidebars' widths, the look and the window's place are saved side by side, and each stays when another is saved", (t) => {
	const folder = path.join(scratchFolder(t, "window-frame-"), "app");
	assert.deepEqual(readFrame(folder), { sidebar: 264, panel: 360 });
	writeFrame(folder, { sidebar: 300, panel: 420 });
	assert.deepEqual(readFrame(folder), { sidebar: 300, panel: 420 });
	assert.equal(readState(folder, [laptop]), undefined);

	writeState(folder, saved);
	writeLook(folder, "dark");
	writeFrame(folder, { sidebar: 220, panel: 520 });
	assert.equal(readLook(folder), "dark");
	assert.deepEqual(readState(folder, [laptop, external]), saved);
	writeState(folder, { ...saved, maximized: true });
	writeLook(folder, undefined);
	writeLook(folder, "light");
	assert.deepEqual(readFrame(folder), { sidebar: 220, panel: 520 });
	assert.equal(readLook(folder), "light");
	assert.deepEqual(readState(folder, [laptop, external]), { ...saved, maximized: true });
});

test("a hidden class list stays hidden when the window's place and the look are saved, and only true in the file hides it", (t) => {
	const folder = path.join(scratchFolder(t, "window-frame-"), "app");
	const hidden = { sidebar: 300, panel: 420, sidebarHidden: true };
	writeFrame(folder, hidden);
	writeState(folder, saved);
	writeLook(folder, "dark");
	assert.deepEqual(readFrame(folder), hidden);
	for (const shown of [false, "true", 1, null, undefined]) {
		writeFileSync(stateFile(folder), JSON.stringify({ ...saved, frame: { ...hidden, sidebarHidden: shown } }));
		assert.deepEqual(readFrame(folder), { sidebar: 300, panel: 420 }, `opened with ${JSON.stringify(shown)}`);
	}
});

test("a saved sidebar width that is missing, no number or outside its limits opens at the first width, and the other one stays as saved", (t) => {
	const folder = path.join(scratchFolder(t, "window-frame-"), "app");
	mkdirSync(folder);
	const read = (frame: unknown): { sidebar: number; panel: number } => {
		writeFileSync(stateFile(folder), JSON.stringify({ ...saved, frame }));
		return readFrame(folder);
	};
	assert.deepEqual(read({ sidebar: 300 }), { sidebar: 300, panel: 360 }, "a file saved before the right sidebar had a width");
	for (const frame of [{ sidebar: 220, panel: 300 }, { sidebar: 360, panel: 520 }]) {
		assert.deepEqual(read(frame), frame);
	}
	for (const damaged of [219, 361, "300", null]) {
		assert.deepEqual(read({ sidebar: damaged, panel: 480 }), { sidebar: 264, panel: 480 }, `opened with a class list of ${JSON.stringify(damaged)}`);
	}
	for (const damaged of [299, 521, "400", null]) {
		assert.deepEqual(read({ sidebar: 300, panel: damaged }), { sidebar: 300, panel: 360 }, `opened with a right sidebar of ${JSON.stringify(damaged)}`);
	}
	for (const damaged of [{}, null, "wide", 300, [300, 400]]) {
		assert.deepEqual(read(damaged), { sidebar: 264, panel: 360 }, `opened with ${JSON.stringify(damaged)}`);
	}
	writeFileSync(stateFile(folder), "{not json");
	assert.deepEqual(readFrame(folder), { sidebar: 264, panel: 360 });
});

test("a window whose place cannot be saved stays open without an error", (t) => {
	const folder = scratchFolder(t, "window-state-");
	const said = t.mock.method(console, "error", () => undefined);
	mkdirSync(stateFile(folder));

	writeState(folder, saved);

	assert.equal(said.mock.callCount(), 1);
	assert.equal(readState(folder, [laptop, external]), undefined);
});

test("a window's place, look and sidebars that cannot be saved are let go quietly, so moving or closing the window still works", (t) => {
	const folder = scratchFolder(t, "window-unsaved-");
	mkdirSync(stateFile(folder));
	writeState(folder, saved);
	writeLook(folder, "dark");
	writeFrame(folder, { sidebar: 300, panel: 420 });
	assert.deepEqual(readdirSync(folder), [path.basename(stateFile(folder))]);
	assert.equal(readLook(folder), undefined);
	assert.deepEqual(readFrame(folder), { sidebar: 264, panel: 360 });
});

test("the window's file is private, and a save that is cut off leaves the one before it whole", (t) => {
	const folder = scratchFolder(t, "window-state-");
	writeFileSync(stateFile(folder), "{}", { mode: 0o644 });
	writeState(folder, saved);
	assert.equal(statSync(stateFile(folder)).mode & 0o777, 0o600);
	t.mock.method(console, "error", () => undefined);
	t.mock.method(fs, "renameSync", () => {
		throw new Error("cut off");
	});

	writeState(folder, { ...saved, maximized: true });

	assert.deepEqual(readState(folder, [laptop, external]), saved);
	assert.deepEqual(readdirSync(folder), ["window.json"]);
});

test("a burst of moves writes once, 500 ms after the last, and closing writes at once", () => {
	const pending = new Map<number, { run: () => void; at: number }>();
	let clock = 0;
	let next = 0;
	const timers = {
		set: (run: () => void, ms: number) => {
			pending.set(++next, { run, at: clock + ms });
			return next;
		},
		clear: (timer: unknown) => pending.delete(timer as number),
	};
	let writes = 0;
	const still = savedAfterStill(() => writes++, 500, timers);
	const advance = (to: number): void => {
		clock = to;
		for (const [id, timer] of [...pending]) {
			if (timer.at <= clock) {
				pending.delete(id);
				timer.run();
			}
		}
	};

	still.changed();
	advance(300);
	still.changed();
	advance(700);
	assert.equal(writes, 0);
	advance(800);
	assert.equal(writes, 1);
	still.changed();
	still.now();
	assert.equal(writes, 2);
	advance(5000);
	assert.equal(writes, 2);
});

test("a window comes back only where its title bar can be reached: up to 8 points above a display, 48 above its bottom edge, and 160 across it", () => {
	const places: [what: string, place: Partial<Rectangle>, comesBack: boolean][] = [
		["8 above the top", { y: -8 }, true],
		["9 above the top", { y: -9 }, false],
		["49 above the bottom", { y: 933 }, true],
		["48 above the bottom", { y: 934 }, false],
		["160 left on the right side", { x: 1352 }, true],
		["159 left on the right side", { x: 1353 }, false],
		["160 left on the left side", { x: -1040 }, true],
		["159 left on the left side", { x: -1041 }, false],
	];
	for (const [what, place, comesBack] of places) {
		const state = { ...saved, bounds: { x: 100, y: 80, width: 1200, height: 800, ...place } };
		assert.deepEqual(restoredState(JSON.stringify(state), [laptop]), comesBack ? state : undefined, what);
	}
});
