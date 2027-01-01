// What would make an app answer at something its spec does not name: a server function in code of
// the project's own, and a file added among Smithable's or changed there. No owner's choice
// (`smithable own`) lets one be, since the spec is the whole list of what an app answers.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic } from "@smithable/core";
import { isOldAppCard } from "./card.js";
import { customNew, customSources, customTree } from "./custom-code.js";
import { appFiles, declaredPackages, editedByHand, hash, readRecord } from "./generate.js";
import { ROUTE_TREE } from "./git.js";
import { runtimeDrift } from "./maintenance.js";
import { importsOf, isCode, type Outside, type SourceText } from "./surface-check.js";
import type { loadSpec } from "./validate.js";

type Spec = ReturnType<typeof loadSpec>;
type Loaded = Omit<Spec, "path" | "ir" | "auth"> & {
  ir: NonNullable<Spec["ir"]>;
  auth: NonNullable<Spec["auth"]>;
};

/** The folders whose every file Smithable writes, and the files beside them in src/. */
const ENGINE = /^src\/(?:(?:routes|generated|kit)\/.+|[^/]+)$/;
/** Where code of the project's own and of a plugin is, though Smithable may have begun the file. */
const OWN = /^src\/(?:custom|components\/ui|generated\/plugins)\//;
/** The build's own settings: another file of that name would take their place. */
const SETTINGS = /^vite\.config\.[cm]?[jt]s$/;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const DETACH =
  "For an address the spec cannot name, smithable detach makes this an ordinary project, without Smithable's updates.";
const FUNCTION = `makes a server function. What a page shows comes from its load, and what changes something is an action in smithable.yml (custom: true). ${DETACH}`;
const ADDED = `is not one of the app's files. A page of your own is a page in smithable.yml with custom: Name, and a call from another service is an incoming entry. Other code of yours belongs in src/custom/. ${DETACH}`;
const CHANGED =
  "is not as Smithable writes it. Move the change into smithable.yml or src/custom/, then run smithable generate, which says how to give the edit up.";

/**
 * Where a file takes what makes a server function. The framework's marks for a file of one side
 * (`import "@tanstack/react-start/server-only"`) and its types make none.
 */
export const takesFunctions = (file: SourceText) =>
  importsOf(file).find(
    ({ module, name, type, nameOnly }) =>
      module.startsWith("@tanstack/react-start") &&
      (name === "*" || name === "createServerFn") &&
      !type &&
      !nameOnly,
  );

/**
 * Server functions in every file of src/ but those that are word for word as Smithable wrote them.
 * A test is left out: it may take the framework in to stand in for it, and no build has it.
 */
function functions(dir: string, asWritten: (file: SourceText) => boolean): Outside[] {
  return customSources(dir, true, "src")
    .files.filter((file) => OWN.test(file.path) || !asWritten(file))
    .flatMap((file) => {
      if (TEST.test(file.path)) return [];
      try {
        const taken = takesFunctions(file);
        return taken
          ? [{ file: file.path, line: taken.line, what: "server function", says: FUNCTION }]
          : [];
      } catch {
        // The check of the approved surface says that it cannot be read.
        return [];
      }
    });
}

/**
 * All that would answer, or could, without the spec naming it: server functions, files among
 * Smithable's that it does not write, and those of its own that are not as it does.
 * `whole` compares each with what the spec gives now, for an app this same version made; otherwise
 * the record says what was written, so a spec edited and not generated yet accuses nobody.
 */
export function unlisted(dir: string, loaded: Loaded, whole = false): Outside[] {
  const packages = declaredPackages(dir);
  const record = readRecord(dir).files;
  const recorded = ({ path, text }: SourceText) =>
    record[path] === hash(text) || isOldAppCard(path, text);
  // Nothing is generated yet, or what to generate cannot be told: there is nothing to compare.
  if (typeof packages === "string" || !existsSync(join(dir, "src/generated")))
    return functions(dir, recorded);
  const made = appFiles(dir, loaded, packages);
  const writing = new Map(made.map((f) => [f.path, f.content]));
  const compared = whole && !runtimeDrift(dir).differences.length;
  const known = new Set([...writing.keys(), ...(compared ? [] : Object.keys(record)), ROUTE_TREE]);
  const added = [
    ...customTree(dir, "src")
      .filter(({ path, link }) => ENGINE.test(path) && (link || isCode(path)))
      .map(({ path }) => path),
    ...readdirSync(dir).filter((name) => SETTINGS.test(name)),
  ]
    .filter((path) => !known.has(path))
    .map((file) => ({ file, line: 1, what: "added", says: ADDED }));
  const changed = compared
    ? made
        .filter(({ zone }) => zone !== "scaffold" && zone !== "custom")
        .filter(({ path, content }) => {
          const at = join(dir, path);
          return !existsSync(at) || readFileSync(at, "utf8") !== content;
        })
        .map(({ path }) => path)
    : editedByHand(dir, record, writing);
  const files = [
    ...added,
    ...changed.map((file) => ({ file, line: 1, what: "changed", says: CHANGED })),
  ];
  const makes = functions(
    dir,
    (file) => writing.get(file.path) === file.text || (!compared && recorded(file)),
  );
  // One line for a file is enough.
  return [...makes.filter(({ file }) => !files.some((f) => f.file === file)), ...files];
}

/** That, and what the app's own code uses that it may not: undefined when neither can be told. */
export function refusedCode(
  dir: string,
  loaded: Loaded,
  options: { refusesOwn?: boolean; whole?: boolean } = {},
): Outside[] | undefined {
  const found = unlisted(dir, loaded, options.whole);
  const outside = customNew(dir, loaded, options);
  return outside || found.length ? [...found, ...(outside ?? [])] : undefined;
}

/** As `smithable validate` says it: an error, and the operations that put it right go on. */
export const unlistedDiagnostics = (dir: string, loaded: Loaded): Diagnostic[] =>
  unlisted(dir, loaded).map(({ file, line, says }) => ({
    severity: "error" as const,
    code: "not-in-the-spec",
    message: `This file ${says}`,
    file: join(dir, file),
    line,
    column: 1,
  }));
