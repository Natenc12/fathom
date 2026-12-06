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

export default defineConfig(
	globalIgnores(["node_modules/"]),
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
);
