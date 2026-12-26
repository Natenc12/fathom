import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");

test("closing Fathom writes the words not yet sent and notes the files still to come, and only then stops the helper", () => {
	const closing = /stopOnceWindowsClose\(app, \(\) => \{([\s\S]*?)\n\t\}\);/.exec(main)?.[1] ?? "";
	const [beforeTheHelperStops, stopped] = closing.split("helper.stop()");
	assert.ok(stopped !== undefined, "closing stops the helper");
	for (const save of ["questions.saveDrafts();", "imports.closing();"]) {
		assert.ok(beforeTheHelperStops?.includes(save), save);
	}
});

test("a crash of the window's page is handed to what opens Fathom again, with its reason", () => {
	assert.match(main, /const crashed = restartAfterCrash\(app, /);
	assert.match(main, /"render-process-gone", \(_event, \{ reason \}\) => \{\s*void crashed\(reason\);/);
});
