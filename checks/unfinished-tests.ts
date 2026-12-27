import type { TestEvent } from "node:test/reporters";

const named = ({ file, name }: { file?: string | undefined; name: string }): string => (file === undefined || file === name ? name : `${file}: ${name}`);

export default async function* unfinishedTests(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
	const running: string[] = [];
	for await (const { type, data } of events) {
		if (type === "test:dequeue") {
			running.push(named(data));
		} else if (type === "test:complete") {
			const at = running.lastIndexOf(named(data));
			if (at !== -1) {
				running.splice(at, 1);
			}
		} else if (type === "test:interrupted") {
			yield `\nStarted and not finished:\n${running.join("\n")}\n`;
		}
	}
}
