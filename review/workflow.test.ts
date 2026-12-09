import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { decide } from "./reviewer.ts";

const workflow = readFileSync(
	path.join(import.meta.dirname, "..", ".github", "workflows", "review.yml"),
	"utf8",
);

function jobs(): Map<string, string> {
	const parts = (workflow.split("\njobs:\n")[1] ?? "").split(/^ {2}([a-z]+):\n/m);
	const found = new Map<string, string>();
	for (let index = 1; index < parts.length; index += 2) {
		found.set(parts[index] ?? "", parts[index + 1] ?? "");
	}
	return found;
}

function job(name: string): string {
	const text = jobs().get(name);
	assert.ok(text !== undefined, `review.yml has no job ${name}`);
	return text;
}

function triggers(): string {
	return workflow.split("\non:\n")[1]?.split("\n\n")[0] ?? "";
}

function concurrencyOf(text: string): string[] {
	const block = text.split("\n    concurrency:\n")[1];
	if (block === undefined) {
		return [];
	}
	const lines = block.split("\n");
	const end = lines.findIndex((line) => !line.startsWith("      "));
	return lines.slice(0, end === -1 ? lines.length : end).map((line) => line.trim());
}

function stepsOf(text: string): string[] {
	return (text.split("\n    steps:\n")[1] ?? "").split(/^ {6}- /m).slice(1);
}

function stepOf(text: string, marker: string): string {
	const found = stepsOf(text).find((step) => step.startsWith(marker));
	assert.ok(found !== undefined, `no step starts with ${marker}`);
	return found;
}

const theReviewGroup =
	"group: review-${{ github.event.pull_request.number || inputs.pull_request }}";

test("an edit to a pull request starts a run, and its scope step is told what the edit changed", () => {
	assert.match(
		triggers(),
		/^ {2}pull_request_target:\n {4}types: \[opened, synchronize, reopened, ready_for_review, edited\]$/m,
	);
	assert.match(
		stepOf(job("scope"), "id: scope"),
		/\n {10}EDITED_CHANGES: \$\{\{ github\.event\.action == 'edited' && toJSON\(github\.event\.changes\) \|\| '' \}\}\n/,
	);
	assert.doesNotMatch(workflow, /REVIEW_DESCRIPTION/);
	assert.doesNotMatch(workflow, /github\.event\.pull_request\.(title|body)/);
});

test("the merge gate gets the commit and the tickets the passing review judged from the review job itself", () => {
	const review = job("review");
	assert.match(review, /\n {4}outputs:\n {6}outcome: \$\{\{ steps\.review\.outputs\.outcome \}\}\n {6}head: \$\{\{ steps\.review\.outputs\.head \}\}\n {6}ticket: \$\{\{ steps\.review\.outputs\.ticket \}\}\n/);
	const gate = stepOf(job("merge"), "id: gate");
	assert.match(gate, /\n {10}REVIEWED_HEAD: \$\{\{ needs\.review\.outputs\.head \}\}\n/);
	assert.match(gate, /\n {10}REVIEWED_TICKET: \$\{\{ needs\.review\.outputs\.ticket \}\}\n/);
});

test("a review started by hand is refused unless its pull request is a number and its commit is a full commit id, before either is used", () => {
	const steps = stepsOf(job("scope"));
	const check = steps[0] ?? "";
	assert.match(check, /^run: \|\n/);
	const script = check.replace(/^run: \|\n/, "").replace(/^ {10}/gm, "");
	const head = "0123456789abcdef0123456789abcdef01234567";
	const accepts = (pullRequest: string, commit: string) =>
		spawnSync("bash", ["-e", "-c", script], { env: { PATH: process.env["PATH"] ?? "", PULL_REQUEST: pullRequest, HEAD: commit } }).status === 0;

	assert.equal(accepts("28", head), true);
	for (const [pullRequest, commit] of [
		["@/etc/passwd", head],
		["28 ", head],
		["", head],
		["28", head.slice(1)],
		["28", head.toUpperCase()],
		["28", `${head}0`],
		["28", "main"],
	]) {
		assert.equal(accepts(pullRequest ?? "", commit ?? ""), false, `${String(pullRequest)} ${String(commit)}`);
	}
});

test("an edited ticket starts a review of each open pull request that closes it, from the default branch's own code", () => {
	assert.match(triggers(), /^ {2}issues:\n {4}types: \[edited\]$/m);
	assert.match(triggers(), /^ {2}workflow_dispatch:\n/m);
	const tickets = job("tickets");
	assert.match(tickets, /^ {4}if: github\.event_name == 'issues'$/m);
	assert.match(tickets, /^ {4}runs-on: \[self-hosted, factory-mac\]$/m);
	assert.match(tickets, /\n {8}with:\n {10}ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n/);
	assert.match(tickets, /node review\/run\.ts tickets "\$ISSUE"/);
	assert.match(tickets, /gh workflow run review\.yml --ref "\$DEFAULT_BRANCH" -f "pull_request=\$\{pull%@\*\}" -f "head=\$\{pull#\*@\}"/);
	assert.match(tickets, /\n {4}permissions:\n {6}actions: write\n {6}contents: read\n {6}issues: read\n {6}pull-requests: read\n/);
	assert.doesNotMatch(tickets, /secrets\./);
});

test("a review started by hand runs only from the default branch, so the base it checks out is that branch", () => {
	const condition = /^ {4}if: (.+)$/m.exec(job("scope"))?.[1] ?? "";
	assert.equal(
		condition,
		"(github.event_name == 'pull_request_target' && github.event.pull_request.head.repo.full_name == github.repository && !github.event.pull_request.draft) || (github.event_name == 'workflow_dispatch' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch))",
	);
	assert.match(workflow, /\n {2}BASE: \$\{\{ github\.event\.pull_request\.base\.sha \|\| github\.sha \}\}\n/);
	for (const name of ["scope", "review", "merge"]) {
		assert.match(job(name), /\n {10}ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n/, name);
	}
});

test("a newer review replaces a running one, and nothing replaces a merge already under way", () => {
	assert.doesNotMatch(workflow, /^concurrency:/m);
	assert.deepEqual(concurrencyOf(job("review")), [theReviewGroup, "cancel-in-progress: true"]);
	assert.deepEqual(concurrencyOf(job("scope")), []);
	assert.deepEqual(concurrencyOf(job("merge")), [
		"group: merge-gate-${{ github.repository }}",
		"cancel-in-progress: false",
		"queue: max",
	]);
	for (const [name, text] of jobs()) {
		if (name !== "merge") {
			assert.doesNotMatch(text, /merge-gate/, name);
		}
	}
});

test("the gate deletes the branch of a pull request it merges, after main's checks are started", () => {
	const merging = job("merge")
		.split("\n      - ")
		.find((step) => step.includes("gh pr merge"));
	assert.ok(merging !== undefined, "the merge job has no step that merges");
	const lines = merging.split("\n").map((line) => line.trim());
	const check = lines.indexOf('gh workflow run check.yml --ref "$BASE_BRANCH"');
	const remove = lines.indexOf('gh api -X DELETE "repos/$GITHUB_REPOSITORY/git/refs/heads/$branch" --silent ||');
	assert.ok(check !== -1 && remove > check, "the branch is deleted only after main's checks are started");
	assert.match(lines[remove + 1] ?? "", /^echo "::warning/, "a failed delete warns and does not fail the merge");
});

test("a pull request that goes to the owner never reaches the merge gate, so the line limit does not hold it", () => {
	const condition = /^ {4}if: (.+)$/m.exec(job("merge"))?.[1] ?? "";
	assert.match(condition, /needs\.review\.outputs\.outcome == 'pass'/);
	assert.doesNotMatch(condition, /owner/);
	assert.equal(decide({ findings: [] }, ["docs/vision.md"]).kind, "owner");
});
