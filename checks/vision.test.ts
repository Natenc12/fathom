import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const visionPath = path.resolve(import.meta.dirname, "../docs/vision.md");

const lines = readFileSync(visionPath, "utf8").split("\n");

const sectionHeadings = ["## Principles", "## Later", "## Out", "## Undecided"];

const entry = /^- \*\*[^*]+\*\* \S/;

const year = /\b(19|20)\d\d\b/;

function linesInsideTheSections(): string[] {
	const firstSection = lines.findIndex((line) => line.startsWith("## "));
	return firstSection === -1 ? [] : lines.slice(firstSection);
}

test("the vision has only its principles and three lists of rulings", () => {
	assert.deepEqual(
		lines.filter((line) => line.startsWith("#")),
		["# Vision", ...sectionHeadings],
		"The vision holds principles, then rulings in three lists: Later, Out and Undecided. Do not add sections for plans, progress or finished work. Something that is built leaves the page.",
	);
});

test("every vision entry is a name in bold followed by its reason", () => {
	const malformed = linesInsideTheSections().filter(
		(line) => line !== "" && !line.startsWith("## ") && !entry.test(line),
	);

	assert.deepEqual(
		malformed,
		[],
		"Each line in a vision section is one entry on one line: `- **The principle or idea.** What it means, or the reason it sits in this list.` Do not add notes, sub-points or paragraphs between entries.",
	);
});

test("the vision holds no dates", () => {
	assert.deepEqual(
		lines.filter((line) => year.test(line)),
		[],
		"The vision records principles and rulings, not a schedule. Remove the date.",
	);
});

test("the vision says what the product is", () => {
	assert.deepEqual(
		lines.filter((line) => line.includes("Replace this paragraph")),
		[],
		"The vision still opens with the template's placeholder. Say in a few sentences what the product is and who it is for. Nothing gets built before that.",
	);
});
