import type { TestEvent } from "node:test/reporters";
import { inspect } from "node:util";

const named = ({ file, name }: { file?: string | undefined; name: string }): string => (file === undefined || file === name ? name : `${file}: ${name}`);

export default async function* unfinishedTests(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
	const running: string[] = [];
	const failed: string[] = [];
	for await (const { type, data } of events) {
		if (type === "test:dequeue") {
			running.push(named(data));
		} else if (type === "test:complete") {
			const at = running.lastIndexOf(named(data));
			if (at !== -1) {
				running.splice(at, 1);
			}
			const { error } = data.details;
			if (error !== undefined) {
				failed.push(`${named(data)}\n${inspect(error.cause ?? error)}`);
			}
		} else if (type === "test:interrupted") {
			yield `\nStarted and not finished:\n${running.join("\n")}\n`;
			if (failed.length > 0) {
				yield `\nFailed before that:\n${failed.join("\n\n")}\n`;
			}
		}
	}
}
