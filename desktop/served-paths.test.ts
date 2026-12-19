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
		"/view.ts": await served(`${pageOrigin}/view.ts`),
		"/perform.ts": await served(`${pageOrigin}/perform.ts`),
		"/pacing.ts": await served(`${pageOrigin}/pacing.ts`),
		"/palette.ts": await served(`${pageOrigin}/palette.ts`),
		"/suggest.ts": await served(`${pageOrigin}/suggest.ts`),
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
			["/palette.ts", 200, "text/javascript; charset=utf-8"],
			["/suggest.ts", 200, "text/javascript; charset=utf-8"],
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
		["page.ts", "mount.ts", "view.ts", "workspace.ts", "perform.ts", "review.ts", "pacing.ts", "palette.ts", "suggest.ts"].map((file) => `${pageOrigin}/${file}`).sort(),
	);

	const written = (file: string): string => readFileSync(path.join(import.meta.dirname, "renderer", file), "utf8");
	assert.ok(imports(written("page.ts")).includes("./contract.ts"));
	assert.deepEqual([...new Set(imports(written("workspace.ts")))], ["./contract.ts", "./palette.ts", "./review.ts", "./suggest.ts"]);
	assert.deepEqual([...new Set(imports(written("view.ts")))], ["./contract.ts", "./review.ts", "./workspace.ts", "./pacing.ts"]);
});

test("the demo's page shows its stand-in label before anything else in the page, and every other answer is unchanged", async () => {
	const label = "Demo · stand-in answers";
	const usual = await served(`${pageOrigin}/`);
	const demo = await servePage(new Request(`${pageOrigin}/`), label).text();
	const body = demo.slice(demo.indexOf("<body>") + "<body>".length).trimStart();

	assert.match(body, /^<p class="edition" role="note" style="position: fixed;[^"]*">Demo · stand-in answers<\/p>\n/);
	assert.equal(demo.replace(/\n\t\t<p class="edition"[^\n]*<\/p>/, ""), usual.text);
	assert.equal(usual.text.includes(label), false);
	for (const file of ["/page.ts", "/mount.ts", "/workspace.ts", "/view.ts", "/style.css"]) {
		assert.equal(await servePage(new Request(`${pageOrigin}${file}`), label).text(), (await served(`${pageOrigin}${file}`)).text, file);
	}
});
