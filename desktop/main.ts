import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, screen, shell } from "electron";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { developmentSetup, packagedSetup, Refusal, sandboxUserData, type Setup } from "./install.ts";
import { keepingImportsIn } from "./kept-import.ts";
import { keepingIn } from "./kept-question.ts";
import { removeLeftOver, removeLeftOverLater } from "./left-over.ts";
import { usedBeforeIn } from "./library-before.ts";
import { restartAfterCrash } from "./main-crash.ts";
import { chosenFiles, Helper, LibraryCalls, stopOnceWindowsClose } from "./main-helper.ts";
import { Listening, listenerCommand } from "./main-listen.ts";
import { ClaudeSignIn } from "./main-sign-in.ts";
import { type Appearance, pageCalls, pageOrigin, scheme, servePage, source } from "./main-page.ts";
import { menuTemplate, contextTemplate, type MenuSetup } from "./menu.ts";
import { howToRemove, showButton, whatIsSent } from "./privacy.ts";
import { onlyCopy, openOnceReady } from "./opening.ts";
import { channels } from "./preload-bridge.ts";
import { keepFile, preloadFile } from "./saved-files.ts";
import { limitLookups, openLimited } from "./window-limits.ts";
import { fallback, readFrame, readLook, readState, savedAfterStill, smallest, writeFrame, writeLook, writeState, type WindowState } from "./window-state.ts";

const repositoryRoot = path.dirname(import.meta.dirname);

const sandboxFolder = app.isPackaged ? undefined : sandboxUserData(repositoryRoot);
if (sandboxFolder !== undefined) {
	mkdirSync(sandboxFolder, { recursive: true });
	app.setPath("userData", sandboxFolder);
}

function writePreload(): string {
	const file = preloadFile(app.getPath("userData"));
	keepFile(file, source("preload.ts", true));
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
	frame: () => readFrame(app.getPath("userData")),
	setFrame: (frame) => {
		writeFrame(app.getPath("userData"), frame);
	},
};

type Told = Pick<MenuSetup, "showLibrary" | "tellWhatIsSent" | "tellHowToRemove">;

function openWindow(preload: string, setup: Setup, told: Told): BrowserWindow {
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
				undoElsewhere: () => {
					if (process.platform === "darwin") {
						Menu.sendActionToFirstResponder("undo:");
					}
				},
				...told,
			}),
		),
	);
	void openLimited(window.webContents, `${pageOrigin}/`);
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
	return packagedSetup(process.resourcesPath, process.env, homedir());
}

if (app.isPackaged) {
	for (const debugging of ["remote-debugging-port", "remote-debugging-pipe"]) {
		app.commandLine.removeSwitch(debugging);
	}
}

protocol.registerSchemesAsPrivileged([
	{ scheme, privileges: { standard: true, secure: true } },
]);

function start(setup: Setup): BrowserWindow {
	protocol.handle(scheme, (request) => servePage(request));

	nativeTheme.themeSource = readLook(app.getPath("userData")) ?? "system";
	const window = openWindow(writePreload(), setup, {
		showLibrary: () => {
			void libraryCalls.showLibrary(
				(file) => {
					shell.showItemInFolder(file);
				},
				(message) => {
					void dialog.showMessageBox(window, { message });
				},
			);
		},
		tellWhatIsSent: () => {
			if (!window.isDestroyed()) {
				void dialog.showMessageBox(window, whatIsSent());
			}
		},
		tellHowToRemove: () => {
			void tellHowToRemove();
		},
	});
	const tellHowToRemove = async (): Promise<void> => {
		const folder = app.getPath("userData");
		const library = await libraryCalls.libraryFile();
		if (window.isDestroyed()) {
			return;
		}
		const { response } = await dialog.showMessageBox(window, howToRemove(folder, library));
		if (response === showButton) {
			shell.showItemInFolder(folder);
		}
	};

	const helper = new Helper(setup.helper, (message) => {
		if (!window.isDestroyed()) {
			window.webContents.send(channels.helperStopped, message);
		}
	});

	const library = setup.helper.env["GCT_LIBRARY"]?.trim() ?? "";
	const libraryCalls = new LibraryCalls(helper, setup.isNewUser, usedBeforeIn(app.getPath("userData"), library));
	const listening = new Listening(
		() => Promise.resolve(listenerCommand(setup.listener())),
		(heard) => {
			if (!window.isDestroyed()) {
				window.webContents.send(channels.heard, heard);
			}
		},
	);
	const crashed = restartAfterCrash(app, { arguments: process.argv.slice(1), at: Date.now() }, (question) => dialog.showMessageBox(question));
	window.webContents.on("render-process-gone", (_event, { reason }) => {
		void crashed(reason);
	});
	const signIn = new ClaudeSignIn(setup.signIn);
	removeLeftOver(app.getPath("userData"));
	const imports = keepingImportsIn(app.getPath("userData"), library);
	const questions = keepingIn(app.getPath("userData"), library);
	const calls = pageCalls(libraryCalls, () =>
		chosenFiles((options) => dialog.showOpenDialog(window, options)),
		appearance,
		listening,
		signIn,
		questions,
		imports,
	);
	for (const [channel, call] of Object.entries(calls)) {
		ipcMain.handle(channel, call);
	}
	void libraryCalls.doQuietWork();
	const dropSecondLook = removeLeftOverLater(app.getPath("userData"));

	stopOnceWindowsClose(app, () => {
		dropSecondLook();
		questions.saveDrafts();
		imports.closing();
		return Promise.all([helper.stop(), listening.stop(), signIn.stop()]);
	});

	app.on("window-all-closed", () => {
		app.quit();
	});
	return window;
}

try {
	const setup = chosenSetup();
	app.setName(setup.name);
	limitLookups(app);
	const refused = (message: string): void => {
		refuse(setup.name, message);
	};
	onlyCopy(app, app.getPath("userData"), () => openOnceReady(app.whenReady(), () => start(setup), refused), refused);
} catch (error) {
	if (!(error instanceof Refusal)) {
		throw error;
	}
	refuse(app.getName(), error.message);
}
