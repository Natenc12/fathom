export const channels = {
	listClasses: "tutor:list-classes",
	addClass: "tutor:add-class",
	chooseFiles: "tutor:choose-files",
	importFiles: "tutor:import-files",
	importProgress: "tutor:import-progress",
	askStage: "tutor:ask-stage",
	listConversations: "tutor:list-conversations",
	ask: "tutor:ask",
	showConversation: "tutor:show-conversation",
	openSource: "tutor:open-source",
	helperStopped: "tutor:helper-stopped",
	status: "tutor:status",
	command: "tutor:command",
	look: "tutor:look",
	setLook: "tutor:set-look",
} as const;

export type Channels = typeof channels;

export const bridgeName = "tutor";

export type {
	AddClassView,
	AnswerState,
	AskStage,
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
	Look,
	LookChoice,
	LookView,
	SavedReply,
	ShownClass,
	ShownFile,
	SourceView,
	StatusView,
	Trouble,
	TutorBridge,
	Unit,
} from "./renderer/contract.ts";
