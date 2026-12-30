import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { draftsFile, isDrafts, keepingIn, leavingFile, questionFile, type Keeping } from "./kept-question.ts";
import type { ConversationsView, ConversationView, GuideHint, KeptDrafts, KeptQuestion, KeptQuestions } from "./preload-bridge.ts";
import { guideKey } from "./renderer/words.ts";
import { fromKept } from "./renderer/workspace.ts";

const askedAt = "2026-12-22T09:15:30.750Z";
const inNewChat: KeptQuestion = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: ["watershed-notes.pdf"] };
const inChat4: KeptQuestion = { ...inNewChat, conversation: 4 };

function appFolder(t: TestContext): string {
	return path.join(scratchFolder(t, "kept-question-"), "app");
}

function keeping(folder: string, library = ""): Keeping {
	return keepingIn(folder, library, () => new Date(askedAt));
}

function chats(found: { listed?: ConversationsView; shown?: ConversationView }): Parameters<Keeping["unanswered"]>[0] {
	return {
		listClasses: () => Promise.resolve({ shown: "classes", classes: [{ name: inChat4.className, pair: 0, files: [], pagesCited: 0 }] }),
		listConversations: (className) => Promise.resolve(found.listed ?? { shown: "conversations", className, conversations: [] }),
		showConversation: (className, conversation) => Promise.resolve(found.shown ?? { shown: "conversation", className, conversation, replies: [] }),
	};
}

function startedWith(firstQuestion: string, startedAt: string): { listed: ConversationsView } {
	return { listed: { shown: "conversations", className: "Hydrology", conversations: [{ number: 9, startedAt, questions: 1, firstQuestion, title: null, lastAskedAt: startedAt }] } };
}

function repliedWith(question: string, at: string): { shown: ConversationView } {
	const reply = { question, understoodAs: null, askedAt: at, answeredBy: "the free stand-in model", state: "GROUNDED", heading: "answered from your files.", nothingMatched: false, answer: "Groundwater [1].", citations: [], gaps: [], uncheckedBecause: [], reply: 1, example: null, practice: null } as const;
	return { shown: { shown: "conversation", className: "Hydrology", conversation: 4, replies: [{ ...reply, citations: [], gaps: [], uncheckedBecause: [] }] } };
}

test("a question kept while Claude answers comes back at the next start with its chat, mode and picked files, and again until it is cleared", async (t) => {
	const folder = appFolder(t);
	const asked: KeptQuestion = { ...inChat4, mode: "guide" };
	assert.equal(await keeping(folder).unanswered(chats({})), null);
	keeping(folder).keep(asked);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), asked);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), asked);
	keeping(folder).keep(null);
	assert.equal(await keeping(folder).unanswered(chats({})), null);
});

test("a question edited in the message box comes back at the next start as it was asked, with its mode and picked files, beside the edited words, unless its answer was saved after it was asked", async (t) => {
	const folder = appFolder(t);
	const words = { Hydrology: "What is base flow in winter?" };
	const edited: KeptQuestion = { ...inChat4, mode: "example", onCard: true };
	const before = keeping(folder);
	before.keep({ ...inChat4, mode: "example" });
	const later = keepingIn(folder, "", () => new Date("2026-12-22T09:20:00.000Z"));
	later.keep(edited);
	void later.keepDrafts(words);
	later.saveDrafts();
	const next = keeping(folder);
	assert.deepEqual(await next.unanswered(chats({})), edited);
	assert.deepEqual(next.drafts(), words);
	assert.equal(await next.unanswered(chats(repliedWith("What is base flow?", "2026-12-22T09:15:32.000Z"))), null);
	assert.deepEqual(next.drafts(), words);
});

test("the file with the question can be read by this user only, and is gone once no question waits", (t) => {
	const folder = appFolder(t);
	keeping(folder).keep(inNewChat);
	assert.equal(statSync(questionFile(folder)).mode & 0o777, 0o600);
	keeping(folder).keep(null);
	assert.equal(existsSync(questionFile(folder)), false);
	keeping(folder).keep(null);
});

test("rewriting a question file with wider permissions makes it private again, including when another library clears its question", async (t) => {
	const folder = appFolder(t);
	const file = questionFile(folder);
	const other = keeping(folder, "/scratch/other.sqlite3");
	keeping(folder).keep(inNewChat);
	fs.chmodSync(file, 0o644);
	other.keep(inChat4);
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
	assert.deepEqual(await other.unanswered(chats({})), inChat4);

	fs.chmodSync(file, 0o640);
	other.keep(null);
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.equal(await other.unanswered(chats({})), null);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
	keeping(folder).keep(null);
	assert.equal(existsSync(file), false);
	assert.deepEqual(fs.readdirSync(folder), []);
});

test("the words typed in each class are saved once typing pauses, for this library only, and come back at the next start", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const folder = appFolder(t);
	const [here, other] = [keeping(folder), keeping(folder, "/scratch/other.sqlite3")];
	assert.deepEqual(here.drafts(), {});
	const calls = [here.keepDrafts({ Hydrology: "W" }), here.keepDrafts({ Hydrology: "What is ba", Biology: " " })];
	t.mock.timers.tick(499);
	assert.equal(existsSync(draftsFile(folder)), false);
	t.mock.timers.tick(1);
	await Promise.all(calls);
	assert.equal(statSync(draftsFile(folder)).mode & 0o777, 0o600);
	void other.keepDrafts({ Hydrology: "Other library" });
	other.saveDrafts();
	assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is ba" });
	assert.deepEqual(keeping(folder, "/scratch/other.sqlite3").drafts(), { Hydrology: "Other library" });
	assert.equal(existsSync(questionFile(folder)), false);
});

test("the files picked for typed words are saved with them, follow a renamed class and go with a deleted one, beside words saved by an earlier Fathom", (t) => {
	const folder = appFolder(t);
	mkdirSync(folder, { recursive: true });
	writeFileSync(draftsFile(folder), JSON.stringify({ "/scratch/lib.sqlite3": { Hydrology: "What is ba" }, "": { Hydrology: { words: "What is base", files: [7] } } }));
	const kept = keeping(folder, "/scratch/lib.sqlite3");
	assert.deepEqual(kept.drafts(), { Hydrology: "What is ba" });
	assert.deepEqual(keeping(folder, "").drafts(), { Hydrology: "What is base" }, "damaged picks are dropped, and the words stay");
	const picked = { words: "What is base flow", files: ["d-notes", "d-slides"] };
	void kept.keepDrafts({ Hydrology: picked, Biology: { words: " ", files: ["d-cells"] }, Rocks: "What is basalt" });
	kept.saveDrafts();
	assert.deepEqual(kept.drafts(), { Hydrology: picked, Rocks: "What is basalt" });
	kept.classGone("Hydrology", "Rivers");
	kept.classGone("Rocks");
	assert.deepEqual(kept.drafts(), { Rivers: picked });
});

test("closing Fathom saves the last words at once, and the file is gone when nothing typed is left", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const folder = appFolder(t);
	const kept = keeping(folder);
	void kept.keepDrafts({ Hydrology: "What is base flow" });
	kept.saveDrafts();
	assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is base flow" });
	void kept.keepDrafts({});
	kept.saveDrafts();
	assert.deepEqual(fs.readdirSync(folder), []);
	kept.saveDrafts();
});

test("a class that is deleted takes its question and typed words with it, and one that is renamed takes them along, in this library only", async (t) => {
	const folder = appFolder(t);
	const [here, other] = [keeping(folder), keeping(folder, "/scratch/other.sqlite3")];
	for (const each of [here, other]) {
		each.keep(inNewChat);
		void each.keepDrafts({ Hydrology: "What is ba", Biology: "What is a cell" });
		each.saveDrafts();
	}
	here.classGone("Biology", "Cells");
	assert.deepEqual(await here.unanswered(chats({})), inNewChat);
	assert.deepEqual(here.drafts(), { Hydrology: "What is ba", Cells: "What is a cell" });
	here.classGone("Hydrology", "Rivers");
	assert.deepEqual(await here.unanswered(chats({})), { ...inNewChat, className: "Rivers" });
	assert.deepEqual(here.drafts(), { Rivers: "What is ba", Cells: "What is a cell" });

	void here.keepDrafts({ Rivers: "What is base", Cells: "What is a cell" });
	here.classGone("Rivers");
	assert.equal(await here.unanswered(chats({})), null);
	assert.deepEqual(here.drafts(), { Cells: "What is a cell" });
	assert.deepEqual(await other.unanswered(chats({})), inNewChat);
	assert.deepEqual(other.drafts(), { Hydrology: "What is ba", Biology: "What is a cell" });

	const lost = here.keepDrafts({ Cells: "What is a cell", Rocks: "What is basalt" });
	const refused = t.mock.method(fs, "renameSync", () => {
		throw new Error("ENOSPC");
	});
	here.classGone("Rocks");
	await assert.rejects(lost);
	refused.mock.restore();
	here.saveDrafts();
	assert.deepEqual(here.drafts(), { Cells: "What is a cell" }, "a save that failed does not bring a deleted class's words back");

	other.classGone("Hydrology");
	here.classGone("Cells");
	other.classGone("Biology");
	assert.deepEqual(fs.readdirSync(folder), []);
});

test("answers typed in other boxes follow a renamed class or a moved chat and go with their class, chat or question, and nothing else does", (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	const [chat, longer, question] = ["Hydrology\u00001\u00000", "Hydrology\u000011\u00000", "Hydrology\u0000?7\u0000d-1"];
	void kept.keepDrafts({ "Hydrology 2": "other", [chat]: "a", [longer]: "b", [question]: "c" });
	kept.wordsGone("Hydrology\u00001", "Biology\u00004");
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "other", "Biology\u00004\u00000": "a", [longer]: "b", [question]: "c" });
	kept.classGone("Hydrology", "Rivers");
	assert.deepEqual(kept.drafts(), { "Hydrology 2": "other", "Biology\u00004\u00000": "a", "Rivers\u000011\u00000": "b", "Rivers\u0000?7\u0000d-1": "c" });
	kept.wordsGone("Rivers\u0000?7");
	kept.wordsGone("Biology\u00004");
	assert.deepEqual(kept.drafts(), { "Hydrology 2": "other", "Rivers\u000011\u00000": "b" });
	kept.classGone("Rivers");
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "other" });
});

test("typed answers about a deleted file go with it, and a chat moved onto a number with old words brings only its own", (t) => {
	const kept = keeping(appFolder(t));
	const others = { Hydrology: "d-1", "Hydrology\u00001\u00000": "a", "Hydrology\u0000?7\u0000d-11": "b", "Biology\u0000?7\u0000d-1": "c" };
	void kept.keepDrafts({ ...others, "Hydrology\u0000?7\u0000d-1": "gone", "Biology\u00004\u00002": "old", "Biology\u000044\u00002": "d" });
	kept.fileGone("Hydrology", "d-1");
	kept.wordsGone("Hydrology\u00001", "Biology\u00004");
	assert.deepEqual(kept.drafts(), { Hydrology: "d-1", "Biology\u00004\u00000": "a", "Hydrology\u0000?7\u0000d-11": "b", "Biology\u0000?7\u0000d-1": "c", "Biology\u000044\u00002": "d" });
});

const step = { shown: "hint", className: "Hydrology", notice: null, hint: "Reread page 3 [1].", citations: [{ number: 1, passageId: "p-3", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3 }], question: "Where does it come from?", choices: ["Groundwater", "Rain"] } as const;
const guide = { words: "What is base flow?", guide: { shown: [{ hint: "Look at rivers.", question: "What feeds them?", said: "Rain" }], step: { ...step, citations: [...step.citations], choices: [...step.choices] }, files: ["d-1"], fromAnswer: false, followUp: true, how: "write", typed: "", box: "It seeps" } } satisfies KeptDrafts[string];

test("a guide under way is saved privately in its library only, follows a moved chat and a renamed class, and goes with its chat or class", (t) => {
	const folder = appFolder(t);
	const [kept, other] = [keeping(folder), keeping(folder, "/scratch/other.sqlite3")];
	for (const each of [kept, other]) {
		void each.keepDrafts({ [guideKey("Hydrology", 1)]: guide, [guideKey("Hydrology", null, 5)]: guide, [guideKey("Rocks", 1)]: guide });
		each.saveDrafts();
	}
	assert.equal(statSync(draftsFile(folder)).mode & 0o777, 0o600);
	kept.wordsGone("Hydrology\u00001", "Biology\u00004");
	kept.classGone("Hydrology", "Rivers");
	kept.wordsGone("Rocks\u00001");
	assert.deepEqual(keeping(folder).drafts(), { [guideKey("Biology", 4)]: guide, [guideKey("Rivers", null, 5)]: guide });
	kept.classGone("Rivers");
	kept.wordsGone("Biology\u00004");
	assert.deepEqual(kept.drafts(), {});
	assert.equal(Object.keys(other.drafts()).length, 3);
});

test("a guide saved by another version or damaged on the way is left out at the next start, and the words beside it stay", (t) => {
	const folder = appFolder(t);
	mkdirSync(folder, { recursive: true });
	const { hint, ...withoutHint } = step;
	const damaged: unknown[] = [hint, null, {}, { ...guide.guide, shown: [{ hint, question: "" }] }, { ...guide.guide, step: withoutHint }, { ...guide.guide, step: { ...step, citations: [{ number: 1 }] } }, { ...guide.guide, step: { ...step, choices: "Rain" } }, { ...guide.guide, step: { ...step, citations: [{ ...step.citations[0], passageId: 3 }] } }, { ...guide.guide, step: { ...step, notice: 7 } }, { ...guide.guide, step: { ...step, plainBrackets: ["0"] } }, { ...guide.guide, fromAnswer: "no" }, { ...guide.guide, files: [7] }, { ...guide.guide, how: "sing" }, { ...guide.guide, box: undefined }];
	for (const each of damaged) {
		writeFileSync(draftsFile(folder), JSON.stringify({ "": { Hydrology: "What is ba", [guideKey("Hydrology", 1)]: { ...guide, guide: each }, [guideKey("Hydrology", 2)]: guide } }));
		const { drafts, guides } = fromKept(keeping(folder).drafts());
		assert.deepEqual([drafts, guides.map(({ conversation, box }) => [conversation, box])], [{ Hydrology: "What is ba" }, [[2, "It seeps"]]], JSON.stringify(each));
		assert.equal(isDrafts({ [guideKey("Hydrology", 1)]: { ...guide, guide: each } }), false);
	}
	assert.ok(isDrafts({ [guideKey("Hydrology", 1)]: guide }));
});

test("a kept guide whose step cites nothing, or has a number without its source, is left out at the next start, and does not keep the words beside it from being saved", (t) => {
	const kept = keeping(appFolder(t));
	const back = (changed: Partial<GuideHint>): number => {
		const drafts = { Hydrology: "What is ba", [guideKey("Hydrology", 1)]: { ...guide, guide: { ...guide.guide, step: { ...guide.guide.step, ...changed } } } };
		assert.ok(isDrafts(drafts));
		void kept.keepDrafts(drafts);
		const next = fromKept(kept.drafts());
		assert.deepEqual(next.drafts, { Hydrology: "What is ba" });
		return next.guides.length;
	};
	assert.equal(back({}), 1);
	assert.equal(back({ citations: [], hint: "Reread the notes." }), 0);
	assert.equal(back({ hint: "Reread page 3 [1] and page 9 [7]." }), 0);
	assert.equal(back({ hint: "Reread item [7] on page 3 [1].", plainBrackets: [0] }), 1);
	assert.equal(back({ hint: "Reread item [7] on page 3 [1].", plainBrackets: [1] }), 0);
});

test("typed words that cannot be dropped with their chat, file or class are logged and do not fail the delete", (t) => {
	const kept = keeping(appFolder(t));
	void kept.keepDrafts({ Hydrology: "What is base flow" });
	kept.saveDrafts();
	const failure = new Error("renameSync");
	t.mock.method(fs, "renameSync", () => {
		throw failure;
	});
	const logged = t.mock.method(console, "error", () => undefined);
	kept.wordsGone("Hydrology\u00001");
	kept.fileGone("Hydrology", "d-1");
	kept.classGone("Biology");
	assert.deepEqual(logged.mock.calls.map((call) => (call.arguments as unknown[])[1]), [failure, failure, failure]);
});

test("typed words that cannot be saved are refused, leave the file as it was and are saved on close, and a damaged file is read as empty", async (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	void kept.keepDrafts({ Hydrology: "What is base flow" });
	kept.saveDrafts();
	const failure = new Error("renameSync");
	const refused = t.mock.method(fs, "renameSync", () => {
		throw failure;
	});
	const lost = kept.keepDrafts({ Hydrology: "What is recharge" });
	kept.saveDrafts();
	await assert.rejects(lost, failure);
	refused.mock.restore();
	assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is base flow" });
	kept.saveDrafts();
	assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is recharge" });
	for (const damaged of ["{", "[]", '{"":{"Hydrology":7}}']) {
		writeFileSync(draftsFile(folder), damaged);
		assert.deepEqual(kept.drafts(), {}, damaged);
	}
});

for (const stage of ["writeFileSync", "fsyncSync", "renameSync"] as const) {
	test(`a failed ${stage} leaves both libraries' questions intact and removes only this attempt's file`, async (t) => {
		const folder = appFolder(t);
		const file = questionFile(folder);
		const other = keeping(folder, "/scratch/other.sqlite3");
		keeping(folder).keep(inNewChat);
		other.keep(inChat4);
		const before = readFileSync(file);
		const unrelated = `${file}.another.tmp`;
		writeFileSync(unrelated, "keep me");
		const names = fs.readdirSync(folder).sort();
		const failure = new Error(stage);
		const refused = t.mock.method(fs, stage, (handle: unknown) => {
			if (stage === "writeFileSync" && typeof handle === "number") {
				fs.writeSync(handle, "{");
			}
			throw failure;
		});
		assert.throws(() => {
			other.keep({ ...inChat4, question: "What is recharge?" });
		}, failure);
		assert.throws(() => {
			other.keep(null);
		}, failure);
		refused.mock.restore();
		assert.deepEqual(fs.readdirSync(folder).sort(), names);
		assert.equal(readFileSync(unrelated, "utf8"), "keep me");
		assert.deepEqual(readFileSync(file), before);
		assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
		assert.deepEqual(await other.unanswered(chats({})), inChat4);
	});
}

test("an exclusive create refuses an occupied temporary name without removing it", (t) => {
	const folder = appFolder(t);
	const file = questionFile(folder);
	keeping(folder).keep(inNewChat);
	const before = readFileSync(file);
	const open = fs.openSync;
	let taken = "";
	const collision = t.mock.method(fs, "openSync", (target: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode | null) => {
		if (typeof target === "string" && target !== file) {
			taken = target;
			fs.linkSync(file, taken);
		}
		return open(target, flags, mode);
	});
	assert.throws(() => {
		keeping(folder).keep(inChat4);
	}, { code: "EEXIST" });
	collision.mock.restore();
	assert.equal(path.dirname(taken), folder);
	assert.deepEqual(readFileSync(taken), before);
	assert.deepEqual(readFileSync(file), before);
});

test("an unreadable question file is never treated as empty on save, clear or restore", async (t) => {
	const folder = appFolder(t);
	const file = questionFile(folder);
	keeping(folder).keep(inNewChat);
	const before = readFileSync(file);
	const other = keeping(folder, "/scratch/other.sqlite3");
	const failure = Object.assign(new Error("Read failed"), { code: "EIO" });
	const refused = t.mock.method(fs, "readFileSync", () => {
		throw failure;
	});
	assert.throws(() => {
		other.keep(inChat4);
	}, failure);
	assert.throws(() => {
		keeping(folder).keep(null);
	}, failure);
	await assert.rejects(keeping(folder).unanswered(chats({})), failure);
	refused.mock.restore();
	assert.deepEqual(readFileSync(file), before);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
});

test("a link in place of the question file is neither followed nor replaced", (t) => {
	const folder = appFolder(t);
	mkdirSync(folder);
	const file = questionFile(folder);
	const other = path.join(folder, "unrelated");
	writeFileSync(other, "keep me");
	fs.symlinkSync(other, file);
	assert.throws(() => {
		keeping(folder).keep(inNewChat);
	});
	assert.throws(() => {
		keeping(folder).keep(null);
	});
	assert.equal(fs.readlinkSync(file), other);
	assert.equal(readFileSync(other, "utf8"), "keep me");
});

test("the question file is flushed to disk before the write ends", (t) => {
	const synced = t.mock.method(fs, "fsyncSync");
	keeping(appFolder(t)).keep(inNewChat);
	assert.equal(synced.mock.callCount(), 1);
});

test("each library keeps its own question, and clearing one leaves the other", async (t) => {
	const folder = appFolder(t);
	const other: KeptQuestion = { ...inNewChat, className: "Geology", question: "What is a moraine?" };
	keeping(folder).keep(inNewChat);
	keeping(folder, "/scratch/other.sqlite3").keep(other);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
	assert.deepEqual(await keeping(folder, "/scratch/other.sqlite3").unanswered(chats({})), other);
	keeping(folder).keep(null);
	assert.equal(await keeping(folder).unanswered(chats({})), null);
	assert.deepEqual(await keeping(folder, "/scratch/other.sqlite3").unanswered(chats({})), other);
});

test("a damaged file, or one with a part missing, brings nothing back and the next question replaces it", async (t) => {
	const folder = appFolder(t);
	mkdirSync(folder);
	for (const text of ["{not json", "[]", "7", JSON.stringify({ "": { ...inNewChat, askedAt, mode: "quiz" } }), JSON.stringify({ "": inNewChat })]) {
		writeFileSync(questionFile(folder), text);
		assert.equal(await keeping(folder).unanswered(chats({})), null, text);
	}
	keeping(folder).keep(inNewChat);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
	assert.deepEqual(Object.keys(JSON.parse(readFileSync(questionFile(folder), "utf8")) as object), [""]);
});

test("a startup lookup cannot clear a newer question or bring back an older one", async (t) => {
	for (const answer of [true, false]) {
		const folder = appFolder(t);
		const current = keeping(folder);
		current.keep(inChat4);
		const loading = Promise.withResolvers<ConversationView>();
		const restored = current.unanswered({ ...chats({}), showConversation: () => loading.promise });
		const newer = { ...inChat4, question: "What is recharge?" };
		keeping(folder).keep(newer);
		loading.resolve(answer ? repliedWith(inChat4.question, askedAt).shown : { shown: "conversation", className: "Hydrology", conversation: 4, replies: [] });
		assert.equal(await restored, null);
		assert.deepEqual(await current.unanswered(chats({})), newer);
	}
});

test("a question whose answer was saved while Fathom was closing does not come back, in a new chat and in an old one", async (t) => {
	for (const [asked, answered] of [
		[inNewChat, startedWith(inNewChat.question, "2026-12-22T09:15:30+00:00")],
		[inChat4, repliedWith(inChat4.question, "2026-12-22T09:15:30+00:00")],
	] as const) {
		const folder = appFolder(t);
		keeping(folder).keep(asked);
		assert.equal(await keeping(folder).unanswered(chats(answered)), null);
		assert.equal(existsSync(questionFile(folder)), false);
	}
});

test("a question that holds half a character does not come back once its answer was saved, though the library keeps a replacement mark instead", async (t) => {
	const folder = appFolder(t);
	for (const [kept, found] of [
		[{ ...inNewChat, question: "Why \ud83d?" }, startedWith("Why \ufffd?", "2026-12-22T09:15:31Z")],
		[{ ...inChat4, question: "Why \ud83d?" }, repliedWith("Why \ufffd?", "2026-12-22T09:15:31Z")],
	] as const) {
		keeping(folder).keep(kept);
		assert.equal(await keeping(folder).unanswered(chats(found)), null);
	}
});

test("an older answer to the same question, or a newer answer to another one, does not count as its answer", async (t) => {
	for (const [asked, found] of [
		[inNewChat, startedWith(inNewChat.question, "2026-12-22T09:15:29+00:00")],
		[inNewChat, startedWith("What is recharge?", "2026-12-22T09:15:40+00:00")],
		[inChat4, repliedWith(inChat4.question, "2026-12-22T09:15:29+00:00")],
		[inChat4, repliedWith("What is recharge?", "2026-12-22T09:15:40+00:00")],
	] as const) {
		const folder = appFolder(t);
		keeping(folder).keep(asked);
		assert.deepEqual(await keeping(folder).unanswered(chats(found)), asked);
	}
});

const busy: ConversationView = { shown: "problem", message: "This chat could not be opened." };
const withChat4: ConversationsView = {
	shown: "conversations",
	className: inChat4.className,
	conversations: [{ number: 4, startedAt: askedAt, questions: 1, firstQuestion: "Explain infiltration.", title: null, lastAskedAt: askedAt }],
};
const practice: KeptQuestion = { ...inChat4, mode: "practice" };

test("a failed chat lookup keeps an ordinary question in its chat unless a list for that class confirms it is gone", async (t) => {
	const current = keeping(appFolder(t));
	current.keep(inChat4);
	for (const listed of [withChat4, busy, { ...withChat4, className: "Geology", conversations: [] }]) {
		assert.deepEqual(await current.unanswered(chats({ listed, shown: busy })), inChat4);
	}
});

test("a practice problem stays on disk until its chat can be checked or confirmed gone", async (t) => {
	const folder = appFolder(t);
	const current = keeping(folder);
	current.keep(practice);
	const saved = readFileSync(questionFile(folder));
	const stopped = { shown: "stopped", message: "The tutor stopped working." } as const;
	for (const found of [
		{ listed: withChat4, shown: busy },
		{ listed: busy, shown: busy },
		{ listed: stopped, shown: busy },
		{ listed: { ...withChat4, className: "Geology", conversations: [] }, shown: busy },
		{ shown: stopped },
	]) {
		await assert.rejects(current.unanswered(chats(found)), /couldn’t check/);
		assert.deepEqual(readFileSync(questionFile(folder)), saved);
	}
	assert.deepEqual(await keeping(folder).unanswered(chats({})), practice);
});

test("when the chat and its list are unavailable a practice problem is cleared only if its whole class is confirmed gone", async (t) => {
	const folder = appFolder(t);
	const current = keeping(folder);
	current.keep(practice);
	const failed = chats({ shown: busy, listed: busy });
	await assert.rejects(current.unanswered({ ...failed, listClasses: () => Promise.resolve(busy) }), /couldn’t check/);
	assert.deepEqual(await current.unanswered(chats({})), practice);
	assert.equal(await current.unanswered({ ...failed, listClasses: () => Promise.resolve({ shown: "classes", classes: [] }) }), null);
	assert.equal(existsSync(questionFile(folder)), false);
});

test("a listed chat is checked once more for an answer saved while Fathom closed", async (t) => {
	for (const answered of [true, false]) {
		const folder = appFolder(t);
		const current = keeping(folder);
		current.keep(practice);
		let attempts = 0;
		const found = await current.unanswered({
			...chats({ listed: withChat4 }),
			showConversation: () => Promise.resolve(++attempts === 1 ? busy : repliedWith(answered ? practice.question : "Something else", askedAt).shown),
		});
		assert.equal(attempts, 2);
		assert.deepEqual(found, answered ? null : practice);
		assert.equal(existsSync(questionFile(folder)), !answered);
	}
});

test("a late check for a missing chat cannot remove the newer question or warn about the older one", async (t) => {
	for (const listed of [busy, { ...withChat4, conversations: [] }]) {
		const current = keeping(appFolder(t));
		current.keep(practice);
		const checking = Promise.withResolvers<ConversationsView>();
		const restored = current.unanswered({ ...chats({ shown: busy }), listConversations: () => checking.promise });
		current.keep(inNewChat);
		checking.resolve(listed);
		assert.equal(await restored, null);
		assert.deepEqual(await current.unanswered(chats({})), inNewChat);
	}
});

test("when its chat is gone the question comes back for a new chat and says so, but a practice problem, which needs that chat's example, does not", async (t) => {
	const gone = chats({ shown: busy, listed: { ...withChat4, conversations: [] } });
	const folder = appFolder(t);
	keeping(folder).keep(inChat4);
	assert.deepEqual(await keeping(folder).unanswered(gone), { ...inChat4, conversation: null, chatGone: true });
	keeping(folder).keep({ ...inChat4, mode: "practice" });
	assert.equal(await keeping(folder).unanswered(gone), null);
	assert.equal(existsSync(questionFile(folder)), false);
});

test("a question not found while files were being added comes back as that one", async (t) => {
	const stopped = { shown: "stopped", message: "The tutor stopped working." } as const;
	const folder = appFolder(t);
	keeping(folder).keep({ ...inChat4, notYet: true });
	assert.deepEqual(await keeping(folder).unanswered(chats({ listed: stopped, shown: stopped })), { ...inChat4, notYet: true });
	writeFileSync(questionFile(folder), readFileSync(questionFile(folder), "utf8").replace('"notYet":true', '"notYet":1'));
	assert.equal(await keeping(folder).unanswered(chats({ listed: stopped, shown: stopped })), null);
});

test("when the library cannot be read at the start, the question comes back unchanged", async (t) => {
	const stopped = { shown: "stopped", message: "The tutor stopped working." } as const;
	const folder = appFolder(t);
	for (const asked of [inNewChat, inChat4]) {
		keeping(folder).keep(asked);
		assert.deepEqual(await keeping(folder).unanswered(chats({ listed: stopped, shown: stopped })), asked);
	}
});

const lastTime = { Hydrology: "What is ba", Biology: { words: "What is a cell", files: ["d-1"] }, "Hydrology\u00001\u00000": "a", [guideKey("Hydrology", null, 5)]: guide, [guideKey("Hydrology", 1)]: guide } satisfies KeptDrafts;

test("kept words: the first class of a library", async (t) => {
	const folder = appFolder(t);
	for (const library of ["", "/scratch/other.sqlite3"]) {
		const before = keeping(folder, library);
		before.keep(inNewChat);
		void before.keepDrafts(lastTime);
		before.saveDrafts();
	}
	const kept = keeping(folder);
	assert.deepEqual(kept.drafts(), lastTime);
	kept.libraryStarted();
	assert.deepEqual(kept.drafts(), {});
	assert.equal(await kept.unanswered(chats({})), null);
	const other = keeping(folder, "/scratch/other.sqlite3");
	assert.deepEqual(other.drafts(), lastTime);
	assert.deepEqual(await other.unanswered(chats({})), inNewChat);
});

test("kept words: the first class of a library, after typing and asking", async (t) => {
	const folder = appFolder(t);
	const before = keeping(folder);
	before.keep(inNewChat);
	void before.keepDrafts(lastTime);
	before.saveDrafts();
	const kept = keeping(folder);
	const asked = { ...inNewChat, question: "What is runoff?" };
	kept.keep(asked);
	void kept.keepDrafts({ ...lastTime, Hydrology: "What is base", Rocks: "What is ba" });
	kept.libraryStarted();
	assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is base", Rocks: "What is ba" });
	assert.deepEqual(await kept.unanswered(chats({})), asked);
});

test("kept words: a question and its chat", async (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	kept.keep(inChat4);
	kept.wordsGone("Hydrology\u00005", "Biology\u00001");
	kept.wordsGone("Biology\u00004");
	kept.wordsGone("Hydrology\u0000?4");
	assert.deepEqual(await kept.unanswered(chats({})), inChat4);
	const later = keepingIn(folder, "", () => new Date("2026-12-23T09:00:00.000Z"));
	later.wordsGone("Hydrology\u00004", "Biology\u00007");
	assert.deepEqual(await kept.unanswered(chats({})), { ...inChat4, className: "Biology", conversation: 7 });
	const answered = repliedWith("What is base flow?", "2026-12-22T09:15:32.000Z").shown;
	assert.ok(answered.shown === "conversation");
	assert.equal(await kept.unanswered(chats({ shown: { ...answered, className: "Biology", conversation: 7 } })), null);
	kept.keep(inChat4);
	kept.wordsGone("Hydrology\u00004");
	assert.equal(existsSync(questionFile(folder)), false);
});

const inGeology: KeptQuestion = { ...inNewChat, className: "Geology", question: "What is a moraine?", stopped: true };
const inChat9: KeptQuestion = { ...inChat4, conversation: 9, question: "What is recharge?", stopped: true };
const three: KeptQuestions = { ...inChat4, others: [inGeology, inChat9] };

test("several questions: all come back in order, a file from an earlier Fathom still opens, and one that is gone leaves the rest", async (t) => {
	const folder = appFolder(t);
	mkdirSync(folder);
	writeFileSync(questionFile(folder), JSON.stringify({ "": { ...inNewChat, askedAt } }));
	assert.deepEqual(await keeping(folder).unanswered(chats({})), inNewChat);
	keeping(folder).keep(three);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), three);
	assert.equal((statSync(questionFile(folder)).mode & 0o777).toString(8), "600");
	keeping(folder).keep({ ...inChat4, others: [inChat9] });
	assert.deepEqual(await keeping(folder).unanswered(chats({})), { ...inChat4, others: [inChat9] });
	keeping(folder).keep(null);
	assert.equal(existsSync(questionFile(folder)), false);
});

test("several questions: a damaged one costs only itself, the latest one too", async (t) => {
	const folder = appFolder(t);
	mkdirSync(folder);
	const saved = (each: KeptQuestion): object => ({ ...each, askedAt });
	for (const [found, left] of [
		[{ ...saved(inChat4), others: [{ ...saved(inGeology), mode: "quiz" }, 7, null, saved(inChat9)] }, { ...inChat4, others: [inChat9] }],
		[{ ...saved(inChat4), question: 7, others: [saved(inGeology), saved(inChat9)] }, { ...inChat9, others: [inGeology] }],
		[{ ...saved(inChat4), others: "none" }, inChat4],
	] as const) {
		writeFileSync(questionFile(folder), JSON.stringify({ "": found }));
		assert.deepEqual(await keeping(folder).unanswered(chats({})), left);
	}
});

test("several questions: an answered one goes, and one whose chat is gone comes back for a new chat", async (t) => {
	const folder = appFolder(t);
	const both: KeptQuestions = { ...inNewChat, others: [inChat4, inChat9] };
	keeping(folder).keep(both);
	assert.deepEqual(await keeping(folder).unanswered(chats(startedWith(inNewChat.question, "2026-12-22T09:15:30+00:00"))), { ...inChat9, others: [inChat4] });
	assert.deepEqual(await keeping(folder).unanswered(chats({})), { ...inChat9, others: [inChat4] });
	const gone = await keeping(folder).unanswered(chats({ shown: busy, listed: { ...withChat4, conversations: [] } }));
	assert.deepEqual(gone, { ...inChat9, conversation: null, chatGone: true, others: [{ ...inChat4, conversation: null, chatGone: true }] });
});

test("several questions: a practice problem that cannot be checked does not hold back the others", async (t) => {
	const folder = appFolder(t);
	keeping(folder).keep({ ...practice, others: [inGeology] });
	assert.deepEqual(await keeping(folder).unanswered(chats({ listed: busy, shown: busy })), { ...practice, others: [inGeology] });
});

test("several questions: each follows its class and its chat, and goes with them", async (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	kept.keep(three);
	kept.classGone("Geology", "Rocks");
	kept.wordsGone("Hydrology\u00009", "Biology\u00002");
	assert.deepEqual(await kept.unanswered(chats({})), { ...inChat4, others: [{ ...inGeology, className: "Rocks" }, { ...inChat9, className: "Biology", conversation: 2 }] });
	kept.wordsGone("Hydrology\u00004");
	assert.deepEqual(await kept.unanswered(chats({})), { ...inChat9, className: "Biology", conversation: 2, others: [{ ...inGeology, className: "Rocks" }] });
	kept.classGone("Rocks");
	kept.classGone("Biology");
	assert.equal(existsSync(questionFile(folder)), false);
});

test("several questions: those of last time go when a library is started, and those asked since stay", async (t) => {
	const folder = appFolder(t);
	keeping(folder).keep({ ...inChat4, others: [inGeology] });
	const kept = keeping(folder);
	kept.keep({ ...inChat9, others: [inGeology, inChat4] });
	kept.libraryStarted();
	assert.deepEqual(await kept.unanswered(chats({})), inChat9);
});

test("several questions: a new one asked while the saved ones are looked up does not take the others away", async (t) => {
	const folder = appFolder(t);
	keeping(folder).keep(three);
	const current = keeping(folder);
	const loading = Promise.withResolvers<ConversationView>();
	const looked = current.unanswered({ ...chats({}), showConversation: () => loading.promise });
	current.keep(inNewChat);
	loading.resolve({ shown: "conversation", className: "Hydrology", conversation: 4, replies: [] });
	assert.deepEqual(await looked, three);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), { ...inNewChat, others: [inGeology, inChat9, inChat4] });
});

test("several questions: one asked again while the saved ones are looked up is there once, and those of a class renamed or a chat moved or deleted meanwhile come back under the new name, or not at all", async (t) => {
	const looks = (folder: string): { current: Keeping; looked: Promise<KeptQuestions | null>; found: () => void } => {
		keeping(folder).keep(three);
		const current = keeping(folder);
		const loading = Promise.withResolvers<undefined>();
		const looked = current.unanswered({ ...chats({}), showConversation: (className, conversation) => loading.promise.then(() => ({ shown: "conversation", className, conversation, replies: [] })) });
		return { current, looked, found: () => { loading.resolve(undefined); } };
	};
	const again = looks(appFolder(t));
	again.current.keep(inChat4);
	again.found();
	assert.deepEqual(await again.looked, { ...inChat9, others: [inGeology] });

	const folder = appFolder(t);
	const renamed = looks(folder);
	renamed.current.classGone("Hydrology", "Rivers");
	renamed.current.wordsGone("Rivers\u00009", "Biology\u00002");
	renamed.found();
	const after = { ...inChat4, className: "Rivers", others: [inGeology, { ...inChat9, className: "Biology", conversation: 2 }] };
	assert.deepEqual(await renamed.looked, after);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), after);

	const gone = looks(appFolder(t));
	gone.current.classGone("Hydrology");
	gone.found();
	assert.deepEqual(await gone.looked, inGeology);
});

test("several questions: keeping one more does not make the others look newly asked", async (t) => {
	const folder = appFolder(t);
	keeping(folder).keep(inChat4);
	keepingIn(folder, "", () => new Date("2026-12-23T09:00:00.000Z")).keep({ ...inGeology, others: [inChat4] });
	assert.deepEqual(await keeping(folder).unanswered(chats(repliedWith(inChat4.question, "2026-12-22T09:15:40+00:00"))), inGeology);
});

test("several questions: those that stay on their cards keep that mark, one whose mark is damaged costs only itself, and a file from before the mark opens as it was (issue 1145)", async (t) => {
	const folder = appFolder(t);
	const failed: KeptQuestions = { ...inChat4, mode: "guide", followUp: true, failed: true, onCard: true, others: [{ ...inNewChat, failed: true, onCard: true }, { ...inNewChat, className: "Geology", failed: true }] };
	keeping(folder).keep(failed);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), failed);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), failed, "and at the start after that");
	const before = { ...inChat9, askedAt, others: [{ ...inNewChat, failed: true, askedAt }, { ...inChat4, onCard: "yes", askedAt }] };
	writeFileSync(questionFile(folder), JSON.stringify({ "": before }));
	assert.deepEqual(await keeping(folder).unanswered(chats({})), { ...inChat9, others: [{ ...inNewChat, failed: true }] });
});

test("several questions: a practice problem that failed and stays on its card is kept like any other, while the library cannot be read and when a question is asked meanwhile (issue 1145)", async (t) => {
	const folder = appFolder(t);
	const onCard: KeptQuestion = { ...practice, failed: true, onCard: true };
	keeping(folder).keep(onCard);
	assert.deepEqual(await keeping(folder).unanswered(chats({ listed: busy, shown: busy })), onCard);
	const current = keeping(folder);
	const loading = Promise.withResolvers<ConversationView>();
	const looked = current.unanswered({ ...chats({}), showConversation: () => loading.promise });
	current.keep(inNewChat);
	loading.resolve({ shown: "conversation", className: "Hydrology", conversation: 4, replies: [] });
	assert.deepEqual(await looked, onCard);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), { ...inNewChat, others: [onCard] });
});

test("a practice problem that failed and was saved by an earlier Fathom, without the mark for its card, comes back on its card at every start, and one that Fathom was closed on does not (issue 1145)", async (t) => {
	for (const ended of [{ failed: true }, { notYet: true }] as const) {
		const folder = appFolder(t);
		keeping(folder).keep({ ...practice, ...ended });
		const back = await keeping(folder).unanswered(chats({}));
		assert.deepEqual(back, { ...practice, ...ended, onCard: true });
		assert.deepEqual(await keeping(folder).unanswered(chats({ listed: busy, shown: busy })), back);
	}
	const folder = appFolder(t);
	keeping(folder).keep(practice);
	assert.deepEqual(await keeping(folder).unanswered(chats({})), practice);
});

test("the same words asked in several new chats: one asked after an answer to them came in is kept with its own time, files and mode, while it is asked, once it failed, after another is removed and over the next start (issue 1145)", async (t) => {
	const at = (minutes: number): string => new Date(Date.parse("2026-12-22T09:00:00.000Z") + minutes * 60_000).toISOString();
	const first: KeptQuestion = { ...inNewChat, files: [], failed: true, onCard: true };
	const third: KeptQuestion = { ...inNewChat, files: ["watershed-notes.pdf"] };
	const failed: KeptQuestion = { ...third, failed: true };
	const alike: KeptQuestion = { ...third, files: [] };
	const until20: [number, KeptQuestions][] = [[0, first], [9, { ...inNewChat, files: [], others: [first] }], [10, first]];
	const nextStart = async (steps: [number, KeptQuestions][], answeredAt = 10): Promise<KeptQuestions | null> => {
		const folder = appFolder(t);
		let minute = 0;
		const session = keepingIn(folder, "", () => new Date(at(minute)));
		for (const [minutes, question] of [...until20, ...steps]) {
			minute = minutes;
			session.keep(question);
		}
		const restored = await keepingIn(folder, "", () => new Date(at(30))).unanswered(chats(startedWith(inNewChat.question, at(answeredAt))));
		keepingIn(folder, "", () => new Date(at(40))).keep(restored);
		assert.deepEqual(await keeping(folder).unanswered(chats(startedWith(inNewChat.question, at(answeredAt)))), restored, "the start after that");
		return restored;
	};
	assert.equal(await nextStart([]), null, "the first was asked again in another new chat and answered");
	assert.deepEqual(await nextStart([[20, { ...third, others: [first] }]]), third, "closed while the third was asked");
	assert.deepEqual(await nextStart([[20, { ...third, others: [first] }], [21, { ...failed, others: [first] }]]), failed, "it failed");
	assert.deepEqual(await nextStart([[20, { ...third, others: [first] }], [21, { ...failed, others: [first] }], [22, { ...first, others: [{ ...failed, onCard: true }] }]]), { ...failed, onCard: true }, "and is on its card");
	assert.deepEqual(await nextStart([[20, { ...alike, others: [first] }], [21, { ...alike, failed: true, others: [first] }], [22, { ...first, others: [first] }], [23, first]]), first, "it had the same files, and one of the two was removed");
	assert.deepEqual(await nextStart([[20, { ...third, others: [first] }], [21, { ...failed, others: [{ ...alike, failed: true }] }]]), failed, "it failed, and the box now holds the words of both");
	assert.deepEqual(await nextStart([[20, alike]]), alike, "closed while the first was asked again on its card");
	assert.equal(await nextStart([[20, { ...third, others: [first] }], [21, { ...failed, others: [first] }]], 22), null, "an answer that came after it still counts");
});

const chat4 = "Hydrology\u00004";
const inChat4Words = { [`${chat4}\u00000`]: "rain", [`${chat4}\u0000box`]: "It seeps", [`${chat4}\u0000guide`]: guide } satisfies KeptDrafts;
const chat40Words = { Hydrology: "What is ba", "Hydrology\u000040\u00000": "snow" };

function leftUnsure(folder: string): Keeping {
	const before = keeping(folder);
	before.keep({ ...inNewChat, others: [inChat4] });
	void before.keepDrafts({ ...chat40Words, ...inChat4Words });
	before.saveDrafts();
	before.chatLeaving(chat4);
	assert.equal((statSync(leavingFile(folder)).mode & 0o777).toString(8), "600");
	return keeping(folder);
}

test("a chat whose delete was not answered: its words and question wait until the library can be read, whatever is typed or asked meanwhile", async (t) => {
	const folder = appFolder(t);
	let next = leftUnsure(folder);
	const unread = chats({ listed: busy, shown: busy });
	for (let start = 0; start < 2; start += 1) {
		assert.deepEqual(next.drafts(), chat40Words);
		assert.deepEqual(await next.unanswered(unread), inNewChat);
		assert.deepEqual(await next.heldWords(unread), {});
		void next.keepDrafts(chat40Words);
		next.saveDrafts();
		next.keep(inNewChat);
		next = keeping(folder);
	}
	const [question, words] = await Promise.all([next.unanswered(chats({ listed: withChat4 })), next.heldWords(chats({ listed: withChat4 }))]);
	assert.deepEqual(question, { ...inNewChat, others: [inChat4] });
	assert.deepEqual(words, inChat4Words);
	assert.deepEqual(await next.heldWords(chats({ listed: withChat4 })), {});
	assert.equal(existsSync(leavingFile(folder)), false);
});

test("a chat whose delete was not answered and that is gone leaves nothing, also when its class is gone", async (t) => {
	const noClasses = { ...chats({ listed: busy, shown: busy }), listClasses: () => Promise.resolve({ shown: "classes" as const, classes: [] }) };
	for (const library of [chats({}), noClasses]) {
		const folder = appFolder(t);
		const next = leftUnsure(folder);
		assert.deepEqual(await next.heldWords(library), {});
		assert.deepEqual(await next.unanswered(chats({})), inNewChat);
		assert.deepEqual(keeping(folder).drafts(), chat40Words);
		assert.doesNotMatch(readFileSync(draftsFile(folder), "utf8"), /It seeps|rain/);
		assert.equal(existsSync(leavingFile(folder)), false);
	}
});

test("a chat whose delete was not answered: a new chat that gets its number does not get its words, and they follow a renamed class and a moved chat", async (t) => {
	const reused = appFolder(t);
	const next = leftUnsure(reused);
	next.chatMade("Hydrology\u000040");
	next.chatMade(chat4);
	assert.deepEqual(await next.heldWords(chats({ listed: withChat4 })), {});
	assert.deepEqual(keeping(reused).drafts(), chat40Words);

	const taken = leftUnsure(appFolder(t));
	taken.wordsGone("Biology\u00007", chat4);
	assert.deepEqual(await taken.heldWords(chats({ listed: withChat4 })), {});

	const followed = leftUnsure(appFolder(t));
	followed.classGone("Hydrology", "Rivers");
	followed.wordsGone("Rivers\u00004", "Biology\u00004");
	const words = await followed.heldWords(chats({ listed: { ...withChat4, className: "Biology" } }));
	assert.deepEqual(Object.keys(words).sort(), ["Biology\u00004\u00000", "Biology\u00004\u0000box", "Biology\u00004\u0000guide"]);
});

test("a chat the library said it could not delete keeps its words at once, unless an earlier delete of it was not answered", (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	void kept.keepDrafts(inChat4Words);
	kept.saveDrafts();
	const refused = kept.chatLeaving(chat4);
	refused();
	assert.deepEqual(keeping(folder).drafts(), inChat4Words);
	kept.chatLeaving(chat4);
	kept.chatLeaving(chat4)();
	assert.deepEqual(keeping(folder).drafts(), {});
	writeFileSync(leavingFile(folder), "{not json");
	assert.deepEqual(keeping(folder).drafts(), inChat4Words);
});

test("a reply read for another class or chat does not count as the answer to the kept question", async (t) => {
	const { shown } = repliedWith(inChat4.question, askedAt);
	assert.ok(shown.shown === "conversation");
	const folder = appFolder(t);
	for (const other of [{ className: "Cell Biology" }, { conversation: 5 }]) {
		keeping(folder).keep(inChat4);
		assert.deepEqual(await keeping(folder).unanswered(chats({ shown: { ...shown, ...other } })), inChat4);
	}
	assert.equal(await keeping(folder).unanswered(chats({ shown })), null);
});

const renameWords = { Hydrology: { words: "What is ba", files: ["d1"] }, ...inChat4Words, "Hydrology\u0000?7\u0000d1": "rain", "Hydrology 2": "snow" } satisfies KeptDrafts;

const listing = (...names: string[]): Parameters<Keeping["unanswered"]>[0] => ({
	...chats({}),
	listClasses: () => Promise.resolve({ shown: "classes", classes: names.map((name) => ({ name, pair: 0, files: [], pagesCited: 0 })) }),
	listConversations: (className) => Promise.resolve(names.includes(className) ? { ...withChat4, className } : busy),
});

function leftRenaming(folder: string): Keeping {
	const before = keeping(folder);
	before.keep({ ...inNewChat, others: [inChat4] });
	void before.keepDrafts(renameWords);
	before.saveDrafts();
	before.classRenaming("Hydrology", "Rivers");
	return keeping(folder);
}

const named = (words: KeptDrafts, name: string): KeptDrafts => Object.fromEntries(Object.entries(words).map(([key, draft]) => [key === "Hydrology 2" ? key : key.replace("Hydrology", name), draft]));

const underRivers = Object.fromEntries(Object.entries(renameWords).flatMap(([key, words]) => (key === "Hydrology 2" ? [] : [[key.replace("Hydrology", "Rivers"), words]])));

test("a class rename that was not answered: its words, picked files, questions and guide come back under the new name once the class has it, and are saved there", async (t) => {
	const folder = appFolder(t);
	const next = leftRenaming(folder);
	assert.deepEqual(next.drafts(), { "Hydrology 2": "snow" });
	const [question, words] = await Promise.all([next.unanswered(listing("Rivers", "Hydrology 2")), next.heldWords(listing("Rivers", "Hydrology 2"))]);
	assert.deepEqual(question, { ...inNewChat, className: "Rivers", others: [{ ...inChat4, className: "Rivers" }] });
	assert.deepEqual(words, underRivers);
	assert.equal(existsSync(leavingFile(folder)), false);
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "snow", ...underRivers });
});

test("a class rename that was not answered and not done: everything is back under the old name, and a helper left running that renames the class later loses nothing at the start after", async (t) => {
	const folder = appFolder(t);
	const next = leftRenaming(folder);
	const { "Hydrology 2": other, ...own } = renameWords;
	const [question, words] = await Promise.all([next.unanswered(listing("Hydrology")), next.heldWords(listing("Hydrology"))]);
	assert.deepEqual(question, { ...inNewChat, others: [inChat4] });
	assert.deepEqual(words, own);
	void next.keepDrafts({ ...own, Hydrology: "Typed since", "Hydrology 2": other });
	next.saveDrafts();
	assert.deepEqual(next.drafts(), { ...own, Hydrology: "Typed since", "Hydrology 2": other });
	assert.deepEqual(await keeping(folder).heldWords(listing("Rivers")), { ...underRivers, Rivers: "Typed since" });
});

test("a class rename that was not answered: everything waits while the library cannot be read, goes with a class that is gone, and a second look after it was moved takes nothing away", async (t) => {
	const folder = appFolder(t);
	const unread = { ...listing(), listClasses: () => Promise.resolve(busy) };
	const waits = leftRenaming(folder);
	assert.deepEqual(await waits.heldWords(unread), {});
	assert.deepEqual(waits.drafts(), { "Hydrology 2": "snow" });
	void waits.keepDrafts({ "Hydrology 2": "ice" });
	waits.saveDrafts();
	assert.deepEqual(await keeping(folder).heldWords(listing("Rivers")), underRivers);
	keeping(folder).classRenaming("Hydrology", "Rivers");
	assert.deepEqual(await keeping(folder).heldWords(listing("Rivers")), {});
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "ice", ...underRivers });

	const gone = appFolder(t);
	const next = leftRenaming(gone);
	assert.deepEqual(await next.heldWords(listing("Biology")), {});
	assert.equal(await keeping(gone).unanswered(listing("Biology")), null);
	assert.deepEqual(keeping(gone).drafts(), { "Hydrology 2": "snow" });
	assert.equal(existsSync(leavingFile(gone)), false);
});

test("a class rename and a delete of one of its chats that were both not answered: the chat is looked for under the class's new name", async (t) => {
	for (const there of [true, false]) {
		const folder = appFolder(t);
		const before = keeping(folder);
		void before.keepDrafts(renameWords);
		before.saveDrafts();
		before.chatLeaving(chat4);
		before.classRenaming("Hydrology", "Rivers");
		const library = listing("Rivers");
		const words = await keeping(folder).heldWords(there ? library : { ...library, listConversations: (className) => Promise.resolve({ shown: "conversations", className, conversations: [] }) });
		const left = Object.fromEntries(Object.entries(underRivers).filter(([key]) => there || !key.startsWith("Rivers\u00004\u0000")));
		assert.deepEqual(words, left);
		assert.equal(existsSync(leavingFile(folder)), false);
	}
});

test("a class rename the library answered leaves no note, and one it refused keeps the words at once", (t) => {
	const folder = appFolder(t);
	const kept = keeping(folder);
	void kept.keepDrafts(renameWords);
	kept.saveDrafts();
	kept.classRenaming("Hydrology", "Rivers")();
	assert.equal(existsSync(leavingFile(folder)), false);
	assert.deepEqual(keeping(folder).drafts(), renameWords);
	kept.classRenaming("Hydrology", "Rivers");
	kept.classGone("Hydrology", "Rivers");
	assert.equal(existsSync(leavingFile(folder)), false);
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "snow", ...underRivers });
});

test("several notes of one class's rename: everything goes to whichever new name the class has, in either order, and goes only when it has none", async (t) => {
	for (const names of [["Rivers", "Streams"], ["Streams", "Rivers"]] as const) {
		const folder = appFolder(t);
		leftRenaming(folder).classRenaming("Hydrology", "Streams");
		assert.deepEqual(await keeping(folder).heldWords(listing(names[0])), Object.fromEntries(Object.entries(named(renameWords, names[0])).filter(([key]) => key !== "Hydrology 2")));
		assert.equal(existsSync(leavingFile(folder)), false);
	}
	const folder = appFolder(t);
	leftRenaming(folder).classRenaming("Hydrology", "Streams");
	assert.deepEqual(await keeping(folder).heldWords(listing("Biology")), {});
	assert.deepEqual(keeping(folder).drafts(), { "Hydrology 2": "snow" });
});

test("a renamed class that was being renamed again: the words of both names are found under the name the class has, and the second rename is still looked for when it is not done", async (t) => {
	const start = (folder: string): Keeping => {
		const before = keeping(folder);
		void before.keepDrafts({ Hydrology: "What is ba", Rivers: "And runoff" });
		before.saveDrafts();
		before.classRenaming("Hydrology", "Rivers");
		before.classRenaming("Rivers", "Streams");
		return keeping(folder);
	};
	const done = start(appFolder(t));
	const { Streams: words } = await done.heldWords(listing("Streams"));
	assert.deepEqual(typeof words === "string" ? words.split("\n").sort() : words, ["And runoff", "What is ba"]);
	const folder = appFolder(t);
	const { Rivers: both } = await start(folder).heldWords(listing("Rivers"));
	assert.deepEqual(typeof both === "string" ? both.split("\n").sort() : both, ["And runoff", "What is ba"]);
	assert.deepEqual(await keeping(folder).heldWords(listing("Streams")), { Streams: both });

	const answered = appFolder(t);
	const live = leftRenaming(answered);
	live.classGone("Rivers", "Streams");
	assert.equal(Object.keys(await keeping(answered).heldWords(listing("Streams"))).includes("Streams"), true);
});

test("words typed in a class before its held words are handed over are saved with them, once, also when the list of classes is slow or cannot be read all session", async (t) => {
	const typed = { Hydrology: { words: "And runoff", files: [] }, [`${chat4}\u0000box`]: "Rain", [guideKey("Hydrology", null, 2)]: guide } satisfies KeptDrafts;
	const held = { ...renameWords, [guideKey("Hydrology", null, 2)]: { ...guide, words: "What is recharge?" } } satisfies KeptDrafts;
	const both = { ...held, Hydrology: { words: "What is ba\nAnd runoff", files: ["d1"] }, [`${chat4}\u0000box`]: "It seeps\nRain", [guideKey("Hydrology", null, 1)]: guide };
	const start = (folder: string): Keeping => {
		const before = keeping(folder);
		void before.keepDrafts(held);
		before.saveDrafts();
		before.classRenaming("Hydrology", "Rivers");
		return keeping(folder);
	};
	const saves = (next: Keeping): void => {
		for (let time = 0; time < 3; time += 1) {
			void next.keepDrafts({ "Hydrology 2": "snow", ...typed });
			next.saveDrafts();
		}
	};
	const onDisk = (folder: string): unknown => (JSON.parse(readFileSync(draftsFile(folder), "utf8")) as Record<string, unknown>)[""];

	const unread = appFolder(t);
	const failing = start(unread);
	assert.deepEqual(await failing.heldWords({ ...listing(), listClasses: () => Promise.resolve(busy) }), {});
	saves(failing);
	assert.deepEqual(onDisk(unread), both);
	assert.deepEqual(failing.drafts(), { "Hydrology 2": "snow" });

	for (const name of ["Hydrology", "Rivers"]) {
		const folder = appFolder(t);
		const next = start(folder);
		const listed = Promise.withResolvers<undefined>();
		const words = next.heldWords({ ...listing(name), listClasses: () => listed.promise.then(() => listing(name).listClasses()) });
		saves(next);
		assert.deepEqual(onDisk(folder), both);
		void next.keepDrafts({ "Hydrology 2": "snow", ...typed });
		listed.resolve(undefined);
		assert.deepEqual({ ...(await words), "Hydrology 2": "snow" }, named(held, name));
		assert.deepEqual(onDisk(folder), named(both, name));
	}
});

test("a note of a rename that never happened goes when another class gets that name, made or renamed, so neither class's words are touched", async (t) => {
	for (const takes of [(kept: Keeping) => { kept.classGone("Rivers"); }, (kept: Keeping) => { kept.classGone("Biology", "Rivers"); }]) {
		const folder = appFolder(t);
		const next = leftRenaming(folder);
		await next.heldWords(listing("Hydrology"));
		assert.equal(existsSync(leavingFile(folder)), true);
		takes(next);
		assert.equal(existsSync(leavingFile(folder)), false);
		void next.keepDrafts({ Hydrology: "What is ba", Rivers: "And runoff" });
		next.saveDrafts();
		assert.deepEqual(keeping(folder).drafts(), { Hydrology: "What is ba", Rivers: "And runoff" });
	}
});
