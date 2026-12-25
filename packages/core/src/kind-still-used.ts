// An edit of smithable.yml that takes out a kind of record something still names (T5401). The
// checks see the names that are left, each as a kind that does not exist, and what follows from
// it; the person took one thing out, and needs to know what still uses it.
import { isPair, LineCounter, parseDocument, visit } from "yaml";
import { validateAuth } from "./auth.js";
import type { NameReference } from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { EditError, YamlEditor, type YamlValue } from "./edit.js";
import type { SpecIR } from "./ir.js";
import { type ValidateOptions, validateSpec } from "./spec.js";

const SPEC = "smithable.yml";
const AUTH = "smithable.auth.yml";

/** The sections whose entries have a word of their own; an entry of another is said with its key. */
const WORDS: Record<string, string> = {
  pages: "page",
  actions: "action",
  queries: "query",
  timers: "timer",
  payments: "payment",
};

/** What stands at a path of the spec, in words: "Invoice.client", "the page clients". */
function specPlace([section = "", name, part, field]: string[]): string {
  if (section === "models" && name)
    return part === "fields" && field ? `${name}.${field}` : `the ${part} of ${name}`;
  if (!name) return `"${section}"`;
  return WORDS[section] ? `the ${WORDS[section]} ${name}` : `${name} in "${section}"`;
}

const authPlace = ([section = "", name]: string[]): string =>
  `${section === "roles" && name ? `the role ${name}` : `"${section}"`} in ${AUTH}`;

/** Where a file names each kind: the path of keys to the name, and its place in the text. */
function uses(text: string, references: NameReference[]) {
  const lines = new LineCounter();
  const paths = new Map<number, string[]>();
  visit(parseDocument(text, { lineCounter: lines }), {
    Scalar(_, node, above) {
      const keys = above.flatMap((a) => (isPair(a) ? [String(a.key)] : []));
      if (node.range) paths.set(node.range[0], keys);
    },
  });
  return references
    .filter((r) => r.kind === "model")
    .sort((a, b) => a.start - b.start)
    .map((r) => {
      const { line, col } = lines.linePos(r.start);
      return { kind: r.name, path: paths.get(r.start) ?? [], line, column: col };
    });
}

const inWords = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * The problems of an edited spec that no longer has some of the kinds it had, when something still
 * names them: one for each such kind, with all its uses, then those that have nothing to do with
 * it. Undefined when no such kind is named, and the ordinary problems say it. The parsers name the
 * uses, as for a rename: they read the edited text with the kinds put back, since some places are
 * only read further when the kind is there.
 */
export function kindsStillUsed(
  before: { text: string; ir: SpecIR },
  edited: { spec: string; auth?: string },
  options: ValidateOptions,
): Diagnostic[] | undefined {
  try {
    const old = new YamlEditor(before.text);
    const editor = new YamlEditor(edited.spec);
    const gone = before.ir.models.map((m) => m.name).filter((m) => !editor.has(["models", m]));
    // A kind a plugin or the kit adds is in no text.
    const own = gone.filter((m) => old.has(["models", m]));
    if (!own.length) return undefined;
    for (const m of own) editor.add(["models"], m, old.get(["models", m]) as YamlValue);

    // The lines put in, all in one place, are taken off again.
    const [was, now] = [edited.spec.split("\n"), editor.text.split("\n")];
    const more = now.length - was.length;
    const first = now.findIndex((line, i) => line !== was[i]) + 1;
    const ours = (d: { line: number }) => !more || d.line < first || d.line >= first + more;
    const shown = <T extends { line: number }>(d: T): T =>
      d.line > first ? { ...d, line: d.line - more } : d;

    const spec = validateSpec({ path: SPEC, text: editor.text }, options);
    const auth =
      edited.auth === undefined
        ? undefined
        : validateAuth({ path: AUTH, text: edited.auth }, spec.ir);
    const named = [
      ...uses(editor.text, spec.references)
        .filter((u) => !(u.path[0] === "models" && own.includes(u.path[1] ?? "")))
        .map((u) => ({ ...shown(u), file: SPEC, place: specPlace(u.path) })),
      ...uses(edited.auth ?? "", auth?.references ?? []).map((u) => ({
        ...u,
        file: AUTH,
        place: authPlace(u.path),
      })),
    ];
    const problems = own.flatMap((kind): Diagnostic[] => {
      const by = named.filter((u) => u.kind === kind);
      const at = by[0];
      if (!at) return [];
      return [
        {
          severity: "error",
          code: "kind-still-used",
          message: `${kind} is still used by ${inWords([...new Set(by.map((u) => u.place))])}.`,
          hint: `Change or remove ${by.length > 1 ? "those" : "that"} first, or keep ${kind}.`,
          file: at.file,
          line: at.line,
          column: at.column,
        },
      ];
    });
    if (!problems.length) return undefined;
    const others = [
      ...spec.diagnostics.filter(ours).map(shown),
      ...(spec.ir && auth ? auth.diagnostics : []),
    ].filter((d) => hasErrors([d]));
    return [...problems, ...others];
  } catch (error) {
    // A text the kinds cannot be put back in (no mapping of models): its own problems say it.
    if (error instanceof EditError) return undefined;
    throw error;
  }
}
