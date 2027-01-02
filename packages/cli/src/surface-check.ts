// The check of the app's own code against the approved surface (docs/design/custom-code-surface.md
// §4): each file parsed, each import resolved to the file it means. It says what a file takes that
// is not on the surface, with the line and what to use instead. It is not a sandbox: code that
// wants to get round it can.
import { builtinModules } from "node:module";
import { posix } from "node:path";
import { parse } from "@babel/parser";
import { modelOfFile, modelOfTable, type SurfaceModule } from "@smithable/adapter-tanstack";
import type { ContentIR, SpecIR } from "@smithable/core";

export interface SourceText {
  /** From the project's folder: "src/custom/actions/plan.ts". */
  path: string;
  text: string;
}

/** Something a file has that the surface does not. */
export interface Outside {
  file: string;
  line: number;
  /** What it is, as the list of what was there before names it: "#/db db", "process.env". */
  what: string;
  /** "uses #/db", with what to use instead after it. */
  says: string;
}

export interface Rules {
  ir: SpecIR;
  content?: ContentIR | undefined;
  /** The surface of this app (`surfaceOf`). */
  surface: readonly SurfaceModule[];
  /** The packages smithable.context.yml declares. */
  packages: readonly string[];
  /** What a customized page's starting file imports, by the page's file. */
  pages: ReadonlyMap<string, readonly Import[]>;
}

export interface Import {
  module: string;
  /** "*" for all of it, undefined when only the module is named. */
  name?: string;
}

export interface Node {
  type: string;
  loc?: { start: { line: number } };
  [key: string]: unknown;
}
export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const lineOf = (node: Node) => node.loc?.start.line ?? 1;

/** Every node of a tree, each with the one it is in. */
export function* nodes(root: Node, parent?: Node): Generator<[Node, Node | undefined]> {
  yield [root, parent];
  for (const [key, value] of Object.entries(root)) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    for (const child of Array.isArray(value) ? value : [value])
      if (isNode(child)) yield* nodes(child, root);
  }
}

export const program = (text: string, tsx: boolean, dts = false): Node =>
  parse(text, {
    sourceType: "module",
    // Statements that only declare, and code among them, which a type check does not refuse there.
    errorRecovery: dts,
    plugins: tsx ? ["typescript", "jsx"] : [["typescript", { dts }]],
  }).program as unknown as Node;

const CODE = /\.[cm]?[jt]sx?$/;
const TYPES = /\.d\.[cm]?ts$/;
/** Whether it is a file of types (.d.ts): it is read only when a file takes it as code. */
export const isTypes = (path: string) => TYPES.test(path);
export const isCode = (path: string) => CODE.test(path) && !isTypes(path);
/** A page or a section of one's own: what a person sees and presses, and not what loads its data. */
const isDrawn = (path: string) =>
  /^src\/custom\/(?:pages|sections)\//.test(path) &&
  !isTest(path) &&
  !/\.server\.[cm]?[jt]sx?$/.test(path);
const isTest = (path: string) => /\.(?:test|spec)(?:\.[cm]?[jt]sx?)?$/.test(path);

/** The text an expression is, when it is written out. */
function literal(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "StringLiteral") return node.value as string;
  if (node.type === "TemplateLiteral" && (node.expressions as unknown[]).length === 0)
    return ((node.quasis as Node[])[0] as Node & { value: { cooked: string } }).value.cooked;
  if (node.type === "TSLiteralType") return literal(node.literal);
  return undefined;
}

/**
 * The module an import names: "#/kit/now" however it is written ("../../kit/now.ts"), a file of
 * the project's own as its path ("src/custom/lib/plan"), a package as it is.
 */
export function moduleOf(specifier: string, from: string): string {
  const bare = specifier.replace(/[?].*$/s, "");
  const path = bare.startsWith("#/")
    ? `src/${bare.slice(2)}`
    : bare.startsWith(".")
      ? `${posix.dirname(from)}/${bare}`
      : bare.startsWith("/")
        ? bare.slice(1)
        : undefined;
  if (path === undefined) return bare;
  const file = posix
    .normalize(path)
    .replace(CODE, "")
    .replace(/\/index$/, "");
  if (file.startsWith("src/custom/")) return file;
  return file.startsWith("src/") ? `#/${file.slice(4)}` : `./${file}`;
}
const own = (module: string) => module.startsWith("src/custom/");
/** The drawing components, Smithable's and what the project adds beside them. */
export const DRAWN = "src/components/ui/";
/** What a component there may use beside the surface: one another, and what Smithable's own use. */
const draws = (module: string) =>
  module.startsWith("#/components/ui/") ||
  module === "#/lib/utils" ||
  module === "class-variance-authority";
const ofApp = (module: string) => module.startsWith("#/") || module.startsWith("./");

export interface Taken extends Import {
  line: number;
  /** Written as a type (`import type`): nothing of the file runs. */
  type?: true;
  /** This name alone is written as a type (`import { type A }`): the file still runs. */
  nameOnly?: true;
}

const identifier = (node: unknown, name?: string) =>
  isNode(node) && node.type === "Identifier" && (name === undefined || node.name === name);
/** `object.name` or `object["name"]`: the name. */
const member = (node: Node): string | undefined =>
  node.type === "MemberExpression" || node.type === "OptionalMemberExpression"
    ? node.computed
      ? literal(node.property)
      : ((node.property as Node).name as string | undefined)
    : undefined;
const exported = (node: unknown) =>
  isNode(node) ? ((node.name ?? node.value) as string) : "default";
const isGlobal = (node: unknown) => identifier(node, "globalThis") || identifier(node, "global");

/** The names a declaration gives: `a`, `{ a, b: c }`, `[a, ...b]`, `a = 1`. */
function bound(node: unknown, into: Set<string>): void {
  if (!isNode(node)) return;
  if (node.type === "Identifier") into.add(node.name as string);
  if (node.type === "ObjectPattern")
    for (const p of node.properties as Node[]) bound(p.type === "RestElement" ? p : p.value, into);
  if (node.type === "ArrayPattern") for (const e of node.elements as unknown[]) bound(e, into);
  if (node.type === "AssignmentPattern") bound(node.left, into);
  if (node.type === "RestElement") bound(node.argument, into);
  if (node.type === "TSParameterProperty") bound(node.parameter, into);
}

/** The addresses an import.meta.glob is given, and which of some paths it takes. */
function globOf([first]: Node[], path: string) {
  const given = (first?.type === "ArrayExpression" ? (first.elements as unknown[]) : [first]).map(
    literal,
  );
  const at = (glob: string) =>
    posix.normalize(
      glob.startsWith("#/")
        ? `src/${glob.slice(2)}`
        : glob.startsWith("/")
          ? glob.slice(1)
          : `${posix.dirname(path)}/${glob}`,
    );
  const globs = given.filter((g) => g !== undefined);
  const taken = globs.filter((g) => !g.startsWith("!"));
  const left = globs.filter((g) => g.startsWith("!")).map((g) => at(g.slice(1)));
  return {
    given,
    at,
    taken,
    takes: (paths: readonly string[]) =>
      paths.filter(
        (p) =>
          taken.some((g) => posix.matchesGlob(p, at(g))) &&
          !left.some((g) => posix.matchesGlob(p, g)),
      ),
  };
}

/**
 * Why an import.meta.glob may not be, or undefined when it may: every address it takes is written
 * out and in src/custom/, and none of the tests there is among them. What cannot be told is refused.
 */
function globbed(args: Node[], path: string, tests: readonly string[]): string | undefined {
  const options = args[1];
  const { given, at, taken, takes } = globOf(args, path);
  const moved =
    options !== undefined &&
    (options.type !== "ObjectExpression" ||
      (options.properties as Node[]).some(
        (p) => p.type !== "ObjectProperty" || p.computed || exported(p.key) === "base",
      ));
  if (moved || given.some((g) => g === undefined))
    return "uses import.meta.glob with addresses or options that are not written out, so what it takes cannot be read. Write them as plain text, without base.";
  // Alternatives may lead out of the folder ("./{../../db,parts}/*.ts").
  const inside = (g: string) => own(at(g)) || (path.startsWith(DRAWN) && at(g).startsWith(DRAWN));
  if (!taken.every((g) => inside(g) && !/[{(].*\.\./.test(g)))
    return "uses import.meta.glob on files outside src/custom/. Import each file it needs by name.";
  const test = isTest(path) ? undefined : takes(tests)[0];
  return (
    test &&
    `takes the test ${test} with import.meta.glob. Leave tests out: import.meta.glob([…, "!./**/*.test.*"]).`
  );
}

/** What a file takes from elsewhere, and what else in it the check refuses. */
function read(
  file: SourceText,
  tests: readonly string[] = [],
): {
  taken: Taken[];
  /** Each import.meta.glob: which of some paths it takes. */
  globs: { line: number; takes: (paths: readonly string[]) => string[] }[];
  outside: { line: number; what: string; says: string }[];
} {
  const tree = program(file.text, /x$/.test(file.path), TYPES.test(file.path));
  const all = [...nodes(tree)];
  const taken: Taken[] = [];
  const globs: ReturnType<typeof read>["globs"] = [];
  const outside: { line: number; what: string; says: string }[] = [];
  const take = (node: Node, specifier: string, name?: string, type = false, kind?: unknown) =>
    taken.push({
      line: lineOf(node),
      module: moduleOf(specifier, file.path),
      ...(name === undefined ? {} : { name }),
      ...(type ? { type } : {}),
      ...(kind === "type" ? { nameOnly: true } : {}),
    });
  const unread = (node: Node, what: string) =>
    outside.push({
      line: lineOf(node),
      what,
      says: `has ${what} of an address that is not written out, so what it takes cannot be read. Write the address as plain text.`,
    });
  const settings = (node: Node, what: string) =>
    outside.push({
      line: lineOf(node),
      what,
      says: `uses ${what}. An address or a secret is a setting of an entry under outgoing in smithable.yml, and tell (#/kit/tell.server) calls it.`,
    });

  /** The names the file gives a meaning of its own, so that they are not the global ones. */
  const named = new Set<string>();
  for (const [node] of all)
    if (/^Import(?:Default|Namespace)?Specifier$/.test(node.type)) bound(node.local, named);
    else {
      bound(node.id, named);
      for (const p of [node.params, node.parameters].flat()) bound(p, named);
    }

  for (const [node, parent] of all) {
    switch (node.type) {
      case "ImportDeclaration": {
        const from = (node.source as Node).value as string;
        const specifiers = node.specifiers as Node[];
        if (!specifiers.length) take(node, from);
        for (const s of specifiers)
          take(
            s,
            from,
            s.type === "ImportNamespaceSpecifier"
              ? "*"
              : s.type === "ImportSpecifier"
                ? exported(s.imported)
                : "default",
            node.importKind === "type",
            s.importKind,
          );
        break;
      }
      case "ExportNamedDeclaration": {
        if (!isNode(node.source)) break;
        const from = node.source.value as string;
        const specifiers = node.specifiers as Node[];
        if (!specifiers.length) take(node, from);
        for (const s of specifiers)
          take(
            s,
            from,
            s.type === "ExportSpecifier" ? exported(s.local) : "*",
            node.exportKind === "type",
            s.exportKind,
          );
        break;
      }
      case "ExportAllDeclaration":
        take(node, (node.source as Node).value as string, "*", node.exportKind === "type");
        break;
      case "TSImportType": {
        const from = literal(node.argument);
        let name = node.qualifier;
        while (isNode(name) && name.type === "TSQualifiedName") name = name.left;
        if (from === undefined) unread(node, "dynamic import");
        else take(node, from, isNode(name) ? (name.name as string) : "*", true);
        break;
      }
      case "ImportExpression":
      case "CallExpression": {
        const callee = node.callee as Node | undefined;
        if (node.type === "ImportExpression" || callee?.type === "Import") {
          const from = literal(
            node.type === "ImportExpression" ? node.source : (node.arguments as Node[])[0],
          );
          if (from === undefined) unread(node, "dynamic import");
          else take(node, from, "*");
        } else if (
          callee &&
          member(callee) === "glob" &&
          (callee.object as Node).type === "MetaProperty"
        ) {
          const args = node.arguments as Node[];
          globs.push({ line: lineOf(node), takes: globOf(args, file.path).takes });
          const says = globbed(args, file.path, tests);
          if (says) outside.push({ line: lineOf(node), what: "import.meta.glob", says });
        }
        break;
      }
      case "TSImportEqualsDeclaration":
        if (
          isNode(node.moduleReference) &&
          node.moduleReference.type === "TSExternalModuleReference"
        )
          outside.push({ line: lineOf(node), what: "require", says: REQUIRE });
        break;
      case "MetaProperty": {
        if ((node.meta as Node).name !== "import") break;
        const key = parent && parent.object === node ? member(parent) : undefined;
        if (key === undefined) settings(node, "import.meta");
        if (key !== "env") break;
        const up = all.find(([, p]) => p?.object === parent)?.[1];
        const setting = up && member(up);
        if (setting === undefined || !["DEV", "PROD", "SSR"].includes(setting))
          settings(node, "import.meta.env");
        break;
      }
      case "Identifier": {
        if (!parent) break;
        // A property's name, not a use of the global.
        const property =
          (parent.property === node && !parent.computed) ||
          (parent.key === node && !parent.computed && !parent.shorthand);
        const globally = property && isGlobal(parent.object);
        if ((property && !globally) || (named.has(node.name as string) && !globally)) {
          if (node.name === "process" && parent.object === node && member(parent) === "env")
            settings(node, "process.env");
          break;
        }
        if (node.name === "require")
          outside.push({ line: lineOf(node), what: "require", says: REQUIRE });
        if (node.name === "process") {
          const up = globally ? all.find(([, p]) => p?.object === parent)?.[1] : parent;
          const key = up && (globally || up.object === node) ? member(up) : undefined;
          // Taken as a whole (`const { env } = process`), its settings go with it.
          if (up?.type !== "UnaryExpression" && (key === undefined || key === "env"))
            settings(node, "process.env");
        }
        break;
      }
    }
  }
  outside.push(...inTogether(all, file.path));
  return { taken, globs, outside };
}

const REQUIRE = "uses require. Import what it needs with import … from.";

const CALLS = /^(?:Optional)?CallExpression$|^NewExpression$/;
const FUNCTION =
  /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration|ObjectMethod|ClassMethod|ClassPrivateMethod)$/;

/**
 * What an expression can be of the functions written in the file: itself, by its name, a method by
 * its object's name, either side of a choice. Anything else gives none. Two of one name both count.
 */
function functionsOf(all: [Node, Node | undefined][]): (value: unknown) => Node[] {
  const given = new Map<string, unknown[]>();
  const give = (to: unknown, value: unknown) => {
    if (!identifier(to)) return;
    const name = (to as Node).name as string;
    given.set(name, [...(given.get(name) ?? []), value]);
  };
  for (const [node] of all) {
    if (node.type === "FunctionDeclaration") give(node.id, node);
    if (node.type === "VariableDeclarator") give(node.id, node.init);
    if (node.type === "AssignmentExpression") give(node.left, node.right);
  }
  /** The functions and objects a value can be. */
  const meant = (value: unknown, seen: Set<unknown>): Node[] => {
    if (!isNode(value) || seen.has(value)) return [];
    seen.add(value);
    if (FUNCTION.test(value.type) || value.type === "ObjectExpression") return [value];
    if (value.type === "Identifier")
      return (given.get(value.name as string) ?? []).flatMap((v) => meant(v, seen));
    if (/^(?:Optional)?MemberExpression$/.test(value.type)) {
      const name = member(value);
      if (name === undefined) return [];
      return meant(value.object, seen)
        .filter((o) => o.type === "ObjectExpression")
        .flatMap((o) => o.properties as Node[])
        .filter((p) => !p.computed && isNode(p.key) && String(exported(p.key)) === name)
        .flatMap((p) => meant(p.type === "ObjectProperty" ? p.value : p, seen));
    }
    if (value.type === "ConditionalExpression" || value.type === "LogicalExpression")
      return [value.left, value.consequent, value.alternate, value.right].flatMap((v) =>
        meant(v, seen),
      );
    // `x as T`, `x satisfies T`, `x!`, `(x)`
    return /^TS|^Parenthesized/.test(value.type) ? meant(value.expression, seen) : [];
  };
  return (value) => meant(value, new Set()).filter((n) => FUNCTION.test(n.type));
}

/**
 * The calls made while a function runs. A function counts when it is called there or handed to a
 * call (`forEach`, `setTimeout`); one that is only made or returned runs later, when the changes
 * are saved.
 */
function callsDuring(steps: Node[], functions: (value: unknown) => Node[]): Node[] {
  const calls: Node[] = [];
  const ran = new Set<Node>();
  const run = (fn: Node) => {
    if (ran.has(fn)) return;
    ran.add(fn);
    for (const part of [...(fn.params as Node[]), fn.body as Node]) walk(part);
  };
  const walk = (node: Node) => {
    if (FUNCTION.test(node.type)) return;
    if (CALLS.test(node.type)) {
      calls.push(node);
      for (const called of [node.callee, ...(node.arguments as unknown[])])
        for (const fn of functions(called)) run(fn);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child);
    }
  };
  for (const fn of steps) run(fn);
  return calls;
}

/** Mail and calls in the callback of `together`: they cannot be taken back when it is. */
function inTogether(all: [Node, Node | undefined][], path: string) {
  const outside: { line: number; what: string; says: string }[] = [];
  /** What each imported name is, by the name the file gives it. */
  const imported = new Map<string, string>();
  const functions = functionsOf(all);
  for (const [node] of all) {
    if (node.type === "ImportDeclaration") {
      const module = moduleOf((node.source as Node).value as string, path);
      for (const s of node.specifiers as Node[])
        if (s.type === "ImportSpecifier")
          imported.set((s.local as Node).name as string, `${module} ${exported(s.imported)}`);
    }
  }
  const SENDS = ["#/kit/mail sendMail", "#/kit/tell.server tell", "#/kit/tell.server tellMail"];
  for (const [node] of all) {
    if (node.type !== "CallExpression" || !identifier(node.callee)) continue;
    if (
      imported.get((node.callee as Node).name as string) !==
      "#/generated/use/together.server together"
    )
      continue;
    const given = (node.arguments as Node[])[1];
    // What makes the callback (`logged(() => …)`) is taken to run what it was handed.
    const steps = [given, ...(given && CALLS.test(given.type) ? (given.arguments as Node[]) : [])];
    for (const inner of callsDuring(steps.flatMap(functions), functions)) {
      const callee = inner.callee as Node;
      const name = identifier(callee)
        ? (callee.name as string)
        : isGlobal(callee.object)
          ? member(callee)
          : undefined;
      if (name === undefined) continue;
      const from = imported.get(name);
      const sends = from ? SENDS.includes(from) : name === "fetch" && !functions(callee).length;
      if (!sends) continue;
      const called = from ? (from.split(" ")[1] as string) : "fetch";
      outside.push({
        line: lineOf(inner),
        what: `${called} in together`,
        says: `calls ${called} inside together. It cannot be taken back when the changes are: call it after together has resolved.`,
      });
    }
  }
  return outside;
}

/** What a file's imports are, for a customized page's starting file. */
export const importsOf = (file: SourceText): Taken[] => read(file).taken;

/** Which of the given files of src/custom/ a file takes, by an import or by import.meta.glob. */
export function takenOf(
  file: SourceText,
  paths: readonly string[],
): { line: number; own: string }[] {
  let found: ReturnType<typeof read>;
  try {
    found = read(file);
  } catch {
    // What cannot be read is refused for that.
    return [];
  }
  return paths.flatMap((own) => {
    const line =
      found.taken.find((t) => t.module === moduleOf(`/${own}`, file.path))?.line ??
      found.globs.find((g) => g.takes([own]).length)?.line;
    return line === undefined ? [] : [{ line, own }];
  });
}

/** The app's own modules by shape: one that is no longer made is the type check's to report. */
const MADE = /^#\/generated\/(?:use\/[\w-]+\.server|(?:actions|queries|incoming)\/[\w-]+)$/;

/** Whether a name may be taken; or the names that may, when it is another that is asked for. */
function allowed(
  { module, name }: Import,
  rules: Rules,
  file: string,
): true | { names: string[] } | false {
  const theirs = own(module) || module.startsWith("#/components/ui/");
  if (theirs && isTest(module)) return isTest(file);
  if (own(module) || (file.startsWith(DRAWN) && draws(module))) return true;
  // A library a customized page starts with may be used whole: its icons are chosen freely.
  for (const start of rules.pages.get(file) ?? [])
    if (start.module === module && (!ofApp(module) || start.name === name)) return true;
  if (!ofApp(module) && rules.packages.some((p) => module === p || module.startsWith(`${p}/`)))
    return true;
  const entries = rules.surface.filter(
    (e) =>
      (!e.test || isTest(file)) &&
      (!e.drawn || isDrawn(file)) &&
      (e.module.endsWith("/*")
        ? posix.dirname(module) === e.module.slice(0, -2)
        : e.module === module),
  );
  if (!entries.length) return MADE.test(module);
  if (name === undefined) return true;
  // All of an app's module at once cannot be held to a list of names.
  if (name === "*" && ofApp(module)) return { names: entries.flatMap((e) => e.names ?? []) };
  if (entries.some((e) => !e.names || e.names.includes(name))) return true;
  return { names: entries.flatMap((e) => e.names ?? []) };
}

/** What to use instead of a module that is not on the surface. */
function instead({ module, name }: Import, taken: readonly Taken[], rules: Rules): string {
  const { ir, content } = rules;
  if (/^(?:#\/db(?:\/|$)|drizzle-orm(?:\/|$)|better-sqlite3$)/.test(module)) {
    const used = taken
      .filter((t) => t.module === "#/db/schema")
      .map((t) => modelOfTable(ir, content, t.name ?? ""))
      .filter((m) => m !== undefined);
    const modules = [...new Set(used)];
    return `Custom code reads and changes records through ${modules.length ? modules.join(" and ") : "#/generated/use/<model>.server"}, which ${modules.length > 1 ? "keep" : "keeps"} the access rules.`;
  }
  if (module === "#/lib/viewer.server" || module === "#/kit/caller.server")
    return "Who is asking comes from currentCaller in #/generated/use/caller.server.";
  if (module === "#/kit/together.server")
    return "Several changes at once are made with together from #/generated/use/together.server.";
  const generated = /^#\/generated\/([\w.-]+)$/.exec(module)?.[1];
  const model = generated && modelOfFile(ir, generated);
  if (model) return `Custom code reads and changes these records through ${model}.`;
  if (own(module) || (isTest(module) && module.startsWith("#/components/ui/")))
    return "Only a test may import a test.";
  if (rules.surface.some((e) => e.test && e.module === module)) return "It is for tests only.";
  if (module.startsWith("node:") || NODE.has(module.split("/")[0] as string))
    return "Custom code has no files or processes of its own: a file is a record's file field.";
  if (!ofApp(module))
    return "A library is used once the owner has declared it, by name and version, under packages in smithable.context.yml.";
  return `${name === "*" ? "It" : "This"} is Smithable's own and may change in any version; what custom code may use is listed in the app's README.md.`;
}
const NODE = new Set(builtinModules);

/**
 * The files whose code may run: those of code, and a file of types (.d.ts) that one of them takes
 * other than as a type, since a bundler runs what is in it.
 */
function running(files: readonly SourceText[]): SourceText[] {
  const run = files.filter((f) => isCode(f.path));
  const rest = files.filter((f) => !isCode(f.path));
  for (const file of run) {
    if (!rest.length) break;
    let found: ReturnType<typeof read>;
    try {
      found = read(file);
    } catch {
      continue;
    }
    for (const types of [...rest])
      if (
        found.taken.some((t) => !t.type && t.module === moduleOf(`/${types.path}`, file.path)) ||
        found.globs.some((g) => g.takes([types.path]).length)
      )
        run.push(...rest.splice(rest.indexOf(types), 1));
  }
  return run;
}

/** Everything in the files that is not on the surface, in the order of the files and lines. */
export function outsideOf(files: readonly SourceText[], rules: Rules): Outside[] {
  const tests = files.map((f) => f.path).filter(isTest);
  return running(files).flatMap((file) => {
    let found: ReturnType<typeof read>;
    try {
      found = read(file, tests);
    } catch (error) {
      const line = (error as { loc?: { line: number } }).loc?.line ?? 1;
      return [
        { file: file.path, line, what: "cannot be read", says: "cannot be read as TypeScript." },
      ];
    }
    const seen = new Set<string>();
    return [
      ...found.outside,
      ...found.taken.flatMap((taken) => {
        const may = allowed(taken, rules, file.path);
        // A file of types may name any type: what takes it is held to what it gives.
        if (may === true || (taken.type && isTypes(file.path))) return [];
        const { module, name } = taken;
        const what = name === undefined ? module : `${module} ${name}`;
        const starts = rules.surface.some(
          (e) => e.drawn && e.module === module && e.names?.includes(name ?? ""),
        );
        const says = starts
          ? `uses ${name} from ${module}. An action is started from a page or a section: a file in src/custom/pages/ or src/custom/sections/ that is no load file and no test.`
          : may === false
            ? `uses ${module}. ${instead(taken, found.taken, rules)}`
            : name === "*"
              ? `takes all of ${module} at once. Import by name what it needs${may.names.length ? `: ${may.names.join(", ")}` : ""}.`
              : may.names.length
                ? `uses ${name} from ${module}. Custom code may use ${may.names.join(", ")} from it.`
                : `uses ${name} from ${module}, which has nothing for custom code. Change records through #/generated/use/<model>.server.`;
        return [{ line: taken.line, what, says }];
      }),
    ]
      .filter(({ what }) => !seen.has(what) && seen.add(what))
      .sort((a, b) => a.line - b.line)
      .map((o) => ({ file: file.path, ...o }));
  });
}

/** "src/custom/actions/plan.ts:3 uses #/db. Custom code reads …" */
export const outsideLine = ({ file, line, says }: Outside) => `${file}:${line} ${says}`;
