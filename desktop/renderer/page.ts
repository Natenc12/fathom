import type { TutorBridge } from "./contract.ts";
import { mount } from "./mount.ts";
import { performOne } from "./perform.ts";
import type { PageRoot, Send } from "./mount.ts";

declare const document: {
	getElementById: (id: string) => PageRoot | null;
};

declare const tutor: TutorBridge;

declare const navigator: { clipboard: { writeText: (text: string) => Promise<void> } };

function performOne(request: Request, reply: (message: Message) => void): void {
	switch (request.call) {
		case "status":
			void tutor.status().then((view) => {
				reply({ kind: "status", view });
			});
			return;
		case "copy":
			navigator.clipboard.writeText(request.text).then(
				() => {
					reply({ kind: "copied", reply: request.reply, ok: true });
				},
				() => {
					reply({ kind: "copied", reply: request.reply, ok: false });
				},
			);
			return;
		case "look":
			void tutor.look().then((view) => {
				reply({ kind: "looked", view });
			});
			return;
		case "setLook":
			void tutor.setLook(request.choice).then((view) => {
				reply({ kind: "looked", view });
			});
			return;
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
			askPaced(
				() => (request.mode === undefined ? tutor.ask(request.className, request.question, request.conversation) : tutor.askExample(request.className, request.question, request.conversation, request.mode)),
				reply,
				realTimers(),
			);
			return;
		case "checkAnswer":
			void tutor.checkAnswer(request.className, request.conversation, request.reply, request.answer).then((view) => {
				reply({ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply - 1, view });
			});
			return;
		case "openSource":
			void tutor.openSource(request.className, request.passageId).then((view) => {
				reply({ kind: "source", view });
			});
			return;
		case "peekSource":
			void tutor.openSource(request.className, request.passageId).then((view) => {
				reply({ kind: "peeked", view });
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
}

const perform: Send = (requests, reply) => {
	for (const request of requests) {
		performOne(request, reply, tutor, navigator.clipboard);
	}
};

const root = document.getElementById("app");

if (root !== null) {
	const dispatch = mount(root, perform);
	tutor.onImportProgress((progress) => {
		dispatch({ kind: "progress", progress });
	});
	tutor.onAskStage((stage) => {
		dispatch({ kind: "stage", stage });
	});
	tutor.onCommand((command) => {
		dispatch({ kind: "command", command });
	});
	tutor.onHeard((heard) => {
		dispatch({ kind: "heard", heard });
	});
	tutor.onHelperStopped((message) => {
		dispatch({ kind: "stopped", message });
	});
}
