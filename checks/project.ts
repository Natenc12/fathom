import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export const settingsFile = ".board/project.json";

const settingNames = [
	"ruleFiles",
	"proseFiles",
	"privateFiles",
	"reviewerNotes",
] as const;

type SettingName = (typeof settingNames)[number];

export type ProjectSettings = Record<SettingName, string[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSettingName(name: string): name is SettingName {
	return settingNames.some((known) => known === name);
}

function listOfText(value: unknown, name: SettingName): string[] {
	if (!Array.isArray(value)) {
		throw new TypeError(`${settingsFile}: \`${name}\` must be a list.`);
	}
	const items: unknown[] = value;
	return items.map((item) => {
		if (typeof item !== "string" || item === "") {
			throw new TypeError(
				`${settingsFile}: every entry of \`${name}\` must be text.`,
			);
		}
		return item;
	});
}

export function parseSettings(value: unknown): ProjectSettings {
	if (!isRecord(value)) {
		throw new TypeError(`${settingsFile} must hold one object.`);
	}
	const unknownNames = Object.keys(value).filter((name) => !isSettingName(name));
	if (unknownNames.length > 0) {
		throw new TypeError(
			`${settingsFile} holds settings nothing reads: ${unknownNames.join(", ")}.`,
		);
	}
	const settings: ProjectSettings = {
		ruleFiles: listOfText(value["ruleFiles"], "ruleFiles"),
		proseFiles: listOfText(value["proseFiles"], "proseFiles"),
		privateFiles: listOfText(value["privateFiles"], "privateFiles"),
		reviewerNotes: listOfText(value["reviewerNotes"], "reviewerNotes"),
	};
	if (settings.ruleFiles.length === 0) {
		throw new TypeError(
			`${settingsFile}: \`ruleFiles\` must name at least one file, or nothing rules on a change.`,
		);
	}
	const unplain = settings.ruleFiles.filter(
		(file) =>
			file !== path.posix.normalize(file) ||
			file.startsWith("/") ||
			file.startsWith("../") ||
			file.endsWith("/"),
	);
	if (unplain.length > 0) {
		throw new TypeError(
			`${settingsFile}: each of \`ruleFiles\` must be a file's plain path from the repository root, or the gate cannot tell when it changes: ${unplain.join(", ")}.`,
		);
	}
	return settings;
}

export function checkRuleFiles(repositoryRoot: string, settings: ProjectSettings): ProjectSettings {
	const missing = settings.ruleFiles.filter((file) => {
		try {
			return !statSync(path.join(repositoryRoot, file)).isFile();
		} catch {
			return true;
		}
	});
	if (missing.length > 0) {
		throw new TypeError(
			`${settingsFile}: each of \`ruleFiles\` must be a file in the repository: ${missing.join(", ")}.`,
		);
	}
	return settings;
}

export function readSettings(repositoryRoot: string): ProjectSettings {
	const text = readFileSync(path.join(repositoryRoot, settingsFile), "utf8");
	const value: unknown = JSON.parse(text);
	return checkRuleFiles(repositoryRoot, parseSettings(value));
}
