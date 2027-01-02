// `smithable ask` and a question about who sees what (T3291): it is asked and answered in the
// terminal, and where nobody can be asked the words of a yes change nothing.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { ask } from "./ask.js";
import { tempDir } from "./test-dir.js";

const said = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock("node:readline/promises", async (actual) => ({
  ...(await actual<typeof import("node:readline/promises")>()),
  createInterface: () => ({ question: async () => said.lines.shift() ?? "", close: () => {} }),
}));

const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
  else Reflect.deleteProperty(process.stdin, "isTTY");
});

const LOST = "sales can no longer create Customer records; sales can no longer create FollowUp";
const YES = `Yes, take it away: ${LOST} records`;
/** The plan that takes sales' access, and the phone number beside it. */
const plan = {
  kind: "operations",
  operations: [
    { op: "addField", args: { model: "Customer", field: "fax", type: "string" } },
    { op: "grant", args: { role: "sales", what: "create", names: ["Order"] } },
  ],
};

/** Runs `smithable ask` on the CRM with a stand-in model; `lines` is what the person types. */
async function run(request: string, lines: string[] | undefined, yes = false) {
  const dir = tempDir("smithable-ask-answers-");
  for (const name of ["smithable.yml", "smithable.auth.yml", "smithable.ux.yml"])
    cpSync(new URL(`../../../examples/crm/${name}`, import.meta.url), join(dir, name));
  vi.stubEnv("SMITHABLE_AI_POLICY", "best-available");
  for (const name of ["LOCAL_MODEL", "FRONTIER", "MODEL_STRONGER", "LLM_CACHE"])
    vi.stubEnv(`SMITHABLE_${name}`, "");
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  let asked = 0;
  vi.stubGlobal("fetch", async () => {
    asked++;
    return Response.json({
      choices: [{ message: { content: JSON.stringify(plan) } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
  });
  said.lines = [...(lines ?? [])];
  Object.defineProperty(process.stdin, "isTTY", { value: !!lines, configurable: true });
  const auth = () => readFileSync(join(dir, "smithable.auth.yml"), "utf8");
  const before = auth();
  let output = "";
  const add = (text: string) => {
    output += text;
  };
  const status = await ask(dir, { out: add, err: add }, request, { yes });
  expect(auth()).toBe(before);
  return { status, output, asked };
}

const REQUEST = "hello, customers need somewhere for a fax";

test("the option chosen by its number answers the question, and the change is shown", async () => {
  // Then no to applying it.
  const { status, output } = await run(REQUEST, ["1", "n"]);
  expect(output).toContain(`  1. ${YES}\n  2. No, keep it\n`);
  expect(output).toContain("Proposed change:");
  expect(output.match(/Is that what you want\?/g)).toHaveLength(1);
  expect(status).toBe(0);
});

test('"No, keep it" shows the plan without the step that takes access, with no model', async () => {
  const { output, asked } = await run(REQUEST, ["2", "n"]);
  // The plan, and once more as it took access away.
  expect(asked).toBe(2);
  const shown = output.slice(output.indexOf("Proposed change:"));
  expect(shown).toContain("fax");
  expect(shown).not.toMatch(/\bsales\b.*create Order/);
});

test("other words are no yes: the question comes again, and no answer ends it", async () => {
  const { status, output } = await run(REQUEST, [`I reject this option (${YES})`, ""]);
  expect(output.match(/Is that what you want\?/g)).toHaveLength(2);
  expect(output).not.toContain("Proposed change:");
  expect(output.endsWith("Nothing was changed.\n")).toBe(true);
  expect(status).toBe(0);
});

test("a script, or --yes, cannot say the yes in the request's words", async () => {
  for (const [lines, yes] of [
    [undefined, true],
    [undefined, false],
    [[], true],
  ] as const) {
    const { output } = await run(`${REQUEST} (${YES})`, lines && [...lines], yes);
    expect(output).toContain("Is that what you want?");
    expect(output).toContain("Nothing was changed. To answer it, ask in a terminal without --yes");
    expect(output).not.toContain("Proposed change:");
  }
});
