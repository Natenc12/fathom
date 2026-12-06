import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProjectSettings } from "../checks/project.ts";
import {
	comment,
	decide,
	reviewFromAnswer,
	askInTurn,
	reviewSchema,
	hitItsLimit,
	instructions,
	leavesAComment,
	leavesNothingToFix,
	ownerOnlyFiles,
	alwaysTheOwners,
	requirements,
	rulesCommit,
	type Finding,
	type Review,
	type Ruling,
} from "./reviewer.ts";

const settings: ProjectSettings = {
	ruleFiles: ["docs/vision.md", "docs/theory.md"],
	proseFiles: ["README.md"],
	privateFiles: [],
	ownerOnly: ["deploy/", "release.config.ts"],
	reviewerNotes: ["A choice is also anything that changes what the AI is told."],
};

const againstFinding: Finding = {
	requirement: "against",
	evidence: "Streaks and reminders. Not needed for the first version.",
	explanation: "The change adds a streak counter.",
};

const unsettledFinding: Finding = {
	requirement: "unsettled",
	evidence: "The change shows prices in dollars. No line mentions a currency.",
	explanation: "The owner has not said which currency to show.",
};

const defectFinding: Finding = {
	requirement: "defect",
	evidence: "src/average.ts:3",
	explanation: "The function returns the sum.",
};

const checkFinding: Finding = {
	requirement: "check",
	evidence: "checks/romaji.test.ts:12",
	explanation: "The change deletes the test for long vowels.",
};

const keepsHowTheOwnerWorks: Ruling = {
	changes: false,
	why: "It only adds a test for long vowels.",
};

const changesHowTheOwnerWorks: Ruling = {
	changes: true,
	why: "It takes deploy/ off the list of files only the owner changes.",
};

function reviewOf(
	findings: Finding[],
	howTheOwnerWorks: Ruling = keepsHowTheOwnerWorks,
): Review {
	return { findings, howTheOwnerWorks };
}

function answerWith(
	findings: unknown,
	howTheOwnerWorks: unknown = keepsHowTheOwnerWorks,
): unknown {
	return { is_error: false, structured_output: { findings, howTheOwnerWorks } };
}

test("changes to the rules, the checks, the reviewer and the gate are for the owner only", () => {
	assert.deepEqual(
		ownerOnlyFiles(
			[
				"docs/vision.md",
				"docs/theory.md",
				".github/workflows/review.yml",
				"review/reviewer.ts",
				"checks/vision.test.ts",
				".board/project.json",
				"eslint.config.ts",
				"tsconfig.json",
				"deploy/production.ts",
				"release.config.ts",
				"src/record.ts",
				"docs/vision.md.txt",
				"src/eslint.config.ts",
				"package.json",
			],
			settings,
		),
		[
			"docs/vision.md",
			"docs/theory.md",
			".github/workflows/review.yml",
			"review/reviewer.ts",
			"checks/vision.test.ts",
			".board/project.json",
			"eslint.config.ts",
			"tsconfig.json",
			"deploy/production.ts",
			"release.config.ts",
		],
	);
});

test("no findings is a pass", () => {
	assert.deepEqual(decide(reviewOf([]), [], settings), {
		kind: "pass",
		withoutTheOwner: null,
	});
});

test("a defect denies and leaves the pull request open", () => {
	assert.deepEqual(decide(reviewOf([defectFinding]), [], settings), {
		kind: "deny",
		close: false,
		findings: [defectFinding],
	});
});

test("a choice against the rules denies and closes the pull request", () => {
	assert.deepEqual(decide(reviewOf([defectFinding, againstFinding]), [], settings), {
		kind: "deny",
		close: true,
		findings: [defectFinding, againstFinding],
	});
});

test("a choice nothing settles goes to the owner and is neither passed nor closed", () => {
	assert.deepEqual(decide(reviewOf([unsettledFinding]), [], settings), {
		kind: "ask",
		findings: [unsettledFinding],
	});
});

test("an unsettled choice beside a defect is denied, so the defect is fixed first", () => {
	assert.deepEqual(decide(reviewOf([unsettledFinding, defectFinding]), [], settings), {
		kind: "deny",
		close: false,
		findings: [unsettledFinding, defectFinding],
	});
});

test("the reviewer is told not to settle a choice itself, and is given the project's notes", () => {
	const text = instructions(settings);

	assert.match(text, /Do not settle it yourself in either direction/);
	assert.match(text, /A choice listed under Undecided is unsettled/);
	assert.match(text, /A choice is also anything that changes what the AI is told\./);
});

test("the reviewer does not take a decision the board made as the owner's", () => {
	const text = instructions(settings);

	assert.match(text, /marked \(board\) was made by the agent that runs the board, not by the owner/);
	assert.match(text, /spends money, uses a real account/);
	assert.doesNotMatch(text, /choices the owner already made/);
});

test("the reviewer's findings and its ruling on how the owner works are read from its answer", () => {
	assert.deepEqual(
		reviewFromAnswer(answerWith([againstFinding], changesHowTheOwnerWorks)),
		reviewOf([againstFinding], changesHowTheOwnerWorks),
	);
});

test("an answer without a well-formed ruling on how the owner works gives no verdict", () => {
	assert.throws(() =>
		reviewFromAnswer({ is_error: false, structured_output: { findings: [] } }),
	);
	for (const ruling of [
		null,
		"no",
		{ why: "It only adds a test." },
		{ changes: "false", why: "It only adds a test." },
		{ changes: false },
		{ changes: false, why: "" },
		{ changes: false, why: 3 },
	]) {
		assert.throws(() => reviewFromAnswer(answerWith([], ruling)), Error, JSON.stringify(ruling));
	}
});

test("a reviewer that did not finish gives no verdict", () => {
	assert.throws(() =>
		reviewFromAnswer({ is_error: true, structured_output: { findings: [] } }),
	);
	assert.throws(() => reviewFromAnswer({ is_error: false }));
	assert.throws(() => reviewFromAnswer("no findings"));
});

test("a reviewer model that reached its usage limit is told apart from one that answered or failed otherwise", () => {
	const limited = {
		type: "result",
		subtype: "success",
		is_error: true,
		api_error_status: 429,
		result: "You've hit your limit. Switch to another model to continue.",
	};
	assert.equal(hitItsLimit(JSON.stringify(limited)), true);
	assert.equal(hitItsLimit(JSON.stringify(answerWith([againstFinding]))), false);
	assert.equal(
		hitItsLimit(JSON.stringify({ ...limited, api_error_status: 500 })),
		false,
	);
	assert.equal(
		hitItsLimit(JSON.stringify({ ...limited, is_error: false })),
		false,
	);
	assert.equal(hitItsLimit(""), false);
	assert.equal(hitItsLimit("not json"), false);
});

const limitOutput = JSON.stringify({
	type: "result",
	subtype: "success",
	is_error: true,
	api_error_status: 429,
	result: "You've hit your limit. Switch to another model to continue.",
});

const finishedOutput = JSON.stringify(answerWith([againstFinding]));

test("the review is asked of the next model only when the one before has reached its usage limit, whether or not it exited with a failure", () => {
	for (const failure of [null, new Error("exited with 1")]) {
		const asked: string[] = [];
		const told: string[] = [];
		const answer = askInTurn(
			["first", "second", "third"],
			(model) => {
				asked.push(model);
				return model === "first"
					? { model, output: limitOutput, failure }
					: { model, output: finishedOutput, failure: null };
			},
			(line) => told.push(line),
		);
		assert.deepEqual(asked, ["first", "second"]);
		assert.deepEqual(answer, { model: "second", output: finishedOutput, failure: null });
		assert.deepEqual(told, [
			"first has reached its usage limit, so the review is asked of second instead.",
		]);
	}
});

test("a model that answers, or fails for any other reason, is the last one asked", () => {
	const broken = new Error("the command was not found");
	for (const first of [
		{ model: "first", output: finishedOutput, failure: null },
		{ model: "first", output: "", failure: broken },
		{ model: "first", output: JSON.stringify({ is_error: true, api_error_status: 500 }), failure: broken },
	]) {
		const asked: string[] = [];
		const answer = askInTurn(["first", "second"], (model) => {
			asked.push(model);
			return first;
		});
		assert.deepEqual(asked, ["first"]);
		assert.equal(answer, first);
	}
});

test("when every model has reached its usage limit, the last answer is kept and gives no verdict", () => {
	const answer = askInTurn(["first", "second"], (model) => ({
		model,
		output: limitOutput,
		failure: null,
	}));
	assert.equal(answer.model, "second");
	assert.throws(() => reviewFromAnswer(JSON.parse(answer.output)));
});

test("a finding with an unknown requirement or a missing part is refused", () => {
	assert.throws(() =>
		reviewFromAnswer(answerWith([{ ...againstFinding, requirement: "taste" }])),
	);
	assert.throws(() =>
		reviewFromAnswer(answerWith([{ requirement: "against", evidence: "x" }])),
	);
});

test("the answer shape offers exactly the known requirements", () => {
	assert.deepEqual(
		reviewSchema.properties.findings.items.properties.requirement.enum,
		requirements,
	);
});

test("the answer shape requires a ruling on how the owner works, yes or no with a reason", () => {
	assert.deepEqual(reviewSchema.required, ["findings", "howTheOwnerWorks"]);
	assert.deepEqual(reviewSchema.properties.howTheOwnerWorks, {
		type: "object",
		properties: {
			changes: { type: "boolean" },
			why: { type: "string" },
		},
		required: ["changes", "why"],
		additionalProperties: false,
	});
});

test("a denial quotes the evidence and says whether it was closed", () => {
	const text = comment(decide(reviewOf([againstFinding]), [], settings));

	assert.match(text, /^## Review: denied/);
	assert.match(text, /has been closed/);
	assert.match(text, /> Streaks and reminders\./);
	assert.match(text, /The change adds a streak counter\./);
});

test("a denial for a defect says the pull request stays open", () => {
	assert.match(comment(decide(reviewOf([defectFinding]), [], settings)), /stays open/);
});

test("an unsettled choice is put to the owner with the choice named", () => {
	const text = comment(decide(reviewOf([unsettledFinding]), [], settings));

	assert.match(text, /^## Review: needs the owner/);
	assert.match(text, /> The change shows prices in dollars\./);
	assert.doesNotMatch(text, /closed/);
});

test("a comment cannot notify anyone", () => {
	const text = comment(
		decide(reviewOf([{ ...defectFinding, explanation: "Ask @someone to look." }]), [], settings),
	);

	assert.doesNotMatch(text, /@someone/);
});

const ownerOnlyChange = ["checks/romaji.test.ts"];

const rubric =
	"A change keeps how the owner works the same when it only fixes something so it does what its documentation already says, makes a check stricter, adds tests, restructures code without changing what it does, makes a script more robust, or rewords text without changing its meaning. A change alters how the owner works when it changes any of these: what the owner is asked, shown or has to do; who decides what (the owner, the vision or the board); what the factory does on its own, or stops doing; anything that lets through what was stopped before, such as a check, a test, a review requirement, a list of protected files or a limit; or these rules about what needs the owner. When unsure, it alters how the owner works.";

test("a change to the rules always goes to the owner, whatever the reviewer rules and finds", () => {
	const files = ["docs/theory.md", "checks/romaji.test.ts"];
	for (const ruling of [keepsHowTheOwnerWorks, changesHowTheOwnerWorks]) {
		for (const findings of [[], [defectFinding], [unsettledFinding], [againstFinding]]) {
			assert.deepEqual(decide(reviewOf(findings, ruling), files, settings), {
				kind: "owner",
				files,
				changesTheRules: true,
				why: ruling.why,
				findings,
			});
		}
	}
});

test("a change to the review, the merge gate, their workflows or the settings that name the rules always goes to the owner", () => {
	for (const file of [
		".board/project.json",
		".github/workflows/review.yml",
		".github/workflows/added.yaml",
		"review/reviewer.ts",
		"review/run.ts",
		"checks/project.ts",
	]) {
		const files = [file];
		assert.deepEqual(decide(reviewOf([], keepsHowTheOwnerWorks), files, settings), {
			kind: "owner",
			files,
			changesTheRules: true,
			why: keepsHowTheOwnerWorks.why,
			findings: [],
		}, file);
	}
});

test("once a pull request has gone to the owner, a later review cannot pass it", () => {
	assert.deepEqual(decide(reviewOf([], keepsHowTheOwnerWorks), ownerOnlyChange, settings, true), {
		kind: "owner",
		files: ownerOnlyChange,
		changesTheRules: false,
		why: "An earlier review sent this pull request to the owner, and a later push does not take that back.",
		findings: [],
	});
	assert.deepEqual(decide(reviewOf([]), [], settings, true), {
		kind: "owner",
		files: [],
		changesTheRules: false,
		why: "An earlier review sent this pull request to the owner, and a later push does not take that back.",
		findings: [],
	});
});

test("scope sends to the owner at once only what always goes to them", () => {
	assert.deepEqual(alwaysTheOwners(["src/a.ts", "checks/romaji.test.ts", "review/gate.ts", "docs/vision.md"], settings), [
		"review/gate.ts",
		"docs/vision.md",
	]);
});

test("an owner-only change the reviewer rules alters how the owner works goes to the owner, and never passes, asks or closes by itself", () => {
	for (const findings of [[], [defectFinding], [unsettledFinding], [againstFinding]]) {
		assert.deepEqual(
			decide(reviewOf(findings, changesHowTheOwnerWorks), ownerOnlyChange, settings),
			{
				kind: "owner",
				files: ownerOnlyChange,
				changesTheRules: false,
				why: changesHowTheOwnerWorks.why,
				findings,
			},
		);
	}
});

test("an owner-only change that keeps how the owner works is decided like any other change", () => {
	assert.deepEqual(decide(reviewOf([]), ownerOnlyChange, settings), {
		kind: "pass",
		withoutTheOwner: { files: ownerOnlyChange, why: keepsHowTheOwnerWorks.why },
	});
	assert.deepEqual(decide(reviewOf([defectFinding]), ownerOnlyChange, settings), {
		kind: "deny",
		close: false,
		findings: [defectFinding],
	});
	assert.deepEqual(decide(reviewOf([checkFinding]), ownerOnlyChange, settings), {
		kind: "deny",
		close: false,
		findings: [checkFinding],
	});
	assert.deepEqual(decide(reviewOf([againstFinding]), ownerOnlyChange, settings), {
		kind: "deny",
		close: true,
		findings: [againstFinding],
	});
	assert.deepEqual(decide(reviewOf([unsettledFinding]), ownerOnlyChange, settings), {
		kind: "ask",
		findings: [unsettledFinding],
	});
});

test("the ruling on how the owner works does not matter when no file is the owner's", () => {
	assert.deepEqual(decide(reviewOf([], changesHowTheOwnerWorks), [], settings), {
		kind: "pass",
		withoutTheOwner: null,
	});
});

test("only a pass, or an owner's change with no findings, leaves nothing to fix", () => {
	assert.equal(leavesNothingToFix(decide(reviewOf([]), [], settings)), true);
	assert.equal(leavesNothingToFix(decide(reviewOf([]), ownerOnlyChange, settings)), true);
	assert.equal(
		leavesNothingToFix(decide(reviewOf([], changesHowTheOwnerWorks), ownerOnlyChange, settings)),
		true,
	);
	assert.equal(
		leavesNothingToFix(decide(reviewOf([defectFinding], changesHowTheOwnerWorks), ownerOnlyChange, settings)),
		false,
	);
	assert.equal(leavesNothingToFix(decide(reviewOf([defectFinding]), ownerOnlyChange, settings)), false);
	assert.equal(leavesNothingToFix(decide(reviewOf([defectFinding]), [], settings)), false);
	assert.equal(leavesNothingToFix(decide(reviewOf([unsettledFinding]), [], settings)), false);
});

test("the reviewer is told which files are the owner's, and not to read them as approved", () => {
	const text = instructions(settings, ownerOnlyChange);

	assert.match(text, /- checks\/romaji\.test\.ts/);
	assert.match(text, /Do not report a finding only because one of them changed\./);
	assert.doesNotMatch(text, /as if the owner had approved/);
	assert.match(text, /Still report a defect inside those files, and any check they weaken\./);
	assert.doesNotMatch(instructions(settings), /only the owner may change/);
});

test("the reviewer is given the rubric for whether a change alters how the owner works, word for word", () => {
	for (const text of [instructions(settings), instructions(settings, ownerOnlyChange)]) {
		assert.ok(text.includes(rubric));
		assert.match(text, /`howTheOwnerWorks`/);
	}
	assert.match(
		instructions(settings, ownerOnlyChange),
		/whether those files may change without the owner/i,
	);
});

test("an owner's change is judged by the rules as it leaves them, any other change by the rules it found", () => {
	assert.equal(rulesCommit("base", "head", ["docs/vision.md"]), "head");
	assert.equal(rulesCommit("base", "head", []), "base");
});

test("the owner is told which files need them, that the rules changed, and that nothing was found", () => {
	const text = comment(decide(reviewOf([]), ["docs/vision.md"], settings));

	assert.match(text, /^## Review: for the owner/);
	assert.match(text, /- `docs\/vision\.md`/);
	assert.match(text, /It changes the rules/);
	assert.doesNotMatch(text, /It only adds a test/);
	assert.match(text, /found no reason to turn it down/);
	assert.match(text, /Nothing here is merged or closed automatically\./);
});

test("the owner is told why the reviewer ruled that a change alters how they work", () => {
	const text = comment(decide(reviewOf([], changesHowTheOwnerWorks), ownerOnlyChange, settings));

	assert.match(text, /^## Review: for the owner/);
	assert.match(text, /- `checks\/romaji\.test\.ts`/);
	assert.match(text, /> It takes deploy\/ off the list of files only the owner changes\./);
	assert.doesNotMatch(text, /It changes the rules/);
});

test("the owner is shown what the reviewer found in a change only they can merge", () => {
	const text = comment(
		decide(reviewOf([defectFinding, againstFinding], changesHowTheOwnerWorks), ownerOnlyChange, settings),
	);

	assert.match(text, /^## Review: for the owner/);
	assert.match(text, /### Does not work as described/);
	assert.match(text, /> src\/average\.ts:3/);
	assert.match(text, /### Goes against the rules/);
	assert.doesNotMatch(text, /has been closed/);
	assert.doesNotMatch(text, /found no reason/);
});

test("a pass of an owner-only change leaves a comment the owner's digest can list, naming the files and the reviewer's reason", () => {
	const outcome = decide(reviewOf([]), ownerOnlyChange, settings);
	const text = comment(outcome);

	assert.equal(text.split("\n")[0], "## Review: passed without the owner");
	assert.match(text, /- `checks\/romaji\.test\.ts`/);
	assert.match(text, /> It only adds a test for long vowels\./);
	assert.equal(leavesAComment(outcome), true);
});

test("a plain pass leaves no comment, and every other outcome leaves one", () => {
	assert.equal(leavesAComment(decide(reviewOf([]), [], settings)), false);
	assert.equal(leavesAComment(decide(reviewOf([defectFinding]), [], settings)), true);
	assert.equal(leavesAComment(decide(reviewOf([unsettledFinding]), [], settings)), true);
	assert.equal(
		leavesAComment(decide(reviewOf([], changesHowTheOwnerWorks), ownerOnlyChange, settings)),
		true,
	);
});

test("the reason in a pass without the owner cannot notify anyone", () => {
	const text = comment(
		decide(reviewOf([], { changes: false, why: "Ask @someone to look." }), ownerOnlyChange, settings),
	);

	assert.doesNotMatch(text, /@someone/);
});
