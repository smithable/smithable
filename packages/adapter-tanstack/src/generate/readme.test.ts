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

test("the container command passes sign-in's two settings, only to an app with sign-in", () => {
  const text = (end: string) => Object.entries(crm).find(([path]) => path.endsWith(end))?.[1] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: text("smithable.yml") }).ir;
  const auth = validateAuth({ path: "smithable.auth.yml", text: text("smithable.auth.yml") }).auth;
  if (!ir || !auth) throw new Error("the crm example is invalid");
  const command = (readmeText: string) => readmeText.match(/^docker run .*$/m)?.[0];
  expect(command(readme(ir, false, auth))).toContain(
    '-e BETTER_AUTH_SECRET="<at least 32 random characters>" -e BETTER_AUTH_URL=http://localhost:3000 ',
  );
  expect(command(readme(ir, false, { ...auth, signIn: "none" }))).not.toContain("BETTER_AUTH");
  expect(command(readme(ir))).not.toContain("BETTER_AUTH");
});
