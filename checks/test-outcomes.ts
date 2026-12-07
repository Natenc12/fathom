import type { TestEvent } from "node:test/reporters";

export interface TestOutcome {
	name: string;
	passed: boolean;
}

export default async function* testOutcomes(
	events: AsyncIterable<TestEvent>,
): AsyncGenerator<string> {
	for await (const event of events) {
		if (
			(event.type === "test:pass" || event.type === "test:fail") &&
			event.data.details.type !== "suite"
		) {
			const outcome: TestOutcome = {
				name: event.data.name,
				passed: event.type === "test:pass" && event.data.skip === undefined && event.data.todo === undefined,
			};
			yield `${JSON.stringify(outcome)}\n`;
		}
	}
}
