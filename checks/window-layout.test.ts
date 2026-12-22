import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { browserMissing, chromePath, withWindow } from "./window-browser/browser.ts";

const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;

const boardWindow = { width: 1040, height: 1024 };

test("the Ask conversation and its message box are 600px wide and line up, as the approved Ask board draws them", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=big&replies=12",
		async (page) => {
			if (!(await page.evaluate<boolean>(`document.querySelector("[role=tab][aria-label=Files]") !== null`))) {
				await page.click(`[...document.querySelectorAll(".class-toggle")].find((e) => e.textContent.trim().startsWith("Hydrology"))`);
			}
			await page.click(`[...document.querySelectorAll(".chat-row")].find((e) => e.textContent.trim().startsWith("What is base flow"))`);
			await page.waitFor("document.querySelectorAll('.replies > li').length >= 12");
			const edges = await page.evaluate<{ conversation: { left: number; width: number }; messageBox: { left: number; width: number } }>(
				`(() => { const edges = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, width: r.width }; }; return { conversation: edges("#conversation ol.replies"), messageBox: edges("#conversation .composer .box") }; })()`,
			);
			assert.equal(edges.conversation.width, 600, "the conversation is 600px wide");
			assert.equal(edges.messageBox.width, 600, "the message box is 600px wide");
			assert.equal(edges.messageBox.left, edges.conversation.left, "the message box lines up with the conversation");
		},
		boardWindow,
	),
);
