export interface CitedText {
	file: string;
	before: string;
	marked: string;
	after: string;
}

const most = 3;
const longestTopic = 8;

function clean(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function key(text: string): string {
	return clean(text).toLowerCase();
}

function asTopic(text: string): string {
	return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function stem(filename: string): string {
	const name = filename.split("/").pop() ?? filename;
	const bare = name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
	return clean(bare.replace(/[-_]+/g, " "));
}

function subjectOf(filename: string): string {
	const words = stem(filename).replace(/( \(\d+\))+$/, "").replace(/\b(week|lecture|lec|session|class|part)\s*\d+\b/gi, " ");
	return clean(words.replace(/^\d+\s+/, "").replace(/\s+\d+$/, ""));
}

export function suggestFromFiles(filenames: string[]): string[] {
	const subjects = filenames.map(subjectOf).filter((subject) => subject !== "");
	const seen = new Set<string>();
	const questions: string[] = [];
	for (const subject of subjects) {
		const question = `What are the main ideas in ${subject}?`;
		if (!seen.has(key(question))) {
			seen.add(key(question));
			questions.push(question);
		}
	}
	return questions.slice(0, most);
}

function isFurniture(line: string): boolean {
	return /^(page|slide)?\s*\d+(\s*(\/|of)\s*\d+)?$/i.test(line) || /^[•\-*–]/.test(line);
}

function topicOf(line: string): string | undefined {
	const text = clean(line.replace(/^\d+(\.\d+)*[.)]?\s+/, ""));
	const words = text === "" ? 0 : text.split(" ").length;
	const isTitle =
		words > 0 && words <= longestTopic && !/[.:;,?!]$/.test(text) && !isFurniture(text) && /[A-Za-z]/.test(text);
	return isTitle ? text : undefined;
}

const numbered = /^\d+(\.\d+)*[.)]?\s+\S/;

function headingLines(text: string): string[] {
	return text
		.split(/\n[ \t]*\n/)
		.map((block) => block.split("\n").map(clean).filter((line) => line !== ""))
		.flatMap((lines) => (lines.length === 1 ? lines : lines.filter((line) => numbered.test(line))));
}

function nearby(source: CitedText): string[] {
	const before = headingLines(source.before).reverse();
	const after = headingLines(source.after);
	const topics: string[] = [];
	for (let distance = 0; distance < Math.max(before.length, after.length); distance++) {
		for (const line of [before[distance], after[distance]]) {
			const topic = line === undefined ? undefined : topicOf(line);
			if (topic !== undefined) {
				topics.push(topic);
			}
		}
	}
	return topics;
}

const phrasings = [
	(topic: string): string => `What does the material say about ${topic}?`,
	(topic: string): string => `What should I know about ${topic}?`,
	(topic: string): string => `Can you explain ${topic} in simpler words?`,
];

export function suggestFromSource(source: CitedText, asked: string[]): string[] {
	const already = new Set(asked.map(key));
	const read = key(source.marked);
	const questions: string[] = [];
	const seenTopics = new Set<string>();
	for (const topic of nearby(source)) {
		if (seenTopics.has(key(topic)) || read.includes(key(topic))) {
			continue;
		}
		seenTopics.add(key(topic));
		const question = phrasings[questions.length % phrasings.length]?.(asTopic(topic));
		if (question !== undefined && !already.has(key(question))) {
			questions.push(question);
		}
	}
	return questions.slice(0, most);
}

export function merged(lists: string[][], asked: string[]): string[] {
	const seen = new Set(asked.map(key));
	const kept: string[] = [];
	for (const question of lists.flat()) {
		if (!seen.has(key(question))) {
			seen.add(key(question));
			kept.push(question);
		}
	}
	return kept;
}
