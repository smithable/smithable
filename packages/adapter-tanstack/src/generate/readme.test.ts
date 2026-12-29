import { spawnSync } from "node:child_process";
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

test("the container command takes sign-in's secret from the reader, and refuses without one", () => {
  const text = (end: string) => Object.entries(crm).find(([path]) => path.endsWith(end))?.[1] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: text("smithable.yml") }).ir;
  const auth = validateAuth({ path: "smithable.auth.yml", text: text("smithable.auth.yml") }).auth;
  if (!ir || !auth) throw new Error("the crm example is invalid");
  const command = (readmeText: string) => readmeText.match(/^.*\bdocker run .*$/m)?.[0] ?? "";
  const withSignIn = command(readme(ir, false, auth));
  expect(withSignIn).toContain(" --env BETTER_AUTH_SECRET -e BETTER_AUTH_URL=http://localhost:3000 ");
  // The line as copied, in a shell, with a stand-in for docker that says what it was given.
  const run = (env: Record<string, string>) =>
    spawnSync("/bin/sh", ["-c", `docker() { echo "ran with $BETTER_AUTH_SECRET"; }\n${withSignIn}`], {
      env,
      encoding: "utf8",
    });
  for (const env of [{}, { BETTER_AUTH_SECRET: "" }]) {
    const refused = run(env);
    expect(refused.status).not.toBe(0);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("first set it to at least 32 random characters");
  }
  expect(run({ BETTER_AUTH_SECRET: "the reader's own" }).stdout).toBe("ran with the reader's own\n");
  for (const without of [readme(ir, false, { ...auth, signIn: "none" }), readme(ir)])
    expect(command(without)).toMatch(/^docker run (?!.*BETTER_AUTH)/);
});
