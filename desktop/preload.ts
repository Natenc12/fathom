import type { ContextBridge, IpcRenderer, WebUtils } from "electron";
import type {
	AddClassView,
	bridgeName as sharedBridgeName,
	Channels,
	ClassesView,
	ImportProgress,
	ImportView,
	TutorBridge,
} from "./preload-bridge.ts";

declare const require: (name: "electron") => {
	contextBridge: ContextBridge;
	ipcRenderer: IpcRenderer;
	webUtils: WebUtils;
};

const { contextBridge, ipcRenderer, webUtils } = require("electron");

const listClasses: Channels["listClasses"] = "tutor:list-classes";
const addClass: Channels["addClass"] = "tutor:add-class";
const chooseFiles: Channels["chooseFiles"] = "tutor:choose-files";
const importFiles: Channels["importFiles"] = "tutor:import-files";
const importProgress: Channels["importProgress"] = "tutor:import-progress";
const helperStopped: Channels["helperStopped"] = "tutor:helper-stopped";
const bridgeName: typeof sharedBridgeName = "tutor";

const bridge: TutorBridge = {
	listClasses: () => ipcRenderer.invoke(listClasses) as Promise<ClassesView>,
	addClass: (name) => ipcRenderer.invoke(addClass, name) as Promise<AddClassView>,
	droppedPaths: (files) => files.map((file) => webUtils.getPathForFile(file)),
	chooseFiles: () => ipcRenderer.invoke(chooseFiles) as Promise<string[]>,
	importFiles: (className, paths, batch) =>
		ipcRenderer.invoke(importFiles, className, paths, batch) as Promise<ImportView>,
	onImportProgress: (listener) => {
		ipcRenderer.on(importProgress, (_event, progress: ImportProgress) => {
			listener(progress);
		});
	},
	onHelperStopped: (listener) => {
		ipcRenderer.on(helperStopped, (_event, message: unknown) => {
			if (typeof message === "string") {
				listener(message);
			}
		});
	},
};

contextBridge.exposeInMainWorld(bridgeName, bridge);
