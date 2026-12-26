import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");

test("closing Fathom writes the words not yet sent and notes the files still to come, and only then stops the helper", () => {
	assert.match(main, /stopOnceWindowsClose\(app, \(\) => \{\s*questions\.saveDrafts\(\);\s*imports\.closing\(\);\s*return Promise\.all\(\[helper\.stop\(\), listening\.stop\(\), signIn\.stop\(\)\]\);/);
});

test("a crash of the window's page is handed to what opens Fathom again, with its reason", () => {
	assert.match(main, /const crashed = restartAfterCrash\(app, /);
	assert.match(main, /"render-process-gone", \(_event, \{ reason \}\) => \{\s*void crashed\(reason\);/);
});
