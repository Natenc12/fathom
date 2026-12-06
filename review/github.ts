import {
	signedOffLabel,
	type CheckState,
	type Facts,
	type MergedCheck,
	type Ticket,
} from "./gate.ts";

export const checkName = "check";

export const pullRequestQuery =
	"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){isDraft mergeable headRefOid baseRefName baseRef{target{oid}} closingIssuesReferences(first:10){nodes{number repository{nameWithOwner} title body lastEditedAt labels(first:50){nodes{name}} timelineItems(itemTypes:[LABELED_EVENT],last:100){nodes{... on LabeledEvent{createdAt label{name}}}}}} comments(last:100){nodes{author{login} body}}}}}";

export interface PullRequest {
	draft: boolean;
	mergeable: Facts["mergeable"];
	newestCommit: string;
	baseBranch: string;
	newestMainCommit: string;
	tickets: Ticket[];
	ticketsHere: number[];
	ticketText: string;
	ruledForTheOwner: boolean;
}

const gitHubActions = ["github-actions", "github-actions[bot]"];

export const forTheOwnerHeading = "## Review: for the owner";

function ruledForTheOwner(value: unknown): boolean {
	return nodes(value, "comments").some((node) => {
		const comment = record(node, "comment");
		const author = comment["author"];
		const login = author === null ? "" : text(record(author, "comment author")["login"], "comment author");
		return (
			gitHubActions.includes(login) &&
			text(comment["body"], "comment body").startsWith(forTheOwnerHeading)
		);
	});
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
		ruledForTheOwner: ruledForTheOwner(pullRequest["comments"]),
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

export function factsFrom(
	pullRequest: PullRequest,
	reviewedCommit: string,
	checksOnNewestCommit: unknown,
	checksOnMain: unknown,
	merged: MergedRun,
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
		tickets: pullRequest.tickets,
	};
}
