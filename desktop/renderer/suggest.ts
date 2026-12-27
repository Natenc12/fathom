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

const number = String.raw`\d+(?:\.\d+)*`;
const range = String.raw`${number}(?:(?:,?\s*(?:to|through|thru|and|or|&|\+)|\s*[-\u2013\u2014,])\s*${number}(?![\p{L}\d]))*`;
const partOfAWhole = "chapters?|chaps?|chs?|sections?|secs?|units?|modules?|topics?|volumes?|vols?|pages?|pp?|weeks?|wks?|lectures?|lecs?|sessions?|class(?:es)?|parts?";
const hyphenKept = new RegExp(String.raw`(?<=(?<!\p{L})(?:${partOfAWhole})\.?[\s_-]*)${number}(?:[\s_]*-[\s_]*${number})+(?!-?\d|\p{L})|(?<=\p{L}[-_ ]?)(?:\d{1,3}-\d{1,3}|(?:1\d|20)\d\d-(?:\d\d){1,2})(?![-\d])|[-_]+`, "giu");

function stem(filename: string): string {
	const name = filename.split("/").pop() ?? filename;
	const bare = name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
	return clean(bare.replace(hyphenKept, (found) => (/\d/.test(found) ? found.replaceAll("_", " ") : " ")));
}

const wordsForAnyFile = new Set(
	`a all an and volume volumes vol edition by for from in my no number of on or our the to with
	week wk lecture lectures lec lect lecturer session class classes course part day unit module chapter chapters chap ch section sec lesson topic topics seminar tutorial tut recitation page pages pg
	slide slides slideshow deck note notes handout handouts reading readings reader text textbook book ebook article paper document doc docs file files pdf ppt pptx powerpoint presentation keynote scan scans scanned image img photo screenshot
	material materials resource resources syllabus schedule outline summary overview introduction intro recap review revision guide study sheet cheatsheet cheat worksheet workbook notebook transcript appendix supplement supplementary extra misc
	exam exams midterm midterms quiz test tests homework hw assignment assignments exercise exercises problem problems pset ps set practice practical lab project essay report question questions qs answer answers solution solutions key sample example examples
	copy copies final finals draft version ver rev revised updated update corrected edited annotated new old latest original current complete completed full short long combined merged compressed print printable export download downloaded untitled unnamed blank microsoft word student students teacher instructor professor prof dr
	one two three four five six seven eight nine ten eleven twelve mod manual list rubric template
	first second third last ii iii iv vi vii viii ix st nd rd th
	january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
	monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun spring summer autumn fall winter semester term year sem am pm`.split(/\s+/),
);
const courseCode = /\b[A-Z]{2,5} ?\d{3,4}[A-Z]?\b/g;

const shortSubjects = /(^|\s)(pH|H2O|C\+\+|C#|t[ -]tests?)(?=\s|$)/i;
const subjectAlone = /^(the )?(volume|solutions?|current|sun)$/i;
const chapterOrWeek = new RegExp(String.raw`^(chapters?|chap|ch|weeks?|wk)[\s.]*${range}[\s.,:\u2013\u2014]*`, "iu");
const leftOut = new RegExp(String.raw`\b(weeks?|lectures?|lec|sessions?|class(es)?|parts?)\s*${range}\b`, "giu");
const lastNumbers = /(?<!\b(chapters?|units?|modules?|volumes?|to|and|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)|[-\u2013\u2014&])(\s+\d+)+$/i;

function saysWhatItIsAbout(subject: string): boolean {
	if (shortSubjects.test(subject)) {
		return true;
	}
	const words = subject.replace(courseCode, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").match(/[\p{L}\p{M}]+/gu) ?? [];
	return words.some((word) => !wordsForAnyFile.has(word.toLowerCase()) && !/^[A-Za-z]$/.test(word));
}

function subjectOf(filename: string): string | undefined {
	const words = stem(filename).replace(/( \(\d+\))+$/, "").replace(leftOut, " ");
	const subject = clean(words.replace(/^[\s.,:;\u2013\u2014]+|[\s.,:;\u2013\u2014]+$/g, "").replace(/^(\d+[.:]?\s+)+/, "").replace(lastNumbers, ""));
	const numbered = chapterOrWeek.test(stem(filename)) && subjectAlone.test(stem(filename).replace(chapterOrWeek, ""));
	return numbered || saysWhatItIsAbout(subject) ? subject : undefined;
}

export function suggestFromFiles(filenames: string[]): string[] {
	const subjects = filenames.map(subjectOf).filter((subject) => subject !== undefined);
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
		words > 0 && words <= longestTopic && !/[.:;,?!]$/.test(text) && !isFurniture(text) && /[A-Za-z]/.test(text) && (subjectAlone.test(text) || saysWhatItIsAbout(text));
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
