import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { pageOrigin, servePage } from "./main-page.ts";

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
	};
	assert.deepEqual(
		Object.entries(answers).map(([address, answer]) => [address, answer.status, answer.type]),
		[
			["/", 200, "text/html; charset=utf-8"],
			["/page.ts", 200, "text/javascript; charset=utf-8"],
			["/mount.ts", 200, "text/javascript; charset=utf-8"],
			["/workspace.ts", 200, "text/javascript; charset=utf-8"],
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
	assert.deepEqual(loaded, [`${pageOrigin}/page.ts`, `${pageOrigin}/mount.ts`, `${pageOrigin}/workspace.ts`]);

	const written = (file: string): string => readFileSync(path.join(import.meta.dirname, "renderer", file), "utf8");
	assert.ok(imports(written("page.ts")).includes("./contract.ts"));
	assert.deepEqual(imports(written("workspace.ts")), ["./contract.ts"]);
});
