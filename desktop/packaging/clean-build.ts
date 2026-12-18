import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { appFolder, appNames, editionFile, type Edition } from "../install.ts";
import { builtApp, repositoryRoot, runTests } from "./layout.ts";
import { modelFolderRefusal } from "./model-folder.ts";

const editions: Edition[] = ["app", "demo"];
const longest = { timeout: 3_600_000 };
const planted = {
	window: ["planted-notes.ts", "renderer/planted.html", "fixtures/planted.ts"],
	python: ["planted_module.py"],
};

function build(checkout: string, edition: Edition): number | null {
	const run = spawnSync("npm", ["run", "build-app", ...(edition === "demo" ? ["--", "--demo"] : [])], {
		cwd: checkout,
		stdio: "inherit",
	});
	return run.status;
}

function prove(checkout: string, edition: Edition, buildTrees: string[]): number | null {
	return runTests(checkout, path.join(checkout, "desktop", "packaging", "prove-app.ts"), {
		GCT_BUILT_APP: builtApp(checkout, edition),
		GCT_BUILT_FROM: checkout,
		GCT_BUILD_TREES: buildTrees.join(path.delimiter),
	});
}

function shippedFiles(folderInApp: string): string[] {
	return readdirSync(folderInApp, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(folderInApp, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
		.sort();
}

test("a fresh clone builds both apps, which keep working once the clone moves", longest, async (t) => {
	const refusal = modelFolderRefusal(repositoryRoot, process.env);
	assert.equal(refusal, undefined, refusal);
	const folder = scratchFolder(t, "clean-build-");
	const firstPlace = path.join(folder, "checkout");
	const movedPlace = path.join(folder, "moved checkout");

	await t.test("a fresh clone builds both apps from the code git tracks, leaving out untracked files", (t) => {
		const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
		execFileSync("git", ["clone", "--quiet", "--no-checkout", repositoryRoot, firstPlace]);
		execFileSync("git", ["checkout", "--quiet", "--detach", head], { cwd: firstPlace });
		for (const file of planted.window) {
			mkdirSync(path.dirname(path.join(firstPlace, "desktop", file)), { recursive: true });
			writeFileSync(path.join(firstPlace, "desktop", file), "export const planted = true;\n");
		}
		for (const file of planted.python) {
			writeFileSync(path.join(firstPlace, "src", "gct", file), "PLANTED = True\n");
		}

		for (const edition of editions) {
			assert.equal(build(firstPlace, edition), 0, `npm run build-app for the ${edition}`);
		}

		for (const edition of editions) {
			const resources = path.join(builtApp(firstPlace, edition), "Contents", "Resources");
			const windowCode = shippedFiles(path.join(resources, appFolder));
			const identity = JSON.parse(readFileSync(path.join(resources, appFolder, editionFile), "utf8")) as Record<string, unknown>;
			t.diagnostic(`${appNames[edition]}.app window code: ${windowCode.join(", ")}`);

			assert.deepEqual(identity, { edition, commit: head, uncommittedChanges: false });
			assert.deepEqual(
				windowCode.filter((file) => planted.window.includes(file)),
				[],
			);
			assert.deepEqual(
				readdirSync(path.join(resources, "python", "lib"), { recursive: true }).filter((file) =>
					planted.python.some((name) => String(file).endsWith(name)),
				),
				[],
			);
		}
		assert.deepEqual(readdirSync(path.join(firstPlace, "dist")).sort(), ["Grounded Class Tutor Demo.app", "Grounded Class Tutor.app"]);
	});

	await t.test("after the source folder moves, both apps still pass every check and name neither folder", () => {
		assert.ok(existsSync(builtApp(firstPlace, "app")) && existsSync(builtApp(firstPlace, "demo")), "the first test built both apps");
		renameSync(firstPlace, movedPlace);
		const oldBuildTrees = [firstPlace, ...editions.map((edition) => path.join(firstPlace, "dist", `.building ${appNames[edition]}`))];

		for (const edition of editions) {
			assert.equal(prove(movedPlace, edition, oldBuildTrees), 0, `prove-app for the moved ${edition}`);
		}
	});

	await t.test("a build whose checks fail leaves the earlier app exactly as it was", () => {
		const demo = builtApp(movedPlace, "demo");
		assert.ok(existsSync(demo), "the earlier tests built the demo app");
		const before = shippedFiles(demo);
		const identity = readFileSync(path.join(demo, "Contents", "Resources", appFolder, editionFile));
		writeFileSync(path.join(movedPlace, "desktop", "left-behind.log"), "helper output that must never ship\n");
		execFileSync("git", ["add", "--force", "desktop/left-behind.log"], { cwd: movedPlace });

		const status = build(movedPlace, "demo");

		assert.equal(status, 1);
		assert.deepEqual(shippedFiles(demo), before);
		assert.deepEqual(readFileSync(path.join(demo, "Contents", "Resources", appFolder, editionFile)), identity);
		assert.deepEqual(readdirSync(path.join(movedPlace, "dist")).sort(), ["Grounded Class Tutor Demo.app", "Grounded Class Tutor.app"]);
	});
});
