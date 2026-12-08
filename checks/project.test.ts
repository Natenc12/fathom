import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { checkRuleFiles, parseSettings, readSettings } from "./project.ts";

const complete = {
	ruleFiles: ["docs/vision.md"],
	proseFiles: ["README.md", "docs/vision.md"],
	privateFiles: [],
	reviewerNotes: [],
	lineLimit: 300,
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
	assert.throws(() => parseSettings({ ...complete, privateFiles: [7] }), /privateFiles/);
});

test("a list of owner-only files is refused: only the rules, and what guards them, are the owner's", () => {
	assert.throws(() => parseSettings({ ...complete, ownerOnly: [] }), /settings nothing reads: ownerOnly/);
});

test("a rule file named any way but its plain path is refused", () => {
	for (const ruleFile of ["./docs/vision.md", "docs//vision.md", "docs/rules/", "/docs/vision.md", "docs/../docs/vision.md"]) {
		assert.throws(() => parseSettings({ ...complete, ruleFiles: [ruleFile] }), /ruleFiles/, ruleFile);
	}
});

test("a rule file that is not a file in the repository is refused", () => {
	const root = path.join(import.meta.dirname, "..");
	assert.throws(() => checkRuleFiles(root, { ...complete, ruleFiles: ["checks"] }), /ruleFiles/);
});

test("a project that sets no line limit gets the default of 300", () => {
	const withoutLimit = {
		ruleFiles: complete.ruleFiles,
		proseFiles: complete.proseFiles,
		privateFiles: complete.privateFiles,
		reviewerNotes: complete.reviewerNotes,
	};
	assert.equal(parseSettings(withoutLimit).lineLimit, 300);
});

test("a project's own line limit is the one read", () => {
	assert.equal(parseSettings({ ...complete, lineLimit: 500 }).lineLimit, 500);
});

test("a line limit that is not a whole number of lines, 1 or more, is refused", () => {
	for (const lineLimit of [0, -300, 299.5, "300", null]) {
		assert.throws(() => parseSettings({ ...complete, lineLimit }), /lineLimit/, String(lineLimit));
	}
});
