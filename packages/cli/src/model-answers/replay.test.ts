import { readFileSync } from "node:fs";
import { CutOffAnswerError, type Provider } from "@smithable/ai";
import { expect, test } from "vitest";
import { type Answer, cases, model, requestKey } from "./cases.js";

const fixtures = JSON.parse(
  readFileSync(new URL("./answers.json", import.meta.url), "utf8"),
) as Record<string, { good: Answer[]; bad: Answer[] }>;

test("every scenario has both recordings and every recording has a scenario", () => {
  expect(Object.keys(fixtures).sort()).toEqual(Object.keys(cases).sort());
});

for (const [name, run] of Object.entries(cases)) {
  test.each(["good", "bad"] as const)(`%s ${name}`, async (outcome) => {
    const answers = fixtures[name]?.[outcome];
    expect(answers?.length, `Missing ${outcome} recording for ${name}`).toBeGreaterThan(0);
    let next = 0;
    const mismatches: string[] = [];
    const provider: Provider = {
      name: "anthropic",
      model,
      tier: "frontier",
      location: "elsewhere",
      async complete(request) {
        const key = requestKey(provider, request);
        const answer = answers?.[next++];
        if (answer?.request !== key) {
          const message = `Request ${next} differs from the ${outcome} recording for ${name}. Re-record after reviewing the prompt change.`;
          mismatches.push(message);
          throw new Error(message);
        }
        const replay = { text: answer.text, model, inputTokens: 0, outputTokens: 0, cached: true };
        if (answer.cutOff) throw new CutOffAnswerError(replay);
        return replay;
      },
    };
    const accepted = await run(provider);
    // Several features catch provider failures. A replay miss must still fail the test.
    expect(mismatches).toEqual([]);
    expect(next, "Every recorded answer must be used").toBe(answers?.length);
    expect(accepted).toBe(outcome === "good");
  });
}
