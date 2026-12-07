import assert from "node:assert/strict";
import { test } from "node:test";
import {
	decideMerge,
	gateComment,
	neverSettled,
	type Facts,
} from "./gate.ts";

const clean: Facts = {
	reviewedCommitIsNewest: true,
	draft: false,
	mergeable: "mergeable",
	check: "success",
	mainCheck: "success",
	mergedCheck: "success",
	mainMovedSinceMergedCheck: false,
	baseIsTheReviewedOne: true,
	ticketsAreTheReviewedOnes: true,
	tickets: [{ number: 12, signedOff: true, editedAfterSignOff: false }],
};

function reasonsFor(facts: Facts): string {
	const verdict = decideMerge(facts);
	return verdict.kind === "builder"
		? `${verdict.kind}: ${verdict.reasons.join(" ")}`
		: verdict.kind;
}

test("a reviewed, passing change for a signed-off ticket merges by itself", () => {
	assert.deepEqual(decideMerge(clean), { kind: "merge" });
});

test("a main branch that has never been checked does not hold a merge", () => {
	assert.deepEqual(decideMerge({ ...clean, mainCheck: "missing" }), {
		kind: "merge",
	});
});

test("a change that closes no ticket goes back to be signed off, not to the owner", () => {
	assert.match(reasonsFor({ ...clean, tickets: [] }), /^builder: It closes no ticket, so nobody signed this work off\. Sign off a ticket for it/);
});

test("a ticket that was never signed off goes back to be signed off", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [{ number: 12, signedOff: false, editedAfterSignOff: false }],
		}),
		/^builder: Ticket #12 is not labelled `ready`, so it was never signed off\. Sign it off, then push again\./,
	);
});

test("one unsigned ticket among several is enough to hold the merge", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [
				{ number: 12, signedOff: true, editedAfterSignOff: false },
				{ number: 13, signedOff: false, editedAfterSignOff: false },
			],
		}),
		/^builder: Ticket #13/,
	);
});

test("a ticket edited after sign-off goes back to be signed off again", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [{ number: 12, signedOff: true, editedAfterSignOff: true }],
		}),
		/^builder: Ticket #12 was edited after it was signed off.*Sign it off again/,
	);
});

test("nothing merges by itself while the main branch is failing", () => {
	assert.match(
		reasonsFor({ ...clean, mainCheck: "failure" }),
		/^builder: The main branch is failing its checks\. Nothing merges until it passes again: fix main first/,
	);
});

test("a change whose checks fail merged with the newest main goes back to the builder", () => {
	assert.match(
		reasonsFor({ ...clean, mergedCheck: "failure" }),
		/^builder: Its checks fail when it is merged with the main branch as it is now, or it does not merge with it cleanly\. Merge main into it/,
	);
});

test("a main branch that moved on after the merged checks passed sends it back to merge main again", () => {
	assert.match(
		reasonsFor({ ...clean, mainMovedSinceMergedCheck: true }),
		/^builder: The main branch has moved on since its checks passed merged with it\. Merge main into it again/,
	);
});

test("a change whose checks were never run merged with main goes back to run them, not to a merge", () => {
	assert.match(
		reasonsFor({ ...clean, mergedCheck: "missing" }),
		/^builder: Its checks were not run on it merged with the main branch.*Push again to run them\./,
	);
});

test("failing checks go back to the builder", () => {
	assert.match(
		reasonsFor({ ...clean, check: "failure" }),
		/^builder: The checks fail/,
	);
});

test("a conflict with the main branch goes back to the builder", () => {
	assert.match(
		reasonsFor({ ...clean, mergeable: "conflicting" }),
		/^builder: It conflicts/,
	);
});

test("a draft goes back to the builder", () => {
	assert.match(reasonsFor({ ...clean, draft: true }), /^builder: It is still a draft/);
});

test("every reason to hold a merge is listed together", () => {
	assert.match(
		reasonsFor({ ...clean, tickets: [], check: "failure" }),
		/^builder: It closes no ticket.*The checks fail/,
	);
});

test("the gate waits while anything is still unknown", () => {
	assert.deepEqual(decideMerge({ ...clean, check: "pending" }), { kind: "wait" });
	assert.deepEqual(decideMerge({ ...clean, check: "missing" }), { kind: "wait" });
	assert.deepEqual(decideMerge({ ...clean, mainCheck: "pending" }), {
		kind: "wait",
	});
	assert.deepEqual(decideMerge({ ...clean, mergeable: "unknown" }), {
		kind: "wait",
	});
});

test("a newer commit than the reviewed one stops the gate, whatever else is true", () => {
	assert.deepEqual(decideMerge({ ...clean, reviewedCommitIsNewest: false }), {
		kind: "superseded",
	});
});

test("a gate that never settles goes back to run the checks again, not to a merge and not to the owner", () => {
	const verdict = neverSettled();
	assert.equal(verdict.kind, "builder");
	assert.match(gateComment(verdict) ?? "", /^## Merge gate: back to the builder\n\n- The checks on its newest commit.*did not finish in time.*Push again, or re-run the checks/);
});

test("the gate says why it held a merge, and never sends one to the owner", () => {
	assert.match(
		gateComment(decideMerge({ ...clean, tickets: [] })) ?? "",
		/^## Merge gate: back to the builder\n\n- It closes no ticket/,
	);
	assert.match(
		gateComment(decideMerge({ ...clean, check: "failure" })) ?? "",
		/^## Merge gate: back to the builder\n\n- The checks fail/,
	);
	assert.match(gateComment(decideMerge(clean)) ?? "", /merged by itself/);
	assert.equal(gateComment({ kind: "wait" }), undefined);
	for (const facts of [{ ...clean, tickets: [] }, { ...clean, mainCheck: "failure" as const }, { ...clean, mergedCheck: "missing" as const }]) {
		assert.doesNotMatch(gateComment(decideMerge(facts)) ?? "", /owner/);
	}
});

test("a pull request moved to another base branch after its review does not merge", () => {
	assert.match(
		reasonsFor({ ...clean, baseIsTheReviewedOne: false }),
		/^builder: .*base branch changed after the review/,
	);
});

test("a pull request whose tickets changed after its review does not merge, and says why", () => {
	assert.match(
		reasonsFor({ ...clean, ticketsAreTheReviewedOnes: false }),
		/^builder: .*The tickets it closes, or their text, are not what its review judged/,
	);
	const said = gateComment(decideMerge({ ...clean, ticketsAreTheReviewedOnes: false })) ?? "";
	assert.doesNotMatch(said, /owner/);
	assert.match(said, /Push again, or change the line in its description that names the ticket\./);
	assert.doesNotMatch(said, /reviews it again by itself/);
});
