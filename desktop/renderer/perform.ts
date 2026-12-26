import type { TutorBridge } from "./contract.ts";
import { askPaced, realTimers } from "./pacing.ts";
import type { Timers } from "./pacing.ts";
import type { Message, Request } from "./workspace.ts";

export interface Clipboard {
	writeText: (text: string) => Promise<void>;
}

export function performOne(request: Request, reply: (message: Message) => void, tutor: TutorBridge, clipboard: Clipboard, timers: Timers = realTimers()): void {
	switch (request.call) {
		case "status":
			void tutor.status().then((view) => {
				reply({ kind: "status", view });
			});
			return;
		case "signIn":
			tutor.signIn().then(
				(end) => {
					reply({ kind: "signInEnded", end });
				},
				() => {
					reply({ kind: "signInEnded", end: "not-finished" });
				},
			);
			return;
		case "signInAgain":
			void tutor.signInAgain();
			return;
		case "cancelSignIn":
			void tutor.cancelSignIn();
			return;
		case "copy":
			clipboard.writeText(request.text).then(
				() => {
					reply({ kind: "copied", reply: request.reply, ok: true });
				},
				() => {
					reply({ kind: "copied", reply: request.reply, ok: false });
				},
			);
			return;
		case "drawPage":
			void tutor.pagePicture(request.className, request.passageId, request.page).then((view) => {
				reply({ kind: "drew", className: request.className, passageId: request.passageId, page: request.page, view });
			});
			return;
		case "openInPreview":
			void tutor.openInPreview(request.className, request.passageId, request.page).then((view) => {
				reply({ kind: "previewed", className: request.className, passageId: request.passageId, page: request.page, view });
			});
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
		case "setFrame":
			void tutor.setFrame(request.frame);
			return;
		case "startListening":
			void tutor.startListening().catch(() => {
				reply({ kind: "heard", heard: { heard: "unavailable", message: "Voice input could not start. Try again, or type your question." } });
			});
			return;
		case "stopListening":
			void tutor.stopListening();
			return;
		case "courseMap":
			void tutor.courseMap(request.className).then((view) => {
				reply({ kind: "mapped", className: request.className, ticket: request.ticket, view });
			});
			return;
		case "thumbnails": {
			const { className, file, pages, documentId } = request;
			const result = documentId === undefined ? tutor.thumbnails(className, file, pages) : tutor.thumbnails(className, file, pages, documentId);
			void result.then((view) => {
				reply({ kind: "thumbed", view });
			});
			return;
		}
		case "listClasses":
			void tutor.listClasses().then((view) => {
				reply({ kind: "classes", ticket: request.ticket, view });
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
			askPaced(() => tutor.ask(request.className, request.question, request.conversation, request.mode, ...(request.files === undefined ? [] : [request.files])), reply, timers, (view) => ({ kind: "asked", view }));
			return;
		case "keepQuestion":
			void tutor.keepQuestion(request.question).catch(() => {
				reply({ kind: "questionProblem", action: request.question === null ? "clear" : "save" });
			});
			return;
		case "keptQuestion":
			void tutor.keptQuestion().then(
				(question) => {
					reply({ kind: "kept", question });
				},
				() => {
					reply({ kind: "questionProblem", action: "restore" });
				},
			);
			return;
		case "keepDrafts":
			void tutor.keepDrafts(request.drafts).catch(() => {
				reply({ kind: "questionProblem", action: "draft" });
			});
			return;
		case "checkAnswer":
			void tutor.checkAnswer(request.className, request.conversation, request.reply, request.answer).then((view) => {
				reply({ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply - 1, view });
			});
			return;
		case "guide": {
			const { className, question, move, turns, files, conversation } = request;
			askPaced(() => (conversation === undefined ? tutor.guide(className, question, move, turns, ...(files === undefined ? [] : [files])) : tutor.guide(className, question, move, turns, files, conversation)), reply, timers, (view) => ({ kind: "guided", view }));
			return;
		}
		case "openSource":
			void tutor.openSource(request.className, request.passageId).then((view) => {
				reply({ kind: "source", view: "className" in view ? view : { ...view, className: request.className, passageId: request.passageId } });
			});
			return;
		case "peekSource":
			void tutor.openSource(request.className, request.passageId).then((view) => {
				reply({ kind: "peeked", view });
			});
			return;
		case "reviewOverview":
			void tutor.reviewOverview().then((view) => {
				reply({ kind: "review", message: { kind: "overview", view } });
			});
			return;
		case "startReview":
			void tutor.startReview(request.className, request.scope ?? null).then((view) => {
				reply({ kind: "review", message: { kind: "started", ticket: request.ticket, view } });
			});
			return;
		case "checkReview":
			void tutor.checkReview(request.className, request.question, request.answer).then((view) => {
				reply({ kind: "review", message: { kind: "graded", ticket: request.ticket, view } });
			});
			return;
		case "moreReview":
			void tutor.moreReview(request.className, request.scope ?? null).then((view) => {
				reply({ kind: "review", message: { kind: "more", ticket: request.ticket, view } });
			});
			return;
		case "addReview":
			void tutor.addReview(request.className, request.passageId).then((view) => {
				reply({ kind: "review", message: { kind: "added", passageId: request.passageId, view } });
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
		case "stopImport":
			void tutor.stopImport();
			return;
		case "readClock":
			reply({ kind: "clock", clock: { at: timers.now(), hour: new Date().getHours() } });
			return;
		case "renameFile":
			void tutor.renameFile(request.className, request.fileId, request.name).then((view) => {
				reply({ kind: "renamed-file", className: request.className, id: request.fileId, view });
			});
			return;
		case "hold":
			timers.after(request.ms, () => {
				reply({ kind: "expired", id: request.id });
			});
			return;
		case "renameClass":
			void tutor.renameClass(request.name, request.to).then((view) => {
				reply({ kind: "renamed-class", name: request.name, view });
			});
			return;
		case "deleteClass":
			void tutor.deleteClass(request.name).then((view) => {
				reply({ kind: "removed", id: request.id, view });
			});
			return;
		case "deleteFile":
			void tutor.deleteFile(request.className, request.fileId).then((view) => {
				reply({ kind: "removed", id: request.id, view });
			});
			return;
		case "readPage":
			void tutor.readPage(request.className, request.fileId, request.page).then((view) => {
				reply({ kind: "paged", ticket: request.ticket, view });
			});
			return;
		case "renameConversation":
			void tutor.renameConversation(request.className, request.conversation, request.name).then((view) => {
				reply({ kind: "renamed-chat", className: request.className, view });
			});
			return;
		case "deleteConversation":
			void tutor.deleteConversation(request.className, request.conversation).then((view) => {
				reply({ kind: "removed", id: request.id, view });
			});
			return;
		case "moveConversation":
			void tutor.moveConversation(request.className, request.conversation, request.to, request.want).then((view) => {
				reply({ kind: "moved", from: request.className, number: request.conversation, undoing: request.undoing, view });
			});
			return;
		default:
			request satisfies never;
	}
}
