import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { parse } from "@babel/parser";
import {
  customPageSource,
  generateApp,
  readme,
  SURFACE,
  surfaceOf,
  surfaceText,
} from "@smithable/adapter-tanstack";
import { describe, expect, test } from "vitest";
import { customNew, customOutside, ownFiles, startingImports } from "./custom-code.js";
import { detachedText, LISTED, withoutListed } from "./detach.js";
import { generate } from "./generate.js";
import { importsOf, outsideLine, outsideOf } from "./surface-check.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { unlisted } from "./unlisted.js";
import { loadSpec } from "./validate.js";

// The approved surface against the apps it is for (docs/design/custom-code-surface.md §6).
const repo = resolve(import.meta.dirname, "../../..");
const quiet = { out: () => {}, err: () => {} };
const examples = readdirSync(join(repo, "examples"))
  .filter((name) => existsSync(join(repo, "examples", name, "smithable.yml")))
  .map((name) => {
    const dir = join(repo, "examples", name);
    const { ir, auth, content, ux } = loadSpec(dir, quiet);
    if (!ir || !auth) throw new Error(`${name} does not load`);
    const options = {
      smithableVersion: "",
      auth,
      ...(content ? { content } : {}),
      ...(ux ? { ux } : {}),
    };
    return {
      name,
      dir,
      loaded: { ir, auth, content, ux },
      options,
      files: generateApp(ir, options),
    };
  });
type Example = (typeof examples)[number];
const fileOf = ({ files }: Example, module: string) =>
  files.find((f) => [".ts", ".tsx"].some((end) => f.path === `src/${module.slice(2)}${end}`));

interface Node {
  type: string;
  start: number;
  end: number;
  body?: Node;
  [key: string]: unknown;
}
const inside = (node: Node): Node[] => [
  node,
  ...Object.entries(node)
    .filter(([key]) => !/loc|Comments$/.test(key))
    .flatMap(([, value]) => value)
    .filter((v): v is Node => typeof (v as Node | null)?.type === "string")
    .flatMap(inside),
];

/**
 * Each exported declaration of a file as it is written, its functions without what they do. A name
 * the file passes on from one beside it is read there: `beside` gives that file's text. An
 * `export type { … } from` stays as it is written.
 */
function signatures(
  text: string,
  beside: (file: string) => string | undefined = () => undefined,
): Map<string, string> {
  const { program, comments } = parse(text, {
    sourceType: "module",
    plugins: ["typescript", "jsx"],
  }) as unknown as { program: { body: Node[] }; comments: Node[] };
  const out = new Map<string, string>();
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration") continue;
    const from = (statement.source as { value: string } | null)?.value;
    if (from && statement.exportKind !== "type") {
      const there = signatures(beside(from) ?? "", beside);
      for (const { local, exported } of statement.specifiers as {
        local: { name: string };
        exported: { name: string };
      }[]) {
        const said = there.get(local.name);
        if (said !== undefined) out.set(exported.name, said);
      }
      continue;
    }
    const bodies = inside(statement)
      .filter((n) => /Function|Method/.test(n.type) && n.body && !n.type.startsWith("TS"))
      .map((n) => n.body as Node);
    let written = "";
    let at = statement.start;
    for (const cut of [...bodies, ...comments].sort((a, b) => a.start - b.start)) {
      if (cut.start < at || cut.end > statement.end) continue;
      written += `${text.slice(at, cut.start)}${bodies.includes(cut) ? "{}" : ""}`;
      at = cut.end;
    }
    written = `${written}${text.slice(at, statement.end)}`.replace(/\n\s*\n/g, "\n");
    const declared = statement.declaration as Node | null;
    const ids = declared
      ? ((declared.declarations as Node[] | undefined) ?? [declared]).map((d) => d.id)
      : (statement.specifiers as Node[]).map((s) => s.exported);
    for (const id of ids) out.set((id as { name: string }).name, written);
  }
  return out;
}

/** What a module of an example exports, wherever beside it each name is written. */
const exportsOf = (example: Example, { path, content }: { path: string; content: string }) =>
  signatures(
    content,
    (file) => fileOf(example, `#/${posix.join(posix.dirname(path.slice(4)), file)}`)?.content,
  );

describe.each(examples.map((e) => [e.name, e] as const))("%s", (name, example) => {
  const { loaded, options, files, dir } = example;

  test("has every module that is there for every app, and each exports its names", () => {
    const missing: string[] = [];
    for (const { module, names } of surfaceOf(loaded.ir, loaded.content)) {
      if (!module.startsWith("#/") || module.endsWith("/*")) continue;
      const file = fileOf(example, module);
      const rule = SURFACE.find((e) => e.module === module);
      // An app with no kind of record has nothing for these to work with.
      const records = /together|hooks|testing/.test(module) && !loaded.ir.models.length;
      if (!file) {
        if (!rule?.when && !records) missing.push(module);
        continue;
      }
      const there = exportsOf(example, file);
      for (const n of names ?? []) if (!there.has(n)) missing.push(`${module} ${n}`);
    }
    expect(missing).toEqual([]);
  });

  test("every stub, and every page customized, passes", () => {
    const made = files
      .filter((f) => f.zone === "custom")
      .map(({ path, content }) => ({ path, text: content }));
    for (const page of loaded.ir.pages)
      if (page.pattern.kind === "crud" || page.pattern.kind === "dashboard")
        made.push({
          path: `src/custom/pages/${page.id}.tsx`,
          text: customPageSource(loaded.ir, page.id, options),
        });
    const rules = {
      ir: loaded.ir,
      content: loaded.content,
      surface: surfaceOf(loaded.ir, loaded.content),
      packages: [],
      pages: startingImports(loaded, made),
    };
    expect(outsideOf(made, rules).map(outsideLine)).toEqual([]);
  });

  test("generated, no file of it is refused as one the spec does not name", async () => {
    const app = tempDir("smithable-listed-");
    cpSync(dir, app, { recursive: true });
    const io = captureIo();
    expect(await generate(app, io, { tools: false, force: false }), io.stderr).toBe(0);
    const { ir, auth, ...rest } = loadSpec(app, quiet);
    if (!ir || !auth) throw new Error("invalid");
    const spec = { ...rest, ir, auth };
    for (const whole of [false, true])
      expect(unlisted(app, spec, whole).map(outsideLine)).toEqual([]);
    // One of its own functions, moved to a file that Smithable does not write, is.
    writeFileSync(
      join(app, "src/lib/more.ts"),
      'import { createServerFn } from "@tanstack/react-start";\nexport const more = createServerFn().handler(async () => 1);\n',
    );
    expect(unlisted(app, spec).map((o) => o.file)).toEqual(["src/lib/more.ts"]);
  }, 60_000);

  test("its own code passes, but for a file that is the owner's own", () => {
    // The menu of today is read past the visitor's rights on purpose (§5).
    const own = name === "restaurant" ? ["src/custom/sections/todays-menu.server.ts"] : [];
    expect(ownFiles(dir)).toEqual(own);
    expect([...new Set(customOutside(dir, loaded).map((o) => o.file))]).toEqual(own);
    if (own.length) expect(customNew(dir, loaded)).toEqual([]);
    // What such a file lets out is decided in it: Smith may change the files beside it.
    for (const path of own) {
      const text = readFileSync(join(dir, path), "utf8");
      const modules = importsOf({ path, text }).map((i) => i.module);
      expect(modules).toContain("#/db");
      expect(modules.filter((m) => /^\.|custom\//.test(m))).toEqual([]);
    }
  });
});

test("each entry is there in an example, and a test names each of its functions", () => {
  for (const { module, names, covered, when } of SURFACE) {
    if (!module.startsWith("#/") || module.endsWith("/*")) continue;
    if (!module.includes("<") && when)
      expect(
        examples.some((e) => fileOf(e, module)),
        module,
      ).toBe(true);
    const texts = (covered ?? []).map((path) => readFileSync(join(repo, path), "utf8")).join("\n");
    // Its types are held by the signatures below.
    const unnamed = (names ?? []).filter(
      (name) =>
        (/^[a-z]/.test(name) || ["PageHeader", "AppLink", "SaveButton"].includes(name)) &&
        !new RegExp(`\\b${name}\\b`).test(texts),
    );
    expect(unnamed, module).toEqual([]);
  }
});

test("the written signatures: a change here is a change to every app's own code", () => {
  const crm = examples.find((e) => e.name === "crm") as Example;
  const written = surfaceOf(crm.loaded.ir, crm.loaded.content).flatMap(({ module, names }) => {
    const example = [crm, ...examples].find((e) => fileOf(e, module));
    const from = example && fileOf(example, module);
    if (!from || !names?.length) return [];
    const there = exportsOf(example, from);
    const own = names.map((n) => there.get(n) ?? `no ${n}`);
    // A section of a landing page is its view's: what that takes is what custom code gives.
    const views = own.flatMap((text) =>
      [...text.matchAll(/typeof (\w+View)\b/g)].map(([, view]) => {
        const file = crm.files.find((f) => f.content.includes(`export function ${view}(`));
        return signatures(file?.content ?? "").get(view as string) ?? `no ${view}`;
      }),
    );
    return [`// ${module}`, ...own, ...views, ""];
  });
  expect(written.join("\n")).toMatchSnapshot();
});

test("the README of an app has the list, with the libraries it declares; a detached one does not", () => {
  const crm = examples.find((e) => e.name === "crm") as Example;
  const readme = generateApp(crm.loaded.ir, {
    ...crm.options,
    packages: { "chart.js": "4.4.1" },
  }).find((f) => f.path === "README.md")?.content;
  expect(readme).toContain(surfaceText(["chart.js"]));
  expect(readme).toContain("- `chart.js`");
});

/** The one line an app has when its own ux file asks for "Built with Smithable" (builtWith). */
const ASKED =
  'src/generated/site.ts: builtWith: { name: "Smithable", href: "https://smithable.ai" },';

// The app walk detaches crm alone (T5785): here is what every example's own files say after it.
test.each(examples)(
  "$name: detached, nothing generated names Smithable but the line it asks for",
  (example) => {
    const { ir, auth } = example.loaded;
    const said = example.files
      .filter((f) => f.path.startsWith("src/") && !f.path.startsWith("src/custom/"))
      // Detaching takes these away.
      .filter((f) => !LISTED.includes(f.path))
      .map((f) => [f.path, detachedText(f.content)] as const)
      .concat([["README.md", readme(ir, true, auth)]])
      .flatMap(([path, text]) =>
        text
          .split("\n")
          .filter((line) => /smithable/i.test(line))
          .map((line) => `${path}: ${line.trim()}`),
      );
    expect(said).toEqual(example.options.ux?.builtWith ? [ASKED] : []);
    // And nothing of what held it to its list is left behind, whatever its generator put in.
    for (const { path, content } of example.files)
      if (!LISTED.includes(path) && /listedAnswers|listedTree|refusedCall/.test(content))
        expect(withoutListed(path, content), path).not.toMatch(
          /\blisted\b|listedAnswers|listedTree|refusedCall/,
        );
  },
);
