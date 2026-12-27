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
	QuestionsView,
	PagesView,
	ConversationView,
	Frame,
	GuideView,
	Heard,
	DoneView,
	ImportProgress,
	ImportView,
	KeptDrafts,
	KeptQuestions,
	LeftImport,
	LookChoice,
	LookView,
	MapView,
	ReviewAddView,
	ReviewMoreView,
	ReviewOverviewView,
	ReviewResultView,
	ReviewStartView,
	MovedView,
	PageView,
	PictureView,
	RenamedView,
	SaveAnswerView,
	SignInEnd,
	SourceView,
	StatusView,
	ThumbnailsView,
	TutorBridge,
} from "./preload-bridge.ts";

declare const require: (name: "electron") => {
	contextBridge: ContextBridge;
	ipcRenderer: IpcRenderer;
	webUtils: { getPathForFile: (file: unknown) => string };
};

const { contextBridge, ipcRenderer, webUtils } = require("electron");

const listClasses: Channels["listClasses"] = "tutor:list-classes";
const addClass: Channels["addClass"] = "tutor:add-class";
const chooseFiles: Channels["chooseFiles"] = "tutor:choose-files";
const importFiles: Channels["importFiles"] = "tutor:import-files";
const leftImport: Channels["leftImport"] = "tutor:left-import";
const noteWaiting: Channels["noteWaiting"] = "tutor:note-waiting";
const noteRefused: Channels["noteRefused"] = "tutor:note-refused";
const importProgress: Channels["importProgress"] = "tutor:import-progress";
const importTold: Channels["importTold"] = "tutor:import-told";
const askStage: Channels["askStage"] = "tutor:ask-stage";
const stopImport: Channels["stopImport"] = "tutor:stop-import";
const renameClass: Channels["renameClass"] = "tutor:rename-class";
const deleteClass: Channels["deleteClass"] = "tutor:delete-class";
const deleteFile: Channels["deleteFile"] = "tutor:delete-file";
const renameFile: Channels["renameFile"] = "tutor:rename-file";
const readPage: Channels["readPage"] = "tutor:read-page";
const renameConversation: Channels["renameConversation"] = "tutor:rename-conversation";
const deleteConversation: Channels["deleteConversation"] = "tutor:delete-conversation";
const moveConversation: Channels["moveConversation"] = "tutor:move-conversation";
const listConversations: Channels["listConversations"] = "tutor:list-conversations";
const askedQuestions: Channels["askedQuestions"] = "tutor:asked-questions";
const findPages: Channels["findPages"] = "tutor:find-pages";
const ask: Channels["ask"] = "tutor:ask";
const saveAnswer: Channels["saveAnswer"] = "tutor:save-answer";
const stopAsk: Channels["stopAsk"] = "tutor:stop-ask";
const keepQuestion: Channels["keepQuestion"] = "tutor:keep-question";
const keptQuestion: Channels["keptQuestion"] = "tutor:kept-question";
const keepDrafts: Channels["keepDrafts"] = "tutor:keep-drafts";
const keptDrafts: Channels["keptDrafts"] = "tutor:kept-drafts";
const heldWords: Channels["heldWords"] = "tutor:held-words";
const checkAnswer: Channels["checkAnswer"] = "tutor:check-answer";
const guide: Channels["guide"] = "tutor:guide";
const showConversation: Channels["showConversation"] = "tutor:show-conversation";
const openSource: Channels["openSource"] = "tutor:open-source";
const pagePicture: Channels["pagePicture"] = "tutor:page-picture";
const openInPreview: Channels["openInPreview"] = "tutor:open-in-preview";
const courseMap: Channels["courseMap"] = "tutor:course-map";
const thumbnails: Channels["thumbnails"] = "tutor:thumbnails";
const reviewOverview: Channels["reviewOverview"] = "tutor:review-overview";
const startReview: Channels["startReview"] = "tutor:start-review";
const moreReview: Channels["moreReview"] = "tutor:more-review";
const checkReview: Channels["checkReview"] = "tutor:check-review";
const stopReview: Channels["stopReview"] = "tutor:stop-review";
const stopCheckAnswer: Channels["stopCheckAnswer"] = "tutor:stop-check-answer";
const stopAddReview: Channels["stopAddReview"] = "tutor:stop-add-review";
const addReview: Channels["addReview"] = "tutor:add-review";
const helperStopped: Channels["helperStopped"] = "tutor:helper-stopped";
const status: Channels["status"] = "tutor:status";
const signIn: Channels["signIn"] = "tutor:sign-in";
const signInAgain: Channels["signInAgain"] = "tutor:sign-in-again";
const cancelSignIn: Channels["cancelSignIn"] = "tutor:cancel-sign-in";
const command: Channels["command"] = "tutor:command";
const look: Channels["look"] = "tutor:look";
const setLook: Channels["setLook"] = "tutor:set-look";
const frame: Channels["frame"] = "tutor:frame";
const setFrame: Channels["setFrame"] = "tutor:set-frame";
const startListening: Channels["startListening"] = "tutor:start-listening";
const stopListening: Channels["stopListening"] = "tutor:stop-listening";
const heard: Channels["heard"] = "tutor:heard";
const bridgeName: typeof sharedBridgeName = "tutor";

const everyStepTold = new Map<number, () => void>();
ipcRenderer.on(importTold, (_event, batch: number) => {
	everyStepTold.get(batch)?.();
	everyStepTold.delete(batch);
});

const bridge: TutorBridge = {
	status: () => ipcRenderer.invoke(status) as Promise<StatusView>,
	signIn: () => ipcRenderer.invoke(signIn) as Promise<SignInEnd>,
	signInAgain: () => ipcRenderer.invoke(signInAgain) as Promise<void>,
	cancelSignIn: () => ipcRenderer.invoke(cancelSignIn) as Promise<void>,
	onCommand: (listener) => {
		ipcRenderer.on(command, (_event, name: unknown) => {
			if (typeof name === "string") {
				listener(name);
			}
		});
	},
	look: () => ipcRenderer.invoke(look) as Promise<LookView>,
	setLook: (choice: LookChoice) => ipcRenderer.invoke(setLook, choice) as Promise<LookView>,
	frame: () => ipcRenderer.invoke(frame) as Promise<Frame>,
	setFrame: (chosen) => ipcRenderer.invoke(setFrame, chosen) as Promise<void>,
	listClasses: () => ipcRenderer.invoke(listClasses) as Promise<ClassesView>,
	addClass: (name) => ipcRenderer.invoke(addClass, name) as Promise<AddClassView>,
	chooseFiles: () => ipcRenderer.invoke(chooseFiles) as Promise<string[]>,
	importFiles: async (className, paths, batch) => {
		const told = new Promise<void>((resolve) => {
			everyStepTold.set(batch, resolve);
		});
		const view = (await ipcRenderer.invoke(importFiles, className, paths, batch)) as ImportView;
		await told;
		return view;
	},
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
	pathsOfDropped: (files) => files.map((file) => webUtils.getPathForFile(file)).filter((found) => found !== ""),
	stopImport: () => ipcRenderer.invoke(stopImport) as Promise<void>,
	renameClass: (className, name) => ipcRenderer.invoke(renameClass, className, name) as Promise<RenamedView>,
	deleteClass: (className) => ipcRenderer.invoke(deleteClass, className) as Promise<DoneView>,
	deleteFile: (className, fileId) => ipcRenderer.invoke(deleteFile, className, fileId) as Promise<DoneView>,
	renameFile: (className, fileId, name) =>
		ipcRenderer.invoke(renameFile, className, fileId, name) as Promise<RenamedView>,
	readPage: (className, fileId, number) => ipcRenderer.invoke(readPage, className, fileId, number) as Promise<PageView>,
	renameConversation: (className, conversation, name) =>
		ipcRenderer.invoke(renameConversation, className, conversation, name) as Promise<RenamedView>,
	deleteConversation: (className, conversation) =>
		ipcRenderer.invoke(deleteConversation, className, conversation) as Promise<DoneView>,
	moveConversation: (className, conversation, to, want) =>
		(want === undefined
			? ipcRenderer.invoke(moveConversation, className, conversation, to)
			: ipcRenderer.invoke(moveConversation, className, conversation, to, want)) as Promise<MovedView>,
	listConversations: (className) =>
		ipcRenderer.invoke(listConversations, className) as Promise<ConversationsView>,
	askedQuestions: () => ipcRenderer.invoke(askedQuestions) as Promise<QuestionsView>,
	findPages: (query, className, without) => ipcRenderer.invoke(findPages, query, className ?? null, without) as Promise<PagesView>,
	ask: (className, question, conversation, mode, files) =>
		ipcRenderer.invoke(ask, className, question, conversation, ...(files === undefined ? (mode === undefined ? [] : [mode]) : [mode ?? null, files])) as Promise<AskView>,
	saveAnswer: (className, conversation, answer) => ipcRenderer.invoke(saveAnswer, className, conversation, answer) as Promise<SaveAnswerView>,
	stopAsk: () => ipcRenderer.invoke(stopAsk) as Promise<void>,
	keepQuestion: (question) => ipcRenderer.invoke(keepQuestion, question) as Promise<void>,
	leftImport: () => ipcRenderer.invoke(leftImport) as Promise<LeftImport | null>,
	noteWaiting: (waiting) => ipcRenderer.invoke(noteWaiting, waiting) as Promise<void>,
	noteRefused: (refused) => ipcRenderer.invoke(noteRefused, refused) as Promise<void>,
	keptQuestion: () => ipcRenderer.invoke(keptQuestion) as Promise<KeptQuestions | null>,
	keepDrafts: (drafts) => ipcRenderer.invoke(keepDrafts, drafts) as Promise<void>,
	keptDrafts: () => ipcRenderer.invoke(keptDrafts) as Promise<KeptDrafts>,
	heldWords: () => ipcRenderer.invoke(heldWords) as Promise<KeptDrafts>,
	checkAnswer: (className, conversation, reply, answer) =>
		ipcRenderer.invoke(checkAnswer, className, conversation, reply, answer) as Promise<CheckView>,
	guide: (className, question, move, turns, files, conversation) =>
		ipcRenderer.invoke(guide, className, question, move, turns, ...(conversation === undefined ? (files === undefined ? [] : [files]) : [files ?? null, conversation])) as Promise<GuideView>,
	showConversation: (className, conversation) =>
		ipcRenderer.invoke(showConversation, className, conversation) as Promise<ConversationView>,
	openSource: (className, passageId, wordsOnly) =>
		ipcRenderer.invoke(openSource, className, passageId, ...(wordsOnly === true ? [true] : [])) as Promise<SourceView>,
	pagePicture: (className, passageId, page) => ipcRenderer.invoke(pagePicture, className, passageId, page) as Promise<PictureView>,
	openInPreview: (className, passageId, page) => ipcRenderer.invoke(openInPreview, className, passageId, page) as Promise<DoneView>,
	courseMap: (className) => ipcRenderer.invoke(courseMap, className) as Promise<MapView>,
	thumbnails: (className, file, pages, documentId) =>
		ipcRenderer.invoke(thumbnails, className, file, pages, ...(documentId === undefined ? [] : [documentId])) as Promise<ThumbnailsView>,
	reviewOverview: () => ipcRenderer.invoke(reviewOverview) as Promise<ReviewOverviewView>,
	startReview: (className, scope) => ipcRenderer.invoke(startReview, className, scope) as Promise<ReviewStartView>,
	moreReview: (className, scope) => ipcRenderer.invoke(moreReview, className, scope) as Promise<ReviewMoreView>,
	checkReview: (className, question, answer, passageId) =>
		ipcRenderer.invoke(checkReview, className, question, answer, passageId) as Promise<ReviewResultView>,
	stopReview: (className, work) => ipcRenderer.invoke(stopReview, className, work) as Promise<void>,
	stopCheckAnswer: (className, conversation, reply) => ipcRenderer.invoke(stopCheckAnswer, className, conversation, reply) as Promise<void>,
	stopAddReview: (className, passageId) => ipcRenderer.invoke(stopAddReview, className, passageId) as Promise<void>,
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
