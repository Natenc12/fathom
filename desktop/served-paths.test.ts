import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { pageOrigin, servePage } from "./main-page.ts";

const library = "/node_modules/temml/dist/temml.mjs";

async function served(address: string): Promise<{ status: number; type: string | null; text: string }> {
	const answer = servePage(new Request(address));
	return { status: answer.status, type: answer.headers.get("content-type"), text: await answer.text() };
}

function imports(text: string): string[] {
	return ts.preProcessFile(text, true, true).importedFiles.map((each) => each.fileName);
}

test("the page server answers the page, its script, the workspace mount and the study workspace on the tutor's own host, and nothing else", async () => {
	const answers = {
		"/": await served(`${pageOrigin}/`),
		"/page.ts": await served(`${pageOrigin}/page.ts`),
		"/mount.ts": await served(`${pageOrigin}/mount.ts`),
		"/workspace.ts": await served(`${pageOrigin}/workspace.ts`),
		"/view.ts": await served(`${pageOrigin}/view.ts`),
		"/perform.ts": await served(`${pageOrigin}/perform.ts`),
		"/pacing.ts": await served(`${pageOrigin}/pacing.ts`),
		"/prose.ts": await served(`${pageOrigin}/prose.ts`),
		"/palette.ts": await served(`${pageOrigin}/palette.ts`),
		"/suggest.ts": await served(`${pageOrigin}/suggest.ts`),
		"/frame.ts": await served(`${pageOrigin}/frame.ts`),
		"/latex.ts": await served(`${pageOrigin}/latex.ts`),
		"/formula.ts": await served(`${pageOrigin}/formula.ts`),
		"/pieces.ts": await served(`${pageOrigin}/pieces.ts`),
		[library]: await served(`${pageOrigin}${library}`),
		"/style.css": await served(`${pageOrigin}/style.css`),
	};
	assert.deepEqual(
		Object.entries(answers).map(([address, answer]) => [address, answer.status, answer.type]),
		[
			["/", 200, "text/html; charset=utf-8"],
			["/page.ts", 200, "text/javascript; charset=utf-8"],
			["/mount.ts", 200, "text/javascript; charset=utf-8"],
			["/workspace.ts", 200, "text/javascript; charset=utf-8"],
			["/view.ts", 200, "text/javascript; charset=utf-8"],
			["/perform.ts", 200, "text/javascript; charset=utf-8"],
			["/pacing.ts", 200, "text/javascript; charset=utf-8"],
			["/prose.ts", 200, "text/javascript; charset=utf-8"],
			["/palette.ts", 200, "text/javascript; charset=utf-8"],
			["/suggest.ts", 200, "text/javascript; charset=utf-8"],
			["/frame.ts", 200, "text/javascript; charset=utf-8"],
			["/latex.ts", 200, "text/javascript; charset=utf-8"],
			["/formula.ts", 200, "text/javascript; charset=utf-8"],
			["/pieces.ts", 200, "text/javascript; charset=utf-8"],
			[library, 200, "text/javascript; charset=utf-8"],
			["/style.css", 200, "text/css; charset=utf-8"],
		],
	);

	for (const address of [
		`${pageOrigin}/contract.ts`,
		`${pageOrigin}/renderer/contract.ts`,
		`${pageOrigin}/renderer/workspace.ts`,
		`${pageOrigin}/renderer/mount.ts`,
		`${pageOrigin}/fixtures/study.ts`,
		`${pageOrigin}/preload.ts`,
		`${pageOrigin}/preload-bridge.ts`,
		`${pageOrigin}/main.ts`,
		`${pageOrigin}/node_modules/temml/package.json`,
		`${pageOrigin}/node_modules/temml/dist/temml.js`,
		`${pageOrigin}/node_modules/electron/index.js`,
		"tutor://other/workspace.ts",
		"tutor://other/mount.ts",
	]) {
		assert.equal((await served(address)).status, 404, address);
	}
});

test("every module the page loads at run time is served, and the contract is imported only as a type", async () => {
	const page = await served(`${pageOrigin}/`);
	const scripts = [...page.text.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((found) => found[1]);
	assert.deepEqual(scripts, ["page.ts"]);

	const waiting = [`${pageOrigin}/page.ts`];
	const loaded: string[] = [];
	for (let address = waiting.shift(); address !== undefined; address = waiting.shift()) {
		if (loaded.includes(address)) {
			continue;
		}
		const answer = await served(address);
		assert.equal(answer.status, 200, `${address} is loaded at run time but not served`);
		loaded.push(address);
		waiting.push(...imports(answer.text).map((imported) => new URL(imported, address).href));
	}
	assert.deepEqual(
		loaded.sort(),
		["page.ts", "mount.ts", "view.ts", "workspace.ts", "perform.ts", "review.ts", "pacing.ts", "prose.ts", "palette.ts", "suggest.ts", "frame.ts", "words.ts", "latex.ts", "formula.ts", "pieces.ts", library.slice(1)].map((file) => `${pageOrigin}/${file}`).sort(),
	);

	const written = (file: string): string => readFileSync(path.join(import.meta.dirname, "renderer", file), "utf8");
	assert.ok(imports(written("page.ts")).includes("./contract.ts"));
	assert.deepEqual([...new Set(imports(written("workspace.ts")))], ["./contract.ts", "./frame.ts", "./latex.ts", "./palette.ts", "./review.ts", "./prose.ts", "./suggest.ts", "./words.ts"]);
	assert.deepEqual([...new Set(imports(written("view.ts")))], ["./contract.ts", "./review.ts", "./workspace.ts", "./pacing.ts", "./prose.ts", "./formula.ts", "./latex.ts", "./frame.ts"]);
});
