import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { readSettings } from "../checks/project.ts";
import { inScratchFolder } from "../checks/scratch.ts";
import { isTestOrExampleData } from "../checks/test-files.ts";
import { decideMerge, gateComment, neverSettled, type Verdict } from "./gate.ts";
import {
	closedAttemptsFrom,
	closedAttemptsQuery,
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
	closedAttemptsText,
	earlierReviews,
	earlierReviewsText,
	inputsHash,
	lastRecorded,
	marker,
	planRound,
	recordFor,
	ticketChanges,
	type ClosedAttemptReviews,
	type EarlierReview,
	type Recorded,
} from "./rounds.ts";
import type { ReadVersions } from "./strictness.ts";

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

function versionsBetween(base: string, head: string): ReadVersions {
	const from = git("merge-base", base, head).trim();
	return (file) => ({ before: rulesAsOf(from, file), after: rulesAsOf(head, file) });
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

interface EditedTest {
	file: string;
	before: string;
	after: string | undefined;
}

interface Material {
	diff: string;
	description: string;
	ticketText: string;
	rules: [string, string][];
	editedTests: EditedTest[];
}

function editedTests(base: string, head: string): EditedTest[] {
	const before = git("merge-base", base, head).trim();
	const fields = git("diff", "--no-renames", "--name-status", "-z", "--diff-filter=MDT", `${base}...${head}`).split("\0");
	const edited: EditedTest[] = [];
	for (let at = 0; at + 1 < fields.length; at += 2) {
		const status = fields[at] ?? "";
		const file = fields[at + 1] ?? "";
		if (isTestOrExampleData(file)) {
			edited.push({
				file,
				before: git("show", `${before}:${file}`),
				after: status === "D" ? undefined : git("show", `${head}:${file}`),
			});
		}
	}
	return edited;
}

function testsSinceLastReview(base: string, last: string, head: string): EditedTest[] {
	const before = git("merge-base", base, head).trim();
	const fields = git("diff", "--no-renames", "--name-status", "-z", "--diff-filter=MDT", last, head).split("\0");
	const edited: EditedTest[] = [];
	for (let at = 0; at + 1 < fields.length; at += 2) {
		const status = fields[at] ?? "";
		const file = fields[at + 1] ?? "";
		if (isTestOrExampleData(file) && !existsAt(before, file)) {
			edited.push({
				file,
				before: git("show", `${last}:${file}`),
				after: status === "D" ? undefined : git("show", `${head}:${file}`),
			});
		}
	}
	return edited;
}

function existsAt(commit: string, file: string): boolean {
	try {
		execFileSync("git", ["cat-file", "-e", `${commit}:${file}`], { cwd: repositoryRoot, stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

function writeEditedTests(folder: string, edited: readonly EditedTest[]): void {
	for (const { file, before, after } of edited) {
		writeInto(path.join(folder, "before"), file, before);
		if (after !== undefined) {
			writeInto(path.join(folder, "after"), file, after);
		}
	}
}

function writeInto(folder: string, file: string, text: string): void {
	const where = path.join(folder, file);
	mkdirSync(path.dirname(where), { recursive: true });
	writeFileSync(where, text);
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
	writeEditedTests(path.join(folder, "edited-tests"), material.editedTests);

	const archive = path.join(folder, "change.tar");
	execFileSync("git", ["archive", `--output=${archive}`, head], { cwd: repositoryRoot });
	execFileSync("tar", ["-x", "-f", archive, "-C", changeFolder]);
	rmSync(archive);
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
	base: string,
	head: string,
	round: Round,
): void {
	const history = path.join(folder, "history");
	mkdirSync(history);
	const last = lastRecorded(earlier);
	const since = sinceLastReview(last, head);
	writeFileSync(path.join(history, "earlier-reviews.md"), earlierReviewsText(earlier, since.note));
	if (since.diff !== undefined && last !== undefined) {
		writeFileSync(path.join(history, "since-last-review.diff"), since.diff);
		writeEditedTests(path.join(history, "tests-since-last-review"), testsSinceLastReview(base, last.head, head));
	}
	if (last !== undefined) {
		writeFileSync(
			path.join(history, "ticket-since-last-review.md"),
			ticketChanges(round.tickets, round.ticketText, last, textDiff),
		);
	}
}

function closedAttempts(round: Round): ClosedAttemptReviews[] {
	const attempts = new Map<number, ClosedAttemptReviews>();
	for (const ticket of round.ticketsHere) {
		for (const attempt of closedAttemptsFrom(askGitHub(closedAttemptsQuery, String(ticket)))) {
			attempts.set(attempt.number, { number: attempt.number, reviews: earlierReviews(attempt.comments) });
		}
	}
	return [...attempts.values()]
		.filter((attempt) => attempt.reviews.length > 0)
		.sort((one, other) => one.number - other.number);
}

function layOutClosedAttempts(folder: string, attempts: readonly ClosedAttemptReviews[]): void {
	const history = path.join(folder, "history");
	mkdirSync(history, { recursive: true });
	writeFileSync(path.join(history, "closed-attempts.md"), closedAttemptsText(attempts));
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
		editedTests: editedTests(base, head),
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
	const attempts = round === undefined ? [] : closedAttempts(round);
	inScratchFolder("review-", (folder) => {
		layOutMaterial(folder, head, material);
		if (round !== undefined && earlier.length > 0) {
			layOutHistory(folder, earlier, base, head, round);
		}
		if (attempts.length > 0) {
			layOutClosedAttempts(folder, attempts);
		}
		report(decide(reviewFromAnswer(askReviewer(folder, forOwner)), forOwner, material.rules), {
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
	const forOwner = forTheOwner(changedFiles(first, second), settings, versionsBetween(first, second));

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
