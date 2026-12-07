import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { Helper, helperCommand, type Install } from "./main-helper.ts";

const repositoryRoot = path.join("/", "Users", "someone", "repos", "grounded-class-tutor");
const resources = path.join("/", "Applications", "Grounded Class Tutor.app", "Contents", "Resources");
const home = path.join("/", "Users", "someone");

function install(packaged: boolean): Install {
	return { packaged, resources, repositoryRoot, home };
}

test("the built app starts its own Python from inside the app, not uv from the repo", () => {
	const how = helperCommand(install(true));

	assert.equal(how.command, path.join(resources, "python", "bin", "python3"));
	assert.deepEqual(how.args, ["-I", "-B", "-m", "gct.library.helper"]);
	assert.equal(how.cwd, home);
});

test("the built app points the helper at the search model inside the app", () => {
	const how = helperCommand(install(true));

	assert.deepEqual(how.env, { GCT_MODEL_DIR: path.join(resources, "models") });
});

test("nothing the built app starts the helper with names the repo", () => {
	const how = helperCommand(install(true));

	const everything = [how.command, ...how.args, how.cwd, ...Object.values(how.env)];
	assert.deepEqual(
		everything.filter((part) => part.includes(repositoryRoot)),
		[],
	);
});

test("run from the repo, the window still starts the helper with uv in the repo", () => {
	const how = helperCommand(install(false));

	assert.deepEqual(how, {
		command: "uv",
		args: ["run", "--project", repositoryRoot, "python", "-m", "gct.library.helper"],
		cwd: repositoryRoot,
		env: {},
	});
});

const echoesModelFolder = `
let waiting = "";
process.stdin.on("data", (chunk) => {
	waiting += chunk;
	const end = waiting.indexOf("\\n");
	if (end >= 0) {
		const { id } = JSON.parse(waiting.slice(0, end));
		process.stdout.write(JSON.stringify({ id, type: "reply", ok: true, result: { modelFolder: process.env.GCT_MODEL_DIR ?? null, path: process.env.PATH ?? null }, error: null }) + "\\n");
	}
});
`;

test("the helper gets the command's settings on top of the app's own environment", async () => {
	const modelFolder = path.join(resources, "models");
	const helper = new Helper(
		{
			command: process.execPath,
			args: ["-e", echoesModelFolder],
			cwd: "/",
			env: { GCT_MODEL_DIR: modelFolder },
		},
		() => undefined,
	);

	const outcome = await helper.request({ op: "list" });
	await helper.stop();

	assert.ok("reply" in outcome, JSON.stringify(outcome));
	assert.deepEqual(outcome.reply.result, {
		modelFolder,
		path: process.env["PATH"] ?? null,
	});
});
