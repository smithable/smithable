import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkStyleRule, withStyleRule } from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { detach } from "./detach.js";
import { captureIo } from "./test-io.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("detach keeps applied style rules and drops Smithable's markers around them", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
  dirs.push(dir);
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shop\n");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  mkdirSync(join(dir, ".smithable"));
  writeFileSync(join(dir, ".smithable", "files.json"), '{"files":[]}');
  mkdirSync(join(dir, "src", "custom"), { recursive: true });
  const checked = checkStyleRule('[data-kit="card"] { color: #aa0000 }');
  if (!checked.ok) throw new Error(checked.reason);
  const added = withStyleRule("/* mine */\n", checked.rule);
  if (!added.ok) throw new Error(added.reason);
  writeFileSync(join(dir, "src", "custom", "styles.css"), added.text);
  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  const styles = readFileSync(join(dir, "src", "custom", "styles.css"), "utf8");
  expect(styles).toContain('[data-kit="card"] {\n  color: #aa0000;\n}');
  expect(styles.toLowerCase()).not.toContain("smithable");
  expect(readFileSync(join(dir, "README.md"), "utf8")).not.toMatch(/style rules?/i);
});
