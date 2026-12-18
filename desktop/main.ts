import { app, BrowserWindow, dialog, ipcMain, protocol } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
	developmentSetup,
	electronFolders,
	makeDemoFolders,
	packagedSetup,
	preparation,
	prepared,
	Refusal,
	sandboxUserData,
	type Setup,
} from "./install.ts";
import { chosenFiles, Helper, LibraryCalls } from "./main-helper.ts";
import { pageCalls, pageOrigin, scheme, servePage, source } from "./main-page.ts";
import { channels } from "./preload-bridge.ts";

const repositoryRoot = path.dirname(import.meta.dirname);

const sandboxFolder = app.isPackaged ? undefined : sandboxUserData(repositoryRoot);
if (sandboxFolder !== undefined) {
	mkdirSync(sandboxFolder, { recursive: true });
	app.setPath("userData", sandboxFolder);
}

function writePreload(): string {
	const folder = app.getPath("userData");
	mkdirSync(folder, { recursive: true });
	const file = path.join(folder, "preload.js");
	writeFileSync(file, source("preload.ts", true));
	return file;
}

function openWindow(preload: string, setup: Setup): BrowserWindow {
	const window = new BrowserWindow({
		width: 1100,
		height: 760,
		title: setup.title,
		webPreferences: {
			preload,
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});
	if (setup.label !== undefined) {
		window.on("page-title-updated", (event) => {
			event.preventDefault();
		});
	}
	window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	window.webContents.on("will-navigate", (event) => {
		event.preventDefault();
	});
	void window.loadURL(`${pageOrigin}/`);
	return window;
}

function refuse(name: string, message: string): void {
	dialog.showErrorBox(`${name} cannot open`, message);
	app.exit(1);
}

function chosenSetup(): Setup {
	if (!app.isPackaged) {
		return developmentSetup(repositoryRoot, process.env);
	}
	const setup = packagedSetup(process.resourcesPath, process.env, homedir());
	if (setup.demo !== undefined) {
		makeDemoFolders(setup.demo);
		for (const [name, folder] of electronFolders(setup.demo)) {
			app.setPath(name, folder);
		}
		app.setAppLogsPath(setup.demo.logs);
	}
	return setup;
}

protocol.registerSchemesAsPrivileged([
	{ scheme, privileges: { standard: true, secure: true } },
]);

async function start(setup: Setup): Promise<void> {
	protocol.handle(scheme, (request) => servePage(request, setup.label));

	if (setup.demo !== undefined) {
		const problem = await prepared(preparation(setup.helper, setup.demo));
		if (problem !== undefined) {
			refuse(setup.name, problem);
			return;
		}
	}

	const window = openWindow(writePreload(), setup);

	const helper = new Helper(setup.helper, (message) => {
		if (!window.isDestroyed()) {
			window.webContents.send(channels.helperStopped, message);
		}
	});

	const calls = pageCalls(new LibraryCalls(helper, setup.isNewUser), () =>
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

try {
	const setup = chosenSetup();
	app.setName(setup.name);
	void app.whenReady().then(() => start(setup));
} catch (error) {
	if (!(error instanceof Refusal)) {
		throw error;
	}
	refuse(app.getName(), error.message);
}
