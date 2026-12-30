import assert from "node:assert/strict";
import { test } from "node:test";
import { focusHeld } from "./studio-speech-checks.mjs";

test("a failure's report does not wait for a page that stopped answering", async () => {
  const page = { evaluate: () => new Promise(() => {}) };
  assert.equal(await focusHeld(page, 20), "the page did not answer");
});

test("a failure's report says what the page answered, or that it did not", async () => {
  const answered = { evaluate: async () => "focus on body, panel open false" };
  assert.equal(await focusHeld(answered), "focus on body, panel open false");
  const gone = { evaluate: async () => Promise.reject(new Error("closed")) };
  assert.equal(await focusHeld(gone), "the page did not answer");
});
