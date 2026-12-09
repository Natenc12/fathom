import eslint from "@eslint/js";
import type { Linter, Rule } from "eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const noComments: Rule.RuleModule = {
	meta: {
		type: "problem",
		schema: [],
		messages: {
			banned:
				"Comments are not allowed. Say it in the code: rename the thing, extract a function, or write a test that pins the behaviour. If this comment explains a workaround, fix the cause instead.",
		},
	},
	create(context) {
		return {
			Program() {
				for (const comment of context.sourceCode.getAllComments()) {
					context.report({
						loc: comment.loc ?? { line: 1, column: 0 },
						messageId: "banned",
					});
				}
			},
		};
	},
};

const scratchFolderHelper = "checks/scratch.ts";

const tempFolderMakers = [
	"mkdtemp",
	"mkdtempSync",
	"mkdtempDisposable",
	"mkdtempDisposableSync",
];

const useTheScratchHelper = `Make temporary folders with ${scratchFolderHelper}: scratchFolder(t) in a test, inScratchFolder(prefix, work) anywhere else. Both delete the folder when the test or the work ends. A folder made any other way is left behind in the temp folder on every run.`;

const testFiles = [
	"**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
	"**/playwright*.config.{ts,mts,cts,js,mjs,cjs}",
];

const neverOpenAWindow =
	"Tests must never open a window on the owner's screen. Test the logic without the window: run browsers headless, and stub out Electron. The reviewer watches the real window.";

const programRunner = "/^(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)$/";

const runsAProgram = `CallExpression:matches([callee.name=${programRunner}], [callee.property.name=${programRunner}])`;

function textMatching(pattern: string): string {
	return `:matches(Literal[value=${pattern}], TemplateElement[value.raw=${pattern}])`;
}

const browserWindowOpeners = [
	"Identifier[name='_electron']",
	`${runsAProgram} ${textMatching("/--headed\\b/")}`,
	"Property:matches([key.name='headless'], [key.value='headless'])[value.value=false]",
];

const electronInTests = [
	"ImportDeclaration[source.value='electron'][importKind!='type']",
	"ImportExpression[source.value='electron']",
	"CallExpression[arguments.0.value='electron']",
	textMatching("/\\brequire\\(\\s*[\"']electron[\"']\\s*\\)/"),
	`${runsAProgram} ${textMatching("/\\belectron\\b/")}`,
];

function windowRule(selectors: readonly string[]): Linter.RuleEntry {
	return ["error", ...selectors.map((selector) => ({ selector, message: neverOpenAWindow }))];
}

export default defineConfig(
	globalIgnores(["node_modules/", ".venv/", ".work/"]),
	eslint.configs.recommended,
	tseslint.configs.strictTypeChecked,
	tseslint.configs.stylisticTypeChecked,
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
		linterOptions: {
			noInlineConfig: true,
			reportUnusedDisableDirectives: "error",
		},
		plugins: { local: { rules: { "no-comments": noComments } } },
		rules: {
			"local/no-comments": "error",
			"@typescript-eslint/no-floating-promises": [
				"error",
				{
					allowForKnownSafeCalls: [
						{
							from: "package",
							package: "node:test",
							name: ["test", "it", "describe", "suite"],
						},
					],
				},
			],
		},
	},
	{
		ignores: [scratchFolderHelper],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					paths: ["node:fs", "fs", "node:fs/promises", "fs/promises"].map(
						(name) => ({
							name,
							importNames: tempFolderMakers,
							message: useTheScratchHelper,
						}),
					),
				},
			],
			"no-restricted-properties": [
				"error",
				...tempFolderMakers.map((property) => ({
					property,
					message: useTheScratchHelper,
				})),
			],
		},
	},
	{
		rules: { "no-restricted-syntax": windowRule(browserWindowOpeners) },
	},
	{
		files: testFiles,
		rules: { "no-restricted-syntax": windowRule([...browserWindowOpeners, ...electronInTests]) },
	},
);
