export type CheckState = "success" | "failure" | "pending" | "missing";

export interface Ticket {
	number: number;
	signedOff: boolean;
	editedAfterSignOff: boolean;
}

export type MergedCheck = "success" | "failure" | "missing";

export interface Facts {
	reviewedCommitIsNewest: boolean;
	draft: boolean;
	mergeable: "mergeable" | "conflicting" | "unknown";
	check: CheckState;
	mainCheck: CheckState;
	mergedCheck: MergedCheck;
	mainMovedSinceMergedCheck: boolean;
	tickets: Ticket[];
}

export type Verdict =
	| { kind: "merge" }
	| { kind: "wait" }
	| { kind: "superseded" }
	| { kind: "builder"; reasons: string[] }
	| { kind: "owner"; reasons: string[] };

export const signedOffLabel = "ready";

function ownerReasons(facts: Facts): string[] {
	const reasons: string[] = [];
	if (facts.tickets.length === 0) {
		reasons.push(
			"It closes no ticket, so nobody signed this work off. Put `Closes #<ticket>` in the description.",
		);
	}
	for (const ticket of facts.tickets) {
		if (!ticket.signedOff) {
			reasons.push(
				`Ticket #${String(ticket.number)} is not labelled \`${signedOffLabel}\`, so it was never signed off.`,
			);
		} else if (ticket.editedAfterSignOff) {
			reasons.push(
				`Ticket #${String(ticket.number)} was edited after it was signed off, so what was signed off is no longer what it says.`,
			);
		}
	}
	if (facts.mainCheck === "failure") {
		reasons.push(
			"The main branch is failing its checks. Nothing merges by itself until it passes again.",
		);
	}
	if (facts.mergedCheck === "missing") {
		reasons.push(
			"Its checks were not run on it merged with the main branch, so the gate cannot tell whether they pass there.",
		);
	}
	return reasons;
}

function builderReasons(facts: Facts): string[] {
	const reasons: string[] = [];
	if (facts.draft) {
		reasons.push("It is still a draft.");
	}
	if (facts.check === "failure") {
		reasons.push("The checks fail on its newest commit.");
	}
	if (facts.mergeable === "conflicting") {
		reasons.push("It conflicts with the main branch.");
	}
	if (facts.mergedCheck === "failure") {
		reasons.push(
			"Its checks fail when it is merged with the main branch as it is now, or it does not merge with it cleanly. Merge main into it and fix what fails.",
		);
	}
	if (facts.mergedCheck === "success" && facts.mainMovedSinceMergedCheck) {
		reasons.push(
			"The main branch has moved on since its checks passed merged with it. Merge main into it again so they run against the newest main.",
		);
	}
	return reasons;
}

export function decideMerge(facts: Facts): Verdict {
	if (!facts.reviewedCommitIsNewest) {
		return { kind: "superseded" };
	}
	const forOwner = ownerReasons(facts);
	const forBuilder = builderReasons(facts);
	if (forOwner.length > 0) {
		return { kind: "owner", reasons: [...forOwner, ...forBuilder] };
	}
	if (forBuilder.length > 0) {
		return { kind: "builder", reasons: forBuilder };
	}
	if (
		facts.check !== "success" ||
		facts.mainCheck === "pending" ||
		facts.mergeable === "unknown"
	) {
		return { kind: "wait" };
	}
	return { kind: "merge" };
}

export function neverSettled(): Verdict {
	return {
		kind: "owner",
		reasons: [
			"The checks on its newest commit, or on the main branch, did not finish in time, so the gate could not decide.",
		],
	};
}

export function gateComment(verdict: Verdict): string | undefined {
	switch (verdict.kind) {
		case "merge":
			return [
				"## Merge gate: merged by itself",
				"",
				"The checks passed on it merged with the newest main, the reviewer found no reason to turn this down, and its ticket was signed off.",
			].join("\n");
		case "builder":
			return [
				"## Merge gate: back to the builder",
				"",
				...verdict.reasons.map((reason) => `- ${reason}`),
			].join("\n");
		case "owner":
			return [
				"## Merge gate: needs the owner",
				"",
				...verdict.reasons.map((reason) => `- ${reason}`),
			].join("\n");
		case "wait":
		case "superseded":
			return undefined;
	}
}
