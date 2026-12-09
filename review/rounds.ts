import { textHash } from "./github.ts";
import { leavesNothingToFix, type Outcome } from "./reviewer.ts";

export interface PostedComment {
	byReviewer: boolean;
	body: string;
}

export type RecordedOutcome = Exclude<Outcome["kind"], "pass">;

export interface Recorded {
	head: string;
	inputs: string;
	ticket: string;
	outcome: RecordedOutcome;
	clean: boolean;
	read: string;
}

export interface EarlierReview {
	text: string;
	recorded: Recorded | undefined;
}

export type Plan = { kind: "unchanged"; recorded: Recorded } | { kind: "review" };

export interface Judged {
	diff: string;
	ticketText: string;
	rules: readonly (readonly [string, string])[];
	reviewerCode: readonly (readonly [string, string])[];
	instructions: string;
}

export interface TicketEdit {
	editedAt: string;
	body: string | null;
}

export interface TicketHistory {
	number: number;
	body: string;
	createdAt: string;
	lastEditedAt: string | null;
	edits: TicketEdit[];
}

const verdictHeading = "## Review: ";

const recordPattern =
	/^<!-- review-round head=([0-9a-f]{40,64}) inputs=([0-9a-f]{64}) ticket=([0-9a-f]{64}) outcome=(deny|ask|owner) clean=(true|false) read=(\d{4}-\d{2}-\d{2}T[0-9:.]+Z) -->$/;

export function marker(recorded: Recorded): string {
	return `<!-- review-round head=${recorded.head} inputs=${recorded.inputs} ticket=${recorded.ticket} outcome=${recorded.outcome} clean=${String(recorded.clean)} read=${recorded.read} -->`;
}

function linesOf(body: string): string[] {
	return body.replaceAll("\r\n", "\n").trimEnd().split("\n");
}

export function recordedIn(body: string): Recorded | undefined {
	const match = recordPattern.exec(linesOf(body).at(-1) ?? "");
	if (match === null) {
		return undefined;
	}
	const [, head, inputs, ticket, outcome, clean, read] = match;
	if (
		head === undefined ||
		inputs === undefined ||
		ticket === undefined ||
		read === undefined ||
		(outcome !== "deny" && outcome !== "ask" && outcome !== "owner")
	) {
		return undefined;
	}
	return { head, inputs, ticket, outcome, clean: clean === "true", read };
}

function withoutRecord(body: string): string {
	const lines = linesOf(body);
	return recordedIn(body) === undefined
		? lines.join("\n")
		: lines.slice(0, -1).join("\n").trimEnd();
}

export function recordFor(
	outcome: Outcome,
	facts: Omit<Recorded, "outcome" | "clean">,
): Recorded | undefined {
	if (outcome.kind === "pass") {
		return undefined;
	}
	return { ...facts, outcome: outcome.kind, clean: leavesNothingToFix(outcome) };
}

export function earlierReviews(
	comments: readonly PostedComment[],
): EarlierReview[] {
	return comments
		.filter(
			(posted) => posted.byReviewer && posted.body.startsWith(verdictHeading),
		)
		.map((posted) => ({
			text: withoutRecord(posted.body),
			recorded: recordedIn(posted.body),
		}));
}

export function planRound(
	earlier: readonly EarlierReview[],
	inputs: string,
): Plan {
	const last = earlier.at(-1)?.recorded;
	return last?.inputs === inputs
		? { kind: "unchanged", recorded: last }
		: { kind: "review" };
}

export function inputsHash(judged: Judged): string {
	return textHash(
		JSON.stringify([
			judged.diff,
			judged.ticketText,
			judged.rules,
			judged.reviewerCode,
			judged.instructions,
		]),
	);
}

export function lastRecorded(
	earlier: readonly EarlierReview[],
): Recorded | undefined {
	return earlier.findLast((review) => review.recorded !== undefined)?.recorded;
}

export function earlierReviewsText(
	earlier: readonly EarlierReview[],
	sinceLastReview: string,
): string {
	return [
		"# Your earlier verdicts on this pull request, oldest first",
		"",
		sinceLastReview,
		...earlier.flatMap((review, index) => [
			"",
			`## Verdict ${String(index + 1)}, on ${review.recorded === undefined ? "a commit it did not record" : `commit ${review.recorded.head}`}`,
			"",
			review.text,
		]),
		"",
	].join("\n");
}

export interface ClosedAttemptReviews {
	number: number;
	reviews: EarlierReview[];
}

export function closedAttemptsText(attempts: readonly ClosedAttemptReviews[]): string {
	return [
		"# Your verdicts on earlier pull requests for the same ticket, closed without merging",
		"",
		"Each was a separate attempt, not a round on this pull request.",
		...attempts.flatMap((attempt) =>
			attempt.reviews.flatMap((review, index) => [
				"",
				`## Pull request #${String(attempt.number)}, verdict ${String(index + 1)}, on ${review.recorded === undefined ? "a commit it did not record" : `commit ${review.recorded.head}`}`,
				"",
				review.text,
			]),
		),
		"",
	].join("\n");
}

export function bodyAt(ticket: TicketHistory, time: string): string | undefined {
	const then = Date.parse(time);
	if (ticket.edits.length === 0) {
		return ticket.lastEditedAt === null && Date.parse(ticket.createdAt) <= then
			? ticket.body
			: undefined;
	}
	if (ticket.edits[0]?.body !== ticket.body) {
		return undefined;
	}
	return (
		ticket.edits.find((edit) => Date.parse(edit.editedAt) <= then)?.body ??
		undefined
	);
}

function ticketChange(
	ticket: TicketHistory,
	last: Recorded,
	diff: (before: string, after: string) => string,
): string {
	const before = bodyAt(ticket, last.read);
	const heading = `## Ticket #${String(ticket.number)}\n\n`;
	if (before === undefined) {
		const edited =
			ticket.lastEditedAt === null
				? ""
				: ` It was last edited at ${ticket.lastEditedAt}.`;
		return `${heading}Its text at your last review is not known.${edited} Read all of it as new.`;
	}
	if (before === ticket.body) {
		return `${heading}Its body is unchanged since your last review. Its title may have changed.`;
	}
	return `${heading}\`\`\`diff\n${diff(before, ticket.body)}\`\`\``;
}

export function ticketChanges(
	tickets: readonly TicketHistory[],
	ticketText: string,
	last: Recorded,
	diff: (before: string, after: string) => string,
): string {
	if (textHash(ticketText) === last.ticket) {
		return "The ticket text is unchanged since your last review.\n";
	}
	return [
		"The ticket text changed since your last review.",
		...(tickets.length === 0
			? ["No ticket is linked to the pull request now."]
			: tickets.map((ticket) => ticketChange(ticket, last, diff))),
		"",
	].join("\n\n");
}
