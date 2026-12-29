import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { readme } from "./readme.js";

const crm = import.meta.glob("../../../../examples/crm/smithable{,.auth}.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

test("a detached app's README names Smithable nowhere, the style rules' paragraph left out", () => {
  const text = (end: string) => Object.entries(crm).find(([path]) => path.endsWith(end))?.[1] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: text("smithable.yml") }).ir;
  const auth = validateAuth({ path: "smithable.auth.yml", text: text("smithable.auth.yml") }).auth;
  if (!ir) throw new Error("the crm example is invalid");
  expect(readme(ir, false, auth)).toContain("smithable style add");
  expect(readme(ir, true, auth)).not.toMatch(/smithable/i);
});

test("the container command takes sign-in's secret from the reader, only in an app with sign-in", () => {
  const text = (end: string) => Object.entries(crm).find(([path]) => path.endsWith(end))?.[1] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: text("smithable.yml") }).ir;
  const auth = validateAuth({ path: "smithable.auth.yml", text: text("smithable.auth.yml") }).auth;
  if (!ir || !auth) throw new Error("the crm example is invalid");
  const command = (readmeText: string) => readmeText.match(/^.*\bdocker run .*$/m)?.[0] ?? "";
  const withSignIn = command(readme(ir, false, auth));
  expect(withSignIn).toMatch(/^BETTER_AUTH_SECRET="\$\{BETTER_AUTH_SECRET:\?[^}]+\}" docker run /);
  expect(withSignIn).toContain(
    " --env BETTER_AUTH_SECRET -e BETTER_AUTH_URL=http://localhost:3000 ",
  );
  for (const without of [readme(ir, false, { ...auth, signIn: "none" }), readme(ir)])
    expect(command(without)).toMatch(/^docker run (?!.*BETTER_AUTH)/);
});
