import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Assumption, Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { tempDir } from "./test-dir.js";

const calls = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("./ask.js", async (original) => ({
  ...(await original<typeof import("./ask.js")>()),
  providersFor: (): Provider[] => [
    {
      name: "fixture",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      complete: calls.complete,
    },
  ],
}));
// Only the draft and what is said of it: the build after it needs installed packages.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

test("a first build asks what a worker must see to report, before the worker may report (T7335)", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const grant = (role: string, what: string, names: string[]) => ({
    op: "grant",
    args: { role, what, names },
  });
  const issue = { title: "string!", house: "House!", assignee: "User", status: "open | done" };
  const operations = [
    { op: "setApp", args: { name: "House Repairs", description: "Repairs in the houses." } },
    { op: "addModel", args: { model: "House", fields: { name: "string!", address: "string" } } },
    { op: "addModel", args: { model: "Issue", fields: issue } },
    { op: "addPage", args: { page: "issues", model: "Issue" } },
    { op: "addPage", args: { page: "houses", model: "House" } },
    { op: "addUsersPage", args: {} },
    { op: "setSignUp", args: { who: "invited" } },
    { op: "setRoles", args: { roles: { foreman: "", member: "" }, defaultRole: "member" } },
    ...["pages", "create", "read", "write"].map((what) => grant("foreman", what, ["all"])),
    grant("member", "pages", ["issues"]),
    grant("member", "create", ["Issue"]),
  ];
  calls.complete.mockImplementation(async ({ user }: { user: string }) => ({
    text: JSON.stringify(
      user.includes("The app is valid")
        ? { operations: [] }
        : { operations, starter: "records", questions: [] },
    ),
    model: "fixture",
    inputTokens: 1,
    outputTokens: 1,
  }));
  const dir = join(tempDir("smithable-choosing-"), "app");
  const told: string[] = [];
  const asked: Assumption[] = [];
  try {
    const io = { out: (t: string) => told.push(t), err: (t: string) => told.push(t) };
    await create(dir, io, undefined, {
      describe: "A list of what is broken in our houses. Foremen assign, the others report.",
      yes: true,
      installed: true,
      sampleData: false,
      onAssumptions: (all) => asked.push(...all),
    });
  } finally {
    vi.unstubAllEnvs();
  }
  const questions = asked.map((a) => a.question);
  expect(questions, told.join("")).toContain(
    "To add an issue, member chooses a house, and so sees every house whole, with its address. Is that fine?",
  );
  expect(questions.filter((q) => q.startsWith("May member see every issue"))).toHaveLength(1);
  const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
  const member = auth.slice(auth.indexOf("  member:"), auth.indexOf("defaultRole:"));
  expect(member).toContain("pages: [issues]");
  expect(member).not.toMatch(/read:|create: \[Issue\]/);
});
