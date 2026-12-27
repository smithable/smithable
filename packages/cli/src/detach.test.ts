import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kitSources } from "@smithable/adapter-tanstack";
import { checkStyleRule, withStyleRule } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { detach, detachedText } from "./detach.js";
import { smithableEditor } from "./preview-editor.js";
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

test("detach moves the content file of every language with the other spec files", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
  dirs.push(dir);
  const specs = {
    "smithable.yml": "smithable: 0.1\napp:\n  name: Shop\n",
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
    "smithable.content.yml": "smithableContent: 0.1\nlanguages: [sv]\n",
    "smithable.content.sv.yml": "smithableContent: 0.1\n",
  };
  for (const [name, text] of Object.entries(specs)) writeFileSync(join(dir, name), text);
  mkdirSync(join(dir, ".smithable"));
  writeFileSync(join(dir, ".smithable", "files.json"), '{"files":[]}');
  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  expect(readdirSync(join(dir, "docs", "smithable")).sort()).toEqual(Object.keys(specs).sort());
  expect(readdirSync(dir).filter((f) => f.startsWith("smithable"))).toEqual([]);
});

test("only Studio preview loads the background bridge and detach keeps plain Landing source", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
  dirs.push(dir);
  const path = "src/kit/Landing.tsx";
  const landing = join(dir, path);
  const source = kitSources[path];
  if (!source) throw new Error("Missing Landing template");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shop\n");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  mkdirSync(join(dir, ".smithable"));
  writeFileSync(
    join(dir, ".smithable", "files.json"),
    JSON.stringify({ files: [{ path, sha256: "0".repeat(64) }] }),
  );
  mkdirSync(join(dir, "src", "kit"), { recursive: true });
  writeFileSync(landing, source);

  const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
  const { studio, other } = (() => {
    try {
      return { studio: smithableEditor({ holdUpdates: true }), other: smithableEditor() };
    } finally {
      cwd.mockRestore();
    }
  })();
  const preview = studio.load(landing);
  expect(preview).toContain('"data-sm-background": texts');
  expect(preview).toContain('window.addEventListener("section-background", refresh)');
  expect(preview).toContain("return HeroView(usePreviewBackground(props));");
  expect(preview).toContain("return TextSectionView(usePreviewBackground(props));");
  expect(other.load(landing)).toBeUndefined();
  expect(studio.load(`${landing}?raw`)).toBeUndefined();
  expect(readFileSync(landing, "utf8")).toBe(source);

  // A modified renderer keeps its ordinary refresh and does not acknowledge a background patch.
  writeFileSync(
    landing,
    source.replace("return HeroView(translated(props));", "return HeroView(props);"),
  );
  expect(studio.load(landing)).toBeUndefined();
  writeFileSync(landing, source);

  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  const detached = readFileSync(landing, "utf8");
  expect(detached).toContain("return HeroView(translated(props));");
  expect(detached).not.toMatch(
    /data-sm-background|"section-background"|sectionBackgrounds|usePreviewBackground/,
  );
});

test("detaching changes the notice key and the hosted push choice only in their declarations", () => {
  const title = 'const title = "smithable:notice-sound";';
  const sound = 'const SOUND = "smithable:notice-sound";';
  const choice =
    '  const mine = process.env.SMITHABLE_HOSTED_LEVEL === "strict" ? [] : offered(viewer);';
  expect(detachedText([title, sound, choice].join("\n"))).toEqual(
    [title, 'const SOUND = "app:notice-sound";', "  const mine = offered(viewer);"].join("\n"),
  );
});
