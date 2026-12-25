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
