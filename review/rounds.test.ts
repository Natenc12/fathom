import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash } from "./github.ts";
import { comment, decide, type Finding } from "./reviewer.ts";
import {
	bodyAt,
	earlierReviews,
	inputsHash,
	marker,
	planRound,
	recordedIn,
	recordFor,
	ticketChanges,
	type Judged,
	type PostedComment,
	type Recorded,
	type TicketHistory,
} from "./rounds.ts";

const defect: Finding = {
	requirement: "defect",
	evidence: "src/average.ts:3",
	explanation: "The function returns the sum.",
};

const recorded: Recorded = {
	head: "a".repeat(40),
	inputs: "b".repeat(64),
	ticket: "c".repeat(64),
	outcome: "deny",
	clean: false,
	read: "2026-03-01T10:00:00.000Z",
};

const denial = comment(decide({ findings: [defect] }, []));

function byReviewer(body: string): PostedComment {
	return { byReviewer: true, body };
}

function posted(text: string, record: Recorded): string {
	return `${text}\n\n${marker(record)}`;
}

test("what a verdict judged is recorded in its comment and read back", () => {
	assert.deepEqual(recordedIn(posted(denial, recorded)), recorded);
	assert.deepEqual(recordedIn(`${posted(denial, recorded)}\r\n`), recorded);
	assert.equal(recordedIn(denial), undefined);
});

test("a record that claims a pass is never read, since a pass leaves no record", () => {
	const claimed = marker(recorded).replace("outcome=deny", "outcome=pass");

	assert.match(claimed, /outcome=pass/);
	assert.equal(recordedIn(`${denial}\n\n${claimed}`), undefined);
	assert.equal(recordedIn(`${denial}\n\n${claimed.replace("clean=false", "clean=true")}`), undefined);
});

test("a record anywhere but the last line of the comment is not read, so a quoted one cannot pass for it", () => {
	const quoted = comment(
		decide({ findings: [{ ...defect, evidence: marker(recorded), explanation: marker(recorded) }] }, []),
	);

	assert.equal(recordedIn(quoted), undefined);
	assert.equal(recordedIn(`${marker(recorded)}\n\nLater text.`), undefined);
});

test("only a pass leaves no record, and the record says whether anything is left to fix", () => {
	const facts = { head: recorded.head, inputs: recorded.inputs, ticket: recorded.ticket, read: recorded.read };

	assert.equal(recordFor({ kind: "pass" }, facts), undefined);
	assert.deepEqual(recordFor(decide({ findings: [defect] }, []), facts), { ...facts, outcome: "deny", clean: false });
	assert.deepEqual(recordFor(decide({ findings: [] }, ["docs/vision.md"]), facts), { ...facts, outcome: "owner", clean: true });
	assert.deepEqual(recordFor(decide({ findings: [defect] }, ["docs/vision.md"]), facts), { ...facts, outcome: "owner", clean: false });
});

test("the earlier verdicts are the reviewer's own verdict comments, oldest first, without their records", () => {
	const ask = comment(decide({ findings: [{ ...defect, requirement: "unsettled" }] }, []));
	const owner = comment(decide({ findings: [] }, ["docs/vision.md"]));
	const second = { ...recorded, head: "d".repeat(40) };

	const earlier = earlierReviews([
		byReviewer(denial),
		byReviewer("## Merge gate: back to the builder\n\n- The checks fail on its newest commit."),
		{ byReviewer: false, body: posted(ask, second) },
		byReviewer(posted(ask, recorded)),
		byReviewer(posted(owner, second)),
	]);

	assert.deepEqual(earlier, [
		{ text: denial, recorded: undefined },
		{ text: ask, recorded },
		{ text: owner, recorded: second },
	]);
});

test("the model is not asked again when what it judges is what its last verdict judged", () => {
	const earlier = earlierReviews([byReviewer(posted(denial, recorded))]);

	assert.deepEqual(planRound(earlier, recorded.inputs), { kind: "unchanged", recorded });
	assert.deepEqual(planRound(earlier, "e".repeat(64)), { kind: "review" });
	assert.deepEqual(planRound([], recorded.inputs), { kind: "review" });
});

test("only the last verdict counts, and a record not written by the reviewer counts for nothing", () => {
	const newer = { ...recorded, inputs: "e".repeat(64) };

	assert.deepEqual(
		planRound(earlierReviews([byReviewer(posted(denial, recorded)), byReviewer(posted(denial, newer))]), recorded.inputs),
		{ kind: "review" },
	);
	assert.deepEqual(
		planRound(earlierReviews([byReviewer(posted(denial, recorded)), byReviewer(denial)]), recorded.inputs),
		{ kind: "review" },
	);
	assert.deepEqual(
		planRound(earlierReviews([{ byReviewer: false, body: posted(denial, recorded) }]), recorded.inputs),
		{ kind: "review" },
	);
});

const judged: Judged = {
	diff: "+export const total = 1;\n",
	ticketText: "Show the total\n\n## Decisions\n- Totals are shown in euros.",
	rules: [["vision.md", "The vision.\n"]],
	reviewerCode: [["review/reviewer.ts", "export {};\n"]],
	instructions: "You are the reviewer.",
};

test("the inputs are the diff, the ticket, the rules and the reviewer itself, and a change to any one of them counts", () => {
	assert.equal(inputsHash(judged), inputsHash({ ...judged }));
	assert.match(inputsHash(judged), /^[0-9a-f]{64}$/);
	for (const changed of [
		{ ...judged, diff: "+export const total = 2;\n" },
		{ ...judged, ticketText: "Show the total\n\n## Decisions\n- Totals are shown in dollars." },
		{ ...judged, rules: [["vision.md", "Another vision.\n"]] as const },
		{ ...judged, reviewerCode: [["review/reviewer.ts", "export const changed = true;\n"]] as const },
		{ ...judged, instructions: "You are another reviewer." },
	]) {
		assert.notEqual(inputsHash(changed), inputsHash(judged));
	}
});

const ticket: TicketHistory = {
	number: 12,
	body: "## Decisions\n- Totals are shown in dollars.",
	createdAt: "2026-01-01T09:00:00Z",
	lastEditedAt: "2026-03-02T09:00:00Z",
	edits: [
		{ editedAt: "2026-03-02T09:00:00Z", body: "## Decisions\n- Totals are shown in dollars." },
		{ editedAt: "2026-02-01T09:00:00Z", body: "## Decisions\n- Totals are shown in euros." },
		{ editedAt: "2026-01-01T09:00:00Z", body: "## Decisions" },
	],
};

test("a ticket's body as it was at a review is read from its edits", () => {
	assert.equal(bodyAt(ticket, recorded.read), "## Decisions\n- Totals are shown in euros.");
	assert.equal(bodyAt(ticket, "2026-01-15T00:00:00Z"), "## Decisions");
	assert.equal(bodyAt(ticket, "2026-04-01T00:00:00Z"), ticket.body);
	assert.equal(bodyAt(ticket, "2025-12-31T00:00:00Z"), undefined);
	assert.equal(bodyAt({ ...ticket, edits: [], lastEditedAt: null }, recorded.read), ticket.body);
	assert.equal(bodyAt({ ...ticket, edits: [], lastEditedAt: null, createdAt: "2026-03-05T00:00:00Z" }, recorded.read), undefined);
	assert.equal(bodyAt({ ...ticket, edits: [] }, recorded.read), undefined);
	assert.equal(bodyAt({ ...ticket, body: "Edited again, and the history has not caught up." }, recorded.read), undefined);
	assert.equal(bodyAt({ ...ticket, edits: [ticket.edits[0], { editedAt: "2026-02-01T09:00:00Z", body: null }] as TicketHistory["edits"] }, recorded.read), undefined);
});

function lines(before: string, after: string): string {
	return `-${before}\n+${after}\n`;
}

test("the reviewer is told what changed in the ticket since its last review, or when that cannot be known", () => {
	const ticketText = `Show the total\n\n${ticket.body}`;

	assert.equal(
		ticketChanges([ticket], ticketText, { ...recorded, ticket: textHash(ticketText) }, lines),
		"The ticket text is unchanged since your last review.\n",
	);

	const changed = ticketChanges([ticket], ticketText, recorded, lines);
	assert.match(changed, /^The ticket text changed since your last review\./);
	assert.match(changed, /## Ticket #12\n\n```diff\n-## Decisions\n- Totals are shown in euros\.\n\+## Decisions\n- Totals are shown in dollars\.\n```/);

	const unknown = ticketChanges([{ ...ticket, edits: [] }], ticketText, recorded, lines);
	assert.match(unknown, /## Ticket #12\n\nIts text at your last review is not known\. It was last edited at 2026-03-02T09:00:00Z\. Read all of it as new\./);
});
