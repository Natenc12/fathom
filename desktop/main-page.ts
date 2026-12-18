import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import type { LibraryCalls } from "./main-helper.ts";
import { channels, type ImportProgress } from "./preload-bridge.ts";

const desktopFolder = import.meta.dirname;

export const scheme = "tutor";
const pageHost = "app";
export const pageOrigin = `${scheme}://${pageHost}`;
export const notOurPage = "Only the tutor's own page may call the tutor.";

const pageFiles: Record<string, { file: string; type: string; typescript: boolean }> = {
	"/": { file: "renderer/index.html", type: "text/html", typescript: false },
	"/page.ts": { file: "renderer/page.ts", type: "text/javascript", typescript: true },
	"/mount.ts": { file: "renderer/mount.ts", type: "text/javascript", typescript: true },
	"/workspace.ts": { file: "renderer/workspace.ts", type: "text/javascript", typescript: true },
};

export function source(file: string, typescript: boolean): string {
	const text = readFileSync(path.join(desktopFolder, file), "utf8");
	return typescript ? stripTypeScriptTypes(text) : text;
}

function isOurPage(address: string): boolean {
	const url = new URL(address);
	return url.protocol === `${scheme}:` && url.host === pageHost;
}

export function servePage(request: Request): Response {
	const url = new URL(request.url);
	const page = isOurPage(request.url) ? pageFiles[url.pathname] : undefined;
	if (page === undefined) {
		return new Response("Not found", { status: 404 });
	}
	return new Response(source(page.file, page.typescript), {
		headers: { "content-type": `${page.type}; charset=utf-8` },
	});
}

export interface PageEvent {
	readonly senderFrame: { readonly url: string } | null;
	readonly sender: {
		isDestroyed: () => boolean;
		send: (channel: string, progress: ImportProgress) => void;
	};
}

export type PageCall = (event: PageEvent, ...args: unknown[]) => Promise<unknown>;

type Library = Pick<
	LibraryCalls,
	| "listClasses"
	| "addClass"
	| "importFiles"
	| "listConversations"
	| "ask"
	| "showConversation"
	| "openSource"
>;

function fromOurPage(event: PageEvent): boolean {
	const url = event.senderFrame?.url;
	return url !== undefined && isOurPage(url);
}

function isText(value: unknown): value is string {
	return typeof value === "string";
}

function isTextList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isText);
}

function isConversation(value: unknown): value is number {
	return Number.isInteger(value);
}

function refused(reason: string): Promise<never> {
	return Promise.reject(new Error(reason));
}

function guarded(call: PageCall): PageCall {
	return (event, ...args) => (fromOurPage(event) ? call(event, ...args) : refused(notOurPage));
}

export function pageCalls(library: Library, chooseFiles: () => Promise<string[]>): Record<string, PageCall> {
	const calls: Record<string, PageCall> = {
		[channels.listClasses]: () => library.listClasses(),
		[channels.addClass]: (_event, name) =>
			isText(name) ? library.addClass(name) : refused("A new class needs its name as text."),
		[channels.chooseFiles]: () => chooseFiles(),
		[channels.importFiles]: (event, className, paths, batch) => {
			if (!isText(className) || !isTextList(paths) || typeof batch !== "number") {
				return refused("An import needs a class name, a list of paths and a batch number.");
			}
			return library.importFiles(className, paths, (step) => {
				if (!event.sender.isDestroyed()) {
					event.sender.send(channels.importProgress, { ...step, batch });
				}
			});
		},
		[channels.listConversations]: (_event, className) =>
			isText(className)
				? library.listConversations(className)
				: refused("Listing conversations needs a class name."),
		[channels.ask]: (_event, className, question, conversation) =>
			isText(className) && isText(question) && (conversation === null || isConversation(conversation))
				? library.ask(className, question, conversation)
				: refused("A question needs a class name, the question, and a conversation number or null."),
		[channels.showConversation]: (_event, className, conversation) =>
			isText(className) && isConversation(conversation)
				? library.showConversation(className, conversation)
				: refused("Showing a conversation needs a class name and its number."),
		[channels.openSource]: (_event, className, passageId) =>
			isText(className) && isText(passageId)
				? library.openSource(className, passageId)
				: refused("Opening a source needs a class name and a passage ID."),
	};
	return Object.fromEntries(Object.entries(calls).map(([channel, call]) => [channel, guarded(call)]));
}
