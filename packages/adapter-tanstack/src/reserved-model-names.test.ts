import {
  type AuthIR,
  RESERVED_WORDS,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { parseAst } from "vitest/node";
import { generateApp } from "./generate.js";

// A model's name is written into the code, so a model named Case or New must not become a variable
// "case" or "new" (T5994). Every such word at once, in an app with what writes the most of names:
// the trash with the administrators' page of it, references, actions and counts.
// In quotes, since True and Null are not names to YAML.
const models = [...RESERVED_WORDS].map(
  (word) => `"${word.charAt(0).toUpperCase()}${word.slice(1)}"`,
);

test("a model may be named as any word of the language: every generated file still parses", () => {
  const spec = `smithable: 0.1
app: { name: Words, currency: EUR }
models:
${models
  .map(
    (name, i) => `  ${name}:
    trash: true
    fields:
      name: string! unique
      state: draft | sent
      on: date
      cost: money
      next: ${models[(i + 1) % models.length]}
      photo: picture`,
  )
  .join("\n")}
actions:
${models.map((name, i) => `  send${i}: { on: ${name}, set: { state: sent } }`).join("\n")}
pages:
  start:
    dashboard:
${models.map((name, i) => `      n${i}: { count: ${name} }`).join("\n")}
${models.map((name, i) => `  p${i}: { crud: ${name}, actions: [send${i}] }`).join("\n")}
  team: { users: manage }
`;
  const read = validateSpec({ path: "smithable.yml", text: spec });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = read.ir as SpecIR;
  const text =
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: { description: Runs it. } }\ndefaultAccess: shared\n";
  const signIn = validateAuth({ path: "smithable.auth.yml", text }, ir);
  expect(signIn.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth: signIn.auth as AuthIR });
  expect(files.find((f) => f.path === "src/routes/team/trash.tsx")?.content).toContain(
    "case: case_.rows",
  );
  const broken = files
    .filter((f) => /\.tsx?$/.test(f.path))
    .flatMap((f) => {
      try {
        parseAst(f.content, { lang: f.path.endsWith("x") ? "tsx" : "ts" });
        return [];
      } catch (error) {
        return [`${f.path}: ${(error as Error).message.slice(0, 300)}`];
      }
    });
  expect(broken).toEqual([]);
});
