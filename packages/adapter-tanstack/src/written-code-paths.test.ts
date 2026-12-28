// Core finds the code written for an action or a query by its path (core's sections/written-code.ts),
// and the generator decides that path. Were the two to differ, core would find no written code: a
// removal would leave it behind without asking, and a rename would not move it.
import {
  type AuthIR,
  applyOperation,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const AUTH =
  "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n";
// Names whose words are found in different ways: one word, several, capitals in a row, a digit.
const NAMES = ["urgent", "planWeek", "sendVATReport", "step2Done"];
const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
actions:
${NAMES.map((name) => `  ${name}: { custom: true, intent: Do it. }`).join("\n")}
queries:
${NAMES.map((name) => `  ${name}: { custom: true, returns: "Order[]", intent: Find them. }`).join("\n")}
`;

/** Where the generator puts the code of the spec's actions and queries. */
function generatedPaths(spec: string): string[] {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: AUTH }, ir).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() })
    .filter((file) => file.zone === "custom" && /\/(?:actions|queries)\//.test(file.path))
    .map((file) => file.path)
    .sort();
}

const written = generatedPaths(SPEC);

/** The spec after an operation, and the written code core then knows of. */
function after(operation: string, args: Record<string, string>) {
  const result = applyOperation({ spec: SPEC, auth: AUTH, written }, operation, args);
  if (!result.ok) throw new Error(result.message);
  return { spec: result.files.spec, written: [...(result.files.written ?? [])].sort() };
}

test("each action and query has a file of its own", () => {
  expect(written).toHaveLength(2 * NAMES.length);
});

test.each(
  NAMES.flatMap((name) => [
    ["removeAction", { action: name }],
    ["removeQuery", { query: name }],
    ["renameAction", { from: name, to: "mailEUOffer3" }],
    ["renameQuery", { from: name, to: "mailEUOffer3" }],
  ]) as [string, Record<string, string>][],
)("after %s %j core knows the files the generator then writes", (operation, args) => {
  const left = after(operation, args);
  expect(left.written).not.toEqual(written);
  expect(left.written).toEqual(generatedPaths(left.spec));
});
