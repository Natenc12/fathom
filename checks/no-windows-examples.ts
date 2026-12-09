export const windowOpeningTests = {
	"Playwright's Electron launcher": `import { _electron as electron } from "@playwright/test";\nawait electron.launch({ args: ["."] });\n`,
	"Playwright's Electron launcher, from playwright": `import { _electron } from "playwright";\nawait _electron.launch({ args: ["."] });\n`,
	"Playwright's Electron launcher, from playwright-core": `import * as playwright from "playwright-core";\nawait playwright._electron.launch({ args: ["."] });\n`,
	"Playwright's Electron launcher, imported when the test runs": `const { _electron } = await import("playwright");\nawait _electron.launch({ args: ["."] });\n`,
	"importing Electron": `import electron from "electron";\nconsole.log(electron);\n`,
	"importing Electron when the test runs": `const electron = await import("electron");\nconsole.log(electron);\n`,
	"requiring Electron": `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconsole.log(require("electron"));\n`,
	"requiring Electron without naming require": `import { createRequire } from "node:module";\nimport { spawn } from "node:child_process";\nconst electron: unknown = createRequire(import.meta.url)("electron");\nspawn(String(electron), ["main.ts"]);\n`,
	"Electron's window used inside code a test sends to the app": `export const shown = \`require("electron").BrowserWindow.getAllWindows()\`;\n`,
	"spawning Electron": `import { spawn } from "node:child_process";\nspawn("npx", ["electron", "."]);\n`,
	"spawning Electron through the module": `import childProcess from "node:child_process";\nchildProcess.execSync(\`npx electron \${"."}\`);\n`,
	"a browser that is not headless": `import { chromium } from "@playwright/test";\nawait chromium.launch({ headless: false });\n`,
	"a test that turns headless off": `const options = { "headless": false };\nconsole.log(options);\n`,
	"running Playwright headed": `import { execSync } from "node:child_process";\nexecSync("npx playwright test --headed");\n`,
};

export const windowOpeningConfigs = {
	"a headed Playwright config": `const config = { use: { headless: false } };\nconsole.log(config);\n`,
	"a headed Playwright project": `const config = { projects: [{ name: "chromium", use: { "headless": false } }] };\nconsole.log(config);\n`,
};

export const testsWithoutAWindow = {
	"a headless browser": `import { chromium } from "@playwright/test";\nawait chromium.launch();\nawait chromium.launch({ headless: true });\n`,
	"Electron's types only": `import type { BrowserWindow } from "electron";\nexport function title(window: BrowserWindow): string {\n\treturn window.getTitle();\n}\n`,
	"spawning another program": `import { spawn } from "node:child_process";\nspawn("node", ["--version"]);\n`,
};
