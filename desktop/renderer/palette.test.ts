import assert from "node:assert/strict";
import { test } from "node:test";
import { rank } from "./palette.ts";

const items = [
	{ label: "Hydrology" },
	{ label: "New chat in Hydrology", hint: "Cmd N" },
	{ label: "Cell Biology" },
	{ label: "Add files" },
	{ label: "Go home" },
];
const labels = (found: { label: string }[]): string[] => found.map((item) => item.label);

test("an empty search shows every entry in the order given", () => {
	assert.deepEqual(labels(rank(items, "  ")), labels(items));
});

test("a prefix match comes before a word start, a substring and scattered letters, and ties keep their order", () => {
	const found = rank([{ label: "Cell Biology" }, { label: "Biochemistry" }, { label: "Microbiology" }, { label: "Bacterial insights" }], "bi");
	assert.deepEqual(labels(found), ["Biochemistry", "Cell Biology", "Microbiology", "Bacterial insights"]);
});

test("matching ignores capitals and drops entries that cannot match", () => {
	assert.deepEqual(labels(rank(items, "HYDRO")), ["Hydrology", "New chat in Hydrology"]);
	assert.deepEqual(labels(rank(items, "zzz")), []);
});

test("a shortcut hint is searchable but ranks below a label match", () => {
	assert.deepEqual(labels(rank(items, "cmd")), ["New chat in Hydrology"]);
});

test("the marks that keep a Hebrew name apart in a label do not hide it from a search", () => {
	const label = "Ask \u2068\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd\u2069";
	assert.deepEqual(labels(rank([{ label: "Home" }, { label: "A \u05e9\u05ea\u05d5\u05e8\u05ea" }, { label }], "\u05ea\u05d5\u05e8\u05ea")), [label, "A \u05e9\u05ea\u05d5\u05e8\u05ea"]);
});
