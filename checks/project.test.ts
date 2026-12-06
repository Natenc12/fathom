import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { parseSettings, readSettings } from "./project.ts";

const complete = {
	ruleFiles: ["docs/vision.md"],
	proseFiles: ["README.md", "docs/vision.md"],
	privateFiles: [],
	ownerOnly: [],
	reviewerNotes: [],
};

test("this project's settings can be read", () => {
	const settings = readSettings(path.resolve(import.meta.dirname, ".."));

	assert.ok(settings.ruleFiles.length > 0);
});

test("complete settings are accepted as they are", () => {
	assert.deepEqual(parseSettings(complete), complete);
});

test("settings with no rule file are refused", () => {
	assert.throws(() => parseSettings({ ...complete, ruleFiles: [] }), /ruleFiles/);
});

test("a missing setting is refused", () => {
	assert.throws(
		() => parseSettings({ ruleFiles: ["docs/vision.md"] }),
		/proseFiles/,
	);
});

test("a setting nothing reads is refused", () => {
	assert.throws(
		() => parseSettings({ ...complete, ownerOnyl: ["src/"] }),
		/ownerOnyl/,
	);
});

test("an entry that is not text is refused", () => {
	assert.throws(() => parseSettings({ ...complete, ownerOnly: [7] }), /ownerOnly/);
});
