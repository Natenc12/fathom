import path from "node:path";

export interface Versions {
	before: string | undefined;
	after: string | undefined;
}

export type ReadVersions = (file: string) => Versions;

const settingsFiles = [
	/^(conftest|sitecustomize|usercustomize)\.py$/,
	/^\.?(pytest|mypy)\.ini$|^\.?pytest\.toml$/,
	/^(tox\.ini|setup\.cfg|\.?ruff\.toml|\.coveragerc|pyrightconfig\.json|\.?pylintrc|\.flake8)$/,
	/^(\.pre-commit-config\.yaml|\.npmrc|\.yarnrc(\.yml)?|bunfig\.toml)$/,
	/^(eslint\.config\.[cm]?[jt]s|\.eslintrc(\..+)?|\.eslintignore|[jt]sconfig.*\.json)$/,
];

const routinePyproject = [
	..."name version description readme authors maintainers license license-files keywords classifiers urls dependencies optional-dependencies"
		.split(" ")
		.map((key) => `project.${key}`),
	"dependency-groups",
	"build-system.requires",
	"tool.uv.sources",
	"tool.uv.index",
	"tool.uv.dev-dependencies",
];

const dependencyLists = ["project.dependencies", "project.optional-dependencies", "dependency-groups", "build-system.requires", "tool.uv.dev-dependencies"];

const registrySpec = /^[A-Za-z0-9][A-Za-z0-9._-]*\s*(\[[A-Za-z0-9._,\s-]*\])?\s*([(<>=!~;][^@]*)?$/;

const dependencyFields = new Set(["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]);

const routinePackage = new Set(["name", "version", "description", ...dependencyFields]);

const registryRange = /^[\w.^~<>=*|\s+-]*$/;

const npmRegistry = "https://registry.npmjs.org/";

const uvRegistrySource = /^\{\s*(registry\s*=\s*"[^"\\]*"|(virtual|editable)\s*=\s*"\.")\s*\}$/;

const routineUvLock = new Set(["version", "revision", "resolution-markers"]);

const wholeFileSwitches = [
	/^#\s*mypy\s*:/i,
	/^#\s*(ruff|flake8)\s*:\s*noqa\b/i,
	/^#\s*type:\s*ignore\s*$/i,
	/^#\s*pyright:\s*basic\b/i,
	/^#\s*pylint:\s*(skip-file|disable-all)\b/i,
	/^pytestmark\s*=.*\b(skip|skipif|xfail)\b/i,
	/^pytest\.skip\(.*allow_module_level\s*=\s*True/i,
	/^(\/\/|\/\*+|\*)\s*@ts-nocheck\b/i,
	/^(\/\/|\/\*+)\s*eslint-disable\s*(--.*?)?(\*\/)?$/i,
];

const table = "\0table";

function spaceAt(text: string, at: number): number {
	let here = at;
	while (text[here] === " " || text[here] === "\t") {
		here += 1;
	}
	return here;
}

function endOfString(text: string, at: number): number {
	const quote = text[at] ?? "";
	const fence = text.startsWith(quote.repeat(3), at) ? quote.repeat(3) : quote;
	let here = at + fence.length;
	while (here < text.length) {
		if (quote === '"' && text[here] === "\\") {
			here += 2;
		} else if (text.startsWith(fence, here)) {
			let end = here + fence.length;
			while (fence.length === 3 && end < here + 5 && text[end] === quote) {
				end += 1;
			}
			return end;
		} else if (fence.length === 1 && text[here] === "\n") {
			break;
		} else {
			here += 1;
		}
	}
	throw new Error("a string never ends");
}

function readKey(text: string, at: number): [string[], number] {
	const parts: string[] = [];
	let here = at;
	for (;;) {
		here = spaceAt(text, here);
		const bare = /^[A-Za-z0-9_-]+/.exec(text.slice(here));
		const quote = text[here] ?? "";
		if (bare !== null) {
			parts.push(bare[0]);
			here += bare[0].length;
		} else if ((quote === '"' || quote === "'") && !text.startsWith(quote.repeat(3), here)) {
			const end = endOfString(text, here);
			const inside = text.slice(here + 1, end - 1);
			if (/[\\.]/.test(inside)) {
				throw new Error("a quoted key holds an escape or a dot");
			}
			parts.push(inside);
			here = end;
		} else {
			throw new Error("a key is not a key");
		}
		here = spaceAt(text, here);
		if (text[here] !== ".") {
			return [parts, here];
		}
		here += 1;
	}
}

function endOfLine(text: string, at: number): number {
	let here = spaceAt(text, at);
	if (text[here] === "#") {
		while (here < text.length && text[here] !== "\n") {
			here += 1;
		}
	}
	if (here < text.length && text[here] !== "\n" && !text.startsWith("\r\n", here)) {
		throw new Error("something follows a statement on its line");
	}
	return here;
}

function readValue(text: string, at: number): [string, number] {
	let value = "";
	let depth = 0;
	let complete = false;
	let here = spaceAt(text, at);
	while (here < text.length) {
		const character = text[here] ?? "";
		if (complete && !/[\s#]/.test(character)) {
			throw new Error("something follows a value on its line");
		}
		if (character === '"' || character === "'") {
			const end = endOfString(text, here);
			value += text.slice(here, end);
			here = end;
			complete = depth === 0;
		} else if (character === "#") {
			while (here < text.length && text[here] !== "\n") {
				here += 1;
			}
		} else if (character === "\n" && depth === 0) {
			break;
		} else {
			depth += "[{".includes(character) ? 1 : "]}".includes(character) ? -1 : 0;
			if (depth < 0) {
				throw new Error("a bracket closes that never opened");
			}
			value += /\s/.test(character) ? " " : character;
			here += 1;
			complete ||= depth === 0 && "]}".includes(character);
		}
	}
	if (depth !== 0 || value.trim() === "") {
		throw new Error("a value never ends");
	}
	return [value.trim().replace(/ +/g, " "), here];
}

function withArrayIndexes(key: readonly string[], arrays: ReadonlyMap<string, number>): string[] {
	return key.flatMap((part, at) => {
		const count = arrays.get(key.slice(0, at + 1).join("."));
		return count === undefined || at === key.length - 1 ? [part] : [part, `[${String(count - 1)}]`];
	});
}

export function pyprojectValues(text: string): Map<string, string> {
	const found = new Map<string, string>();
	const arrays = new Map<string, number>();
	const record = (key: readonly string[], value: string): void => {
		const name = key.join(".");
		if (found.has(name)) {
			throw new Error(`${name} is set twice`);
		}
		found.set(name, value);
	};
	let current: string[] = [];
	let here = 0;
	while (here < text.length) {
		here = spaceAt(text, here);
		const character = text[here];
		if (character === "\n" || character === "\r" || character === "#") {
			here = endOfLine(text, here) + 1;
		} else if (character === "[") {
			const brackets = text[here + 1] === "[" ? 2 : 1;
			const [key, end] = readKey(text, here + brackets);
			if (!text.startsWith("]".repeat(brackets), end)) {
				throw new Error("a table name never ends");
			}
			current = withArrayIndexes(key, arrays);
			if (brackets === 2) {
				const count = (arrays.get(key.join(".")) ?? 0) + 1;
				arrays.set(key.join("."), count);
				current.push(`[${String(count - 1)}]`);
			}
			record(current, table);
			here = endOfLine(text, end + brackets) + 1;
		} else {
			const [key, end] = readKey(text, here);
			if (text[end] !== "=") {
				throw new Error("a key has no value");
			}
			const [value, after] = readValue(text, end + 1);
			record([...current, ...key], value);
			here = after + 1;
		}
	}
	return found;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonObject(text: string | undefined): Record<string, unknown> {
	const parsed: unknown = JSON.parse(text ?? "{}");
	if (!isRecord(parsed)) {
		throw new Error("the file does not hold one object");
	}
	return parsed;
}

function stringsIn(value: string): string[] {
	if (/\\|"{3}|'{3}/.test(value)) {
		throw new Error("a value holds an escape or a long string");
	}
	return [...value.matchAll(/"([^"]*)"|'([^']*)'/g)].map((match) => match[1] ?? match[2] ?? "");
}

function isRoutineSource(name: string, value: string): boolean {
	return /^tool\.uv\.sources\.[^.]+\.index$/.test(name) ? /^("[^"]*"|'[^']*')$/.test(value) : /^\{\s*index\s*=\s*("[^"]*"|'[^']*')\s*\}$/.test(value);
}

function isRoutineInPackage(name: string, was: Record<string, unknown>, now: Record<string, unknown>): boolean {
	const [old, current] = [was[name] ?? {}, now[name]];
	if (!dependencyFields.has(name) || current === undefined) {
		return routinePackage.has(name);
	}
	return isRecord(old) && isRecord(current) && Object.entries(current).every(([key, spec]) => spec === old[key] || (typeof spec === "string" && registryRange.test(spec)));
}

function npmLockIsRoutine(before: string | undefined, after: string | undefined): boolean {
	const [was, now] = [before, after].map((text) => {
		const packages = text === undefined ? {} : jsonObject(text)["packages"];
		if (!isRecord(packages)) {
			throw new Error("the lock file has no packages");
		}
		return packages;
	});
	return Object.entries(now ?? {}).every(
		([key, entry]) =>
			key === "" ||
			JSON.stringify(entry) === JSON.stringify(was?.[key]) ||
			(/(^|\/)node_modules\//.test(key) && isRecord(entry) && entry["link"] === undefined && typeof entry["resolved"] === "string" && entry["resolved"].startsWith(npmRegistry)),
	);
}

function uvLockIsRoutine(before: string | undefined, after: string | undefined): boolean {
	const [was, now] = [pyprojectValues(before ?? ""), pyprojectValues(after ?? "")];
	return changedNames(was, now).every((name) => {
		const entry = /^package\.\[\d+\]/.exec(name)?.[0];
		if (!now.has(name)) {
			return true;
		}
		return entry === undefined ? routineUvLock.has(name) : uvRegistrySource.test(now.get(`${entry}.source`) ?? "");
	});
}

function changedNames(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
	return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
}

function isRoutineInPyproject(name: string, before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): boolean {
	const isTable = before.get(name) === table || after.get(name) === table;
	const value = after.get(name);
	const under = (place: string): boolean => name === place || name.startsWith(`${place}.`);
	if (value !== undefined && value !== table) {
		if (dependencyLists.some(under)) {
			return stringsIn(value).every((spec) => registrySpec.test(spec) && !spec.includes("://"));
		}
		if (under("tool.uv.sources")) {
			return isRoutineSource(name, value);
		}
	}
	return routinePyproject.some((place) => name === place || name.startsWith(`${place}.`) || (isTable && place.startsWith(`${name}.`)));
}

function addsAWholeFileSwitch(before: string, after: string): boolean {
	const switches = (text: string): string[] =>
		text.split("\n").map((line) => line.trim()).filter((line) => wholeFileSwitches.some((pattern) => pattern.test(line)));
	const had = switches(before);
	return switches(after).some((line) => {
		const at = had.indexOf(line);
		if (at === -1) {
			return true;
		}
		had.splice(at, 1);
		return false;
	});
}

export function isSettingsFile(file: string): boolean {
	const name = path.posix.basename(file);
	return settingsFiles.some((pattern) => pattern.test(name));
}

export function changesStrictness(file: string, versions: ReadVersions): boolean {
	if (isSettingsFile(file)) {
		return true;
	}
	const { before, after } = versions(file);
	if (addsAWholeFileSwitch(before ?? "", after ?? "")) {
		return true;
	}
	try {
		switch (path.posix.basename(file)) {
			case "pyproject.toml": {
				const [was, now] = [pyprojectValues(before ?? ""), pyprojectValues(after ?? "")];
				return changedNames(was, now).some((name) => !isRoutineInPyproject(name, was, now));
			}
			case "package.json": {
				const [was, now] = [jsonObject(before), jsonObject(after)];
				const names = new Set([...Object.keys(was), ...Object.keys(now)]);
				return [...names].some((name) => JSON.stringify(was[name]) !== JSON.stringify(now[name]) && !isRoutineInPackage(name, was, now));
			}
			case "package-lock.json":
			case "npm-shrinkwrap.json":
				return !npmLockIsRoutine(before, after);
			case "uv.lock":
				return !uvLockIsRoutine(before, after);
			default:
				return false;
		}
	} catch {
		return true;
	}
}
