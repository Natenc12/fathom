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
} from "./contract.ts";

export type Graded = Extract<ReviewResultView, { shown: "result" }>;

export interface QuizTopic {
	id: string;
	title: string;
	scope: ReviewScope;
}

export type ReviewPhase = "starting" | "asking" | "checking" | "graded" | "writing" | "done" | "failed";

export interface ReviewSession {
	className: string;
	topic: QuizTopic | undefined;
	ticket: number;
	cards: ReviewCard[];
	total: number;
	fetching: boolean;
	gone: string | undefined;
	shortBecause: string | undefined;
	at: number;
	phase: ReviewPhase;
	results: ReviewOutcome[];
	graded: Graded | undefined;
	message: string | undefined;
	typed: string;
	outdated: ReviewClass | undefined;
}

export interface ReviewState {
	overviews: Readonly<Record<string, ReviewClass>>;
	overviewProblem: string | undefined;
	session: ReviewSession | undefined;
	ticket: number;
	adds: Readonly<Record<string, string>>;
}

export const noReview: ReviewState = {
	overviews: {},
	overviewProblem: undefined,
	session: undefined,
	ticket: 0,
	adds: {},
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
	| { kind: "end" }
	| { kind: "add"; className: string; passageId: string }
	| { kind: "added"; passageId: string; view: ReviewAddView };

export type ReviewRequest =
	| { call: "reviewOverview" }
	| { call: "startReview"; className: string; ticket: number; scope?: ReviewScope }
	| { call: "moreReview"; className: string; ticket: number; scope?: ReviewScope }
	| { call: "checkReview"; className: string; question: number; answer: string | null; ticket: number }
	| { call: "addReview"; className: string; passageId: string };

export interface ReviewStep {
	review: ReviewState;
	requests: ReviewRequest[];
}

export const noMoreLine = "No more questions could be written from your pages today.";

export const addingLine = "Adding to Review…";
export const addedLine = "Added to Review";
export const alreadyLine = "Already in Review";

export function dueIn(review: ReviewState, className: string): number {
	return review.overviews[className]?.due ?? 0;
}

export function busy(session: ReviewSession | undefined): boolean {
	return session?.phase === "starting" || session?.phase === "checking";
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

function moreFor(session: ReviewSession): ReviewRequest {
	return { call: "moreReview", className: session.className, ticket: session.ticket, ...scopeOf(session.topic) };
}

export function withoutFile(now: ReviewState, className: string, file: string): ReviewState {
	const { session } = now;
	if (session?.className !== className) {
		return now;
	}
	const answered = session.phase === "asking" ? session.at : session.at + 1;
	const cards = session.cards.filter((card, at) => at < answered || card.file !== file);
	if (session.phase === "asking" && cards.length === answered) {
		return { ...now, session: undefined };
	}
	const total = session.total - session.cards.length + cards.length;
	const gone = session.phase === "checking" && cardOf(session)?.file === file ? file : session.gone;
	const same = cards[session.at] === cardOf(session);
	return { ...now, session: { ...session, cards, total, gone, ...(same ? {} : { message: undefined, typed: "" }) } };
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

export function updateReview(now: ReviewState, message: ReviewMessage): ReviewStep {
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
				gone: undefined,
				shortBecause: undefined,
				at: 0,
				phase: "starting",
				results: [],
				graded: undefined,
				message: undefined,
				typed: "",
				outdated: undefined,
			};
			return {
				review: { ...now, ticket, session: started },
				requests: [{ call: "startReview", className: message.className, ticket, ...scopeOf(message.topic) }],
			};
		}
		case "started": {
			if (!inSession(session, message.ticket) || session.phase !== "starting") {
				return { review: now, requests: [] };
			}
			const { view } = message;
			if (view.shown === "problem" || view.shown === "stopped") {
				return { review: { ...now, session: { ...session, phase: "failed", message: view.message } }, requests: [] };
			}
			if (view.cards.length === 0) {
				return {
					review: { ...now, session: { ...session, phase: "done", message: view.trouble === null ? undefined : noMoreLine } },
					requests: [refreshed],
				};
			}
			return { review: { ...now, session: { ...session, cards: view.cards, total: Math.max(view.total, view.cards.length), phase: "asking", message: undefined } }, requests: [refreshed] };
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
				review: { ...now, session: { ...session, phase: "checking", message: undefined } },
				requests: [{ call: "checkReview", className: session.className, question: card.id, answer, ticket: session.ticket }],
			};
		}
		case "graded": {
			if (!inSession(session, message.ticket) || session.phase !== "checking") {
				return { review: now, requests: [] };
			}
			const { view } = message;
			if (view.shown === "problem" || view.shown === "stopped") {
				const asking: ReviewState = { ...now, session: { ...session, phase: "asking", gone: undefined, message: view.message } };
				return { review: session.gone === undefined ? asking : withoutFile(asking, session.className, session.gone), requests: [] };
			}
			const asking = !session.fetching && session.cards.length < session.total && session.at + 1 === session.cards.length;
			return {
				review: {
					...now,
					session: {
						...session,
						phase: "graded",
						graded: view,
						results: [...session.results, view.outcome],
						outdated: now.overviews[session.className],
						message: undefined,
						fetching: session.fetching || asking,
					},
				},
				requests: [refreshed, ...(asking ? [moreFor(session)] : [])],
			};
		}
		case "more": {
			if (!inSession(session, message.ticket) || !session.fetching) {
				return { review: now, requests: [] };
			}
			const { view } = message;
			const card = view.shown === "more" ? view.card : null;
			if (card !== null) {
				const grown = { ...session, cards: [...session.cards, card], fetching: false };
				return {
					review: { ...now, session: session.phase === "writing" ? { ...grown, at: session.at + 1, phase: "asking", graded: undefined } : grown },
					requests: [refreshed],
				};
			}
			const because = view.shown === "more" ? noMoreLine : view.message;
			const shorter = { ...session, total: session.cards.length, fetching: false, shortBecause: because };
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
				return { review: { ...now, session: { ...moving, at: session.at + 1, phase: "asking", graded: undefined } }, requests: [] };
			}
			if (session.fetching || session.cards.length < session.total) {
				return { review: { ...now, session: { ...moving, phase: "writing", fetching: true } }, requests: session.fetching ? [] : [moreFor(session)] };
			}
			return { review: { ...now, session: { ...moving, phase: "done", graded: undefined, message: session.shortBecause } }, requests: [refreshed] };
		}
		case "end":
			return session === undefined || busy(session) ? { review: now, requests: [] } : { review: { ...now, session: undefined }, requests: [refreshed] };
		case "add": {
			if (message.passageId in now.adds && now.adds[message.passageId] === addingLine) {
				return { review: now, requests: [] };
			}
			return {
				review: { ...now, adds: { ...now.adds, [message.passageId]: addingLine } },
				requests: [{ call: "addReview", className: message.className, passageId: message.passageId }],
			};
		}
		case "added": {
			const { view } = message;
			const line = view.shown === "added" ? (view.added ? addedLine : alreadyLine) : view.message;
			return {
				review: { ...now, adds: { ...now.adds, [message.passageId]: line } },
				requests: view.shown === "added" ? [refreshed] : [],
			};
		}
	}
}
