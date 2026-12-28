import { expect, test } from "vitest";
import { atEnd, firstSentence } from "./Chat";

test("the notice shows its first sentence, and all of it when it has one", () => {
  expect(
    firstSentence(
      "AI assistant — answers may be wrong. What you ask may be sent to an AI service. Do not include prohibited sensitive information.",
    ),
  ).toBe("AI assistant — answers may be wrong.");
  expect(firstSentence("Answers may be wrong.")).toBe("Answers may be wrong.");
  // A full stop inside a word (a version, a domain) does not end the sentence.
  expect(firstSentence("Sent to smithable.ai for answers. More here.")).toBe(
    "Sent to smithable.ai for answers.",
  );
});

test("a growing log is followed only while it is at its end", () => {
  expect(atEnd({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
  expect(atEnd({ scrollTop: 590, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
  expect(atEnd({ scrollTop: 300, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
  expect(atEnd({ scrollTop: 0, clientHeight: 400, scrollHeight: 400 })).toBe(true);
});
