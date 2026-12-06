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
	tickets: [{ number: 12, signedOff: true, editedAfterSignOff: false }],
};

function reasonsFor(facts: Facts): string {
	const verdict = decideMerge(facts);
	return verdict.kind === "owner" || verdict.kind === "builder"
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

test("a change that closes no ticket goes to the owner", () => {
	assert.match(reasonsFor({ ...clean, tickets: [] }), /^owner: It closes no ticket/);
});

test("a ticket that was never signed off goes to the owner", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [{ number: 12, signedOff: false, editedAfterSignOff: false }],
		}),
		/^owner: Ticket #12 is not labelled `ready`/,
	);
});

test("one unsigned ticket among several is enough to go to the owner", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [
				{ number: 12, signedOff: true, editedAfterSignOff: false },
				{ number: 13, signedOff: false, editedAfterSignOff: false },
			],
		}),
		/^owner: Ticket #13/,
	);
});

test("a ticket edited after sign-off goes to the owner", () => {
	assert.match(
		reasonsFor({
			...clean,
			tickets: [{ number: 12, signedOff: true, editedAfterSignOff: true }],
		}),
		/^owner: Ticket #12 was edited after it was signed off/,
	);
});

test("nothing merges by itself while the main branch is failing", () => {
	assert.match(
		reasonsFor({ ...clean, mainCheck: "failure" }),
		/^owner: The main branch is failing/,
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

test("a change whose checks were never run merged with main goes to the owner, not to a merge", () => {
	assert.match(
		reasonsFor({ ...clean, mergedCheck: "missing" }),
		/^owner: Its checks were not run on it merged with the main branch/,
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

test("the owner hears the builder's problems too when both apply", () => {
	assert.match(
		reasonsFor({ ...clean, tickets: [], check: "failure" }),
		/^owner: It closes no ticket.*The checks fail/,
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

test("a gate that never settles goes to the owner, not to a merge", () => {
	assert.equal(neverSettled().kind, "owner");
});

test("the gate says who it is waiting for and why", () => {
	assert.match(
		gateComment(decideMerge({ ...clean, tickets: [] })) ?? "",
		/^## Merge gate: needs the owner\n\n- It closes no ticket/,
	);
	assert.match(
		gateComment(decideMerge({ ...clean, check: "failure" })) ?? "",
		/^## Merge gate: back to the builder\n\n- The checks fail/,
	);
	assert.match(gateComment(decideMerge(clean)) ?? "", /merged by itself/);
	assert.equal(gateComment({ kind: "wait" }), undefined);
});
