export const channels = {
	listClasses: "tutor:list-classes",
	addClass: "tutor:add-class",
	chooseFiles: "tutor:choose-files",
	importFiles: "tutor:import-files",
	importProgress: "tutor:import-progress",
	helperStopped: "tutor:helper-stopped",
} as const;

export type Channels = typeof channels;

export const bridgeName = "tutor";

export interface ShownFile {
	filename: string;
	length: string;
}

export interface ShownClass {
	name: string;
	files: ShownFile[];
}

export type ClassesView =
	| { shown: "classes"; classes: ShownClass[] }
	| { shown: "problem"; message: string }
	| { shown: "stopped"; message: string };

export type AddClassView =
	| { shown: "made"; name: string; classes: ClassesView }
	| { shown: "problem"; message: string }
	| { shown: "stopped"; message: string };

export type ImportStep =
	| { step: "started"; file: string }
	| { step: "read"; file: string; unit: string; number: number; of: number }
	| { step: "finished"; file: string; message: string; length: string | null };

export type ImportProgress = ImportStep & { batch: number };

export type ImportView =
	| { shown: "done" }
	| { shown: "problem"; message: string }
	| { shown: "stopped"; message: string };

export interface TutorBridge {
	listClasses: () => Promise<ClassesView>;
	addClass: (name: string) => Promise<AddClassView>;
	droppedPaths: (files: readonly File[]) => string[];
	chooseFiles: () => Promise<string[]>;
	importFiles: (className: string, paths: string[], batch: number) => Promise<ImportView>;
	onImportProgress: (listener: (progress: ImportProgress) => void) => void;
	onHelperStopped: (listener: (message: string) => void) => void;
}
