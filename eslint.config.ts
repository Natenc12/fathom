import eslint from "@eslint/js";
import type { Rule } from "eslint";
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
);
