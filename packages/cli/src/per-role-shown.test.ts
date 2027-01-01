// The per-role answer's assumption is printed whole among the build's last lines (T3269):
// who reads everyone's records and what visitors read is never cut or folded away.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Assumption, describedWith } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { tempDir } from "./test-dir.js";

vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

test("with visitors reading every record, the per-role assumption is printed whole, last before the app is made", async () => {
  for (const key of [
    "SMITHABLE_MODEL",
    "SMITHABLE_MODEL_URL",
    "SMITHABLE_FRONTIER",
    "SMITHABLE_LOCAL_MODEL",
  ])
    vi.stubEnv(key, "");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const told: string[] = [];
  const dir = join(tempDir("per-role-"), "app");
  await create(dir, { out: (t) => told.push(t), err: (t) => told.push(t) }, "records", {
    // As Studio folds an answer in: visitors read on only with this yes (T4951).
    describe: describedWith(
      "A catalogue of our club's equipment. Members should only see their own loans. Staff see all loans.",
      [
        {
          question: "Should people see anything without signing in?",
          answer: "Yes, they can look",
        },
      ],
    ),
    answers: "It depends on the role, as the description says",
    yes: true,
    installed: true,
    sampleData: false,
  });
  const out = told.join("");
  const assumed = out.slice(out.indexOf("\nAssumed:\n"), out.indexOf("\nCreated "));
  expect(assumed).toMatch(
    /Per role, as you answered: each person sees their own records, and what a role's grants open to it; visitors read every \w+ record without signing in[;.]/,
  );
  // Written as it was said: the app is made private, the public read kept and named.
  expect(readFileSync(join(dir, "smithable.auth.yml"), "utf8")).toMatch(/defaultAccess: private/);
});

test("the support desk asks whether the agents see everyone's cases, and opens nothing by itself (T3290)", async () => {
  for (const key of [
    "SMITHABLE_MODEL",
    "SMITHABLE_MODEL_URL",
    "SMITHABLE_FRONTIER",
    "SMITHABLE_LOCAL_MODEL",
  ])
    vi.stubEnv(key, "");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const described =
    "A support desk for our coffee machines. Customers should only see their own requests. Staff see all requests and answer them.";
  const made = async (answers: string) => {
    const dir = join(tempDir("per-role-"), "app");
    const asked: Assumption[] = [];
    await create(dir, { out: () => {}, err: () => {} }, "support", {
      describe: described,
      answers,
      yes: true,
      installed: true,
      sampleData: false,
      onAssumptions: (all) => asked.push(...all),
    });
    return { asked, auth: readFileSync(join(dir, "smithable.auth.yml"), "utf8") };
  };
  const { asked, auth } = await made("It depends on the role, as the description says");
  expect(asked.filter((a) => a.question.startsWith("May "))).toEqual([
    {
      part: "roles",
      question: "May agent see everyone's SupportCase, Message records?",
      chosen: "No, only their own, though they may change or delete everyone's.",
      options: [
        "Yes, agent sees everyone's SupportCase, Message records. Everyone who joins is agent",
      ],
    },
  ]);
  expect(auth).toMatch(/defaultAccess: private/);
  expect(auth).not.toMatch(/^\s+read:/m);
  // Any other answer settles it already.
  const own = await made("Each person sees only their own");
  expect(
    own.asked.some(
      (a) =>
        a.question.includes("SupportCase, Message records?") &&
        a.question.startsWith("May agent see"),
    ),
  ).toBe(false);
});
