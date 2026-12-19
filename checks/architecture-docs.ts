import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const codeFolders = ["src", "desktop", "tests", "checks", "tools", "scripts", "eval"];

const codeFile = new RegExp(
	`(?<![\\w./-])((?:${codeFolders.join("|")})/[\\w./-]+\\.(?:py|ts|tsx|swift|plist|html|css|js|json|jsonl|sh))(?![\\w/-])`,
	"g",
);

const grounderPage = "design/components/grounder.md";

export interface MissingFile {
	document: string;
	file: string;
}

export interface CodeFileCheck {
	checked: number;
	missing: MissingFile[];
}

function markdownFiles(folder: string): string[] {
	return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(folder, entry.name);
		if (entry.isDirectory()) {
			return entry.name === "history" ? [] : markdownFiles(full);
		}
		return entry.name.endsWith(".md") ? [full] : [];
	});
}

export function namedCodeFiles(text: string): string[] {
	return [...text.matchAll(codeFile)].map((match) => match[1] ?? "");
}

export function missingCodeFiles(repositoryRoot: string): CodeFileCheck {
	const documents = [
		...markdownFiles(path.join(repositoryRoot, "docs/architecture")),
		path.join(repositoryRoot, grounderPage),
	];
	const missing: MissingFile[] = [];
	const checkedFiles = new Set<string>();
	for (const document of documents) {
		for (const file of namedCodeFiles(readFileSync(document, "utf8"))) {
			checkedFiles.add(file);
			if (!existsSync(path.join(repositoryRoot, file))) {
				missing.push({
					document: path.relative(repositoryRoot, document).split(path.sep).join("/"),
					file,
				});
			}
		}
	}
	return { checked: checkedFiles.size, missing };
}
