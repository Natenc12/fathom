import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, screen } from "electron";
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
import { Listening, listenerCommand } from "./main-listen.ts";
import { type Appearance, pageCalls, pageOrigin, scheme, servePage, source } from "./main-page.ts";
import { menuTemplate, contextTemplate } from "./menu.ts";
import { channels } from "./preload-bridge.ts";
import { fallback, readLook, readState, savedAfterStill, smallest, writeLook, writeState, type WindowState } from "./window-state.ts";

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

const canvas = { light: "#f7f7f5", dark: "#1a1a19" } as const;

function canvasColour(): string {
	return nativeTheme.shouldUseDarkColors ? canvas.dark : canvas.light;
}

const appearance: Appearance = {
	look: () => ({ choice: nativeTheme.themeSource, shown: nativeTheme.shouldUseDarkColors ? "dark" : "light" }),
	set: (choice) => {
		nativeTheme.themeSource = choice;
		writeLook(app.getPath("userData"), choice === "system" ? undefined : choice);
		return appearance.look();
	},
};

function openWindow(preload: string, setup: Setup): BrowserWindow {
	const folder = app.getPath("userData");
	const remembered = readState(
		folder,
		screen.getAllDisplays().map((each) => each.workArea),
	);
	const bounds = remembered?.bounds;
	const window = new BrowserWindow({
		width: bounds?.width ?? fallback.width,
		height: bounds?.height ?? fallback.height,
		...(bounds === undefined ? {} : { x: bounds.x, y: bounds.y }),
		minWidth: smallest.width,
		minHeight: smallest.height,
		show: false,
		backgroundColor: canvasColour(),
		titleBarStyle: "hidden",
		trafficLightPosition: { x: 16, y: 18 },
		title: setup.title,
		webPreferences: {
			preload,
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});
	if (remembered?.maximized === true) {
		window.maximize();
	}
	if (remembered?.fullScreen === true) {
		window.setFullScreen(true);
	}
	window.once("ready-to-show", () => {
		window.show();
	});
	nativeTheme.on("updated", () => {
		if (!window.isDestroyed()) {
			window.setBackgroundColor(canvasColour());
		}
	});
	const remember = savedAfterStill(() => {
		if (window.isDestroyed()) {
			return;
		}
		const state: WindowState = {
			bounds: window.getNormalBounds(),
			maximized: window.isMaximized(),
			fullScreen: window.isFullScreen(),
		};
		writeState(folder, state);
	});
	window.on("resize", remember.changed);
	window.on("move", remember.changed);
	window.on("maximize", remember.changed);
	window.on("unmaximize", remember.changed);
	window.on("enter-full-screen", remember.changed);
	window.on("leave-full-screen", remember.changed);
	window.on("close", remember.now);
	window.webContents.on("context-menu", (_event, params) => {
		const items = contextTemplate(params);
		if (items.length > 0) {
			Menu.buildFromTemplate(items).popup({ window });
		}
	});
	Menu.setApplicationMenu(
		Menu.buildFromTemplate(
			menuTemplate({
				name: setup.name,
				isPackaged: app.isPackaged,
				send: (command) => {
					if (!window.isDestroyed()) {
						window.webContents.send(channels.command, command);
					}
				},
			}),
		),
	);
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

	nativeTheme.themeSource = readLook(app.getPath("userData")) ?? "system";
	const window = openWindow(writePreload(), setup);

	const helper = new Helper(setup.helper, (message) => {
		if (!window.isDestroyed()) {
			window.webContents.send(channels.helperStopped, message);
		}
	});

	const libraryCalls = new LibraryCalls(helper, setup.isNewUser);
	const listening = new Listening(
		() => listenerCommand(setup.listener(app.getPath("userData"))),
		(heard) => {
			if (!window.isDestroyed()) {
				window.webContents.send(channels.heard, heard);
			}
		},
	);
	const calls = pageCalls(libraryCalls, () =>
		chosenFiles((options) => dialog.showOpenDialog(window, options)),
		appearance,
		listening,
	);
	for (const [channel, call] of Object.entries(calls)) {
		ipcMain.handle(channel, call);
	}
	void libraryCalls.fillPictures();

	let helperEnded = false;

	app.on("before-quit", (event) => {
		if (helperEnded) {
			return;
		}
		event.preventDefault();
		void Promise.all([helper.stop(), listening.stop()]).then(() => {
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
