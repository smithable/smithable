// A standard action: its module, what it does on the server, asking before it runs, and a copy.

import {
  type AuthIR,
  actionAccess,
  type FieldIR,
  humanize,
  kebab,
  type ModelIR,
  notCopied,
  placeholdersOf,
  type SpecIR,
  type StandardActionIR,
  titleField,
} from "@smithable/core";
import { hasSignIn } from "../auth.js";
import { checksLoaded, chosenPeople, hasLocks, isOrderLine, opening, ownerRuled } from "../data.js";
import { formulaCompiler, formulasName } from "../formulas.js";
import { momentImports } from "../moments.js";
import { actionCloses, byRole, closing, keepsPlace } from "../occupies.js";
import { OUTGOING_IMPORT, toldAbout } from "../outgoing.js";
import {
  addressFrom,
  addressOwned,
  composedName,
  dataKey,
  Getter,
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
  ownerNamed,
  SCHEMA_IMPORT,
  said,
  sequenceDrizzle,
  sequenceEntries,
  shownRowTitle,
  storedLiteral,
  type Texts,
  templateText,
  withOwner,
} from "../shared.js";
import {
  askedFields,
  askedKeys,
  askOptions,
  fitsCode,
  makesRecords,
  tellsAfter,
  timed,
  whenKeys,
  whenNamesViewer,
} from "./asked.js";
import { actionNames } from "./inputs.js";

/**
 * What refuses a person asked for whom the viewer may not choose, before the action is worked out:
 * as a form's change or new record of the same model does (record-rules.md §6). A person its set
 * names is the app's own choice, and one a copy carries over is the record's.
 */
function askedPeople(action: StandardActionIR, ir: SpecIR, auth: AuthIR, t: Texts): string[] {
  if (!hasSignIn(auth)) return [];
  const asked = askedKeys(action, ir);
  return [...new Set(asked.map((x) => x.model))].flatMap((name) => {
    const model = modelNamed(ir, name);
    const people = asked.filter(
      (x) => x.model === name && chosenPeople(model).includes(x.fieldSpec),
    );
    if (!people.length) return [];
    const given = people.map((x) => `${x.field}: asked[${JSON.stringify(x.key)}]`).join(", ");
    return [
      `${timed(action, ir) ? "if (asked) " : ""}${names(model, t).data}.checkPeople(viewer, { ${given} }${name === action.on ? ", row" : ""});`,
    ];
  });
}

export function standardActionModule(
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
): string {
  const a = actionNames(action);
  const n = names(modelNamed(ir, action.on), t);
  const when = whenKeys(action, ir);
  const model = modelNamed(ir, action.on);
  const closes = actionCloses(action, model) ? closing(model, ir, auth) : undefined;
  const reads = [...new Set([...when, ...(closes?.keys ?? [])])];
  const asked = askedKeys(action, ir);
  // Where an asked field's label is kept: under its own model, by its name in the spec (a
  // reference's, not its key's).
  const labelText = (x: (typeof asked)[number]) =>
    `models.${x.model}.fields.${x.fieldSpec.name}.label`;
  const named = (m: string) => names(modelNamed(ir, m), t);
  const schemaName = (x: (typeof asked)[number]) =>
    x.fieldSpec.byApp ? named(x.model).settable : named(x.model).schema;
  const models = [...new Set(asked.map((x) => x.model))].map((m) => ({
    ...named(m),
    schemas: [...new Set(asked.filter((x) => x.model === m).map(schemaName))],
  }));
  const choices = askOptions(action, ir, t);
  // What the change makes required is required in its dialog, whatever the record is now.
  const required = new Set(
    (action.asksRequired ?? []).map((name) =>
      dataKey(modelNamed(ir, action.on).fields.find((f) => f.name === name) as FieldIR),
    ),
  );
  // The timers load it while the model's own module still loads: its fields are read when asked for.
  // Spreading a field reads its label. Wait for the request to know its language.
  const lazy = timed(action, ir) || t.translated;
  // The ordinary form omits by-app fields. The action can ask for them using the same
  // column refinements on the settable schema, which makes them optional for ordinary writes.
  const asks = asked.length
    ? `
/** What the "${action.name}" action asks for when its button is pressed. */
export const ${a.asks} = z.object({
${asked.map((x) => `  ${JSON.stringify(x.key)}: ${schemaName(x)}.shape.${x.field}${x.fieldSpec.byApp && x.fieldSpec.required ? ".nonoptional()" : ""},`).join("\n")}
});

/** The dialog's fields: the ${inert(n.label.toLowerCase())}'s own, then each added record's under its heading. */
export const ${a.askUi}: ModelUi = {
  ${
    t.translated
      ? `get label() { return ${said(t, t.action(action))}; },
  get pluralLabel() { return this.label; },`
      : `label: ${JSON.stringify(t.action(action))},
  pluralLabel: ${JSON.stringify(t.action(action))},`
  }
  titleField: "id",
  columns: [],
  ${lazy ? "get fields() { return" : "fields:"} [
${asked.map((x) => `    ...${named(x.model).ui}.fields.filter((f) => f.name === ${JSON.stringify(x.field)}).map((f) => ({ ...f, ${x.key === x.field ? (x.model === action.on && action.set.some((v) => [v.field, dataKey(modelNamed(ir, action.on).fields.find((f) => f.name === v.field) as FieldIR)].includes(x.field)) ? "locked: undefined, " : "") : `name: ${JSON.stringify(x.key)}, `}${x.fieldSpec.byApp ? "byApp: false, " : ""}text: ${JSON.stringify(labelText(x))} }))${required.has(x.key) ? ".map((f) => ({ ...f, required: true }))" : ""},`).join("\n")}
  ]${lazy ? "; }" : ""},
  sections: ${literal(
    [...new Set(asked.filter((x) => x.key !== x.field).map((x) => x.model))].map((m) => ({
      name: m,
      title: t.translated ? new Getter(said(t, named(m).label)) : named(m).label,
      fields: asked.filter((x) => x.model === m && x.key !== x.field).map((x) => x.key),
    })),
  )},
};
${
  choices
    ? `
/** The choices of the references it asks for, loaded when its dialog opens. */
export async function ${a.askOptions}() {
  return { ${choices.entries.join(", ")} };
}
`
    : ""
}`
    : "";
  return `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
${models.map((m) => `import { ${m.ui} } from "${m.module}";\nimport { ${m.schemas.join(", ")} } from "${m.module}.schema";\n`).join("")}import type { Rule } from "#/kit/access";
import { w } from "#/kit/words";
import { getRequestHeaders } from "@tanstack/react-start/server";
${asked.length ? 'import type { ModelUi } from "#/kit/model";\n' : ""}${choices ? [...choices.imports].map(([fn, module]) => `import { ${fn} } from "${module}";\n`).join("") : ""}import { writeAllowed } from "#/kit/limit";${makesRecords(action) ? `\nimport { ${action.copy ? "once" : "once, onceRecord"} } from "#/kit/once.server";${action.copy ? "" : `\nimport { ${n.data} } from "${n.module}.server";`}` : ""}
import { currentViewer } from "#/lib/viewer.server";
${closes ? `import { ${closes.closed}, ${closes.granted} } from "${closes.module}";\n` : ""}import { ${a.run}${action.copy ? "" : `, ${a.runMany}`}${action.confirm ? `, ${a.question}` : ""} } from "./${kebab(action.name)}.server";

/** Who may run the "${action.name}" action: whoever may edit the ${inert(n.label.toLowerCase())}${action.add ? ", and may create what it adds" : ""}. */
export const ${a.access}: Rule = ${literal(actionAccess(action, auth, ir.models))};

/** Whether the "${action.name}" action fits the ${inert(n.label.toLowerCase())}: it is offered and allowed only then. */
export function ${a.fits}(${reads.length ? "row" : "_row"}: { ${reads.map((f) => `${f}?: unknown`).join("; ")}${reads.length ? " " : ""}}, ${closes || whenNamesViewer(action) ? "viewer" : "_viewer"}: { id: string${closes ? "; role: string; system?: boolean" : ""} } | null): boolean {${
    closes
      ? `
  // Closed to its owner (appointments.md §10): only a grant of the action itself goes on.\n  if ${closes.stops(a.access, "row")} return false;`
      : ""
  }
  return ${fitsCode(action, ir)};
}
${asks}
/** The viewer about to run it, counted against how often one may write (see src/kit/limit.ts). */
async function writer() {
  const viewer = await currentViewer();
  writeAllowed(viewer, getRequestHeaders());
  return viewer;
}

export const ${a.call} = createServerFn({ method: "POST" })
  .validator(${asked.length ? `z.object({ id: z.number().int(), values: ${a.asks} })` : "z.number().int()"})
  .handler(async ({ data }) => ${
    makesRecords(action)
      ? `{
    const viewer = await writer();
    const run = () => ${a.run}(viewer, ${asked.length ? "data.id, data.values" : "data"});
    // Sent again after a lost answer, what it made is not made twice (kit/once.server.ts).
    return ${action.copy ? `once(viewer, ${JSON.stringify(action.name)}, data, run)` : `onceRecord(viewer, ${JSON.stringify(action.name)}, data, run, (id) => ${n.data}.get(viewer, id))`};
  }`
      : `${a.run}(await writer(), ${asked.length ? "data.id, data.values" : "data"})`
  });
${
  action.confirm
    ? `
/** What the "${action.name}" action asks before it runs, from the ${inert(n.label.toLowerCase())} as it is now. */
export const ${a.questionFn} = createServerFn({ method: "POST" })
  .validator(z.number().int())
  .handler(async ({ data }) => ${a.question}(await currentViewer(), data));
`
    : ""
}${
  action.copy
    ? ""
    : `
/** The "${action.name}" action on the chosen ${inert(n.pluralLabel.toLowerCase())} (at most 1,000 at once). */
export const ${a.many} = createServerFn({ method: "POST" })
  .validator(z.object({ ids: z.array(z.number().int()).max(1000)${asked.length ? `, values: ${a.asks}` : ""} }))
  .handler(async ({ data }) => ${
    makesRecords(action)
      ? `{
    const viewer = await writer();
    return once(viewer, ${JSON.stringify(`${action.name} on many`)}, data, () => ${a.runMany}(viewer, data.ids${asked.length ? ", data.values" : ""}));
  }`
      : `${a.runMany}(await writer(), data.ids${asked.length ? ", data.values" : ""})`
  });
`
}`;
}

/**
 * What a standard action does, on the server: loads the record through the model's data
 * functions (so access and the public condition apply), checks the condition, works out the new
 * values on the record as it was (the asked ones as given) and saves them: with the edit's
 * update, or, when it adds related records, in one transaction with their inserts.
 */
const OWNER_ASKED = `
/** Refuses an owner asked for whom the new record would not get, instead of making it someone else's without a word. */
function ownerAsked(asked: string | null | undefined, gets: string | null, label: string) {
  if (asked != null && asked !== gets) throw new AccessDenied(true, \`\${label}: \${w.notAllowed}\`);
}
`;

/** The line that refuses an owner a new record is asked to have and would not get (ownerNamed), or nothing. */
function ownerCheck(
  signedIn: boolean,
  model: ModelIR,
  t: Texts,
  given: StandardActionIR["set"],
  values: string,
  from?: string,
): string {
  if (!signedIn || ownerNamed(model, given) !== "asked") return "";
  const field = model.fields.find((f) => f.name === model.ownedBy) as FieldIR;
  const asked = `${values}.${ownerKey(model)}`;
  const label = t.field(model, field).label ?? humanize(field.name);
  return `ownerAsked(${addressOwned(model) ? `${asked}?.trim().toLowerCase() || null` : asked}, ${ownerExpr(model, names(model, t), values, from)}, ${JSON.stringify(label)});`;
}

const UNCHANGED = `
/**
 * Refuses the write when the record is no longer as stored when the action read it: its check
 * and its plan were worked out on that, and another change meanwhile could make either wrong.
 */
function unchanged(now: Record<string, unknown>, seen: Record<string, unknown> | undefined) {
  // Its time of change as well as its values: one changed and changed back is still refused.
  if (!seen || at(now) !== at(seen) || changedFields(now, seen, Object.keys(now)).length > 0)
    throw new BadInput(w.changedSinceShown);
}
const at = (row: Record<string, unknown>) => (row.updatedAt instanceof Date ? row.updatedAt.getTime() : undefined);
`;

/** What a timer tells, called last in the action's transaction: queued with the change, or neither. */
const TELL_PARAM = ", tell?: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => void";

export function standardActionServer(
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
): string {
  const a = actionNames(action);
  const model = modelNamed(ir, action.on);
  const n = names(model, t);
  const { given: worked, mayMiss, imports } = formulaCompiler(model, ir);
  // A value as code: a literal or a formula on the record ("row"), or what was asked.
  const valueCode = (target: ModelIR, v: StandardActionIR["set"][number], key: string) => {
    const field = target.fields.find((f) => f.name === v.field) as FieldIR;
    if ("asked" in v) {
      const stored = dataKey(field);
      const name = JSON.stringify(key === v.field ? stored : `${target.name}.${stored}`);
      if (!timed(action, ir)) return `${stored}: asked[${name}],`;
      // Nobody asked: as if the action did not name it, so no key at all (an empty one would hide a
      // default from the rules). A copy carries over what copies do.
      return action.copy && !field.byApp && copied(model).includes(stored)
        ? `${stored}: asked ? asked[${name}] : row.${stored},`
        : `...(asked && { ${stored}: asked[${name}] }),`;
    }
    // ME(): the signed-in person who pressed the button (an action is never a visitor's).
    if ("me" in v) return `${field.name}Id: personOf(viewer),`;
    if (!("formula" in v))
      return `${field.name}: ${storedLiteral(field, v.value, ir.app.timezone)},`;
    const value = worked(field, v.formula, "row");
    if (!mayMiss(field, v.formula)) return `${field.name}: ${value},`;
    return `${field.name}: filled(${value}, ${JSON.stringify(t.field(target, field).label ?? humanize(field.name))}),`;
  };
  if (action.copy)
    return withQuestion(
      copyActionServer(action, ir, auth, t, valueCode, imports),
      action,
      ir,
      auth,
      t,
    );
  // The app assigns sequence numbers. An ignored assignment must not count as a
  // write in the plan, the audit entry or the exceptions to field locks.
  const assignments = action.set.filter(
    (v) => !model.fields.some((f) => f.name === v.field && f.sequence),
  );
  const values = [
    ...assignments.map((v) => valueCode(model, v, v.field)),
    // What the change makes required, as the person gave it in the dialog (record-rules.md §3).
    ...(action.asksRequired ?? []).map((name) =>
      valueCode(model, { field: name, asked: true }, name),
    ),
  ];
  const adds = (action.add ?? []).map((add) => {
    const target = modelNamed(ir, add.model);
    return {
      add,
      target,
      tn: names(target, t),
      values: add.values.map((v) => valueCode(target, v, `${add.model}.${v.field}`)),
    };
  });
  const all = [...values, ...adds.flatMap((x) => x.values)];
  const usesF = all.some((v) => v.includes("F."));
  const usesFilled = all.some((v) => v.includes(": filled("));
  const asked = askedFields(action).length > 0;
  const askedParam = asked ? `, asked: z.output<typeof ${a.asks}>` : "";
  const askedOrNobody = `${askedParam}${asked && timed(action, ir) ? " | null" : ""}`;
  const askedArg = asked ? ", asked" : "";
  const label = inert(n.label.toLowerCase());
  const title = titleField(model);
  // The writes of one record's plan, inside a transaction ("tx"), each with its audit line,
  // returning what was written.
  const given = JSON.stringify(assignments.filter((v) => !("asked" in v)).map((v) => v.field));
  const allSet = JSON.stringify([
    ...assignments.map((v) => v.field),
    ...(action.asksRequired ?? []),
  ]);
  const setFields = timed(action, ir) && given !== allSet ? `asked ? ${allSet} : ${given}` : allSet;
  // Who is told (outgoing mail, integrations.md §4.1b), in the same transaction.
  const tell = (m: string, what: string, record: string, before = "") =>
    toldAbout(ir, m)
      ? `\n      outgoing(tx, viewer, ${JSON.stringify(m)}, ${what}, ${record}${before && `, ${before}`});`
      : "";
  // The columns the action may change although locked: the fields its set names, given a value
  // or asked for (docs/design/actions.md, Access); never a field its change makes required. Its
  // when and access still decide who runs it on which record; nothing else in the request is freed.
  const frees = assignments
    .map((v) => v.field)
    .map((name) => dataKey(model.fields.find((f) => f.name === name) as FieldIR));
  // A record an action adds gets its numbers counting up as a create does (orders.md §4).
  const numbered = (
    m: ModelIR,
    table: string,
    values: string,
    source: string | undefined,
    given: StandardActionIR["set"],
  ) =>
    sequenceEntries(m, auth, table, ownerExpr(m, names(m, t), values, source, given))
      .map((e) => `, ${e}`)
      .join("");
  // A record added beside the action's own takes that record's address as its owner, never the viewer's.
  const from = (p: string) => (addressOwned(model) ? `${p}.source` : undefined);
  const sequenced = adds
    .map(({ add, target, tn }, i) =>
      numbered(target, tn.table, `p.added${i}`, from("p"), add.values),
    )
    .join("");
  const orm = [
    ...new Set([
      "eq",
      ...sequenceDrizzle(
        adds.map((x) => x.target),
        auth,
      ),
    ]),
  ].sort();
  // The record as it was, its change checked as update() checks one (A 153), the action's own
  // set freeing what it may change although locked; access is the action's, checked before.
  // Whose the record is after the change: the model's own rule, as its update applies it (T819):
  // ownership never passes to a runner who may not choose it, in bulk or with adds too.
  const owned = ownerRuled(model, hasSignIn(auth));
  // How it names whose record it is, if it does: what the spec writes holds, what is asked is
  // refused where the rule would drop it (ownerNamed).
  const named = owned ? ownerNamed(model, assignments, action.asksRequired) : undefined;
  const whose = named ? `, ${JSON.stringify(named)}` : "";
  // Closed to its owner (appointments.md §10): only a grant of the action itself goes on.
  const closes = closing(model, ir, auth);
  // A place its owner keeps (booking.md §7): that grant, or write on the model.
  const granted = closes
    ? `${closes.granted}(${a.access}, viewer)`
    : keepsPlace(model, auth) && byRole(a.access);
  const people = askedPeople(action, ir, auth, t);
  // An action that only adds, or whose asked values were all left out, changes no field of its own;
  // an update of nothing is an error, so the time of change is set in any case.
  const sets = assignments.some((v) => !("asked" in v));
  const ownerChecks = (p: string) =>
    adds
      .map(({ add, target }, i) =>
        ownerCheck(hasSignIn(auth), target, t, add.values, `${p}.added${i}`, from(p)),
      )
      .filter(Boolean)
      .map((line) => `\n      ${line}`)
      .join("");
  const writes = (p: string, last = "") => `{
      const before = tx.select().from(${n.table}).where(eq(${n.table}.id, ${p}.id)).get();
      if (!before) throw new AccessDenied(viewer !== null);
      unchanged(before, ${p}.seen);
      const checked = ${sets ? "" : "{ updatedAt: new Date(), ..."}${n.data}.checkUpdate(tx, viewer, ${p}.id, ${owned ? `${n.data}.ownedAfter(viewer, ${p}.values, before${whose})` : `${p}.values`}, before${checksLoaded(model) ? `, ${p}.loaded` : ""}${hasLocks(model, ir) ? `, ${JSON.stringify(action.name)}, ${JSON.stringify(frees)}` : ""}${granted ? `, ${granted}${closes ? "" : ` || ${byRole(`${n.access}.write`)}`}` : ""})${sets ? "" : " }"};
      const changed = tx.update(${n.table}).set(checked).where(eq(${n.table}.id, ${p}.id)).returning().get();
      audit(tx, viewer, { action: ${JSON.stringify(action.name)}, model: ${JSON.stringify(model.name)}, record: changed.id, fields: ${setFields} });${tell(model.name, JSON.stringify(action.name), "changed", "before")}${ownerChecks(p)}
      const inserted = [
${adds.map(({ add, target, tn }, i) => `        tx.insert(${tn.table}).values({ ...${tn.data}.checkCreate(tx, viewer, ${withOwner(hasSignIn(auth), target, tn, `${p}.added${i}`, from(p), add.values)}${opening(ir, target, dataKeyOf(adds[i]?.add.reference ?? ""), isOrderLine(ir, target))})${ownerInsert(hasSignIn(auth), target, tn, `${p}.added${i}`, from(p), add.values)}${numbered(target, tn.table, `${p}.added${i}`, from(p), add.values)} }).returning().get(),`).join("\n")}
      ] as const;
${adds.map(({ target }, i) => `      audit(tx, viewer, { action: "created", model: ${JSON.stringify(target.name)}, record: inserted[${i}].id, details: { by: ${JSON.stringify(action.name)} } });${tell(target.name, '"created"', `inserted[${i}]`)}`).join("\n")}
${last}      return { changed, inserted };
    }`;
  const update = (
    name: "update" | "updateNow",
  ) => `${n.data}.${name}(viewer, id, one.values, ${JSON.stringify(action.name)}, ${JSON.stringify(frees)}, (tx) => {
    guard?.(tx);
    const now = tx.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
    if (now) unchanged(now, seen);
  }${granted || named ? ", undefined" : ""}${granted ? `, ${granted}` : ""}${whose});`;
  const hooks = (w: string) =>
    `  await afterChange("afterUpdate", ${JSON.stringify(model.name)}, ${w}.changed, viewer);
${adds.map(({ target }, i) => `  await afterChange("afterCreate", ${JSON.stringify(target.name)}, ${w}.inserted[${i}], viewer);`).join("\n")}`;
  return withQuestion(
    `${HEADER}import { ${orm.join(", ")} } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { AccessDenied, addressOf, addressOwner, allows, check${closes && actionCloses(action, model) ? ", Conflict" : ""}, personOf, type Viewer } from "#/kit/access";
import { audit, changedFields } from "#/kit/audit.server";
import { BadInput${usesFilled ? ", filled" : ""} } from "#/kit/refusal";
import { w } from "#/kit/words";
${sequenced ? 'import { nextInSequence } from "#/kit/sequence.server";\n' : ""}${[model.name, ...adds.map((x) => x.target.name)].some((m) => toldAbout(ir, m)) ? `${OUTGOING_IMPORT}\n` : ""}${usesF ? 'import { F } from "#/kit/formula";\n' : ""}${momentImports([...values, ...adds.flatMap((x) => x.values)].join("\n"))}${[...imports].map((m) => `import { ${formulasName(m)} } from "#/generated/${kebab(m.name)}.formulas";\n`).join("")}import { afterChange } from "#/generated/hooks";
import { ${n.settable} } from "${n.module}.schema";
import { ${granted && !closes ? `${n.access}, ` : ""}${n.data} } from "${n.module}.server";
${closes ? `import { ${[...(actionCloses(action, model) ? [closes.closed] : []), closes.granted].join(", ")} } from "${closes.module}";\n` : ""}${[...new Map(adds.map(({ target, tn }) => [target.name, tn])).values()].map((tn) => `import { ${tn.settable} } from "${tn.module}.schema";\n${tn.data === n.data ? `import { ${tn.access} } from "${tn.module}.server";` : `import { ${tn.access}, ${tn.data} } from "${tn.module}.server";`}\n`).join("")}import { ${a.access}, ${a.fits}${asked ? `, type ${a.asks}` : ""} } from "./${kebab(action.name)}";
${asked ? 'import type { z } from "zod";\n' : ""}
type Row = NonNullable<Awaited<ReturnType<typeof ${n.data}.get>>>;
${UNCHANGED}${ownerChecks("p") ? OWNER_ASKED : ""}
/** The ${label}'s new values (only the fields the action sets${asked ? " and asks for" : ""})${adds.length ? " and the records it adds" : ""}, worked out on it as it was. */
function plan(${all.some((v) => v.includes("viewer")) ? "viewer" : "_viewer"}: Viewer | null, row: Row${askedOrNobody}) {
  return {
    id: row.id,${checksLoaded(model) ? "\n    // As the page loads it, its formulas worked out: what a rule on a computed field reads.\n    loaded: row as Record<string, unknown>," : ""}${adds.length && addressOwned(model) ? `\n    // Whose the records it adds are: this record's address (support-portal-path.md §2).\n    source: row.${model.ownedBy},` : ""}
    values: ${n.settable}.partial().parse({
${values.map((v) => `      ${v}`).join("\n")}
    }),
${adds
  .map(
    (
      { add },
      i,
    ) => `    added${i}: ${adds[i]?.tn.settable}${addressOwned(adds[i]?.target as ModelIR) ? `.partial({ ${adds[i]?.target.ownedBy}: true })` : ""}.parse({
      ${dataKeyOf(add.reference)}: row.id,
${adds[i]?.values.map((v) => `      ${v}`).join("\n")}
    }),`,
  )
  .join("\n")}
  };
}

/** Runs the "${action.name}" action on the ${label} as the viewer${asked ? ", with what was asked" : ""}. */
export async function ${a.run}(viewer: Viewer | null, id: number${askedOrNobody}, guard?: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => void${tellsAfter(action, ir) ? TELL_PARAM : ""}) {
  // The record as stored before it is read: a change from here to the write refuses the action.
  const seen = db.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
  const row = await ${n.data}.get(viewer, id);
  if (!row) throw new AccessDenied(viewer !== null);
  check(${a.access}, viewer${ownerArg(hasSignIn(auth), model, n)});
${closes && actionCloses(action, model) ? `  if ${closes.stops(a.access, "row")} throw new Conflict("change-closed");\n` : ""}  if (!${a.fits}(row, viewer)) throw new Error("This cannot be done now.");
${adds.map(({ tn }) => `  check(${tn.access}.create, viewer);\n`).join("")}${people.map((line) => `  ${line}\n`).join("")}  const one = { ...plan(viewer, row${askedArg}), seen };
${
  adds.length
    ? `  // One transaction: the change and the records it adds, or nothing.
  const written = db.transaction((tx) => {
    guard?.(tx);
    ${writes("one", tellsAfter(action, ir) ? "      tell?.(tx);\n" : "")
      .slice(1, -1)
      .trim()}
  });
${hooks("written")}
  return written.changed;`
    : tellsAfter(action, ir)
      ? `  // One transaction: the change and what a timer tells of it, or nothing.
  const written = db.transaction((tx) => {
    const made = ${update("updateNow").replace(/^ {2}/gm, "    ")}
    tell?.(tx);
    return made;
  });
  await written.after();
  return written.row;`
      : `  return ${update("update")}`
}
}

/**
 * Runs the "${action.name}" action on each chosen ${label} it fits and the viewer may run it on
 * (docs/design/actions.md §9); the others are skipped. All or none: one that is refused stops
 * them all, and is named.
 */
export async function ${a.runMany}(viewer: Viewer | null, ids: number[]${askedParam}) {
${adds.map(({ tn }) => `  check(${tn.access}.create, viewer);\n`).join("")}  const plans: (ReturnType<typeof plan> & { seen: typeof ${n.table}.$inferSelect | undefined })[] = [];
  // An id given twice is one record, run once.
  const unique = [...new Set(ids)];
  for (const id of unique) {
    const seen = db.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
    const row = await ${n.data}.get(viewer, id);
    if (!row || !allows(${a.access}, viewer${ownerArg(hasSignIn(auth), model, n)}) || !${a.fits}(row, viewer)) continue;
    try {
${people.map((line) => `      ${line}\n`).join("")}      plans.push({ ...plan(viewer, row${askedArg}), seen });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(\`${templateText(n.label)} "\${String(row.${title} ?? row.id)}": \${why}\`);
    }
  }
  const written = db.transaction((tx) => plans.map((p) => ${writes("p")}));
  for (const w of written) {
${hooks("w").replace(/^ {2}/gm, "    ")}
  }
  return { changed: plans.length, skipped: unique.length - plans.length };
}
`,
    action,
    ir,
    auth,
    t,
  );
}

/**
 * A standard action that asks before it runs (docs/design/record-documents.md §6): the server
 * module gains its question, the values the content file's text names (the title without one),
 * read as the viewer reads them and written out as the record's page writes them; or that a
 * mail it sends to an address on the record would reach nobody. Where it would tell a person and
 * the record names none, it asks all the same and says so: who runs it can seldom name one.
 */
function withQuestion(
  module: string,
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
): string {
  if (!action.confirm) return module;
  const a = actionNames(action);
  const model = modelNamed(ir, action.on);
  const n = names(model, t);
  const text = t.actionConfirm(action);
  const paths = [...new Set(text ? placeholdersOf(text) : ["title"])];
  const refs = new Map<string, { field: FieldIR; other: ModelIR }>();
  const uis = new Map<string, string>();
  // A reference's record, read as the viewer reads it, in a local of the generator's own naming.
  const local = (field: FieldIR) => `${field.name}Record`;
  const entries = paths.flatMap((path) => {
    if (path === "title") return [`"title": ${shownRowTitle(model, "row")},`];
    const [first, second] = path.split(".");
    const field = model.fields.find((f) => f.name === first);
    if (!field) return [];
    if (second === undefined) {
      uis.set(n.module, n.ui);
      return [`${JSON.stringify(path)}: shown(${n.ui}, ${JSON.stringify(dataKey(field))}, row),`];
    }
    if (field.type.kind !== "relation") return [];
    const other = modelNamed(ir, field.type.model);
    const target = other.fields.find((f) => f.name === second);
    if (!target) return [];
    refs.set(field.name, { field, other });
    const on = names(other, t);
    uis.set(on.module, on.ui);
    return [
      `${JSON.stringify(path)}: shown(${on.ui}, ${JSON.stringify(dataKey(target))}, ${local(field)}),`,
    ];
  });
  // "Would reach nobody" is said only when every mail this action fires is known to: each goes
  // to an address on the record or one reference away, with no where, and each of those is empty
  // as the viewer reads the record (no reference, or a referenced record they may read without
  // the address; one they may not read says nothing either way). Anything else is not known, and
  // the question is asked as usual.
  const mails = ir.outgoing.filter(
    (o) => "action" in o.when && o.when.action === action.name && o.when.model === model.name,
  );
  const empty = mails.map((o) => {
    if (o.where || o.recipient?.kind !== "field") return undefined;
    const [first, second, more] = o.recipient.path;
    const field = model.fields.find((f) => f.name === first);
    if (!field || more !== undefined) return undefined;
    if (second === undefined) return `!row.${dataKey(field)}`;
    if (field.type.kind !== "relation") return undefined;
    const other = modelNamed(ir, field.type.model);
    const target = other.fields.find((f) => f.name === second);
    if (!target) return undefined;
    return {
      field,
      other,
      test: `(row.${dataKey(field)} == null || (${local(field)} !== null && !${local(field)}.${dataKey(target)}))`,
    };
  });
  const toPerson = mails.some((o) => o.recipient?.kind === "field" && o.recipient.via === "user");
  const sure = empty.filter((e) => e !== undefined);
  const tests =
    sure.length > 0 && sure.length === mails.length
      ? sure.map((e) => {
          if (typeof e === "string") return e;
          refs.set(e.field.name, { field: e.field, other: e.other });
          return e.test;
        })
      : [];
  // A name the module imports already (the record's own, or a model the action adds to or
  // copies) is not imported twice.
  const imported = (name: string) =>
    new RegExp(`^import \\{[^}]*\\b${name}\\b[^}]*\\} from`, "m").test(module);
  const datas = [...refs.values()]
    .map(({ other }) => names(other, t))
    .filter((on) => on.data !== n.data && !imported(on.data));
  const formats = [
    ...(uis.size ? ["formatValue"] : []),
    ...(paths.includes("title") && !composedName(model) && longTitle(model) ? ["titleOf"] : []),
  ];
  const imports = `${uis.size ? 'import { app } from "#/generated/app";\nimport type { RecordFieldUi } from "#/kit/model";\n' : ""}${formats.length ? `import { ${formats.join(", ")} } from "#/kit/format";\n` : ""}
${[...uis].map(([module, ui]) => `import { ${ui} } from "${module}";\n`).join("")}${[...new Map(datas.map((on) => [on.data, on])).values()].map((on) => `import { ${on.data} } from "${on.module}.server";\n`).join("")}`;
  const shown = uis.size
    ? `
/** A value as the record's page writes it; empty when there is none, or the record cannot be read. */
function shown(ui: { fields: RecordFieldUi<never>[] }, name: string, row: unknown): string {
  const field = ui.fields.find((f) => f.name === name);
  if (!field || !row) return "";
  const value = field.get(row as never);
  return value === null || value === undefined || value === "" ? "" : formatValue(field, value, app);
}
`
    : "";
  const body = `${shown}
/**
 * What the "${action.name}" action asks before it runs (record-documents.md §6), on the
 * ${inert(n.label.toLowerCase())} as the viewer may read it now${tests.length ? (toPerson ? ", and whether the record names nobody to tell" : "; or that the mail it sends would reach nobody") : ""}.
 */
export async function ${a.question}(
  viewer: Viewer | null,
  id: number,
): Promise<${tests.length && toPerson ? "{ values: Record<string, string>; toldNobody: boolean }" : "{ values: Record<string, string> } | { noRecipient: true }"}> {
  const row = await ${n.data}.get(viewer, id);
  if (!row) throw new AccessDenied(viewer !== null);
  check(${a.access}, viewer${ownerArg(hasSignIn(auth), model, n)});
  if (!${a.fits}(row, viewer)) throw new Error("This cannot be done now.");
${[...refs.values()].map(({ field, other }) => `  const ${local(field)} = row.${dataKey(field)} == null ? null : await ${names(other, t).data}.get(viewer, row.${dataKey(field)});\n`).join("")}${
  tests.length && !toPerson ? `  if (${tests.join(" && ")}) return { noRecipient: true };\n` : ""
}  return {
    values: {
${entries.map((e) => `      ${e}`).join("\n")}
    },${tests.length && toPerson ? `\n    toldNobody: ${tests.join(" && ")},` : ""}
  };
}
`;
  const at =
    module.indexOf("\ntype Row") >= 0 ? module.indexOf("\ntype Row") : module.indexOf("\n/**");
  return `${module.slice(0, at)}${imports}${module.slice(at)}${body}`;
}

/** A reference's key in a record, e.g. incidentId. */
const dataKeyOf = (reference: string) => `${reference}Id`;

/** The keys of what a copy carries over (§8): every field but those core says it starts without. */
function copied(model: ModelIR, except: string[] = []): string[] {
  return model.fields
    .filter((f) => !notCopied(f) && !except.includes(f.name))
    .map((f) => (f.type.kind === "relation" ? `${f.name}Id` : f.name));
}

/**
 * A copy (§8): the record's stored fields with what the action says differs, and the records of
 * the lists it names pointing at the new record, created in one transaction and owned by whoever
 * pressed the button. Returns the new record's id, whose page the person lands on.
 */
function copyActionServer(
  action: StandardActionIR,
  ir: SpecIR,
  auth: AuthIR,
  t: Texts,
  valueCode: (target: ModelIR, v: StandardActionIR["set"][number], key: string) => string,
  imports: Set<ModelIR>,
): string {
  const a = actionNames(action);
  const model = modelNamed(ir, action.on);
  const n = names(model, t);
  const values = (action.copy ?? []).map((v) => valueCode(model, v, v.field));
  const named = (action.copy ?? []).map((v) => v.field);
  // What the app fills starts afresh in a copy, unless the action names it: the form's schema
  // leaves it out, so a copy that names one is checked with the settable schema.
  const appFills = model.fields.filter((f) => f.byApp && !f.sequence).map((f) => f.name);
  const setsApp = appFills.some((f) => named.includes(f));
  const checks = setsApp ? n.settable : n.schema;
  const carried = copied(model, [...named, ...(setsApp ? appFills : [])]);
  const lists = (action.with ?? []).map((name) => {
    const field = model.fields.find((f) => f.name === name) as FieldIR;
    const listed = modelNamed(ir, (field.type as { model: string }).model);
    const back = listed.fields.find(
      (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name,
    ) as FieldIR;
    return { name, listed, back, ln: names(listed, t) };
  });
  const asked = askedFields(action).length > 0;
  const usesF = values.some((v) => v.includes("F."));
  const usesFilled = values.some((v) => v.includes(": filled("));
  const pick = (from: string, keys: string[]) => keys.map((k) => `${k}: ${from}.${k}`).join(", ");
  // The copy, and its lists' copies, get their own numbers counting up (orders.md §4).
  const numbered = (
    m: ModelIR,
    table: string,
    values: string,
    source?: string,
    given?: StandardActionIR["set"],
  ) =>
    sequenceEntries(m, auth, table, ownerExpr(m, names(m, t), values, source, given))
      .map((e) => `, ${e}`)
      .join("");
  // Whose the copy is, where the copy's own values say so.
  const given = action.copy ?? [];
  const source = addressFrom(model, "row");
  const ownerLine = ownerCheck(hasSignIn(auth), model, t, given, "values", source);
  const sequenced = [
    numbered(model, n.table, "values", source, given),
    ...lists.map((l) => numbered(l.listed, l.ln.table, "item", addressFrom(l.listed, "item"))),
  ].join("");
  const orm = [
    ...new Set(["eq", ...sequenceDrizzle([model, ...lists.map((l) => l.listed)], auth)]),
  ].sort();
  return `${HEADER}import { ${orm.join(", ")} } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { AccessDenied, check, personOf, type Viewer } from "#/kit/access";
import { audit, changedFields } from "#/kit/audit.server";
import { BadInput${usesFilled ? ", filled" : ""} } from "#/kit/refusal";
import { w } from "#/kit/words";
${sequenced ? 'import { nextInSequence } from "#/kit/sequence.server";\n' : ""}${[model.name, ...lists.map((l) => l.listed.name)].some((m) => toldAbout(ir, m)) ? `${OUTGOING_IMPORT}\n` : ""}${usesF ? 'import { F } from "#/kit/formula";\n' : ""}${momentImports(values.join("\n"))}${[...imports].map((m) => `import { ${formulasName(m)} } from "#/generated/${kebab(m.name)}.formulas";\n`).join("")}import { afterChange } from "#/generated/hooks";
import { ${checks} } from "${n.module}.schema";
import { ${n.data} } from "${n.module}.server";
${lists.map((l) => `import { ${l.ln.schema} } from "${l.ln.module}.schema";\n${l.ln.data === n.data ? "" : `import { ${l.ln.data} } from "${l.ln.module}.server";\n`}`).join("")}import { ${a.access}, ${a.fits}${asked ? `, type ${a.asks}` : ""} } from "./${kebab(action.name)}";
${asked ? 'import type { z } from "zod";\n' : ""}
${UNCHANGED}${ownerLine ? OWNER_ASKED : ""}
/** Makes a copy of the ${inert(n.label.toLowerCase())} as the viewer${asked ? ", with what was asked" : ""}; returns the copy's id. */
export async function ${a.run}(viewer: Viewer | null, id: number${asked ? `, asked: z.output<typeof ${a.asks}>${timed(action, ir) ? " | null" : ""}` : ""}, guard?: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => void${tellsAfter(action, ir) ? TELL_PARAM : ""}): Promise<number> {
  // The record as stored before it is read: a change from here to the write refuses the copy.
  const seen = db.select().from(${n.table}).where(eq(${n.table}.id, id)).get();${lists
    .map(
      (l) => `
  const seen${l.name} = db.select().from(${l.ln.table}).where(eq(${l.ln.table}.${l.back.name}Id, id)).all();`,
    )
    .join("")}
  const row = await ${n.data}.get(viewer, id);
  if (!row) throw new AccessDenied(viewer !== null);
  check(${a.access}, viewer);
  if (!${a.fits}(row, viewer)) throw new Error("This cannot be done now.");
${askedPeople(action, ir, auth, t)
  .map((line) => `  ${line}\n`)
  .join("")}  // Its stored fields, then what the copy says differs (worked out on the original).
  const values = ${checks}.parse({
    ${carried.length ? `${pick("row", carried)},` : ""}
${values.map((v) => `    ${v}`).join("\n")}
  });
${lists
  .map(
    (l) => `  const ${l.name} = row.${l.name}.map((item) =>
    ${l.ln.schema}.parse({ ${pick("item", copied(l.listed, [l.back.name]))}, ${l.back.name}Id: 0 }),
  );`,
  )
  .join("\n")}
  // One transaction: the copy and its lists' records, or nothing.
  const { created${lists.map((l) => `, ${l.name}Copies`).join("")} } = db.transaction((tx) => {
    guard?.(tx);
    const now = tx.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
    if (!now) throw new AccessDenied(viewer !== null);
    unchanged(now, seen);${lists
      .map(
        (l) => `
    // Each record of its ${inert(l.name)} copied as read: still there, still on this record, unchanged since.
    for (const item of row.${l.name}) {
      const was = seen${l.name}.find((r) => r.id === item.id);
      const still = tx.select().from(${l.ln.table}).where(eq(${l.ln.table}.id, item.id)).get();
      if (!was || !still || still.${l.back.name}Id !== id) unchanged({}, undefined);
      else unchanged(still, was);
    }`,
      )
      .join("")}
    // A copy is checked as a new record is (A 153): its rules, capacity and time.
${ownerLine ? `    ${ownerLine}\n` : ""}    const created = tx.insert(${n.table}).values({ ...${n.data}.checkCreate(tx, viewer, ${withOwner(hasSignIn(auth), model, n, "values", source, given)})${ownerInsert(hasSignIn(auth), model, n, "values", source, given)}${numbered(model, n.table, "values", source, given)} }).returning().get();
    audit(tx, viewer, { action: "copied", model: ${JSON.stringify(model.name)}, record: created.id, details: { from: row.id, by: ${JSON.stringify(action.name)} } });${toldAbout(ir, model.name) ? `\n    outgoing(tx, viewer, ${JSON.stringify(model.name)}, "created", created);\n    outgoing(tx, viewer, ${JSON.stringify(model.name)}, ${JSON.stringify(action.name)}, created);` : ""}
${lists
  .map(
    (l) => `    const ${l.name}Copies = ${l.name}.map((item) => {
      const copy = tx.insert(${l.ln.table}).values({ ...${l.ln.data}.checkCreate(tx, viewer, { ...${withOwner(hasSignIn(auth), l.listed, l.ln, "item", addressFrom(l.listed, "item"))}, ${l.back.name}Id: created.id }${opening(ir, l.listed, `${l.back.name}Id`, isOrderLine(ir, l.listed))})${ownerInsert(hasSignIn(auth), l.listed, l.ln, "item", addressFrom(l.listed, "item"))}${numbered(l.listed, l.ln.table, "item", addressFrom(l.listed, "item"))} }).returning().get();
      audit(tx, viewer, { action: "created", model: ${JSON.stringify(l.listed.name)}, record: copy.id, details: { by: ${JSON.stringify(action.name)} } });${toldAbout(ir, l.listed.name) ? `\n      outgoing(tx, viewer, ${JSON.stringify(l.listed.name)}, "created", copy);` : ""}
      return copy;
    });`,
  )
  .join("\n")}${tellsAfter(action, ir) ? "\n    tell?.(tx);" : ""}
    return { created${lists.map((l) => `, ${l.name}Copies`).join("")} };
  });
  await afterChange("afterCreate", ${JSON.stringify(model.name)}, created, viewer);
${lists.map((l) => `  for (const item of ${l.name}Copies) await afterChange("afterCreate", ${JSON.stringify(l.listed.name)}, item, viewer);`).join("\n")}
  return created.id;
}
`;
}
