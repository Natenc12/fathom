import { app, BrowserWindow, ipcMain, protocol, type IpcMainInvokeEvent } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { classesView, Helper, helperCommand } from "./main-helper.ts";
import { channels } from "./preload-bridge.ts";

const desktopFolder = import.meta.dirname;
const repositoryRoot = path.dirname(desktopFolder);
const scheme = "tutor";
const pageHost = "app";
const pageOrigin = `${scheme}://${pageHost}`;

const pageFiles: Record<string, { file: string; type: string; typescript: boolean }> = {
	"/": { file: "renderer/index.html", type: "text/html", typescript: false },
	"/page.ts": { file: "renderer/page.ts", type: "text/javascript", typescript: true },
};

function source(file: string, typescript: boolean): string {
	const text = readFileSync(path.join(desktopFolder, file), "utf8");
	return typescript ? stripTypeScriptTypes(text) : text;
}

function isOurPage(address: string): boolean {
	const url = new URL(address);
	return url.protocol === `${scheme}:` && url.host === pageHost;
}

function servePage(request: Request): Response {
	const url = new URL(request.url);
	const page = isOurPage(request.url) ? pageFiles[url.pathname] : undefined;
	if (page === undefined) {
		return new Response("Not found", { status: 404 });
	}
	return new Response(source(page.file, page.typescript), {
		headers: { "content-type": `${page.type}; charset=utf-8` },
	});
}

function writePreload(): string {
	const folder = app.getPath("userData");
	mkdirSync(folder, { recursive: true });
	const file = path.join(folder, "preload.js");
	writeFileSync(file, source("preload.ts", true));
	return file;
}

function fromOurPage(event: IpcMainInvokeEvent): boolean {
	const url = event.senderFrame?.url;
	return url !== undefined && isOurPage(url);
}

function openWindow(preload: string): BrowserWindow {
	const window = new BrowserWindow({
		width: 640,
		height: 480,
		title: "Grounded Class Tutor",
		webPreferences: {
			preload,
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});
	window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	window.webContents.on("will-navigate", (event) => {
		event.preventDefault();
	});
	void window.loadURL(`${pageOrigin}/`);
	return window;
}

protocol.registerSchemesAsPrivileged([
	{ scheme, privileges: { standard: true, secure: true } },
]);

app.setName("Grounded Class Tutor");

function start(): void {
	protocol.handle(scheme, servePage);

	const window = openWindow(writePreload());

	const helper = new Helper(
		helperCommand({
			packaged: app.isPackaged,
			resources: process.resourcesPath,
			repositoryRoot,
			home: homedir(),
		}),
		(message) => {
			if (!window.isDestroyed()) {
				window.webContents.send(channels.helperStopped, message);
			}
		},
	);

	ipcMain.handle(channels.listClasses, async (event) => {
		if (!fromOurPage(event)) {
			throw new Error("Only the tutor's own page may ask for the classes.");
		}
		return classesView(await helper.request({ op: "list" }));
	});

	let helperEnded = false;

	app.on("before-quit", (event) => {
		if (helperEnded) {
			return;
		}
		event.preventDefault();
		void helper.stop().then(() => {
			helperEnded = true;
			app.quit();
		});
	});

	app.on("window-all-closed", () => {
		app.quit();
	});
}

void app.whenReady().then(start);
