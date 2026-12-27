import type {
	ReviewAddView,
	ReviewCard,
	ReviewClass,
	ReviewMoreView,
	ReviewOutcome,
	ReviewOverviewView,
	ReviewResultView,
	ReviewScope,
	ReviewStartView,
	ReviewWork,
} from "./contract.ts";

export type Graded = Extract<ReviewResultView, { shown: "result" }>;

export interface QuizTopic {
	title?: string;
	scope: ReviewScope;
}

export type ReviewPhase = "starting" | "asking" | "checking" | "graded" | "writing" | "done" | "failed";

interface FileChange {
	id: string;
	from: string | undefined;
	to: string | undefined;
}

export interface ReviewSession {
	className: string;
	topic: QuizTopic | undefined;
	ticket: number;
	cards: ReviewCard[];
	total: number;
	fetching: boolean;
	changesWhileWaiting: FileChange[];
	currentFileDeleted: boolean;
	shortBecause: string | undefined;
	at: number;
	phase: ReviewPhase;
	results: ReviewOutcome[];
	graded: Graded | undefined;
	stopping: ReviewStop | undefined;
	stopRefused?: string | undefined;
	message: string | undefined;
	signedOut?: true | undefined;
	again?: true;
	typed: string;
	outdated: ReviewClass | undefined;
}

export interface ReviewState {
	overviews: Readonly<Record<string, ReviewClass>>;
	overviewProblem: string | undefined;
	session: ReviewSession | undefined;
	aside: readonly ReviewSession[];
	stopped: ReviewSession[];
	ticket: number;
	adds: Readonly<Record<string, string>>;
	adding: Readonly<Record<string, Adding>>;
}

export const noReview: ReviewState = {
	overviews: {},
	overviewProblem: undefined,
	session: undefined,
	aside: [],
	stopped: [],
	ticket: 0,
	adds: {},
	adding: {},
};

export type ReviewMessage =
	| { kind: "overview"; view: ReviewOverviewView }
	| { kind: "begin"; className: string; topic?: QuizTopic }
	| { kind: "started"; ticket: number; view: ReviewStartView }
	| { kind: "typed"; answer: string }
	| { kind: "answer"; answer: string | null }
	| { kind: "graded"; ticket: number; view: ReviewResultView }
	| { kind: "more"; ticket: number; view: ReviewMoreView }
	| { kind: "next" }
	| { kind: "stopCheck" }
	| { kind: "end" }
	| { kind: "add"; className: string; passageId: string }
	| { kind: "stopAdd"; className: string; passageId: string; reply: number }
	| { kind: "added"; className: string; passageId: string; view: ReviewAddView };

export interface ReviewStop {
	call: "stopReview";
	work: ReviewWork;
	className: string;
}

export interface AddStop {
	call: "stopAddReview";
	className: string;
	passageId: string;
}

export interface Adding {
	className: string;
	stopping: AddStop | undefined;
	stopRefused?: string | undefined;
}

export type ReviewRequest =
	| { call: "reviewOverview" }
	| { call: "startReview"; className: string; ticket: number; scope?: ReviewScope }
	| { call: "moreReview"; className: string; ticket: number; scope?: ReviewScope }
	| { call: "checkReview"; className: string; question: number; passageId: string; answer: string | null; ticket: number }
	| ReviewStop
	| AddStop
	| { call: "addReview"; className: string; passageId: string };

export interface ReviewStep {
	review: ReviewState;
	requests: ReviewRequest[];
}

export const noMoreLine = "No more questions could be written from your pages today.";
export const tryAgainLine = "No question could be written from the pages Fathom tried. Try again.";
export const tryMoreLine = "No other question could be written from the pages Fathom tried this time.";

export const addingLine = "Adding to Review…";

export const addedLine = "Added to Review";
export const alreadyLine = "Already in Review";

export function addKey(className: string, passageId: string): string {
	return `${className}\u0000${passageId}`;
}

export function addUnderWay({ adding }: ReviewState, className: string, passageId: string): string | undefined {
	return Object.keys(adding).find((key) => adding[key]?.className === className && key.endsWith(`\u0000${passageId}`));
}

export function busy(session: ReviewSession | undefined): boolean {
	return session?.phase === "starting" || session?.phase === "checking";
}

export function halfTyped(session: ReviewSession): boolean {
	return session.phase === "asking" && session.typed.trim() !== "";
}

function setAside({ session, aside }: ReviewState, className: string): readonly ReviewSession[] {
	const keeps = session !== undefined && (session.className !== className || halfTyped(session));
	return keeps ? [...aside, session] : aside;
}

export function takenUp(now: ReviewState, session: ReviewSession): ReviewState {
	return session === now.session ? now : { ...now, session, aside: setAside(now, session.className).filter((each) => each !== session) };
}

export function takenUpIn(now: ReviewState, className: string): ReviewState {
	const session = now.session?.className === className ? undefined : now.aside.findLast((each) => each.className === className);
	return session === undefined ? now : takenUp(now, session);
}

export function changeSessions(now: ReviewState, change: (session: ReviewSession) => ReviewSession | undefined): ReviewState {
	return { ...now, session: now.session === undefined ? undefined : change(now.session), aside: now.aside.flatMap((each) => change(each) ?? []), stopped: now.stopped.flatMap((each) => change(each) ?? []) };
}

export function writingAgain(now: ReviewState, stop: ReviewStop, stopRefused: string): ReviewState | undefined {
	const { session, aside } = now;
	const stopped = now.stopped.find((each) => each.stopping === stop);
	if (stopped === undefined || [session, ...aside].some((each) => each?.className === stopped.className)) {
		return undefined;
	}
	const back: ReviewSession = { ...stopped, stopping: undefined, stopRefused };
	return { ...now, stopped: now.stopped.filter((each) => each !== stopped), ...(session === undefined ? { session: back } : { aside: [...aside, back] }) };
}

export function needsSignIn(session: ReviewSession | undefined): boolean {
	return session?.signedOut === true && session.message !== undefined;
}

export function hidesSignInBanner(session: ReviewSession | undefined): boolean {
	return needsSignIn(session) || (session?.signedOut === true && session.phase === "checking");
}

export function cardOf(session: ReviewSession): ReviewCard | undefined {
	return session.cards[session.at];
}

export function remembered(session: ReviewSession): number {
	return session.results.filter((each) => each === "remembered").length;
}

export function dayWords(days: number): string {
	return days === 1 ? "tomorrow" : `in ${String(days)} days`;
}

export function wholeFile(file: string, documentId: string, pages: number): QuizTopic {
	return { scope: { file, documentId, firstPage: 1, lastPage: pages } };
}

export function gradeLine({ outcome, days }: Graded): string {
	return `${outcome === "remembered" ? "Remembered" : "Not yet"} \u00b7 back ${dayWords(days)}`;
}

function moreFor(session: ReviewSession): ReviewRequest {
	return { call: "moreReview", className: session.className, ticket: session.ticket, ...scopeOf(session.topic) };
}

function matches(change: FileChange, file: string, documentId?: string): boolean {
	return documentId === undefined ? file === change.from : documentId === change.id;
}

function fileAfter(original: string, documentId: string | undefined, changes: FileChange[]): { file: string; deleted: boolean } {
	let file = original;
	for (const change of changes) {
		if (matches(change, file, documentId)) {
			if (change.to === undefined) {
				return { file, deleted: true };
			}
			file = change.to;
		}
	}
	return { file, deleted: false };
}

function arrived(card: ReviewCard, changes: FileChange[]): ReviewCard | undefined {
	const { file, deleted } = fileAfter(card.file, card.documentId, changes);
	return deleted ? undefined : file === card.file ? card : { ...card, file };
}

function onFile(topic: QuizTopic | undefined, file: string | undefined): QuizTopic | undefined {
	return topic === undefined || file === undefined || topic.scope.file === file ? topic : { ...topic, scope: { ...topic.scope, file } };
}

function askingAt(session: ReviewSession, at: number): ReviewSession {
	const topic = onFile(session.topic, session.cards[at]?.file);
	return { ...session, at, topic, phase: "asking", currentFileDeleted: false, graded: undefined };
}

function withRemainingCards(session: ReviewSession, cards: ReviewCard[]): ReviewSession | undefined {
	if (session.phase === "asking" && cards.length === session.at) {
		return undefined;
	}
	const total = session.total - session.cards.length + cards.length;
	const same = cards[session.at] === cardOf(session);
	return { ...session, cards, total, ...(same ? {} : { message: undefined, typed: "" }) };
}

function lastInTopic(session: ReviewSession): ReviewSession {
	const cards = session.cards.slice(0, session.at + 1);
	const phase = session.phase === "writing" ? "done" : session.phase;
	return { ...session, cards, total: cards.length, fetching: false, currentFileDeleted: true, phase };
}

export function changeReviewFile(now: ReviewState, className: string, change: FileChange): ReviewState {
	const changed = changeSessions(now, (session) => (session.className === className ? changeSessionFile(session, change) : session));
	const same = (before: readonly ReviewSession[], after: readonly ReviewSession[]): boolean => after.length === before.length && after.every((each, at) => each === before[at]);
	return changed.session === now.session && same(now.stopped, changed.stopped) && same(now.aside, changed.aside) ? now : changed;
}

function changeSessionFile(session: ReviewSession, change: FileChange): ReviewSession | undefined {
	const { topic, graded, at } = session;
	const { to } = change;
	const affected = (source: Pick<ReviewCard, "file" | "documentId">): boolean => matches(change, source.file, source.documentId);
	const current = cardOf(session) ?? topic?.scope;
	const active = !session.currentFileDeleted && current !== undefined && affected(current);
	const waiting = busy(session) || session.fetching;
	if (!waiting && !active && !session.cards.some(affected)) {
		return session;
	}
	const changed = waiting ? { ...session, changesWhileWaiting: [...session.changesWhileWaiting, change] } : session;
	if (to !== undefined) {
		const firstLive = session.currentFileDeleted ? at + 1 : at;
		const cards = session.cards.map((card, index) => index >= firstLive && affected(card) ? { ...card, file: to } : card);
		return {
			...changed,
			cards,
			topic: active ? onFile(topic, to) : topic,
			graded: active && graded !== undefined ? { ...graded, file: to } : graded,
		};
	}
	if (active && topic !== undefined && session.phase !== "starting") {
		const close = session.phase === "asking" || session.phase === "failed" || session.again === true;
		return close ? undefined : lastInTopic(changed);
	}
	const answered = session.phase === "asking" ? at : at + 1;
	const cards = session.cards.filter((card, index) => index < answered || !affected(card));
	const currentFileDeleted = session.currentFileDeleted || (session.phase !== "asking" && active);
	return withRemainingCards({ ...changed, currentFileDeleted }, cards);
}

function withGrade(session: ReviewSession, result: Graded): ReviewSession {
	const { file, deleted } = fileAfter(result.file, cardOf(session)?.documentId, session.changesWhileWaiting);
	const { topic } = session;
	const checked: ReviewSession = {
		...session,
		graded: { ...result, file },
		currentFileDeleted: deleted,
		changesWhileWaiting: [],
		cards: session.cards.map((card, at) => at === session.at && card.file !== file ? { ...card, file } : card),
		topic: onFile(topic, file),
	};
	return deleted && topic !== undefined ? lastInTopic(checked) : checked;
}

function inSession(session: ReviewSession | undefined, ticket: number): session is ReviewSession {
	return session?.ticket === ticket;
}

const refreshed: ReviewRequest = { call: "reviewOverview" };

function scopeOf(topic: QuizTopic | undefined): { scope?: ReviewScope } {
	return topic === undefined ? {} : { scope: topic.scope };
}

function outOfDate(session: ReviewSession | undefined, classes: ReviewClass[]): boolean {
	return session?.phase === "done" && session.topic === undefined && session.cards.length === 0 && classes.some((each) => each.name === session.className && each.due > 0);
}

function withoutAnswered(session: ReviewSession, question: number, stop: ReviewStop): ReviewSession | undefined {
	if (session.phase === "checking" && cardOf(session)?.id === question) {
		return { ...session, stopping: session.stopping ?? stop, currentFileDeleted: true };
	}
	const answered = session.phase === "asking" ? session.at : session.at + 1;
	const cards = session.cards.filter((card, at) => at < answered || card.id !== question);
	return cards.length === session.cards.length ? session : withRemainingCards(session, cards);
}

function without<Value>(record: Readonly<Record<string, Value>>, gone: string): Record<string, Value> {
	return Object.fromEntries(Object.entries(record).filter(([key]) => key !== gone));
}

export function sessionWith(now: ReviewState, ticket: number): ReviewSession | undefined {
	return [now.session, ...now.aside].find((each) => each?.ticket === ticket);
}

export function updateReview(now: ReviewState, message: ReviewMessage): ReviewStep {
	const step = updateNamed(now, message);
	if (message.kind !== "graded" || message.view.shown !== "result") {
		return step;
	}
	const { question } = message.view;
	const graded = sessionWith(now, message.ticket);
	if (graded !== undefined && step.review === now) {
		return step;
	}
	const className = graded?.className ?? message.view.className;
	const asksAgain = (session: ReviewSession): boolean => session.className === className && session.ticket !== message.ticket;
	const stop: ReviewStop = { call: "stopReview", className, work: "check" };
	const checkedAgain = [now.session, ...now.aside].some((each) => each !== undefined && asksAgain(each) && each.phase === "checking" && each.stopping === undefined && cardOf(each)?.id === question);
	return {
		review: changeSessions(step.review, (session) => (asksAgain(session) ? withoutAnswered(session, question, stop) : session)),
		requests: [...(checkedAgain ? [stop] : []), ...step.requests, ...(graded === undefined ? [refreshed] : [])],
	};
}

function updateNamed(now: ReviewState, message: ReviewMessage): ReviewStep {
	const waiting = "ticket" in message ? now.aside.find((each) => each.ticket === message.ticket) : undefined;
	if (waiting === undefined) {
		return updateCurrent(now, message);
	}
	const { review, requests } = updateCurrent({ ...now, session: waiting }, message);
	return { review: { ...review, session: now.session, aside: now.aside.flatMap((each) => (each === waiting ? (review.session ?? []) : each)) }, requests };
}

function updateCurrent(now: ReviewState, message: ReviewMessage): ReviewStep {
	const { session } = now;
	switch (message.kind) {
		case "overview":
			return message.view.shown === "overview"
				? {
						review: {
							...now,
							overviews: Object.fromEntries(message.view.classes.map((each) => [each.name, each])),
							overviewProblem: undefined,
							session: outOfDate(session, message.view.classes) ? undefined : session,
						},
						requests: [],
					}
				: { review: { ...now, overviewProblem: message.view.message }, requests: [] };
		case "begin": {
			if (session?.phase === "checking" || (session?.phase === "starting" && session.className === message.className)) {
				return { review: now, requests: [] };
			}
			const ticket = now.ticket + 1;
			const started: ReviewSession = {
				className: message.className,
				topic: message.topic,
				ticket,
				cards: [],
				total: 0,
				fetching: false,
				changesWhileWaiting: [],
				currentFileDeleted: false,
				shortBecause: undefined,
				at: 0,
				phase: "starting",
				results: [],
				graded: undefined,
				stopping: undefined,
				message: undefined,
				typed: "",
				outdated: undefined,
			};
			const aside = setAside(now, message.className);
			const dropped = session?.fetching === true && !aside.includes(session);
			return {
				review: { ...now, ticket, session: started, aside },
				requests: [...(dropped ? [{ call: "stopReview", className: session.className, work: "more" } as const] : []), { call: "startReview", className: message.className, ticket, ...scopeOf(message.topic) }],
			};
		}
		case "started": {
			if (now.stopped.some((each) => each.ticket === message.ticket)) {
				return { review: { ...now, stopped: now.stopped.filter((each) => each.ticket !== message.ticket) }, requests: [] };
			}
			if (!inSession(session, message.ticket) || session.phase !== "starting") {
				return { review: now, requests: [] };
			}
			const { view } = message;
			if (session.currentFileDeleted && (view.shown !== "started" || view.cards.length === 0)) {
				return { review: { ...now, session: undefined }, requests: [refreshed] };
			}
			if (view.shown === "problem" || view.shown === "stopped") {
				return { review: { ...now, session: { ...session, phase: "failed", message: view.message } }, requests: [] };
			}
			if (view.cards.length === 0 && view.again === true) {
				return { review: { ...now, session: { ...session, phase: "done", again: true, message: tryAgainLine } }, requests: [refreshed] };
			}
			if (view.cards.length === 0) {
				return {
					review: { ...now, session: { ...session, phase: "done", message: view.trouble === null ? undefined : noMoreLine } },
					requests: [refreshed],
				};
			}
			const cards = view.cards.flatMap((card) => arrived(card, session.changesWhileWaiting) ?? []);
			if (cards.length === 0) {
				return { review: { ...now, session: undefined }, requests: [refreshed] };
			}
			const total = cards.length + Math.max(0, view.total - view.cards.length);
			return { review: { ...now, session: askingAt({ ...session, cards, changesWhileWaiting: [], total }, 0) }, requests: [refreshed] };
		}
		case "typed":
			if (session?.phase !== "asking") {
				return { review: now, requests: [] };
			}
			return { review: { ...now, session: { ...session, typed: message.answer } }, requests: [] };
		case "answer": {
			const card = session === undefined ? undefined : cardOf(session);
			if (session === undefined || card === undefined || session.phase !== "asking") {
				return { review: now, requests: [] };
			}
			const answer = message.answer === null || message.answer.trim() === "" ? null : message.answer;
			if (answer === null && message.answer !== null) {
				return { review: now, requests: [] };
			}
			return {
				review: { ...now, session: { ...session, phase: "checking", stopping: undefined, stopRefused: undefined, message: undefined } },
				requests: [{ call: "checkReview", className: session.className, question: card.id, passageId: card.passageId, answer, ticket: session.ticket }],
			};
		}
		case "graded": {
			if (!inSession(session, message.ticket) || session.phase !== "checking") {
				return { review: now, requests: [] };
			}
			const { view } = message;
			if (view.shown !== "result") {
				const asking: ReviewSession = { ...session, signedOut: undefined, phase: "asking", currentFileDeleted: false, changesWhileWaiting: [], message: view.shown === "cancelled" ? undefined : view.message };
				const next = session.currentFileDeleted ? withRemainingCards(asking, session.cards.filter((_, at) => at !== session.at)) : asking;
				return { review: { ...now, session: next }, requests: [] };
			}
			const checked = withGrade(session, view);
			const asking = !checked.fetching && checked.cards.length < checked.total && checked.at + 1 === checked.cards.length;
			return {
				review: {
					...now,
					session: {
						...checked,
						signedOut: undefined,
						phase: "graded",
						results: [...session.results, view.outcome],
						outdated: now.overviews[session.className],
						message: undefined,
						fetching: checked.fetching || asking,
					},
				},
				requests: [refreshed, ...(asking ? [moreFor(checked)] : [])],
			};
		}
		case "more": {
			if (!inSession(session, message.ticket) || !session.fetching) {
				return { review: now, requests: [] };
			}
			const { view } = message;
			const card = view.shown === "more" && view.card !== null ? arrived(view.card, session.changesWhileWaiting) : undefined;
			if (card !== undefined) {
				const grown = { ...session, cards: [...session.cards, card], fetching: false, changesWhileWaiting: [] };
				return {
					review: { ...now, session: session.phase === "writing" ? askingAt(grown, session.at + 1) : grown },
					requests: [refreshed],
				};
			}
			const because = view.shown !== "more" ? view.message : view.card !== null ? undefined : view.again === true ? tryMoreLine : noMoreLine;
			const shorter = { ...session, total: session.cards.length, fetching: false, changesWhileWaiting: [], shortBecause: because };
			return session.phase === "writing"
				? { review: { ...now, session: { ...shorter, phase: "done", graded: undefined, message: because } }, requests: [refreshed] }
				: { review: { ...now, session: shorter }, requests: [] };
		}
		case "next": {
			if (session?.phase !== "graded") {
				return { review: now, requests: [] };
			}
			const moving = { ...session, typed: "" };
			if (session.at + 1 < session.cards.length) {
				return { review: { ...now, session: askingAt(moving, session.at + 1) }, requests: [] };
			}
			if (session.fetching || session.cards.length < session.total) {
				return { review: { ...now, session: { ...moving, phase: "writing", fetching: true } }, requests: session.fetching ? [] : [moreFor(session)] };
			}
			return { review: { ...now, session: { ...moving, phase: "done", graded: undefined, message: session.shortBecause } }, requests: [refreshed] };
		}
		case "stopCheck": {
			if (session?.phase !== "checking" || session.stopping !== undefined) {
				return { review: now, requests: [] };
			}
			const stopping: ReviewStop = { call: "stopReview", className: session.className, work: "check" };
			return { review: { ...now, session: { ...session, stopping } }, requests: [stopping] };
		}
		case "end": {
			if (session === undefined) {
				return { review: now, requests: [] };
			}
			if (session.phase === "starting") {
				const stopping: ReviewStop = { call: "stopReview", className: session.className, work: "start" };
				return { review: { ...now, session: undefined, stopped: [...now.stopped, { ...session, stopping }] }, requests: [stopping, refreshed] };
			}
			const work = session.phase === "checking" ? "check" : session.fetching ? "more" : undefined;
			return { review: { ...now, session: undefined }, requests: [...(work === undefined ? [] : [{ call: "stopReview", className: session.className, work } as const]), refreshed] };
		}
		case "add": {
			const key = addKey(message.className, message.passageId);
			if (now.adds[key] === addingLine) {
				return { review: now, requests: [] };
			}
			return {
				review: { ...now, adds: { ...now.adds, [key]: addingLine }, adding: { ...now.adding, [key]: { className: message.className, stopping: undefined } } },
				requests: [{ call: "addReview", className: message.className, passageId: message.passageId }],
			};
		}
		case "stopAdd": {
			const { passageId } = message;
			const key = addKey(message.className, passageId);
			const under = now.adding[key];
			if (under === undefined || under.stopping !== undefined) {
				return { review: now, requests: [] };
			}
			const stopping: AddStop = { call: "stopAddReview", className: under.className, passageId };
			return { review: { ...now, adding: { ...now.adding, [key]: { ...under, stopping } } }, requests: [stopping] };
		}
		case "added": {
			const { view } = message;
			const key = addUnderWay(now, message.className, message.passageId) ?? addKey(message.className, message.passageId);
			const adding = without(now.adding, key);
			if (view.shown === "cancelled") {
				return { review: { ...now, adds: without(now.adds, key), adding }, requests: [] };
			}
			const line = view.shown === "added" ? (view.added ? addedLine : alreadyLine) : view.message;
			return {
				review: { ...now, adds: { ...now.adds, [key]: line }, adding },
				requests: view.shown === "added" ? [refreshed] : [],
			};
		}
	}
}
