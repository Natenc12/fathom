import assert from "node:assert/strict";
import { test } from "node:test";
import { decideMerge } from "./gate.ts";
import {
	checkState,
	factsFrom,
	mergedCheckFrom,
	pullRequestFrom,
	pullRequestsToReviewAgain,
	textHash,
	roundFrom,
	whyNotReview,
	type Round,
} from "./github.ts";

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
					additions: 30,
					deletions: 10,
					files: { nodes: [{ path: "src/total.ts", additions: 30, deletions: 10 }] },
					closingIssuesReferences: { nodes: tickets },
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

const limit = 300;

const judged = {
	head: "abc123",
	ticket: textHash("Show the total\n\n## Decisions\n- Totals are shown in euros."),
};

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
		countedLines: 40,
	});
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
	assert.throws(() => pullRequestFrom(answer({ additions: undefined }, [])));
	assert.throws(() => pullRequestFrom(answer({ files: { nodes: [{ path: "a.ts", additions: "3", deletions: 0 }] } }, [])));
});

test("the lines a pull request changes are counted from GitHub's answer, leaving out tests, lock files and generated files", () => {
	const read = pullRequestFrom(
		answer(
			{
				additions: 930,
				deletions: 530,
				files: {
					nodes: [
						{ path: "src/total.ts", additions: 100, deletions: 20 },
						{ path: "src/total.test.ts", additions: 300, deletions: 10 },
						{ path: "package-lock.json", additions: 500, deletions: 500 },
						{ path: "src/schema.generated.ts", additions: 30, deletions: 0 },
					],
				},
			},
			[ticket({})],
		),
	);
	assert.equal(read.countedLines, 120);
});

test("a pull request over the project's line limit does not merge, and the limit is the project's own", () => {
	const big = pullRequestFrom(
		answer({ additions: 400, deletions: 0, files: { nodes: [{ path: "src/total.ts", additions: 400, deletions: 0 }] } }, [ticket({})]),
	);
	const facts = (lineLimit: number) => factsFrom(big, "abc123", passed, passed, mergedPassed, "main", judged, lineLimit);
	const held = decideMerge(facts(300));
	assert.match(held.kind === "builder" ? held.reasons.join(" ") : held.kind, /It is too big to merge: it changes 400 lines/);
	assert.deepEqual(decideMerge(facts(400)), { kind: "merge" });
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

	assert.deepEqual(factsFrom(pullRequest, "abc123", passed, runs(), mergedPassed, "main", judged, limit), {
		reviewedCommitIsNewest: true,
		draft: false,
		mergeable: "mergeable",
		check: "success",
		mainCheck: "missing",
		mergedCheck: "success",
		mainMovedSinceMergedCheck: false,
		baseIsTheReviewedOne: true,
		ticketsAreTheReviewedOnes: true,
		tickets: [{ number: 12, signedOff: true, editedAfterSignOff: false }],
		countedLines: 40,
		lineLimit: 300,
	});
});

test("a commit pushed after the review is noticed", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.equal(
		factsFrom(pullRequest, "older", passed, passed, mergedPassed, "main", judged, limit).reviewedCommitIsNewest,
		false,
	);
});

test("checks that have not started on the newest commit count as still running", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.equal(
		factsFrom(pullRequest, "abc123", runs(), passed, mergedPassed, "main", judged, limit).check,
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
		factsFrom(pullRequest, "abc123", passed, passed, mergedPassed, "main", judged, limit)
			.mainMovedSinceMergedCheck,
		true,
	);
	assert.equal(
		factsFrom(pullRequest, "abc123", passed, passed, {
			result: "success",
			testedMain: "main2",
		}, "main", judged, limit).mainMovedSinceMergedCheck,
		false,
	);
});

test("a pull request retargeted after its review is noticed", () => {
	const pullRequest = pullRequestFrom(answer({}, [ticket({})]));

	assert.equal(
		factsFrom(pullRequest, "abc123", passed, passed, mergedPassed, "feature", judged, limit).baseIsTheReviewedOne,
		false,
	);
	assert.equal(
		factsFrom(pullRequest, "abc123", passed, passed, mergedPassed, "main", judged, limit).baseIsTheReviewedOne,
		true,
	);
});

function roundAnswer(overrides: Record<string, unknown>): unknown {
	return {
		data: {
			repository: {
				nameWithOwner: "owner/demo",
				pullRequest: {
					state: "OPEN",
					isDraft: false,
					isCrossRepository: false,
					headRefOid: "abc123",
					baseRefName: "main",
					title: "Show the total",
					body: "Closes #12",
					comments: { nodes: [] },
					closingIssuesReferences: {
						nodes: [
							{
								number: 12,
								repository: { nameWithOwner: "owner/demo" },
								title: "Show the total",
								body: "## Decisions\n- Totals are shown in euros.",
								createdAt: "2026-01-01T09:00:00Z",
								lastEditedAt: "2026-02-01T09:00:00Z",
								userContentEdits: {
									nodes: [
										{ editedAt: "2026-01-01T09:00:00Z", diff: "## Decisions" },
										{ editedAt: "2026-02-01T09:00:00Z", diff: "## Decisions\n- Totals are shown in euros." },
									],
								},
							},
						],
					},
					...overrides,
				},
			},
		},
	};
}

test("a round reads the pull request's state, its description, its tickets with their edits, and its comments", () => {
	assert.deepEqual(roundFrom(roundAnswer({})), {
		open: true,
		draft: false,
		fromHere: true,
		newestCommit: "abc123",
		baseBranch: "main",
		description: "Show the total\n\nCloses #12",
		body: "Closes #12",
		ticketText: "Show the total\n\n## Decisions\n- Totals are shown in euros.",
		ticketsHere: [12],
		tickets: [
			{
				number: 12,
				body: "## Decisions\n- Totals are shown in euros.",
				createdAt: "2026-01-01T09:00:00Z",
				lastEditedAt: "2026-02-01T09:00:00Z",
				edits: [
					{ editedAt: "2026-02-01T09:00:00Z", body: "## Decisions\n- Totals are shown in euros." },
					{ editedAt: "2026-01-01T09:00:00Z", body: "## Decisions" },
				],
			},
		],
		comments: [],
	});
});

test("a round's tickets here leave out a ticket in another repository", () => {
	const ticketAt = (number: number, repository: string) => ({
		number,
		repository: { nameWithOwner: repository },
		title: "Show the total",
		body: "",
		createdAt: "2026-01-01T09:00:00Z",
		lastEditedAt: null,
		userContentEdits: { nodes: [] },
	});
	const round = roundFrom(
		roundAnswer({ closingIssuesReferences: { nodes: [ticketAt(12, "owner/demo"), ticketAt(40, "owner/elsewhere")] } }),
	);

	assert.deepEqual(round.ticketsHere, [12]);
});

test("only a comment the Actions bot wrote counts as the reviewer's", () => {
	const round = roundFrom(
		roundAnswer({
			comments: {
				nodes: [
					{ author: { login: "github-actions", __typename: "Bot" }, body: "the reviewer" },
					{ author: { login: "github-actions", __typename: "User" }, body: "a person" },
					{ author: { login: "someone-else", __typename: "Bot" }, body: "another bot" },
					{ author: null, body: "a deleted account" },
				],
			},
		}),
	);

	assert.deepEqual(round.comments, [
		{ byReviewer: true, body: "the reviewer" },
		{ byReviewer: false, body: "a person" },
		{ byReviewer: false, body: "another bot" },
		{ byReviewer: false, body: "a deleted account" },
	]);
});

test("a pull request is reviewed only while it is open, ready, from this repository, into the branch the run was for, and at the commit the run was for", () => {
	const round: Round = roundFrom(roundAnswer({}));

	assert.equal(whyNotReview(round, "abc123", "main"), undefined);
	assert.match(whyNotReview({ ...round, open: false }, "abc123", "main") ?? "", /not open/);
	assert.match(whyNotReview({ ...round, draft: true }, "abc123", "main") ?? "", /draft/);
	assert.match(whyNotReview({ ...round, fromHere: false }, "abc123", "main") ?? "", /another repository/);
	assert.match(whyNotReview(round, "abc123", "release") ?? "", /merges into main, not release/);
	assert.match(whyNotReview(round, "older", "main") ?? "", /A newer commit, abc123, .*the run for it reviews it/);
});

function ticketAnswer(pulls: unknown[]): unknown {
	return {
		data: {
			repository: {
				nameWithOwner: "owner/demo",
				defaultBranchRef: { name: "main" },
				issue: { closedByPullRequestsReferences: { nodes: pulls } },
			},
		},
	};
}

function pull(overrides: Record<string, unknown>): unknown {
	return {
		number: 5,
		state: "OPEN",
		isDraft: false,
		isCrossRepository: false,
		baseRefName: "main",
		headRefOid: "abc123",
		repository: { nameWithOwner: "owner/demo" },
		...overrides,
	};
}

test("an edited ticket is reviewed again in each open, ready pull request from here into the default branch that closes it", () => {
	assert.deepEqual(
		pullRequestsToReviewAgain(
			ticketAnswer([
				pull({}),
				pull({ number: 6, headRefOid: "def456" }),
				pull({ number: 7, state: "MERGED" }),
				pull({ number: 8, isDraft: true }),
				pull({ number: 9, isCrossRepository: true }),
				pull({ number: 10, baseRefName: "release" }),
				pull({ number: 11, repository: { nameWithOwner: "owner/elsewhere" } }),
			]),
		),
		[
			{ number: 5, head: "abc123" },
			{ number: 6, head: "def456" },
		],
	);
	assert.deepEqual(pullRequestsToReviewAgain(ticketAnswer([])), []);
	assert.throws(() => pullRequestsToReviewAgain({ data: { repository: null } }));
});

test("a pull request whose tickets are not the ones its passing review judged does not merge", () => {
	const swapped = pullRequestFrom(
		answer({}, [ticket({ number: 13, title: "Show the price", body: "## Decisions\n- Prices are shown in dollars." })]),
	);
	const reworded = pullRequestFrom(answer({}, [ticket({ body: "## Decisions\n- Totals are shown in dollars." })]));
	const unchanged = pullRequestFrom(answer({}, [ticket({})]));
	const facts = (pullRequest: typeof unchanged, reviewed: typeof judged) =>
		factsFrom(pullRequest, "abc123", passed, passed, mergedPassed, "main", reviewed, limit);

	assert.equal(facts(unchanged, judged).ticketsAreTheReviewedOnes, true);
	for (const [pullRequest, reviewed] of [
		[swapped, judged],
		[reworded, judged],
		[pullRequestFrom(answer({}, [])), judged],
		[unchanged, { ...judged, ticket: "" }],
		[unchanged, { ...judged, head: "older" }],
	] as const) {
		const verdict = decideMerge(facts(pullRequest, reviewed));
		assert.match(
			verdict.kind === "builder" ? verdict.reasons.join(" ") : verdict.kind,
			/The tickets it closes, or their text, are not what its review judged/,
		);
	}
});

test("a pull request whose file list GitHub leaves out counts every line in its totals, so a big one is held, not crashed on", () => {
	for (const files of [null, undefined]) {
		const read = pullRequestFrom(answer({ additions: 350, deletions: 50, files }, [ticket({})]));
		assert.equal(read.countedLines, 400, String(files));
		const verdict = decideMerge(factsFrom(read, "abc123", passed, passed, mergedPassed, "main", judged, limit));
		assert.match(verdict.kind === "builder" ? verdict.reasons.join(" ") : verdict.kind, /It is too big to merge: it changes 400 lines/);
	}
});
