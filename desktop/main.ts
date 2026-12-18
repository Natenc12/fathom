import { app, BrowserWindow, dialog, ipcMain, protocol } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chosenFiles, Helper, LibraryCalls } from "./main-helper.ts";
import { pageCalls, pageOrigin, scheme, servePage, source } from "./main-page.ts";
import { channels } from "./preload-bridge.ts";

const repositoryRoot = path.dirname(import.meta.dirname);

function writePreload(): string {
	const folder = app.getPath("userData");
	mkdirSync(folder, { recursive: true });
	const file = path.join(folder, "preload.js");
	writeFileSync(file, source("preload.ts", true));
	return file;
}

function openWindow(preload: string): BrowserWindow {
	const window = new BrowserWindow({
		width: 1100,
		height: 760,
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
		{
			command: "uv",
			args: ["run", "--project", repositoryRoot, "python", "-m", "gct.library.helper"],
			cwd: repositoryRoot,
		},
		(message) => {
			if (!window.isDestroyed()) {
				window.webContents.send(channels.helperStopped, message);
			}
		},
	);

	const calls = pageCalls(new LibraryCalls(helper), () =>
		chosenFiles((options) => dialog.showOpenDialog(window, options)),
	);
	for (const [channel, call] of Object.entries(calls)) {
		ipcMain.handle(channel, call);
	}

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
