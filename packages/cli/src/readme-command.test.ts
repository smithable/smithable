import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readme } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

const crm = (name: string) =>
  readFileSync(new URL(`../../../examples/crm/${name}`, import.meta.url), "utf8");

test("the README's container command, copied as it is, stops before Docker without a secret", () => {
  const ir = validateSpec({ path: "smithable.yml", text: crm("smithable.yml") }).ir;
  const auth = validateAuth({ path: "smithable.auth.yml", text: crm("smithable.auth.yml") }).auth;
  if (!ir || !auth) throw new Error("the crm example is invalid");
  const command = readme(ir, false, auth).match(/^.*\bdocker run .*$/m)?.[0] ?? "";
  // In a shell, with a stand-in for docker that says what it was given.
  const run = (env: Record<string, string>) =>
    spawnSync("/bin/sh", ["-c", `docker() { echo "ran with $BETTER_AUTH_SECRET"; }\n${command}`], {
      env,
      encoding: "utf8",
    });
  for (const env of [{}, { BETTER_AUTH_SECRET: "" }] as Record<string, string>[]) {
    const refused = run(env);
    expect(refused.status).not.toBe(0);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("first set it to at least 32 random characters");
  }
  expect(run({ BETTER_AUTH_SECRET: "the reader's own" }).stdout).toBe(
    "ran with the reader's own\n",
  );
});
