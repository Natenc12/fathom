import assert from "node:assert/strict";
import { test } from "node:test";
import { checkState, factsFrom, mergedCheckFrom, pullRequestFrom } from "./github.ts";

function labelled(name: string, createdAt: string): unknown {
	return { createdAt, label: { name } };
}

function ticket(overrides: Record<string, unknown>): unknown {
	return {
		number: 12,
		repository: { nameWithOwner: "owner/demo" },
		title: "Show the total",
		body: "## Decisions\n- Totals are shown in euros.",
		lastEditedAt: null,
		labels: { nodes: [{ name: "ready" }, { name: "in-progress" }] },
		timelineItems: {
			nodes: [
				labelled("needs-triage", "2026-01-01T09:00:00Z"),
				labelled("ready", "2026-01-02T09:00:00Z"),
				labelled("in-progress", "2026-01-03T09:00:00Z"),
			],
		},
		...overrides,
	};
}

function answer(overrides: Record<string, unknown>, tickets: unknown[]): unknown {
	return {
		data: {
			repository: {
				nameWithOwner: "owner/demo",
				pullRequest: {
					isDraft: false,
					mergeable: "MERGEABLE",
					headRefOid: "abc123",
					baseRefName: "main",
					baseRef: { target: { oid: "main1" } },
					closingIssuesReferences: { nodes: tickets },
					comments: { nodes: [] },
					...overrides,
				},
			},
		},
	};
}

function runs(...entries: [string, string, string | null][]): unknown {
	return {
		check_runs: entries.map(([name, status, conclusion]) => ({
			name,
			status,
			conclusion,
		})),
	};
}

const passed = runs(["check", "completed", "success"]);

const mergedPassed = { result: "success", testedMain: "main1" };

test("a pull request is read from GitHub's answer", () => {
	assert.deepEqual(pullRequestFrom(answer({}, [ticket({})])), {
		draft: false,
		mergeable: "mergeable",
		newestCommit: "abc123",
		baseBranch: "main",
		newestMainCommit: "main1",
		tickets: [{ number: 12, signedOff: true, editedAfterSignOff: false }],
		ticketsHere: [12],
		ticketText: "Show the total\n\n## Decisions\n- Totals are shown in euros.",
		ruledForTheOwner: false,
	});
});

test("only a review comment by GitHub Actions counts as a ruling that the pull request is for the owner", () => {
	const said = (login: string, body: string): unknown =>
		answer({ comments: { nodes: [{ author: { login }, body }] } }, []);

	assert.equal(pullRequestFrom(said("github-actions", "## Review: for the owner\n\nx")).ruledForTheOwner, true);
	assert.equal(pullRequestFrom(said("owner", "## Review: for the owner\n\nx")).ruledForTheOwner, false);
	assert.equal(pullRequestFrom(said("github-actions", "## Review: denied\n\nx")).ruledForTheOwner, false);
	assert.throws(() => pullRequestFrom(answer({ comments: undefined }, [])));
});

test("a draft, a conflict and a state GitHub has not worked out are all read", () => {
	assert.equal(pullRequestFrom(answer({ isDraft: true }, [])).draft, true);
	assert.equal(
		pullRequestFrom(answer({ mergeable: "CONFLICTING" }, [])).mergeable,
		"conflicting",
	);
	assert.equal(
		pullRequestFrom(answer({ mergeable: "UNKNOWN" }, [])).mergeable,
		"unknown",
	);
});

test("a ticket in another repository is judged but is not one of the tickets here", () => {
	const read = pullRequestFrom(
		answer({}, [
			ticket({}),
			ticket({ number: 7, repository: { nameWithOwner: "owner/elsewhere" } }),
			ticket({ number: 13 }),
		]),
	);

	assert.deepEqual(
		read.tickets.map((judged) => judged.number),
		[12, 7, 13],
	);
	assert.deepEqual(read.ticketsHere, [12, 13]);
});

test("a ticket without the ready label is not signed off", () => {
	const [read] = pullRequestFrom(
		answer({}, [ticket({ labels: { nodes: [{ name: "needs-triage" }] } })]),
	).tickets;

	assert.deepEqual(read, { number: 12, signedOff: false, editedAfterSignOff: false });
});

test("an edit before sign-off is fine and an edit after it is not", () => {
	const before = pullRequestFrom(
		answer({}, [ticket({ lastEditedAt: "2026-01-02T08:59:59Z" })]),
	).tickets[0];
	const after = pullRequestFrom(
		answer({}, [ticket({ lastEditedAt: "2026-01-02T09:00:01Z" })]),
	).tickets[0];

	assert.equal(before?.editedAfterSignOff, false);
	assert.equal(after?.editedAfterSignOff, true);
});

test("the newest sign-off is the one that counts", () => {
	const [read] = pullRequestFrom(
		answer({}, [
			ticket({
				lastEditedAt: "2026-01-05T09:00:00Z",
				timelineItems: {
					nodes: [
						labelled("ready", "2026-01-02T09:00:00Z"),
						labelled("ready", "2026-01-06T09:00:00Z"),
					],
				},
			}),
		]),
	).tickets;

	assert.equal(read?.editedAfterSignOff, false);
});

test("an edited ticket whose sign-off cannot be found counts as edited after it", () => {
	const [read] = pullRequestFrom(
		answer({}, [
			ticket({
				lastEditedAt: "2026-01-05T09:00:00Z",
				timelineItems: { nodes: [] },
			}),
		]),
	).tickets;

	assert.equal(read?.editedAfterSignOff, true);
});

test("an answer that is not what was asked for is refused", () => {
	assert.throws(() => pullRequestFrom({ data: { repository: null } }));
	assert.throws(() => pullRequestFrom(answer({ headRefOid: undefined }, [])));
});

test("the state of the checks is read from the run named check", () => {
	assert.equal(checkState(passed), "success");
	assert.equal(checkState(runs(["check", "completed", "failure"])), "failure");
	assert.equal(checkState(runs(["check", "completed", "cancelled"])), "failure");
	assert.equal(checkState(runs(["check", "in_progress", null])), "pending");
	assert.equal(checkState(runs(["review", "completed", "success"])), "missing");
	assert.equal(checkState(runs()), "missing");
	assert.equal(
		checkState(
			runs(["check", "completed", "success"], ["check", "completed", "failure"]),
		),
		"failure",
	);
});

test("the facts put the pull request and both sets of checks together", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.deepEqual(factsFrom(pullRequest, "abc123", passed, runs(), mergedPassed), {
		reviewedCommitIsNewest: true,
		draft: false,
		mergeable: "mergeable",
		check: "success",
		mainCheck: "missing",
		mergedCheck: "success",
		mainMovedSinceMergedCheck: false,
		tickets: [{ number: 12, signedOff: true, editedAfterSignOff: false }],
	});
});

test("a commit pushed after the review is noticed", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.equal(
		factsFrom(pullRequest, "older", passed, passed, mergedPassed).reviewedCommitIsNewest,
		false,
	);
});

test("checks that have not started on the newest commit count as still running", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.equal(
		factsFrom(pullRequest, "abc123", runs(), passed, mergedPassed).check,
		"pending",
	);
});

test("the checks merged with main count only when they passed and say which main they ran on", () => {
	assert.equal(mergedCheckFrom(mergedPassed), "success");
	assert.equal(mergedCheckFrom({ result: "failure", testedMain: "main1" }), "failure");
	assert.equal(mergedCheckFrom({ result: "failure", testedMain: "" }), "failure");
	assert.equal(mergedCheckFrom({ result: "success", testedMain: "" }), "missing");
	assert.equal(mergedCheckFrom({ result: "skipped", testedMain: "" }), "missing");
	assert.equal(mergedCheckFrom({ result: "cancelled", testedMain: "main1" }), "missing");
	assert.equal(mergedCheckFrom({ result: "", testedMain: "" }), "missing");
});

test("a main branch that moved on after the merged checks ran is noticed", () => {
	const pullRequest = pullRequestFrom(
		answer({ baseRef: { target: { oid: "main2" } } }, [ticket({})]),
	);

	assert.equal(
		factsFrom(pullRequest, "abc123", passed, passed, mergedPassed)
			.mainMovedSinceMergedCheck,
		true,
	);
	assert.equal(
		factsFrom(pullRequest, "abc123", passed, passed, {
			result: "success",
			testedMain: "main2",
		}).mainMovedSinceMergedCheck,
		false,
	);
});
