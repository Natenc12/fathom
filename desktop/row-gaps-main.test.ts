import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { keepingImportsIn } from "./kept-import.ts";
import type { ClassesView } from "./preload-bridge.ts";

test("files the student stopped are not named at the next start when the stop is refused only as Fathom closes", async (t) => {
	const folder = path.join(scratchFolder(t, "row-gaps-"), "app");
	const view: ClassesView = { shown: "classes", classes: [{ name: "Hydrology", pair: 0, files: [], pagesCited: 0 }] };
	const listing = { listClasses: () => Promise.resolve(view) };
	const leftAfter = async (stopFirst: boolean): Promise<unknown> => {
		const imports = keepingImportsIn(folder, "");
		imports.begin("Hydrology", ["/a/one.pdf", "/a/two.pdf"], listing);
		const goesOn = stopFirst ? imports.stopping() : undefined;
		imports.closing();
		goesOn?.();
		return keepingImportsIn(folder, "").left(listing);
	};
	assert.deepEqual(await leftAfter(false), { className: "Hydrology", files: ["one.pdf", "two.pdf"] });
	assert.equal(await leftAfter(true), null);
});
