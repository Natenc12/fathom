import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { bundleProblems } from "./inspect.ts";

function cleanApp(t: TestContext): string {
	const app = path.join(scratchFolder(t, "inspect-"), "Grounded Class Tutor.app");
	const site = path.join(app, "Contents", "Resources", "python", "lib", "python3.14", "site-packages", "gct");
	mkdirSync(site, { recursive: true });
	writeFileSync(path.join(site, "__init__.py"), "");
	mkdirSync(path.join(app, "Contents", "Frameworks", "Electron Framework.framework", "Versions", "A"), { recursive: true });
	symlinkSync("A", path.join(app, "Contents", "Frameworks", "Electron Framework.framework", "Versions", "Current"));
	return app;
}

test("an app holding only its own files and links inside it has no problems", (t) => {
	assert.deepEqual(bundleProblems(cleanApp(t), ["/Users/someone/grounded-class-tutor"]), []);
});

test("a database, journal, key file, credentials file or log inside the app is named", (t) => {
	const app = cleanApp(t);
	const resources = path.join(app, "Contents", "Resources");
	for (const name of ["tutor.sqlite3", "library.sqlite3-journal", "old.sqlite", ".env", ".env.local", "auth.json", "google-credentials.json", "helper.log"]) {
		writeFileSync(path.join(resources, name), "");
	}

	assert.deepEqual(bundleProblems(app, []).sort(), [
		"Contents/Resources/.env is a database, key or log, which never ships",
		"Contents/Resources/.env.local is a database, key or log, which never ships",
		"Contents/Resources/auth.json is a database, key or log, which never ships",
		"Contents/Resources/google-credentials.json is a database, key or log, which never ships",
		"Contents/Resources/helper.log is a database, key or log, which never ships",
		"Contents/Resources/library.sqlite3-journal is a database, key or log, which never ships",
		"Contents/Resources/old.sqlite is a database, key or log, which never ships",
		"Contents/Resources/tutor.sqlite3 is a database, key or log, which never ships",
	]);
});

test("a broken link, or a link that leads outside the app, is named", (t) => {
	const app = cleanApp(t);
	const outside = scratchFolder(t, "inspect-outside-");
	const resources = path.join(app, "Contents", "Resources");
	symlinkSync(path.join(resources, "gone"), path.join(resources, "broken"));
	symlinkSync(outside, path.join(resources, "models"));

	assert.deepEqual(bundleProblems(app, []).sort(), [
		"Contents/Resources/broken is a broken link",
		`Contents/Resources/models links outside the app, to ${realpathSync(outside)}`,
	]);
});

test("a file that names the folder the app was built in is named, binary files included", (t) => {
	const app = cleanApp(t);
	const checkout = path.join("/", "Users", "someone", "grounded-class-tutor");
	const site = path.join(app, "Contents", "Resources", "python", "lib", "python3.14", "site-packages");
	writeFileSync(path.join(site, "gct", "__init__.cpython-314.pyc"), Buffer.concat([Buffer.from([0xe3, 0, 0, 0]), Buffer.from(`${checkout}/src/gct/__init__.py`)]));
	writeFileSync(path.join(site, "_sysconfigdata.py"), `build_time_vars = {'prefix': '${checkout}/.venv'}\n`);

	assert.deepEqual(bundleProblems(app, [checkout]).sort(), [
		`Contents/Resources/python/lib/python3.14/site-packages/_sysconfigdata.py names ${checkout}`,
		`Contents/Resources/python/lib/python3.14/site-packages/gct/__init__.cpython-314.pyc names ${checkout}`,
	]);
});
