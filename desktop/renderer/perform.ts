import type { TutorBridge } from "./contract.ts";
import { askPaced, orUnfinished, pauseInTyping, realTimers, restAfterTyping, fewAtOnceNewestFirst, peeksAtOnce } from "./pacing.ts";
import type { Timers, InTurn } from "./pacing.ts";
import type { Message, Request } from "./workspace.ts";

export interface Clipboard {
	writeText: (text: string) => Promise<void>;
}

const peeking = new WeakMap<TutorBridge, InTurn>();

function peeksInTurn(tutor: TutorBridge): InTurn {
	const known = peeking.get(tutor) ?? fewAtOnceNewestFirst(peeksAtOnce);
	peeking.set(tutor, known);
	return known;
}

export function performOne(request: Request, reply: (message: Message) => void, tutor: TutorBridge, clipboard: Clipboard, timers: Timers = realTimers()): void {
	switch (request.call) {
		case "status":
			tutor.status().then(
				(view) => {
					reply({ kind: "status", view });
				},
				() => {
					reply({ kind: "status", view: { shown: "ready", claude: { state: "unknown" } } });
				},
			);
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
			void orUnfinished(tutor.pagePicture(request.className, request.passageId, request.page)).then((view) => {
				reply({ kind: "drew", className: request.className, passageId: request.passageId, page: request.page, view });
			});
			return;
		case "readTurned":
			void orUnfinished(tutor.readPage(request.className, request.fileId, request.page)).then((view) => {
				reply({ kind: "turnedText", className: request.className, passageId: request.passageId, page: request.page, view });
			});
			return;
		case "openInPreview":
			void orUnfinished(tutor.openInPreview(request.className, request.passageId, request.page)).then((view) => {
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
			void tutor
				.stopListening()
				.catch(() => undefined)
				.then(() => {
					reply({ kind: "listeningEnded" });
				});
			return;
		case "courseMap":
			void orUnfinished(tutor.courseMap(request.className)).then((view) => {
				reply({ kind: "mapped", className: request.className, ticket: request.ticket, view });
			});
			return;
		case "thumbnails": {
			const { className, file, pages, documentId } = request;
			const result = documentId === undefined ? tutor.thumbnails(className, file, pages) : tutor.thumbnails(className, file, pages, documentId);
			void orUnfinished(result).then((view) => {
				reply({ kind: "thumbed", view });
			});
			return;
		}
		case "listClasses":
			void orUnfinished(tutor.listClasses()).then((view) => {
				reply({ kind: "classes", ticket: request.ticket, view });
			});
			return;
		case "addClass":
			void orUnfinished(tutor.addClass(request.name)).then((view) => {
				reply({ kind: "made", view });
			});
			return;
		case "chooseFiles":
			tutor.chooseFiles().then(
				(paths) => {
					reply({ kind: "chose", paths });
				},
				() => {
					reply({ kind: "chooserFailed" });
				},
			);
			return;
		case "importFiles":
			void orUnfinished(tutor.importFiles(request.className, request.paths, request.batch)).then((view) => {
				reply({ kind: "imported", view });
			});
			return;
		case "ask":
			askPaced(() => tutor.ask(request.className, request.question, request.conversation, request.mode, ...(request.files === undefined ? [] : [request.files])), reply, timers, (view) => ({ kind: "asked", view }));
			return;
		case "saveAnswer":
			void orUnfinished(tutor.saveAnswer(request.className, request.conversation, request.answer)).then((view) => {
				reply({ kind: "answerSaved", answer: request.answer, view });
			});
			return;
		case "stopAsk":
			void tutor.stopAsk().catch(() => {
				reply({ kind: "stopRefused", request });
			});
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
		case "noteWaiting":
			void tutor.noteWaiting(request.waiting).catch(() => undefined);
			return;
		case "noteRefused":
			void tutor.noteRefused(request.refused).catch(() => undefined);
			return;
		case "heldWords":
			void tutor.heldWords().then(
				(words) => {
					reply({ kind: "heldWords", words });
				},
				() => {
					reply({ kind: "questionProblem", action: "restore" });
				},
			);
			return;
		case "leftImport":
			void tutor.leftImport().then((left) => {
				reply({ kind: "leftImport", left });
			});
			return;
		case "checkAnswer":
			void orUnfinished(tutor.checkAnswer(request.className, request.conversation, request.reply, request.answer)).then((view) => {
				reply({ kind: "checked", className: request.className, conversation: request.conversation, reply: request.reply - 1, view });
			});
			return;
		case "guide": {
			const { className, question, move, turns, files, conversation } = request;
			askPaced(() => (conversation === undefined ? tutor.guide(className, question, move, turns, ...(files === undefined ? [] : [files])) : tutor.guide(className, question, move, turns, files, conversation)), reply, timers, (view) => ({ kind: "guided", view }));
			return;
		}
		case "openSource":
			void orUnfinished(tutor.openSource(request.className, request.passageId)).then((view) => {
				reply({ kind: "source", view: "className" in view ? view : { ...view, className: request.className, passageId: request.passageId } });
			});
			return;
		case "peekSource":
			void orUnfinished(peeksInTurn(tutor).run(() => tutor.openSource(request.className, request.passageId, ...(request.wordsOnly === true ? [true] : [])))).then((view) => {
				reply({ kind: "peeked", view });
			});
			return;
		case "reviewOverview":
			void orUnfinished(tutor.reviewOverview()).then((view) => {
				reply({ kind: "review", message: { kind: "overview", view } });
			});
			return;
		case "startReview":
			void orUnfinished(tutor.startReview(request.className, request.scope ?? null)).then((view) => {
				reply({ kind: "review", message: { kind: "started", ticket: request.ticket, view } });
			});
			return;
		case "checkReview":
			void orUnfinished(tutor.checkReview(request.className, request.question, request.answer, request.passageId)).then((view) => {
				reply({ kind: "review", message: { kind: "graded", ticket: request.ticket, view } });
			});
			return;
		case "moreReview":
			void orUnfinished(tutor.moreReview(request.className, request.scope ?? null)).then((view) => {
				reply({ kind: "review", message: { kind: "more", ticket: request.ticket, view } });
			});
			return;
		case "stopReview":
			void tutor.stopReview(request.className, request.work).catch(() => {
				reply({ kind: "stopRefused", request });
			});
			return;
		case "stopCheckAnswer":
			void tutor.stopCheckAnswer(request.className, request.conversation, request.reply).catch(() => {
				reply({ kind: "stopRefused", request });
			});
			return;
		case "stopAddReview":
			void tutor.stopAddReview(request.className, request.passageId).catch(() => {
				reply({ kind: "stopRefused", request });
			});
			return;
		case "addReview":
			void orUnfinished(tutor.addReview(request.className, request.passageId)).then((view) => {
				reply({ kind: "review", message: { kind: "added", className: request.className, passageId: request.passageId, view } });
			});
			return;
		case "listConversations":
			void orUnfinished(tutor.listConversations(request.className)).then((view) => {
				reply({ kind: "listed", className: request.className, ticket: request.ticket, view });
			});
			return;
		case "askedQuestions":
			void orUnfinished(tutor.askedQuestions()).then((view) => {
				reply({ kind: "questionsRead", view });
			});
			return;
		case "pauseInTyping":
			timers.after(pauseInTyping, () => {
				reply({ kind: "typingPaused", query: request.query });
			});
			return;
		case "restAfterTyping":
			timers.after(request.wait ?? restAfterTyping, () => {
				reply({ kind: "typingRested", typed: request.typed, at: timers.now() });
			});
			return;
		case "findPages":
			void orUnfinished(tutor.findPages(request.query, request.className, request.without)).then((view) => {
				reply({ kind: "pagesFound", query: request.query, look: request.look, view });
			});
			return;
		case "showConversation":
			void orUnfinished(tutor.showConversation(request.className, request.conversation)).then((view) => {
				reply({ kind: "shown", className: request.className, ticket: request.ticket, view });
			});
			return;
		case "stopImport":
			void tutor.stopImport().catch(() => {
				reply({ kind: "stopRefused", request });
			});
			return;
		case "readClock":
			reply({ kind: "clock", clock: { at: timers.now(), hour: new Date().getHours() } });
			return;
		case "renameFile":
			peeksInTurn(tutor).sendWaiting();
			void orUnfinished(tutor.renameFile(request.className, request.fileId, request.name)).then((view) => {
				reply({ kind: "renamed-file", className: request.className, id: request.fileId, view });
			});
			return;
		case "hold":
			timers.after(request.ms, () => {
				reply({ kind: "expired", id: request.id });
			});
			return;
		case "renameClass":
			peeksInTurn(tutor).sendWaiting();
			void orUnfinished(tutor.renameClass(request.name, request.to)).then((view) => {
				reply({ kind: "renamed-class", name: request.name, view });
			});
			return;
		case "deleteClass":
			void orUnfinished(tutor.deleteClass(request.name)).then((view) => {
				reply({ kind: "removed", id: request.id, view });
			});
			return;
		case "deleteFile":
			void orUnfinished(tutor.deleteFile(request.className, request.fileId)).then((view) => {
				reply({ kind: "removed", id: request.id, fileId: request.fileId, view });
			});
			return;
		case "readPage":
			void orUnfinished(tutor.readPage(request.className, request.fileId, request.page)).then((view) => {
				reply({ kind: "paged", ticket: request.ticket, view });
			});
			return;
		case "renameConversation":
			void orUnfinished(tutor.renameConversation(request.className, request.conversation, request.name)).then((view) => {
				reply({ kind: "renamed-chat", className: request.className, view });
			});
			return;
		case "deleteConversation":
			void orUnfinished(tutor.deleteConversation(request.className, request.conversation)).then((view) => {
				reply({ kind: "removed", id: request.id, view });
			});
			return;
		case "moveConversation":
			void orUnfinished(tutor.moveConversation(request.className, request.conversation, request.to, request.want)).then((view) => {
				reply({ kind: "moved", from: request.className, number: request.conversation, undoing: request.undoing, view });
			});
			return;
		default:
			request satisfies never;
	}
}
