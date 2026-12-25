import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Diagnostic, EDITABLE_FILES, type EditableFile, type ThemeIR } from "@smithable/core";
import { afterAll, describe, expect, test } from "vitest";
import { loadPlugins } from "./plugins.js";
import { loadSpec, projectThemes, projectTranslations } from "./validate.js";

// The terminal and Studio's tab read a project with the same function of core's (readProject).

// Studio's own code, by a path the type check does not follow: it is another program's source.
const TAB = "../../../apps/studio/src/engine.ts";
type Files = { spec?: string; content?: string; translations?: Record<string, string> };
const { readSpec, checkFile } = (await import(TAB)) as {
  readSpec: (
    files: Files,
    text: undefined,
    plugins: unknown[],
    themes: ThemeIR[],
  ) => { findings: Diagnostic[] };
  checkFile: (
    files: Files,
    file: EditableFile,
    text: string,
    plugins: unknown[],
    themes: ThemeIR[],
  ) => { diagnostics: Diagnostic[] };
};

const editable = Object.keys(EDITABLE_FILES) as EditableFile[];

/**
 * What the terminal says of the project in `dir`, each file by its name in the project. Not of its
 * sample files: the tab is not given those.
 */
function terminal(dir: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  loadSpec(dir, { out: () => {}, err: () => {} }, [], found);
  const named = (text: string) => text.replaceAll(join(dir, "/"), "");
  return found
    .map((d) => ({ ...d, file: named(d.file), message: named(d.message) }))
    .filter((d) => !d.file.startsWith("samples"));
}

/** The project as Studio's server hands it to the tab, read there. */
function tab(dir: string) {
  const read = (file: string) =>
    existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : undefined;
  const files: Files = {
    ...Object.fromEntries(
      Object.entries({ ...EDITABLE_FILES, "smithable.kept.yml": "kept" }).map(([file, key]) => [
        key,
        read(file),
      ]),
    ),
    translations: projectTranslations(dir),
  };
  const plugins = loadPlugins(dir);
  const themes = projectThemes(dir);
  return {
    findings: readSpec(files, undefined, plugins, themes).findings,
    /** What Code says with the file open. */
    code: (file: EditableFile, text = read(file)) =>
      text === undefined ? [] : checkFile(files, file, text, plugins, themes).diagnostics,
  };
}

const examples = resolve(import.meta.dirname, "../../../examples");
const names = readdirSync(examples).filter((n) => existsSync(join(examples, n, "smithable.yml")));

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  made.push(mkdtempSync(join(tmpdir(), "one-reader-")));
  return made.at(-1) as string;
};

/** A copy of an example's spec files, to change. */
function copyOf(name: string): string {
  const dir = folder();
  for (const file of readdirSync(join(examples, name)))
    if (/^smithable.*\.yml$|^samples$/.test(file))
      cpSync(join(examples, name, file), join(dir, file), { recursive: true });
  return dir;
}

describe("the terminal and the tab say the same of", () => {
  test.each(names)("the %s example", (name) => {
    const dir = join(examples, name);
    const said = terminal(dir);
    const { findings, code } = tab(dir);
    expect(findings).toEqual(said);
    for (const file of editable) expect(code(file)).toEqual(said.filter((d) => d.file === file));
  });

  test("a mail with a placeholder its reader may not see", () => {
    const dir = copyOf("support");
    const path = join(dir, "smithable.content.yml");
    const text = readFileSync(path, "utf8").replace(
      "\noutgoing:\n",
      "\noutgoing:\n  replySent:\n    text: Your case is {supportCase.status}.\n",
    );
    // Typed in Code and not saved yet, and then saved.
    const typed = tab(dir).code("smithable.content.yml", text);
    writeFileSync(path, text);
    const said = terminal(dir);
    const errors = said.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ file: "smithable.content.yml" });
    expect(errors[0]?.message).toContain("supportCase.status");
    expect(typed).toEqual(said.filter((d) => d.file === "smithable.content.yml"));
    expect(tab(dir).findings).toEqual(said);
  });

  test("the same mail in the app's other language", () => {
    const dir = copyOf("support");
    const path = join(dir, "smithable.content.yml");
    writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\nlanguages: [sv]\n`);
    writeFileSync(
      join(dir, "smithable.content.sv.yml"),
      "smithableContent: 0.1\noutgoing:\n  replySent:\n    text: Ditt ärende är {supportCase.status}.\n",
    );
    const said = terminal(dir);
    expect(said.filter((d) => d.severity === "error")).toMatchObject([
      { file: "smithable.content.sv.yml" },
    ]);
    expect(tab(dir).findings).toEqual(said);
  });

  test("a cut-out picture in a hero that is not split, whichever of the two files is open", () => {
    const dir = folder();
    const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
    write(
      "smithable.yml",
      "smithable: 0.1\napp: { name: Pots }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n",
    );
    write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
    write(
      "smithable.content.yml",
      `smithableContent: 0.1
pages:
  home:
    hero:
      title: Pots
      image:
        asset: m_aaaaaaaaaaaaaaaaaaaaaaaaaa
        alt: A blue jug
        width: 1600
        widths: [480]
        kind: photograph
        library: { provider: example, style: vessels, subject: pottery, cutout: true }
`,
    );
    write(
      "smithable.ux.yml",
      "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: photo }\n",
    );
    const said = terminal(dir);
    const placed = said.filter((d) => d.severity === "error");
    expect(placed).toMatchObject([{ code: "cutout-place", file: "smithable.content.yml" }]);
    const { findings, code } = tab(dir);
    expect(findings).toEqual(said);
    expect(code("smithable.content.yml")).toEqual(expect.arrayContaining(placed));
    expect(code("smithable.ux.yml")).toEqual(expect.arrayContaining(placed));
  });
});
