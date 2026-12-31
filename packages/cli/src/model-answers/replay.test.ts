import { readFileSync } from "node:fs";
import { CutOffAnswerError, type Provider } from "@smithable/ai";
import { expect, test } from "vitest";
import { cases, model } from "./cases.js";

type Answer = { text: string; cutOff?: true };

const fixtures = JSON.parse(
  readFileSync(new URL("./answers.json", import.meta.url), "utf8"),
) as Record<string, { good: Answer[]; bad: Answer[] }>;

test("the fixtures match the scenarios", () => {
  expect(Object.keys(fixtures).sort()).toEqual(Object.keys(cases).sort());
});

for (const [name, run] of Object.entries(cases)) {
  test.each(["good", "bad"] as const)(`%s ${name}`, async (outcome) => {
    const answers = fixtures[name]?.[outcome];
    if (!answers?.length) throw new Error(`Missing ${outcome} fixture for ${name}.`);
    let next = 0;
    const provider: Provider = {
      name: "anthropic",
      model,
      tier: "frontier",
      location: "elsewhere",
      async complete() {
        const answer = answers[next++];
        if (!answer)
          throw new Error(`Missing reply ${next} in the ${outcome} fixture for ${name}.`);
        const replay = { text: answer.text, model, inputTokens: 0, outputTokens: 0, cached: true };
        if (answer.cutOff) throw new CutOffAnswerError(replay);
        return replay;
      },
    };
    const accepted = await run(provider);
    // Callers can catch a missing reply, so also check the count after the caller returns.
    expect(next, "Each model call must use exactly one fixture reply").toBe(answers.length);
    expect(accepted).toBe(outcome === "good");
  });
}
