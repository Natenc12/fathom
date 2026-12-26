import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { listenerFile, speechFolder } from "../main-listen.ts";
import { repositoryRoot } from "./layout.ts";
import { addListener, setUsageDescriptions, speechSources, usageKeys } from "./speech-build.ts";

const electronLikePlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleName</key><string>Electron</string><key>NSMicrophoneUsageDescription</key><string>This app needs access to the microphone</string></dict></plist>
`;

function read(plist: string, key: string): string {
	return execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim();
}

const skip = process.platform === "darwin" ? false : "it needs the Mac's own plutil and Swift compiler";

test("voice input (brief): the app's Info.plist gets the microphone and the speech recognition usage descriptions from the speech helper's own, replacing Electron's generic microphone line", { skip }, (t) => {
	const folder = scratchFolder(t, "speech-plist-");
	const appPlist = path.join(folder, "Info.plist");
	writeFileSync(appPlist, electronLikePlist);
	const { plist } = speechSources(repositoryRoot);

	setUsageDescriptions(appPlist, plist);

	for (const key of usageKeys) {
		const said = read(appPlist, key);
		assert.equal(said, read(plist, key));
		assert.match(said, /never sent/);
	}
	assert.equal(read(appPlist, "CFBundleName"), "Electron");
	assert.notEqual(read(appPlist, "NSMicrophoneUsageDescription"), "This app needs access to the microphone");
});

test("voice input (brief): the speech helper compiles into the app's resources as a program that carries its own usage descriptions", { skip, timeout: 300_000 }, (t) => {
	const resources = path.join(scratchFolder(t, "speech-build-"), "Resources");
	mkdirSync(resources);

	const built = addListener(repositoryRoot, resources);

	assert.equal(built, path.join(resources, speechFolder, listenerFile));
	assert.ok((statSync(built).mode & 0o111) !== 0);
	const embedded = execFileSync("otool", ["-s", "__TEXT", "__info_plist", built], { encoding: "utf8" });
	assert.match(embedded, /Contents of \(__TEXT,__info_plist\) section/);
	assert.ok(execFileSync("strings", ["-a", built], { encoding: "utf8" }).includes("NSSpeechRecognitionUsageDescription"));
});
