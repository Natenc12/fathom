export const channels = {
	listClasses: "tutor:list-classes",
	addClass: "tutor:add-class",
	chooseFiles: "tutor:choose-files",
	importFiles: "tutor:import-files",
	importProgress: "tutor:import-progress",
	listConversations: "tutor:list-conversations",
	ask: "tutor:ask",
	showConversation: "tutor:show-conversation",
	openSource: "tutor:open-source",
	helperStopped: "tutor:helper-stopped",
} as const;

export type Channels = typeof channels;

export const bridgeName = "tutor";

export type {
	AddClassView,
	AnswerState,
	AskView,
	Citation,
	ClassesView,
	ConversationsView,
	ConversationSummary,
	ConversationView,
	ImportedFile,
	ImportProgress,
	ImportStep,
	ImportView,
	SavedReply,
	ShownClass,
	ShownFile,
	SourceView,
	Trouble,
	TutorBridge,
	Unit,
} from "./renderer/contract.ts";
