import assert from "node:assert/strict";
import { test } from "node:test";
import { merged, suggestFromFiles, suggestFromSource } from "./suggest.ts";

const page3 = {
	file: "watershed-notes.pdf",
	before: "3  Stream flow and its parts\n\nA hydrograph shows a stream's discharge over time.\n",
	marked: "Base flow is the part of stream flow that comes from\ngroundwater seeping into the channel, not from recent\nrain or snowmelt.",
	after: "\n\nQuick flow is the fast response to a storm:\nit rises and falls within hours or days.",
};

test("an empty chat suggests a main-ideas question per material, named from the file and not its extension, week or order", () => {
	assert.deepEqual(suggestFromFiles(["/Users/s/Course files/watershed-notes.pdf", "groundwater_week_5.pptx", "rivers-lab.pdf", "extra.pdf"]), [
		"What are the main ideas in watershed notes?",
		"What are the main ideas in groundwater?",
		"What are the main ideas in rivers lab?",
	]);
	assert.deepEqual(suggestFromFiles([]), []);
});

test("the number a copy's name ends with is left out of its suggested question", () => {
	assert.deepEqual(suggestFromFiles(["Lecture 5.pdf", "Lecture 5 (2).pdf"]), []);
	assert.deepEqual(suggestFromFiles(["watershed-notes (2).pdf", "watershed-notes.pdf", "groundwater week 5 (1) (2).pdf"]), [
		"What are the main ideas in watershed notes?",
		"What are the main ideas in groundwater?",
	]);
});

test("a file whose name only says what kind of file it is, which copy or when gives no question, and the next file does", () => {
	const saysNothing = [
		"Lecture 1 slides.pptx", "lecture_03_handout.pdf", "Final.pdf", "final_FINAL_v2 (1).pdf", "Copy of Lecture 5.pdf", "Lecture1Slides.pdf", "LectureNotes.pdf", "Chapter 3.pdf",
		"BIO101.pdf", "BIO 101 syllabus.pdf", "2024-03-12 notes.pdf", "Fall 2023 Midterm Solutions.pdf", "Lecture 5.1 slides.pdf", "IMG_2031.pdf", "Microsoft Word - Document1.pdf", "Part B.pdf", "1706.03762.pdf",
		"Chapter One.pdf", "mod 3.pdf", "Lab manual.pdf", "Reading list.pdf", "Essay rubric.pdf", "Template.pdf", "Volume 2.pdf", "Solutions.pdf", "Lecture 5 solutions.pdf",
	];
	for (const filename of saysNothing) {
		assert.deepEqual(suggestFromFiles([filename]), [], filename);
	}
	assert.deepEqual(suggestFromFiles([...saysNothing, "Week 2 - Infiltration.pdf"]), ["What are the main ideas in Infiltration?"]);
});

test("a name that says what the file is about keeps its question, also with a word like notes, final or second in it", () => {
	const subjects: Record<string, string> = {
		"Week 3 - Water balance slides.pptx": "Water balance slides",
		"CO2 notes.pdf": "CO2 notes",
		"The Second Sex.pdf": "The Second Sex",
		"Chapter 3 Enzymes.pdf": "Chapter 3 Enzymes",
		"01. Glaciers.pdf": "Glaciers",
		"Lecture 5.1 Glaciers.pdf": "Glaciers",
		"Lecture 12 \u2013 Entropy.pptx": "Entropy",
		"Biology 101.pdf": "Biology",
		"pH.pdf": "pH",
		"Week 2 - H2O.pdf": "H2O",
		"C++ notes.pdf": "C++ notes",
		"Intro to C#.pdf": "Intro to C#",
		"t-tests.pdf": "t tests",
		"Week 3 - Volume.pdf": "Volume",
		"Chapter 5 Solutions.pdf": "Chapter 5 Solutions",
		"ch07_current.pdf": "ch07 current",
		"wk 4 The Sun.pdf": "wk 4 The Sun",
		"\u05d7\u05dc\u05d7\u05d5\u05dc \u05d4\u05de\u05d9\u05dd.pdf": "\u05d7\u05dc\u05d7\u05d5\u05dc \u05d4\u05de\u05d9\u05dd",
	};
	for (const [filename, subject] of Object.entries(subjects)) {
		assert.deepEqual(suggestFromFiles([filename]), [`What are the main ideas in ${subject}?`], filename);
	}
});

test("a range of chapters stays whole in a suggested question, and the numbers of lectures, weeks and dates stay out of it", () => {
	const subjects: Record<string, string | undefined> = {
		"Biology textbook chapters 1-6.pdf": "Biology textbook chapters 1-6",
		"biology_textbook-chapters-1-6.pdf": "biology textbook chapters 1-6",
		"Biology textbook chapters 1 to 6.pdf": "Biology textbook chapters 1 to 6",
		"Biology textbook chapter 6.pdf": "Biology textbook chapter 6",
		"Chapters 5-6 Solutions.pdf": "Chapters 5-6 Solutions",
		"Lectures 1-3 Osmosis.pptx": "Osmosis",
		"Week 3-4 Osmosis.pptx": "Osmosis",
		"Week 3-4 notes.pdf": undefined,
		"Lectures 1 to 3 Osmosis.pptx": "Osmosis",
		"Lectures 1to3 Osmosis.pptx": "Osmosis",
		"Weeks 3 and 4 Osmosis.pptx": "Osmosis",
		"Weeks 3 & 4 Osmosis.pptx": "Osmosis",
		"Weeks 3 + 4 Osmosis.pptx": "Osmosis",
		"Weeks 3 or 4 Osmosis.pptx": "Osmosis",
		"Weeks 3 through 5 Osmosis.pptx": "Osmosis",
		"Lectures 1 thru 3 Osmosis.pptx": "Osmosis",
		"Week 3&4 Osmosis.pptx": "Osmosis",
		"Weeks 3 - 4 Osmosis.pptx": "Osmosis",
		"Weeks 3 \u2013 4 Osmosis.pptx": "Osmosis",
		"Weeks 1, 2 and 3 Osmosis.pptx": "Osmosis",
		"Enzymes parts 1 and 2.pdf": "Enzymes",
		"Lecture 5 - 3D printing.pptx": "3D printing",
		"Lecture 5 - 2026-02-11 Osmosis.pptx": "Osmosis",
		"Biology chapters 1 - 6.pdf": "Biology chapters 1 - 6",
		"Biology chapters 1 \u2013 6.pdf": "Biology chapters 1 \u2013 6",
		"Biology chapters 1 & 6.pdf": "Biology chapters 1 & 6",
		"Biology chapters 1 - 6 (2).pdf": "Biology chapters 1 - 6",
		"Biology chapters 1.1-1.6.pdf": "Biology chapters 1.1-1.6",
		"Biology-chapters-1-6-7.pdf": "Biology chapters 1-6-7",
		"Ch. 3-4 Osmosis.pdf": "Ch. 3-4 Osmosis",
		"Biology pages 998-1024.pdf": "Biology pages 998-1024",
		"World War 1914-1918.pdf": "World War 1914-1918",
		"Osmosis Feb 11 2026.pdf": "Osmosis Feb 11",
		"2026-02-11.pdf": undefined,
		"2026-02-11 Osmosis.pdf": "Osmosis",
		"Osmosis 2026-02-11.pdf": "Osmosis",
		"BIO201-07.pdf": undefined,
		"BIO201-07 Osmosis.pdf": "BIO201-07 Osmosis",
		"covid-19-notes.pdf": "covid 19 notes",
	};
	for (const [filename, subject] of Object.entries(subjects)) {
		assert.deepEqual(suggestFromFiles([filename]), subject === undefined ? [] : [`What are the main ideas in ${subject}?`], filename);
	}
});

test("a heading that only says what part of the file it stands over is no topic", () => {
	assert.deepEqual(suggestFromSource({ file: "s.pdf", before: "Aquifers\n\nLecture notes\n", marked: "x", after: "\n\nSummary\n" }, []), ["What does the material say about aquifers?"]);
	assert.deepEqual(suggestFromSource({ file: "s.pdf", before: "3.1 Solutions\n", marked: "x", after: "\n\nVolume\n\nThe Sun" }, []), [
		"What does the material say about solutions?",
		"What should I know about volume?",
		"Can you explain the Sun in simpler words?",
	]);
});

test("a follow-up is picked from the heading beside the cited passage, not from its sentences or the passage itself", () => {
	assert.deepEqual(suggestFromSource(page3, []), ["What does the material say about stream flow and its parts?"]);
});

test("headings on both sides are offered nearest first, and a heading the cited text already holds is left out", () => {
	const source = {
		file: "notes.pdf",
		before: "Aquifers\n\nRecharge and discharge\n",
		marked: "Recharge and discharge move water through the aquifer.",
		after: "\n\nBase flow\n\nSpecific yield\n\n12",
	};
	assert.deepEqual(suggestFromSource(source, []), [
		"What does the material say about base flow?",
		"What should I know about aquifers?",
		"Can you explain specific yield in simpler words?",
	]);
});

test("lines of an ordinary wrapped paragraph are never taken for headings", () => {
	const source = {
		file: "notes.pdf",
		before: "Streams carry water downhill and\nthe channel is shaped by flow\n",
		marked: "Base flow is the slow part.",
		after: "\nwhich is why rivers keep running in dry weeks\nand rain or snowmelt\n",
	};
	assert.deepEqual(suggestFromSource(source, []), []);
});

test("a slide with no neighbours or only bullets and page numbers suggests nothing", () => {
	assert.deepEqual(suggestFromSource({ file: "s.pptx", before: "", marked: "Why rivers keep running", after: "" }, []), []);
	assert.deepEqual(suggestFromSource({ file: "s.pptx", before: "• Groundwater\n7", marked: "x", after: "Page 8\n8 / 12" }, []), []);
});

test("a question already asked is not suggested again, whatever its capitals", () => {
	assert.deepEqual(suggestFromSource(page3, ["what does the material say about Stream flow and its parts?"]), []);
});

test("merging keeps the first of each repeated question in order and drops the asked ones", () => {
	assert.deepEqual(merged([["A?", "B?"], ["b?", "C?"]], ["a?"]), ["B?", "C?"]);
});
