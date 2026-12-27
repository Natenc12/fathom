import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { developerSwitchesOn, openToEveryoneButChangedByNone, wrongModes, turnOffDeveloperSwitches } from "./harden.ts";

const marker = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";

function program(...boards: string[]): Buffer {
	return Buffer.concat([
		Buffer.from("code before "),
		...boards.flatMap((board) => [Buffer.from(marker), Buffer.from([1, board.length]), Buffer.from(board), Buffer.from(" code between ")]),
	]);
}

test("the build turns off Electron's developer switches and changes nothing else, for every processor in the file", (t) => {
	const file = path.join(scratchFolder(t, "harden-"), "Electron Framework");
	writeFileSync(file, program("10110011", "10110011"));
	assert.deepEqual(developerSwitchesOn(readFileSync(file)), ["runAsNode", "nodeOptions", "nodeInspect"]);

	turnOffDeveloperSwitches(file);

	assert.deepEqual(readFileSync(file), program("00000011", "00000011"));
	assert.deepEqual(developerSwitchesOn(readFileSync(file)), []);
});

test("every account on the Mac can open the finished app and only its owner can change it", (t) => {
	const app = path.join(scratchFolder(t, "harden-"), "Fathom.app");
	const outside = path.join(path.dirname(app), "outside");
	writeFileSync(outside, "");
	chmodSync(outside, 0o600);
	const folder = path.join(app, "Contents", "Resources");
	mkdirSync(folder, { recursive: true });
	chmodSync(folder, 0o700);
	const modes = { "model.onnx": 0o600, ".lock": 0o666, python: 0o700, plain: 0o644 };
	for (const [name, mode] of Object.entries(modes)) {
		writeFileSync(path.join(folder, name), "");
		chmodSync(path.join(folder, name), mode);
	}
	symlinkSync(outside, path.join(folder, "link"));
	const outsideFolder = path.join(path.dirname(app), "other");
	mkdirSync(outsideFolder);
	const within = path.join(outsideFolder, "within");
	writeFileSync(within, "");
	chmodSync(within, 0o600);
	symlinkSync(outsideFolder, path.join(folder, "linked"));
	symlinkSync(folder, path.join(folder, "round"));

	openToEveryoneButChangedByNone(app);

	const mode = (file: string): number => statSync(file).mode & 0o777;
	assert.equal(mode(folder), 0o755);
	assert.deepEqual(Object.keys(modes).map((name) => mode(path.join(folder, name))), [0o644, 0o644, 0o755, 0o644]);
	assert.deepEqual([mode(outside), mode(within)], [0o600, 0o600], "what a link leads to is left alone");
	assert.deepEqual(wrongModes(app), []);
});

for (const [what, contents] of [
	["has no switches", Buffer.from("just code")],
	["lists too few switches", program("101")],
	["has dropped a switch", program("1r110011").fill("r", 46 + 2, 46 + 3)],
	["lists them in a newer way", Buffer.from(program("10110011")).fill(2, 12 + marker.length, 13 + marker.length)],
] as const) {
	test(`the build stops, leaving the file alone, when Electron ${what}`, (t) => {
		const file = path.join(scratchFolder(t, "harden-"), "Electron Framework");
		writeFileSync(file, contents);

		assert.throws(() => {
			turnOffDeveloperSwitches(file);
		}, /This Electron/);

		assert.deepEqual(readFileSync(file), contents);
	});
}
