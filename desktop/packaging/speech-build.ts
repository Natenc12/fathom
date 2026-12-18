import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { compileArguments, listenerFile, speechFolder } from "../main-listen.ts";

export const usageKeys = ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"] as const;

export function speechSources(checkout: string): { swift: string; plist: string } {
	const folder = path.join(checkout, "desktop", speechFolder);
	return { swift: path.join(folder, "listen.swift"), plist: path.join(folder, "Info.plist") };
}

function plistValue(plist: string, key: string): string {
	return execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim();
}

export function setInfo(plist: string, key: string, value: string): void {
	execFileSync("plutil", ["-replace", key, "-string", value, plist]);
}

export function setUsageDescriptions(appPlist: string, listenerPlist: string): void {
	for (const key of usageKeys) {
		setInfo(appPlist, key, plistValue(listenerPlist, key));
	}
}

export function addListener(checkout: string, resources: string): string {
	const { swift, plist } = speechSources(checkout);
	const out = path.join(resources, speechFolder, listenerFile);
	mkdirSync(path.dirname(out), { recursive: true });
	execFileSync("xcrun", ["swiftc", ...compileArguments(swift, plist, out)], { stdio: "inherit" });
	return out;
}
