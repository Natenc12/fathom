export interface Formula {
	tex: string;
	display: boolean;
}

const unmarked = String.raw`[^\\]|\\[^()[\]]`;
const nested = String.raw`\\\((?:${unmarked})*?\\\)`;
const environments = String.raw`(?:align|gather|equation|multline)(?:ed|at)?\*?|cases|array|[pbvBV]?matrix`;
const kinds = [
	String.raw`\x60{3}[\s\S]*?\x60{3}|(?<!\x60)\x60+[^\x60\n]+\x60+|\\\[(?:[0-9]+|[A-Za-z]{3,}(?: [A-Za-z]+)*)\\\]`,
	String.raw`(?<!\\)\\\((?<inline>(?:\\text\{[^{}\\]*(?:${nested}[^{}\\]*)+\}|${unmarked}){1,4000}?)\\\)`,
	String.raw`(?<!\\)\\\[(?<display>(?:${nested}|${unmarked}){1,4000}?)\\\]`,
	String.raw`(?<environment>\\begin\{(?<name>${environments})\}[\s\S]{0,4000}?\\end\{\k<name>\})`,
	String.raw`\$\$(?=[^$]*\\[A-Za-z])(?<dollars>[^$]{1,4000}?)\$\$`,
	String.raw`(?<![\\$A-Za-z0-9])\$(?![\s$])(?=[^$\n]*\\[A-Za-z])(?<dollar>(?:[^$\\\n]|\\[^()[\]\n]){1,4000}?)(?<!\s)\$(?![$A-Za-z0-9])`,
	String.raw`(?<![^\s(])\\[([](?=(?:[^\\\n=^_]|\\[^A-Za-z()[\]\n])*(?:\\[A-Za-z]|[=^_]))(?<open>(?:[^\\\n]|\\[^()[\]\n])*)(?:\\[)\]])?`,
];
const found = new RegExp(kinds.join("|"), "g");
const besideAFormula = /\s*((?:\[\d+\]\s*)*)([.,;:](?=\s|$))?\s*/y;
const mayHoldOne = /\\[([b]|\$/;

function read(match: RegExpExecArray): string | Formula {
	const { inline, display, environment, dollars, dollar, open } = match.groups ?? {};
	const alone = display ?? environment ?? dollars;
	const tex = alone ?? inline ?? dollar;
	if (tex !== undefined) {
		return { tex, display: alone !== undefined };
	}
	const words = open === undefined ? "" : plain(open.replace(/(?<!\\)\$/g, "\\$"));
	const numbersIn = (text: string): number => text.match(/\[\d+\]/g)?.length ?? 0;
	return open === undefined || numbersIn(words) !== numbersIn(open) ? match[0] : `${words}${/\s$/.test(match[0]) ? " " : ""}`;
}

export function formulasIn(text: string): (string | Formula)[] {
	const pieces: (string | Formula)[] = [];
	let [words, from] = ["", 0];
	for (const match of mayHoldOne.test(text) ? text.matchAll(found) : []) {
		const piece = read(match);
		words += text.slice(from, match.index);
		from = match.index + match[0].length;
		if (typeof piece === "string") {
			words += piece;
			continue;
		}
		if (!piece.display) {
			pieces.push(words, piece);
			words = "";
			continue;
		}
		besideAFormula.lastIndex = from;
		const [taken = "", numbers = "", stop = ""] = besideAFormula.exec(text) ?? [];
		pieces.push(words.trimEnd(), { ...piece, tex: `${piece.tex}${stop}` });
		words = numbers.replace(/\s/g, "");
		from += taken.length;
	}
	return [...pieces, words + text.slice(from)].filter((piece) => piece !== "");
}

export function hasFormula(text: string): boolean {
	return formulasIn(text).some((piece) => typeof piece !== "string");
}

function withEach(text: string, instead: (match: RegExpExecArray) => string): string {
	let [words, from] = ["", 0];
	for (const match of mayHoldOne.test(text) ? text.matchAll(found) : []) {
		words += text.slice(from, match.index) + instead(match);
		from = match.index + match[0].length;
	}
	return words + text.slice(from);
}

export function inPlainWords(text: string): string {
	return withEach(text, (match) => {
		const piece = read(match);
		return typeof piece === "string" ? piece : plain(piece.tex);
	});
}

export function withoutFormulas(text: string): string {
	return withEach(text, (match) => (typeof read(match) === "string" ? match[0] : " "));
}

const openings: [RegExp, (name: string) => RegExp][] = [
	[/(?<!\\)\\[([](?!.*(?<!\\)\\[()[\]])/s, () => /(?<!\\)\\[()[\]]/],
	[/\$\$(?!.*\$\$)/s, () => /\$\$/],
	[new RegExp(String.raw`\\begin\{(${environments})\}(?!.*\\end\{\1\})`, "s"), (name) => new RegExp(String.raw`\\end\{${name.replace("*", "\\*")}\}`)],
];

const withoutWhole = (text: string): string => withEach(text, (match) => (match.groups?.["open"] === undefined ? " ".repeat(match[0].length) : match[0]));

export function openedIn(text: string): { at: number; closedBy: (line: string) => boolean } | undefined {
	const left = mayHoldOne.test(text) ? withoutWhole(text) : "";
	for (const [opens, closing] of openings) {
		const match = opens.exec(left);
		if (match !== null) {
			const closes = closing(match[1] ?? "");
			return { at: match.index, closedBy: (line) => closes.test(withoutWhole(line)) };
		}
	}
	return undefined;
}

const signs = new Map(
	(
		"alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω " +
		"Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω " +
		"sum ∑ prod ∏ int ∫ iint ∬ oint ∮ partial ∂ nabla ∇ infty ∞ " +
		"cdot · colon : times × div ÷ pm ± mp ∓ ast * circ ° degree ° " +
		"le ≤ leq ≤ leqslant ≤ ge ≥ geq ≥ geqslant ≥ lt < gt > ne ≠ neq ≠ approx ≈ sim ~ equiv ≡ propto ∝ ll ≪ gg ≫ " +
		"in ∈ notin ∉ subset ⊂ subseteq ⊆ supset ⊃ cup ∪ cap ∩ bigcup ⋃ bigcap ⋂ setminus ∖ emptyset ∅ varnothing ∅ " +
		"to → rightarrow → Rightarrow ⇒ implies ⇒ leftarrow ← leftrightarrow ↔ Leftrightarrow ⇔ iff ⇔ mapsto ↦ " +
		"forall ∀ exists ∃ neg ¬ lnot ¬ land ∧ wedge ∧ lor ∨ vee ∨ perp ⊥ parallel ∥ mid | vert | lvert | rvert | Vert ‖ " +
		"lVert ‖ rVert ‖ nleq ≰ nleqslant ≰ ngeq ≱ ngeqslant ≱ nless ≮ ngtr ≯ nsubset ⊄ nsupset ⊅ nsubseteq ⊈ nsupseteq ⊉ nsim ≁ ncong ≇ nmid ∤ nparallel ∦ " +
		"nprec ⊀ nsucc ⊁ nexists ∄ notni ∌ nrightarrow ↛ nleftarrow ↚ nRightarrow ⇏ nLeftarrow ⇍ gets ← dotsc … dotsb … dotsm … dotso … dotsi … " +
		"ldots … dots … cdots … vdots … ell ℓ prime ′ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉"
	)
		.split(" ")
		.flatMap((name, at, all): [string, string][] => (at % 2 === 0 ? [[name, all[at + 1] ?? ""]] : [])),
);

const accents: Readonly<Record<string, string>> = { hat: "\u0302", widehat: "\u0302", bar: "\u0304", overline: "\u0304", tilde: "\u0303", widetilde: "\u0303", dot: "\u0307", ddot: "\u0308", vec: "\u20d7" };
export const readNames: ReadonlySet<string> = new Set([...signs.keys(), ...Object.keys(accents)]);
const raised = "⁰¹²³⁴⁵⁶⁷⁸⁹";

const given = String.raw`\s*(?:\{([^{}]*)\}|(\\[A-Za-z]+|[^\s\\{}]))`;
const single = /^(?:\\[A-Za-z]+[\u0300-\u036f\u20d7]?|\d+(?:\.\d+)?|.[\u0300-\u036f\u20d7]?|\([^()]*\))$/u;
const oneWord = /^[\p{L}\p{N}\u0300-\u036f]+$/u;
const kept = "\ue000\ue001\ue002\ue003\ue004\ue005";
const marks = "{}&%$#";

function wrapped(words: string, alone: RegExp = single): string {
	const trimmed = words.trim();
	return alone.test(trimmed) || single.test(trimmed) ? trimmed : `(${trimmed})`;
}

const named = String.raw`\\(?:text|textbf|textit|textrm|textsf|texttt|textsc|textnormal|textup|emph|mathrm|mathbf|mathit|mathsf|mathtt|mathbb|mathbbm|mathcal|mathscr|mathfrak|mathnormal|boldsymbol|bm|pmb|operatorname\*?|mbox|hbox|boxed|mathop|mathbin|mathrel|mathord|mathopen|mathclose|mathpunct|mathinner)(?![A-Za-z])`;

const steps: [RegExp, (...found: string[]) => string][] = [
	[new RegExp(`${named}${given}`, "g"), (_, group = "", bare = "") => group + bare],
	[new RegExp(String.raw`\\(${Object.keys(accents).join("|")})(?![A-Za-z])${given}`, "g"), (_, name = "", group = "", bare = "") => (single.test((group + bare).trim()) && !(group + bare).startsWith("(") ? `${(group + bare).trim()}${accents[name] ?? ""}` : `${name.replace(/^wide|^over(?=line)/, "").replace("line", "bar")}(${(group + bare).trim()})`)],
	[new RegExp(String.raw`\\[dtc]?frac(?![A-Za-z])${given}${given}`, "g"), (_, top = "", bareTop = "", under = "", bareUnder = "") => ` ${wrapped(top + bareTop)}/${wrapped(under + bareUnder)} `],
	[new RegExp(String.raw`\\[dt]?binom(?![A-Za-z])${given}${given}`, "g"), (_, top = "", bareTop = "", under = "", bareUnder = "") => ` (${(top + bareTop).trim()} choose ${(under + bareUnder).trim()}) `],
	[new RegExp(String.raw`\\cancelto(?![A-Za-z])${given}${given}`, "g"), (_, to = "", bareTo = "", group = "", bare = "") => ` ${wrapped(group + bare)} → ${(to + bareTo).trim()} `],
	[new RegExp(String.raw`\\sqrt(?![A-Za-z])\s*(?:\[([^\]{}]*)\])?${given}`, "g"), (_, index = "", group = "", bare = "") => `${index.trim().replace(/\d/g, (digit) => raised.charAt(Number(digit)))}√${wrapped(group + bare)}`],
	[/([_^])\s*\{([^{}]*)\}/g, (_, mark = "", group = "") => `${mark}${wrapped(group, oneWord)}`],
	[/(\\(?!(?:[dtc]?frac|[dt]?binom|sqrt|cancelto)(?![A-Za-z]))[A-Za-z]+)\s*\{([^{}]*)\}/g, (_, name = "", group = "") => (signs.has(name.slice(1)) ? `${name} ${group}` : `${name}(${group.trim()})`)],
	[/\{([^{}]*)\}/g, (_, group = "") => group],
];

const mostPasses = 200;

export function plain(tex: string): string {
	let words = tex
		.replace(/\\([{}&%$#])/g, (_, mark: string) => kept.charAt(marks.indexOf(mark)))
		.replace(/\\(?:begin|end)\s*\{[^{}]*\}(?:\s*\{[lcr|\s]*\})?/g, " ")
		.replace(/\\\\(?:\s*\[[^\]]*\])?/g, "; ")
		.replace(/\\[()[\]]|\$/g, "")
		.replace(/\\(?:left|right|middle)\s*\./g, "")
		.replace(/\\(?:left|right|middle|[bB]igg?[lrm]?|displaystyle|textstyle|limits|nolimits)(?![A-Za-z])/g, "")
		.replace(/\\!/g, "")
		.replace(/\\hspace\*?\s*\{[^{}]*\}/g, " ")
		.replace(/\\(?:[,;:> ]|q?quad(?![A-Za-z]))|[&~]/g, " ");
	for (let [before, pass] = ["", 0]; before !== words && pass < mostPasses; pass++) {
		before = words;
		words = steps.reduce((now, [found, instead]) => (now === before ? now.replace(found, instead) : now), words);
	}
	return words
		.replace(/\\([A-Za-z]+)/g, (_, name: string) => signs.get(name) ?? name)
		.replace(/\\\|/g, "‖")
		.replace(/\^°/g, "°")
		.replace(/[\\{}]/g, "")
		.replace(/\s+/g, " ")
		.replace(/([([]) | (?=[)\],;])/g, "$1")
		.replace(/[\ue000-\ue005]/g, (mark) => marks.charAt(kept.indexOf(mark)))
		.replace(/;\s*$/, "")
		.trim();
}
