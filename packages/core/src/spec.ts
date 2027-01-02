import { isScalar, LineCounter, type ParsedNode, parseDocument, visit } from "yaml";
import { neverImported } from "./access.js";
import { advise } from "./advice.js";
import { checkKeys, mapEntries, type NameReference, ParseContext, TAKEN_NAME } from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { reportOtherVersion } from "./format-version.js";
import type { SpecIR } from "./ir.js";
import { humanize } from "./naming.js";
import { applyPlugins, type PluginAdditions, type SpecPlugin } from "./plugin.js";
import type { SpecSection } from "./section.js";
import { actionsSection, checkActionNames } from "./sections/actions.js";
import { appSection } from "./sections/app.js";
import { incomingSection } from "./sections/incoming.js";
import { modelsSection } from "./sections/models.js";
import { OWN_COLUMNS, ownFieldProblem } from "./sections/names.js";
import { navigationSection, siteNavigationSection } from "./sections/navigation.js";
import { checkLines, outgoingSection } from "./sections/outgoing.js";
import { pagesSection } from "./sections/pages.js";
import { paymentModels, paymentsSection } from "./sections/payments.js";
import { queriesSection } from "./sections/queries.js";
import { timersSection } from "./sections/timers.js";
import { didYouMean } from "./suggest.js";
import { rejectUnsafeText } from "./text-safety.js";

/** The spec format version this build of Smithable reads and writes. */
export const SPEC_VERSION = "0.1";

/** Built-in sections, in dependency order: a section may use the ones before it. */
export const SECTIONS: readonly SpecSection[] = [
  appSection,
  modelsSection,
  actionsSection,
  queriesSection,
  timersSection,
  paymentsSection,
  outgoingSection,
  incomingSection,
  pagesSection,
  navigationSection,
  siteNavigationSection,
];

export interface SpecFile {
  path: string;
  text: string;
}

export interface ValidateResult {
  /** Present only when there are no errors. */
  ir?: SpecIR;
  /** The same when its only errors are names the app cannot take (TAKEN_NAME): it has all it says. */
  readable?: SpecIR;
  diagnostics: Diagnostic[];
  /** Where the spec names its models and pages, for a rename to follow (also with errors). */
  references: NameReference[];
  /** What the project's plugins added, which smithable.yml does not say itself. */
  added: PluginAdditions;
}

export interface ValidateOptions {
  /** The roles defined in smithable.auth.yml. Without them, role names are not checked. */
  roles?: string[];
  /** Project plugins: the sections of smithable.yml Smithable itself does not know. */
  plugins?: SpecPlugin[];
}

/** Parses and validates smithable.yml. Pure: no file system or network access. */
export function validateSpec(file: SpecFile, options: ValidateOptions = {}): ValidateResult {
  const lines = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: lines,
    uniqueKeys: true,
    prettyErrors: false,
  });
  const ctx = new ParseContext(file.path, lines);
  let added: PluginAdditions = new Set();
  const done = () => ({
    diagnostics: sortDiagnostics(ctx.diagnostics),
    references: ctx.nameReferences(),
    added,
  });

  for (const error of doc.errors) {
    const code = error.code === "DUPLICATE_KEY" ? "duplicate-key" : "yaml-syntax";
    ctx.errorAtOffset(error.pos[0], code, firstLine(error.message));
  }
  if (hasErrors(ctx.diagnostics)) return done();
  rejectYamlFeatures(ctx, doc);
  rejectUnsafeText(ctx, doc);

  const root = doc.contents as ParsedNode | null;
  const entries = mapEntries(ctx, root, "smithable.yml");
  if (!entries) return done();
  const byKey = new Map(entries.map((e) => [e.key, e]));

  const version = byKey.get("smithable");
  if (!version) {
    ctx.error(
      root,
      "missing-version",
      `The spec must start with its format version: "smithable: ${SPEC_VERSION}".`,
    );
    return done();
  }
  const versionText = isScalar(version.value)
    ? (version.value.source ?? String(version.value.value))
    : "";
  if (versionText !== SPEC_VERSION) {
    const codes = { old: "old-version", newer: "new-version" };
    if (!reportOtherVersion(ctx, version.value, "spec", versionText, SPEC_VERSION, codes))
      ctx.error(
        version.value,
        "invalid-version",
        `The spec version must look like ${SPEC_VERSION}.`,
      );
    return done();
  }

  const plugins = options.plugins ?? [];
  const allowed = ["smithable", ...SECTIONS.map((s) => s.key), ...plugins.map((p) => p.key)];
  for (const { key, keyNode } of entries) {
    if (allowed.includes(key) || key === "jobs") continue;
    // A section nobody handles is an error, never ignored: a plugin can be written for it.
    ctx.error(
      keyNode,
      "unknown-key",
      `Smithable doesn't know "${key}".`,
      didYouMean(key, allowed) ??
        (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key)
          ? `Teach it: "smithable teach ${key}" has AI write a project plugin for it once; after that it costs nothing.`
          : undefined),
    );
  }
  checkKeys(
    ctx,
    entries.filter((e) => allowed.includes(e.key) || e.key === "jobs"),
    "smithable.yml",
    { allowed, later: ["jobs"] },
  );
  const { extensions, ...plugged } = applyPlugins(ctx, doc, byKey, plugins);
  added = plugged.added;
  const parsed: Partial<SpecIR> = {};
  for (const role of options.roles ?? []) ctx.define("role", role);
  for (const section of SECTIONS) {
    const entry = byKey.get(section.key);
    if (!entry && section.required) {
      ctx.error(root, "missing-key", `The spec needs "${section.key}".`);
      continue;
    }
    // Each section returns the IR value for its own key, or nothing where unsaid means just that.
    const value = section.parse(ctx, entry?.value, parsed);
    if (value !== undefined) (parsed as Record<string, unknown>)[section.key] = value;
  }
  unfilled(ctx, parsed);
  triggersReachable(ctx, parsed);
  checkLines(ctx, parsed);
  withPayments(ctx, parsed);
  checkActionNames(ctx, parsed);
  ctx.checkReferences(options.roles ? [] : ["role"]);

  const ir = { specVersion: SPEC_VERSION, ...parsed, extensions } as SpecIR;
  const errors = ctx.diagnostics.filter((d) => d.severity === "error");
  if (errors.length)
    return { ...(errors.every((d) => d.code === TAKEN_NAME) ? { readable: ir } : {}), ...done() };
  advise(ctx, ir);
  return { ir, ...done() };
}

/** Anchors, aliases and tags make specs hard to read and unsafe to edit with operations. */
export function rejectYamlFeatures(ctx: ParseContext, doc: ReturnType<typeof parseDocument>): void {
  visit(doc, {
    Alias(_, node) {
      ctx.error(
        node as ParsedNode,
        "yaml-alias",
        "YAML aliases (*name) are not supported in Smithable specs.",
      );
    },
    Node(_, node) {
      const n = node as ParsedNode;
      if (n.anchor)
        ctx.error(n, "yaml-anchor", "YAML anchors (&name) are not supported in Smithable specs.");
      if (n.tag)
        ctx.error(n, "yaml-tag", `YAML tags like "${n.tag}" are not supported in Smithable specs.`);
    },
  });
}

function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort((a, b) => a.line - b.line || a.column - b.column);
}

function firstLine(message: string): string {
  return message.split("\n")[0] ?? message;
}

/**
 * What a `payments` section brings (docs/design/payments.md §3): the built-in Payment models, and
 * a pay-to-create model marked held, for the adapter's held column and its refusal of a visitor's
 * API create (§4.7). A pay-to-create model whose records an incoming call makes is warned about:
 * those records skip the pay step, created unheld and unpaid.
 */
function withPayments(ctx: ParseContext, parsed: Partial<SpecIR>): void {
  const payments = parsed.payments ?? [];
  if (!payments.length) return;
  parsed.builtInModels = paymentModels();
  for (const p of payments) {
    if (p.when !== "created") continue;
    const model = parsed.models?.find((m) => m.name === p.on);
    if (model && !model.heldByPayment) {
      model.heldByPayment = true;
      // The column a held record has, known only now.
      const taken = model.fields.map((f) => f.name);
      for (const field of Object.keys(OWN_COLUMNS.heldByPayment).filter((f) => taken.includes(f)))
        ctx.error(
          ctx.at(`field:${model.name}.${field}`),
          TAKEN_NAME,
          ownFieldProblem(field, model, taken) as string,
        );
    }
    for (const i of parsed.incoming ?? [])
      if (i.create === p.on)
        ctx.warning(
          ctx.at(`payment:${p.name}`),
          "payment-skipped",
          `${p.on} is paid to be created, but the incoming call "${i.name}" makes ${p.on} records too: those are created unpaid, without the pay step.`,
        );
    // An order's lines are made with the order: nobody can pay for one of them first.
    for (const { id, pattern } of parsed.pages ?? [])
      if (pattern.kind === "order" && pattern.line === p.on)
        ctx.warning(
          ctx.at(`payment:${p.name}`),
          "payment-blocks-order",
          `${p.on} is paid to be created, but the order page "${id}" makes ${p.on} records as the lines of ${pattern.into}: every order there is refused.`,
          `Let the payment be on ${pattern.into}, which is what the customer pays for.`,
        );
  }
}

/**
 * A custom action's `triggers` (docs/design/intents.md §6) name the outgoing entries its work
 * sets off, not a way to fire one: the entry on the action itself, or a record entry on a model
 * its code writes (any model's, when it has no `touches`). An entry on a standard action or a
 * timer is nobody's to set off from code.
 */
function triggersReachable(ctx: ParseContext, parsed: Partial<SpecIR>): void {
  for (const action of parsed.actions ?? []) {
    if (!action.custom || !action.triggers) continue;
    for (const name of action.triggers) {
      const entry = (parsed.outgoing ?? []).find((o) => o.name === name);
      if (!entry) continue;
      const at = ctx.at(`trigger:${action.name}:${name}`) ?? null;
      const label = `"triggers" of action "${action.name}"`;
      const when = entry.when;
      if ("custom" in when) {
        if (when.custom !== action.name)
          ctx.error(
            at,
            "invalid-action",
            `${label}: ${name} fires when ${when.custom} runs, not ${action.name}.`,
          );
      } else if ("event" in when) {
        const writes = action.touches?.writes;
        if (writes && !writes.some((w) => w.model === when.model))
          ctx.error(
            at,
            "invalid-action",
            `${label}: ${name} fires on ${when.model} ${when.event}, and ${action.name} does not write ${when.model} (its touches).`,
          );
      } else
        ctx.error(
          at,
          "invalid-action",
          `${label}: ${name} fires when ${"action" in when ? `the action ${when.action} runs` : "timer" in when ? `the timer ${when.timer} comes` : `a payment of ${when.payment} succeeds`}, which code does not set off.`,
        );
    }
  }
}

/**
 * A required field the app fills (record-rules.md §1) with nothing to fill it: no default, no
 * action's set and no incoming entry's set naming it. A form that creates a record without it is
 * refused, so it is said here, where it is written; code of one's own may still fill it.
 */
function unfilled(ctx: ParseContext, parsed: Partial<SpecIR>): void {
  const given = new Set<string>();
  for (const action of parsed.actions ?? []) {
    if (action.custom) continue;
    for (const v of [...action.set, ...(action.copy ?? [])]) given.add(`${action.on}.${v.field}`);
    for (const add of action.add ?? [])
      for (const v of add.values) given.add(`${add.model}.${v.field}`);
  }
  for (const p of parsed.payments ?? [])
    for (const v of p.paid?.set ?? []) given.add(`${p.on}.${v.field}`);
  for (const entry of parsed.incoming ?? []) {
    if (!entry.create) continue;
    for (const v of entry.set) given.add(`${entry.create}.${v.field}`);
    for (const field of Object.values(entry.mail ?? {})) given.add(`${entry.create}.${field}`);
  }
  // Import asked for on a list whose records no file can hold: it is not offered, and that is said.
  for (const page of parsed.pages ?? []) {
    const { pattern } = page;
    const model =
      page.import && pattern.kind === "crud"
        ? parsed.models?.find((m) => m.name === pattern.model)
        : undefined;
    const needs = model ? neverImported(model, "app") : [];
    if (model && needs.length)
      ctx.warning(
        ctx.at(`import:${page.id}`),
        "import-never",
        `${page.id} offers no Import: every ${humanize(model.name).toLowerCase()} needs ${needs.map((f) => `"${f.name}"`).join(" and ")}, which no file can give.`,
        `Make it optional, or take "import" away from the page.`,
      );
  }
  for (const model of parsed.models ?? [])
    for (const f of model.fields) {
      if (
        !f.byApp ||
        f.sequence ||
        !f.required ||
        f.defaultMe ||
        f.defaultFormula ||
        f.default !== undefined
      )
        continue;
      if (given.has(`${model.name}.${f.name}`)) continue;
      ctx.warning(
        ctx.at(`by:field "${model.name}.${f.name}"`),
        "app-field-unfilled",
        `${model.name}.${f.name} is required and filled by the app, but no default, action or incoming entry gives it a value: a record cannot be created without it.`,
        "Give it a default (a value, or ME() for a person), set it in an action or an incoming entry, or fill it in your own code.",
      );
    }
}
