import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { kitSources } from "@smithable/adapter-tanstack";
import { checkStyleRule, withStyleRule } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { databasePath, snapshotDatabase } from "./database.js";
import { detach, detachedText, withoutListed } from "./detach.js";
import { git } from "./git.js";
import { smithableEditor } from "./preview-editor.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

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

test("taking a detach back keeps the deployment key and can still undo a database change", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
  dirs.push(dir);
  const spec = join(dir, "smithable.yml");
  const before = "smithable: 0.1\napp: { name: Shop }\n";
  writeFileSync(spec, before);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "README.md"), "# Shop\n");
  mkdirSync(join(dir, ".smithable"));
  writeFileSync(join(dir, ".smithable", "files.json"), '{"files":[]}');
  expect(git(dir, ["init", "-q"]).ok).toBe(true);
  expect(git(dir, ["config", "user.name", "Fixture"]).ok).toBe(true);
  expect(git(dir, ["config", "user.email", "fixture@example.test"]).ok).toBe(true);
  expect(git(dir, ["add", "."]).ok).toBe(true);
  expect(git(dir, ["commit", "-qm", "smithable: start of history"]).ok).toBe(true);

  const dbPath = databasePath(dir);
  mkdirSync(dirname(dbPath), { recursive: true });
  {
    using db = new DatabaseSync(dbPath);
    db.exec(
      "CREATE TABLE ratings (id INTEGER PRIMARY KEY, score INTEGER); INSERT INTO ratings VALUES (1, 2)",
    );
  }
  expect(snapshotDatabase(dir, "before")).toBe(true);
  const key = join(dir, "data", ".smithable", "auth-secret");
  writeFileSync(key, "fixture-deployment-key", { mode: 0o600 });
  writeFileSync(spec, before.replace("Shop", "Store"));
  expect(
    git(dir, [
      "commit",
      "-qam",
      'smithable: Rename app\n\nSmithable-Op: {"op":"editSpec","args":{}}\nSmithable-Snapshot: before',
    ]).ok,
  ).toBe(true);
  {
    using db = new DatabaseSync(dbPath);
    db.exec("UPDATE ratings SET score = 3");
  }

  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  expect(git(dir, ["checkout", "--", "."]).ok).toBe(true);
  expect(git(dir, ["clean", "-fd", "--", "docs/smithable"]).ok).toBe(true);
  const back = captureIo();
  expect(await undoLatest(dir, back, { yes: true }), back.stderr).toBe(0);
  expect(readFileSync(spec, "utf8")).toBe(before);
  expect(readFileSync(key, "utf8")).toBe("fixture-deployment-key");
  using db = new DatabaseSync(dbPath, { readOnly: true });
  expect(db.prepare("SELECT score FROM ratings WHERE id = 1").get()).toEqual({ score: 2 });
});

test("only Studio preview loads the background bridge and detach keeps plain Landing source", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
  dirs.push(dir);
  const path = "src/kit/LandingSection.tsx";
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
  const mark = "data-sm-background={translated.live ? texts : undefined}";
  expect(preview).toContain(mark);
  expect(preview).toContain("translated.live = true;");
  expect(preview).toContain('window.addEventListener("section-background", refresh)');
  // The sections' one way to their texts subscribes; what it was is still what gives them.
  expect(preview).toContain("function inLanguage<P>(props: P): P {");
  expect(preview?.match(/export function translated</g)).toHaveLength(1);
  expect(preview).toContain("return inLanguage(background ? { ...props, ...background } : props);");
  // Each kind of section takes its props through it, once and as the first thing it does.
  const kinds = Object.entries(kitSources).filter(([file]) =>
    /^src\/kit\/Landing(?!Layout)\w*\.tsx$/.test(file),
  );
  expect(
    kinds.flatMap(([, text]) =>
      [...text.matchAll(/ {2}return (\w+)View\(translated\(props\)\);/g)].map(([, kind]) => kind),
    ),
  ).toHaveLength(12);
  // Those that name their own place, and so are marked themselves; the others stand in a Section.
  expect(
    kinds.flatMap(([file, text]) => {
      const at = join(dir, file);
      if (at !== landing) writeFileSync(at, text);
      const marked = studio.load(at)?.includes(mark);
      if (at !== landing) rmSync(at);
      expect(marked ?? false, file).toBe(text.includes("sectionHooks(texts)}"));
      return marked ? [file.slice("src/kit/Landing".length, -".tsx".length)] : [];
    }),
  ).toEqual(["CallToAction", "Hero", "MediaText", "Section", "Text"]);
  expect(other.load(landing)).toBeUndefined();
  expect(studio.load(`${landing}?raw`)).toBeUndefined();
  expect(readFileSync(landing, "utf8")).toBe(source);

  // A modified renderer keeps its ordinary refresh and does not acknowledge a background patch.
  writeFileSync(
    landing,
    source.replace(
      "export function translated<P>(props: P): P {",
      "export function said<P>(props: P): P {",
    ),
  );
  expect(studio.load(landing)).toBeUndefined();
  writeFileSync(
    landing,
    source.replace("return SectionView(translated(props));", "return SectionView(props);"),
  );
  expect(studio.load(landing)).toBeUndefined();
  writeFileSync(landing, source);

  // So does one section changed in its own file, however it is written: only one that is as the
  // kit has it is marked, and none is while the shared file does not subscribe.
  const hero = join(dir, "src/kit/LandingHero.tsx");
  const drawn = kitSources["src/kit/LandingHero.tsx"] ?? "";
  const loaded = (text: string) => {
    writeFileSync(hero, text);
    return studio.load(hero);
  };
  const places = drawn.split("{...sectionHooks(texts)}").length - 1;
  expect(places).toBeGreaterThan(1);
  expect(loaded(drawn)?.split(mark)).toHaveLength(places + 1);
  expect(other.load(hero)).toBeUndefined();
  const view = "  return HeroView(translated(props));";
  expect(drawn).toContain(view);
  for (const instead of [
    "  return HeroView(props);",
    `  // ${view.trim()}\n  return HeroView(props);`,
    `  if (props.texts) return HeroView(props);\n${view}`,
  ]) {
    const changed = drawn.replace(view, instead);
    expect(loaded(changed)).toBeUndefined();
    expect(loaded(changed.replaceAll("sectionHooks(", "hooks ("))).toBeUndefined();
  }
  // The kit's own function kept in a comment, and another in its place.
  const own = /^export function Hero\([\s\S]*?^\}$/m.exec(drawn)?.[0] ?? "";
  expect(own).toContain(view);
  const beside = own.replace(view, "  return HeroView(props);");
  expect(loaded(drawn.replace(own, `/*\n${own}\n*/\n${beside}`))).toBeUndefined();
  rmSync(hero);

  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  const detached = readFileSync(landing, "utf8");
  expect(detached).toContain("export function translated<P>(props: P): P {");
  expect(detached).not.toMatch(
    /data-sm-background|"section-background"|sectionBackgrounds|inLanguage|translated\.live/,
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

test("detach takes out what holds the app to the list, or says how when a file was edited", () => {
  const names = {
    "vite.config.ts": "listedAnswers",
    "src/router.tsx": "listedTree",
    "src/start.ts": "refusedCall",
  };
  const texts = Object.fromEntries(
    Object.keys(names).map((path) => [
      path,
      readFileSync(join(import.meta.dirname, "../../adapter-tanstack/templates", path), "utf8"),
    ]),
  );
  for (const [path, name] of Object.entries(names)) {
    expect(texts[path]).toContain(name);
    expect(withoutListed(path, texts[path] as string)).not.toMatch(/listed/i);
  }
  expect(withoutListed("src/router.tsx", texts["src/router.tsx"] as string)).toContain(
    "    routeTree,\n",
  );
  expect(withoutListed("src/start.ts", texts["src/start.ts"] as string)).toContain(
    "requestMiddleware: [trace, ownPages],",
  );
  const project = (edited: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "smithable-detach-"));
    dirs.push(dir);
    writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shop\n");
    writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
    mkdirSync(join(dir, ".smithable"));
    writeFileSync(join(dir, ".smithable", "files.json"), '{"files":[]}');
    mkdirSync(join(dir, "src/kit"), { recursive: true });
    for (const kit of ["listed-answers.ts", "listed.server.ts"])
      writeFileSync(join(dir, "src/kit", kit), "export {};\n");
    for (const [path, text] of Object.entries({ ...texts, ...edited }))
      writeFileSync(join(dir, path), text);
    return dir;
  };
  const dir = project();
  const io = captureIo();
  expect(detach(dir, io), io.stderr).toBe(0);
  for (const [path, text] of Object.entries(texts))
    expect(readFileSync(join(dir, path), "utf8")).toBe(withoutListed(path, text));
  expect(readdirSync(join(dir, "src/kit"))).toEqual([]);

  // One edited file stops it before any other is touched.
  for (const [path, from, to] of [
    ["vite.config.ts", "listedAnswers(import.meta.dirname)", "listedAnswers(here)"],
    ["src/router.tsx", "listed(routeTree)", "listed(routeTree as never)"],
    ["src/start.ts", "[trace, listed, ownPages]", "[listed, trace, ownPages]"],
  ] as const) {
    const edited = (texts[path] as string).replace(from, to);
    expect(edited).not.toBe(texts[path]);
    const kept = project({ [path]: edited });
    const refused = captureIo();
    expect(detach(kept, refused), path).toBe(1);
    expect(refused.stderr).toContain(`${path} was edited`);
    for (const [other, text] of Object.entries({ ...texts, [path]: edited }))
      expect(readFileSync(join(kept, other), "utf8")).toBe(text);
    expect(readdirSync(kept)).toContain("smithable.yml");
  }
});
