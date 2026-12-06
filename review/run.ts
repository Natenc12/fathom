import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	mkdirSync,
	mkdtempSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readSettings } from "../checks/project.ts";
import { decideMerge, gateComment, neverSettled, type Verdict } from "./gate.ts";
import {
	factsFrom,
	pullRequestFrom,
	pullRequestQuery,
	type PullRequest,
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
	ownerOnlyFiles,
	alwaysTheOwners,
	reviewerModels,
	rulesCommit,
	type Asked,
	type Outcome,
} from "./reviewer.ts";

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

function readPullRequest(number: string): PullRequest {
	const [owner, name] = fromEnvironment("GH_REPO").split("/");
	if (owner === undefined || name === undefined) {
		throw new Error("GH_REPO must look like owner/name.");
	}
	return pullRequestFrom(
		gitHub(
			"api",
			"graphql",
			"-f",
			`query=${pullRequestQuery}`,
			"-f",
			`owner=${owner}`,
			"-f",
			`name=${name}`,
			"-F",
			`number=${number}`,
		),
	);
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

function thisPullRequest(): PullRequest | undefined {
	const number = process.env["PULL_REQUEST"];
	return number === undefined || number === "" ? undefined : readPullRequest(number);
}

function layOutMaterial(
	base: string,
	head: string,
	ownerOnly: readonly string[],
	pullRequest: PullRequest | undefined,
): string {
	const folder = mkdtempSync(path.join(tmpdir(), "review-"));
	const rulesFolder = path.join(folder, "rules");
	const changeFolder = path.join(folder, "change");
	mkdirSync(rulesFolder);
	mkdirSync(changeFolder);

	const judgedBy = rulesCommit(base, head, ownerOnly);
	for (const file of settings.ruleFiles) {
		const text = rulesAsOf(judgedBy, file);
		if (text !== undefined) {
			writeFileSync(path.join(rulesFolder, path.basename(file)), text);
		}
	}
	writeFileSync(
		path.join(folder, "change.diff"),
		git("diff", `${base}...${head}`),
	);
	writeFileSync(
		path.join(folder, "description.txt"),
		process.env["REVIEW_DESCRIPTION"] ??
			git("log", "--format=%B", `${base}..${head}`),
	);

	if (pullRequest !== undefined && pullRequest.ticketText !== "") {
		writeFileSync(path.join(folder, "ticket.txt"), pullRequest.ticketText);
	}

	const archive = execFileSync("git", ["archive", head], {
		cwd: repositoryRoot,
		maxBuffer: largeOutput,
	});
	execFileSync("tar", ["-x", "-C", changeFolder], { input: archive });

	return folder;
}

function askReviewerWith(
	model: string,
	folder: string,
	ownerOnly: readonly string[],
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
				input: instructions(settings, ownerOnly),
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

function askReviewer(folder: string, ownerOnly: readonly string[]): unknown {
	const asked = askInTurn(
		reviewerModels,
		(model) => {
			console.log(`The review is asked of ${model}.`);
			return askReviewerWith(model, folder, ownerOnly);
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

function report(outcome: Outcome): void {
	const text = comment(outcome);
	console.log(text);

	if (leavesAComment(outcome)) {
		leaveComment(text);
	}
	tellGitHub("outcome", outcome.kind);
	tellGitHub("comment", String(leavesAComment(outcome)));
	tellGitHub("close", String(outcome.kind === "deny" && outcome.close));
	tellGitHub("clean", String(leavesNothingToFix(outcome)));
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

if (
	(mode !== "scope" && mode !== "review" && mode !== "gate") ||
	first === undefined ||
	second === undefined
) {
	throw new Error(usage);
}

if (mode === "gate") {
	reportLook(settledLook(first, second));
} else {
	const ownerOnly = ownerOnlyFiles(changedFiles(first, second), settings);
	const pullRequest = thisPullRequest();
	const ruledBefore = pullRequest?.ruledForTheOwner ?? false;

	if (mode === "scope") {
		const always = alwaysTheOwners(ownerOnly, settings);
		console.log(
			always.length > 0
				? `This change touches files that always go to the owner: ${always.join(", ")}`
				: ruledBefore
					? "An earlier review sent this pull request to the owner."
					: ownerOnly.length > 0
						? `The reviewer rules on whether these owner's files may change without the owner: ${ownerOnly.join(", ")}`
						: "Nothing in this change is for the owner only.",
		);
		tellGitHub("outcome", always.length > 0 || ruledBefore ? "owner" : "reviewable");
	} else {
		report(
			decide(
				reviewFromAnswer(
					askReviewer(
						layOutMaterial(first, second, ownerOnly, pullRequest),
						ownerOnly,
					),
				),
				ownerOnly,
				settings,
				ruledBefore,
			),
		);
	}
}
