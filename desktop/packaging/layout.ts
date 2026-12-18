import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { appNames, type Edition } from "../install.ts";

export const repositoryRoot = path.resolve(import.meta.dirname, "..", "..");

export const bundleIds: Record<Edition, string> = {
	app: "com.natenc12.grounded-class-tutor",
	demo: "com.natenc12.grounded-class-tutor.demo",
};

export const appConfig = ["package.json", "edition.json"] as const;

export function builtApp(checkout: string, edition: Edition): string {
	return path.join(checkout, "dist", `${appNames[edition]}.app`);
}

export function trackedFiles(checkout: string, folder: string): string[] {
	return execFileSync("git", ["ls-files", "-z", "--", folder], { cwd: checkout, encoding: "utf8" })
		.split("\0")
		.filter((file) => file !== "")
		.map((file) => path.posix.relative(folder, file))
		.filter((file) => existsSync(path.join(checkout, folder, file)));
}

export function isRuntimeWindowFile(file: string): boolean {
	const parts = file.split("/");
	return !/\.(test|spec)\.ts$/.test(file) && parts[0] !== "packaging" && !parts.includes("fixtures");
}

export function windowCode(checkout: string): string[] {
	return trackedFiles(checkout, "desktop").filter(isRuntimeWindowFile).sort();
}

export function runTests(
	checkout: string,
	testFile: string,
	settings: Record<string, string>,
	output: "inherit" | "ignore" = "inherit",
): number | null {
	const shell = Object.entries(process.env).filter(([name]) => name !== "NODE_TEST_CONTEXT");
	const run = spawnSync(process.execPath, [path.join(checkout, "checks", "run-tests.ts"), testFile], {
		cwd: checkout,
		stdio: output,
		env: { ...Object.fromEntries(shell), ...settings },
	});
	return run.status;
}

export function editionFromArguments(args: readonly string[]): Edition | undefined {
	if (args.length === 0) {
		return "app";
	}
	return args.length === 1 && args[0] === "--demo" ? "demo" : undefined;
}

export function putInPlace(staged: string, final: string): void {
	const previous = `${staged}.previous`;
	rmSync(previous, { recursive: true, force: true });
	const hadOne = existsSync(final);
	if (hadOne) {
		renameSync(final, previous);
	}
	try {
		renameSync(staged, final);
	} catch (error) {
		if (hadOne) {
			renameSync(previous, final);
		}
		throw error;
	}
	rmSync(previous, { recursive: true, force: true });
}
