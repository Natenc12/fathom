export interface Formula {
	tex: string;
	display: boolean;
}

const inside = String.raw`(?:[^\\]|\\[^()[\]])+?`;
const formula = new RegExp(String.raw`(?<!\\)(?:\\\((${inside})\\\)|\\\[(${inside})\\\])`, "g");
const opened = /(?<!\\)\\[([](?:[^\\]|\\[^()[\]])*$/;
const firstMark = /^(?:[^\\]|\\[^()[\]])*\\([()[\]])/;
const besideAFormula = /^\s*((?:\[\d+\]\s*)*)([.,;:](?=\s|$))?\s*/;

export function formulasIn(text: string): (string | Formula)[] {
	const pieces: (string | Formula)[] = [];
	let rest = text;
	for (const [whole, inline, display = ""] of text.matchAll(formula)) {
		const at = rest.indexOf(whole);
		const before = rest.slice(0, at);
		rest = rest.slice(at + whole.length);
		if (inline !== undefined) {
			pieces.push(before, { tex: inline, display: false });
			continue;
		}
		const [taken = "", numbers = "", stop = ""] = besideAFormula.exec(rest) ?? [];
		pieces.push(before.trimEnd(), { tex: `${display}${stop}`, display: true });
		rest = `${numbers.replace(/\s/g, "")}${rest.slice(taken.length)}`;
	}
	return [...pieces, rest].filter((piece) => piece !== "");
}

export function hasFormula(text: string): boolean {
	return formulasIn(text).some((piece) => typeof piece !== "string");
}

export function withoutFormulas(text: string): string {
	return text.replace(formula, " ");
}

export function opensAFormula(text: string): boolean {
	return opened.test(text);
}

export function nextMark(text: string): "opens" | "closes" | undefined {
	const mark = firstMark.exec(text)?.[1];
	return mark === undefined ? undefined : mark === "(" || mark === "[" ? "opens" : "closes";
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
		"ldots … dots … cdots … vdots … ell ℓ prime ′ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉"
	)
		.split(" ")
		.flatMap((name, at, all): [string, string][] => (at % 2 === 0 ? [[name, all[at + 1] ?? ""]] : [])),
);

const accents: Readonly<Record<string, string>> = { hat: "\u0302", widehat: "\u0302", bar: "\u0304", overline: "\u0304", tilde: "\u0303", widetilde: "\u0303", dot: "\u0307", ddot: "\u0308", vec: "\u20d7" };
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

const named = String.raw`\\(?:text|textbf|textit|textrm|textsf|texttt|mathrm|mathbf|mathit|mathsf|mathtt|mathbb|mathcal|mathscr|mathfrak|boldsymbol|bm|operatorname\*?|mbox|hbox|boxed|mathop|mathbin|mathrel)`;

const steps: [RegExp, (...found: string[]) => string][] = [
	[new RegExp(`${named}${given}`, "g"), (_, group = "", bare = "") => group + bare],
	[new RegExp(String.raw`\\(${Object.keys(accents).join("|")})(?![A-Za-z])${given}`, "g"), (_, name = "", group = "", bare = "") => (single.test((group + bare).trim()) && !(group + bare).startsWith("(") ? `${(group + bare).trim()}${accents[name] ?? ""}` : `${name.replace(/^wide|^over(?=line)/, "").replace("line", "bar")}(${group.trim()})`)],
	[new RegExp(String.raw`\\[dtc]?frac(?![A-Za-z])${given}${given}`, "g"), (_, top = "", bareTop = "", under = "", bareUnder = "") => ` ${wrapped(top + bareTop)}/${wrapped(under + bareUnder)} `],
	[new RegExp(String.raw`\\[dt]?binom(?![A-Za-z])${given}${given}`, "g"), (_, top = "", bareTop = "", under = "", bareUnder = "") => ` (${(top + bareTop).trim()} choose ${(under + bareUnder).trim()}) `],
	[new RegExp(String.raw`\\sqrt(?![A-Za-z])\s*(?:\[([^\]{}]*)\])?${given}`, "g"), (_, index = "", group = "", bare = "") => `${index.trim().replace(/\d/g, (digit) => raised.charAt(Number(digit)))}√${wrapped(group + bare)}`],
	[/([_^])\s*\{([^{}]*)\}/g, (_, mark = "", group = "") => `${mark}${wrapped(group, oneWord)}`],
	[/(\\(?!(?:[dtc]?frac|[dt]?binom|sqrt)(?![A-Za-z]))[A-Za-z]+)\s*\{([^{}]*)\}/g, (_, name = "", group = "") => (signs.has(name.slice(1)) ? `${name} ${group}` : `${name}(${group.trim()})`)],
	[/\{([^{}]*)\}/g, (_, group = "") => group],
];

export function plain(tex: string): string {
	let words = tex
		.replace(/\\([{}&%$#])/g, (_, mark: string) => kept.charAt(marks.indexOf(mark)))
		.replace(/\\(?:begin|end)\s*\{[^{}]*\}(?:\s*\{[lcr|\s]*\})?/g, " ")
		.replace(/\\\\(?:\s*\[[^\]]*\])?/g, "; ")
		.replace(/\\(?:left|right|middle)\s*\./g, "")
		.replace(/\\(?:left|right|middle|[bB]igg?[lrm]?|displaystyle|textstyle|limits|nolimits)(?![A-Za-z])/g, "")
		.replace(/\\!/g, "")
		.replace(/\\(?:[,;:> ]|q?quad(?![A-Za-z]))|[&~]/g, " ");
	for (let before = ""; before !== words; ) {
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

export function inPlainWords(text: string): string {
	return text.replace(formula, (_, inline: string | undefined, display: string | undefined) => plain(inline ?? display ?? ""));
}
