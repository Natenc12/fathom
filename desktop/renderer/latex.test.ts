import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { formulasIn, hasFormula, inPlainWords } from "./latex.ts";

const readTheSame = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../tests/formulas.json"), "utf8")) as { written: string; plain: string }[];

test("a formula reads as text a person can follow wherever it cannot be drawn, the same as the Python helper reads it", () => {
	assert.ok(readTheSame.length > 10);
	for (const { written, plain } of readTheSame) {
		assert.equal(inPlainWords(written), plain);
	}
});

test("money, ordinary brackets, a Windows path, a lone mark and a citation number are not formulas", () => {
	for (const words of ["It costs $5 and $10.", "Sum (or total) of scores[1] [2].", "C:\\(new) folder", "Write \\( to open one.", "a \\) b \\( c", "\\[ x \\)", "Next line \\\\(here\\\\)"]) {
		assert.equal(hasFormula(words), false, words);
		assert.deepEqual(formulasIn(words), [words]);
		assert.equal(inPlainWords(words), words);
	}
});

test("a formula on its own line keeps the full stop and the citation numbers written after it, and one in a line leaves them to the sentence", () => {
	assert.deepEqual(formulasIn(String.raw`So \(x = 2\) [1]. Then \[ y = 3 \] [1] [2]. Now stop.`), ["So ", { tex: "x = 2", display: false }, " [1]. Then", { tex: " y = 3 .", display: true }, "[1][2]Now stop."]);
	assert.deepEqual(formulasIn(String.raw`\[ y = 3 \].5 is left`), [{ tex: " y = 3 ", display: true }, ".5 is left"]);
	assert.deepEqual(formulasIn(String.raw`\(a\)\(a\)`), [{ tex: "a", display: false }, { tex: "a", display: false }]);
});
