import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The assistant's and /mcp's tools look a kind of record up by its name (T5405). Typed as the
// union of every kind's own types, the generated module failed the app's type check (TS2590) from
// some thirty kinds on; the type check of an app that large takes minutes, so what caused it is
// held here, and scripts/typecheck-app.sh checks that the plain type fits what apps have.
const names = Array.from({ length: 30 }, (_, i) => `Thing${i + 1}`);
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1\napp: { name: Things }\nmodels:\n${names.map((n) => `  ${n}: { fields: { name: string!, state: "open | shut" } }`).join("\n")}\nactions:\n${names.map((n) => `  shut${n}: { on: ${n}, when: { state: open }, set: { state: shut } }`).join("\n")}\npages:\n${names.map((n) => `  ${n.toLowerCase()}s: { crud: ${n}, actions: [shut${n}] }`).join("\n")}\n  team: { users: manage }\n`,
}).ir as SpecIR;

test.each([
  ["ask.server.ts", "ChangeKind", "assistant: { for: signed-in, may: change }\n"],
  ["mcp.server.ts", "ToolKind", ""],
])("%s has one plain type for every kind, however many there are", (file, type, assistant) => {
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all }\napi: { models: all, actions: all, assistants: true }\n${assistant}`,
    },
    ir,
  ).auth as AuthIR;
  const out = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const module = out.find((f) => f.path === `src/generated/${file}`)?.content ?? "";
  expect(module).toContain(`type Kind = ${type};`);
  expect(module).toContain("const KINDS: Record<string, Kind> = {");
  expect(module).toContain("  Thing30: { data: thing30Data,");
  expect(module).not.toContain("typeof KINDS");
});
