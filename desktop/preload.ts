import type { ContextBridge, IpcRenderer } from "electron";
import type {
	AddClassView,
	AskStage,
	AskView,
	CheckView,
	bridgeName as sharedBridgeName,
	Channels,
	ClassesView,
	ConversationsView,
	ConversationView,
	GuideView,
	Heard,
	ImportProgress,
	ImportView,
	LookChoice,
	LookView,
	MapView,
	ReviewAddView,
	ReviewMoreView,
	ReviewOverviewView,
	ReviewResultView,
	ReviewStartView,
	SourceView,
	StatusView,
	ThumbnailsView,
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
const checkAnswer: Channels["checkAnswer"] = "tutor:check-answer";
const guide: Channels["guide"] = "tutor:guide";
const showConversation: Channels["showConversation"] = "tutor:show-conversation";
const openSource: Channels["openSource"] = "tutor:open-source";
const courseMap: Channels["courseMap"] = "tutor:course-map";
const thumbnails: Channels["thumbnails"] = "tutor:thumbnails";
const reviewOverview: Channels["reviewOverview"] = "tutor:review-overview";
const startReview: Channels["startReview"] = "tutor:start-review";
const moreReview: Channels["moreReview"] = "tutor:more-review";
const checkReview: Channels["checkReview"] = "tutor:check-review";
const addReview: Channels["addReview"] = "tutor:add-review";
const helperStopped: Channels["helperStopped"] = "tutor:helper-stopped";
const status: Channels["status"] = "tutor:status";
const command: Channels["command"] = "tutor:command";
const look: Channels["look"] = "tutor:look";
const setLook: Channels["setLook"] = "tutor:set-look";
const startListening: Channels["startListening"] = "tutor:start-listening";
const stopListening: Channels["stopListening"] = "tutor:stop-listening";
const heard: Channels["heard"] = "tutor:heard";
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
	ask: (className, question, conversation, mode) =>
		ipcRenderer.invoke(ask, className, question, conversation, ...(mode === undefined ? [] : [mode])) as Promise<AskView>,
	checkAnswer: (className, conversation, reply, answer) =>
		ipcRenderer.invoke(checkAnswer, className, conversation, reply, answer) as Promise<CheckView>,
	guide: (className, question, move, turns) =>
		ipcRenderer.invoke(guide, className, question, move, turns) as Promise<GuideView>,
	showConversation: (className, conversation) =>
		ipcRenderer.invoke(showConversation, className, conversation) as Promise<ConversationView>,
	openSource: (className, passageId) =>
		ipcRenderer.invoke(openSource, className, passageId) as Promise<SourceView>,
	courseMap: (className) => ipcRenderer.invoke(courseMap, className) as Promise<MapView>,
	thumbnails: (className, file, pages) =>
		ipcRenderer.invoke(thumbnails, className, file, pages) as Promise<ThumbnailsView>,
	reviewOverview: () => ipcRenderer.invoke(reviewOverview) as Promise<ReviewOverviewView>,
	startReview: (className, scope) => ipcRenderer.invoke(startReview, className, scope) as Promise<ReviewStartView>,
	moreReview: (className, scope) => ipcRenderer.invoke(moreReview, className, scope) as Promise<ReviewMoreView>,
	checkReview: (className, question, answer) =>
		ipcRenderer.invoke(checkReview, className, question, answer) as Promise<ReviewResultView>,
	addReview: (className, passageId) => ipcRenderer.invoke(addReview, className, passageId) as Promise<ReviewAddView>,
	onHelperStopped: (listener) => {
		ipcRenderer.on(helperStopped, (_event, message: unknown) => {
			if (typeof message === "string") {
				listener(message);
			}
		});
	},
	startListening: () => ipcRenderer.invoke(startListening) as Promise<void>,
	stopListening: () => ipcRenderer.invoke(stopListening) as Promise<void>,
	onHeard: (listener) => {
		ipcRenderer.on(heard, (_event, what: Heard) => {
			listener(what);
		});
	},
};

contextBridge.exposeInMainWorld(bridgeName, bridge);
