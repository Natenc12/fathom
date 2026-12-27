import assert from "node:assert/strict";
import { test } from "node:test";
import { couldNotStart, Helper, LibraryCalls } from "./main-helper.ts";

function printing(t: { after: (done: () => Promise<void>) => void }, script: string, told: string[] = []): Helper {
	const helper = new Helper({ command: process.execPath, args: ["-e", script], cwd: import.meta.dirname, env: process.env }, (message) => told.push(message));
	t.after(() => helper.stop());
	return helper;
}

test("lines from the helper that are not replies to a request are passed over, and the reply after them still arrives", async (t) => {
	const lines = ["a library printed this", '{"type":"reply","id":1,', "", "null", "[1]", '{"type":"note","id":1,"ok":true,"result":{}}', '{"type":"reply","id":1}', '{"type":"reply","id":null,"ok":false,"error":"no such line"}', '{"type":"reply","id":1,"ok":true,"result":{"classes":[]}}'];
	const helper = printing(t, `process.stdin.once("data", () => { process.stdout.write(${JSON.stringify(`${lines.join("\n")}\n`)}); }); process.stdin.on("end", () => process.exit());`);
	assert.deepEqual(await helper.request({ op: "list" }), { reply: { ok: true, result: { classes: [] }, error: null } });
});

test("a helper that only ever complained about a line it could not read counts as one that never started", async (t) => {
	const told: string[] = [];
	const helper = printing(t, `process.stdin.once("data", () => { process.stdout.write('{"type":"reply","id":null,"ok":false,"error":"no such line"}\\n', () => process.exit()); });`, told);
	assert.deepEqual(await helper.request({ op: "list" }), { stopped: couldNotStart });
	assert.deepEqual(told, [couldNotStart]);
});

function replying(result: unknown): LibraryCalls {
	return new LibraryCalls({ request: () => Promise.resolve({ reply: { ok: true, result, error: null } }) });
}

const hydrology = {
	name: "Hydrology",
	due: 0,
	minutes: 0,
	total: 3,
	total_minutes: 2,
	daily: 1,
	week: [{ date: "2026-12-26", label: "Sat", count: 0 }],
	next: { date: "2026-12-27", label: "tomorrow", count: 2 },
	minutes_for: [0],
	topics: [{ document_id: "d-1c0a", file: "watershed-notes.pdf", pages: 6, questions: 3, strength: 40, due: 0, left: 3, week: [0], next: { date: "2026-12-27", label: "tomorrow", count: 2 } }],
};

test("review: a class with nothing coming up is shown with no next day, beside one with a next day", async () => {
	const shown = await replying({ classes: [hydrology, { ...hydrology, name: "Cell Biology", next: null }] }).reviewOverview();
	assert.ok(shown.shown === "overview");
	assert.deepEqual(shown.classes.map(({ name, next }) => [name, next]), [["Hydrology", hydrology.next], ["Cell Biology", null]]);
});

for (const outcome of ["remembered", "missed"] as const) {
	test(`review: an answer checked as ${outcome} is shown with its quote and when it comes back`, async () => {
		const place = { question: 5, quote: "Base flow comes from groundwater.", file: "watershed-notes.pdf", unit: "page", days: 3 };
		const shown = await replying({ ...place, class: "Hydrology", outcome, page_or_slide: 3, passage_id: "p-1", part: null }).checkReview("Hydrology", 5, "Groundwater", "p-1");
		assert.deepEqual(shown, { ...place, shown: "result", className: "Hydrology", outcome, pageOrSlide: 3, passageId: "p-1" });
	});
}
