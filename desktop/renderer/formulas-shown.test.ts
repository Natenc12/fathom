import assert from "node:assert/strict";
import { test } from "node:test";
import type { GuideHint, SavedReply } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { opening, update } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

type Child = Node | string;

function nodes(node: Child, wanted: (each: Node) => boolean): Node[] {
	return typeof node === "string" ? [] : [...(wanted(node) ? [node] : []), ...node.children.flatMap((child) => nodes(child, wanted))];
}

function withClass(node: Node, name: string): Node[] {
	return nodes(node, (each) => (each.attrs["class"] ?? "").split(" ").includes(name));
}

function only(found: Node[]): Node {
	const [first] = found;
	assert.ok(first && found.length === 1, `expected one node, found ${String(found.length)}`);
	return first;
}

function readable(node: Child): string {
	if (typeof node === "string") {
		return node;
	}
	const words = node.children.map(readable).join("");
	return node.attrs["role"] === "tooltip" ? "" : node.tag === "math" ? `{${words}}` : node.attrs["class"] === "cite" ? `<${words}>` : words;
}

function run(start: Workspace, ...messages: Message[]): { workspace: Workspace; requests: Request[] } {
	return messages.reduce<{ workspace: Workspace; requests: Request[] }>(
		({ workspace, requests }, message) => {
			const step = update(workspace, message);
			return { workspace: step.workspace, requests: [...requests, ...(step.requests ?? [])] };
		},
		{ workspace: start, requests: [] },
	);
}

const inHydrology = run(opening, { kind: "classes", view: given.library }, { kind: "pick", className: given.hydrology }).workspace;
const after = (reply: SavedReply): Workspace => run(inHydrology, { kind: "asked", view: given.answered(reply) }).workspace;
const paragraphs = (reply: SavedReply): string[] => withClass(view(after(reply)), "text").map(readable);
const announced = (now: Workspace): string => readable(only(nodes(view(now), (each) => each.key === "announcement")));

test("formulas in an answer are drawn, in a line, in a list and spread over lines, with the source buttons after them", () => {
	const answer = String.raw`The mean is \(\bar{x}\) [1].

\[
  f(x) = \frac{1}{2}
\] [1][2].

- One \(p\) [2]
- Two
  \[ q = 1 - p \]`;
	const reply = { ...given.grounded, answer };

	assert.deepEqual(paragraphs(reply), ["The mean is {x‾}<1>.", "{f(x)=12.}<1><2>", "One {p}<2>", "Two{q=1−p}"]);
	const display = only(withClass(view(after(reply)), "display").filter((each) => withClass(each, "cite").length > 0));
	assert.deepEqual(withClass(display, "cite").map((each) => each.attrs["aria-label"]), ["Source 1: watershed-notes.pdf, page 3", "Source 2: groundwater-week-5.pptx, slide 7"]);
});

test("Copy gives the answer with its LaTeX, so it pastes as a formula where LaTeX is understood", () => {
	const answer = String.raw`The mean is \(\bar{x}\) [1].`;
	const [copy] = run(after({ ...given.grounded, answer }), { kind: "copy", reply: 0 }).requests;
	assert.ok(copy?.call === "copy" && copy.text.startsWith(answer));
});

test("brackets inside a formula keep the count, so the right number after it opens the right source, and a source written inside one is moved after it", () => {
	const reply = { ...given.grounded, answer: String.raw`Take \(x[1] + y\) and scores[2] [2], then \(z = 3 [1]\).`, plainBrackets: [0, 1] };
	assert.deepEqual(paragraphs(reply), ["Take {x[1]+y} and scores[2]<2>, then {z=3}<1>."]);
});

test("money, brackets and answers from before formulas look as they did, and code keeps the marks it is written with", () => {
	const old = "It costs $5 and $10 (or so): f(x) = 1/(σ√(2π)) · e^(−(x − μ)²/(2σ²)) [1]";
	assert.deepEqual(paragraphs({ ...given.grounded, answer: old }), [old.replace(" [1]", "<1>")]);
	assert.deepEqual(withClass(view(after(given.grounded)), "formula"), []);

	const code = String.raw`print("\(x\)") [1]`;
	const shown = view(after({ ...given.grounded, answer: `Run:\n\n\`\`\`\n${code}\n\`\`\`` }));
	assert.equal(readable(only(withClass(shown, "code"))), code.replace(" [1]", "<1>"));
});

test("code between backticks and brackets that are not a formula's stay as Claude wrote them", () => {
	const answer = String.raw`Match \`\(\d{3}\) \d{3}-\d{4}\` or \`sed 's/\(foo\)bar/\1/'\` or \`\[[0-9]+\]\` [1]. See \[1\] Smith.`;
	const shown = view(after({ ...given.grounded, answer }));
	assert.deepEqual(withClass(shown, "formula"), []);
	assert.deepEqual(withClass(shown, "text").map(readable), [answer.replace(" [1].", "<1>.")]);
});

test("a formula Claude marks another way is drawn too, and money is not taken for one", () => {
	const answer = String.raw`So $\frac{1}{2}$ of $5 or $10 [1].

$$
p = \frac{a}{b}
$$

\begin{align}
a &= b \\
c &= d
\end{align}

And \[ x = \begin{cases} 1 & \text{if \(x > 0\)} \\ 0 & \text{else} \end{cases} \] at last.`;
	const shown = view(after({ ...given.grounded, answer }));
	assert.equal(withClass(shown, "formula").length, 4);
	assert.equal(withClass(shown, "display").length, 3);
	const [first = ""] = withClass(shown, "text").map(readable);
	assert.equal(first, "So {12} of $5 or $10<1>.");
	assert.doesNotMatch(withClass(shown, "text").map(readable).join(" "), /[\\]|\$\$/);
});

test("a source written alone in a paragraph under a formula stands beside it, like one written right after it", () => {
	const under = String.raw`So:

\[ p = \frac{a}{b} \]

[1][2]

Then more [2].`;
	const beside = under.replace("\\]\n\n[1]", "\\] [1]");
	assert.deepEqual(paragraphs({ ...given.grounded, answer: under }), paragraphs({ ...given.grounded, answer: beside }));
	const display = only(withClass(view(after({ ...given.grounded, answer: under })), "display"));
	assert.equal(withClass(display, "cite").length, 2);
});

test("the source button and the full stop after a formula stay with its last part when it goes on to a new line", () => {
	const shown = view(after({ ...given.grounded, answer: String.raw`The list is (\(S = \{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15\}\) [1][2]). And so on.` }));
	const end = readable(only(withClass(shown, "formula-end")));
	assert.match(end, /^\(\{S=\}/);
	assert.match(end, /\{15\}\}<1><2>\)\.$/);
	assert.equal(readable(only(withClass(shown, "text"))).endsWith("<2>). And so on."), true);
});

test("a formula that cannot be drawn is read as text in its place, with the words around it", () => {
	assert.deepEqual(paragraphs({ ...given.grounded, answer: String.raw`Use \(\frac{1}{2} \nosuch\) here [1].` }), ["Use 1/2 nosuch here<1>."]);
});

test("a worked example draws its formulas, and a step shown by the button is said in words with no backslashes", () => {
	const base = given.solvedExample.example ?? assert.fail("no example");
	const example = {
		...base,
		problem: { text: String.raw`Find \(\binom{4}{2}\).`, citations: [1] },
		steps: [{ text: String.raw`Write \[ \frac{4!}{2!\,2!} \]`, citations: [1] }, { text: String.raw`Divide \(\frac{24}{4}\).`, citations: [1] }],
		answer: { text: String.raw`\(6\)`, citations: [1] },
	};
	const now = after({ ...given.solvedExample, example });
	const two = run(now, { kind: "reveal", reply: 0 }).workspace;
	const words = withClass(view(two), "text").map(readable);
	assert.ok(words.includes("Find {(42)}.<1>") && words.includes("Write{4!2!2!}<1>") && words.includes("Divide {244}.<1>"), words.join("\n"));
	assert.equal(announced(two), "Step 2: Divide 24/4.");
	assert.equal(announced(run(now, { kind: "reveal", reply: 0, all: true }).workspace), "Answer: 6");

	const checked: Message = { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict: "not yet", feedback: String.raw`Look at \(\frac{4!}{2!}\) again.` } };
	const wrong = run(now, { kind: "check", reply: 0, answer: "3" }, checked).workspace;
	assert.equal(readable(only(withClass(view(wrong), "try-result"))), "Not yet. Look at {4!2!} again.");
	assert.equal(announced(wrong), "Not yet. Look at (4!)/(2!) again.");
});

test("Guide me draws formulas in the hint, the question, the choices and the steps before, names a choice in words, and sends it as Claude wrote it", () => {
	const chosen = String.raw`\(\sigma^2\)`;
	const step: GuideHint = {
		shown: "hint",
		className: given.hydrology,
		notice: null,
		hint: String.raw`Look at what stands under \(\sqrt{n}\) [1].`,
		citations: [given.notesPage3],
		question: String.raw`What does \(\bar{x}\) estimate?`,
		choices: [chosen, "The median"],
	};
	const inGuideMode = run(inHydrology, { kind: "mode", mode: "guide" }).workspace;
	const starts = only(withClass(view(inGuideMode), "composer")).submit?.({ question: "What is the mean?" }) ?? assert.fail("the question box sends nothing");
	const asking = run(inGuideMode, starts, { kind: "guided", view: step }).workspace;
	const shown = view(asking);
	assert.equal(readable(only(withClass(shown, "hint"))), "Look at what stands under {n}<1>.");
	assert.equal(readable(only(withClass(shown, "guide-question"))), "What does {x‾} estimate?");
	assert.equal(announced(asking), "Hint ready. What does x\u0304 estimate?");
	const [first, second] = withClass(shown, "choice");
	assert.ok(first?.click && second);
	assert.deepEqual([readable(first), first.attrs["aria-label"], second.attrs["aria-label"]], ["A{σ2}", "σ^2", undefined]);

	const picked = run(asking, first.click);
	assert.deepEqual(picked.requests.flatMap((each) => (each.call === "guide" ? each.turns.map((turn) => turn.said) : [])), [chosen]);
	const past = only(withClass(view(run(picked.workspace, { kind: "guided", view: step }).workspace), "guide-past"));
	assert.equal(readable(past), "Step 1 · What does {x‾} estimate?{σ2}");
});

test("a Review question draws its formula, and the answer box is described in words", () => {
	const card = { id: 11, question: String.raw`What is \(\frac{a}{b}\)?`, file: "watershed-notes.pdf", unit: "page", pageOrSlide: 3, passageId: given.notesPage3.passageId } as const;
	const shownWith = (question: string): Node => {
		const begun = run(inHydrology, { kind: "reviewTab", className: given.hydrology }, { kind: "review", message: { kind: "begin", className: given.hydrology } });
		const ticket = begun.requests.flatMap((each) => (each.call === "startReview" ? [each.ticket] : []))[0] ?? assert.fail("no questions were asked for");
		return view(run(begun.workspace, { kind: "review", message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards: [{ ...card, question }], total: 1, trouble: null } } }).workspace);
	};
	const question = (shown: Node): Node => only(nodes(shown, (each) => each.attrs["id"] === "review-question"));
	const box = (shown: Node): Node => only(nodes(shown, (each) => each.attrs["aria-label"] === "Your answer"));

	const withFormula = shownWith(card.question);
	assert.equal(readable(question(withFormula)), "What is {ab}?");
	assert.deepEqual([box(withFormula).attrs["aria-description"], box(withFormula).attrs["aria-describedby"]], ["What is a/b?", undefined]);
	const plain = shownWith("What is base flow?");
	assert.deepEqual([box(plain).attrs["aria-description"], box(plain).attrs["aria-describedby"]], [undefined, "review-question"]);
});
