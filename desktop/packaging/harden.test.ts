import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { developerSwitchesOn, turnOffDeveloperSwitches } from "./harden.ts";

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
