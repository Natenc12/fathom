import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { readSettings } from "../checks/project.ts";
import { inScratchFolder } from "../checks/scratch.ts";
import { decideMerge, gateComment, neverSettled, type Verdict } from "./gate.ts";
import {
	editLeavesTicketsAlone,
	factsFrom,
	pullRequestFrom,
	pullRequestQuery,
	pullRequestsToReviewAgain,
	roundFrom,
	roundQuery,
	textHash,
	ticketQuery,
	whyNotReview,
	type PullRequest,
	type Round,
} from "./github.ts";
import {
	comment,
	decide,
	reviewFromAnswer,
	askInTurn,
	reviewSchema,
	instructions,
	leavesAComment,
	leavesNothingToFix,
	forTheOwner,
	reviewerModels,
	rulesCommit,
	type Asked,
	type Outcome,
} from "./reviewer.ts";
import {
	earlierReviews,
	earlierReviewsText,
	inputsHash,
	lastRecorded,
	marker,
	planRound,
	recordFor,
	ticketChanges,
	type EarlierReview,
	type Recorded,
} from "./rounds.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const settings = readSettings(repositoryRoot);

const fifteenMinutes = 15 * 60 * 1000;

const largeOutput = 256 * 1024 * 1024;

const secondsBetweenLooks = 30;

const looksBeforeGivingUp = 40;

const usage = [
	"Usage: node review/run.ts scope <base commit> <head commit>",
	"       node review/run.ts review <base commit> <head commit>",
	"       node review/run.ts gate <pull request number> <reviewed commit>",
	"       node review/run.ts tickets <ticket number>",
].join("\n");

function git(...args: string[]): string {
	return execFileSync("git", args, {
		cwd: repositoryRoot,
		encoding: "utf8",
		maxBuffer: largeOutput,
	});
}

function gitHub(...args: string[]): unknown {
	const answer: unknown = JSON.parse(
		execFileSync("gh", args, { encoding: "utf8", maxBuffer: largeOutput }),
	);
	return answer;
}

function fromEnvironment(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === "") {
		throw new Error(`${name} is not set.`);
	}
	return value;
}

function askGitHub(query: string, number: string): unknown {
	const [owner, name] = fromEnvironment("GH_REPO").split("/");
	if (owner === undefined || name === undefined) {
		throw new Error("GH_REPO must look like owner/name.");
	}
	return gitHub(
		"api",
		"graphql",
		"-f",
		`query=${query}`,
		"-f",
		`owner=${owner}`,
		"-f",
		`name=${name}`,
		"-F",
		`number=${number}`,
	);
}

function readPullRequest(number: string): PullRequest {
	return pullRequestFrom(askGitHub(pullRequestQuery, number));
}

function thisRound(): Round | undefined {
	const number = process.env["PULL_REQUEST"];
	return number === undefined || number === ""
		? undefined
		: roundFrom(askGitHub(roundQuery, number));
}

function checksOn(commit: string): unknown {
	return gitHub(
		"api",
		`repos/${fromEnvironment("GH_REPO")}/commits/${commit}/check-runs`,
	);
}

function changedFiles(base: string, head: string): string[] {
	return git("diff", "--no-renames", "--name-only", "-z", `${base}...${head}`)
		.split("\0")
		.filter((file) => file !== "");
}

function rulesAsOf(commit: string, file: string): string | undefined {
	try {
		return git("show", `${commit}:${file}`);
	} catch {
		return undefined;
	}
}

function ruleTexts(commit: string): [string, string][] {
	return settings.ruleFiles.flatMap((file): [string, string][] => {
		const text = rulesAsOf(commit, file);
		return text === undefined ? [] : [[path.basename(file), text]];
	});
}

function reviewerCode(): [string, string][] {
	const files = readdirSync(path.join(repositoryRoot, "review"))
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
		.sort()
		.map((file) => `review/${file}`);
	return [...files, ".github/workflows/review.yml"]
		.filter((file) => existsSync(path.join(repositoryRoot, file)))
		.map((file) => [file, readFileSync(path.join(repositoryRoot, file), "utf8")]);
}

interface Material {
	diff: string;
	description: string;
	ticketText: string;
	rules: [string, string][];
}

function layOutMaterial(folder: string, head: string, material: Material): void {
	const rulesFolder = path.join(folder, "rules");
	const changeFolder = path.join(folder, "change");
	mkdirSync(rulesFolder);
	mkdirSync(changeFolder);

	for (const [name, text] of material.rules) {
		writeFileSync(path.join(rulesFolder, name), text);
	}
	writeFileSync(path.join(folder, "change.diff"), material.diff);
	writeFileSync(path.join(folder, "description.txt"), material.description);
	if (material.ticketText !== "") {
		writeFileSync(path.join(folder, "ticket.txt"), material.ticketText);
	}

	const archive = execFileSync("git", ["archive", head], {
		cwd: repositoryRoot,
		maxBuffer: largeOutput,
	});
	execFileSync("tar", ["-x", "-C", changeFolder], { input: archive });
}

function commitIsHere(commit: string): boolean {
	for (const attempt of [
		() => git("cat-file", "-e", `${commit}^{commit}`),
		() => git("fetch", "--quiet", "origin", commit),
	]) {
		try {
			attempt();
			return true;
		} catch {
			continue;
		}
	}
	return false;
}

function textDiff(before: string, after: string): string {
	return inScratchFolder("ticket-", (folder) => {
		writeFileSync(path.join(folder, "before"), `${before}\n`);
		writeFileSync(path.join(folder, "after"), `${after}\n`);
		try {
			git("diff", "--no-index", "--no-color", "--unified=3", path.join(folder, "before"), path.join(folder, "after"));
			return "";
		} catch (error) {
			const lines = outputOf(error).split("\n");
			return lines.slice(lines.findIndex((line) => line.startsWith("@@"))).join("\n");
		}
	});
}

function sinceLastReview(last: Recorded | undefined, head: string): { note: string; diff: string | undefined } {
	if (last === undefined) {
		return {
			note: "None of these verdicts recorded the commit it judged, so what changed since cannot be shown. Read the whole change as new.",
			diff: undefined,
		};
	}
	if (last.head === head) {
		return {
			note: "Your last verdict judged this same commit, so no code has changed since. There is no `since-last-review.diff`.",
			diff: undefined,
		};
	}
	if (!commitIsHere(last.head)) {
		return {
			note: `Your last verdict judged commit ${last.head}, which is no longer in the repository, so what changed since cannot be shown. Read the whole change as new.`,
			diff: undefined,
		};
	}
	return {
		note: `Your last verdict judged commit ${last.head}. \`since-last-review.diff\` holds what changed from it to ${head}.`,
		diff: git("diff", last.head, head),
	};
}

function layOutHistory(
	folder: string,
	earlier: readonly EarlierReview[],
	head: string,
	round: Round,
): void {
	const history = path.join(folder, "history");
	mkdirSync(history);
	const last = lastRecorded(earlier);
	const since = sinceLastReview(last, head);
	writeFileSync(path.join(history, "earlier-reviews.md"), earlierReviewsText(earlier, since.note));
	if (since.diff !== undefined) {
		writeFileSync(path.join(history, "since-last-review.diff"), since.diff);
	}
	if (last !== undefined) {
		writeFileSync(
			path.join(history, "ticket-since-last-review.md"),
			ticketChanges(round.tickets, round.ticketText, last, textDiff),
		);
	}
}

function askReviewerWith(
	model: string,
	folder: string,
	forOwner: readonly string[],
): Asked {
	try {
		const output = execFileSync(
			"claude",
			[
				"--print",
				"--safe-mode",
				"--restricted",
				"--strict-mcp-config",
				"--tools",
				"Read,Grep,Glob",
				"--permission-mode",
				"dontAsk",
				"--permission-prompts",
				"none",
				"--no-session-persistence",
				"--model",
				model,
				"--output-format",
				"json",
				"--json-schema",
				JSON.stringify(reviewSchema),
			],
			{
				cwd: folder,
				input: instructions(settings, forOwner),
				encoding: "utf8",
				maxBuffer: largeOutput,
				timeout: fifteenMinutes,
			},
		);
		return { model, output, failure: null };
	} catch (error) {
		return {
			model,
			output: outputOf(error),
			failure: error instanceof Error ? error : new Error(String(error)),
		};
	}
}

function outputOf(error: unknown): string {
	if (typeof error === "object" && error !== null && "stdout" in error) {
		const { stdout } = error;
		return typeof stdout === "string" ? stdout : "";
	}
	return "";
}

function askReviewer(folder: string, forOwner: readonly string[]): unknown {
	const asked = askInTurn(
		reviewerModels,
		(model) => {
			console.log(`The review is asked of ${model}.`);
			return askReviewerWith(model, folder, forOwner);
		},
		(line) => {
			console.log(line);
		},
	);
	if (asked.failure !== null) {
		throw asked.failure;
	}
	const answer: unknown = JSON.parse(asked.output);
	return answer;
}

function tellGitHub(name: string, value: string): void {
	const outputFile = process.env["GITHUB_OUTPUT"];
	if (outputFile !== undefined) {
		appendFileSync(outputFile, `${name}=${value}\n`);
	}
}

function leaveComment(text: string): void {
	const commentFile = process.env["REVIEW_COMMENT_FILE"];
	if (commentFile !== undefined) {
		writeFileSync(commentFile, text);
	}
}

function report(outcome: Outcome, facts: Omit<Recorded, "outcome" | "clean">): void {
	const text = comment(outcome);
	console.log(text);

	const recorded = recordFor(outcome, facts);
	if (leavesAComment(outcome) && recorded !== undefined) {
		leaveComment(`${text}\n\n${marker(recorded)}`);
	}
	tellGitHub("outcome", outcome.kind);
	tellGitHub("comment", String(leavesAComment(outcome)));
	tellGitHub("close", String(outcome.kind === "deny" && outcome.close));
	tellGitHub("clean", String(leavesNothingToFix(outcome)));
	tellGitHub("head", facts.head);
	tellGitHub("ticket", facts.ticket);
}

function reportUnchanged(recorded: Recorded): void {
	console.log(
		`Nothing the reviewer judges has changed since its verdict on ${recorded.head}, so the model is not asked again and nothing new is posted. That verdict stands: ${recorded.outcome}.`,
	);
	tellGitHub("outcome", recorded.outcome);
	tellGitHub("comment", "false");
	tellGitHub("close", "false");
	tellGitHub("clean", String(recorded.clean));
}

function review(base: string, head: string, forOwner: readonly string[]): void {
	const read = new Date().toISOString();
	const round = thisRound();
	const material: Material = {
		diff: git("diff", `${base}...${head}`),
		description: round?.description ?? git("log", "--format=%B", `${base}..${head}`),
		ticketText: round?.ticketText ?? "",
		rules: ruleTexts(rulesCommit(base, head, forOwner)),
	};
	const inputs = inputsHash({
		diff: material.diff,
		ticketText: material.ticketText,
		rules: material.rules,
		reviewerCode: reviewerCode(),
		instructions: instructions(settings, forOwner),
	});
	const earlier = earlierReviews(round?.comments ?? []);
	const plan = planRound(earlier, inputs);
	if (plan.kind === "unchanged") {
		reportUnchanged(plan.recorded);
		return;
	}
	inScratchFolder("review-", (folder) => {
		layOutMaterial(folder, head, material);
		if (round !== undefined && earlier.length > 0) {
			layOutHistory(folder, earlier, head, round);
		}
		report(decide(reviewFromAnswer(askReviewer(folder, forOwner)), forOwner), {
			head,
			inputs,
			ticket: textHash(material.ticketText),
			read,
		});
	});
}

function onlyTheDescriptionChanged(round: Round): string | undefined {
	const changes = process.env["EDITED_CHANGES"] ?? "";
	if (changes === "") {
		return undefined;
	}
	const parsed: unknown = JSON.parse(changes);
	return editLeavesTicketsAlone(parsed, round.body)
		? "Only the title or the wording of the description changed, not the tickets it refers to, so nothing the reviewer judges changed."
		: undefined;
}

function reviewAgainForTicket(ticket: string): void {
	const pullRequests = pullRequestsToReviewAgain(askGitHub(ticketQuery, ticket));
	console.log(
		pullRequests.length === 0
			? `No open pull request into the default branch closes #${ticket}, so nothing is reviewed again.`
			: `#${ticket} was edited, so these pull requests are reviewed again: ${pullRequests.map((pullRequest) => `#${String(pullRequest.number)}`).join(", ")}`,
	);
	tellGitHub(
		"pulls",
		pullRequests.map((pullRequest) => `${String(pullRequest.number)}@${pullRequest.head}`).join(" "),
	);
}

interface Look {
	verdict: Verdict;
	ticketsHere: number[];
}

function lookAtTheGate(number: string, reviewedCommit: string): Look {
	const pullRequest = readPullRequest(number);
	const verdict = decideMerge(
		factsFrom(
			pullRequest,
			reviewedCommit,
			checksOn(pullRequest.newestCommit),
			checksOn(pullRequest.baseBranch),
			{
				result: process.env["MERGED_CHECK"] ?? "",
				testedMain: process.env["TESTED_MAIN"] ?? "",
			},
			process.env["BASE_BRANCH"] ?? "",
			{
				head: process.env["REVIEWED_HEAD"] ?? "",
				ticket: process.env["REVIEWED_TICKET"] ?? "",
			},
			settings.lineLimit,
		),
	);
	return { verdict, ticketsHere: pullRequest.ticketsHere };
}

function settledLook(number: string, reviewedCommit: string): Look {
	for (let attempt = 1; attempt <= looksBeforeGivingUp; attempt += 1) {
		const look = lookAtTheGate(number, reviewedCommit);
		if (look.verdict.kind !== "wait") {
			return look;
		}
		execFileSync("sleep", [String(secondsBetweenLooks)]);
	}
	return { verdict: neverSettled(), ticketsHere: [] };
}

function reportLook({ verdict, ticketsHere }: Look): void {
	const text = gateComment(verdict);
	console.log(text ?? `Merge gate: ${verdict.kind}`);
	if (text !== undefined) {
		leaveComment(text);
	}
	tellGitHub("outcome", verdict.kind);
	tellGitHub("tickets", verdict.kind === "merge" ? ticketsHere.join(" ") : "");
}

const [mode, first, second] = process.argv.slice(2);

if (mode === "tickets" && first !== undefined) {
	reviewAgainForTicket(first);
} else if (
	(mode !== "scope" && mode !== "review" && mode !== "gate") ||
	first === undefined ||
	second === undefined
) {
	throw new Error(usage);
} else if (mode === "gate") {
	reportLook(settledLook(first, second));
} else {
	const forOwner = forTheOwner(changedFiles(first, second), settings);

	if (mode === "scope") {
		const round = thisRound();
		const notNow =
			round === undefined
				? undefined
				: (whyNotReview(round, second, process.env["BASE_BRANCH"] ?? "") ??
					onlyTheDescriptionChanged(round));
		if (notNow !== undefined) {
			console.log(notNow);
			tellGitHub("outcome", "skip");
		} else {
			console.log(
				forOwner.length > 0
					? `This change touches the rules, or the files that guard them, so it goes to the owner: ${forOwner.join(", ")}`
					: "Nothing in this change is the owner's.",
			);
			tellGitHub("outcome", forOwner.length > 0 ? "owner" : "reviewable");
		}
	} else {
		review(first, second, forOwner);
	}
}
