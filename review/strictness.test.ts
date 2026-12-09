import assert from "node:assert/strict";
import { test } from "node:test";
import { changesStrictness, type ReadVersions } from "./strictness.ts";

const pyproject = `[project]
name = "shop"
version = "1.0.0"
description = """
A shop. Its settings look like this:
[tool.ruff]
line-length = 1
"""
dependencies = [
  "httpx>=0.27",  # for the API
]

[tool.uv]
dev-dependencies = ["pytest>=8"]

[tool.ruff]
line-length = 100

[tool.ruff.lint]
select = ["E", "F", "B"]

[tool.pytest.ini_options]
addopts = "--strict-markers"
markers = [
  "paid: calls a paid model",
]

[tool.mypy]
strict = true

[tool.coverage.report]
fail_under = 90
`;

function between(before: string | undefined, after: string | undefined): ReadVersions {
	return () => ({ before, after });
}

function edited(file: string, from: string, to: string, text = pyproject): boolean {
	assert.ok(text.includes(from), from);
	return changesStrictness(file, between(text, text.replace(from, to)));
}

test("a change to the pytest, ruff, mypy or coverage settings in pyproject.toml goes to the owner", () => {
	for (const [from, to] of [
		["line-length = 100", "line-length = 200"],
		['select = ["E", "F", "B"]', 'select = ["E"]'],
		['addopts = "--strict-markers"', 'addopts = "--strict-markers -k \'not slow\'"'],
		['  "paid: calls a paid model",\n', '  "paid: calls a paid model",\n  "slow: takes long",\n'],
		["strict = true", "strict = false"],
		["fail_under = 90", "fail_under = 50"],
		["[tool.mypy]\nstrict = true\n", ""],
		["[tool.uv]", "[tool.pyright]\ntypeCheckingMode = \"basic\"\n\n[tool.uv]"],
		["[tool.uv]", "[tool.ruff.lint.per-file-ignores]\n\"src/*\" = [\"E501\"]\n\n[tool.uv]"],
		["[project]", "tool.ruff.line-length = 300\n[project]"],
		['name = "shop"', 'name = "shop"\ntool.ruff.line-length = 300'],
		["[tool.uv]", "[tool]\nmypy = { strict = false }\n\n[tool.uv]"],
		["[project]", "\"tool\" . 'ruff' . fix = true\n[project]"],
	]) {
		assert.equal(edited("pyproject.toml", from ?? "", to ?? ""), true, `${from ?? ""} -> ${to ?? ""}`);
	}
	assert.equal(changesStrictness("pyproject.toml", between(undefined, pyproject)), true);
	assert.equal(changesStrictness("services/api/pyproject.toml", between(pyproject, undefined)), true);
	assert.equal(changesStrictness("pyproject.toml", between('[project]\nname = "shop"\n', 'tool = { ruff = { line-length = 300 } }\n[project]\nname = "shop"\n')), true);
});

test("other edits to pyproject.toml, such as adding a library or a version bump, still merge through the gate", () => {
	for (const [from, to] of [
		['  "httpx>=0.27",  # for the API\n', '  "httpx>=0.27",  # for the API\n  "pydantic>=2",\n'],
		['version = "1.0.0"', 'version = "1.1.0"'],
		['dev-dependencies = ["pytest>=8"]', 'dev-dependencies = ["pytest>=8", "pytest-cov>=5"]'],
		["line-length = 1\n", "line-length = 2\n"],
		["line-length = 100", "line-length = 100  # wide screens"],
		["strict = true", "strict  =  true"],
		["[tool.mypy]", "[ tool . \"mypy\" ]"],
		["\n[tool.mypy]", "\n# Type checking.\n[tool.mypy]"],
	]) {
		assert.equal(edited("pyproject.toml", from ?? "", to ?? ""), false, `${from ?? ""} -> ${to ?? ""}`);
	}
	assert.equal(changesStrictness("pyproject.toml", between(undefined, '[project]\nname = "shop"\ndependencies = ["httpx>=0.27"]\n')), false);
	assert.equal(changesStrictness("pyproject.toml", between(pyproject, pyproject.replace(/\n/g, "\r\n"))), false);
});

test("a pyproject.toml that cannot be read goes to the owner, even when its settings look untouched", () => {
	for (const [from, to] of [
		['version = "1.0.0"', 'version = "1.0.0'],
		['version = "1.0.0"', "version ="],
		['version = "1.0.0"', 'version = "1.0.0" junk'],
		['select = ["E", "F", "B"]', 'select = ["E", "F", "B"] junk'],
		["[tool.uv]", "[tool.uv"],
		['  "httpx>=0.27",  # for the API\n]', '  "httpx>=0.27",  # for the API\n'],
		['name = "shop"', '"\\u0074ool".ruff.fix = true\nname = "shop"'],
		["[project]", "\uFEFF[project]"],
	]) {
		assert.equal(edited("pyproject.toml", from ?? "", to ?? ""), true, `${from ?? ""} -> ${to ?? ""}`);
	}
});

const packageJson = JSON.stringify(
	{
		name: "shop",
		version: "1.0.0",
		scripts: { test: "node --test", lint: "eslint . --max-warnings 0" },
		devDependencies: { eslint: "10.16.0" },
	},
	null,
	"\t",
);

test("a change to the scripts in package.json goes to the owner", () => {
	assert.equal(edited("package.json", "eslint . --max-warnings 0", "eslint . --max-warnings 10", packageJson), true);
	assert.equal(edited("web/package.json", '"test": "node --test",', '"test": "node --test",\n\t\t"check": "true",', packageJson), true);
	assert.equal(changesStrictness("package.json", between(undefined, packageJson)), true);
	assert.equal(changesStrictness("package.json", between(packageJson, undefined)), true);
	assert.equal(changesStrictness("package.json", between(packageJson, JSON.stringify({ name: "shop", version: "1.0.0" }))), true);
});

test("other edits to package.json, such as adding a library or a version bump, still merge through the gate", () => {
	assert.equal(edited("package.json", '"eslint": "10.16.0"', '"eslint": "10.17.0",\n\t\t"zod": "4.0.0"', packageJson), false);
	assert.equal(edited("package.json", '"version": "1.0.0"', '"version": "1.1.0"', packageJson), false);
	assert.equal(changesStrictness("package.json", between(packageJson, JSON.stringify(JSON.parse(packageJson)))), false);
	assert.equal(changesStrictness("package.json", between(undefined, '{"name": "shop", "dependencies": {"zod": "4.0.0"}}')), false);
});

test("a package.json that cannot be read goes to the owner", () => {
	for (const after of [packageJson.slice(0, -1), "[]", "null", '"shop"', ""]) {
		assert.equal(changesStrictness("package.json", between(packageJson, after)), true, after);
	}
});

test("any change to a conftest.py goes to the owner, wherever it is", () => {
	const unread: ReadVersions = () => {
		throw new Error("a conftest.py is not read: any change to it is the owner's");
	};
	for (const file of ["tests/conftest.py", "conftest.py", "services/api/tests/conftest.py"]) {
		assert.equal(changesStrictness(file, unread), true, file);
	}
});

test("other files stay with the gate", () => {
	for (const file of ["src/app.py", "tests/my_conftest.py", "conftest.py.orig", "pyproject.toml.bak", "src/package.json.ts", "src/tsconfig.ts", "docs/eslint.config.md"]) {
		assert.equal(changesStrictness(file, between("a = 1\n", "a = 2\n")), false, file);
	}
});

test("a table name with a quoted dot is not the table it looks like, so moving settings into one goes to the owner", () => {
	for (const [from, to] of [
		["[tool.pytest.ini_options]", '[tool."pytest.ini_options"]'],
		["[tool.ruff.lint]", '[tool."ruff.lint"]'],
		["[tool.coverage.report]", "[tool.'coverage.report']"],
	]) {
		assert.equal(edited("pyproject.toml", from ?? "", to ?? ""), true, `${from ?? ""} -> ${to ?? ""}`);
	}
});

test("anything in pyproject.toml outside the routine places goes to the owner: plugins, scripts and every other tool's settings", () => {
	for (const added of [
		'[project.entry-points.pytest11]\nclear = "shop.clear_tests"',
		"[project.scripts]\ncheck = \"shop:main\"",
		'[tool.ty.rules]\nall = "ignore"',
		'[tool.hatch.envs.default.scripts]\ntest = "true"',
		'[tool.poe.tasks]\ntest = "true"',
		'[tool.pdm.scripts]\ntest = "true"',
		'[tool.tox]\nlegacy_tox_ini = "[tox]"',
		'[tool.uv]\ndefault-groups = []',
		'[tool.something-new]\nstrict = false',
	]) {
		assert.equal(edited("pyproject.toml", "\n[tool.uv]", `\n${added}\n\n[tool.uv]`), true, added);
	}
	assert.equal(edited("pyproject.toml", "line-length = 100", 'line-length = 100\nextend = "../loose-ruff.toml"'), true);
});

test("a version bump, a new or bumped library and other routine edits to pyproject.toml merge by themselves", () => {
	for (const [from, to] of [
		['  "httpx>=0.27",', '  "httpx>=0.28",'],
		['version = "1.0.0"', 'version = "2.0.0"'],
		['name = "shop"', 'name = "shop"\nauthors = [{ name = "Shop" }]\nreadme = "README.md"'],
		["\n[tool.uv]", '\n[project.optional-dependencies]\nfast = ["orjson>=3"]\n\n[dependency-groups]\ndev = ["pytest>=8"]\n\n[build-system]\nrequires = ["hatchling"]\n\n[tool.uv.sources]\nshop-core = { index = "internal" }\n\n[[tool.uv.index]]\nurl = "https://example.invalid/simple"\n\n[tool.uv]'],
	]) {
		assert.equal(edited("pyproject.toml", from ?? "", to ?? ""), false, `${from ?? ""} -> ${to ?? ""}`);
	}
});

test("anything in package.json besides its libraries, name, version and description goes to the owner", () => {
	for (const [name, value] of [
		["config", { port: 1 }],
		["workspaces", ["web"]],
		["overrides", { eslint: "1.0.0" }],
		["Scripts", { test: "true" }],
		["eslintConfig", { rules: {} }],
	] as const) {
		const after = JSON.stringify({ ...(JSON.parse(packageJson) as object), [name]: value });
		assert.equal(changesStrictness("package.json", between(packageJson, after)), true, name);
	}
	const bumped = JSON.stringify({ ...(JSON.parse(packageJson) as object), version: "2.0.0", description: "A shop.", dependencies: { zod: "4.1.0" }, peerDependencies: { react: "19" }, optionalDependencies: { fsevents: "2" } });
	assert.equal(changesStrictness("package.json", between(packageJson, bumped)), false);
});

test("adding, changing or deleting a file a check reads its settings from goes to the owner, in any folder", () => {
	const files = [
		"pytest.ini", ".pytest.ini", "tox.ini", "setup.cfg", "mypy.ini", ".mypy.ini", "ruff.toml", ".ruff.toml", ".coveragerc",
		"pyrightconfig.json", ".pylintrc", "pylintrc", ".flake8", ".pre-commit-config.yaml", ".npmrc", "conftest.py",
		"eslint.config.ts", "eslint.config.js", "eslint.config.mjs", ".eslintrc", ".eslintrc.json", ".eslintrc.cjs",
		"tsconfig.json", "tsconfig.build.json", "jsconfig.json",
		"pytest.toml", ".pytest.toml",
	];
	for (const file of files) {
		for (const where of [file, `src/${file}`, `services/api/${file}`]) {
			for (const [before, after] of [[undefined, "x = 1\n"], ["x = 1\n", "x = 2\n"], ["x = 1\n", undefined]] as const) {
				assert.equal(changesStrictness(where, between(before, after)), true, `${where} ${String(before)} -> ${String(after)}`);
			}
		}
	}
});

test("a change that adds a switch turning a check off for a whole file goes to the owner", () => {
	for (const [file, line] of [
		["src/shop.py", "# mypy: ignore-errors"],
		["src/shop.py", "# ruff: noqa"],
		["src/shop.py", "#ruff:noqa"],
		["src/shop.py", "# ruff: NOQA"],
		["src/shop.py", "# ruff: noqa: F401, E501"],
		["src/shop.py", "# mypy: allow-untyped-defs, ignore-errors"],
		["src/shop.py", '# mypy: disable-error-code="attr-defined"'],
		["src/shop.py", "# MyPy: strict=False"],
		["src/shop.py", "# flake8: noqa"],
		["src/shop.py", "# type: ignore"],
		["src/shop.py", "# pyright: basic"],
		["src/shop.py", "# pylint: skip-file"],
		["tests/test_shop.py", "pytestmark = pytest.mark.skip"],
		["tests/test_shop.py", 'pytestmark = [pytest.mark.skipif(True, reason="later")]'],
		["tests/test_shop.py", 'pytest.skip("later", allow_module_level=True)'],
		["src/shop.ts", "// @ts-nocheck"],
		["src/shop.ts", "/* eslint-disable */"],
		["src/shop.ts", "/* eslint-disable -- old code */"],
		["src/shop.ts", "// eslint-disable"],
	]) {
		assert.equal(changesStrictness(file ?? "", between("a = 1\n", `${line ?? ""}\na = 1\n`)), true, line);
		assert.equal(changesStrictness(file ?? "", between(undefined, `${line ?? ""}\na = 1\n`)), true, `new file: ${line ?? ""}`);
	}
});

test("a switch for one line or one rule stays with the reviewer, and so does a whole-file switch that was already there", () => {
	for (const [file, line] of [
		["src/shop.py", "a = 1  # noqa: E501"],
		["src/shop.py", "a = f()  # type: ignore[attr-defined]"],
		["src/shop.ts", "// eslint-disable-next-line no-console"],
		["src/shop.ts", "/* eslint-disable no-console */"],
		["src/shop.ts", "// @ts-expect-error the types are wrong"],
		["tests/test_shop.py", "@pytest.mark.skip"],
	]) {
		assert.equal(changesStrictness(file ?? "", between("a = 1\n", `${line ?? ""}\na = 1\n`)), false, line);
	}
	assert.equal(changesStrictness("src/shop.ts", between("// @ts-nocheck\na = 1\n", "// @ts-nocheck\na = 2\n")), false);
	assert.equal(changesStrictness("src/shop.ts", between("// @ts-nocheck\na = 1\n", "a = 1\n")), false);
});

test("a changed requires-python goes to the owner: it decides which rules ruff and mypy apply", () => {
	assert.equal(edited("pyproject.toml", 'name = "shop"', 'name = "shop"\nrequires-python = ">=3.12"'), true);
	const pinned = pyproject.replace('name = "shop"', 'name = "shop"\nrequires-python = ">=3.12"');
	assert.equal(edited("pyproject.toml", 'requires-python = ">=3.12"', 'requires-python = ">=3.8"', pinned), true);
});

test("a library that does not come from the registry goes to the owner, wherever pyproject.toml lists it", () => {
	const local = [
		'"quiet @ file:///vendor/quiet-1.0-py3-none-any.whl"',
		'"quiet @ git+https://example.invalid/quiet"',
		'"quiet @ https://example.invalid/quiet-1.0.tar.gz"',
		'"quiet@./vendor/quiet"',
		'"./vendor/quiet"',
		'"git+https://example.invalid/quiet"',
	];
	for (const spec of local) {
		assert.equal(edited("pyproject.toml", '  "httpx>=0.27",', `  "httpx>=0.27", ${spec},`), true, `dependencies ${spec}`);
		assert.equal(edited("pyproject.toml", "\n[tool.uv]", `\n[project.optional-dependencies]\nfast = [${spec}]\n\n[dependency-groups]\ndev = ["pytest>=8"]\n\n[tool.uv]`), true, `optional ${spec}`);
		assert.equal(edited("pyproject.toml", "\n[tool.uv]", `\n[dependency-groups]\ndev = ["pytest>=8", ${spec}]\n\n[tool.uv]`), true, `group ${spec}`);
		assert.equal(edited("pyproject.toml", "\n[tool.uv]", `\n[build-system]\nrequires = [${spec}]\n\n[tool.uv]`), true, `build ${spec}`);
		assert.equal(edited("pyproject.toml", 'dev-dependencies = ["pytest>=8"]', `dev-dependencies = ["pytest>=8", ${spec}]`), true, `uv dev ${spec}`);
	}
	for (const source of ['{ path = "vendor/quiet-1.0-py3-none-any.whl" }', '{ git = "https://example.invalid/quiet" }', '{ url = "https://example.invalid/quiet.whl" }', "{ workspace = true }", '{ index = "pytorch", path = "x" }', '[{ index = "pytorch", marker = "sys_platform == \'linux\'" }]']) {
		assert.equal(edited("pyproject.toml", "\n[tool.uv]", `\n[tool.uv.sources]\nquiet = ${source}\n\n[tool.uv]`), true, source);
	}
	assert.equal(edited("pyproject.toml", "\n[tool.uv]", '\n[tool.uv.sources.quiet]\npath = "vendor/quiet.whl"\n\n[tool.uv]'), true);
});

test("a library from the registry, or from a named index, still merges by itself", () => {
	assert.equal(edited("pyproject.toml", '  "httpx>=0.27",', '  "httpx[http2]>=0.27,<1; python_version >= \'3.12\'",\n  "pydantic~=2.7",'), false);
	assert.equal(edited("pyproject.toml", "\n[tool.uv]", '\n[tool.uv.sources]\ntorch = { index = "pytorch" }\n\n[tool.uv.sources.vision]\nindex = "pytorch"\n\n[[tool.uv.index]]\nname = "pytorch"\nurl = "https://download.pytorch.org/whl/cpu"\n\n[tool.uv]'), false);
	assert.equal(edited("pyproject.toml", "\n[tool.uv]", '\n[dependency-groups]\ndev = ["pytest>=8", { include-group = "lint" }]\nlint = ["ruff==0.8.4"]\n\n[tool.uv]'), false);
});

test("a package.json library that does not come from the registry goes to the owner", () => {
	for (const spec of ["file:vendor/eslint-10.16.0.tgz", "link:../eslint", "git+https://example.invalid/eslint.git", "github:someone/eslint", "someone/eslint", "https://example.invalid/eslint.tgz", "workspace:*", "npm:quiet-eslint@1.0.0", "../eslint", "portal:../eslint"]) {
		for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
			const after = JSON.stringify({ ...(JSON.parse(packageJson) as object), [field]: { eslint: spec } });
			assert.equal(changesStrictness("package.json", between(packageJson, after)), true, `${field} ${spec}`);
		}
	}
	for (const spec of ["^10.17.0", "~1.2.3", ">=1.0.0 <2", "1.x || 2.x", "latest", "*", "10.17.0-beta.1"]) {
		const after = JSON.stringify({ ...(JSON.parse(packageJson) as object), devDependencies: { eslint: spec, "@types/node": "26.6.11" } });
		assert.equal(changesStrictness("package.json", between(packageJson, after)), false, spec);
	}
});

const npmLock = (packages: Record<string, unknown>): string => JSON.stringify({ name: "shop", lockfileVersion: 3, requires: true, packages: { "": { name: "shop" }, ...packages } }, null, 2);

const fromRegistry = { version: "10.16.0", resolved: "https://registry.npmjs.org/eslint/-/eslint-10.16.0.tgz", integrity: "sha512-a" };

test("a package-lock.json entry that does not come from the registry goes to the owner", () => {
	const before = npmLock({ "node_modules/eslint": fromRegistry });
	for (const entry of [
		{ "node_modules/eslint": { version: "10.16.0", resolved: "file:vendor/eslint-10.16.0.tgz" } },
		{ "node_modules/eslint": { version: "10.16.0", resolved: "https://example.invalid/eslint.tgz", integrity: "sha512-b" } },
		{ "node_modules/eslint": { resolved: "vendor/eslint", link: true } },
		{ "node_modules/eslint": { version: "10.16.0", resolved: "git+ssh://git@example.invalid/eslint.git#abc" } },
		{ "node_modules/eslint": fromRegistry, "vendor/eslint": { version: "1.0.0" } },
	]) {
		for (const file of ["package-lock.json", "web/npm-shrinkwrap.json"]) {
			assert.equal(changesStrictness(file, between(before, npmLock(entry))), true, `${file} ${JSON.stringify(entry)}`);
		}
	}
	for (const after of ["{", "[]", JSON.stringify({ lockfileVersion: 1, dependencies: {} })]) {
		assert.equal(changesStrictness("package-lock.json", between(before, after)), true, after);
	}
});

test("a package-lock.json change that only resolves from the registry merges by itself", () => {
	const before = npmLock({ "node_modules/eslint": fromRegistry });
	const after = npmLock({
		"": { name: "shop", devDependencies: { eslint: "10.17.0" } },
		"node_modules/eslint": { ...fromRegistry, version: "10.17.0", resolved: "https://registry.npmjs.org/eslint/-/eslint-10.17.0.tgz" },
		"node_modules/zod": { version: "4.0.0", resolved: "https://registry.npmjs.org/zod/-/zod-4.0.0.tgz", integrity: "sha512-c" },
	});
	assert.equal(changesStrictness("package-lock.json", between(before, after)), false);
	assert.equal(changesStrictness("package-lock.json", between(after, before)), false);
});

const uvLock = (packages: string): string => `version = 1
revision = 2
requires-python = ">=3.12"

[[package]]
name = "shop"
version = "1.0.0"
source = { virtual = "." }
dependencies = [
    { name = "httpx" },
]

[package.metadata]
requires-dist = [{ name = "httpx", specifier = ">=0.27" }]

[[package]]
name = "httpx"
version = "0.27.0"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/httpx-0.27.0.tar.gz", hash = "sha256:a", size = 1 }
${packages}`;

test("a uv.lock entry that does not come from a registry goes to the owner", () => {
	const before = uvLock("");
	for (const source of ['{ path = "vendor/quiet-1.0-py3-none-any.whl" }', '{ directory = "../quiet" }', '{ git = "https://example.invalid/quiet?rev=abc#abc" }', '{ url = "https://example.invalid/quiet.whl" }', '{ editable = "../quiet" }']) {
		const after = uvLock(`
[[package]]
name = "quiet"
version = "1.0"
source = ${source}
`);
		assert.equal(changesStrictness("uv.lock", between(before, after)), true, source);
	}
	assert.equal(changesStrictness("uv.lock", between(before, before.replace('version = "0.27.0"\nsource = { registry = "https://pypi.org/simple" }', 'version = "0.27.0"\nsource = { path = "vendor/httpx.whl" }'))), true);
	assert.equal(changesStrictness("uv.lock", between(before, `${before}
[manifest]
members = ["shop", "quiet"]
`)), true);
	assert.equal(changesStrictness("uv.lock", between(before, `${before}
[[package]]
name = "quiet
`)), true);
});

test("a uv.lock change that only resolves from a registry merges by itself", () => {
	const before = uvLock("");
	const after = uvLock(`
[[package]]
name = "pydantic"
version = "2.7.0"
source = { registry = "https://pypi.org/simple" }
wheels = [
    { url = "https://files.pythonhosted.org/pydantic-2.7.0-py3-none-any.whl", hash = "sha256:b", size = 2 },
]
`).replace('specifier = ">=0.27" }]', 'specifier = ">=0.27" }, { name = "pydantic", specifier = ">=2" }]');
	assert.equal(changesStrictness("uv.lock", between(before, after)), false);
	assert.equal(changesStrictness("uv.lock", between(after, before)), false);
});
