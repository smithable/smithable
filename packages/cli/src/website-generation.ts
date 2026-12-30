import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseExpression, parse as parseProgram } from "@babel/parser";
import {
  type GenerateOptions,
  generateApp,
  kitSources,
  starterSources,
  withoutReplyTo,
} from "@smithable/adapter-tanstack";
import { type AuthIR, hasErrors, readProject, type SpecIR } from "@smithable/core";
import { cardFiles } from "./card.js";
import { engineRecord } from "./maintenance.js";
import { taggedContent } from "./picture-style.js";
import { treeText } from "./secrets.js";
import { replaceSitePersonalText } from "./site-personal.js";
import { loadSpec } from "./validate.js";
import { digest } from "./website-input.js";
import {
  besideLibraryRecords,
  type LibraryProof,
  NO_LIBRARY,
  proofOnDisk,
  withoutLibraryWords,
} from "./website-library.js";
import { type Swap, serialized, wordProbe } from "./website-probe.js";

export { prepareWebsiteContext, type WebsiteContext } from "./website-context.js";
export { replaceWebsitePersonalFiles } from "./website-personal-files.js";
export { websitePictures } from "./website-pictures.js";
export { websitePrivateProviders } from "./website-providers.js";

import type { WebsiteContext } from "./website-context.js";
import {
  fileMatchContext,
  inertSampleContactText,
  personalReplacer,
  replaceWebsitePersonalFiles,
  withoutHeldServices,
} from "./website-personal-files.js";

const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A stop of the website's check whose message is fixed text: the build repeats only these. */
export class WebsiteStop extends Error {}

/** The words of a name as code spells it: "TorvaldId" is Torvald and Id. */
const NAME_PART = /\p{Lu}?[\p{Ll}\p{M}]+|\p{Lu}+/gu;

/**
 * Takes the engine's own words out of a string of the compiler's exact output. The compiler only
 * joins its fixed text with its inputs, so a word none of them holds ("playwright test") is the
 * engine's. A word an input does hold stays and is checked: names of models, fields, choices,
 * pages, roles and actions are shown as labels, and any of them may be a person's (T3660).
 */
export function withoutFixedWords(inputs: string, map: WebsiteContext["personalMap"]) {
  const fixed = new Set(
    personalWords(map)
      .map(folded)
      .filter((word) => !inputs.includes(word)),
  );
  return (text: string) =>
    text.replace(/[\p{L}\p{M}]+/gu, (word) => (fixed.has(folded(word)) ? "~" : word));
}

/** A named time zone ("Europe/London") the runtime knows; an offset or any other text is none. */
function isTimeZone(zone: string): boolean {
  if (!/^[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z0-9_+-]+)+$/.test(zone)) return false;
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch {
    return false;
  }
}

/**
 * Two pure compiler passes prove which output bytes depend only on the typed identity, and on the
 * app's time zone: "London" may be in a person's name, and is no one's where the compiler wrote
 * `app.timezone`. The same text from anywhere else is in both passes, and is checked.
 */
function compilerIdentity(
  ir: SpecIR,
  options: GenerateOptions,
  context: WebsiteContext,
  neutralExtras?: (name: string) => Pick<GenerateOptions, "content" | "samples">,
) {
  const { auth } = options;
  const first = ["Q", "Z", "K", "V", "J", "X"].find(
    (letter) => replaceSitePersonalText(letter, context.personalMap) === letter,
  );
  if (!first) throw new WebsiteStop("A neutral website identity could not be chosen.");
  const neutralName = `${first}${digest(context.personalMap.entries.map((entry) => entry.id).join(":"))}`;
  if (replaceSitePersonalText(neutralName, context.personalMap) !== neutralName)
    throw new WebsiteStop("A neutral website identity could not be chosen.");
  const neutralAdmin = `${neutralName.toLowerCase()}@example.com`;
  if (replaceSitePersonalText(neutralAdmin, context.personalMap) !== neutralAdmin)
    throw new WebsiteStop("A neutral administrator identity could not be chosen.");
  const neutralAuth = {
    ...auth,
    admins: auth.admins.map((address) =>
      context.authoritativeAdmin && address.toLowerCase() === context.authoritativeAdmin
        ? neutralAdmin
        : address,
    ),
  };
  const neutralZone = "UTC";
  const zone =
    ir.app.timezone &&
    isTimeZone(ir.app.timezone) &&
    replaceSitePersonalText(neutralZone, context.personalMap) === neutralZone
      ? { timezone: neutralZone }
      : {};
  const neutralOptions = { ...options, ...neutralExtras?.(neutralName) };
  const actual = generateApp(ir, options);
  const neutralArgs = [
    { ...ir, app: { ...ir.app, name: neutralName, ...zone } },
    { ...neutralOptions, auth: neutralAuth },
  ] as const;
  const neutral = new Map(generateApp(...neutralArgs).map((file) => [file.path, file]));
  if (actual.length > 10000) throw new WebsiteStop("Too many generated website files to check.");
  const files = new Map(
    actual.flatMap((file) => {
      const other = neutral.get(file.path);
      return other
        ? [
            [
              file.path,
              {
                actual: file.content,
                neutral:
                  file.zone === "generated" && other.zone === "generated"
                    ? other.content
                    : file.content,
              },
            ] as const,
          ]
        : [];
    }),
  );
  // Run only when a file of the exact output would stop, and then once.
  let probed: { value: Probe | undefined } | undefined;
  const probe = () => {
    probed ??= { value: probeCompile(context.personalMap, neutralArgs) };
    return probed.value;
  };
  return { actual, files, inputs: folded(serialized([ir, neutralOptions])), probe };
}

const personalWords = (map: WebsiteContext["personalMap"]) =>
  map.entries.flatMap((entry) => entry.original.match(/[\p{L}\p{M}]+/gu) ?? []);

/** The compiler's output with the inserted words stood in for, and how to check it (T3983). */
function probeCompile(
  map: WebsiteContext["personalMap"],
  args: Readonly<Parameters<typeof generateApp>>,
) {
  const words = personalWords(map);
  const compile = (how?: (word: string) => Swap) => {
    const probe = wordProbe(words, args, how);
    if (!probe) return undefined;
    const probedArgs = probe.copy(args);
    return { probe, probedArgs, files: generateApp(...probedArgs) };
  };
  /**
   * A held word can stand in the inputs' own keys and kinds too ("com" of an address in
   * `incoming`), and the compiler stops at a stand-in there (T5340). Such a word stays inside those
   * keys, or, where that is not enough, everywhere, and is then checked as ever. The proof of the
   * others does not end with it.
   */
  const withoutBreaking = () => {
    const how = new Map<string, Swap>();
    for (const word of wordProbe(words, args)?.swapped ?? [])
      how.set(
        word,
        (["all", "not-in-keys"] as const).find((swap) => {
          try {
            compile((other) => (other === word ? swap : "none"));
            return true;
          } catch {
            return false;
          }
        }) ?? "none",
      );
    return compile((word) => how.get(word) ?? "all");
  };
  try {
    let compiled: ReturnType<typeof compile>;
    try {
      compiled = compile();
    } catch {
      compiled = withoutBreaking();
    }
    if (!compiled) return undefined;
    const { probe, probedArgs } = compiled;
    const files = new Map(compiled.files.map((file) => [file.path, file.content]));
    const proven = probe.proven(probedArgs);
    return {
      files,
      restore: probe.restore,
      ownWords: probe.ownWords(probedArgs),
      withoutFixed: (text: string) =>
        text.replace(/[\p{L}\p{M}]+/gu, (word) => (proven.has(folded(word)) ? "~" : word)),
    };
  } catch {
    // Stand-ins the spec or the compiler does not take: nothing is proven.
    return undefined;
  }
}
type Probe = NonNullable<ReturnType<typeof probeCompile>>;

/**
 * Whether a file of the compiler's exact output that would stop holds only the engine's own words:
 * its probe comes back as it exactly, and the probe, restored literal by literal, holds no one's.
 */
function provenEngineText(
  name: string,
  neutral: string,
  probe: Probe | undefined,
  replace: ReturnType<typeof personalReplacer>,
): boolean {
  const source = probe?.files.get(name);
  if (!probe || source === undefined || probe.restore(source) !== neutral) return false;
  return !programHasPersonalText(
    source,
    name,
    (value, context) => {
      // A stand-in is as long as its word, so a place in the one is the same place in the other.
      const restored = probe.restore(value);
      const spare =
        context === "code"
          ? (start: number, end: number) => probe.ownWords(value.slice(start, end))
          : undefined;
      return replace(restored, context, spare) === restored ? value : `${value}~`;
    },
    probe.withoutFixed,
  );
}

const ROUTE_TREE = "src/routeTree.gen.ts";

/**
 * Whether the held words in the list of routes are the engine's own (T5397: "/icon-512.png"). The
 * router's tool writes it after the compiler, out of the route files' paths alone, so a word there
 * is the engine's when it stands in a path of the probed output and no input may have given it.
 */
function provenRouteTree(
  source: string,
  probe: Probe | undefined,
  replace: ReturnType<typeof personalReplacer>,
): boolean {
  if (!probe) return false;
  const words = (text: string) => (text.match(/\p{L}\p{Ll}+/gu) ?? []).map(folded);
  const inPaths = new Set(
    [...probe.files.keys()].filter((path) => path.startsWith("src/routes/")).flatMap(words),
  );
  const own = (stretch: string) =>
    probe.ownWords(stretch) && words(stretch).every((word) => inPaths.has(word));
  return !programHasPersonalText(
    source,
    ROUTE_TREE,
    (value, context) =>
      replace(value, context, (start, end) => context === "code" && own(value.slice(start, end))),
    (text) => text.replace(/[\p{L}\p{M}]+/gu, (word) => (own(word) ? "~" : word)),
  );
}

/**
 * A migration snapshot's names, by the kind of object that holds them (T2561); a check's
 * expression is not among them, so it is read as text.
 */
const SNAPSHOT_FIELDS: Record<string, string[]> = {
  indexes: ["name", "columns"],
  foreignKeys: ["name", "tableFrom", "tableTo", "columnsFrom", "columnsTo"],
  compositePrimaryKeys: ["name", "columns"],
  uniqueConstraints: ["name", "columns"],
  checkConstraints: ["name"],
};

/** Inspect data text separately from identifiers; parsing failure never echoes source. */
export function programHasPersonalText(
  source: string,
  file: string,
  replace: ReturnType<typeof personalReplacer>,
  /** Given for the compiler's exact output alone: takes the engine's own words out. */
  withoutFixed?: (text: string) => string,
): boolean {
  const changed = (value: string, context: "text" | "name" | "key" | "code" = "text") => {
    // Decoded program literals may legitimately contain code-unit sentinels.
    const text = [...value.toWellFormed()]
      .map((char) => {
        const code = char.charCodeAt(0);
        return (code < 32 && ![9, 10, 13].includes(code)) ||
          (code >= 127 && code <= 159) ||
          code === 0xfffd
          ? " "
          : char;
      })
      .join("");
    if (withoutFixed && context === "text") {
      // Full names and contact details first, in the whole text.
      const rest = withoutFixed(text);
      return replace(text, "code") !== text || replace(rest, "text") !== rest;
    }
    return (
      replace(text, context) !== text ||
      (!withoutFixed &&
        context !== "key" &&
        context !== "code" &&
        inertSampleContactText(text) !== text)
    );
  };
  if (file.endsWith(".json")) {
    let value: unknown;
    try {
      if (/^(?:.*\/)?(?:tsconfig|jsconfig)(?:\.[^/]*)?\.json$/i.test(file)) {
        const convert = (node: unknown): unknown => {
          const n = node as Record<string, unknown>;
          if (n.type === "ObjectExpression") {
            const data: Record<string, unknown> = Object.create(null);
            for (const property of n.properties as Record<string, unknown>[]) {
              const key = property.key as Record<string, unknown>;
              if (
                property.type !== "ObjectProperty" ||
                property.computed ||
                property.shorthand ||
                key.type !== "StringLiteral"
              )
                throw new Error();
              data[String(convert(key))] = convert(property.value);
            }
            return data;
          }
          if (n.type === "ArrayExpression") return (n.elements as unknown[]).map(convert);
          if (n.type === "NullLiteral") return null;
          if (n.type === "BooleanLiteral") return n.value;
          if (
            n.type === "StringLiteral" &&
            source.slice(Number(n.start), Number(n.start) + 1) === '"'
          )
            return n.value;
          if (
            n.type === "NumericLiteral" &&
            /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(
              source.slice(Number(n.start), Number(n.end)),
            )
          )
            return n.value;
          if (
            n.type === "UnaryExpression" &&
            n.operator === "-" &&
            (n.argument as Record<string, unknown>)?.type === "NumericLiteral"
          )
            return -Number(convert(n.argument));
          throw new Error();
        };
        const expression = parseExpression(source);
        const nodes: unknown[] = [expression];
        const seen = new Set<object>();
        while (nodes.length) {
          const node = nodes.pop();
          if (!node || typeof node !== "object" || seen.has(node)) continue;
          seen.add(node);
          const data = node as Record<string, unknown>;
          if (
            ["CommentBlock", "CommentLine"].includes(String(data.type)) &&
            changed(String(data.value ?? ""))
          )
            return true;
          for (const [key, child] of Object.entries(data)) {
            if (["loc", "extra"].includes(key)) continue;
            if (Array.isArray(child)) nodes.push(...child);
            else if (child && typeof child === "object") nodes.push(child);
          }
        }
        value = convert(expression);
      } else value = JSON.parse(source);
    } catch {
      throw new WebsiteStop("Generated website data could not be checked.");
    }
    // A migration snapshot holds the database's names (tables, columns, indexes), as its SQL does:
    // they are names in code, so one word of a source person's name in them is not that person
    // (T2561); a contact value still stops, as in code.
    // A migration snapshot's identifiers (snake_case names under the keys that hold a table's,
    // column's or index's name) are code; any other string there (a comment, a default) is
    // still read as text.
    // Only at the places Drizzle keeps a name: a table's, a column's, an index's or a key's, never
    // inside a default or a check.
    const snapshot = /^drizzle\/meta\/\d{4}_snapshot\.json$/.test(file);
    const identifier = (path: string[]) =>
      path[0] === "tables" &&
      ((path.length === 3 && ["name", "schema"].includes(path[2] as string)) ||
        (path.length === 5 &&
          path[2] === "columns" &&
          ["name", "type"].includes(path[4] as string)) ||
        (path.length === 5 &&
          (SNAPSHOT_FIELDS[path[2] as string] ?? []).includes(path[4] as string)));
    const values = (item: unknown, path: string[]) =>
      snapshot && identifier(path) && /^[a-z0-9_]+$/.test(String(item)) ? "code" : "text";
    const pending: { value: unknown; name: boolean; path: string[] }[] = [
      { value, name: false, path: [] },
    ];
    while (pending.length) {
      const { value: item, name, path } = pending.pop() as (typeof pending)[number];
      if (typeof item === "string" || typeof item === "number") {
        if (changed(String(item), name ? "name" : values(item, path))) return true;
      } else if (Array.isArray(item)) {
        for (const child of item) pending.push({ value: child, name, path });
      } else if (item && typeof item === "object")
        for (const [key, child] of Object.entries(item)) {
          if (changed(key, "key")) return true;
          pending.push({
            value: child,
            name: /^(?:firstName|lastName|givenName|familyName|fullName)$/i.test(key),
            path: [...path, key],
          });
        }
    }
    return false;
  }
  let root: unknown;
  try {
    root = parseProgram(source, {
      sourceType: /\.[cm][jt]s$/.test(file)
        ? /\.c[jt]s$/.test(file)
          ? "script"
          : "module"
        : "unambiguous",
      allowReturnOutsideFunction: /\.c[jt]s$/.test(file),
      plugins: [
        ...(/\.[cm]?tsx?$/.test(file) ? ["typescript" as const] : []),
        ...(/\.[jt]sx$/.test(file) ? ["jsx" as const] : []),
      ],
    });
  } catch {
    throw new WebsiteStop("Generated website code could not be checked.");
  }
  const spans: { start: number; end: number }[] = [];
  type Frame = { value: unknown; parent?: Record<string, unknown>; context?: "key" | "name" };
  const pending: Frame[] = [{ value: root }];
  while (pending.length) {
    const { value, parent, context } = pending.pop() as Frame;
    if (!value || typeof value !== "object") continue;
    const node = value as Record<string, unknown>;
    const key =
      context === "key" || parent?.key === value || (parent?.property === value && parent.computed);
    let text: string | undefined;
    if (
      ["StringLiteral", "DirectiveLiteral", "JSXText", "CommentBlock", "CommentLine"].includes(
        String(node.type),
      )
    )
      text = String(node.value ?? "");
    else if (node.type === "TemplateElement") {
      const part = node.value as { cooked?: string | null; raw?: string };
      text = part.cooked ?? part.raw ?? "";
    } else if (node.type === "NumericLiteral" || node.type === "BigIntLiteral")
      text = String(node.value);
    if (text !== undefined) {
      const property = parent?.key as Record<string, unknown> | undefined;
      const attribute = parent?.name as Record<string, unknown> | undefined;
      const slot = property?.name ?? property?.value ?? attribute?.name;
      const named =
        parent?.value === value &&
        /^(?:firstName|lastName|givenName|familyName|fullName)$/i.test(String(slot));
      if (changed(text, key ? "key" : named || context === "name" ? "name" : "text")) return true;
      if (typeof node.start === "number" && typeof node.end === "number")
        spans.push({ start: node.start, end: node.end });
      continue;
    }
    for (const [field, child] of Object.entries(node)) {
      if (["loc", "extra", "start", "end"].includes(field)) continue;
      const slot =
        (node.key as Record<string, unknown> | undefined)?.name ??
        (node.key as Record<string, unknown> | undefined)?.value ??
        (node.name as Record<string, unknown> | undefined)?.name;
      const childContext =
        field === "key" || (field === "property" && node.computed)
          ? "key"
          : field === "value" &&
              /^(?:firstName|lastName|givenName|familyName|fullName)$/i.test(String(slot))
            ? "name"
            : ["TemplateLiteral", "JSXExpressionContainer"].includes(String(node.type))
              ? context
              : undefined;
      if (Array.isArray(child)) {
        for (const item of child)
          pending.push({ value: item, parent: node, context: childContext });
      } else if (child && typeof child === "object")
        pending.push({ value: child, parent: node, context: childContext });
    }
  }
  const code: string[] = [];
  let at = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.end <= at) continue;
    code.push(source.slice(at, Math.max(at, span.start)), " ");
    at = span.end;
  }
  code.push(source.slice(at));
  return changed(code.join(""), "code");
}

/**
 * The final check's proof, run as soon as a website's app is drafted (T3679): before the paid steps
 * that follow (example records, pictures, copy repair), which a draft it would stop anyway need not
 * pay for. It compiles the drafted spec and auth alone in memory and checks the result as
 * the build does. What a later step writes or rewrites (content, presentation, example records, the
 * app's name and administrators, which the proof makes neutral itself) is not there: only what the
 * compiler takes from the draft's own names of models, fields, choices, pages, roles and actions,
 * which nothing after the draft changes, can stop it. The final check still runs in the build.
 * Says why in words that hold nothing of the source; undefined when the draft may go on.
 */
export function draftedIdentityProblem(
  files: Record<string, string>,
  context: WebsiteContext,
): string | undefined {
  if (context.contentMode === "full") return undefined;
  try {
    const spec = files["smithable.yml"];
    const authText = files["smithable.auth.yml"];
    if (!spec || !authText) return undefined;
    const project = readProject({ spec, auth: authText });
    const { ir, auth } = project;
    if (!ir || !auth || project.files.some((file) => hasErrors(file.diagnostics))) return undefined;
    const inputs = [
      { name: "smithable.yml", text: spec },
      { name: "smithable.auth.yml", text: authText },
    ];
    const compiler = compilerIdentity(ir, { ...engineRecord, auth, cardFiles: inputs }, context);
    if (compiler.actual.length + inputs.length > 10_000) return undefined;
    const check = artifactChecker(
      context,
      compiler,
      undefined,
      spec,
      () => files["smithable.website.json"],
    );
    try {
      for (const { name, text } of inputs) check(name, text);
      for (const { path, content } of compiler.actual) if (checkedFile(path)) check(path, content);
    } catch (error) {
      if (error instanceof WebsiteIdentityError) return draftMessage(error, ir, auth, context);
    }
  } catch {
    // Invalid drafts and inconclusive proofs are left to validation and the final build check.
  }
  return undefined;
}

/** The words of the names the draft chose that are also words of a held name or detail. */
function draftedHeldWords(ir: SpecIR, auth: AuthIR, map: WebsiteContext["personalMap"]) {
  const held = new Set(personalWords(map).map(folded));
  const names = [
    ...ir.models.flatMap((model) => [
      model.name,
      ...model.fields.flatMap((field) => [
        field.name,
        ...(field.type.kind === "choice" ? field.type.values : []),
      ]),
    ]),
    ...ir.pages.map((page) => page.id),
    ...ir.actions.map((action) => action.name),
    ...auth.roles.map((role) => role.name),
  ];
  return new Set(
    names
      .flatMap((name) => name.match(NAME_PART) ?? [])
      .map(folded)
      .filter((word) => held.has(word)),
  );
}

/**
 * A file's path where it says nothing of the site: the draft's words make up some of them, so a
 * path is said only where no word of it is held.
 */
function sayablePath(path: string, map: WebsiteContext["personalMap"]): string | undefined {
  if (!/^[\w$.()[\]/-]{1,120}$/.test(path)) return undefined;
  const words = path.match(NAME_PART) ?? [];
  const held = new Set(personalWords(map).map(folded));
  const joined = folded(path);
  if (
    words.some((word) => held.has(folded(word))) ||
    // A held word run together with another ("torvaldbookings"); short ones are in too much.
    [...held].some((word) => word.length >= 5 && joined.includes(word))
  )
    return undefined;
  const replace = personalReplacer(map);
  const spaced = words.join(" ");
  return replace(spaced, "text") === spaced && replace(path, "code") === path ? path : undefined;
}

/**
 * Why the last check stopped: which check, what kind of finding, and the file where its path says
 * nothing of the site. The message holds no text of any file.
 */
class WebsiteIdentityError extends WebsiteStop {
  constructor(
    readonly check: "app-source" | "generated-code",
    readonly category: "site-value" | "contact-link",
    readonly file: string | undefined,
    /** Whether the same judgement still stops with words stood in for: for the draft's blame. */
    readonly stopsWithout: (mask: (text: string) => string) => boolean,
  ) {
    const at = file ? ` (${file})` : " (in a file whose path is not shown)";
    super(
      check === "app-source"
        ? `Generated website content ${category === "site-value" ? "still contains source contact details" : "holds a contact or map link, or source contact details"}${at}: the final check would rewrite an app source file after the app was compiled from it. Generation stopped; rebuild required.`
        : category === "site-value"
          ? `Generated website code still contains source contact details${at}; generation stopped. A name or detail read from the site matches in that file.`
          : `Generated website code holds a contact or map link (mailto:, tel:, a map address) that a sample app must not have${at}; generation stopped.`,
    );
  }
}

/** Whether the draft's own names are what stops: without their held words, the text goes on. */
function draftCaused(
  error: WebsiteIdentityError,
  ir: SpecIR,
  auth: AuthIR,
  map: WebsiteContext["personalMap"],
): boolean {
  const words = draftedHeldWords(ir, auth, map);
  if (!words.size) return false;
  const mask = (text: string) =>
    text.replace(NAME_PART, (word) => (words.has(folded(word)) ? "q".repeat(word.length) : word));
  try {
    return !error.stopsWithout(mask);
  } catch {
    // A text that no longer reads proves nothing.
    return false;
  }
}

function draftMessage(
  error: WebsiteIdentityError,
  ir: SpecIR,
  auth: AuthIR,
  context: WebsiteContext,
) {
  const early = "it stopped before example records, pictures and copy were made.";
  const kind = error.check === "app-source" ? "an app source file" : "a generated file";
  const place = error.file ? `${kind} (${error.file})` : kind;
  if (error.category === "contact-link")
    return `The check for contact details found a contact or map link (mailto:, tel:, a map address) in ${place}: ${early}`;
  if (draftCaused(error, ir, auth, context.personalMap))
    return `The drafted app names a kind of record, a field, a choice, a page, a role or an action with a word that is also in a name or contact detail held from the site, which no later step changes: ${early}`;
  return `Words in ${place} match a name or contact detail held from the site, and it is not shown that the names the draft chose cause it: ${early}`;
}

function diskIdentity(dir: string, context: WebsiteContext, library: LibraryProof | undefined) {
  const { ir, auth, content, ux, themes, plugins, samples, people } = loadSpec(dir, {
    out: () => {},
    err: () => {},
  });
  if (!ir || !auth)
    throw new WebsiteStop("The website source could not be checked for identity provenance.");
  // create() admits only the four drafting DSL files and optional content translations.
  // There are no context packages/analytics or pre-existing custom pages at this first build.
  const options = {
    ...engineRecord,
    auth,
    // The same spec files generate() passes, so the app card's facts match the written ones.
    cardFiles: cardFiles(dir, content ?? {}),
    // With each picture's version in its address, as generate() compiles it.
    ...(content ? { content: taggedContent(dir, content) } : {}),
    ...(ux ? { ux } : {}),
    ...(themes ? { themes } : {}),
    ...(plugins?.length ? { plugins } : {}),
    ...(samples ? { samples } : {}),
    ...(people?.length ? { people } : {}),
  };
  return compilerIdentity(ir, options, context, (neutralName) => {
    // Nor are the image library's words about its picture anyone's, where this build placed them.
    const neutralContent =
      content && taggedContent(dir, withoutLibraryWords(content, library, neutralName));
    // Nor is a service's name that the samples' own check keeps, where it came from its record.
    const neutralSamples =
      samples &&
      withoutHeldServices(
        samples,
        treeText(join(dir, "smithable.yml")),
        context.personalMap,
        neutralName,
      );
    return {
      ...(neutralContent ? { content: neutralContent } : {}),
      ...(neutralSamples ? { samples: neutralSamples } : {}),
    };
  });
}

/** Generated source can repeat content through templates: check the final written artifacts too. */
export function replaceWebsitePersonalArtifacts(
  dir: string,
  context: WebsiteContext,
  trustedCompilerOutput = false,
): void {
  if (context.contentMode === "full") return;
  const library = trustedCompilerOutput ? proofOnDisk(dir, context) : undefined;
  const compiler = trustedCompilerOutput ? diskIdentity(dir, context, library) : undefined;
  const specFile = join(dir, "smithable.yml");
  const spec = existsSync(specFile) ? treeText(specFile) : undefined;
  const metadata = join(dir, "smithable.website.json");
  const check = artifactChecker(context, compiler, library, spec, () =>
    existsSync(metadata) ? treeText(metadata) : undefined,
  );
  let count = 0;
  const visit = (path: string, relative: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (
        !relative &&
        ["node_modules", ".git", ".smithable", ".smithable-site-inputs"].includes(entry.name)
      )
        continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const target = join(path, entry.name);
      if (entry.isDirectory()) visit(target, name);
      else if (entry.isFile() && checkedFile(entry.name)) {
        if (++count > 10_000) throw new WebsiteStop("Too many generated website files to check.");
        const source = treeText(target);
        const checked = check(name, source);
        if (!trustedCompilerOutput && checked) {
          const next = checked[name];
          if (next !== undefined && next !== source) writeFileSync(target, next);
          if (checked["smithable.website.json"])
            writeFileSync(metadata, checked["smithable.website.json"]);
        }
      }
    }
  };
  visit(dir, "");
}

function checkedFile(name: string) {
  return /\.(?:[cm]?[jt]sx?|json|ya?ml|html|css|md|txt|xml|svg|webmanifest|toml|csv|vue|astro|env(?:\.[a-z0-9_-]+)?)$/i.test(
    name,
  );
}

function artifactChecker(
  context: WebsiteContext,
  compiler: ReturnType<typeof compilerIdentity> | undefined,
  library: LibraryProof | undefined,
  spec: string | undefined,
  readMetadata: () => string | undefined,
) {
  const withoutFixed = compiler && withoutFixedWords(compiler.inputs, context.personalMap);
  const replacePersonal = personalReplacer(context.personalMap);
  return (name: string, source: string) => {
    if (Buffer.byteLength(source) > 8 * 1024 * 1024)
      throw new WebsiteStop("A generated website file is too large to check.");
    const primary =
      ["smithable.yml", "smithable.auth.yml", "smithable.ux.yml"].includes(name) ||
      /^smithable\.content(?:\.[a-zA-Z0-9-]+)?\.ya?ml$/.test(name) ||
      /^samples\/.*\.(?:ya?ml|json)$/.test(name);
    if (primary) {
      const metadata = readMetadata();
      const rewrite = (text: string) =>
        replaceWebsitePersonalFiles(
          {
            [name]: text,
            ...(metadata !== undefined ? { "smithable.website.json": metadata } : {}),
          },
          context,
          library ?? NO_LIBRARY,
          spec,
        );
      const rewrites = (text: string) => {
        const next = rewrite(text)[name];
        return next !== undefined && next !== text;
      };
      const checked = rewrite(source);
      const next = checked[name];
      if (compiler && next !== undefined && next !== source)
        throw new WebsiteIdentityError(
          "app-source",
          inertSampleContactText(source) === source ? "site-value" : "contact-link",
          sayablePath(name, context.personalMap),
          (mask) => rewrites(mask(source)),
        );
      return checked;
    } else if (
      !["smithable.assets.json", "smithable.website.json"].includes(name) &&
      // A kit file written exactly as the engine ships it is the engine's own text, never the
      // source's: its fixed words are not people (T2561, server.mjs).
      (kitSources as Record<string, string>)[name] !== source &&
      withoutReplyTo((kitSources as Record<string, string>)[name] ?? "") !== source &&
      // So is a starter in src/custom/ still as Smithable wrote it (the hooks stub's example).
      starterSources()[name] !== source
    ) {
      const expected = compiler?.files.get(name);
      const exact = expected?.actual === source;
      const checkedSource = exact ? expected.neutral : besideLibraryRecords(name, source, library);
      const matchContext = exact ? "code" : fileMatchContext(name);
      const stops = (replace: ReturnType<typeof personalReplacer>) =>
        /\.(?:[cm]?[jt]sx?|json)$/i.test(name)
          ? programHasPersonalText(
              checkedSource,
              name,
              replace,
              exact ? withoutFixed : undefined,
            ) &&
            !(exact && provenEngineText(name, expected.neutral, compiler?.probe(), replace)) &&
            !(name === ROUTE_TREE && compiler && provenRouteTree(source, compiler.probe(), replace))
          : replace(checkedSource, matchContext) !== checkedSource;
      const personal = stops(replacePersonal);
      const link = !exact && inertSampleContactText(checkedSource) !== checkedSource;
      if (personal || link)
        throw new WebsiteIdentityError(
          "generated-code",
          link ? "contact-link" : "site-value",
          sayablePath(name, context.personalMap),
          // A word stands in only where the check matches, so the text reads as before.
          (mask) =>
            stops((value, matching, spare) => {
              const masked = mask(value);
              return replacePersonal(masked, matching, spare) === masked ? value : `${value}~`;
            }),
        );
    }
    return undefined;
  };
}
