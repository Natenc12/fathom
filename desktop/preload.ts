import type { ContextBridge, IpcRenderer } from "electron";
import type {
	AddClassView,
	AskStage,
	AskView,
	bridgeName as sharedBridgeName,
	Channels,
	ClassesView,
	ConversationsView,
	ConversationView,
	GuideView,
	ImportProgress,
	ImportView,
	LookChoice,
	LookView,
	SourceView,
	StatusView,
	TutorBridge,
} from "./preload-bridge.ts";

declare const require: (name: "electron") => {
	contextBridge: ContextBridge;
	ipcRenderer: IpcRenderer;
};

const { contextBridge, ipcRenderer } = require("electron");

const listClasses: Channels["listClasses"] = "tutor:list-classes";
const addClass: Channels["addClass"] = "tutor:add-class";
const chooseFiles: Channels["chooseFiles"] = "tutor:choose-files";
const importFiles: Channels["importFiles"] = "tutor:import-files";
const importProgress: Channels["importProgress"] = "tutor:import-progress";
const askStage: Channels["askStage"] = "tutor:ask-stage";
const listConversations: Channels["listConversations"] = "tutor:list-conversations";
const ask: Channels["ask"] = "tutor:ask";
const guide: Channels["guide"] = "tutor:guide";
const showConversation: Channels["showConversation"] = "tutor:show-conversation";
const openSource: Channels["openSource"] = "tutor:open-source";
const helperStopped: Channels["helperStopped"] = "tutor:helper-stopped";
const status: Channels["status"] = "tutor:status";
const command: Channels["command"] = "tutor:command";
const look: Channels["look"] = "tutor:look";
const setLook: Channels["setLook"] = "tutor:set-look";
const bridgeName: typeof sharedBridgeName = "tutor";

const bridge: TutorBridge = {
	status: () => ipcRenderer.invoke(status) as Promise<StatusView>,
	onCommand: (listener) => {
		ipcRenderer.on(command, (_event, name: unknown) => {
			if (typeof name === "string") {
				listener(name);
			}
		});
	},
	look: () => ipcRenderer.invoke(look) as Promise<LookView>,
	setLook: (choice: LookChoice) => ipcRenderer.invoke(setLook, choice) as Promise<LookView>,
	listClasses: () => ipcRenderer.invoke(listClasses) as Promise<ClassesView>,
	addClass: (name) => ipcRenderer.invoke(addClass, name) as Promise<AddClassView>,
	chooseFiles: () => ipcRenderer.invoke(chooseFiles) as Promise<string[]>,
	importFiles: (className, paths, batch) =>
		ipcRenderer.invoke(importFiles, className, paths, batch) as Promise<ImportView>,
	onImportProgress: (listener) => {
		ipcRenderer.on(importProgress, (_event, progress: ImportProgress) => {
			listener(progress);
		});
	},
	onAskStage: (listener) => {
		ipcRenderer.on(askStage, (_event, stage: AskStage) => {
			listener(stage);
		});
	},
	listConversations: (className) =>
		ipcRenderer.invoke(listConversations, className) as Promise<ConversationsView>,
	ask: (className, question, conversation) =>
		ipcRenderer.invoke(ask, className, question, conversation) as Promise<AskView>,
	guide: (className, question, style, move, turns) =>
		ipcRenderer.invoke(guide, className, question, style, move, turns) as Promise<GuideView>,
	showConversation: (className, conversation) =>
		ipcRenderer.invoke(showConversation, className, conversation) as Promise<ConversationView>,
	openSource: (className, passageId) =>
		ipcRenderer.invoke(openSource, className, passageId) as Promise<SourceView>,
	onHelperStopped: (listener) => {
		ipcRenderer.on(helperStopped, (_event, message: unknown) => {
			if (typeof message === "string") {
				listener(message);
			}
		});
	},
};

contextBridge.exposeInMainWorld(bridgeName, bridge);
