import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { plain, rank } from "./palette.ts";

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

test("a prefix match comes before a word start, a substring and first letters, and ties keep their order", () => {
	const found = rank([{ label: "Cell Biology" }, { label: "Biochemistry" }, { label: "Microbiology" }, { label: "Bacterial insights" }], "bi");
	assert.deepEqual(labels(found), ["Biochemistry", "Cell Biology", "Microbiology", "Bacterial insights"]);
});

test("matching ignores capitals and drops entries that cannot match", () => {
	assert.deepEqual(labels(rank(items, "HYDRO")), ["Hydrology", "New chat in Hydrology"]);
	assert.deepEqual(labels(rank(items, "zzz")), []);
});

test("words match in any order, each at the start of a word or inside one, with marks around them ignored", () => {
	const chats = [{ label: "What is enzymes part 3?" }, { label: "What is enzymes part 1?" }, { label: "Coenzymes, part 3" }];
	assert.deepEqual(labels(rank(chats, "part 3 enzymes")), ["What is enzymes part 3?", "Coenzymes, part 3"]);
	assert.deepEqual(labels(rank(chats, "\u201cenzymes\u201d (3)?")), ["What is enzymes part 3?", "Coenzymes, part 3"]);
	assert.deepEqual(labels(rank([{ label: "Biology_textbook.pdf" }], "textbook biology")), ["Biology_textbook.pdf"]);
	assert.deepEqual(labels(rank(chats, "part 3 osmosis")), []);
	assert.deepEqual(labels(rank(chats, "?")), ["What is enzymes part 3?", "What is enzymes part 1?"]);
});

test("the very words come first, then the words in the order typed", () => {
	const found = rank([{ label: "Cell notes for biology" }, { label: "My cell biology" }, { label: "Cell biology 2" }, { label: "Cell Biology" }], "cell biology");
	assert.deepEqual(labels(found), ["Cell Biology", "Cell biology 2", "My cell biology", "Cell notes for biology"]);
});

test("a name where every typed word starts a word comes before one where a word is only inside", () => {
	assert.deepEqual(labels(rank([{ label: "Coenzymes, part 3" }, { label: "Enzymes, part 3" }], "part 3 enzymes")), ["Enzymes, part 3", "Coenzymes, part 3"]);
});

test("accents match however they are written, and words typed without them find them", () => {
	const files = [{ label: "Re\u0301sume\u0301.pdf" }, { label: "My R\u00e9sum\u00e9.pdf" }];
	for (const query of ["R\u00e9sum\u00e9", "re\u0301sume\u0301", "resume"]) {
		assert.deepEqual(labels(rank(files, query)), labels(files), query);
	}
	assert.deepEqual(labels(rank([{ label: "Resume.pdf" }], "r\u00e9sum\u00e9")), ["Resume.pdf"]);
});

test("letters scattered through a name are not a match", () => {
	const chats = [{ label: "What is respiration part 2?", hint: "Physical Chemistry" }];
	for (const query of ["atp", "what is art 2x", "wsp", "pcm"]) {
		assert.deepEqual(labels(rank(chats, query)), [], query);
	}
});

test("a question asked in a chat ranks below every name with the words, above one that only its hint matches, and not by first letters", () => {
	const entries = [{ label: "What is flow at base?", asked: true as const }, { label: "Week 1", hint: "Base flow" }, { label: "Notes on debased flows" }, { label: "Base flow", asked: true as const }];
	assert.deepEqual(labels(rank(entries, "base flow")), ["Notes on debased flows", "Base flow", "What is flow at base?", "Week 1"]);
	assert.deepEqual(labels(rank([{ label: "Base flow", asked: true }], "bf")), []);
});

test("a shortcut hint is searchable but ranks below a label match", () => {
	assert.deepEqual(labels(rank(items, "cmd")), ["New chat in Hydrology"]);
});

test("the marks that keep a Hebrew name apart in a label do not hide it from a search", () => {
	const label = "Ask \u2068\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd\u2069";
	assert.deepEqual(labels(rank([{ label: "Home" }, { label: "A \u05e9\u05ea\u05d5\u05e8\u05ea" }, { label }], "\u05ea\u05d5\u05e8\u05ea")), [label, "A \u05e9\u05ea\u05d5\u05e8\u05ea"]);
});

test("Arabic, Persian and Hebrew words are found however their letters and vowel marks are typed, by the table the search in the files is tested with too", () => {
	const table = path.join(import.meta.dirname, "../../tests/gct/search/letter_forms.json");
	const { same, different } = JSON.parse(readFileSync(table, "utf8")) as { same: string[][]; different: [string, string][] };
	for (const [folded = "", ...written] of same) {
		for (const each of written) {
			assert.equal(plain(each), folded, each);
			for (const typed of [folded, ...written]) {
				assert.deepEqual(labels(rank([{ label: "Home" }, { label: `Week 2 ${each}.pdf` }], typed)), [`Week 2 ${each}.pdf`], `${typed} finds ${each}`);
			}
		}
	}
	for (const [one, other] of different) {
		assert.deepEqual(labels(rank([{ label: one }], other)), [], `${other} does not find ${one}`);
	}
});

test("an Arabic word is found behind its article or a letter joined to it", () => {
	const names = ["الخلية", "والخلية", "بخلية", "للخلية"].map((label) => ({ label }));
	assert.deepEqual(labels(rank([...names, { label: "الكلية" }], "خليه")), labels(names));
});
