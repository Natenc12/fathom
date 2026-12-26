import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { lockedElectronIsInstalled } from "./electron-package.ts";
import { repositoryRoot } from "./layout.ts";

function checkoutWith(t: TestContext, locked: object, installed?: string): string {
	const checkout = scratchFolder(t, "electron-package-");
	writeFileSync(path.join(checkout, "package-lock.json"), JSON.stringify({ version: "0.0.1", packages: locked }));
	if (installed !== undefined) {
		mkdirSync(path.join(checkout, "node_modules", "electron"), { recursive: true });
		writeFileSync(path.join(checkout, "node_modules", "electron", "package.json"), JSON.stringify({ version: installed }));
	}
	return checkout;
}

test("the build only uses an installed Electron of the version package-lock.json names", (t) => {
	const locked = { "node_modules/electron": { version: "45.8.2" } };
	assert.equal(lockedElectronIsInstalled(checkoutWith(t, locked, "45.8.2")), true);
	assert.equal(lockedElectronIsInstalled(checkoutWith(t, locked, "45.6.1")), false);
	assert.equal(lockedElectronIsInstalled(checkoutWith(t, locked, "46.0.0")), false);
	assert.equal(lockedElectronIsInstalled(checkoutWith(t, locked)), false);
	assert.throws(() => lockedElectronIsInstalled(checkoutWith(t, {}, "45.8.2")), /names no version of Electron/);
});

test("this checkout's own package-lock.json names a version of Electron", () => {
	assert.equal(typeof lockedElectronIsInstalled(repositoryRoot), "boolean");
});
