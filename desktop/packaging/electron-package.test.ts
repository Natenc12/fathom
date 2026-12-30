import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { lockedIsInstalled } from "./electron-package.ts";
import { formulaLibrary, repositoryRoot } from "./layout.ts";

function checkoutWith(t: TestContext, locked: object, name: string, installed?: string): string {
	const checkout = scratchFolder(t, "electron-package-");
	writeFileSync(path.join(checkout, "package-lock.json"), JSON.stringify({ version: "0.0.1", packages: locked }));
	if (installed !== undefined) {
		mkdirSync(path.join(checkout, "node_modules", name), { recursive: true });
		writeFileSync(path.join(checkout, "node_modules", name, "package.json"), JSON.stringify({ version: installed }));
	}
	return checkout;
}

for (const name of ["electron", formulaLibrary]) {
	test(`the build only uses an installed ${name} of the version package-lock.json names`, (t) => {
		const locked = { [`node_modules/${name}`]: { version: "45.8.2" } };
		assert.equal(lockedIsInstalled(checkoutWith(t, locked, name, "45.8.2"), name), true);
		assert.equal(lockedIsInstalled(checkoutWith(t, locked, name, "45.6.1"), name), false);
		assert.equal(lockedIsInstalled(checkoutWith(t, locked, name, "46.0.0"), name), false);
		assert.equal(lockedIsInstalled(checkoutWith(t, locked, name), name), false);
		assert.throws(() => lockedIsInstalled(checkoutWith(t, {}, name, "45.8.2"), name), new RegExp(`names no version of ${name}`));
	});

	test(`this checkout's own package-lock.json names a version of ${name}`, () => {
		assert.equal(typeof lockedIsInstalled(repositoryRoot, name), "boolean");
	});
}
