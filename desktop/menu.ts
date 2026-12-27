import type { MenuItemConstructorOptions } from "electron";
import { removeQuestion, sentQuestion } from "./privacy.ts";
import type { Command } from "./renderer/contract.ts";

export interface MenuSetup {
	name: string;
	isPackaged: boolean;
	send: (command: Command) => void;
	undoElsewhere: () => void;
	showLibrary: () => void;
	tellWhatIsSent: () => void;
	tellHowToRemove: () => void;
}

export function menuTemplate({ name, isPackaged, send, undoElsewhere, showLibrary, tellWhatIsSent, tellHowToRemove }: MenuSetup): MenuItemConstructorOptions[] {
	const go = (command: Command) => (): void => {
		send(command);
	};
	const development: MenuItemConstructorOptions[] = isPackaged
		? []
		: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }, { type: "separator" }];
	return [
		{
			label: name,
			submenu: [
				{ role: "about", label: `About ${name}` },
				{ type: "separator" },
				{ role: "hide", label: `Hide ${name}` },
				{ role: "hideOthers" },
				{ role: "unhide" },
				{ type: "separator" },
				{ role: "quit", label: `Quit ${name}` },
			],
		},
		{
			label: "File",
			submenu: [
				{ label: "New chat", accelerator: "CmdOrCtrl+N", click: go("new-chat") },
				{ label: "New class", accelerator: "Shift+CmdOrCtrl+N", click: go("new-class") },
				{ label: "Add files…", accelerator: "CmdOrCtrl+O", click: go("add-files") },
				{ type: "separator" },
				{ label: "Show library in Finder", click: showLibrary },
				{ type: "separator" },
				{ role: "close" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{
					label: "Undo",
					accelerator: "CmdOrCtrl+Z",
					click: (_item, focusedWindow) => {
						if (focusedWindow === undefined) {
							undoElsewhere();
						} else {
							send("undo");
						}
					},
				},
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
			],
		},
		{
			label: "View",
			submenu: [
				{ label: "Search", accelerator: "CmdOrCtrl+K", click: go("search") },
				{ label: "Show or hide sidebar", accelerator: "Ctrl+CmdOrCtrl+S", click: go("toggle-sidebar") },
				{ type: "separator" },
				{ label: "Ask", accelerator: "CmdOrCtrl+1", click: go("tab-ask") },
				{ label: "Review", accelerator: "CmdOrCtrl+2", click: go("tab-review") },
				{ label: "Map", accelerator: "CmdOrCtrl+3", click: go("tab-map") },
				{ label: "Files", accelerator: "CmdOrCtrl+4", click: go("tab-files") },
				{ type: "separator" },
				...development,
				{ role: "resetZoom" },
				{ role: "zoomIn" },
				{ role: "zoomOut" },
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		{
			label: "Go",
			submenu: [
				{ label: "Home", accelerator: "Shift+CmdOrCtrl+H", click: go("home") },
				{ label: "Back", accelerator: "CmdOrCtrl+[", click: go("back") },
				{ label: "Focus the question box", accelerator: "CmdOrCtrl+L", click: go("focus-question") },
			],
		},
		{ role: "windowMenu" },
		{
			role: "help",
			submenu: [
				{ label: sentQuestion, click: tellWhatIsSent },
				{ label: removeQuestion, click: tellHowToRemove },
			],
		},
	];
}

export interface ContextTarget {
	isEditable: boolean;
	selectionText: string;
}

export function contextTemplate({ isEditable, selectionText }: ContextTarget): MenuItemConstructorOptions[] {
	if (isEditable) {
		return [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" }];
	}
	return selectionText.trim() === "" ? [] : [{ role: "copy" }];
}
