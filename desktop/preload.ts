import type { ContextBridge, IpcRenderer } from "electron";
import type {
	bridgeName as sharedBridgeName,
	Channels,
	ClassesView,
	TutorBridge,
} from "./preload-bridge.ts";

declare const require: (name: "electron") => {
	contextBridge: ContextBridge;
	ipcRenderer: IpcRenderer;
};

const { contextBridge, ipcRenderer } = require("electron");

const listClasses: Channels["listClasses"] = "tutor:list-classes";
const helperStopped: Channels["helperStopped"] = "tutor:helper-stopped";
const bridgeName: typeof sharedBridgeName = "tutor";

const bridge: TutorBridge = {
	listClasses: () => ipcRenderer.invoke(listClasses) as Promise<ClassesView>,
	onHelperStopped: (listener) => {
		ipcRenderer.on(helperStopped, (_event, message: unknown) => {
			if (typeof message === "string") {
				listener(message);
			}
		});
	},
};

contextBridge.exposeInMainWorld(bridgeName, bridge);
