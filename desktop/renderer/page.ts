import type { TutorBridge } from "./contract.ts";
import { mount } from "./mount.ts";
import type { PageRoot, Send } from "./mount.ts";

declare const document: {
	getElementById: (id: string) => PageRoot | null;
};

declare const tutor: TutorBridge;

const perform: Send = (request, reply) => {
	switch (request.call) {
		case "listClasses":
			void tutor.listClasses().then((view) => {
				reply({ kind: "classes", view });
			});
			return;
		case "addClass":
			void tutor.addClass(request.name).then((view) => {
				reply({ kind: "made", view });
			});
			return;
		case "chooseFiles":
			void tutor.chooseFiles().then((paths) => {
				reply({ kind: "chose", paths });
			});
			return;
		case "importFiles":
			void tutor.importFiles(request.className, request.paths, request.batch).then((view) => {
				reply({ kind: "imported", view });
			});
			return;
		case "ask":
			void tutor.ask(request.className, request.question, request.conversation).then((view) => {
				reply({ kind: "asked", view });
			});
			return;
		case "openSource":
			void tutor.openSource(request.className, request.passageId).then((view) => {
				reply({ kind: "source", view });
			});
			return;
		case "listConversations":
			void tutor.listConversations(request.className).then((view) => {
				reply({ kind: "listed", className: request.className, ticket: request.ticket, view });
			});
			return;
		case "showConversation":
			void tutor.showConversation(request.className, request.conversation).then((view) => {
				reply({ kind: "shown", className: request.className, ticket: request.ticket, view });
			});
			return;
	}
};

const root = document.getElementById("app");

if (root !== null) {
	const dispatch = mount(root, perform);
	tutor.onImportProgress((progress) => {
		dispatch({ kind: "progress", progress });
	});
	tutor.onHelperStopped((message) => {
		dispatch({ kind: "stopped", message });
	});
}
