import assert from "node:assert/strict";
import { test } from "node:test";
import { chatWords, followed, questionWords } from "./words.ts";

test("kept words follow a new name, replace what was left under it, and stay when the name does not change", () => {
	const chat = chatWords("Rivers", 1);
	const words = { Rivers: "Why?", [chat]: "Rain", [questionWords("Rivers", 4)]: "Soil", Lakes: "old", [chatWords("Rivers", 11)]: "Snow" };
	assert.deepEqual(followed(words, "Rivers", "Rivers"), words);
	assert.deepEqual(followed(words, "Rivers", "Lakes"), { Lakes: "Why?", [chatWords("Lakes", 1)]: "Rain", [questionWords("Lakes", 4)]: "Soil", [chatWords("Lakes", 11)]: "Snow" });
	assert.deepEqual(followed(words, chat, chat), words);
	assert.deepEqual(followed(words, "Rivers"), { Lakes: "old" });
});
