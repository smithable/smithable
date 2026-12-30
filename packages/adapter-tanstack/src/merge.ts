// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7): a merge,
// two records of a model made one (docs/design/intents.md §3).

import {
  type AuthIR,
  actionAccess,
  type FieldIR,
  humanize,
  isUpload,
  kebab,
  type ModelIR,
  mergedFields,
  type SpecIR,
  type StandardActionIR,
  titleField,
  USER_MODEL,
} from "@smithable/core";
import { actionNames } from "./actions.js";
import { hasSignIn } from "./auth.js";
import { paidFor } from "./data/paid.js";
import { checksLoaded, closedBy, hasLocks } from "./data.js";
import { asksGrant, movingKeys, occupying, placeKeys } from "./occupies.js";
import {
  addressFrom,
  addressOwned,
  composedName,
  dataKey,
  HEADER,
  inert,
  literal,
  longTitle,
  modelNamed,
  names,
  ownerArg,
  ownerExpr,
  ownerInsert,
  ownerKey,
  SCHEMA_IMPORT,
  sequenceDrizzle,
  sequenceEntries,
  shownRowTitle,
  shownTitleKey,
  type Texts,
  withOwner,
} from "./shared.js";

/** A reference to the merged model from any model (itself too): what moves to the kept record. */
interface Referrer {
  model: ModelIR;
  field: FieldIR;
  key: string;
  /** Unique on its own (`unique` on the field, or a model's unique list of it alone): one to one. */
  unique: boolean;
  /** For each unique pair it is in, the pair's other stored keys (customer and tag). */
  pairs: string[][];
}

/** Every single reference to `model`, in every model: lists store nothing, so these are all. */
export function referrersOf(ir: SpecIR, model: string): Referrer[] {
  return ir.models.flatMap((m) =>
    m.fields
      .filter((f) => f.type.kind === "relation" && !f.type.many && f.type.model === model)
      .map((field) => ({
        model: m,
        field,
        key: dataKey(field),
        unique:
          Boolean(field.unique) ||
          (m.unique ?? []).some((u) => u.fields.length === 1 && u.fields[0] === field.name),
        pairs: (m.unique ?? [])
          .filter((u) => u.fields.length > 1 && u.fields.includes(field.name))
          .map((u) =>
            u.fields
              .filter((name) => name !== field.name)
              .map((name) => dataKey(m.fields.find((f) => f.name === name) as FieldIR)),
          ),
      })),
  );
}

/** The merge actions of a model: its records' Restore puts back what a merge moved. */
export const mergesOf = (ir: SpecIR, model: string): StandardActionIR[] =>
  ir.actions.filter(
    (a): a is StandardActionIR => !a.custom && a.merge !== undefined && a.on === model,
  );

/** The references to a merged model that say where the record that moves takes its place or its time. */
const placesOf = (ir: SpecIR, model: string) =>
  referrersOf(ir, model).filter((r) => placeKeys(r.model, ir).includes(r.key));

/** Whether a merge of `into` moves this model's records to the one that stays, where they take their place or time. */
export const movedByMerge = (ir: SpecIR, into: string, model: string): boolean =>
  mergesOf(ir, into).some((a) => a.merge?.into !== "new") &&
  placesOf(ir, into).some((r) => r.model.name === model);

/**
 * Whether a record that holds a place or a time can come back from the trash or be moved by a merge,
 * so its data module has checkPlace.
 */
export const comesBack = (ir: SpecIR, model: ModelIR): boolean =>
  placeKeys(model, ir).length > 0 &&
  (Boolean(model.trash) || ir.models.some((m) => movedByMerge(ir, m.name, model.name)));

/** The models whose records the undo of a merge of this one takes out of the trash to a place or a time. */
export const placedBack = (ir: SpecIR, model: ModelIR): ModelIR[] =>
  [...new Set(referrersOf(ir, model.name).map((r) => r.model))].filter(
    (m) => m.trash && placeKeys(m, ir).length > 0,
  );

/** The merge's module: who may run it, what it would do (the form's sentence), and the run. */
export function mergeActionModule(
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
): string {
  const a = actionNames(action);
  const n = names(modelNamed(ir, action.on), t);
  const into = action.merge?.into ?? "chosen";
  return `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import type { Rule } from "#/kit/access";
import { writeAllowed } from "#/kit/limit";
import { currentViewer } from "#/lib/viewer.server";
import { ${a.preview}, ${a.run} } from "./${kebab(action.name)}.server";

/** Who may run the "${action.name}" ${into === "new" ? "combine" : "merge"}: its grant, with ${into === "new" ? "the right to add" : "write on"} ${inert(n.pluralLabel.toLowerCase())}. */
export const ${a.access}: Rule = ${literal(actionAccess(action, auth, ir.models))};

/** Where the records go: into the one the person picks (chosen), or into a new one (new). */
export const ${a.keep} = ${JSON.stringify(into)};

/** The records picked, in their order: the one that stays (or whose values come first) first. */
const ids = z.array(z.number().int()).min(2).max(50);
/** And for each field asked, what the person picked: a record's value by its id, the sum or the texts joined. */
const choices = z
  .record(z.string(), z.union([z.enum(["keep", "kept", "other", "sum", "join"]), z.number().int()]))
  .default({});

/** What merging them would do, as the viewer may see it: the form's sentence. */
export const ${a.previewFn} = createServerFn({ method: "POST" })
  .validator(z.object({ ids }))
  .handler(async ({ data }) => ${a.preview}(await currentViewer(), data.ids));

export const ${a.call} = createServerFn({ method: "POST" })
  .validator(z.object({ ids, choices${into === "new" ? ", remove: z.boolean().default(false)" : ""} }))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    return ${a.run}(viewer, data.ids, data.choices${into === "new" ? ", data.remove" : ""});
  });
`;
}

/**
 * The merge on the server: the records picked, as the viewer may read them, in their order.
 * Into the chosen one: every reference to the others moves to it and it takes the values its
 * fields' rules and the person's choices give, in one transaction, and the others go to the trash
 * with a line each that says what moved, which their Restore reads. Into a new one (a combine): a
 * new record from the same rules, the picked staying as they are unless the person removes them.
 */
export function mergeActionServer(
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
  /** The models whose mails send a link to a copy (record-documents.md §5). */
  sending: string[] = [],
): string {
  const a = actionNames(action);
  const model = modelNamed(ir, action.on);
  const n = names(model, t);
  const merge = action.merge ?? { into: "chosen", fields: {} as Record<string, string> };
  const into = merge.into;
  const signedIn = hasSignIn(auth);
  const owner = (m: ModelIR, row: string) => ownerArg(signedIn, m, names(m, t), row);
  const referrers = referrersOf(ir, model.name);
  // Each field's rule, by its stored key; what the spec does not name, the person decides.
  const rules = Object.fromEntries(
    mergedFields(model).map((f) => [
      dataKey(f),
      {
        rule: merge.fields?.[f.name] ?? "ask",
        unique: Boolean(f.unique) || (model.unique ?? []).some((u) => u.fields.includes(f.name)),
        kind:
          f.type.kind === "scalar" && ["int", "decimal", "money"].includes(f.type.name)
            ? "number"
            : f.type.kind === "scalar" && ["string", "text", "markdown"].includes(f.type.name)
              ? "text"
              : "other",
      },
    ]),
  );
  // A reference's value shown by its title: the field as the record page's row has it, and the key.
  const refs = Object.fromEntries(
    mergedFields(model)
      .filter((f) => f.type.kind === "relation")
      .map((f) => [
        dataKey(f),
        [
          f.name,
          f.type.kind === "relation" && f.type.model === USER_MODEL
            ? "name"
            : shownTitleKey(ir, (f.type as { model: string }).model),
        ],
      ]),
  );
  const others = [...new Map(referrers.map((r) => [r.model.name, r.model])).values()].filter(
    (m) => m.name !== model.name,
  );
  // The referring records, each reference on its own: those of the others, the clash rules, and
  // the rights each needs. A record in the trash moves with the rest but takes part in no clash.
  const step = (r: Referrer, i: number) => {
    const rn = names(r.model, t);
    const tb = rn.table;
    const self = r.model.name === model.name;
    const ref = JSON.stringify(r.key);
    const m = JSON.stringify(r.model.name);
    const gone = r.model.trash ? "row.deletedAt != null" : "false";
    const select = `{ id: ${tb}.id, ref: ${tb}.${r.key}${signedIn ? `, owner: ${tb}.${ownerKey(r.model)}` : ""}${r.model.trash ? `, deletedAt: ${tb}.deletedAt` : ""}${r.pairs
      .flat()
      .map((k) => `, ${k}: ${tb}.${k}`)
      .join("")} }`;
    const lines = [
      `  // ${r.model.name}.${r.field.name}`,
      `  const rows${i} = tx.select(${select}).from(${tb}).where(inArray(${tb}.${r.key}, [kept.id, ...others.map((o) => o.id)])).all()${signedIn && addressOwned(r.model) ? ".map((row) => ({ ...row, owner: addressOwner(row.owner, viewer) }))" : ""};`,
    ];
    if (r.unique)
      lines.push(
        `  // A unique reference more than one of them holds: all but one have to let it go first.`,
        `  if (new Set(rows${i}.filter((row) => !(${gone})).map((row) => row.ref)).size > 1) throw new Conflict(w.mergeBothHave(${rn.ui}.label));`,
      );
    if (r.pairs.length)
      lines.push(
        `  // The pairs the kept record has, each unique pair apart: one of the others' that is the same goes, not moves.`,
        `  const pairs${i} = [${r.pairs.map((pair) => `(row: (typeof rows${i})[number]) => JSON.stringify([${pair.map((k) => `row.${k}`).join(", ")}])`).join(", ")}].map((of) => ({ of, seen: new Set(rows${i}.filter((row) => row.ref === kept.id && !(${gone})).map(of)) }));`,
      );
    lines.push(`  for (const row of rows${i}) {`);
    if (self)
      lines.push(
        `    // A reference between the picked records is cleared, but the kept one's to itself; one on`,
        `    // a record that stays is a change to it, which needs write on it.`,
        `    if ((row.id === kept.id && row.ref !== kept.id) || others.some((o) => o.id === row.id)) {`,
        `      if (row.id !== kept.id && !goes.has(row.id) && !allows(${rn.access}.write, viewer${signedIn ? ", row.owner" : ""})) throw new Conflict(w.mergeMayNotChange(${rn.ui}.pluralLabel));`,
        `      plan.cleared.push({ model: ${m}, key: ${ref}, id: row.id, from: row.ref as number });`,
        "      continue;",
        "    }",
      );
    lines.push(
      "    if (row.ref === kept.id) continue;",
      `    if (!allows(${rn.access}.write, viewer${signedIn ? ", row.owner" : ""})) throw new Conflict(w.mergeMayNotChange(${rn.ui}.pluralLabel));`,
    );
    if (r.pairs.length)
      lines.push(
        `    if (!(${gone}) && pairs${i}.some((p) => p.seen.has(p.of(row)))) {`,
        `      // It goes to the trash with its record: one who may delete it.`,
        `      if (!allows(${rn.access}.delete, viewer${signedIn ? ", row.owner" : ""})) throw new Conflict(w.mergeMayNotChange(${rn.ui}.pluralLabel));`,
        `      plan.trashed.push({ model: ${m}, id: row.id, from: row.ref as number });`,
        "      continue;",
        "    }",
        `    if (!(${gone})) for (const p of pairs${i}) p.seen.add(p.of(row));`,
      );
    lines.push(
      `    plan.moved.push({ model: ${m}, key: ${ref}, id: row.id, from: row.ref as number });`,
      "  }",
    );
    return lines.join("\n");
  };
  // Writing the plan: each model's table by name, as the plan lists them.
  const tables = [...new Map(referrers.map((r) => [r.model.name, r.model])).values()];
  const tableOf = `const TABLES = { ${tables.map((m) => `${JSON.stringify(m.name)}: ${names(m, t).table}`).join(", ")} } as const;`;
  const trashes = tables.filter((m) => m.trash).map((m) => m.name);
  // A record merged away ends its sent links, or takes its copies along when deleted for good
  // (record-documents.md §5), as its own delete would.
  const links = (m: ModelIR, id: string) =>
    sending.includes(m.name)
      ? `\n${m.trash ? `endLinks(tx, viewer, ${JSON.stringify(m.name)}, ${id}, "trashed")` : `removeCopies(tx, ${JSON.stringify(m.name)}, ${id})`};`
      : "";
  // Their words are their models' own (words-once.md): read from each model's ui.
  const counted = `[${others.map((m) => `{ model: ${JSON.stringify(m.name)}, label: ${names(m, t).ui}.label, plural: ${names(m, t).ui}.pluralLabel }`).join(", ")}]`;
  const readers = others.map((m) => names(m, t));
  const combine = into === "new";
  // Only a new record takes a number: a merge into one of the picked makes none.
  const numbered = combine
    ? sequenceEntries(
        model,
        auth,
        n.table,
        ownerExpr(model, n, "values", addressFrom(model, "raw[0]")),
      )
        .map((e) => `, ${e}`)
        .join("")
    : "";
  const orm = [
    ...new Set(["eq", "inArray", ...(combine ? sequenceDrizzle([model], auth) : ["and"])]),
  ].sort();
  // The references between its own records that a record may require as it is.
  const needed = referrers
    .filter((r) => !combine && r.model.name === model.name && r.field.requiredWhen)
    .map((r) => ({
      key: r.key,
      when: r.field.requiredWhen,
      label: t.field(model, r.field).label ?? humanize(r.field.name),
    }));
  const closing = new Set(
    [model, ...(combine ? [] : tables)].filter((m) => closedBy(ir, m).length).map((m) => m.name),
  );
  const paying = [model, ...(combine ? [] : tables)].some((m) =>
    Object.values(paidFor(ir, m)).some(Boolean),
  );
  const plain = !combine && referrers.length > 0;
  const linked = [model, ...(combine ? [] : tables)].filter((m) => sending.includes(m.name));
  const viewKit = [
    ...(linked.some((m) => m.trash) ? ["endLinks"] : []),
    ...(linked.some((m) => !m.trash) ? ["removeCopies"] : []),
  ];
  return `${HEADER}import { ${orm.join(", ")} } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { AccessDenied, addressOf, addressOwner, allows, check, Conflict, personOf, type Viewer } from "#/kit/access";
import { audit } from "#/kit/audit.server";
import { refusal } from "#/kit/log.server";${needed.length ? '\nimport { fits } from "#/kit/model";\nimport { BadInput } from "#/kit/refusal";' : ""}
${numbered ? 'import { nextInSequence } from "#/kit/sequence.server";\n' : ""}${viewKit.length ? `import { ${viewKit.join(", ")} } from "#/kit/view.server";\n` : ""}${!composedName(model) && longTitle(model) ? 'import { titleOf } from "#/kit/format";\n' : ""}import { w } from "#/kit/words";
${[n, ...(combine ? [] : readers)].map((x) => `import { ${x.access}, ${x.data} } from "${x.module}.server";`).join("\n")}
${[...new Set([model, ...(combine ? [] : tables)])].map((m) => `import { ${names(m, t).ui} } from "${names(m, t).module}";`).join("\n")}
${closing.size ? `import { ${combine ? "keepListed" : "keepMoves"} } from "#/generated/closed.server";\n` : ""}${paying ? `import { ${combine ? "keepPaid" : "keepPaidMoves"} } from "#/generated/paid.guard.server";\n` : ""}import { ${a.access} } from "./${kebab(action.name)}";

${combine ? "" : tables.length ? `${tableOf}\n` : "const TABLES = {} as const;\n"}/**
 * What becomes of each field (docs/design/intents.md §3): keep (the kept record's, the first
 * other's that is not empty when it is), other (the first other's that is not empty), ask (the
 * person picks where the records differ), add (the sum), append (the texts, a blank line between).
 */
const RULES: Record<string, { rule: "keep" | "other" | "ask" | "add" | "append"; unique: boolean; kind: "number" | "text" | "other" }> = ${literal(rules)};
/** A field's name as Ask and the sample users say it, by its stored key where they differ (accountManager). */
const KEYS: Record<string, string> = ${literal(
    Object.fromEntries(
      mergedFields(model)
        .filter((f) => f.name !== dataKey(f))
        .map((f) => [f.name, dataKey(f)]),
    ),
  )};
/** A reference the person decides, shown by its title: the row's field and the title's key. */
const REFS: Record<string, [string, string]> = ${literal(refs)};
${combine ? "" : `/** The models whose records move, as the form names them. */\nconst COUNTED${others.length ? "" : ": { model: string; label: string; plural: string }[]"} = ${counted};\n`}
/** The database or a transaction in it: what the plan reads with. */
type Tx = Pick<typeof db, "select"${closing.size ? ' | "query"' : ""}>;
type Raw = typeof ${n.table}.$inferSelect;

/** No value: nothing, or an empty text (no and zero are values). */
const empty = (value: unknown) => value === null || value === undefined || value === "";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the person picked for a field asked: a record's value by its id, the sum or the texts joined. */
export type Choice = number | "sum" | "join";

/** The distinct values a field has among the records, in their order, empty ones left out. */
function valuesAmong(records: Raw[], key: string): unknown[] {
  const out: unknown[] = [];
  for (const r of records) {
    const v = r[key as keyof Raw];
    if (!empty(v) && !out.some((o) => same(o, v))) out.push(v);
  }
  return out;
}

/**
 * The fields the merge decides: all, but a unique one only when its value is free to take (the
 * others all go, or a combine removes them); while it stays with a record, it is that record's.
 */
function decided(free: boolean): string[] {
  return Object.keys(RULES).filter((key) => free || !RULES[key]?.unique);
}

/** The fields the person decides: asked by the spec, and different among the records (an empty one is not). */
function asked(records: Raw[], free: boolean): string[] {
  return decided(free).filter((key) => RULES[key]?.rule === "ask" && valuesAmong(records, key).length > 1);
}

/** The values the first record (the kept one) ends with: each field by its rule, or as the person chose. */
function valuesOf(records: Raw[], chosen: Record<string, Choice>, free: boolean): Record<string, unknown> {
  const [first, ...rest] = records as [Raw, ...Raw[]];
  const values: Record<string, unknown> = {};
  for (const key of decided(free)) {
    const { rule, kind } = RULES[key] as (typeof RULES)[string];
    const found = valuesAmong(records, key);
    const own = first[key as keyof Raw];
    const restFirst = valuesAmong(rest, key)[0];
    // A sum counts every record's value, the same ones too; texts are joined once each.
    const all = records.map((r) => r[key as keyof Raw]).filter((v) => !empty(v));
    const sum = () => all.reduce<number>((total, v) => total + Number(v), 0);
    const joined = () => found.map(String).join("\\n\\n");
    let value: unknown;
    if (rule === "add" && kind === "number" && all.length > 1) value = sum();
    else if (found.length <= 1) value = found[0] ?? own;
    else if (rule === "keep") value = empty(own) ? restFirst : own;
    else if (rule === "other") value = restFirst ?? own;
    else if (rule === "add" && kind === "number") value = sum();
    else if (rule === "append" && kind === "text") value = joined();
    else {
      const pick = chosen[key];
      value =
        pick === "sum" && kind === "number"
          ? sum()
          : pick === "join" && kind === "text"
            ? joined()
            : (records.find((r) => r.id === pick) ?? first)[key as keyof Raw];
    }
    values[key] = value;
  }
  return values;
}

/** The choices as given: by stored key (a field's name works too), keep as the first record, other as the next. */
function choicesOf(records: Raw[], given: Record<string, number | string>): Record<string, Choice> {
  const out: Record<string, Choice> = {};
  for (const [key, c] of Object.entries(given)) {
    const choice: Choice | undefined =
      c === "keep" || c === "kept" ? records[0]?.id : c === "other" ? records[1]?.id : c === "sum" || c === "join" ? c : typeof c === "number" && records.some((r) => r.id === c) ? c : undefined;
    if (choice !== undefined) out[KEYS[key] ?? key] = choice;
  }
  return out;
}

/** The records picked, as the viewer may read them, in their order; each once, at least two. */
async function picked(viewer: Viewer | null, ids: number[]) {
  check(${a.access}, viewer);
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new Conflict(w.mergeSame);
  if (unique.length > 50) throw new Conflict(w.mergeTooMany(50));
  const rows = [];
  for (const id of unique) {
    const row = await ${n.data}.get(viewer, id);
    if (!row) throw new AccessDenied(viewer !== null);
    rows.push(row);
  }
  return rows;
}

/** The stored rows of the records picked, in their order. */
function rawOf(tx: Tx, ids: number[]): Raw[] {
  return ids.map((id) => tx.select().from(${n.table}).where(eq(${n.table}.id, id)).get() as Raw);
}

/** The words of a reference's value for each record: its title. */
function refsOf(rows: Record<string, unknown>[]): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(REFS).map(([key, [field, titleKey]]) => [
      key,
      rows.map((row) => String((row[field] as Record<string, unknown> | null)?.[titleKey] ?? "")),
    ]),
  );
}
${
  combine
    ? combineCode(
        action,
        model,
        n,
        referrers,
        numbered,
        signedIn,
        owner,
        t,
        links,
        closing.size > 0,
        Object.values(paidFor(ir, model)).some(Boolean),
      )
    : chosenCode(
        action,
        model,
        n,
        referrers,
        step,
        readers,
        others,
        trashes,
        signedIn,
        owner,
        plain,
        links,
        tables,
        asksGrant(model, ir, auth),
        needed,
        placesOf(ir, model.name)
          .map(
            (r) =>
              `      // It takes its place there, or the merge is refused.\n      for (const m of plan.moved) if (m.model === ${JSON.stringify(r.model.name)} && m.key === ${JSON.stringify(r.key)}) ${names(r.model, t).data}.checkPlace(tx, m.id);\n`,
          )
          .join(""),
        placesOf(ir, model.name)
          .filter(
            (r) =>
              model.schedule && r.model.occupies && r.key === occupying(r.model, ir)?.resourceKey,
          )
          .map(
            (r) =>
              `${names(r.model, t).data}.overlapping(raw.map((r) => r.id), plan.moved.filter((m) => m.model === ${JSON.stringify(r.model.name)} && m.key === ${JSON.stringify(r.key)}).map((m) => m.id))`,
          )
          .join(" + "),
        closing,
        ir,
      )
}`;
}

/** Into the chosen record: who may, the plan, the preview and the run. */
function chosenCode(
  action: StandardActionIR,
  model: ModelIR,
  n: ReturnType<typeof names>,
  referrers: Referrer[],
  step: (r: Referrer, i: number) => string,
  readers: ReturnType<typeof names>[],
  others: ModelIR[],
  trashes: string[],
  signedIn: boolean,
  owner: (m: ModelIR, row: string) => string,
  plain: boolean,
  links: (m: ModelIR, id: string) => string,
  tables: ModelIR[],
  /** The change's check asks whether the record's time is closed to its owner (appointments.md §10). */
  closes: boolean,
  needed: { key: string; when: FieldIR["requiredWhen"]; label: string }[],
  /** What moved takes its place and its time at the kept record, as code. */
  places: string,
  /** How many of what moves would find their time taken there, as code; empty when nothing takes time. */
  overlaps: string,
  /** The models whose records a list of another record closes (closed-lines.md). */
  closing: Set<string>,
  ir: SpecIR,
): string {
  const a = actionNames(action);
  // The models with records in a list another record closes: those that move, and the merged one's own.
  const moving = [model, ...tables].filter((m) => closing.has(m.name));
  const changing = [
    ...(tables.some((m) => closing.has(m.name)) ? ["plan.trashed", "plan.cleared"] : []),
    ...(closing.has(model.name)
      ? [`[kept, ...others].map((r) => ({ model: ${JSON.stringify(model.name)}, id: r.id }))`]
      : []),
  ];
  // A paid record is not merged away, nor what its amount adds up moved, by whoever is held to it (data/paid.ts).
  const paying = [model, ...tables].some((m) => Object.values(paidFor(ir, m)).some(Boolean));
  const plans = plain || moving.length > 0 || paying;
  return `
/** Which stay and which go: write on them all; each other goes to the trash where the viewer may delete it. */
function rights(viewer: Viewer | null, rows: { id: number${signedIn ? `; ${ownerKey(model)}: string | null` : ""} }[]) {
  const others = rows.slice(1);
  // A merge changes each of them: write on all.
  if (!rows.every(${signedIn ? "(row)" : "()"} => allows(${n.access}.write, viewer${owner(model, "row")}))) throw new AccessDenied(true);
  // A record the viewer may not delete stays, emptied of what moved.
  return new Set(others.filter(${signedIn ? "(other)" : "()"} => allows(${n.access}.delete, viewer${owner(model, "other")})).map((o) => o.id));
}

/** What the merge does, worked out on the records as they are: refused here when it cannot be done. */
function planOf(${plans ? "tx" : "_tx"}: Tx, ${plain || paying ? "viewer" : "_viewer"}: Viewer | null, ${plans ? "kept" : "_kept"}: Raw, ${plain || paying || closing.has(model.name) ? "others" : "_others"}: Raw[], ${paying || (plain && referrers.some((r) => r.model.name === model.name)) ? "goes" : "_goes"}: Set<number>) {
  const plan = {
    moved: [] as { model: keyof typeof TABLES; key: string; id: number; from: number }[],
    trashed: [] as { model: keyof typeof TABLES; id: number; from: number }[],
    cleared: [] as { model: keyof typeof TABLES; key: string; id: number; from: number }[],
  };
${referrers.map(step).join("\n")}${
  moving.length
    ? `
  // Nothing leaves a closed list, enters one or is changed in one (closed-lines.md).
  keepMoves(tx, { moved: plan.moved, changed: [${changing.map((x) => `...${x}`).join(", ")}] }, kept.id);`
    : ""
}${
  paying
    ? `
  // Nor does a paid record go, or change what it adds up, for whoever may not change it then (payments.md §4.8).
  keepPaidMoves(tx, viewer, {
    gone: [...others.filter((o) => goes.has(o.id)).map((o) => ({ model: ${JSON.stringify(model.name)}, id: o.id })), ...plan.trashed],
    moved: [...plan.moved.map((m) => ({ ...m, to: kept.id })), ...plan.cleared],
  });`
    : ""
}
  return plan;
}

/**
 * What merging them would do, as the viewer may see it: which stays, the values it takes, how
 * many records of each kind move, and where each other goes; or why it cannot be done.
 */
export async function ${a.preview}(viewer: Viewer | null, ids: number[]) {
  const rows = await picked(viewer, ids);
  const goes = rights(viewer, rows);
  const raw = rawOf(db, rows.map((r) => r.id));
  const [kept, ...others] = raw as [Raw, ...Raw[]];
  const free = others.every((o) => goes.has(o.id));
  const titles = rows.map((r) => ${shownRowTitle(model, "r")});
  const fate = (others.every((o) => goes.has(o.id)) ? ${model.trash ? '"trash"' : '"gone"'} : others.some((o) => goes.has(o.id)) ? "some" : "stays") as "trash" | "gone" | "stays" | "some";
  try {
    const plan = planOf(db, viewer, kept, others, goes);
    const moving = (model: string) => plan.moved.filter((m) => m.model === model).map((m) => m.id);
    // Only what the viewer may read is counted.
    const readable = {${readers.map((x, i) => `\n      ${JSON.stringify(others[i]?.name)}: (ids: number[]) => ids.length ? db.select({ id: ${x.table}.id }).from(${x.table}).where(and(inArray(${x.table}.id, ids), ${x.data}.readable(viewer))).all().length : 0,`).join("")}
    } as Record<string, (ids: number[]) => number>;
    const values = valuesOf(raw, {}, free);${overlaps ? `\n    // Said before it is pressed: the run refuses these.\n    const overlaps = ${overlaps};` : ""}
    return {
      // The records as get() shows them to the viewer (veiled files, hidden owners); the stored rows stay here.
      records: rows as unknown as Raw[],
      titles,
      asked: asked(raw, free).map((key) => ({ key, kind: RULES[key]?.kind ?? "other" })),
      refs: refsOf(rows as Record<string, unknown>[]),
      // The fields that take another record's value by the spec's rule.
      taken: Object.keys(values).filter((key) => !asked(raw, free).includes(key) && !same(values[key], kept[key as keyof Raw])),
      moves: COUNTED.map((c) => ({ ...c, count: readable[c.model]?.(moving(c.model)) ?? 0 })).filter((c) => c.count > 0),
      goes: fate,${
        addressOwned(model)
          ? `
      // The kept record keeps its owner. Name addresses only when the viewer already sees them.
      ownerAddressesLeft: rows.slice(1).filter((row) =>
        goes.has(row.id) && row.${model.ownedBy} &&
        row.${model.ownedBy}.trim().toLowerCase() !== rows[0]?.${model.ownedBy}?.trim().toLowerCase()
      ).map((row) => row.id),`
          : ""
      }
      emptied: [] as string[],
      removable: false,
      refused: ${overlaps ? "overlaps ? w.mergeOverlaps(overlaps) : null" : "null as string | null"},
    };
  } catch (error) {
    if (!(error instanceof Conflict)) throw error;
    return { records: rows as unknown as Raw[], titles, asked: [], refs: {}, taken: [], moves: [], goes: fate, emptied: [] as string[], removable: false, refused: error.message };
  }
}

/**
 * Merges the records into the first as the viewer: every reference to the others moves to it,
 * which takes the values its fields' rules and the person's choices give, and the others go to the
 * trash. Moved records are moved, not changed: no rules of a change, no "changed" events, nothing told.
 */
export async function ${a.run}(viewer: Viewer | null, ids: number[], given: Record<string, number | string> = {}) {
  const rows = await picked(viewer, ids);
  const titles = new Map(rows.map((r) => [r.id, ${shownRowTitle(model, "r")}]));
  const goes = rights(viewer, rows);
  const when = new Date();
  try {
    db.transaction((tx) => {
      const raw = rawOf(tx, rows.map((r) => r.id));
      const [kept, ...others] = raw as [Raw, ...Raw[]];
      const free = others.every((o) => goes.has(o.id));
      const plan = planOf(tx, viewer, kept, others, goes);
${
  // Nothing refers to the model: no record moves, is cleared or goes along.
  tables.length
    ? `      for (const m of plan.moved) {
        const table = TABLES[m.model];
        tx.update(table).set({ [m.key]: kept.id }).where(eq(table.id, m.id)).run();
      }
      for (const c of plan.cleared) {
        const table = TABLES[c.model];
        tx.update(table).set({ [c.key]: null }).where(eq(table.id, c.id)).run();
      }
      for (const d of plan.trashed) {
        const table = TABLES[d.model];
        if ((${literal(trashes)} as string[]).includes(d.model))
          tx.update(table).set({ deletedAt: when${signedIn ? ", deletedBy: personOf(viewer)" : ""} } as never).where(eq(table.id, d.id)).run();
        else tx.delete(table).where(eq(table.id, d.id)).run();${tables
          .map((m) => [m, links(m, "d.id")] as const)
          .filter(([, l]) => l)
          .map(([m, l]) => `\n        if (d.model === ${JSON.stringify(m.name)}) ${l.trim()}`)
          .join("")}
      }
`
    : ""
}      // Each field the person decides must be decided: a program or Ask asks for the missing one.
      const chosen = choicesOf(raw, given);
      const missing = asked(raw, free).find((key) => chosen[key] === undefined);
      if (missing !== undefined) throw new Conflict(w.mergeChoiceMissing(${n.ui}.fields.find((f) => f.name === missing || f.relation?.key === missing)?.label ?? missing));
      const all = valuesOf(raw, chosen, free);
      const values = Object.fromEntries(Object.entries(all).filter(([key, value]) => !same(value, kept[key as keyof Raw])));
      const changed = Object.keys(values);
      for (const other of others) {
        ${
          model.trash
            ? `// It goes to the trash, its unique values released as a trashed record's are.
        if (goes.has(other.id)) tx.update(${n.table}).set({ deletedAt: when${signedIn ? ", deletedBy: personOf(viewer)" : ""} }).where(eq(${n.table}.id, other.id)).run();${links(model, "other.id") ? `\n        if (goes.has(other.id)) ${links(model, "other.id").trim()}` : ""}`
            : `// No trash for ${inert(n.pluralLabel.toLowerCase())}: it is deleted for good.
        if (goes.has(other.id)) tx.delete(${n.table}).where(eq(${n.table}.id, other.id)).run();${links(model, "other.id") ? `\n        if (goes.has(other.id)) ${links(model, "other.id").trim()}` : ""}`
        }
        // What moved from it, so its Restore can put it back: tied to this trashing.
        const from = <T extends { from: number }>(list: T[]) => list.filter((x) => x.from === other.id);
        audit(tx, viewer, { action: goes.has(other.id) ? "merged" : "merged, kept", model: ${JSON.stringify(model.name)}, record: other.id, title: titles.get(other.id) ?? String(other.id), details: { into: kept.id, by: ${JSON.stringify(action.name)}, trashedAt: goes.has(other.id) ? when.getTime() : null, moved: from(plan.moved), trashed: from(plan.trashed), cleared: plan.cleared.filter((c) => c.from === other.id || c.id === other.id), before: Object.fromEntries(changed.map((key) => [key, kept[key as keyof Raw]])), after: values } });
      }
      // After the others have gone, so a unique value one gives the kept record is free. The values
      // pass what an ordinary change of the kept record passes (its files, locks and rules, computed
      // fields read as get() shows them), and a
      // new file in a reviewed field waits for review.
      if (changed.length) {
        const checked = ${n.data}.checkUpdate(tx, viewer, kept.id, values as never, ${filesBefore(model)}${checksLoaded(model) ? ", rows[0] as Record<string, unknown>" : ""}${hasLocks(model, ir) ? `, ${JSON.stringify(action.name)}${closes ? ", []" : ""}` : ""}${closes ? ", true" : ""});
        ${model.review ? "const after = " : ""}tx.update(${n.table}).set(checked as Partial<Raw>).where(eq(${n.table}.id, kept.id)).returning().get();${
          model.review
            ? `
        ${n.data}.queueReviews(tx, viewer, kept.id, kept, after);`
            : ""
        }
      }${needed
        .map(
          (r) => `
      // The kept record may require a reference that the merge cleared, as it is now.
      if (plan.cleared.some((c) => c.id === kept.id && c.key === ${JSON.stringify(r.key)})) {
        const now = ${checksLoaded(model) ? `${n.data}.getIn(tx, viewer, kept.id)` : `tx.select().from(${n.table}).where(eq(${n.table}.id, kept.id)).get()`} ?? {};
        if (fits(${literal(r.when)}, now)) throw new BadInput(w.requiredNow(${JSON.stringify(r.label)}));
      }`,
        )
        .join("")}
${places}      audit(tx, viewer, { action: ${JSON.stringify(action.name)}, model: ${JSON.stringify(model.name)}, record: kept.id, fields: changed, details: { merged: others.map((o) => o.id) } });
    });
  } catch (error) {
    throw refusal(error);
  }
  return { kept: rows[0]?.id as number, others: rows.slice(1).map((r) => r.id), stays: rows.slice(1).map((r) => r.id).filter((id) => !goes.has(id)) };
}
`;
}

/**
 * The kept record as the merge's check sees it: a file or picture of any merged record is one the
 * record had, so taking it from another record needs no upload receipt (T2863).
 */
function filesBefore(model: ModelIR): string {
  const keys = mergedFields(model).filter(isUpload).map(dataKey);
  return keys.length
    ? `({ ...kept, ${keys.map((k) => `${k}: raw.flatMap((r) => r.${k} ?? [])`).join(", ")} } as never)`
    : "kept";
}

/** Into a new record (a combine): who may, the preview and the run. */
function combineCode(
  action: StandardActionIR,
  model: ModelIR,
  n: ReturnType<typeof names>,
  referrers: Referrer[],
  numbered: string,
  signedIn: boolean,
  owner: (m: ModelIR, row: string) => string,
  t: Texts,
  links: (m: ModelIR, id: string) => string,
  /** Whether a list of another record closes the model's records. */
  inList: boolean,
  /** Whether they are paid for, or in a list that a paid record's amount adds up. */
  paying: boolean,
): string {
  const a = actionNames(action);
  const refers = referrers.map((r) => {
    const tb = names(r.model, t).table;
    return `tx.select({ id: ${tb}.id }).from(${tb}).where(inArray(${tb}.${r.key}, ids)).get()`;
  });
  return `
/**
 * Whether the picked could be removed for the new one: the same apart from what is summed or
 * joined, nothing refers to them, and the viewer may delete each.
 */
function removable(${refers.length ? "tx" : "_tx"}: Tx, viewer: Viewer | null, records: Raw[]): boolean {
${refers.length ? "  const ids = records.map((r) => r.id);\n" : ""}  const sameApart = Object.keys(RULES).every((key) => RULES[key]?.rule === "add" || RULES[key]?.rule === "append" || new Set(records.map((r) => JSON.stringify(r[key as keyof Raw] ?? null))).size === 1);
  const referred = ${refers.length ? refers.join(" || ") : "false"};
  return sameApart && !referred && records.every(${signedIn ? "(record)" : "()"} => allows(${n.access}.delete, viewer${owner(model, "record")}));
}

/** What combining them would do, as the viewer may see it: the new record's values, what is left empty, and whether they may go. */
export async function ${a.preview}(viewer: Viewer | null, ids: number[]) {
  const rows = await picked(viewer, ids);
  const raw = rawOf(db, rows.map((r) => r.id));
  const titles = rows.map((r) => ${shownRowTitle(model, "r")});
  const values = valuesOf(raw, {}, false);
  return {
    // As get() shows them to the viewer; the stored rows stay here.
    records: rows as unknown as Raw[],
    titles,
    asked: asked(raw, false).map((key) => ({ key, kind: RULES[key]?.kind ?? "other" })),
    refs: refsOf(rows as Record<string, unknown>[]),
    taken: Object.keys(values).filter((key) => !asked(raw, false).includes(key) && !same(values[key], raw[0]?.[key as keyof Raw])),
    moves: [] as { model: string; label: string; plural: string; count: number }[],
    goes: "stays" as "trash" | "gone" | "stays" | "some",
    // A unique value stays with the record that has it: the new one's is left empty.
    emptied: Object.keys(RULES).filter((key) => RULES[key]?.unique && valuesAmong(raw, key).length > 0),
    removable: removable(db, viewer, raw),
    refused: null as string | null,
  };
}

/**
 * Combines the records into a new one as the viewer: its values by the fields' rules and the
 * person's choices, the first picked where the kept one would be; sequences and the app's fields
 * new, a unique value left empty unless the picked are removed (to the trash), which frees it.
 * Returns the new record's id.
 */
export async function ${a.run}(viewer: Viewer | null, ids: number[], given: Record<string, number | string> = {}, remove = false): Promise<number> {
  const rows = await picked(viewer, ids);
  const titles = new Map(rows.map((r) => [r.id, ${shownRowTitle(model, "r")}]));
${model.trash ? "  const when = new Date();\n" : ""}  let made: Raw;
  try {
    made = db.transaction((tx) => {
      const raw = rawOf(tx, rows.map((r) => r.id));
      if (remove && !removable(tx, viewer, raw)) throw new Conflict(w.combineNotRemovable);
      const chosen = choicesOf(raw, given);
      const missing = asked(raw, remove).find((key) => chosen[key] === undefined);
      if (missing !== undefined) throw new Conflict(w.mergeChoiceMissing(${n.ui}.fields.find((f) => f.name === missing || f.relation?.key === missing)?.label ?? missing));
${inList ? `      if (remove) keepListed(tx, ${JSON.stringify(model.name)}, raw.map((r) => r.id));\n` : ""}${paying ? `      if (remove) keepPaid(tx, viewer, ${JSON.stringify(model.name)}, raw.map((r) => r.id));\n` : ""}      if (remove)
        for (const record of raw) {
          ${
            model.trash
              ? `tx.update(${n.table}).set({ deletedAt: when${signedIn ? ", deletedBy: personOf(viewer)" : ""} }).where(eq(${n.table}.id, record.id)).run();`
              : `tx.delete(${n.table}).where(eq(${n.table}.id, record.id)).run();`
          }
          audit(tx, viewer, { action: ${model.trash ? '"trashed"' : '"deleted"'}, model: ${JSON.stringify(model.name)}, record: record.id, title: titles.get(record.id) ?? String(record.id), details: { by: ${JSON.stringify(action.name)} } });${links(model, "record.id").replace("\n", "\n          ")}
        }
      // Made as any new record is (A 153): its rules, its numbers counting up; theirs who ran it.
      const combined = valuesOf(raw, chosen, remove) as Partial<Raw>;
      const values = ${n.data}.checkCreate(tx, viewer, ${withOwner(signedIn, model, n, "combined", addressFrom(model, "raw[0]"))} as never);
      const created = tx.insert(${n.table}).values({ ...values${ownerInsert(signedIn, model, n, "values", addressFrom(model, "raw[0]"))}${numbered} } as never).returning().get() as Raw;
      audit(tx, viewer, { action: ${JSON.stringify(action.name)}, model: ${JSON.stringify(model.name)}, record: created.id, details: { from: raw.map((r) => r.id), removed: remove } });
      return created;
    });
  } catch (error) {
    throw refusal(error);
  }
  return made.id;
}
`;
}

/**
 * What a merged record's Restore does besides taking it out of the trash (intents.md §3, Undo):
 * what is still as the merge left it goes back, what was changed since stays and is counted.
 * Empty for a model no merge is on.
 */
export function unmergeCode(
  ir: SpecIR,
  model: ModelIR,
  auth: AuthIR,
  t: Texts,
  sending: string[] = [],
): string {
  if (!model.trash || !mergesOf(ir, model.name).length) return "";
  const n = names(model, t);
  const signedIn = hasSignIn(auth);
  const tables = [
    ...new Map(referrersOf(ir, model.name).map((r) => [r.model.name, r.model])).values(),
  ];
  const links = linked(tables, sending);
  const closed = [...new Set([model, ...tables])].filter((m) => closedBy(ir, m).length);
  const paying = [model, ...tables].some((m) => Object.values(paidFor(ir, m)).some(Boolean));
  // The keys that say whether and where a record of the model takes a place or a time.
  const occ = occupying(model, ir);
  const placed = [
    ...placeKeys(model, ir),
    ...Object.keys(model.capacity?.where ?? {}),
    ...(occ ? movingKeys(occ) : []),
  ];
  return `
/** The tables a merge of ${inert(n.pluralLabel.toLowerCase())} moves records in, by model. */
const MERGED_TABLES = { ${tables.map((m) => `${JSON.stringify(m.name)}: ${names(m, t).table}`).join(", ")} } as const;

/** Who may change a record of each, read when asked (the modules import one another). */
const mergedWrite = (model: keyof typeof MERGED_TABLES): ModelAccess["write"] =>
  ({ ${tables.map((m) => `${JSON.stringify(m.name)}: ${names(m, t).access}.write`).join(", ")} })[model];
/** The owner's column of each, to check the rule on a record. */
const MERGED_OWNERS: Record<keyof typeof MERGED_TABLES, string | null> = { ${tables.map((m) => `${JSON.stringify(m.name)}: ${signedIn ? JSON.stringify(ownerKey(m)) : "null"}`).join(", ")} };

/**
 * Puts back what merging this ${inert(n.label.toLowerCase())} away moved, as far as it is still as the merge left it;
 * returns how many things were changed since and stay as they are.
 */
function unmerge(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], viewer: Viewer | null, id: number, deletedAt: Date | null${paying ? ", asked: PaidFor[], back: Back[]" : ""}): number {
  const line = tx.select({ details: schema.auditLog.details }).from(schema.auditLog).where(and(eq(schema.auditLog.model, ${JSON.stringify(model.name)}), eq(schema.auditLog.recordId, id), eq(schema.auditLog.action, "merged"))).orderBy(desc(schema.auditLog.id)).get();
  const merged = line?.details as { into: number; moved: { model: keyof typeof MERGED_TABLES; key: string; id: number }[]; trashed: { model: keyof typeof MERGED_TABLES; id: number }[]; cleared: { model: keyof typeof MERGED_TABLES; key: string; id: number; from?: number }[]; before: Record<string, unknown>; after: Record<string, unknown>; trashedAt: number | null } | undefined;
  // Only the merge that put it in the trash this time.
  if (!merged || merged.trashedAt !== deletedAt?.getTime()) return 0;
  let stayed = 0;
  // A record the viewer may not change stays where the merge put it, and is counted.
  const mayChange = (model: keyof typeof MERGED_TABLES, rowId: number) => {
    const owner = MERGED_OWNERS[model];
    const table = MERGED_TABLES[model] as unknown as typeof ${n.table};
    const row = owner ? (tx.select().from(table).where(eq(table.id, rowId)).get() as Record<string, unknown> | undefined) : undefined;
    return allows(mergedWrite(model), viewer, owner ? ((row?.[owner] as string | null | undefined) ?? null) : undefined);
  };
${
  closed.length || paying
    ? `  // Whether the record is as the merge left it.
  const still = (model: keyof typeof MERGED_TABLES, rowId: number, key: string, value: number | null) => {
    const row = tx.select().from(MERGED_TABLES[model] as unknown as typeof ${n.table}).where(eq((MERGED_TABLES[model] as unknown as typeof ${n.table}).id, rowId)).get() as Record<string, unknown> | undefined;
    return !!row && (row[key] ?? null) === value;
  };
`
    : ""
}${
  closed.length
    ? `  // Nor does it take a record out of a closed list, put one back into one or change one there (closed-lines.md).
  keepMoves(tx, {
    moved: merged.moved.filter((m) => still(m.model, m.id, m.key, merged.into)),
    changed: [...merged.cleared.filter((c) => still(c.model, c.id, c.key, null)), ...merged.trashed${closed.includes(model) ? `, ...(Object.keys(merged.after ?? {}).length ? [{ model: ${JSON.stringify(model.name)}, id: merged.into }] : [])` : ""}],
  }, id);
`
    : ""
}${
  paying
    ? `  // What it would change of a paid record, for the restore to decide on when all is asked (payments.md §4.8).
  // Only what the viewer may change goes back: the rest stays where it is.
  const mine = merged.trashed.filter((d) => mayChange(d.model, d.id));
  // The merge may have moved it before, or this moves it: asked here and again where it stays.
  back.push(...mine);
  asked.push(...paidMoves(tx, viewer, {
    back: mine,
    moved: [
      ...merged.moved.filter((m) => mayChange(m.model, m.id) && still(m.model, m.id, m.key, merged.into)).map((m) => ({ ...m, to: id })),
      ...merged.cleared.filter((c) => mayChange(c.model, c.id) && still(c.model, c.id, c.key, null)).map((c) => ({ ...c, to: c.from ?? id })),
    ],
  }));
`
    : ""
}  for (const m of merged.moved) {
    if (!mayChange(m.model, m.id)) {
      stayed++;
      continue;
    }
    const table = MERGED_TABLES[m.model] as unknown as typeof ${n.table};
    const column = table[m.key as keyof typeof table] as never;
    stayed += 1 - tx.update(table).set({ [m.key]: id } as never).where(and(eq(table.id, m.id), eq(column, merged.into))).run().changes;
  }
  for (const c of merged.cleared) {
    if (!mayChange(c.model, c.id)) {
      stayed++;
      continue;
    }
    const table = MERGED_TABLES[c.model] as unknown as typeof ${n.table};
    const column = table[c.key as keyof typeof table] as never;
    stayed += 1 - tx.update(table).set({ [c.key]: c.from ?? (c.id === id ? merged.into : id) } as never).where(and(eq(table.id, c.id), isNull(column))).run().changes;
  }
  for (const d of merged.trashed) {
    // Those of a model without a trash were deleted for good.
    if (!(${literal(tables.filter((m) => m.trash).map((m) => m.name))} as string[]).includes(d.model)) continue;
    if (!mayChange(d.model, d.id)) {
      stayed++;
      continue;
    }
    const table = MERGED_TABLES[d.model] as unknown as typeof ${n.table};${
      links.length
        ? `
    // A link made before the merge put it in the trash ends now, as a merge ends one today.
    if ((${literal(links)} as string[]).includes(d.model)) {
      const was = tx.select({ at: table.deletedAt }).from(table).where(eq(table.id, d.id)).get();
      if (was?.at) endLinks(tx, viewer, d.model, d.id, "trashed", was.at);
    }`
        : ""
    }
    tx.update(table).set({ deletedAt: null, deletedBy: null } as never).where(eq(table.id, d.id)).run();
  }
${placedBack(ir, model)
  .map(
    (m) =>
      `  for (const d of merged.trashed) if (d.model === ${JSON.stringify(m.name)}) ${names(m, t).data}.checkPlace(tx, d.id);\n`,
  )
  .join("")}  // A value the merge gave the kept one, still as it left it, goes back to what it was.
  const kept = tx.select().from(${n.table}).where(eq(${n.table}.id, merged.into)).get();
  // Only by one who may change the kept record.
  if (kept && !allows(${n.access}.write, viewer${ownerArg(signedIn, model, n, "kept")})) stayed += Object.keys(merged.after ?? {}).length;
  else if (kept) {
    // Dates were written as text in the line: compared as the line has them.
    const now = JSON.parse(JSON.stringify(kept)) as Record<string, unknown>;
    // Forgotten in the log since: the values are not there to put back.
    const keys = Object.keys(merged.after ?? {});
    const untouched = keys.filter((key) => JSON.stringify(now[key]) === JSON.stringify(merged.after[key]));
    // Put back already, by the Restore of another record of the same merge: nothing to count.
    const back = keys.filter((key) => !untouched.includes(key) && JSON.stringify(now[key]) === JSON.stringify(merged.before[key]));
    stayed += keys.length - untouched.length - back.length;${Object.values(paidFor(ir, model)).some(Boolean) ? `\n    if (untouched.length) asked.push(...paidAmount(tx, viewer, ${JSON.stringify(model.name)}, merged.into, Object.fromEntries(untouched.map((key) => [key, revived(kept[key as keyof typeof kept], merged.before[key])]))));` : ""}
    ${
      model.review
        ? `if (untouched.length) {
      const after = tx.update(${n.table}).set(Object.fromEntries(untouched.map((key) => [key, revived(kept[key as keyof typeof kept], merged.before[key])]))).where(eq(${n.table}.id, merged.into)).returning().get();
      // A file it gives back was taken off the review list by the merge: it waits for review again.
      queueReviews(tx, viewer, merged.into, kept, after);
    }`
        : `if (untouched.length) tx.update(${n.table}).set(Object.fromEntries(untouched.map((key) => [key, revived(kept[key as keyof typeof kept], merged.before[key])]))).where(eq(${n.table}.id, merged.into)).run();`
    }${
      placed.length
        ? `
    if (untouched.some((key) => ${literal(placed)}.includes(key))) ${n.data}.checkPlace(tx, merged.into);`
        : ""
    }
  }
  return stayed;
}

/** The records the trashed ones were merged into, by title (the trash list's "merged into"). */
function mergedIntoTitles(viewer: Viewer | null, rows: { id: number; deletedAt?: Date | null }[]): Map<number, string> {
  const titles = new Map<number, string>();
  if (!rows.length) return titles;
  const lines = db.select({ recordId: schema.auditLog.recordId, details: schema.auditLog.details }).from(schema.auditLog).where(and(eq(schema.auditLog.model, ${JSON.stringify(model.name)}), eq(schema.auditLog.action, "merged"), inArray(schema.auditLog.recordId, rows.map((r) => r.id)))).orderBy(schema.auditLog.id).all();
  for (const row of rows) {
    // The merge that put it in the trash this time.
    const line = lines.filter((l) => l.recordId === row.id && (l.details as { trashedAt?: number } | null)?.trashedAt === row.deletedAt?.getTime()).pop();
    const into = (line?.details as { into?: number } | undefined)?.into;
    // Named only to one who may read it.
    const kept = into === undefined ? undefined : db.select().from(${n.table}).where(and(eq(${n.table}.id, into), ${n.data}.readable(viewer))).get();
    if (kept) titles.set(row.id, String(kept.${titleField(model)} ?? kept.id));
  }
  return titles;
}

/** A value from the line as its column takes it: a date and time back from its text. */
function revived(like: unknown, value: unknown): unknown {
  return like instanceof Date && typeof value === "string" ? new Date(value) : value;
}
`;
}

/** The models among these whose records go to the trash and whose mails send links. */
const linked = (tables: ModelIR[], sending: string[]) =>
  tables.filter((m) => m.trash && sending.includes(m.name)).map((m) => m.name);

/**
 * What the merged record's Restore imports: the other models' rules, to check a move back, and
 * endLinks when a model it brings back sends links and its own module does not import it already.
 */
export function unmergeImports(
  ir: SpecIR,
  model: ModelIR,
  t: Texts,
  sending: string[] = [],
): string {
  const tables = [
    ...new Map(referrersOf(ir, model.name).map((r) => [r.model.name, r.model])).values(),
  ];
  const ends = linked(tables, sending).length > 0 && !sending.includes(model.name);
  return `${ends ? 'import { endLinks } from "#/kit/view.server";\n' : ""}${tables
    .filter((m) => m.name !== model.name)
    .map((m) => `import { ${names(m, t).access} } from "./${kebab(m.name)}.server";\n`)
    .join("")}`;
}

/** The user model is never merged; kept here so the check reads where the code is. */
export const MERGEABLE = (model: string) => model !== USER_MODEL;
