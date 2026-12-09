import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";
import { testsWithoutAWindow, windowOpeningConfigs, windowOpeningTests } from "./no-windows-examples.ts";
import { isPythonTestFile } from "./test-files.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const filesNotOnDisk = ["checks/no-windows-examples/window.spec.ts", "checks/no-windows-examples/main.ts", "checks/no-windows-examples/app.test.js", "checks/no-windows-examples/playwright.config.ts", "checks/no-windows-examples/browser.ts"];

const eslint = new ESLint({
	cwd: repositoryRoot,
	flags: ["unstable_native_nodejs_ts_config"],
	overrideConfig: {
		languageOptions: { parserOptions: { projectService: { allowDefaultProject: filesNotOnDisk } } },
	},
});

async function windowProblems(code: string, file: string): Promise<number> {
	const [result] = await eslint.lintText(`${code}export {};\n`, {
		filePath: path.join(repositoryRoot, file),
	});
	assert.ok(result !== undefined);
	assert.deepEqual(result.messages.filter((message) => message.fatal === true), []);
	return result.messages.filter((message) => message.ruleId === "no-restricted-syntax").length;
}

test("the example files this check lints are not files the project has", () => {
	for (const file of filesNotOnDisk) {
		assert.equal(existsSync(path.join(repositoryRoot, file)), false, file);
	}
});

test("the lint check fails on every test that opens a window on the screen", async () => {
	for (const [way, code] of Object.entries(windowOpeningTests)) {
		for (const file of ["checks/scratch.test.ts", "checks/no-windows-examples/window.spec.ts", "checks/no-windows-examples/app.test.js"]) {
			assert.ok((await windowProblems(code, file)) > 0, `${way} in ${file}`);
		}
	}
	for (const [way, code] of Object.entries(windowOpeningConfigs)) {
		assert.ok((await windowProblems(code, "checks/no-windows-examples/playwright.config.ts")) > 0, way);
	}
});

test("the lint check fails on a helper that opens a browser window or Electron for a test", async () => {
	for (const way of ["Playwright's Electron launcher", "a browser that is not headless", "running Playwright headed"] as const) {
		assert.ok((await windowProblems(windowOpeningTests[way], "checks/no-windows-examples/browser.ts")) > 0, way);
	}
});

test("the lint check passes tests that open no window, and code that is not a test", async () => {
	for (const [way, code] of Object.entries(testsWithoutAWindow)) {
		assert.equal(await windowProblems(code, "checks/no-windows-examples/window.spec.ts"), 0, way);
	}
	assert.equal(await windowProblems(windowOpeningTests["importing Electron"], "checks/no-windows-examples/main.ts"), 0);
});

const pythonWindowSigns = {
	"a browser that is not headless": /\bheadless\s*=\s*False\b/,
	"opening the web browser": /\bwebbrowser\.open\w*\s*\(/,
	"importing tkinter": /^\s*(import|from)\s+tkinter\b/m,
	"launching Electron": /\b(subprocess\.\w+|Popen|os\.system|os\.spawn\w*)\s*\([^)]*\belectron\b/,
};

function pythonWindowSignsIn(code: string): string[] {
	return Object.entries(pythonWindowSigns)
		.filter(([, sign]) => sign.test(code))
		.map(([name]) => name);
}

const skippedFolders = /(^|\/)(\.venv|node_modules|\.work)\//;

function pythonTestFiles(): string[] {
	return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
		cwd: repositoryRoot,
		encoding: "utf8",
	})
		.split("\0")
		.filter((file) => isPythonTestFile(file) && !skippedFolders.test(file));
}

test("no Python test opens a window on the screen", () => {
	const opening = pythonTestFiles()
		.map((file) => ({ file, signs: pythonWindowSignsIn(readFileSync(path.join(repositoryRoot, file), "utf8")) }))
		.filter(({ signs }) => signs.length > 0);

	assert.deepEqual(
		opening,
		[],
		"Tests must never open a window on the owner's screen. Test the logic without the window: run browsers headless, and stub out the window. The reviewer watches the real window.",
	);
});

test("the Python check finds every sign of a window, and passes tests without one", () => {
	const opening = {
		"a browser that is not headless": "browser = playwright.chromium.launch(headless=False)\n",
		"opening the web browser": "import webbrowser\nwebbrowser.open('http://localhost:8000')\n",
		"importing tkinter": "import tkinter as tk\nroot = tk.Tk()\n",
		"launching Electron": "import subprocess\nsubprocess.run(\n    ['npx', 'electron', '.'],\n    check=True,\n)\n",
	};
	for (const [sign, code] of Object.entries(opening)) {
		assert.deepEqual(pythonWindowSignsIn(code), [sign], sign);
	}
	assert.deepEqual(
		pythonWindowSignsIn(
			"browser = playwright.chromium.launch(headless=True)\nmonkeypatch.setattr(webbrowser, 'open', opened.append)\nsubprocess.run(['node', '--version'], check=True)\n",
		),
		[],
	);
});
