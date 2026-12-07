import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	protocol,
	type IpcMainInvokeEvent,
	type OpenDialogOptions,
} from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { addClassView, classesView, Helper, importStep, importView } from "./main-helper.ts";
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

function handleFromOurPage(
	channel: string,
	handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>,
): void {
	ipcMain.handle(channel, (event, ...args: unknown[]) => {
		if (!fromOurPage(event)) {
			throw new Error("Only the tutor's own page may call the tutor.");
		}
		return handler(event, ...args);
	});
}

function isTextList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((each) => typeof each === "string");
}

async function chosenFiles(event: IpcMainInvokeEvent): Promise<string[]> {
	const options: OpenDialogOptions = { properties: ["openFile", "multiSelections"] };
	const window = BrowserWindow.fromWebContents(event.sender);
	const chosen = await (window === null
		? dialog.showOpenDialog(options)
		: dialog.showOpenDialog(window, options));
	return chosen.canceled ? [] : chosen.filePaths;
}

function openWindow(preload: string): BrowserWindow {
	const window = new BrowserWindow({
		width: 880,
		height: 600,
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

	handleFromOurPage(channels.listClasses, async () =>
		classesView(await helper.request({ op: "list" })),
	);

	handleFromOurPage(channels.addClass, async (_event, name) => {
		if (typeof name !== "string") {
			throw new Error("A new class needs its name as text.");
		}
		const made = helper.request({ op: "add-class", name });
		const listed = helper.request({ op: "list" });
		return addClassView(await made, await listed);
	});

	handleFromOurPage(channels.chooseFiles, chosenFiles);

	handleFromOurPage(channels.importFiles, async (event, className, paths, batch) => {
		if (typeof className !== "string" || !isTextList(paths) || typeof batch !== "number") {
			throw new Error("An import needs a class name, a list of paths and a batch number.");
		}
		const outcome = await helper.request(
			{ op: "import", class: className, files: paths },
			(progress) => {
				const step = importStep(progress);
				if (step !== undefined && !event.sender.isDestroyed()) {
					event.sender.send(channels.importProgress, { ...step, batch });
				}
			},
		);
		return importView(outcome);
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
