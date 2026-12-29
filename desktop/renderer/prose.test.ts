import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { apart, blocksOf, direction, inPieces, quoteParts } from "./prose.ts";
import type { Block } from "./prose.ts";

type Drawn = string | { code: string } | { bullets: Drawn[][] } | { numbered: [number, ...Drawn[]][] };

function drawn(blocks: Block[]): Drawn[] {
	return blocks.map((block) => {
		if (block.kind === "text") {
			return block.text;
		}
		if (block.kind === "code") {
			return { code: block.text };
		}
		const numbered = block.items.flatMap(({ number, blocks: inside }): [number, ...Drawn[]][] => (number === undefined ? [] : [[number, ...drawn(inside)]]));
		return numbered.length > 0 ? { numbered } : { bullets: block.items.map((item) => drawn(item.blocks)) };
	});
}

function lines(...written: string[]): string {
	return written.join("\n");
}

test("code between ``` marks is one block with its spaces, blank lines and line breaks, and the words around it are paragraphs", () => {
	assert.deepEqual(drawn(blocksOf(lines("It is written like this:", "```python", "for x in scores:", "    if x > 1:", "", "        total += x", "```", "Then print it."))), [
		"It is written like this:",
		{ code: "for x in scores:\n    if x > 1:\n\n        total += x" },
		"Then print it.",
	]);
	assert.deepEqual(drawn(blocksOf(lines("````md", "```", "x = 1", "```", "````"))), [{ code: "```\nx = 1\n```" }], "a longer mark holds shorter ones");
});

test("a source number or words on the lines of the ``` marks stay, above or below the code", () => {
	assert.deepEqual(drawn(blocksOf(lines("```python [3]", "x = scores[1]", "``` [1][2].", "Next."))), ["[3]", { code: "x = scores[1]" }, "[1][2].\nNext."]);
	assert.deepEqual(drawn(blocksOf(lines("``` The loop:", "x = 1", "```"))), ["The loop:", { code: "x = 1" }]);
});

test("a ``` that is never closed, or that opens and closes on one line, stays as written, and a finished block after it is still code", () => {
	assert.deepEqual(drawn(blocksOf(lines("```python", "for x in scores:", "    total += x [1]", "", "That adds them up [2]."))), ["```python\nfor x in scores:\n    total += x [1]", "That adds them up [2]."]);
	assert.deepEqual(drawn(blocksOf(lines("```python", "x = 1", "", "Then:", "```python", "y = 2", "```"))), ["```python\nx = 1", "Then:", { code: "y = 2" }]);
	assert.deepEqual(drawn(blocksOf(lines("```x = 1```", "", "Use ```y``` too."))), ["```x = 1```", "Use ```y``` too."]);
});

test("nothing after a ``` that is never closed is a list, blank lines or not, until a finished block", () => {
	assert.deepEqual(drawn(blocksOf(lines("```diff", "- old line here", "- second old line", "+ new line here", "", "- third old line", "- fourth old line"))), ["```diff\n- old line here\n- second old line\n+ new line here", "- third old line\n- fourth old line"]);
	assert.deepEqual(drawn(blocksOf(lines("1. Read it.", "2. Change it:", "   ```diff", "   - old line here", "   - second old line"))), [{ numbered: [[1, "Read it."], [2, "Change it:\n```diff\n- old line here\n- second old line"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("1. of May is a holiday.", "```", "2. x"))), ["1. of May is a holiday.\n```\n2. x"]);
	assert.deepEqual(drawn(blocksOf(lines("```diff", "- old line here", "", "```python", "x = 1", "```", "- it adds one", "- it prints"))), ["```diff\n- old line here", { code: "x = 1" }, { bullets: [["it adds one"], ["it prints"]] }]);
});

test("lines that start with a dash, a star or a number are one list each, blank lines between them included, and a list ends at the next line that is not indented", () => {
	assert.deepEqual(drawn(blocksOf(lines("Clay slows water down:", "- it is dense [1]", "", "- its pores are small [2]", "So little soaks in."))), ["Clay slows water down:", { bullets: [["it is dense [1]"], ["its pores are small [2]"]] }, "So little soaks in."]);
	assert.deepEqual(drawn(blocksOf(lines("* rain", "* snow"))), [{ bullets: [["rain"], ["snow"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("1. Measure the flow.", "2. Subtract the storm."))), [{ numbered: [[1, "Measure the flow."], [2, "Subtract the storm."]] }]);
	assert.deepEqual(drawn(blocksOf(lines("4. Measure the flow.", "", "4. Subtract the storm."))), [{ numbered: [[4, "Measure the flow."], [4, "Subtract the storm."]] }], "numbers stay as they were written");
	assert.deepEqual(drawn(blocksOf(lines("1. Read.", "2. Revise.", "- sleep well", "- eat well"))), [{ numbered: [[1, "Read."], [2, "Revise."]] }, { bullets: [["sleep well"], ["eat well"]] }]);
});

test("an indented line belongs to the item above it: a list in a list, a second paragraph, or code at its own indentation", () => {
	assert.deepEqual(
		drawn(blocksOf(lines("1. Read the gauges:", "   - upper gauge", "     - before noon", "   - lower gauge", "2. Add them up.", "", "   Skip a broken one.", "   ```python", "   for x in scores:", "       total += x", "```", "3. Divide."))),
		[
			{
				numbered: [
					[1, "Read the gauges:", { bullets: [["upper gauge", { bullets: [["before noon"]] }], ["lower gauge"]] }],
					[2, "Add them up.", "Skip a broken one.", { code: "for x in scores:\n    total += x" }],
					[3, "Divide."],
				],
			},
		],
	);
	assert.deepEqual(drawn(blocksOf(lines("- ```python", "for x in scores:", "    total += x", "  ```"))), [{ bullets: [[{ code: "for x in scores:\n    total += x" }]] }], "code written further left than its dash keeps its shape");
});

test("numbered steps with code or a paragraph between them keep their numbers", () => {
	assert.deepEqual(drawn(blocksOf(lines("1. Do this:", "```", "a", "```", "2. Then this:", "   1. first", "   2. second", "   3. third", "", "It takes a while.", "", "3. Stop."))), [
		{ numbered: [[1, "Do this:"]] },
		{ code: "a" },
		{ numbered: [[2, "Then this:", { numbered: [[1, "first"], [2, "second"], [3, "third"]] }]] },
		"It takes a while.",
		{ numbered: [[3, "Stop."]] },
	]);
	assert.deepEqual(drawn(blocksOf(lines("1. Read the gauges:", "   - upper gauge", "   - lower gauge"))), ["1. Read the gauges:", { bullets: [["upper gauge"], ["lower gauge"]] }], "a number on its own stays text and the list under it is still a list");
});

test("a dash starts a list when the line above ends in a colon, or words follow it and the line above is a finished sentence, and one on its own in front of a number does so only inside another list, not even under a colon", () => {
	assert.deepEqual(drawn(blocksOf(lines("The roots are:", "- 3", "- x"))), ["The roots are:", { bullets: [["3"], ["x"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("The root is: [1]", "", "- 3"))), ["The root is: [1]", "- 3"]);
	assert.deepEqual(drawn(blocksOf(lines("The change is:", "- 5 degrees"))), ["The change is:\n- 5 degrees"]);
	assert.deepEqual(drawn(blocksOf(lines("**Given:** [1]", "- 12 mm upstream", "- x"))), ["**Given:** [1]", { bullets: [["12 mm upstream"], ["x"]] }], "a worked example's words keep their ** marks");
	for (const above of ["There are limits.", "**There are limits.**", "There are limits. [1]", "There are limits [1][2].", "Limits?", "what helps?", "it helps!", "It says “there are limits.”"]) {
		assert.deepEqual(drawn(blocksOf(lines(above, "- 50 mg of nitrate", "- pH 7"))), [above, { bullets: [["50 mg of nitrate"], ["pH 7"]] }], above);
	}
	assert.deepEqual(drawn(blocksOf(lines("1. Kell", "   - 41.6 million in all", "2. Breck"))), [{ numbered: [[1, "Kell", { bullets: [["41.6 million in all"]] }], [2, "Breck"]] }]);
});

test("two or more dashes after a blank line, or with nothing above them, are a list however short their items are", () => {
	assert.deepEqual(drawn(blocksOf(lines("Python has these ready made", "", "- print()", "- len()"))), ["Python has these ready made", { bullets: [["print()"], ["len()"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("The war years", "", "- 1914", "", "- 1918"))), ["The war years", { bullets: [["1914"], ["1918"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("- A", "- T"))), [{ bullets: [["A"], ["T"]] }]);
	assert.deepEqual(drawn(blocksOf(lines("y = mx + b", "", "- m is the slope", "- b is the height at 0"))), ["y = mx + b", { bullets: [["m is the slope"], ["b is the height at 0"]] }]);
});

test("two or more dashes right under a title are a list, but dashes under words that may be the start of a sum stay as written, and so does a single one", () => {
	for (const title of ["Ice", "**Ice**", "Two kinds of ice [1]", "## Ice", "“Ice”"]) {
		assert.deepEqual(drawn(blocksOf(lines(title, "- sheds water [1]", "- is cold"))), [title, { bullets: [["sheds water [1]"], ["is cold"]] }], title);
	}
	assert.deepEqual(drawn(blocksOf(lines("1. Kell", "- wide lake", "- deep lake", "2. Breck"))), [{ numbered: [[1, "Kell"]] }, { bullets: [["wide lake"], ["deep lake"]] }, { numbered: [[2, "Breck"]] }]);
	for (const written of ["rainfall\n- evaporation\n- runoff", "rainfall [1]\n- evaporation [1]\n- runoff [2].", "12 mm of rain\n- 3 mm lost\n- 2 mm left", "**12.5 mm of rain**\n- 3 mm lost\n- 2 mm left", "**rainfall**\n- evaporation\n- runoff", "(rain + snow)\n- evaporation\n- runoff", "$500 revenue\n- $200 of costs\n- $50 of tax", "Total 10\n- 3\n- 2", "Recharge is rainfall\n- runoff [1].", "**Ice**\n- sheds water"]) {
		assert.deepEqual(drawn(blocksOf(written)), [written], written);
	}
	assert.deepEqual(drawn(blocksOf(lines("1. rainfall", "- evaporation", "- runoff", "2. Solve it."))), [{ numbered: [[1, "rainfall"]] }, "- evaporation\n- runoff", { numbered: [[2, "Solve it."]] }]);
	assert.deepEqual(drawn(blocksOf(lines("1. Write it out:", "   rainfall", "   - evaporation", "   - runoff", "2. Solve it."))), [{ numbered: [[1, "Write it out:\nrainfall\n- evaporation\n- runoff"], [2, "Solve it."]] }]);
});

test("a formula over several lines keeps every minus sign: dashes right under a line with an = that does not end in a colon are never a list", () => {
	for (const written of ["E = heat in\n- heat out\n- work done", "dS/dt = recharge\n- discharge", "So E = heat in.\n- heat out.\n- work done.", "Recharge = rainfall [1]\n+ snowmelt [1]\n- evaporation [2]\n- runoff [2]"]) {
		assert.deepEqual(drawn(blocksOf(written)), [written], written);
	}
	assert.deepEqual(drawn(blocksOf(lines("E = heat in", "- heat out", "", "- work done"))), ["E = heat in\n- heat out", "- work done"]);
	assert.deepEqual(drawn(blocksOf(lines("x = 10", "", "- 3", "", "- 2"))), ["x = 10", "- 3", "- 2"]);
	assert.deepEqual(drawn(blocksOf(lines("y = 3x", "", "- sin(x)", "- kx"))), ["y = 3x", "- sin(x)\n- kx"]);
	assert.deepEqual(drawn(blocksOf(lines("1. S = rainfall", "   - evaporation", "2. Solve it."))), [{ numbered: [[1, "S = rainfall\n- evaporation"], [2, "Solve it."]] }]);
	assert.deepEqual(drawn(blocksOf(lines("In y = mx + b:", "- m is the slope", "- b"))), ["In y = mx + b:", { bullets: [["m is the slope"], ["b"]] }]);
});

test("words that only look like a list or code stay as written", () => {
	for (const written of [
		"The exam is on\n3. of May.",
		"1. of May is a holiday.",
		"x = 10\n- 3\n- 2\n= 5",
		"y = 3x\n- sin(x)\n- kx",
		"5\n* 3\n= 15",
		"Start with 10.\n- 3\n- 2\n= 5",
		"- 5 degrees is colder than 0 [1].",
		"-5 degrees\n-3 degrees",
		"1.5 mm\n2.5 mm",
		"* p < 0.05",
		"* * *",
		"---",
		"-",
		"for x in scores:\n    total -= x\n    - x",
	]) {
		assert.deepEqual(drawn(blocksOf(written)), [written], written);
	}
	assert.deepEqual(drawn(blocksOf(lines("1. Read.", "2. Revise.", "3. Rest.", "", "The exam is on", "3. of May."))).slice(1), ["The exam is on\n3. of May."]);
});

test("a divider of spaced dashes or stars stays as written, however long, with or without a title after it, and the lists around it stay lists", () => {
	for (const mark of ["- ", "* ", "-\t", "-\u00a0"]) {
		for (const many of [3, 24, 12000]) {
			for (const title of ["", "Chapter 3 [1]"]) {
				const divider = `${mark.repeat(many)}${title}`;
				assert.deepEqual(blocksOf(divider), [{ kind: "text", text: divider }], `${JSON.stringify(mark)} ${String(many)} times before ${title}`);
			}
		}
	}
	assert.deepEqual(
		blocksOf("- the first point\n- the second point\n\n- - - -\n\n- the third point\n- the fourth point").map((block) => block.kind),
		["list", "text", "list"],
	);
	for (const around of [(divider: string) => `${divider}\n- the first point\n- the second point`, (divider: string) => `- the first point\n- the second point\n${divider}\n- the third point\n- the fourth point`]) {
		assert.deepEqual(blocksOf(around("- - -")).map((block) => block.kind), blocksOf(around("---")).map((block) => block.kind), "a list that touches a divider reads the same under either kind");
	}
	for (const kept of ["- - the first point\n- - the second point", "- -5 degrees\n- -7 degrees"]) {
		assert.deepEqual(blocksOf(kept).map((block) => block.kind), ["list"], kept);
	}
});

test("a very wide line in or above a list is read at once", () => {
	const began = performance.now();
	const above = `${" ".repeat(60_000)}x`;
	assert.deepEqual(drawn(blocksOf(lines(above, "- clay", "- sand"))), [lines(above, "- clay", "- sand")]);
	assert.deepEqual(drawn(blocksOf(lines("## 2. What feeds it", "- clay", "- sand"))), ["## 2. What feeds it", { bullets: [["clay"], ["sand"]] }]);
	assert.deepEqual(drawn(blocksOf(`- ${"a".repeat(60_000)}1`)), [`- ${"a".repeat(60_000)}1`]);
	assert.ok(performance.now() - began < 2000);
});

test("every recorded reply from Claude keeps all its words and marks in order", () => {
	const again = (blocks: Block[]): string => blocks.map((block) => (block.kind === "text" ? block.text : block.kind === "code" ? block.text : block.items.map((item) => `${item.number === undefined ? "" : `${String(item.number)}.`} ${again(item.blocks)}`).join("\n"))).join("\n");
	const bare = (text: string): string => text.replace(/^\s*```.*$|^\s*[-*] /gm, "").replace(/\s+/g, "");
	const folder = path.join(import.meta.dirname, "../../eval");
	let read = 0;
	for (const file of ["synthetic/replies/claude.json", "synthetic/replies/claude_guide.json", "examples/replies/claude.json"]) {
		const recorded = JSON.parse(readFileSync(path.join(folder, file), "utf8")) as { questions: Record<string, { reply: string[] }[]> };
		for (const reply of Object.values(recorded.questions).flat()) {
			const written = reply.reply.join("\n");
			assert.equal(bare(again(blocksOf(written))), bare(written));
			read += 1;
		}
	}
	assert.ok(read > 0);
});

test("the script with more words gives a text its direction, however long the words of the other are, a tie goes to its first letter, and a single letter, a name's ending or a name kept apart does not count", () => {
	const directions: Record<string, string> = {
		"كتاب (kitab) means \"book\" in English, and its plural is kutub.": "ltr",
		"pH הוא מדד לחומציות של תמיסה.": "rtl",
		"מים.pptx": "rtl",
		"ההבדל: evapotranspiration כולל גם transpiration וגם evaporation.": "rtl",
		"לפי Darcy, המהירות תלויה ב-hydraulic conductivity": "rtl",
		"מה ההבדל בין evapotranspiration ל-transpiration?": "rtl",
		"מה זה evapotranspiration?": "rtl",
		"איך מחשבים את ה-standard deviation?": "rtl",
		"הסבר לי על photosynthesis": "rtl",
		"ما هو photosynthesis؟": "rtl",
		"ما الفرق بين mitosis و meiosis؟": "rtl",
		"המהירות היא v = k * i / n": "rtl",
		"דו\"ח על base flow": "rtl",
		"שלום abcd": "rtl",
		"abcd שלום": "ltr",
		"x = ש": "ltr",
		"What is base flow?": "auto",
		"12.5": "auto",
		[`Open ${apart("הרצאה על מי תהום.pdf")}, page 2`]: "ltr",
	};
	for (const [text, expected] of Object.entries(directions)) {
		assert.equal(direction(text), expected, text);
	}
});

test("a name with marks for writing direction in it is kept apart, so it never turns the words around it", () => {
	const copied = "\u202anotes.pdf";
	const turned = "notes\u202e21.pdf";
	assert.deepEqual(inPieces(`From ${apart(copied)}, page 12`), ["From ", { name: copied, dir: "auto" }, ", page 12"]);
	assert.deepEqual(inPieces(`${apart(turned)}, ${apart("slides.pdf")}`), [{ name: turned, dir: "auto" }, ", slides.pdf"]);
	assert.deepEqual(inPieces(`Ask ${apart("מים\u2069 בקרקע")}: now`), ["Ask ", { name: "מים בקרקע", dir: "rtl" }, ": now"]);
	assert.equal(apart("notes.pdf"), "notes.pdf");
	for (const mark of ["\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e"]) {
		assert.deepEqual(inPieces(`From ${apart(`notes${mark}.pdf`)}, page 12`), ["From ", { name: `notes${mark}.pdf`, dir: "auto" }, ", page 12"], `U+${mark.charCodeAt(0).toString(16)}`);
	}
	for (const mark of ["\u2066", "\u2067", "\u2068", "\u2069"]) {
		assert.deepEqual(inPieces(`From ${apart(`notes${mark}.pdf`)}, page 12`), ["From ", { name: "notes.pdf", dir: "auto" }, ", page 12"], `U+${mark.charCodeAt(0).toString(16)}`);
	}
});

test("a text runs the way its own sentence does, whatever terms, names or quoted words of the other direction it holds", () => {
	const directions: Record<string, string> = {
		"ما هو ATP و NADH في mitochondria؟": "rtl",
		"ما هو ATP و NADH و FADH2 في glycolysis و Krebs cycle؟": "rtl",
		"اشرح theory of evolution by natural selection": "rtl",
		"الفرق بين light reactions و Calvin cycle في chloroplasts": "rtl",
		"ATP و NADH في mitochondria و cytoplasm": "rtl",
		"mRNA و tRNA و rRNA": "rtl",
		"DNA polymerase هو إنزيم يبني strand جديد من nucleotides": "rtl",
		"ما معنى the cell is the basic unit of life؟": "rtl",
		"المراحل الأربع هي: glycolysis ثم link reaction ثم Krebs cycle ثم oxidative phosphorylation.": "rtl",
		"בגליקוליזה glucose הופך ל-pyruvate ונוצרים ATP ו-NADH": "rtl",
		"מה זה NADH ו-FADH2 ב-electron transport chain?": "rtl",
		"NADH ו-FADH2 ב-mitochondria": "rtl",
		"چرخه Krebs cycle در mitochondria": "rtl",
		"The word كتاب means book.": "ltr",
		"What does «الكتاب على الطاولة في الغرفة» mean?": "ltr",
		"What does הספר על השולחן של המורה mean?": "ltr",
		"Translate: الكتاب على الطاولة الكبيرة": "ltr",
		"كتاب means book in Arabic, and its plural is kutub.": "ltr",
		"The sentence «ذهب الولد إلى المدرسة في الصباح» is in the past tense.": "ltr",
		"Osmosis (انتشار الماء عبر الغشاء) moves water.": "ltr",
		"Arabic roots: كتب، درس and قرأ": "ltr",
		"Lecture 3 - Cell membranes (الغشاء الخلوي).pdf": "ltr",
		"Arabic 101 - كتاب.pdf": "ltr",
		"الغشاء الخلوي.pdf": "rtl",
		"علم المياه (Hydrology) - ملخص.pdf": "rtl",
		"دورة كريبس Krebs cycle": "rtl",
		"Krebs cycle (دورة حمض الستريك)": "ltr",
		"glycolysis\nدورة كريبس\nالفسفرة التأكسدية": "rtl",
		"glycolysis\nKrebs cycle\nالفسفرة": "ltr",
		"דו\"ח על base flow ו-runoff": "rtl",
		"Lecture 3 - التنفس الخلوي (Respiration) v2.pptx": "ltr",
		"Overview نظرة عامة": "rtl",
		"BIO 101 / الأحياء 101": "ltr",
		"Summary of glycolysis and the Krebs cycle from كتاب في الأحياء": "ltr",
		"Hebrew object marker את": "ltr",
		"Hebrew object marker את explained.pdf": "ltr",
		"Week 4 - Definite article ال.pptx": "ltr",
		"Preposition في examples": "ltr",
		"Conjunction و usage": "ltr",
		"Difference between و & ف": "ltr",
		"Particle هل vs أ": "ltr",
		"Arabic pronouns هو vs هي": "ltr",
		"Pronouns (הוא, היא).pdf": "ltr",
		"Prepositions في and من": "ltr",
		"The letter و joins words": "ltr",
		"كتاب (kitāb): book, writing, scripture": "ltr",
		"سلام: peace, safety, greeting": "ltr",
		"שלום: peace, hello, goodbye": "ltr",
		"كتاب comes from the root k-t-b": "ltr",
		"שלום translates as peace or hello": "ltr",
		"كتاب, plural kutub": "ltr",
		"كتب - to write, يكتب - he writes, كاتب - writer": "ltr",
		"في means in and من means from": "ltr",
		"الله in English literature": "ltr",
		"شكرا! Thanks for your help today": "ltr",
		"Explain الفرق بين الخلية والنواة": "ltr",
		"Force (القوة) = mass (الكتلة) × acceleration (التسارع)": "ltr",
		"Mitochondria هي مصدر الطاقة في الخلية": "rtl",
		"Python משמש לכתיבת קוד": "rtl",
		"(ATP) مركب الطاقة": "rtl",
		"DNA کیا ہے": "rtl",
		"شرح light reactions of photosynthesis": "rtl",
	};
	for (const [text, expected] of Object.entries(directions)) {
		assert.equal(direction(text), expected, text);
	}
});

test("a name kept apart comes back as a piece of its own, with its direction and without the marks", () => {
	assert.deepEqual(inPieces(`Ask ${apart("מים")}: “${apart("pH הוא מדד")}”`), ["Ask ", { name: "מים", dir: "rtl" }, ": “", { name: "pH הוא מדד", dir: "rtl" }, "”"]);
	assert.deepEqual(inPieces("Ask Hydrology"), ["Ask Hydrology"]);
});

test("the cited words keep a slide's own lines, and a page's title and list items, while lines a page only wrapped are joined", () => {
	const slide = "Osmosis\nWater moves\tto a low water potential.\n\nA plant cell becomes plasmolysed";
	assert.deepEqual(quoteParts(slide, "slide"), ["Osmosis", "Water moves to a low water potential.", "A plant cell becomes plasmolysed"]);
	const page = "Active transport\nActive transport moves solutes against their gradient and needs\nATP. The pump moves three sodium ions out for each ATP used, and\ntwo in.\n1. Name the ions that the sodium-potassium pump moves out of a cell\n2. Name the ions it moves in";
	assert.deepEqual(quoteParts(page, "page"), [
		"Active transport",
		"Active transport moves solutes against their gradient and needs ATP. The pump moves three sodium ions out for each ATP used, and two in.",
		"1. Name the ions that the sodium-potassium pump moves out of a cell",
		"2. Name the ions it moves in",
	]);
	assert.deepEqual(quoteParts("Sodium,\npotassium,\ncalcium", "slide"), ["Sodium,", "potassium,", "calcium"]);
	assert.deepEqual(quoteParts("The river never ran dry,\nbecause groundwater fed it.\nShow the record.", "notes"), ["The river never ran dry, because groundwater fed it.", "Show the record."]);
	const columns = "Department of Physiology, University of Edrin, 12 Harbour Street, Edrin, and the Varrow Institute\nActive transport needs energy,\nusually supplied by the hy\u2010\ndrolysis of ATP. The best\nknown example is the pump in\nthe membrane of the cell.";
	assert.equal(quoteParts(columns, "page").length, 1);
	assert.deepEqual(quoteParts("the cell and\nin. This keeps the inside of the cell negative and ready to fire again.\n\nThe pump", "page"), ["the cell and in. This keeps the inside of the cell negative and ready to fire again.", "The pump"]);
	assert.deepEqual(quoteParts("Types\n\u2022Diffusion needs no energy\n\uf0b7 Active transport does", "page"), ["Types", "\u2022Diffusion needs no energy", "\uf0b7 Active transport does"]);
	for (const list of [["Ions", "\u2022 Sodium,", "\u2022 potassium,", "\u2022 calcium"], ["Which organelle makes ATP in cells?", "A. Nucleus", "B. Mitochondrion", "C. Ribosome"], ["Question 4", "a) Name the ions that move out", "b) Name the ions that move in"]]) {
		assert.deepEqual(quoteParts(list.join("\n"), "page"), list);
	}
	assert.deepEqual(quoteParts(" \n", "page"), []);
});

test("a formula written over several lines is one piece of its paragraph or item, whatever its lines start with, and one that is never closed changes nothing", () => {
	const formula = lines(String.raw`\[`, "  a = b", "  - c", "", "  1. d", String.raw`\]`);
	const joined = String.raw`\[ a = b - c  1. d \]`;
	assert.deepEqual(drawn(blocksOf(lines("It is", formula, "so there."))), [lines("It is", joined, "so there.")]);
	assert.deepEqual(drawn(blocksOf(lines("- The slope is", `  ${formula}`, "- Two")))[0], { bullets: [[lines("The slope is", joined)], ["Two"]] });
	assert.deepEqual(drawn(blocksOf(lines("```", formula, "```"))), [{ code: formula }]);
	for (const open of [lines(String.raw`Write \[ first.`, "", "- one", "- two"), lines(String.raw`a \[ b \( c \]`, "", "- one", "- two")]) {
		assert.deepEqual(drawn(blocksOf(open)), [open.split("\n")[0], { bullets: [["one"], ["two"]] }]);
	}
});

test("a formula in a Hebrew sentence does not turn it from left to right", () => {
	assert.equal(direction(`\u05d4\u05de\u05de\u05d5\u05e6\u05e2 ${String.raw`\(\operatorname{Var}(X) = \operatorname{Mean} \text{ of squares minus the square of the mean}\)`}`), "rtl");
});
