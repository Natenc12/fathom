import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { LibraryCalls, type Outcome } from "./main-helper.ts";
import { restoredState } from "./window-state.ts";

test("a window saved smaller than the smallest size, or with a place or size that is not a number, opens in its first place", () => {
	const screen = { x: 0, y: 25, width: 1440, height: 875 };
	const comesBack = (bounds: Record<string, unknown>): boolean => restoredState(JSON.stringify({ bounds: { x: 100, y: 100, width: 1100, height: 760, ...bounds } }), [screen]) !== undefined;
	for (const kept of [{}, { width: 760, height: 520 }]) {
		assert.equal(comesBack(kept), true, `${JSON.stringify(kept)} was dropped`);
	}
	for (const lost of [{ width: 759 }, { height: 519 }, { x: null }, { y: "100" }, { width: "1100" }, { height: "760" }]) {
		assert.equal(comesBack(lost), false, `${JSON.stringify(lost)} was restored`);
	}
});

test("Stop adding stops the import that is running, and asks nothing when none is", async () => {
	const asked: Record<string, unknown>[] = [];
	const imports: ((outcome: Outcome) => void)[] = [];
	const library = new LibraryCalls({
		request: (fields, _onProgress, onSent) => {
			asked.push(fields);
			onSent?.(40 + asked.length);
			return fields["op"] === "import" ? new Promise((end) => imports.push(end)) : Promise.resolve({ reply: { ok: true, result: {}, error: null } });
		},
	});
	await library.stopImport();
	assert.deepEqual(asked, []);
	const adding = library.importFiles("Hydrology", ["/a.pdf"], () => undefined);
	await pause(0);
	await library.stopImport();
	assert.deepEqual(asked.splice(0), [{ op: "import", class: "Hydrology", files: ["/a.pdf"] }, { op: "stop-import", target: 41 }]);
	imports[0]?.({ reply: { ok: true, result: { files: [], stopped: true }, error: null } });
	await adding;
	await library.stopImport();
	assert.deepEqual(asked, []);
});
