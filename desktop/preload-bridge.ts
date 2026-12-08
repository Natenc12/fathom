export const channels = {
	listClasses: "tutor:list-classes",
	helperStopped: "tutor:helper-stopped",
} as const;

export type Channels = typeof channels;

export const bridgeName = "tutor";

export type ClassesView =
	| { shown: "classes"; names: string[] }
	| { shown: "problem"; message: string }
	| { shown: "stopped"; message: string };

export interface TutorBridge {
	listClasses: () => Promise<ClassesView>;
	onHelperStopped: (listener: (message: string) => void) => void;
}
