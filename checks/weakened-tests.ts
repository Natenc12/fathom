import { execFileSync, spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { inScratchFolderAsync } from "./scratch.ts";
import { swappedFilesVariable } from "./swapped-files.ts";
import { isPythonTestFile, isTypeScriptTestFile } from "./test-files.ts";

const swapper = path.join(import.meta.dirname, "swapped-files.ts");

const outcomeReporter = path.join(import.meta.dirname, "test-outcomes.ts");

const pythonHelper = path.join(import.meta.dirname, "weakened_tests.py");

const ownFiles = new Set(["checks/swapped-files.ts", "checks/test-outcomes.ts", "checks/weakened_tests.py"]);

const largeOutput = 256 * 1024 * 1024;

export const mostBrokenVersions = 50;

export const defaultBudget = 5 * 60 * 1000;

const largeTimeout = 10 * 60 * 1000;

const testFunctions = new Set(["test", "it"]);

export const settingsFile = ".board/weakened-tests.json";

export interface Settings {
	environment: Record<string, string>;
	setup: string | undefined;
	pytestArguments: string[];
}

export function parseSettings(value: unknown): Settings {
	if (!isRecord(value)) {
		throw new TypeError(`${settingsFile} must hold one object.`);
	}
	const known = ["environment", "setup", "pytestArguments"];
	const unknownNames = Object.keys(value).filter((name) => !known.includes(name));
	if (unknownNames.length > 0) {
		throw new TypeError(`${settingsFile} holds settings nothing reads: ${unknownNames.join(", ")}.`);
	}
	const { environment = {}, setup, pytestArguments = [] } = value;
	if (!isRecord(environment) || !Object.values(environment).every((each) => typeof each === "string")) {
		throw new TypeError(`${settingsFile}: \`environment\` must map names to text.`);
	}
	if (setup !== undefined && (typeof setup !== "string" || setup === "")) {
		throw new TypeError(`${settingsFile}: \`setup\` must be a shell command.`);
	}
	if (!Array.isArray(pytestArguments) || !pytestArguments.every((each) => typeof each === "string")) {
		throw new TypeError(`${settingsFile}: \`pytestArguments\` must be a list of text.`);
	}
	return {
		environment: Object.fromEntries(Object.entries(environment).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
		setup,
		pytestArguments: pytestArguments.filter((each): each is string => typeof each === "string"),
	};
}

function settingsOn(root: string, main: string): Settings {
	const onMain = git(root, "ls-tree", "--name-only", main, "--", settingsFile) !== "";
	return parseSettings(onMain ? JSON.parse(git(root, "show", `${main}:${settingsFile}`)) : {});
}

function setUp(tree: string, settings: Settings): void {
	if (settings.setup !== undefined) {
		execFileSync("bash", ["-e", "-c", settings.setup], { cwd: tree, env: { ...process.env, ...settings.environment }, stdio: ["ignore", 2, 2] });
	}
}

export interface FoundTest {
	name: string;
	start: number;
	end: number;
}

function calleeName(call: ts.CallExpression): string | undefined {
	const callee = ts.isPropertyAccessExpression(call.expression)
		? call.expression.expression
		: call.expression;
	return ts.isIdentifier(callee) ? callee.text : undefined;
}

function testName(call: ts.CallExpression): string | undefined {
	const first = call.arguments[0];
	return first !== undefined &&
		(ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
		? first.text
		: undefined;
}

function parsed(file: string, text: string): ts.SourceFile {
	return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function typeScriptTests(file: string, text: string): FoundTest[] {
	const source = parsed(file, text);
	const found: FoundTest[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && testFunctions.has(calleeName(node) ?? "")) {
			const name = testName(node);
			if (name !== undefined) {
				found.push({ name, start: node.getStart(source), end: node.end });
				return;
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return found;
}

function namedOnce(tests: readonly FoundTest[]): Map<string, FoundTest> {
	const counts = new Map<string, number>();
	for (const found of tests) {
		counts.set(found.name, (counts.get(found.name) ?? 0) + 1);
	}
	return new Map(
		tests.filter((found) => counts.get(found.name) === 1).map((found) => [found.name, found]),
	);
}

function outsideTests(text: string, tests: readonly FoundTest[]): string {
	const parts: string[] = [];
	let from = 0;
	for (const found of [...tests].sort((a, b) => a.start - b.start)) {
		if (found.start >= from) {
			parts.push(text.slice(from, found.start));
			from = found.end;
		}
	}
	parts.push(text.slice(from));
	return parts.join("");
}

export interface Compared {
	name: string;
	successors: string[];
}

export interface Changed {
	compared: Compared[];
	blocked: string[];
}

function textsNamed(text: string, tests: readonly FoundTest[], name: string): string {
	return JSON.stringify(
		tests
			.filter((found) => found.name === name)
			.map((found) => text.slice(found.start, found.end))
			.sort(),
	);
}

export function changedTests(
	before: string,
	after: string,
	old: readonly FoundTest[],
	now: readonly FoundTest[],
	moved = false,
): Changed {
	const sharedTextChanged = outsideTests(before, old) !== outsideTests(after, now);
	const sharedCodeChanged = moved || sharedTextChanged;
	const oldOnce = namedOnce(old);
	const nowOnce = namedOnce(now);
	const onMain = new Set(old.map((found) => found.name));
	const inChange = new Set(now.map((found) => found.name));
	const added = [...inChange].filter((name) => !onMain.has(name));
	const changed: Changed = { compared: [], blocked: [] };
	for (const name of onMain) {
		const textChanged = textsNamed(before, old, name) !== textsNamed(after, now, name);
		if (!oldOnce.has(name) || (inChange.has(name) && !nowOnce.has(name))) {
			if (sharedTextChanged || textChanged) {
				changed.blocked.push(
					`"${name}" shares its name with another test in its file, so its runs cannot be told apart. Give each test its own name.`,
				);
			}
		} else if (inChange.has(name)) {
			if (sharedCodeChanged || textChanged) {
				changed.compared.push({ name, successors: [name] });
			}
		} else if (added.length > 0) {
			changed.compared.push({ name, successors: added });
		} else {
			changed.blocked.push(
				`"${name}" is gone, and no new test in its file takes its place. Deleting a test on main is the owner's decision.`,
			);
		}
	}
	return changed;
}

export interface Mutation {
	line: number;
	start: number;
	end: number;
	replacement: string;
}

const operatorSwaps = new Map<ts.SyntaxKind, string[]>([
	[ts.SyntaxKind.EqualsEqualsEqualsToken, ["!=="]],
	[ts.SyntaxKind.ExclamationEqualsEqualsToken, ["==="]],
	[ts.SyntaxKind.EqualsEqualsToken, ["!="]],
	[ts.SyntaxKind.ExclamationEqualsToken, ["=="]],
	[ts.SyntaxKind.LessThanToken, ["<=", ">="]],
	[ts.SyntaxKind.LessThanEqualsToken, ["<", ">"]],
	[ts.SyntaxKind.GreaterThanToken, [">=", "<="]],
	[ts.SyntaxKind.GreaterThanEqualsToken, [">", "<"]],
	[ts.SyntaxKind.AmpersandAmpersandToken, ["||"]],
	[ts.SyntaxKind.BarBarToken, ["&&"]],
	[ts.SyntaxKind.QuestionQuestionToken, ["&&"]],
	[ts.SyntaxKind.PlusToken, ["-"]],
	[ts.SyntaxKind.MinusToken, ["+"]],
	[ts.SyntaxKind.AsteriskToken, ["/"]],
	[ts.SyntaxKind.SlashToken, ["*"]],
]);

const methodSwaps = new Map<string, string[]>([
	["startsWith", ["endsWith", "includes"]],
	["endsWith", ["startsWith", "includes"]],
	["includes", ["startsWith", "endsWith"]],
	["some", ["every"]],
	["every", ["some"]],
	["find", ["findLast"]],
	["findLast", ["find"]],
	["findIndex", ["findLastIndex"]],
	["indexOf", ["lastIndexOf"]],
	["trimStart", ["trimEnd"]],
	["trimEnd", ["trimStart"]],
]);

const droppableMethods = new Set([
	"filter",
	"slice",
	"sort",
	"reverse",
	"trim",
	"trimStart",
	"trimEnd",
	"toLowerCase",
	"toUpperCase",
	"normalize",
	"flat",
]);

function sameLine(source: ts.SourceFile, node: ts.Node): number | undefined {
	const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
	const end = source.getLineAndCharacterOfPosition(node.end).line;
	return start === end ? start + 1 : undefined;
}

function isModuleName(node: ts.Node): boolean {
	const parent = node.parent;
	return (
		ts.isImportDeclaration(parent) ||
		ts.isExportDeclaration(parent) ||
		ts.isExternalModuleReference(parent) ||
		(ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword)
	);
}

function isPropertyName(node: ts.Node): boolean {
	const parent = node.parent;
	return (
		(ts.isPropertyAssignment(parent) ||
			ts.isPropertyDeclaration(parent) ||
			ts.isMethodDeclaration(parent) ||
			ts.isPropertySignature(parent)) &&
		parent.name === node
	);
}

function replacementsFor(node: ts.Node, source: ts.SourceFile): [ts.Node, string][] {
	const text = (of: ts.Node): string => of.getText(source);
	if (ts.isBinaryExpression(node)) {
		const swaps = operatorSwaps.get(node.operatorToken.kind) ?? [];
		const found: [ts.Node, string][] = swaps.map((swap) => [node.operatorToken, swap]);
		if (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
			for (const method of ["startsWith", "endsWith", "includes"]) {
				found.push([node, `String(${text(node.left)}).${method}(String(${text(node.right)}))`]);
			}
		}
		return found;
	}
	if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
		return [[node, `(${text(node.operand)})`]];
	}
	if (node.kind === ts.SyntaxKind.TrueKeyword) {
		return [[node, "false"]];
	}
	if (node.kind === ts.SyntaxKind.FalseKeyword) {
		return [[node, "true"]];
	}
	if (ts.isNumericLiteral(node)) {
		const value = Number(node.text);
		return [[node, value === 0 ? "1" : "0"], [node, String(value + 1)]];
	}
	if (
		(ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
		node.text !== "" &&
		!isModuleName(node) &&
		!isPropertyName(node)
	) {
		return [[node, '""']];
	}
	if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
		const access = node.expression;
		const method = access.name.text;
		const found: [ts.Node, string][] = (methodSwaps.get(method) ?? []).map((swap) => [access.name, swap]);
		if (droppableMethods.has(method)) {
			found.push([node, `(${text(access.expression)})`]);
		}
		return found;
	}
	if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
		const condition = ts.isIfStatement(node) ? node.expression : node.condition;
		return [[condition, "true"], [condition, "false"]];
	}
	if (ts.isExpressionStatement(node)) {
		const expression = ts.isAwaitExpression(node.expression) ? node.expression.expression : node.expression;
		return ts.isCallExpression(expression) ? [[node, ";"]] : [];
	}
	if (ts.isArrayLiteralExpression(node) && node.elements.length > 0) {
		return [[node, "[]"]];
	}
	if (ts.isPropertyAssignment(node)) {
		return [[node.initializer, "undefined"]];
	}
	if (ts.isShorthandPropertyAssignment(node)) {
		return [[node, `${text(node.name)}: undefined`]];
	}
	if (ts.isSpreadAssignment(node)) {
		return [[node, "...{}"]];
	}
	return [];
}

function isTypeOnly(node: ts.Node): boolean {
	return (
		ts.isTypeNode(node) ||
		ts.isInterfaceDeclaration(node) ||
		ts.isTypeAliasDeclaration(node) ||
		ts.isImportDeclaration(node) ||
		ts.isExportDeclaration(node)
	);
}

function typeScriptMutations(
	file: string,
	text: string,
	lines: ReadonlySet<number>,
): Mutation[] {
	const source = parsed(file, text);
	const found: Mutation[] = [];
	const visit = (node: ts.Node): void => {
		if (isTypeOnly(node)) {
			return;
		}
		for (const [target, replacement] of replacementsFor(node, source)) {
			const line = sameLine(source, target);
			if (line !== undefined && lines.has(line)) {
				found.push({ line, start: target.getStart(source), end: target.end, replacement });
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return found;
}

export function applied(text: string, mutation: Mutation): string {
	return `${text.slice(0, mutation.start)}${mutation.replacement}${text.slice(mutation.end)}`;
}

export function unchangedLines(diff: string, lineCount: number): Map<number, number> {
	const mapped = new Map<number, number>();
	let next = 1;
	let offset = 0;
	for (const [, from, removed, , added] of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
		const removedCount = Number(removed ?? "1");
		const addedCount = Number(added ?? "1");
		const firstRemoved = removedCount === 0 ? Number(from) + 1 : Number(from);
		for (; next < firstRemoved; next += 1) {
			mapped.set(next, next + offset);
		}
		next = firstRemoved + removedCount;
		offset += addedCount - removedCount;
	}
	for (; next <= lineCount; next += 1) {
		mapped.set(next, next + offset);
	}
	return mapped;
}

function lineStarts(text: string): number[] {
	const starts = [0];
	for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
		starts.push(index + 1);
	}
	return starts;
}

function movedToLine(mutation: Mutation, from: string, to: string, line: number): Mutation {
	const shift = (lineStarts(to)[line - 1] ?? 0) - (lineStarts(from)[mutation.line - 1] ?? 0);
	return { line, start: mutation.start + shift, end: mutation.end + shift, replacement: mutation.replacement };
}

interface Command {
	executable: string;
	arguments: string[];
	environment: NodeJS.ProcessEnv;
}

interface CommandFor {
	run: Run;
	outcomesFile: string;
	lcovFile: string | undefined;
	temp: string;
}

export interface Language {
	isTestFile: (file: string) => boolean;
	isSource: (file: string) => boolean;
	testsIn: (file: string, text: string) => FoundTest[];
	mutationsOf: (file: string, text: string, lines: ReadonlySet<number>) => Mutation[];
	command: (wanted: CommandFor) => Command;
}

export const typeScript: Language = {
	isTestFile: isTypeScriptTestFile,
	isSource: (file) => /\.[cm]?[jt]sx?$/.test(file),
	testsIn: typeScriptTests,
	mutationsOf: typeScriptMutations,
	command: ({ run, outcomesFile, lcovFile }) => ({
		executable: process.execPath,
		arguments: [
			"--test",
			"--test-isolation=none",
			`--import=${pathToFileURL(swapper).href}`,
			`--test-reporter=${outcomeReporter}`,
			`--test-reporter-destination=${outcomesFile}`,
			...(lcovFile === undefined
				? []
				: ["--experimental-test-coverage", "--test-reporter=lcov", `--test-reporter-destination=${lcovFile}`]),
			run.file,
		],
		environment: {},
	}),
};

function pythonOf(root: string): string {
	const own = path.join(root, ".venv", "bin", "python");
	return existsSync(own) ? own : "python3";
}

function askPython(python: string, question: string, text: string, lines: readonly number[] = []): unknown {
	const answer: unknown = JSON.parse(
		execFileSync(python, [pythonHelper, question], {
			input: JSON.stringify({ text, lines }),
			encoding: "utf8",
			maxBuffer: largeOutput,
		}),
	);
	return answer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): Record<string, unknown>[] {
	if (!Array.isArray(value)) {
		throw new TypeError("weakened_tests.py must answer with a list.");
	}
	const items: unknown[] = value;
	return items.map((item) => {
		if (!isRecord(item)) {
			throw new TypeError("weakened_tests.py must answer with a list of objects.");
		}
		return item;
	});
}

function utf16Length(text: string, codePoints: number): number {
	let length = 0;
	let counted = 0;
	for (const character of text) {
		if (counted === codePoints) {
			break;
		}
		length += character.length;
		counted += 1;
	}
	return length;
}

export function python(root: string, pytestArguments: readonly string[] = []): Language {
	const interpreter = pythonOf(root);
	return {
		isTestFile: isPythonTestFile,
		isSource: (file) => file.endsWith(".py") && !file.endsWith("conftest.py"),
		testsIn: (_file, text) => {
			const starts = lineStarts(text);
			return listOf(askPython(interpreter, "tests", text)).map((found) => ({
				name: String(found["name"]),
				start: starts[Number(found["firstLine"]) - 1] ?? 0,
				end: starts[Number(found["lastLine"])] ?? text.length,
			}));
		},
		mutationsOf: (_file, text, lines) => {
			const starts = lineStarts(text);
			const textLines = text.split("\n");
			return listOf(askPython(interpreter, "mutations", text, [...lines])).map((found) => {
				const line = Number(found["line"]);
				const lineStart = starts[line - 1] ?? 0;
				const lineText = textLines[line - 1] ?? "";
				return {
					line,
					start: lineStart + utf16Length(lineText, Number(found["startColumn"])),
					end: lineStart + utf16Length(lineText, Number(found["endColumn"])),
					replacement: String(found["replacement"]),
				};
			});
		},
		command: ({ run, outcomesFile, lcovFile, temp }) => ({
			executable: interpreter,
			arguments: ["-m", "pytest", "-q", "-p", "weakened_tests", "--assert=plain", "-p", "no:cacheprovider", ...pytestArguments, run.file],
			environment: {
				PYTHONPATH: [import.meta.dirname, path.join(run.tree, "src"), run.tree, process.env["PYTHONPATH"] ?? ""]
					.filter((part) => part !== "")
					.join(path.delimiter),
				PYTHONPYCACHEPREFIX: path.join(temp, "bytecode"),
				PYTHONDONTWRITEBYTECODE: "1",
				WEAKENED_TESTS_OUTCOMES: outcomesFile,
				WEAKENED_TESTS_TREE: run.tree,
				...(lcovFile === undefined ? {} : { WEAKENED_TESTS_COVERAGE: lcovFile }),
			},
		}),
	};
}

function withEnvironment(language: Language, environment: Readonly<Record<string, string>>): Language {
	return {
		...language,
		command: (wanted) => {
			const command = language.command(wanted);
			return { ...command, environment: { ...environment, ...command.environment } };
		},
	};
}

function languagesFor(root: string, settings: Settings): Language[] {
	return [typeScript, python(root, settings.pytestArguments)].map((language) => withEnvironment(language, settings.environment));
}

export type Coverage = Map<string, Map<number, number>>;

export function coverageFrom(lcov: string, tree: string): Coverage {
	const coverage: Coverage = new Map();
	let lines: Map<number, number> | undefined;
	for (const line of lcov.split("\n")) {
		if (line.startsWith("SF:")) {
			const file = path.relative(tree, path.resolve(tree, line.slice(3))).split(path.sep).join("/");
			lines = file.startsWith("..") ? undefined : new Map();
			if (lines !== undefined) {
				coverage.set(file, lines);
			}
		} else if (line.startsWith("DA:") && lines !== undefined) {
			const [number, count] = line.slice(3).split(",");
			if (Number(count) > 0) {
				lines.set(Number(number), Number(count));
			}
		}
	}
	return coverage;
}

export function diffsByFile(diff: string): Map<string, string> {
	const found = new Map<string, string>();
	for (const section of diff.split(/^(?=diff --git )/m)) {
		const file =
			/^\+\+\+ b\/(.+?)\t?$/m.exec(section)?.[1] ?? /^rename to (.+)$/m.exec(section)?.[1] ?? /^--- a\/(.+?)\t?$/m.exec(section)?.[1];
		if (file !== undefined) {
			found.set(file, section);
		}
	}
	return found;
}

export function addedLines(diff: string): Set<number> {
	const added = new Set<number>();
	for (const [, from, count] of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
		for (let line = Number(from); line < Number(from) + Number(count ?? "1"); line += 1) {
			added.add(line);
		}
	}
	return added;
}

interface Run {
	language: Language;
	tree: string;
	file: string;
	swaps: ReadonlyMap<string, string>;
}

interface Ran {
	outcomes: Map<string, boolean>;
	keptOut: Set<string>;
	coverage: Coverage;
	seconds: number;
	cutOff: boolean;
}

let runsMade = 0;

function readOutcomes(file: string): { outcomes: Map<string, boolean>; keptOut: Set<string> } {
	const outcomes = new Map<string, boolean>();
	const keptOut = new Set<string>();
	if (!existsSync(file)) {
		return { outcomes, keptOut };
	}
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (line === "") {
			continue;
		}
		const outcome: unknown = JSON.parse(line);
		if (isRecord(outcome) && typeof outcome["name"] === "string" && outcome["keptOut"] === true) {
			keptOut.add(outcome["name"]);
		} else if (
			typeof outcome === "object" &&
			outcome !== null &&
			"name" in outcome &&
			"passed" in outcome &&
			typeof outcome.name === "string"
		) {
			outcomes.set(outcome.name, outcome.passed === true && outcomes.get(outcome.name) !== false);
		}
	}
	for (const name of outcomes.keys()) {
		keptOut.delete(name);
	}
	return { outcomes, keptOut };
}

function withoutTestContext(): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT"));
}

async function runTests(work: string, run: Run, coverage: boolean, timeout: number): Promise<Ran> {
	runsMade += 1;
	const folder = path.join(work, `run-${String(runsMade)}`);
	const temp = path.join(folder, "temp");
	mkdirSync(temp, { recursive: true });
	const manifest: Record<string, string> = {};
	let count = 0;
	for (const [file, text] of run.swaps) {
		count += 1;
		const standIn = path.join(folder, `swap-${String(count)}`);
		writeFileSync(standIn, text);
		manifest[path.join(run.tree, file)] = standIn;
	}
	const manifestFile = path.join(folder, "swaps.json");
	writeFileSync(manifestFile, JSON.stringify(manifest));
	const outcomesFile = path.join(folder, "outcomes.jsonl");
	const lcovFile = path.join(folder, "lcov.info");
	const started = Date.now();
	const command = run.language.command({ run, outcomesFile, lcovFile: coverage ? lcovFile : undefined, temp });
	const child = spawn(command.executable, command.arguments, {
		cwd: run.tree,
		stdio: "ignore",
		env: { ...withoutTestContext(), ...command.environment, [swappedFilesVariable]: manifestFile, TMPDIR: temp, TMP: temp, TEMP: temp },
	});
	let cutOff = false;
	const timer = setTimeout(() => {
		cutOff = true;
		child.kill("SIGKILL");
	}, timeout);
	await new Promise((resolve) => child.once("close", resolve));
	clearTimeout(timer);
	const ran: Ran = {
		...readOutcomes(outcomesFile),
		coverage: coverage && existsSync(lcovFile) ? coverageFrom(readFileSync(lcovFile, "utf8"), run.tree) : new Map<string, Map<number, number>>(),
		seconds: (Date.now() - started) / 1000,
		cutOff,
	};
	rmSync(folder, { recursive: true, force: true });
	return ran;
}

function timeoutFor(...seconds: number[]): number {
	return Math.max(5_000, 4_000 * Math.max(...seconds));
}

async function runInTime(change: Change, run: Run, coverage: boolean, timeout: number): Promise<Ran | undefined> {
	const left = change.deadline - Date.now();
	if (left <= 0) {
		return undefined;
	}
	const ran = await runTests(change.work, run, coverage, Math.min(timeout, left));
	return ran.cutOff && left <= timeout ? undefined : ran;
}

async function runBroken(change: Change, run: Run, timeout: number): Promise<Ran | undefined> {
	const ran = await runInTime(change, run, false, timeout);
	if (ran?.cutOff !== true) {
		return ran;
	}
	const unbroken = new Map([...run.swaps].filter(([file]) => file === run.file));
	const now = await runInTime(change, { ...run, swaps: unbroken }, false, largeTimeout);
	return now === undefined ? undefined : runInTime(change, run, false, Math.max(timeout, timeoutFor(now.seconds)));
}

async function inTurn<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	const worker = async (): Promise<void> => {
		while (next < items.length) {
			const item = items[next];
			next += 1;
			if (item !== undefined) {
				await work(item);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, width) }, worker));
}

function git(root: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: largeOutput });
}

function mainTree(root: string, main: string, work: string): string {
	const tree = path.join(work, "main");
	mkdirSync(tree);
	const archive = path.join(work, "main.tar");
	execFileSync("git", ["archive", `--output=${archive}`, main], { cwd: root });
	execFileSync("tar", ["-x", "-f", archive, "-C", tree]);
	const modules = path.join(root, "node_modules");
	if (existsSync(modules)) {
		symlinkSync(modules, path.join(tree, "node_modules"));
	}
	return realpathSync(tree);
}

export interface BrokenVersion {
	file: string;
	line: number;
	was: string;
	now: string;
}

export interface Weakened {
	file: string;
	test: Compared;
	missed: BrokenVersion[];
}

export interface Checked {
	file: string;
	test: Compared;
	caughtBefore: number;
}

export interface Findings {
	checked: Checked[];
	weakened: Weakened[];
	blocked: string[];
	keptOut: string[];
	keptOutBy: string[];
	notes: string[];
}

interface Trial {
	version: BrokenVersion;
	before: Run;
	after: Run;
	file: string;
	tests: readonly Compared[];
	timeout: number;
	rank: number;
}

interface Change {
	main: string;
	root: string;
	mainFolder: () => string;
	work: string;
	deadline: number;
	diffs: Map<string, string>;
	renames: Map<string, string>;
}

const differentlyRun = 0;

const changedHere = 1;

const inAChangedFile = 2;

const elsewhere = 3;

function textOf(tree: string, file: string): string | undefined {
	const location = path.join(tree, file);
	return existsSync(location) ? readFileSync(location, "utf8") : undefined;
}

function brokenVersion(file: string, text: string, mutation: Mutation, line: number): BrokenVersion {
	return { file, line, was: text.slice(mutation.start, mutation.end), now: mutation.replacement };
}

function sourcesRun(language: Language, coverage: Coverage): [string, Map<number, number>][] {
	return [...coverage].filter(
		([file]) =>
			language.isSource(file) &&
			!language.isTestFile(file) &&
			!file.split("/").some((part) => part === "node_modules" || part === ".venv") &&
			!ownFiles.has(file),
	);
}

function rankOf(change: Change, source: string, runsDiffer: boolean, lineChanged: boolean): number {
	if (runsDiffer) {
		return differentlyRun;
	}
	if (lineChanged) {
		return changedHere;
	}
	return change.diffs.has(source) ? inAChangedFile : elsewhere;
}

function headTrials(change: Change, language: Language, file: string, oldTest: string, oldRun: Coverage, newRun: Coverage, tests: readonly Compared[], timeout: number): Trial[] {
	return sourcesRun(language, oldRun).flatMap(([source, hits]) => {
		const text = textOf(change.root, source);
		if (text === undefined) {
			return [];
		}
		const changedLines = addedLines(change.diffs.get(source) ?? "");
		return language.mutationsOf(source, text, new Set(hits.keys())).map((mutation) => {
			const broken = applied(text, mutation);
			return {
				version: brokenVersion(source, text, mutation, mutation.line),
				before: { language, tree: change.root, file, swaps: new Map([[file, oldTest], [source, broken]]) },
				after: { language, tree: change.root, file, swaps: new Map([[source, broken]]) },
				file,
				tests,
				timeout,
				rank: rankOf(change, source, hits.get(mutation.line) !== newRun.get(source)?.get(mutation.line), changedLines.has(mutation.line)),
			};
		});
	});
}

function pairedTrials(change: Change, language: Language, mainFile: string, file: string, oldRun: Coverage, newRun: Coverage, tests: readonly Compared[], timeout: number, gone: string[]): Trial[] {
	const mainFolder = change.mainFolder();
	return sourcesRun(language, oldRun).flatMap(([source, hits]) => {
		const now = change.renames.get(source) ?? source;
		const before = textOf(mainFolder, source);
		const after = textOf(change.root, now);
		if (before !== undefined && after === undefined) {
			gone.push(source);
		}
		if (before === undefined || after === undefined) {
			return [];
		}
		const mapped = unchangedLines(change.diffs.get(now) ?? "", lineStarts(before).length);
		return language.mutationsOf(source, before, new Set(hits.keys())).flatMap((mutation) => {
			const line = mapped.get(mutation.line);
			if (line === undefined) {
				return [];
			}
			const moved = movedToLine(mutation, before, after, line);
			return [
				{
					version: brokenVersion(now, after, moved, line),
					before: { language, tree: mainFolder, file: mainFile, swaps: new Map([[source, applied(before, mutation)]]) },
					after: { language, tree: change.root, file, swaps: new Map([[now, applied(after, moved)]]) },
					file,
					tests,
					timeout,
					rank: rankOf(change, now, hits.get(mutation.line) !== newRun.get(now)?.get(line), false),
				},
			];
		});
	});
}

interface Plan {
	blocked: string[];
	keptOut: string[];
	trials: Trial[];
	tests: Compared[];
	paired: Compared[];
	gone: string[];
}

function passes(ran: Ran, names: readonly string[]): boolean {
	return names.every((name) => ran.outcomes.get(name) === true);
}

function caughtBy(ran: Ran, compared: Compared, side: "before" | "after"): boolean {
	return side === "before" ? ran.outcomes.get(compared.name) !== true : !passes(ran, compared.successors);
}

function asNamed(compared: Compared): string {
	return compared.successors.length === 1 && compared.successors[0] === compared.name
		? `"${compared.name}"`
		: `"${compared.name}" (now ${compared.successors.map((name) => `"${name}"`).join(", ")})`;
}

interface TestFile {
	mainFile: string;
	file: string;
	label: string;
	language: Language;
	tests: Compared[];
}

async function planFile(change: Change, { mainFile, file, label, language, tests }: TestFile): Promise<Plan | undefined> {
	const oldTest = git(change.root, "show", `${change.main}:${mainFile}`);
	const [oldInHead, newInHead] = await Promise.all([
		runInTime(change, { language, tree: change.root, file, swaps: new Map([[file, oldTest]]) }, true, largeTimeout),
		runInTime(change, { language, tree: change.root, file, swaps: new Map() }, true, largeTimeout),
	]);
	if (oldInHead === undefined || newInHead === undefined) {
		return undefined;
	}
	const keptOutNow = (compared: Compared): boolean => compared.successors.some((name) => newInHead.keptOut.has(name));
	const needsMain = tests.some((compared) => oldInHead.outcomes.get(compared.name) !== true || keptOutNow(compared));
	const oldInMain = needsMain
		? await runInTime(change, { language, tree: change.mainFolder(), file: mainFile, swaps: new Map() }, true, largeTimeout)
		: undefined;
	if (needsMain && oldInMain === undefined) {
		return undefined;
	}
	const blocked: string[] = [];
	const keptOut: string[] = [];
	const inHead: Compared[] = [];
	const paired: Compared[] = [];
	for (const compared of tests) {
		if (keptOutNow(compared)) {
			if (oldInMain?.keptOut.has(compared.name) === true && compared.successors.every((name) => newInHead.keptOut.has(name))) {
				keptOut.push(`${label}: ${asNamed(compared)}`);
			} else {
				blocked.push(
					`${label}: ${asNamed(compared)} is kept out of this check as this change leaves it, but was not on main, so what it caught there cannot be compared. Only the owner decides which tests the check leaves out.`,
				);
			}
		} else if (!passes(newInHead, compared.successors)) {
			blocked.push(
				`${label}: ${asNamed(compared)} does not pass as this change leaves it: it fails, is skipped, is marked todo or is expected to fail.`,
			);
		} else if (oldInHead.outcomes.get(compared.name) === true) {
			inHead.push(compared);
		} else if (oldInMain?.outcomes.get(compared.name) === true) {
			paired.push(compared);
		} else {
			blocked.push(`${label}: ${asNamed(compared)} does not pass on main here, so what it caught there cannot be compared.`);
		}
	}
	const timeout = timeoutFor(oldInHead.seconds, newInHead.seconds, oldInMain?.seconds ?? 0);
	const gone: string[] = [];
	return {
		blocked,
		keptOut,
		tests: [...inHead, ...paired],
		paired,
		gone,
		trials: [
			...(inHead.length > 0 ? headTrials(change, language, file, oldTest, oldInHead.coverage, newInHead.coverage, inHead, timeout) : []),
			...(paired.length > 0 && oldInMain !== undefined
				? pairedTrials(change, language, mainFile, file, oldInMain.coverage, newInHead.coverage, paired, timeout, gone)
				: []),
		],
	};
}

export function inTrialOrder<T extends { rank: number; version: { file: string } }>(trials: readonly T[]): T[] {
	const ordered: T[] = [];
	for (const rank of [differentlyRun, changedHere, inAChangedFile, elsewhere]) {
		const queues = new Map<string, T[]>();
		for (const trial of trials.filter((each) => each.rank === rank)) {
			queues.set(trial.version.file, [...(queues.get(trial.version.file) ?? []), trial]);
		}
		for (let round = 0; ordered.length < trials.length; round += 1) {
			const taken = [...queues.values()].flatMap((queue) => queue.slice(round, round + 1));
			if (taken.length === 0) {
				break;
			}
			ordered.push(...taken);
		}
	}
	return ordered;
}

const examplesShown = 3;

function key(file: string, test: string): string {
	return `${file}\0${test}`;
}

interface FileChange {
	mainFile: string;
	file: string | undefined;
}

function fileChangesFrom(nameStatus: string): FileChange[] {
	const fields = nameStatus.split("\0");
	const changes: FileChange[] = [];
	for (let index = 0; index < fields.length; ) {
		const status = fields[index] ?? "";
		if (status.startsWith("R")) {
			changes.push({ mainFile: fields[index + 1] ?? "", file: fields[index + 2] ?? "" });
			index += 3;
		} else if (status.startsWith("C") || status === "") {
			index += status === "" ? 1 : 3;
		} else {
			const file = fields[index + 1] ?? "";
			if (!status.startsWith("A")) {
				changes.push({ mainFile: file, file: status.startsWith("D") ? undefined : file });
			}
			index += 2;
		}
	}
	return changes;
}


function inWords(milliseconds: number): string {
	const seconds = Math.round(milliseconds / 1000);
	return seconds % 60 === 0 ? `${String(seconds / 60)} minutes` : `${String(seconds)} seconds`;
}

export async function findWeakenedTests(root: string, main: string, { budget = defaultBudget }: { budget?: number } = {}): Promise<Findings> {
	const here = realpathSync(root);
	const settings = settingsOn(here, main);
	const findings: Findings = { checked: [], weakened: [], blocked: [], keptOut: [], keptOutBy: settings.pytestArguments, notes: [] };
	const languages = languagesFor(here, settings);
	const fileChanges = fileChangesFrom(git(here, "diff", "--name-status", "-z", "--find-renames", main, "--"));
	const toCheck = fileChanges.flatMap(({ mainFile, file }): TestFile[] => {
		const language = languages.find((each) => each.isTestFile(mainFile));
		if (language === undefined) {
			return [];
		}
		const before = git(here, "show", `${main}:${mainFile}`);
		const now = file !== undefined && language.isTestFile(file) ? textOf(here, file) : undefined;
		if (file === undefined || now === undefined) {
			const gone = language.testsIn(mainFile, before);
			if (gone.length > 0) {
				findings.blocked.push(
					`${mainFile}: this change deletes the whole test file, and with it ${String(gone.length)} ${gone.length === 1 ? "test" : "tests"} on main: ${gone
						.slice(0, 3)
						.map((found) => `"${found.name}"`)
						.join(", ")}${gone.length > 3 ? ` and ${String(gone.length - 3)} more` : ""}. Deleting a test on main is the owner's decision. If the file was moved, git did not pair it with its new path: the new path is not a test file, or the content changed too much. Move it in one change and edit it in another.`,
				);
			}
			return [];
		}
		const label = file === mainFile ? file : `${mainFile} (now ${file})`;
		const changed = changedTests(before, now, language.testsIn(mainFile, before), language.testsIn(file, now), file !== mainFile);
		findings.blocked.push(...changed.blocked.map((reason) => `${label}: ${reason}`));
		return changed.compared.length > 0 ? [{ mainFile, file, label, language, tests: changed.compared }] : [];
	});
	if (toCheck.length === 0) {
		return findings;
	}
	setUp(here, settings);
	await inScratchFolderAsync("weakened-tests-", async (scratch) => {
		const work = realpathSync(scratch);
		let mainFolder: string | undefined;
		const change: Change = {
			main,
			root: here,
			work,
			diffs: diffsByFile(git(here, "-c", "core.quotePath=false", "diff", "--no-color", "--find-renames", "-U0", main, "--")),
			renames: new Map(fileChanges.flatMap(({ mainFile, file }): [string, string][] => (file !== undefined && file !== mainFile ? [[mainFile, file]] : []))),
			mainFolder: () => {
				if (mainFolder === undefined) {
					mainFolder = mainTree(here, main, work);
					setUp(mainFolder, settings);
				}
				return mainFolder;
			},
			deadline: Date.now() + budget,
		};
		const trials: Trial[] = [];
		const caughtBefore = new Map<string, number>();
		const comparedAt = new Map<string, Compared>();
		const goneFor = new Map<string, string[]>();
		const labels = new Map(toCheck.map((testFile) => [testFile.file, testFile.label]));
		const plans = new Map<TestFile, Plan | undefined>();
		await inTurn(toCheck, availableParallelism(), async (testFile) => {
			plans.set(testFile, await planFile(change, testFile));
		});
		let unplanned = 0;
		for (const testFile of toCheck) {
			const plan = plans.get(testFile);
			if (plan === undefined) {
				unplanned += 1;
				continue;
			}
			findings.blocked.push(...plan.blocked);
			findings.keptOut.push(...plan.keptOut);
			trials.push(...plan.trials);
			for (const compared of plan.tests) {
				caughtBefore.set(key(testFile.file, compared.name), 0);
				comparedAt.set(key(testFile.file, compared.name), compared);
			}
			for (const compared of plan.paired) {
				goneFor.set(key(testFile.file, compared.name), plan.gone);
			}
		}
		const tried = inTrialOrder(trials).slice(0, mostBrokenVersions);
		if (trials.length > tried.length) {
			findings.notes.push(
				`Only ${String(tried.length)} of ${String(trials.length)} broken versions were tried: first those on lines the changed tests run a different number of times than the tests on main, then those on lines this change makes, then the rest of the files it changes, then the other files the tests run.`,
			);
		}
		const missed = new Map<string, BrokenVersion[]>();
		const settled = (trial: Trial): boolean =>
			trial.tests.every((compared) => (missed.get(key(trial.file, compared.name))?.length ?? 0) >= examplesShown);
		const tryTrial = async (trial: Trial): Promise<boolean> => {
			if (settled(trial)) {
				return true;
			}
			const before = await runBroken(change, trial.before, trial.timeout);
			if (before === undefined) {
				return false;
			}
			const caughtThen = trial.tests.filter((compared) => caughtBy(before, compared, "before"));
			if (caughtThen.length === 0) {
				return true;
			}
			const after = await runBroken(change, trial.after, trial.timeout);
			if (after === undefined) {
				return false;
			}
			const missedNow = caughtThen.filter((compared) => !caughtBy(after, compared, "after"));
			const [beforeAgain, afterAgain] =
				missedNow.length > 0
					? await Promise.all([
							runBroken(change, trial.before, trial.timeout),
							runBroken(change, trial.after, trial.timeout),
						])
					: [before, after];
			if (beforeAgain === undefined || afterAgain === undefined) {
				return false;
			}
			for (const compared of caughtThen) {
				const at = key(trial.file, compared.name);
				caughtBefore.set(at, (caughtBefore.get(at) ?? 0) + 1);
				if (missedNow.includes(compared) && caughtBy(beforeAgain, compared, "before") && !caughtBy(afterAgain, compared, "after")) {
					missed.set(at, [...(missed.get(at) ?? []), trial.version]);
				}
			}
			return true;
		};
		let triedInTime = 0;
		await inTurn(tried, availableParallelism(), async (trial) => {
			if (await tryTrial(trial)) {
				triedInTime += 1;
			}
		});
		const ranOut = triedInTime < tried.length;
		if (ranOut || unplanned > 0) {
			findings.notes.push(
				`The check ran out of its ${inWords(budget)} after trying ${String(triedInTime)} of ${String(tried.length)} broken versions${unplanned > 0 ? ` (and ${String(unplanned)} of ${String(toCheck.length)} test files were not checked)` : ""}. Nothing is blocked for running out of time; the reviewer still judges every edited test.`,
			);
		}
		for (const [at, count] of caughtBefore) {
			const [testFile = "", name = ""] = at.split("\0");
			const file = labels.get(testFile) ?? testFile;
			const test = comparedAt.get(at) ?? { name, successors: [name] };
			const gone = [...new Set(goneFor.get(at) ?? [])];
			if (count === 0 && gone.length > 0 && !ranOut) {
				findings.blocked.push(
					`${file}: ${asNamed(test)} ran ${gone.join(", ")} on main, which this change removes without git pairing it with a new path, so what the test caught there cannot be compared. Move a file in one change and edit it in another.`,
				);
				continue;
			}
			findings.checked.push({ file, test, caughtBefore: count });
			const versions = missed.get(at);
			if (versions !== undefined) {
				findings.weakened.push({ file, test, missed: versions });
			}
		}
	});
	return findings;
}

function shortened(text: string): string {
	const oneLine = text.replace(/\s+/g, " ");
	return oneLine.length > 80 ? `${oneLine.slice(0, 77)}...` : oneLine;
}

export function report(findings: Findings): string {
	const lines: string[] = [];
	if (findings.weakened.length > 0) {
		lines.push(
			"These tests exist on main, and as this change leaves them they no longer catch a broken version of the code that they caught on main.",
			"Weakening a test, its example data included, is the owner's decision. Put back what the test catches, or bring the change to the owner.",
			"",
		);
		for (const weakened of findings.weakened) {
			lines.push(`- ${weakened.file}: ${asNamed(weakened.test)}`);
			for (const version of weakened.missed.slice(0, examplesShown)) {
				lines.push(
					`  caught on main, missed now: ${version.file}:${String(version.line)} with \`${shortened(version.was)}\` changed to \`${shortened(version.now)}\``,
				);
			}
		}
		lines.push("");
	}
	if (findings.blocked.length > 0) {
		lines.push(
			"These tests exist on main, and this check could not compare them with what they caught there, so it fails. Make each pass as it is, or bring the change to the owner:",
			...findings.blocked.map((line) => `- ${line}`),
			"",
		);
	}
	const kept = findings.checked.filter(
		(checked) => !findings.weakened.some((weakened) => weakened.file === checked.file && weakened.test.name === checked.test.name),
	);
	if (kept.some((checked) => checked.caughtBefore > 0)) {
		lines.push("These changed tests still catch every broken version they caught on main:");
		for (const checked of kept.filter((each) => each.caughtBefore > 0)) {
			lines.push(`- ${checked.file}: ${asNamed(checked.test)} (${String(checked.caughtBefore)} caught on main)`);
		}
		lines.push("");
	}
	if (kept.some((checked) => checked.caughtBefore === 0)) {
		lines.push("These changed tests caught none of the broken versions tried on main, so there was nothing to compare:");
		for (const checked of kept.filter((each) => each.caughtBefore === 0)) {
			lines.push(`- ${checked.file}: ${asNamed(checked.test)}`);
		}
		lines.push("");
	}
	if (findings.keptOut.length > 0) {
		lines.push(
			`These changed tests were not checked: on main and as this change leaves them, pytest leaves them out of its run (main's ${settingsFile} gives it ${findings.keptOutBy.length > 0 ? JSON.stringify(findings.keptOutBy) : "nothing"}). A change to one of them can weaken it without this check seeing it, so read each yourself:`,
			...findings.keptOut.map((line) => `- ${line}`),
			"",
		);
	}
	if (findings.notes.length > 0) {
		lines.push("Not tried:", ...findings.notes.map((line) => `- ${line}`), "");
	}
	if (lines.length === 0) {
		lines.push("No test that exists on main was changed.");
	}
	return lines.join("\n");
}

if (import.meta.main) {
	const [main] = process.argv.slice(2);
	if (main === undefined || main === "") {
		throw new Error("Usage: node checks/weakened-tests.ts <main commit>");
	}
	const findings = await findWeakenedTests(path.resolve(import.meta.dirname, ".."), main);
	console.log(report(findings));
	process.exitCode = findings.weakened.length > 0 || findings.blocked.length > 0 ? 1 : 0;
}
