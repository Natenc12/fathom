import { createHash } from "node:crypto";
import {
	countedLines,
	signedOffLabel,
	type ChangedFile,
	type CheckState,
	type Facts,
	type MergedCheck,
	type Ticket,
} from "./gate.ts";
import type { PostedComment, TicketEdit, TicketHistory } from "./rounds.ts";

export const checkName = "check";

export const pullRequestQuery =
	"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){isDraft mergeable headRefOid baseRefName baseRef{target{oid}} additions deletions files(first:100){nodes{path additions deletions}} closingIssuesReferences(first:10){nodes{number repository{nameWithOwner} title body lastEditedAt labels(first:50){nodes{name}} timelineItems(itemTypes:[LABELED_EVENT],last:100){nodes{... on LabeledEvent{createdAt label{name}}}}}}}}}";

export interface PullRequest {
	draft: boolean;
	mergeable: Facts["mergeable"];
	newestCommit: string;
	baseBranch: string;
	newestMainCommit: string;
	tickets: Ticket[];
	ticketsHere: number[];
	ticketText: string;
	countedLines: number;
}

export const forTheOwnerHeading = "## Review: for the owner";

export function textHash(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function record(value: unknown, what: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new TypeError(`GitHub's answer has no ${what}.`);
	}
	return Object.fromEntries(Object.entries(value));
}

function list(value: unknown, what: string): unknown[] {
	if (!Array.isArray(value)) {
		throw new TypeError(`GitHub's answer has no list of ${what}.`);
	}
	const items: unknown[] = value;
	return items;
}

function text(value: unknown, what: string): string {
	if (typeof value !== "string") {
		throw new TypeError(`GitHub's answer has no ${what}.`);
	}
	return value;
}

function nodes(value: unknown, what: string): unknown[] {
	return list(record(value, what)["nodes"], what);
}

function count(value: unknown, what: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		throw new TypeError(`GitHub's answer has no ${what}.`);
	}
	return value;
}

function changedFileFrom(value: unknown): ChangedFile {
	const file = record(value, "changed file");
	return {
		path: text(file["path"], "changed file path"),
		additions: count(file["additions"], "count of lines added to a file"),
		deletions: count(file["deletions"], "count of lines deleted from a file"),
	};
}

function mergeableFrom(value: unknown): Facts["mergeable"] {
	switch (value) {
		case "MERGEABLE":
			return "mergeable";
		case "CONFLICTING":
			return "conflicting";
		default:
			return "unknown";
	}
}

function ticketFrom(value: unknown): Ticket {
	const issue = record(value, "ticket");
	const number = issue["number"];
	if (typeof number !== "number") {
		throw new TypeError("GitHub's answer has a ticket with no number.");
	}
	const labels = nodes(issue["labels"], "labels").map((label) =>
		text(record(label, "label")["name"], "label name"),
	);
	const signOffs = nodes(issue["timelineItems"], "label events")
		.map((event) => record(event, "label event"))
		.filter(
			(event) => record(event["label"], "label")["name"] === signedOffLabel,
		)
		.map((event) => Date.parse(text(event["createdAt"], "label time")));
	const lastSignOff = Math.max(...signOffs);
	const lastEdit = issue["lastEditedAt"];
	const signedOff = labels.includes(signedOffLabel);
	return {
		number,
		signedOff,
		editedAfterSignOff:
			signedOff &&
			typeof lastEdit === "string" &&
			!(Date.parse(lastEdit) <= lastSignOff),
	};
}

function repositoryOf(issue: unknown): string {
	const repository = record(record(issue, "ticket")["repository"], "ticket repository");
	return text(repository["nameWithOwner"], "ticket repository name");
}

function ticketTextFrom(value: unknown): string {
	const issue = record(value, "ticket");
	return [text(issue["title"], "ticket title"), "", text(issue["body"], "ticket body")].join(
		"\n",
	);
}

export function pullRequestFrom(answer: unknown): PullRequest {
	const data = record(record(answer, "data")["data"], "data");
	const repository = record(data["repository"], "repository");
	const here = text(repository["nameWithOwner"], "repository name");
	const pullRequest = record(repository["pullRequest"], "pull request");
	const closes = nodes(pullRequest["closingIssuesReferences"], "tickets");
	return {
		draft: pullRequest["isDraft"] === true,
		mergeable: mergeableFrom(pullRequest["mergeable"]),
		newestCommit: text(pullRequest["headRefOid"], "newest commit"),
		baseBranch: text(pullRequest["baseRefName"], "base branch"),
		newestMainCommit: text(
			record(record(pullRequest["baseRef"], "base branch")["target"], "base commit")[
				"oid"
			],
			"newest commit of the base branch",
		),
		tickets: closes.map(ticketFrom),
		ticketsHere: closes.flatMap((issue) =>
			repositoryOf(issue) === here ? [ticketFrom(issue).number] : [],
		),
		ticketText: closes.map(ticketTextFrom).join("\n\n"),
		countedLines: countedLines({
			additions: count(pullRequest["additions"], "count of lines added"),
			deletions: count(pullRequest["deletions"], "count of lines deleted"),
			files:
				pullRequest["files"] === null || pullRequest["files"] === undefined
					? []
					: nodes(pullRequest["files"], "changed files").map(changedFileFrom),
		}),
	};
}

export function checkState(answer: unknown): CheckState {
	const runs = list(record(answer, "check runs")["check_runs"], "check runs")
		.map((run) => record(run, "check run"))
		.filter((run) => run["name"] === checkName);
	if (runs.length === 0) {
		return "missing";
	}
	if (runs.some((run) => run["status"] !== "completed")) {
		return "pending";
	}
	return runs.every((run) => run["conclusion"] === "success")
		? "success"
		: "failure";
}

export interface MergedRun {
	result: string;
	testedMain: string;
}

export function mergedCheckFrom({ result, testedMain }: MergedRun): MergedCheck {
	if (result === "failure") {
		return "failure";
	}
	return result === "success" && testedMain !== "" ? "success" : "missing";
}

export interface Judged {
	head: string;
	ticket: string;
}

export function factsFrom(
	pullRequest: PullRequest,
	reviewedCommit: string,
	checksOnNewestCommit: unknown,
	checksOnMain: unknown,
	merged: MergedRun,
	reviewedBase: string,
	judged: Judged,
	lineLimit: number,
): Facts {
	const check = checkState(checksOnNewestCommit);
	return {
		reviewedCommitIsNewest: pullRequest.newestCommit === reviewedCommit,
		draft: pullRequest.draft,
		mergeable: pullRequest.mergeable,
		check: check === "missing" ? "pending" : check,
		mainCheck: checkState(checksOnMain),
		mergedCheck: mergedCheckFrom(merged),
		mainMovedSinceMergedCheck: merged.testedMain !== pullRequest.newestMainCommit,
		baseIsTheReviewedOne: pullRequest.baseBranch === reviewedBase,
		ticketsAreTheReviewedOnes:
			judged.head === reviewedCommit &&
			judged.ticket === textHash(pullRequest.ticketText),
		tickets: pullRequest.tickets,
		countedLines: pullRequest.countedLines,
		lineLimit,
	};
}

export const roundQuery =
	"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){state isDraft isCrossRepository headRefOid baseRefName title body comments(last:100){nodes{author{login __typename} body}} closingIssuesReferences(first:10){nodes{number repository{nameWithOwner} title body createdAt lastEditedAt userContentEdits(first:50){nodes{editedAt diff}}}}}}}";

export const ticketQuery =
	"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner defaultBranchRef{name} issue(number:$number){closedByPullRequestsReferences(first:20,includeClosedPrs:false){nodes{number state isDraft isCrossRepository baseRefName headRefOid repository{nameWithOwner}}}}}}";

export const closedAttemptsQuery =
	"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner issue(number:$number){closedByPullRequestsReferences(first:20,includeClosedPrs:true){nodes{number state repository{nameWithOwner} comments(last:100){nodes{author{login __typename} body}}}}}}}";

const reviewerLogin = "github-actions";

export interface Round {
	open: boolean;
	draft: boolean;
	fromHere: boolean;
	newestCommit: string;
	baseBranch: string;
	description: string;
	body: string;
	ticketText: string;
	ticketsHere: number[];
	tickets: TicketHistory[];
	comments: PostedComment[];
}

export interface ClosedAttempt {
	number: number;
	comments: PostedComment[];
}

function postedCommentFrom(value: unknown): PostedComment {
	const posted = record(value, "comment");
	const author = posted["author"];
	const byReviewer =
		typeof author === "object" &&
		author !== null &&
		record(author, "comment author")["login"] === reviewerLogin &&
		record(author, "comment author")["__typename"] === "Bot";
	return { byReviewer, body: text(posted["body"], "comment body") };
}

function editFrom(value: unknown): TicketEdit {
	const edit = record(value, "ticket edit");
	const body = edit["diff"];
	return {
		editedAt: text(edit["editedAt"], "ticket edit time"),
		body: typeof body === "string" ? body : null,
	};
}

function ticketHistoryFrom(value: unknown): TicketHistory {
	const issue = record(value, "ticket");
	const number = issue["number"];
	if (typeof number !== "number") {
		throw new TypeError("GitHub's answer has a ticket with no number.");
	}
	const lastEditedAt = issue["lastEditedAt"];
	return {
		number,
		body: text(issue["body"], "ticket body"),
		createdAt: text(issue["createdAt"], "ticket creation time"),
		lastEditedAt: typeof lastEditedAt === "string" ? lastEditedAt : null,
		edits: nodes(issue["userContentEdits"], "ticket edits")
			.map(editFrom)
			.sort((one, other) => Date.parse(other.editedAt) - Date.parse(one.editedAt)),
	};
}

export function roundFrom(answer: unknown): Round {
	const data = record(record(answer, "data")["data"], "data");
	const repository = record(data["repository"], "repository");
	const here = text(repository["nameWithOwner"], "repository name");
	const pullRequest = record(repository["pullRequest"], "pull request");
	const closes = nodes(pullRequest["closingIssuesReferences"], "tickets");
	return {
		open: pullRequest["state"] === "OPEN",
		draft: pullRequest["isDraft"] === true,
		fromHere: pullRequest["isCrossRepository"] === false,
		newestCommit: text(pullRequest["headRefOid"], "newest commit"),
		baseBranch: text(pullRequest["baseRefName"], "base branch"),
		description: [
			text(pullRequest["title"], "title"),
			"",
			text(pullRequest["body"], "description"),
		].join("\n"),
		body: text(pullRequest["body"], "description"),
		ticketText: closes.map(ticketTextFrom).join("\n\n"),
		ticketsHere: closes.flatMap((issue) =>
			repositoryOf(issue) === here ? [ticketHistoryFrom(issue).number] : [],
		),
		tickets: closes.map(ticketHistoryFrom),
		comments: nodes(pullRequest["comments"], "comments").map(postedCommentFrom),
	};
}

export function closedAttemptsFrom(answer: unknown): ClosedAttempt[] {
	const data = record(record(answer, "data")["data"], "data");
	const repository = record(data["repository"], "repository");
	const here = text(repository["nameWithOwner"], "repository name");
	const issue = record(repository["issue"], "ticket");
	return nodes(issue["closedByPullRequestsReferences"], "pull requests")
		.map((value) => record(value, "pull request"))
		.filter(
			(pullRequest) =>
				pullRequest["state"] === "CLOSED" &&
				record(pullRequest["repository"], "pull request repository")["nameWithOwner"] === here,
		)
		.map((pullRequest) => ({
			number: count(pullRequest["number"], "pull request number"),
			comments: nodes(pullRequest["comments"], "comments").map(postedCommentFrom),
		}));
}

export function whyNotReview(
	round: Round,
	head: string,
	baseBranch: string,
): string | undefined {
	if (!round.open) {
		return "The pull request is not open, so it is not reviewed.";
	}
	if (round.draft) {
		return "The pull request is a draft, so it is not reviewed until it is ready.";
	}
	if (!round.fromHere) {
		return "The pull request's commits come from another repository, so it is not reviewed.";
	}
	if (round.baseBranch !== baseBranch) {
		return `The pull request now merges into ${round.baseBranch}, not ${baseBranch}, so this run does not review it.`;
	}
	if (round.newestCommit !== head) {
		return `A newer commit, ${round.newestCommit}, has replaced ${head}, and the run for it reviews it.`;
	}
	return undefined;
}

function ticketReferenceLines(body: string): string[] {
	return body
		.split("\n")
		.filter((line) => /#\d|\/(issues|pull)\/\d/.test(line))
		.map((line) => line.trim().replace(/\s+/g, " "));
}

export function editLeavesTicketsAlone(changes: unknown, bodyNow: string): boolean {
	const edit = record(changes, "edit");
	if (Object.keys(edit).some((part) => part !== "title" && part !== "body")) {
		return false;
	}
	if (edit["body"] === undefined) {
		return true;
	}
	const before = text(record(edit["body"], "edited description")["from"], "earlier description");
	return (
		JSON.stringify(ticketReferenceLines(before)) ===
		JSON.stringify(ticketReferenceLines(bodyNow))
	);
}

export interface PullRequestToReview {
	number: number;
	head: string;
}

export function pullRequestsToReviewAgain(answer: unknown): PullRequestToReview[] {
	const data = record(record(answer, "data")["data"], "data");
	const repository = record(data["repository"], "repository");
	const here = text(repository["nameWithOwner"], "repository name");
	const defaultBranch = text(
		record(repository["defaultBranchRef"], "default branch")["name"],
		"default branch name",
	);
	const issue = record(repository["issue"], "ticket");
	return nodes(issue["closedByPullRequestsReferences"], "pull requests")
		.map((value) => record(value, "pull request"))
		.filter(
			(pullRequest) =>
				pullRequest["state"] === "OPEN" &&
				pullRequest["isDraft"] === false &&
				pullRequest["isCrossRepository"] === false &&
				pullRequest["baseRefName"] === defaultBranch &&
				record(pullRequest["repository"], "pull request repository")["nameWithOwner"] === here,
		)
		.map((pullRequest) => {
			const number = pullRequest["number"];
			if (typeof number !== "number") {
				throw new TypeError("GitHub's answer has a pull request with no number.");
			}
			return { number, head: text(pullRequest["headRefOid"], "newest commit") };
		});
}
