// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).

import {
  type AuthIR,
  actionAccess,
  apiOffers,
  type CapacityIR,
  type Condition,
  defaultColumns,
  emptyUx,
  type FieldIR,
  fieldsUsed,
  type GroupEdge,
  humanize,
  isFile,
  isFiles,
  isPicture,
  isPictures,
  isSound,
  isUpload,
  kebab,
  looseReferrers,
  type ModelIR,
  modelAccess,
  modelCardText,
  type PageIR,
  type PatternOf,
  pageModel,
  reviewRoles,
  type SpecIR,
  storageOf,
  storesPictures,
  threadBindings,
  trashGroup,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { paidFor } from "./data/paid.js";
import {
  aggregatedLists,
  defaultsName,
  formulasModule,
  formulasName,
  hasFormulas,
  type ListTree,
  listedModel,
  listTree,
  mayLack,
  totalsOf,
  withFormulasName,
} from "./formulas.js";
import { hasKeys } from "./keys.js";
import {
  comesBack,
  mergesOf,
  movedByMerge,
  placedBack,
  unmergeCode,
  unmergeImports,
} from "./merge.js";
import { momentImports } from "./moments.js";
import { linesFunction, linesParts, nameColumns, nameFunction, saidFields } from "./names.js";
import {
  byRole,
  type Closing,
  cancelMembers,
  closedChange,
  closing,
  deadlineMs,
  freeTimesMember,
  keepsPlace,
  movingKeys,
  occupiesDrizzle,
  occupiesHelpers,
  occupiesImports,
  occupying,
  overlappingMember,
  placeKeys,
  timeAway,
} from "./occupies.js";
import { LINES_COLUMN, lineText, listedOrder, orderRef } from "./order-lines.js";
import { OUTGOING_IMPORT, toldAbout } from "./outgoing.js";
import { documentReads } from "./pages/document.js";
import { acceptsTextOrder, sortedAfterRead } from "./pages/reading.js";
import { payToCreate, workedAmount } from "./payments.js";
import {
  addable,
  addressOwned,
  addressOwnedForm,
  allOf,
  code,
  composedName,
  creatorOwned,
  dataKey,
  type GenContext,
  Getter,
  HEADER,
  hasFavorites,
  inert,
  inlineLists,
  isDated,
  join,
  keyOf,
  lists,
  literal,
  longTitle,
  mineCondition,
  modelNamed,
  names,
  ownCondition,
  ownerKey,
  ownerNamedBySome,
  ownerOf,
  PICK_SEARCH_FROM,
  parentRefs,
  recordPages,
  references,
  relatedTitle,
  SCHEMA_IMPORT,
  sequenceDrizzle,
  sequenceEntries,
  severalPages,
  shownFields,
  shownTitle,
  shownTitleKey,
  sqlText,
  storedFields,
  storedLiteral,
  type Texts,
  tableRef,
  templateText,
  there,
  threadLists,
  titleField,
  unsaidLists,
  userFields,
} from "./shared.js";

export { closedBy, closedModule, closesOnDelete, closingLists, opening } from "./data/closed.js";
export { clearsOf } from "./data/delete-together.js";
export { fieldUi, isMarkdown, refinement, textBounds } from "./data/fields.js";
export { checksLoaded, hasLocks, lockOf, systemKeys } from "./data/record-rules.js";
export { cancelNames, reserveNames, savedToggle, trashNames } from "./data/server-names.js";
export { trashModule } from "./data/trash-module.js";

import { closedBy, closesOnDelete, closingLists, opening } from "./data/closed.js";
// The parts load after the modules above, which load in the order they always have: the adapter's
// modules import one another, and a part loaded first would reach them in another order.
import {
  clearedForGoodList,
  clearedList,
  clearsOf,
  rootInTrashFunction,
  rootTitle,
  TRASH_CONSTANTS,
  trashRoots,
  usedByFunction,
} from "./data/delete-together.js";
import { fieldUi, isMarkdown, refinement } from "./data/fields.js";
import { firstPart, fits, namedThrough, wantedCode, withClause, wordFits } from "./data/helpers.js";
import { neededWith, needsOf } from "./data/needed.js";
import { lockOf, systemKeys, withoutSystem } from "./data/record-rules.js";
import {
  bookedName,
  cancelNames,
  reserveNames,
  savedToggle,
  timesName,
  trashNames,
} from "./data/server-names.js";
import {
  defaultOrder,
  formulaDefaultsFunction,
  missingReferenceFunction,
  usesFunction,
} from "./data/write-values.js";

// ── Models: UI description, validation and server functions ─────────────────

/**
 * A table's default columns, at most five: the title, then pictures, then required fields, then
 * the rest, each in the spec's order; long texts never (a card shows the description instead).
 */
/** The list's columns when its page names none (core's defaultColumns, as Studio shows them). */
function columnsOf(model: ModelIR, shown: FieldIR[]): FieldIR[] {
  const names = defaultColumns(model);
  return names.map((name) => shown.find((f) => f.name === name)).filter((f): f is FieldIR => !!f);
}

/** The most records a trash view shows; the oldest are removed after thirty days anyway. */
const TRASH_SHOWN = 1000;

/**
 * A model's form schema (the validation library and the table's columns), in a module of its own:
 * forms, the API and the server load it; a page that only lists or names the records does not
 * (docs/benchmarks/app-size-2026-10-07.md).
 */
export function modelSchemaModule(model: ModelIR, t: Texts, auth: AuthIR): string {
  const n = names(model, t);
  // Records visitors add, without an account (e.g. a contact form's messages).
  const visitors = modelAccess(model, auth).create.public;
  // A required owner (ownedBy) may be left out: the server makes it the viewer's own (ownerFor),
  // and a form leaves the field out for whoever cannot choose someone else. An address owner
  // too, unless visitors add these records: their form takes the address written
  // (support-portal-path.md §2), and one schema serves them and the members.
  const leftOut = (f: FieldIR) =>
    f.name === model.ownedBy &&
    f.required &&
    (model.ownerKind === "user" || (model.ownerKind === "address" && !visitors));
  const refinements = storedFields(model).flatMap((f) => {
    const r = refinement(f, visitors);
    // One key per field (T2727): an address owner's own check (z.email) is made optional, never
    // given a second key, which an object literal refuses.
    if (leftOut(f))
      return [
        `  ${dataKey(f)}: ${!r ? "(s) => s.optional()" : r.startsWith("(s) =>") ? `(s) => (${r})(s).optional()` : `${r}.optional()`},`,
      ];
    return r ? [`  ${f.name}: ${r},`] : [];
  });
  const schema = refinements.length
    ? `createInsertSchema(${n.table}, {\n${refinements.join("\n")}\n})`
    : `createInsertSchema(${n.table})`;
  // Never given: the id, the owner, the times, a number counting up (the app counts it), and
  // what the app keeps about a record itself: its trash and its payment hold (systemKeys).
  const omitted = [
    "id",
    ...(!creatorOwned(model) || !hasSignIn(auth) ? [] : ["ownerId"]),
    "createdAt",
    "updatedAt",
    ...systemKeys(model),
    ...storedFields(model)
      .filter((f) => f.sequence)
      .map(dataKey),
  ];
  // What the app fills is never taken from a form (record-rules.md §1); an action may set it, so
  // the settable schema keeps it, as optional: a form's values are settable values too.
  const byApp = storedFields(model)
    .filter((f) => f.byApp && !f.sequence)
    .map(dataKey);
  // What the server fills when it is left out (a default worked out) may be left out here too.
  const optional = [...new Set([...byApp, ...workedOut(model).map(dataKey)])];
  return `${HEADER}import { createInsertSchema } from "drizzle-zod";
import ${/\bz\.(?!output)/.test(schema) ? "{ z }" : "type { z }"} from "zod";
${SCHEMA_IMPORT}
${schema.includes("moneyText(") ? 'import { app } from "#/generated/app";\nimport { moneyText } from "#/kit/format";\n' : ""}${schema.includes("w.") ? 'import { w } from "#/kit/words";\n' : ""}
/** What a ${inert(n.label.toLowerCase())} may be given: a form's values and what the app fills (an action's set). */
export const ${n.settable} = ${schema}.omit({ ${omitted.map((k) => `${k}: true`).join(", ")} })${optional.length ? `.partial({ ${optional.map((k) => `${k}: true`).join(", ")} })` : ""};
${
  byApp.length
    ? `/** What a ${inert(n.label.toLowerCase())}'s form sends, checked: never what the app fills. */
export const ${n.schema} = ${n.settable}.omit({ ${byApp.map((k) => `${k}: true`).join(", ")} });`
    : `/** What a ${inert(n.label.toLowerCase())}'s form sends, checked. */
export const ${n.schema} = ${n.settable};`
}

export type ${n.settableValues} = z.output<typeof ${n.settable}>;
export type ${n.values} = z.output<typeof ${n.schema}>;
`;
}

// Fields, action inputs and merges can all offer a model’s records as choices.
function needsRecordOptions(ir: SpecIR, model: ModelIR): boolean {
  return (
    ir.models.some((m) => references(m).some((f) => f.type.model === model.name)) ||
    ir.actions.some((action) =>
      action.input.some(
        (field) => field.type.kind === "relation" && field.type.model === model.name,
      ),
    ) ||
    mergesOf(ir, model.name).length > 0
  );
}

export function modelModule(model: ModelIR, t: Texts, ir: SpecIR, auth: AuthIR, ux: UxIR): string {
  const n = names(model, t);
  const closes = closing(model, ir, auth);
  const keeps = keepsPlace(model, auth);
  const shown = shownFields(model);
  const formulas = hasFormulas(model);
  const titleField = shownTitleKey(ir, model.name);
  // What a card says under its title (modelCardText, as validate --explain says).
  const description = modelCardText(ir, ux, model);
  const ui = {
    model: model.name,
    ...(model.fields.some(isUpload) ? { filesPath: `/files/${kebab(model.name)}` } : {}),
    label: n.label,
    pluralLabel: n.pluralLabel,
    titleField,
    ...(description ? { descriptionField: dataKey(description) } : {}),
    ...saidFields(ir, ux, model),
    columns: columnsOf(model, shown).map(dataKey),
    fields: [
      ...shown.map((field) => ({
        ...fieldUi(model, field, t, ir, ux),
        get: code(accessor(field)),
      })),
      // A show window's two times, in the maker's words or the kit's: the form closes with them
      // (show-window.md §5, §9).
      ...(model.window
        ? [
            {
              name: "windowFrom",
              label: t.window(model).from ?? new Getter("w.from"),
              kind: "datetime",
              required: false,
              get: code("(row) => row.windowFrom"),
            },
            {
              name: "windowUntil",
              label: t.window(model).until ?? new Getter("w.onShowUntil"),
              kind: "datetime",
              required: false,
              get: code("(row) => row.windowUntil"),
            },
          ]
        : []),
    ],
    ...(model.window ? { window: true } : {}),
    ...(model.window && t.window(model).title ? { windowTitle: t.window(model).title } : {}),
  };
  // A record as the kit reads it: its columns, and the references and computed values it may
  // carry (a list's rows have them, a record's own list of related records does not).
  const extras = shown.flatMap((f) => {
    if (f.type.kind === "relation") {
      const title = shownTitleKey(ir, f.type.model);
      const user = f.type.model === USER_MODEL;
      // The title as Drizzle gives it: a user's name always, another model's title field
      // when it is required, else possibly null; a name made of parts, set by the data
      // functions (docs/design/record-names.md).
      const titleType =
        title === "$name"
          ? "string"
          : user || modelNamed(ir, f.type.model).fields.find((x) => x.name === title)?.required
            ? "string"
            : "string | null";
      return [
        `${f.name}?: { id: ${user ? "string" : "number"}${title === "id" ? "" : `; ${title}${title === "$name" ? "?" : ""}: ${titleType}`}${trashed(f) ? "; deletedAt?: Date | null" : ""} } | null`,
      ];
    }
    return f.formula ? [`${f.name}?: unknown`] : [];
  });
  if (composedName(model)) extras.push("$name?: string");
  const rowType = `typeof ${n.table}.$inferSelect${extras.length ? ` & {\n  ${extras.join(";\n  ")};\n}` : ""}`;
  function accessor(f: FieldIR): string {
    if (f.type.kind !== "relation") return `(row) => row.${f.name}`;
    const title = shownTitleKey(ir, f.type.model);
    const live = trashed(f) ? ` && !row.${f.name}.deletedAt` : "";
    if (title === "id") return `(row) => (row.${f.name}${live} ? \`#\${row.${f.name}.id}\` : null)`;
    // Someone who has given no name is said to have none yet, never shown as nobody.
    if (f.type.model === USER_MODEL)
      return `(row) => (row.${f.name} ? row.${f.name}.${title} || w.noNameYet : null)`;
    return live
      ? `(row) => (row.${f.name}${live} ? row.${f.name}.${title} : null)`
      : `(row) => row.${f.name}?.${title} ?? null`;
  }
  // A reference to a model with a trash: what it points to may be in the trash.
  function trashed(f: FieldIR) {
    return (
      f.type.kind === "relation" &&
      f.type.model !== USER_MODEL &&
      modelNamed(ir, f.type.model).trash
    );
  }
  // Time away laid over bookings is asked about before it is saved (appointments.md §4).
  const away = timeAway(model, ir);
  const asksBooked = away && away.booked.length > 0 ? away : undefined;
  const countBooked = bookedName(model);
  const uiSource = literal({
    ...(t.translated ? localized(ui) : ui),
    ...(asksBooked
      ? {
          asks: code(
            `asksBooked(${countBooked}, ${literal({ resource: asksBooked.resource, from: dataKey(asksBooked.from), until: dataKey(asksBooked.until) })})`,
          ),
        }
      : {}),
    ...(formulas
      ? { compute: code(withFormulasName(model)), defaults: code(defaultsName(model)) }
      : {}),
  });
  const referenced = needsRecordOptions(ir, model);
  // A list that this record closes, and one that this record is in and another closes (closed-lines.md §5).
  const shuts = closingLists(ir, model);
  const inList = closedBy(ir, model).length > 0;
  const offersOpen = referenced && shuts.length > 0;
  const open = inList ? " && !closedIn" : "";
  // A closed record with records in the list is not deleted either: they would go with it. Asked of
  // the server's own rule, since the viewer may not read them all.
  const stays = shuts.length ? ` && !staysWhole(${JSON.stringify(model.name)}, id)` : open;
  // Once paid, its amount and Delete are not offered to whoever is held to it (payments.md §4.8).
  const paid = paidFor(ir, model).self;
  const listType = offersOpen
    ? `z.enum(${JSON.stringify([...new Set(shuts.map((c) => `${c.child.name}.${dataKey(c.back)}`))])}).optional()`
    : "";
  const options = referenced
    ? `
/** Choices for fields that refer to a ${inert(n.label.toLowerCase())}. */
export const ${n.options} = createServerFn()${
        offersOpen
          ? `
  // For a new record in a list that its record closes: only those that are open now.
  .validator(${listType})
  .handler(async ({ data: list }) =>
    asPerson(async () => {
      const all = await ${n.data}.options(await currentViewer());
      return list ? openOnly(${JSON.stringify(model.name)}, list, all) : all;
    }),
  );`
          : `.handler(async () =>
  asPerson(async () => ${n.data}.options(await currentViewer())),
);`
      }

/** A reference field's choices, or its saved choice and a search. */
export const ${n.formOptions} = createServerFn()
  .validator(z.object({ id: z.number().int().nullish(), text: z.string().max(100).optional()${offersOpen ? `, list: ${listType}` : ""} }).optional())
  .handler(async ({ data }) => asPerson(async () => {
    const viewer = await currentViewer();
    return formChoices(data, () => ${n.data}.pickCount(viewer) >= ${PICK_SEARCH_FROM},
      (page) => ${n.data}.options(viewer, page),
      (rows) => ${offersOpen ? `data?.list ? openOnly(${JSON.stringify(model.name)}, data.list, rows) : rows` : "rows"},
      ${Boolean(composedName(model) || linesParts(ir, ux, model).length)});
  }));
`
    : "";
  // Whose record it is (ownedBy): the people to choose from, only for a role that may change
  // everyone's; anyone else makes their own (ownerFor), so the form leaves the field out.
  // The same test as optionsFor's, which calls it from the form's loader.
  const ownerField = userFields(model).find((f) => f.name === model.ownedBy);
  const people = userFields(model).some((f) => f.name !== model.ownedBy);
  // An address owner's field is left out the same way, for whoever cannot choose; where visitors
  // add these records, their form needs it, and a member's value is replaced by their own.
  const addressField = addressOwnedForm(model, auth);
  const ownerOptions = ownerField
    ? `
/** Whom a ${inert(n.label.toLowerCase())} can be given to: null for a viewer who can only make their own. */
export const ${n.ownerOptions} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return (!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role))) ? userChoices(viewer) : null;
});
`
    : addressField
      ? `
/** Whether the viewer writes whose a ${inert(n.label.toLowerCase())} is: null leaves the address out of their form, the app fills in their own (support-portal-path.md §2). */
export const ${n.ownerOptions} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return (!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role))) ? undefined : null;
});
`
      : "";
  // The people its other User fields can hold (an assignee): the same test, so nobody else gets
  // names from the server, and their form leaves the field out (T3261).
  const userOptions = people
    ? `
/** The people a ${inert(n.label.toLowerCase())}'s User fields can hold: null for a viewer who may not change everyone's. */
export const ${n.userOptions} = createServerFn().handler(async () => ${n.data}.people(await currentViewer()));
`
    : "";
  const windowOptions = model.window
    ? `
/** Whether the viewer's form offers a new ${inert(n.label.toLowerCase())}'s show window: null leaves it out (show-window.md §4). */
export const ${n.windowOptions} = createServerFn().handler(async () => (${n.data}.setsWindow(await currentViewer()) ? undefined : null));
`
    : "";
  // A capacity: the reservation block's server functions (docs/design/booking.md): a
  // record's places, and taking one in a step. Canceling is the delete above.
  const capacity = hasSignIn(auth) ? model.capacity : undefined;
  const perModel = capacity && relationTarget(model, capacity.per, ir);
  const adds = addable(model, ir, [...threadLists(model, ir, ux), ...inlineLists(model, ir, ux)]);
  // What a page is sent: the people in it by name, or by address for an administrator.
  const pageRows = (rows: string) =>
    userFields(model).length ? `${n.data}.addressed(viewer, ${rows})` : rows;
  const pageRow = (row: string) =>
    namesPeople(model, ir) ? `${n.data}.addressedOne(viewer, ${row})` : row;
  // The lists its page leaves out while they are empty, by who looks.
  const unsaid = unsaidLists(model, ir, auth);
  const saysEmpty = unsaid.length
    ? `saysEmpty: { ${unsaid
        .map(({ list, target }) => {
          const { access } = names(target, t);
          return `${list.name}: readScope(${access}.read, viewer) === "all" || allows(${access}.create, viewer)`;
        })
        .join(", ")} },`
    : "";
  // The closed lists its page says so of: those it would have a button for.
  const noted = adds.filter((a) => shuts.some((c) => c.list === a.list));
  // Rows edited in place on its page that another record can close too, each on its own.
  const inPlace = inlineLists(model, ir, ux);
  const mixed = adds.filter(
    (a) => inPlace.includes(a.list.name) && closedBy(ir, a.target).some((c) => c.list !== a.list),
  );
  const perData = perModel && names(perModel, t).data;
  const oneStep = !capacity || bookedInOneStep(model);
  const formPage = oneStep ? undefined : bookingForm(model, ir)?.page;
  // On several pages: the one this viewer may open, its address given with the places.
  const formAsked = formPage !== undefined && severalPages(model.name, ir, auth);
  const reservation =
    capacity && perModel
      ? `
/** A ${capacity.per}'s places for the reservation block: how many are left, and the viewer's own. */
export const ${reserveNames(model).places} = createServerFn()
  .validator(z.number().int())
  .handler(async ({ data: id }) => {
    const viewer = await currentViewer();
    if (!${perData}.canRead(viewer, id)) return null;
    const own = viewer ? await ${n.data}.ownFor(viewer, id) : [];
    const { taken, max, closesAt, cancelUntilAt } = ${n.data}.places(id);${formAsked ? `\n    const at = pageFor(${JSON.stringify(model.name)}, viewer);` : ""}
    return {
      left: Math.max(0, max - taken),
      max,
      // The deadlines (docs/design/booking.md §6), for the block's words; null without one.
      closesAt: closesAt?.toISOString() ?? null,
      cancelUntilAt: cancelUntilAt?.toISOString() ?? null,
      own,
      // The first of them, for an app's own copy of the block from before it had them all.
      mine: own[0]?.id,
      canBook: allows(${n.access}.create, viewer)${formAsked ? " && at !== undefined" : formPage ? ` && allows(pageAccess[${JSON.stringify(formPage.id)}], viewer)` : ""},${formAsked ? `\n      form: at && \`\${at}new?${capacity.per}=\${id}\`,` : ""}
      signedIn: viewer !== null,
    };
  });
${
  oneStep
    ? `
/** Takes a place in one step: the other fields have their defaults. */
export const ${reserveNames(model).book} = createServerFn({ method: "POST" })
  .validator(z.number().int())
  .handler(async ({ data: id }) =>${
    payToCreate(ir, model)
      ? ` {
    // A place paid for (payments.md §4.1): held, then on to the provider's page.
    const made = await ${n.data}.create(await writer(), { ${capacity.per}Id: id } as ${n.values}${ir.pages.some((p) => p.pattern.kind === "order" && p.pattern.into === model.name) ? ", undefined" : ""}, true);
    const { payFor } = await import("#/kit/payments.server");
    return { ...made, pay: made.payHeldAt ? await payFor(${JSON.stringify(payToCreate(ir, model)?.name)}, made.id) : undefined };
  });`
      : `
    ${n.data}.create(await writer(), { ${capacity.per}Id: id } as ${n.values}),
  );`
  }
`
    : ""
}`
      : "";
  return `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import type * as schema from "#/db/schema";
import { ${model.ownerKind === "address" ? "addressOwner, " : ""}allows, ${unsaid.length ? "readScope, " : ""}type Rule } from "#/kit/access";
import { w } from "#/kit/words";
${t.translated ? 'import { tx } from "#/kit/words";\n' : ""}import type { RecordUi } from "#/kit/model";
${momentImports(uiSource)}${model.fields.some(isMarkdown) ? 'import { MarkdownEditor, MarkdownText } from "#/kit/Markdown";\n' : ""}${model.occupies || asksBooked ? `import { ${[...(asksBooked ? ["asksBooked"] : []), ...(model.occupies ? ["bindSlots"] : [])].join(", ")} } from "#/kit/Slots";\n` : ""}${model.fields.some(storesPictures) ? `import { ${[...(model.fields.some(isPicture) ? ["bindPicture"] : []), ...(model.fields.some(isPictures) ? ["bindPictures"] : [])].join(", ")} } from "#/kit/PictureInput";\n` : ""}${model.fields.some((f) => isFile(f) || isFiles(f)) ? `import { ${[...(model.fields.some(isFile) ? ["bindFile"] : []), ...(model.fields.some(isFiles) ? ["bindFiles"] : [])].join(", ")} } from "#/kit/FileInput";\n` : ""}${model.fields.some(isSound) ? 'import { bindSound, Sound } from "#/kit/SoundInput";\n' : ""}${formulas ? `import { ${defaultsName(model)}, ${withFormulasName(model)} } from "./${kebab(model.name)}.formulas";\n` : ""}import { ${n.access}, ${n.data} } from "./${kebab(model.name)}.server";
${closes ? `import { ${closes.closed}, ${closes.granted} } from "./${kebab(model.name)}.closes";\n` : ""}${perModel && perModel !== model ? `import { ${perData} } from "./${kebab(perModel.name)}.server";\n` : ""}${(
  asksBooked?.booked ?? []
)
  .filter((m) => m !== model && m !== perModel)
  .map((m) => `import { ${names(m, t).data} } from "./${kebab(m.name)}.server";\n`)
  .join("")}${[...new Set([...adds, ...unsaid].map((a) => a.target))]
  .filter((m) => m !== model)
  .map((m) => `import { ${names(m, t).access} } from "./${kebab(m.name)}.server";\n`)
  .join("")}${
  shuts.length || inList || mixed.length
    ? `import { ${[...(inList ? ["closedIn as whyClosed"] : []), ...(mixed.length ? ["closedRows"] : []), ...(shuts.length ? ["listsClosed", "staysWhole"] : []), ...(offersOpen ? ["openOnly"] : [])].join(", ")} } from "./closed.server";\n`
    : ""
}${paid ? 'import { paidAndKept } from "./paid.guard.server";\n' : ""}import { writeAllowed } from "#/kit/limit";
import { ${payToCreate(ir, model) ? "once" : "onceRecord"} } from "#/kit/once.server";${formPage ? `\nimport { ${formAsked ? "pageFor" : "pageAccess"} } from "./pages";` : ""}${ownerField ? '\nimport { userChoices } from "./user-choices.server";' : ""}
import { currentViewer } from "#/lib/viewer.server";${referenced ? '\nimport { asPerson } from "#/kit/person-time.server";\nimport { formChoices } from "#/kit/search";' : ""}
import { ${n.schema}${capacity && oneStep ? `, type ${n.values}` : ""} } from "./${kebab(model.name)}.schema";

export type { ${n.settableValues}, ${n.values} } from "./${kebab(model.name)}.schema";

/** The viewer about to write, counted against how often one may (see src/kit/limit.ts). */
async function writer() {
  const viewer = await currentViewer();
  writeAllowed(viewer, getRequestHeaders());
  return viewer;
}

/** ${model.name} records as the kit reads them. */
export type ${model.name}Row = ${rowType};${
    isMessageModel(model, ir, ux) && threadBindings(model).side
      ? `

/** The roles that write on our side of a conversation of ${inert(n.pluralLabel.toLowerCase())} (support-portal-path.md §4): granted read or write on everyone's, and administrators. */
export const ${n.ours}: string[] = ${literal(oursRoles(model, auth))};`
      : ""
  }
${
  model.occupies
    ? `
/** A day's free times for the form's picker (docs/design/appointments.md §4). */
export const ${timesName(model)} = createServerFn()
  .validator(z.object({ resource: z.number().int().positive().nullable(), length: z.number().int().positive(), date: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/), first: z.boolean().optional(), record: z.number().int().positive().optional() }))
  .handler(async ({ data }) => ${n.data}.freeTimes(await currentViewer(), data));
${
  model.occupies.cancel && hasSignIn(auth)
    ? `
/** Whether the viewer may cancel their own ${inert(n.label.toLowerCase())} now (the record page's Cancel). */
export const ${cancelNames(model).state} = createServerFn()
  .validator(z.number().int())
  .handler(async ({ data: id }) => ${n.data}.cancelState(await currentViewer(), id));

/** Cancels the viewer's own ${inert(n.label.toLowerCase())}, while they may. */
export const ${cancelNames(model).cancel} = createServerFn({ method: "POST" })
  .validator(z.number().int())
  .handler(async ({ data: id }) => ${n.data}.cancelOwn(await writer(), id));
`
    : ""
}`
    : ""
}${
  asksBooked
    ? `
/** How many bookings lie in a time away: for whoever may enter one, since its form asks before it saves. */
export const ${countBooked} = createServerFn()
  .validator(z.object({ resource: z.number().int().positive(), from: z.date(), until: z.date() }))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (!allows(${n.access}.create, viewer) && !allows(${n.access}.write, viewer)) return 0;
    return ${asksBooked.booked.map((m) => `${names(m, t).data}.bookedUnder(viewer, data.resource, data.from, data.until)`).join(" + ")};
  });
`
    : ""
}
export const ${n.ui}: RecordUi<${model.name}Row> = ${uiSource};

/** Who may delete ${inert(n.pluralLabel.toLowerCase())}: a list's selection offers Delete by it (the server checks again). */
export const ${n.deleteRule}: Rule = ${literal(modelAccess(model, auth).delete)};


${
  model.window
    ? `/**
 * The records the viewer may read, for a list page; \`reading\` for a reading page's section, which
 * shows only what is on show now (show-window.md §5). It only ever takes records away.
 */
export const ${n.list} = createServerFn()
  .validator(z.object({ reading: z.boolean().optional(), visitors: z.boolean().optional() }).optional())
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    // Visitors' rows whatever else is asked: visitors alone narrows as reading with it does.
    const rows = await ${n.data}.list(viewer, data?.reading ? ${n.data}.reading(viewer, data.visitors) : data?.visitors ? ${n.data}.previewed(viewer) : undefined);
    // A public page looked at another time gets its rows as visitors do (show-window.md §6).
    return { rows: data?.visitors ? ${n.data}.asVisitors(viewer, rows) : ${pageRows("rows")}, canCreate: allows(${n.access}.create, viewer) };
  });`
    : looks(ir)
      ? `/** The records the viewer may read; \`visitors\` for a public page, previewed as visitors get it while a person looks at another time (show-window.md §6). */
export const ${n.list} = createServerFn()
  .validator(z.object({ visitors: z.boolean().optional() }).optional())
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    const rows = await ${n.data}.list(viewer, data?.visitors ? ${n.data}.previewed(viewer) : undefined);
    return { rows: data?.visitors ? ${n.data}.asVisitors(viewer, rows) : ${pageRows("rows")}, canCreate: allows(${n.access}.create, viewer) };
  });`
      : `export const ${n.list} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return { rows: ${pageRows(`await ${n.data}.list(viewer)`)}, canCreate: allows(${n.access}.create, viewer) };
});`
}

export const ${n.get} = createServerFn()
  .validator(z.number().int())
  .handler(async ({ data: id }) => {
    const viewer = await currentViewer();
    const row = await ${n.data}.get(viewer, id);${
      model.trash
        ? `
    // In the trash: its page shows it read-only, with when, by whom and Restore.
    if (!row) {
      const gone = await ${n.data}.trashed(viewer, id);
      return gone && { row: ${pageRow("gone.row")}, ${hasFavorites(model, ir, auth) ? "saved: false, " : ""}${model.review ? "review: [], " : ""}canWrite: false, canDelete: false,${saysEmpty && ` ${saysEmpty}`}${paid ? " paid: false," : ""}${noted.length ? ` listsClosed: { ${noted.map((a) => `${a.list.name}: undefined`).join(", ")} },` : ""}${mixed.length ? ` closedRows: { ${mixed.map((a) => `${a.list.name}: {}`).join(", ")} },` : ""}${inList ? " closedIn: undefined," : ""}${closes || keeps ? " closed: false," : ""}${keeps ? " closedAt: null," : ""}${adds.length ? ` canAdd: { ${adds.map((a) => `${a.list.name}: false`).join(", ")} },` : ""} trashed: { at: gone.deletedAt, by: gone.by, until: gone.until, heldBy: gone.heldBy${trashRoots(ir, model).length ? ", withTitle: gone.withTitle" : ""} } };
    }`
        : ""
    }
    if (!row) return null;${
      paid
        ? `\n    // Whether it is paid, and the viewer one who may not change its amount or delete it then (payments.md §4.8).\n    const paid = paidAndKept(viewer, ${JSON.stringify(model.name)}, id);`
        : ""
    }${
      shuts.length
        ? `\n    // The lists it closes now, each with why (closed-lines.md §5): nothing is offered there.\n    const shut = listsClosed(${JSON.stringify(model.name)}, id);`
        : ""
    }${
      inList
        ? `\n    // In a list its record has closed: its page can only be read, and says why.\n    const closedIn = whyClosed(viewer, ${JSON.stringify(model.name)}, id);`
        : ""
    }${
      model.fields.some((f) => threadLists(model, ir, ux).includes(f.name)) && hasSignIn(auth)
        ? `\n    // Opening its page reads its conversation (conversation.md §2).\n    ${n.data}.markRead(viewer, id);`
        : ""
    }${
      keeps
        ? `
    // Its place, kept from the deadline on (booking.md §7): its owner is offered no move and no Delete.
    const late = ${n.data}.closedSince(id);
    const closed = Boolean(late?.holds) && !${byRole(`${n.access}.write`)}${closes ? ` || ${closes.stops(`${n.access}.write`, "row")}` : ""};
    const deletes = allows(${n.access}.delete, viewer, ${ownerOf(model, n)});
    const canDelete = deletes && !(late && !${byRole(`${n.access}.delete`)})${closes ? ` && !${closes.stops(`${n.access}.delete`, "row")}` : ""}${stays}${paid ? " && !paid" : ""};
    const canWrite = allows(${n.access}.write, viewer, ${ownerOf(model, n)})${open};`
        : ""
    }
    return {
      row${namesPeople(model, ir) ? `: ${pageRow("row")}` : ""},${model.trash ? "\n      trashed: null," : ""}${model.review ? `\n      // Its files waiting for review, or rejected with the reason: for its owner and the reviewers.\n      review: ${n.data}.reviewNotes(viewer, id),` : ""}${
        hasFavorites(model, ir, auth)
          ? `
      saved: ${n.data}.saved(viewer).includes(id),`
          : ""
      }
      ${
        keeps
          ? `canWrite,
      canDelete,
      closed,
      // Since when, for the page to say it to whoever may not give the place up themselves.
      closedAt: late && !canDelete && (deletes || (closed && canWrite)) ? late.at.toISOString() : null,`
          : `canWrite: allows(${n.access}.write, viewer${hasSignIn(auth) ? `, ${ownerOf(model, n)}` : ""})${open},
      canDelete: allows(${n.access}.delete, viewer${hasSignIn(auth) ? `, ${ownerOf(model, n)}` : ""})${closes ? ` && !${closes.stops(`${n.access}.delete`, "row")}` : ""}${stays}${paid ? " && !paid" : ""},`
      }${
        noted.length
          ? `\n      // Said to whoever could add there were it open.\n      listsClosed: { ${noted.map((a) => `${a.list.name}: allows(${names(a.target, t).access}.create, viewer) ? shut.${a.list.name} : undefined`).join(", ")} },`
          : ""
      }${
        mixed.length
          ? `\n      // Rows of a list that is open here and closed by another record of theirs: only those can only be read.\n      closedRows: { ${mixed.map((a) => `${a.list.name}: closedRows(viewer, ${JSON.stringify(a.target.name)}, row.${a.list.name}.map((r) => r.id))`).join(", ")} },`
          : ""
      }${
        inList
          ? `\n      // Said to whoever could change it were it open.\n      closedIn: allows(${n.access}.write, viewer${hasSignIn(auth) ? `, ${ownerOf(model, n)}` : ""}) ? closedIn : undefined,`
          : ""
      }${
        closes && !keeps
          ? `\n      // Too late for its owner to move it (appointments.md §10): the form shows its time, unchanged.\n      closed: ${closes.stops(`${n.access}.write`, "row")},`
          : ""
      }${paid ? "\n      paid," : ""}${
        ir.payments.some((p) => p.on === model.name)
          ? `\n      // Its payments, and Pay where it asks for one (payments.md §3.3, §4.1).\n      payments: (await import("#/kit/payments.server")).paymentsOf(viewer, ${JSON.stringify(model.name)}, id, row),`
          : ""
      }${
        saysEmpty &&
        `\n      // Who is told that a related list is empty: whoever reads all of that kind, or may add one.\n      ${saysEmpty}`
      }${
        adds.length
          ? `\n      // Who may add to its related lists from here ("Add line" on an invoice).\n      canAdd: { ${adds.map((a) => `${a.list.name}: allows(${names(a.target, t).access}.create, viewer)${shuts.some((c) => c.list === a.list) ? ` && !shut.${a.list.name}` : ""}`).join(", ")} },`
          : ""
      }
    };
  });
${options}${ownerOptions}${userOptions}${windowOptions}
export const ${n.create} = createServerFn({ method: "POST" })
  .validator(${n.schema})
  .handler(async ({ data }) => {
    const viewer = await writer();
    // Sent again after a lost answer, it is the record already made (kit/once.server.ts).${
      payToCreate(ir, model)
        ? `
    let first: Awaited<ReturnType<typeof ${n.data}.create>> | undefined;
    // Paid to be created (payments.md §4.1): written held, then on to the provider's page.
    const { id, pay } = await once(viewer, ${JSON.stringify(`create ${model.name}`)}, data, async () => {
      first = await ${n.data}.create(viewer, data${ir.pages.some((p) => p.pattern.kind === "order" && p.pattern.into === model.name) ? ", undefined" : ""}, true);
      const { payFor } = await import("#/kit/payments.server");
      return { id: first.id, pay: first.payHeldAt ? await payFor(${JSON.stringify(payToCreate(ir, model)?.name)}, first.id) : undefined };
    });
    return { ...(first ?? (await ${n.data}.get(viewer, id))), id, pay };`
        : `
    return onceRecord(viewer, ${JSON.stringify(`create ${model.name}`)}, data, () => ${n.data}.create(viewer, data), (id) => ${n.data}.get(viewer, id));`
    }
  });

export const ${n.update} = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.number().int(), values: ${n.schema}, seen: z.number().optional() }))
  .handler(async ({ data }) => ${n.data}.update(await writer(), data.id, data.values, undefined, undefined, undefined, data.seen));

/** Deletes a ${inert(n.label.toLowerCase())}; \`together\` takes what points to it along (docs/design/delete-together.md). */
export const ${n.remove} = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.number().int(), together: z.boolean().optional(), seen: z.number().optional() }))
  .handler(async ({ data }) => ${n.data}.remove(await writer(), data.id, data.together, data.seen));

/** Deletes the chosen ${inert(n.pluralLabel.toLowerCase())}, all or none (at most 1,000 at once). */
export const ${n.removeMany} = createServerFn({ method: "POST" })
  .validator(z.object({ ids: z.array(z.number().int()).max(1000), together: z.boolean().optional() }))
  .handler(async ({ data }) => ${n.data}.removeMany(await writer(), data.ids, data.together));${
    clearsOf(ir, model).deleted
      ? `

/** What would show no ${inert(n.label.toLowerCase())} once these are deleted, counted (docs/design/delete-together.md). */
export const ${n.cleared} = createServerFn({ method: "POST" })
  .validator(z.array(z.number().int()).max(1000))
  .handler(async ({ data: ids }) => ${n.data}.cleared(await currentViewer(), ids));`
      : ""
  }${
    model.trash
      ? `

/** The viewer's trash of ${inert(n.pluralLabel.toLowerCase())} (docs/design/trash.md). */
export const ${trashNames(model).list} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return { rows: await ${n.data}.trash(viewer) };
});

/** Takes the chosen ${inert(n.pluralLabel.toLowerCase())} out of the trash. */
export const ${trashNames(model).restore} = createServerFn({ method: "POST" })
  .validator(z.array(z.number().int()).max(1000))
  .handler(async ({ data: ids }) => ${n.data}.restore(await writer(), ids));

/** Removes the chosen ${inert(n.pluralLabel.toLowerCase())} in the trash for good. */
export const ${trashNames(model).erase} = createServerFn({ method: "POST" })
  .validator(z.array(z.number().int()).max(1000))
  .handler(async ({ data: ids }) => ${n.data}.removeForGood(await writer(), ids));${
    clearsOf(ir, model).forGood
      ? `

/** What would lose its reference once these in the trash are removed for good, counted. */
export const ${trashNames(model).cleared} = createServerFn({ method: "POST" })
  .validator(z.array(z.number().int()).max(1000))
  .handler(async ({ data: ids }) => ${n.data}.clearedForGood(await currentViewer(), ids));`
      : ""
  }`
      : ""
  }
${
  hasFavorites(model, ir, auth)
    ? `
/** Saves the record for the viewer, or unsaves it (their own mark); whether it is saved now. */
export const ${savedToggle(model)} = createServerFn({ method: "POST" })
  .validator(z.number().int())
  .handler(async ({ data: id }) => ${n.data}.toggleSaved(await writer(), id));
`
    : ""
}${reservation}`;
}

/** The model a reference of `model` points to. */
function relationTarget(model: ModelIR, field: string, ir: SpecIR): ModelIR | undefined {
  const f = model.fields.find((x) => x.name === field);
  return f?.type.kind === "relation" ? modelNamed(ir, f.type.model) : undefined;
}

/** The model whose capacity counts places on this model's records (Booking for Session), if any. */
export function placesOn(model: ModelIR, ir: SpecIR): ModelIR | undefined {
  return ir.models.find(
    (m) => m.capacity && relationTarget(m, m.capacity.per, ir)?.name === model.name,
  );
}

/** Whether a place is taken in one step: the record needs nothing but what the places are on. */
const bookedInOneStep = (model: ModelIR) =>
  mustGive(model).every((f) => f.name === model.capacity?.per);

/** The form that books a place when the record needs more: its page, which fills in what it is on. */
function bookingForm(model: ModelIR, ir: SpecIR): { page: PageIR; per: string } | undefined {
  const per = model.capacity?.per;
  const [page] = recordPages(model.name, ir);
  return per && page && parentRefs(model, ir).some((p) => p.field.name === per)
    ? { page, per }
    : undefined;
}

/**
 * The reservation block for a record of `model` (a session), when another model's capacity
 * counts places on it: its element, with `id` the record's id expression.
 */
export function reserveElement(
  model: ModelIR,
  { ir, t, auth }: Pick<GenContext, "ir" | "t" | "auth">,
  add: (module: string, ...names: string[]) => unknown,
  id: string,
): string | undefined {
  const booked = hasSignIn(auth) ? placesOn(model, ir) : undefined;
  if (!booked) return undefined;
  const bn = names(booked, t);
  const r = reserveNames(booked);
  const oneStep = bookedInOneStep(booked);
  const form = oneStep ? undefined : bookingForm(booked, ir);
  const book = oneStep
    ? ` book={${r.book}}`
    : form && !severalPages(booked.name, ir, auth)
      ? ` form={\`${join(form.page.route, "new")}?${form.per}=\${${id}}\`}`
      : "";
  add(bn.module, r.places, ...(oneStep ? [r.book] : []), bn.remove);
  add("#/kit/Reserve", "Reserve");
  // The pages that show the block (a record's, a calendar's) import the app's settings already.
  return `<Reserve id={${id}} load={${r.places}}${book} cancel={${bn.remove}}${t.reserve(booked)} texts="models.${booked.name}.reserve" timeZone={app.timeZone} />`;
}

/**
 * The model's data functions: every read and write goes through the access rules, for the
 * given viewer. Server-only; custom code uses these too.
 */
/**
 * A model's ui with its texts read in the language now (languages.md §4): each label, plural,
 * help and choice a getter of tx, so the kit shows the page's language without a change.
 */
function localized<U extends { label: string; pluralLabel: string; fields: object[] }>(ui: U): U {
  const tx = (text: unknown) =>
    typeof text === "string" ? new Getter(`tx(${JSON.stringify(text)})`) : text;
  return {
    ...ui,
    label: tx(ui.label),
    pluralLabel: tx(ui.pluralLabel),
    ...("windowTitle" in ui ? { windowTitle: tx(ui.windowTitle) } : {}),
    fields: ui.fields.map((f) => {
      const field = f as { label?: string; help?: string; choices?: { label: string }[] };
      return {
        ...field,
        label: tx(field.label),
        ...(field.help ? { help: tx(field.help) } : {}),
        ...(field.choices
          ? { choices: field.choices.map((c) => ({ ...c, label: tx(c.label) })) }
          : {}),
      };
    }),
  } as unknown as U;
}

export function dataModule(
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  auth: AuthIR,
  ux: UxIR = emptyUx(),
  /** The models whose mails send links to a copy of their document (record-documents.md §5). */
  sending: string[] = [],
): string {
  const n = names(model, t);
  const sends = sending.includes(model.name);
  // The order an order page makes (orders.md §3): its lines are written with it, priced here.
  const orderPage = ir.pages
    .map((p) => p.pattern)
    .find((p): p is PatternOf<"order"> => p.kind === "order" && p.into === model.name);
  const formulas = hasFormulas(model);
  // Each field with a formula default, filled by checkCreate when the values leave it out, one
  // after another so a default that reads another (dueOn from issuedOn) sees it filled.
  const defaulted = model.fields.filter((f) => f.defaultFormula && !f.formula);
  const worked = defaultOrder(defaulted).map((f) => {
    // NOW() is an ISO text; a datetime column is written from a Date, as a form or an import gives it.
    const value = `${defaultsName(model)}.${f.name}(values)`;
    const instant = f.type.kind === "scalar" && f.type.name === "datetime";
    const missing = `  if (values.${dataKey(f)} === undefined)`;
    // A formula without a value leaves the date empty, never a day in 1970.
    if (instant && f.defaultFormula && mayLack(f.defaultFormula, model, ir))
      return `${missing} { const at = ${value}; values.${dataKey(f)} = at ? new Date(at) : null; }`;
    return `${missing} values.${dataKey(f)} = ${instant ? `new Date(${value})` : value};`;
  });
  // Before them, the plain defaults that they read.
  const theyRead = new Set(
    defaulted.flatMap((f) => (f.defaultFormula ? fieldsUsed(f.defaultFormula) : [])),
  );
  const formulaDefaults = [
    ...model.fields
      .filter((f) => f.default !== undefined && theyRead.has(f.name))
      .map(
        (f) =>
          `  if (values.${dataKey(f)} === undefined) values.${dataKey(f)} = ${storedLiteral(f, f.default, ir.app.timezone)};`,
      ),
    ...worked,
  ];
  const signedIn = hasSignIn(auth);
  const owner = ownerKey(model);
  // A data page lists the model's newest records only: its list takes a limit.
  const capped = ir.pages.some(
    (p) => p.pattern.kind === "data" && p.pattern.models.includes(model.name),
  );
  // Added up for a dashboard's tiles and a section's chart, or for a chart by a choice of these
  // records, one reference away.
  const tiles = ir.pages.flatMap((p) => [
    ...(p.pattern.kind === "dashboard" ? p.pattern.items : []),
    ...p.sections.flatMap((s) => (s.chart ? [s.chart] : [])),
  ]);
  const tallied = tiles.some(
    (i) =>
      (i.kind !== "activity" && !i.query && i.model === model.name) ||
      (i.choice?.reference && i.choice.model === model.name),
  );
  // Counted for a data page's overview, as a hero's figure on a landing page or on a dashboard.
  const counts =
    capped ||
    tiles.some((i) => i.kind === "stat" && i.measure === "count" && i.model === model.name) ||
    ir.pages.some((p) =>
      Object.values(ux.pages[p.id]?.looks ?? {}).some((look) => look.facts?.includes(model.name)),
    );
  // A model the API offers is listed a page at a time, counted and sliced in the query.
  // Finding, counting and adding up: for a model the API offers, and for every model when the
  // app has "Ask" (docs/design/assistant.md §6), which reads what its person may read.
  const isPaged = (m: ModelIR) =>
    (hasKeys(ir, auth) && apiOffers(auth, ir).models.includes(m.name)) || Boolean(auth.assistant);
  const paged = isPaged(model);
  // Records with an owner the app keeps itself (not a field of the spec): who owns one is told only
  // to its owner and to roles that read every record, never to a visitor or another member.
  const ownedAuto = signedIn && creatorOwned(model);
  // An ownedBy field that must be filled: whose record it is is always someone.
  // A User or an address owner (one through a reference keeps the creator's column, ownedAuto).
  const ownerField = creatorOwned(model)
    ? undefined
    : model.fields.find((f) => f.name === model.ownedBy);
  const ownerRequired = Boolean(ownerField?.required);
  const ownerLabel = ownerField
    ? (t.field(model, ownerField).label ?? humanize(ownerField.name)).toLowerCase()
    : "";
  // A record page's contact block mails the owner, whom only the server may know.
  const mailsOwner =
    ownedAuto &&
    ir.pages.some(
      (p) => p.contact?.to === "owner" && "model" in p.pattern && p.pattern.model === model.name,
    );
  // What a program or an assistant may filter, search and sort these records by (assistant.md §3).
  const stored = model.fields.filter(
    (f) => !f.formula && !isUpload(f) && !(f.type.kind === "relation" && f.type.many),
  );
  // A stored text column, searched by words (a computed one is not in the table).
  const textual = (f?: FieldIR) =>
    !f?.formula &&
    f?.type.kind === "scalar" &&
    ["string", "text", "markdown", "email", "phone", "url"].includes(f.type.name);
  const searched = stored.filter(textual);
  // A name of parts is searched through its references too (record-names.md §2): a word in the
  // text the name reads on a referenced record, one the viewer may read and out of the trash; a
  // reference named by parts in turn by those parts, all decided here (names never loop, core).
  const searchModels = new Set<ModelIR>();
  const among = (target: ModelIR, condition: string) => {
    const tt = names(target, t).table;
    if (target !== model) searchModels.add(target);
    const data = target === model ? self : names(target, t).data;
    return `db.select({ id: ${tt}.id }).from(${tt}).where(and(${condition}, ${data}.readable(viewer)${target.trash ? `, isNull(${tt}.deletedAt)` : ""}))`;
  };
  const nameWords = (m: ModelIR, table: string, top: boolean): string[] => {
    // The model's own text is in `searched` already.
    if (!composedName(m)) {
      if (top) return [];
      const title = titleField(m);
      return textual(m.fields.find((x) => x.name === title))
        ? [`contains([${table}.${title}], word)`]
        : [];
    }
    return (m.nameParts ?? []).flatMap((part) => {
      const ref = m.fields.find((x) => x.name === (part.through ?? part.field));
      if (ref?.type.kind !== "relation")
        return !top && textual(ref) ? [`contains([${table}.${part.field}], word)`] : [];
      if (ref.type.model === USER_MODEL) return [];
      const target = modelNamed(ir, ref.type.model);
      const tt = names(target, t).table;
      const inner = part.through
        ? textual(target.fields.find((x) => x.name === part.field))
          ? [`contains([${tt}.${part.field}], word)`]
          : []
        : nameWords(target, tt, false);
      if (!inner.length) return [];
      return [
        `inArray(${table}.${dataKey(ref)}, ${among(target, inner.length === 1 ? (inner[0] as string) : `or(${inner.join(", ")})`)})`,
      ];
    });
  };
  const nameSearch = paged ? nameWords(model, n.table, true) : [];
  const wordCode = wordFits(
    searched.length
      ? [`contains([${searched.map((f) => `${n.table}.${f.name}`).join(", ")}], word)`]
      : [],
    nameSearch,
  );
  // A model with a list page: it is read a page at a time (docs/design/paging.md).
  const hasListPage = ir.pages.some(
    (p) => p.pattern.kind === "crud" && p.pattern.model === model.name,
  );
  // Articles pages list a page of them, newest first by their date field (if any) in the query.
  const articleDates = ir.pages.flatMap((p) =>
    p.pattern.kind === "articles" && p.pattern.model === model.name ? [p.pattern.date ?? ""] : [],
  );
  const addressed = ir.pages.some(
    (p) => p.pattern.kind === "articles" && p.pattern.model === model.name && p.pattern.address,
  );
  // A settings or onboarding page shows the viewer's one record: it reads only that row.
  const single = ir.pages.some(
    (p) =>
      (p.pattern.kind === "settings" || p.pattern.kind === "onboarding") &&
      p.pattern.model === model.name,
  );
  // Related records to include: the title of each referenced record (and user), and for
  // lists the listed records the viewer may read, with the titles of what they refer to.
  const withReferences = (m: ModelIR, except?: string) => [
    ...references(m)
      .filter((f) => f.type.model !== except || namedThrough(ir, ux, m, f.name))
      .map((f) => {
        const target = modelNamed(ir, f.type.model);
        // With what the lines under m's names read through this reference (record-names.md §3).
        const also = linesParts(ir, ux, m)
          .filter((p) => p.through === f.name)
          .map((p) => ({ field: p.field }));
        return `${f.name}: ${nameColumns(ir, target, target.trash ? ", deletedAt: true" : "", also)}`;
      }),
    ...userFields(m).map((f) => `${f.name}: { columns: { id: true, name: true } }`),
  ];
  // A list of a model with a trash counts its live records only (docs/design/trash.md).
  const liveList = (list: string) => liveListWith(model, list, ir);
  const listWith = [...withReferences(model), ...aggregatedLists(model).map(liveList)];
  const others = new Set<ModelIR>();
  if (orderPage && orderPage.from !== model.name) others.add(modelNamed(ir, orderPage.from));
  // A line passes its own checks (its rules, references and capacity) as any new one does.
  if (orderPage && orderPage.line !== model.name) others.add(modelNamed(ir, orderPage.line));
  const listed = listedOrder(ir, ux, model);
  const getWith = [
    ...withReferences(model),
    ...lists(model).map((f) => {
      const target = modelNamed(ir, f.type.model);
      if (target !== model) others.add(target);
      // And what its own totals are worked out from, left out of what is shown (shownOne).
      const nested = [
        ...withReferences(target, model.name),
        ...aggregatedLists(target).map((list) => liveListWith(target, list, ir)),
      ];
      const where = `where: ${names(target, t).data}.readable(viewer)`;
      return `${f.name}: { ${where}${nested.length ? `, with: { ${nested.join(", ")} }` : ""} }`;
    }),
  ];
  const refs = references(model);
  // A related record's title only for who may read that record (its read rule, ownership, the
  // trash, review holds): each reference the viewer may not read is shown as nothing.
  // Names made of parts (docs/design/record-names.md): set on the rows and on the references
  // the viewer may read, after the others are hidden, so a hidden one names nothing.
  const composedRefs = refs.filter((f) => composedName(modelNamed(ir, f.type.model)));
  const lined = linesParts(ir, ux, model).length > 0;
  const optionalReviews = (m: ModelIR) =>
    (m.review ?? []).filter((f) => !m.fields.find((x) => x.name === f)?.required);
  const shownOne = (v: string) => {
    const nested = lists(model)
      .map((f) => {
        const target = modelNamed(ir, f.type.model);
        const read = `${v}.${f.name}`;
        const rows = summed(
          target,
          optionalReviews(target).length
            ? `${names(target, t).data}.veiled(viewer, ${read})`
            : read,
        );
        const shown = withReferences(target, model.name).length
          ? `${names(target, t).data}.shownRefs(viewer, ${rows})`
          : rows;
        return shown === read ? "" : `, ${f.name}: ${shown}`;
      })
      .join("");
    return `${self}.shownRefs(viewer, [${nested ? `{ ...${v}${nested} }` : v}])[0]`;
  };
  const uploadFields = model.fields.filter(isUpload);
  for (const ref of refs)
    if (ref.type.model !== model.name) others.add(modelNamed(ir, ref.type.model));
  for (const m of searchModels) others.add(m);
  const compute = (expr: string) => (formulas ? `${withFormulasName(model)}(${expr})` : expr);
  // A list's rows as the viewer gets them: formulas worked out, related records kept for the
  // totals left out. No local of its own: a model's table may have any name (items, for Item).
  const asListed = (given: string, lead: string, tail = "") => {
    const rows = optionalReviews(model).length ? `veiled(viewer, ${given})` : given;
    return aggregatedLists(model).length
      ? `// The related records are here for the totals only: some may not be the viewer's to read.
    ${lead}${rows}.map((row) => {
      const { ${aggregatedLists(model).join(", ")}, ...listed } = ${compute("row")};
      return listed;
    })${tail};`
      : `${lead}${formulas ? `${rows}.map(${withFormulasName(model)})` : rows}${tail};`;
  };
  const titleColumn = titleField(model);
  const referenced = needsRecordOptions(ir, model);
  // A list or calendar page filters by a reference to these records (A 208): its filter counts
  // them, and finds them by their title as the person types, without listing them all. A
  // calendar's filters are a list's (filterCode), so they need the same functions (T2727).
  const filteredBy =
    model.name !== "User" &&
    ir.pages.some((p) => {
      const shown = p.pattern.kind === "calendar" ? p.pattern.model : pageModel(p);
      const listed = ir.models.find((m) => m.name === shown);
      return (p.filters ?? []).some((name) => {
        const f = listed?.fields.find((x) => x.name === name);
        return f?.type.kind === "relation" && !f.type.many && f.type.model === model.name;
      });
    });
  const access = modelAccess(model, auth);
  // A capacity: at most so many of these per referenced record (docs/design/booking.md),
  // checked in the same transaction as the write. And the records that hold a capacity for
  // this model's records ("max" a field here): lowering it below what is taken is refused.
  const capacity = model.capacity;
  // One person's time (appointments.md §4): the time a record takes is checked in its write too.
  const occ = occupying(model, ir);
  const holds = ir.models.filter((m) => {
    const c = m.capacity;
    if (!c) return false;
    const per = m.fields.find((f) => f.name === c.per);
    return (
      per?.type.kind === "relation" && per.type.model === model.name && typeof c.max === "string"
    );
  });
  // A reviewed field that is required holds the whole record until its file is approved; the
  // reviewers are admin and the roles granted review (docs/design/file-review.md).
  const held = (model.review ?? []).filter((f) => model.fields.find((x) => x.name === f)?.required);
  const veils = optionalReviews(model);
  const drizzle = [
    ...(tallied ? ["type SQLWrapper"] : []),
    ...(held.length ? ["notExists"] : []),
    ...(model.review ? ["or"] : []),
    "and",
    "eq",
    "inArray",
    "lt",
    "sql",
    ...((referenced && titleColumn !== "id") || filteredBy || paged ? ["asc"] : []),
    ...(access.create.public ||
    counts ||
    tallied ||
    paged ||
    hasListPage ||
    capacity ||
    holds.length ||
    referenced ||
    filteredBy
      ? ["count"]
      : []),
    ...(access.create.public && signedIn ? ["isNull"] : []),
    // A record held for its payment is hidden from every read (payments.md §3.2).
    ...(model.heldByPayment ? ["isNull"] : []),
    ...(access.create.public && addressOwned(model) ? ["gt"] : []),
    ...(model.ownerKind === "through" ? ["or"] : []),
    ...(capacity ? ["ne"] : []),
    ...(nameSearch.some((c) => c.includes("isNull(")) ? ["isNull"] : []),
    ...(wordCode.includes("or(") ? ["or"] : []),
    ...(occ ? occupiesDrizzle(Boolean(occ.resource.schedule?.away)) : []),
    ...(occ &&
    (model.trash ||
      (occ.resource.schedule?.away && modelNamed(ir, occ.resource.schedule.away.model).trash))
      ? ["isNull"]
      : []),
    ...(access.read.where && signedIn && access.read.owner ? ["or"] : []),
    ...(paged ? ["avg", "desc", "isNotNull", "max", "min", "sum"] : []),
    ...(model.trash ? ["desc", "isNotNull", "isNull"] : []),
    ...(model.window ? ["and", "gt", "isNull", "lte", "or", "sql"] : []),
    ...(holds.some((m) => m.trash) ? ["isNull"] : []),
    ...(readsList(model, ir, ux) ? ["desc", "eq", "sql"] : []),
  ];
  const capacityCounted = capacity
    ? [
        `eq(${n.table}.${capacity.per}Id, values.${capacity.per}Id)`,
        ...Object.entries(capacity.where ?? {}).map((entry) => fits(n.table, entry, model)),
        // What is in the trash holds no place.
        ...(model.trash ? [`isNull(${n.table}.deletedAt)`] : []),
      ]
    : [];
  const perField = capacity && model.fields.find((f) => f.name === capacity.per);
  const perTarget =
    perField?.type.kind === "relation" ? tableRef(modelNamed(ir, perField.type.model)) : "";
  const capacityMax = capacity
    ? typeof capacity.max === "number"
      ? String(capacity.max)
      : `(tx.select({ n: ${perTarget}.${capacity.max.split(".")[1]} }).from(${perTarget}).where(eq(${perTarget}.id, values.${capacity.per}Id)).get()?.n ?? 0)`
    : "0";
  /**
   * A deadline of the capacity (closes, cancelUntil; docs/design/booking.md §6) as code: the
   * referenced record's time less the period, read in the write's transaction; undefined
   * without the record.
   */
  const deadlineOf = (key: "closes" | "cancelUntil", perId: string) => {
    const deadline = capacity?.[key];
    if (!deadline || !perTarget) return "undefined";
    const field = deadline.field.split(".")[1];
    return `(() => { const at = tx.select({ t: ${perTarget}.${field} }).from(${perTarget}).where(eq(${perTarget}.id, ${perId})).get()?.t; return at ? new Date(at.getTime() - ${deadlineMs(deadline)}) : undefined; })()`;
  };
  /** From `closes` on, only a role that changes everyone's records adds one. */
  const closedCheck = capacity?.closes
    ? `
      if (!(!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role)))) {
        const closesAt = ${deadlineOf("closes", `values.${capacity.per}Id`)};
        if (closesAt && now().getTime() >= closesAt.getTime()) throw new Conflict("closed");
      }`
    : "";
  /** The check before a write inside its transaction; `except` leaves out the record being changed. */
  const capacityCheck = (except?: string) =>
    capacity
      ? `
      const taken = tx.select({ n: count() }).from(${n.table}).where(and(${[...capacityCounted, ...(except ? [`ne(${n.table}.id, ${except})`] : [])].join(", ")})).get()?.n ?? 0;
      if (taken >= ${capacityMax}) throw new Conflict("full");`
      : "";
  const rowOwner = signedIn ? ownerOf(model, n) : "undefined";
  // A number counting up (`sequence: true`, orders.md §4): from the field's counter (per owner
  // where the number is unique per owner), kept ahead of the records' highest, in the change's
  // own transaction, so two records made at once never share one and a number is never given twice.
  const ownerValue = creatorOwned(model) ? "personOf(viewer)" : `ownerFor(viewer, values.${owner})`;
  const counted = sequenceEntries(model, auth, n.table, ownerValue);
  // A field's rules on the record (record-rules.md §2–3): a lock on a change made in a form, the
  // API or Ask (an action's set may change a locked field it names or asks for, which is how a
  // case is reopened; `frees` lists them), and
  // a value required while the record fits a condition, on any change.
  const label = (f: FieldIR) => JSON.stringify(t.field(model, f).label ?? humanize(f.name));
  const locks = model.fields.flatMap((f) => {
    const lock = lockOf(model, f);
    return lock
      ? [
          `          if ((what === "changed" || !frees.includes(${JSON.stringify(dataKey(f))})) && ${JSON.stringify(dataKey(f))} in given && JSON.stringify(given.${dataKey(f)} ?? null) !== JSON.stringify(before.${dataKey(f)} ?? null)${lock === true ? "" : ` && fits(${literal(lock)}, was)`}) throw new BadInput(w.cannotChangeNow(${label(f)}));`,
        ]
      : [];
  });
  const needs = (record: string) =>
    model.fields.flatMap((f) =>
      f.requiredWhen
        ? [
            `if (fits(${literal(f.requiredWhen)}, ${record}) && (${record}.${dataKey(f)} ?? "") === "") throw new BadInput(w.requiredNow(${label(f)}));`,
          ]
        : [],
    );
  const ruled = locks.length > 0 || needs("next").length > 0;
  // A condition naming a computed field (record-rules.md §5) reads the record as the page loads
  // it, its formulas worked out: the stored row has none.
  const formulaNames = new Set(model.fields.filter((f) => f.formula).map((f) => f.name));
  const namesComputed = model.fields.some((f) =>
    [lockOf(model, f), f.requiredWhen].some(
      (c) => c && c !== true && Object.keys(c).some((k) => formulaNames.has(k)),
    ),
  );
  // Another record's list may close the whole record (closed-lines.md): its checks ask that too.
  const inList = closedBy(ir, model).length > 0;
  const guarded = closesOnDelete(ir, model);
  // A value the request leaves out has its default, as the database gives it: each choice's, and
  // what the rules and the time it takes read.
  const readsDefault = new Set([
    ...model.fields.flatMap((f) =>
      f.requiredWhen ? [f.name, ...Object.keys(f.requiredWhen)] : [],
    ),
    ...(occ ? movingKeys(occ) : []),
  ]);
  // What the places are counted by is read as the insert writes it.
  for (const key of Object.keys(capacity?.where ?? {})) readsDefault.add(key);
  const defaults = model.fields
    .filter(
      (f) =>
        f.default !== undefined &&
        (f.type.kind === "choice" || namesComputed || readsDefault.has(f.name)),
    )
    .map((f) => `${f.name}: ${storedLiteral(f, f.default, ir.app.timezone)}, `)
    .join("");
  const loadComputed =
    ruled && namesComputed
      ? `    const loaded: Record<string, unknown> = ${n.data}.getIn(db, viewer, id) ?? {};\n`
      : "";
  const self = n.data;
  // A message model's side (conversation.md §2, support-portal-path.md §4): ours for a viewer whose
  // role is granted read or write on everyone's records, or an administrator; the other side for
  // anyone else, whatever was sent, as the app fills a `by: app` field. The model is a message
  // model when its thread says so, a page shows it as a conversation, or mail replies become it.
  const sided = isMessageModel(model, ir, ux) ? threadBindings(model).side : undefined;

  // The record's title as the audit log keeps it, and a create with its line.
  const titleKey = titleField(model);
  // Who is told of a change (outgoing mail, integrations.md §4.1b), in its transaction.
  const mails = toldAbout(ir, model.name);
  const tell = (what: string, record: string, before = "") =>
    mails
      ? `\n        outgoing(tx, viewer, "${model.name}", ${what}, ${record}${before && `, ${before}`});`
      : "";
  // A new file in a reviewed field starts waiting, in the change's own transaction.
  const queue = (record: string, before: string, after: string) =>
    model.review ? `\n        queueReviews(tx, viewer, ${record}, ${before}, ${after});` : "";
  // Pay to create (payments.md §3.2, §4.1): the record is written held, with its pending Payment,
  // the amount read here on the server; its "created" waits for the payment. An amount of zero
  // needs none: the record is not held.
  const payEntry = payToCreate(ir, model);
  const required = new Set(mustGive(model));
  const insertAudited = insertFunction({
    model,
    n,
    signedIn,
    ir,
    t,
    auth,
    orderPage,
    payEntry,
    owner,
    counted,
    mails,
    queue,
    tell,
    compute,
    liveList,
    ruled: (f) => namesComputed || readsDefault.has(f.name) || required.has(f),
  });
  const favorites = hasFavorites(model, ir, auth) ? `${n.table}Favorites` : undefined;
  // Read marks for a record whose page shows a conversation (conversation.md §2): when each person
  // last read it, and the messages after that by someone else as its unread.
  const threadList = signedIn
    ? model.fields.find((f) => threadLists(model, ir, ux).includes(f.name))
    : undefined;
  const threadTarget =
    threadList?.type.kind === "relation" ? modelNamed(ir, threadList.type.model) : undefined;
  const threadRef =
    threadTarget && references(threadTarget).find((f) => f.type.model === model.name);
  const reads = threadTarget && threadRef ? `${n.table}Reads` : undefined;
  // A conversation's counts take in only the messages the viewer may read: their model's own read.
  if (reads && threadTarget && threadTarget !== model) others.add(threadTarget);
  // The trash (docs/design/trash.md): a delete moves the record there.
  const trashing = Boolean(model.trash);
  // What points to a record with a required reference cannot exist without it: it goes to the
  // trash with it, when the root and every model in the group have a trash; otherwise the delete
  // is refused, with the facts (docs/design/delete-together.md). Optional referrers stay.
  const group = trashGroup(ir, model.name);
  const members = [...new Set(group.map((e) => e.model))].map((m) => modelNamed(ir, m));
  const loose = looseReferrers(ir, model.name).map((r) => modelNamed(ir, r.model));
  const together = trashing && members.every((m) => m.trash);
  // The kinds' words, read from their modules (each written once, words-once.md).
  const labelledKinds = new Set<ModelIR>();
  const uiOf = (m: ModelIR) => {
    labelledKinds.add(m);
    return names(m, t).ui;
  };
  const roots = trashRoots(ir, model);
  // The member modules this one calls: trashWith and restoreWith when the group goes together,
  // erase for the trashed members of a root removed for good. The root supplies its read scope.
  for (const root of roots) {
    labelledKinds.add(root);
    if (root !== model) others.add(root);
  }
  for (const m of members)
    if (m !== model && ((together && group.length) || (trashing && m.trash))) others.add(m);
  const dataOf = (m: ModelIR) => (m === model ? self : names(m, t).data);
  let usesOr = false;
  const anyOf = (conditions: string[]): string => {
    if (conditions.length === 0) return "sql`false`";
    if (conditions.length > 1) usesOr = true;
    return conditions.length === 1 ? (conditions[0] as string) : `or(${conditions.join(", ")})`;
  };
  // A refused add or change: the reference that names a record not there, by its label, so the
  // answer says which field to correct (the database says only that one is wrong).
  const pointers = model.fields.filter(
    (f) => f.type.kind === "relation" && !f.type.many && !f.formula,
  );
  const usedBy = group.length
    ? usedByFunction({ model, n, ir, group, members, loose, together, trashing, uiOf, anyOf })
    : "";
  // What a delete empties, counted for the question before it (docs/design/delete-together.md).
  const clears = clearsOf(ir, model);
  const cleared = clears.deleted ? clearedList({ ir, model, uiOf, anyOf }) : "";
  // What a record requires as it is now refuses the delete, of the record and of what goes with it.
  const needed = neededWith(ir, model).filter((m) => m === model || (trashing && m.trash));
  // The records in the trash that point to the roots, through the group's chain of references.
  const pointsAt = (m: string, path: string[]): string =>
    anyOf(
      group
        .filter((e) => e.model === m && (e.from === model.name || !path.includes(e.from)))
        .map((e) => {
          const te = tableRef(modelNamed(ir, e.model));
          const tf = tableRef(modelNamed(ir, e.from));
          return e.from === model.name
            ? `inArray(${te}.${e.via}Id, ids)`
            : `inArray(${te}.${e.via}Id, db.select({ id: ${tf}.id }).from(${tf}).where(${pointsAt(e.from, [...path, e.from])}))`;
        }),
    );
  // Removing roots for good takes the trashed members that point to them first, deepest first.
  const eraseMembers = trashing
    ? [...members]
        .reverse()
        .filter((m) => m.trash)
        .map((m) => {
          const tm = tableRef(m);
          return `    after.push(...${dataOf(m)}.eraseIn(tx, viewer, app, tx.select({ id: ${tm}.id }).from(${tm}).where(and(isNotNull(${tm}.deletedAt), ${pointsAt(m.name, [m.name])})).all().map((r) => r.id)));\n`;
        })
        .join("")
    : "";
  const clearedForGood = clears.forGood
    ? clearedForGoodList({ ir, model, uiOf, anyOf, pointsAt })
    : "";
  for (const name of ["count", "isNotNull", "isNull", "notInArray"])
    if (`${cleared}${clearedForGood}`.includes(`${name}(`)) drizzle.push(name);
  if (usesOr) drizzle.push("or");
  // An order's lines are numbered here too, when their model counts.
  const numbers = [model, ...(orderPage ? [modelNamed(ir, orderPage.line)] : [])];
  drizzle.push(...sequenceDrizzle(numbers, auth));
  if (threadTarget?.trash) drizzle.push("isNull");
  if (listed) {
    drizzle.push("inArray");
    if (there(modelNamed(ir, listed.line), "t").length) drizzle.push("isNull");
  }
  if (reads) drizzle.push("count", "gt", "inArray", "isNotNull", "isNull", "ne", "or");
  // A condition that wants no takes an empty yes/no too (wantedSql).
  const wanted = [
    ...Object.entries(access.read.where ?? {}).map((entry) => fits(n.table, entry, model)),
    ...Object.entries(occ?.occupies.while ?? {}).map((entry) => fits(n.table, entry, model)),
    ...[...(capacity ? [model] : []), ...holds].flatMap((m) =>
      Object.entries(m.capacity?.where ?? {}).map((entry) => fits(tableRef(m), entry, m)),
    ),
  ];
  if (wanted.some((c) => c.startsWith("or("))) drizzle.push("isNull", "or");
  // What articleFunctions() reads: by number alone, or also by an address or a date.
  if (articleDates.length) drizzle.push("eq", "gt");
  if (addressed || articleDates.some(Boolean)) drizzle.push("isNull", "or");
  if (articleDates.some(Boolean)) drizzle.push("isNotNull");
  if (group.length) drizzle.push("count");
  if ((group.length && [...members, ...loose].some((m) => m.trash)) || roots.length)
    drizzle.push("isNull");
  // A merged record's Restore puts back what the merge moved (docs/design/intents.md §3).
  const unmerge = unmergeCode(ir, model, auth, t, sending);
  if (unmerge) for (const m of placedBack(ir, model)) if (m !== model) others.add(m);
  const singles = model.fields.filter(isPicture).map(dataKey);
  const pictureLists = model.fields.filter(isPictures).map(dataKey);
  const docSingles = model.fields.filter((f) => isFile(f) || isSound(f)).map(dataKey);
  const docLists = model.fields.filter(isFiles).map(dataKey);
  // Every stored upload, pictures and documents: selected with the owner, looked for when one goes.
  const pictures = [...singles, ...pictureLists, ...docSingles, ...docLists];
  const selectOwner = `{ ${signedIn ? `${owner}: ${n.table}.${owner}` : `id: ${n.table}.id`}${pictures.map((k) => `, ${k}: ${n.table}.${k}`).join("")} }`;
  // A replaced or removed picture's file goes, unless a record still shows the same one in any of
  // the model's picture fields (files are named by their content, so they may be shared).
  const stillShown = (_k: string, file: string) =>
    `keepsUpload(${file}) || !!db.select({ id: ${n.table}.id }).from(${n.table}).where(sql\`${pictures.map((k) => `\${${n.table}.${k}} like \${\`%"file":"\${${file}}"%\`}`).join(" or ")}\`).get()`;
  // On an update (`kept`, the picture after), a picture kept with fewer smaller copies loses
  // the dropped copies' files the same way.
  const dropPictures = (
    after: (key: string) => string,
    afterList: (key: string) => string,
    kept?: (key: string) => string,
  ) =>
    pictures.length
      ? `    cleanUploads(() => {\n${[
          ...singles.map(
            (k) =>
              `    if (row.${k} && row.${k}.file !== ${after(k)}) deletePicture(row.${k}, ${stillShown(k, `row.${k}.file`)}, (file) => ${stillShown(k, "file")});\n${kept ? `    dropCopies(row.${k}, ${kept(k)}, (file) => ${stillShown(k, "file")});\n` : ""}`,
          ),
          // Of several pictures, each one no longer among them.
          ...pictureLists.map(
            (k) =>
              `    for (const p of row.${k} ?? []) if (!${afterList(k)}.includes(p.file)) deletePicture(p, ${stillShown(k, "p.file")}, (file) => ${stillShown(k, "file")});${kept ? ` else dropCopies(p, ${kept(k)}.find((q) => q.file === p.file), (file) => ${stillShown(k, "file")});` : ""}\n`,
          ),
          // Documents the same way.
          ...docSingles.map(
            (k) =>
              `    if (row.${k} && row.${k}.file !== ${after(k)}) deleteFile(row.${k}, ${stillShown(k, `row.${k}.file`)});\n`,
          ),
          ...docLists.map(
            (k) =>
              `    for (const p of row.${k} ?? []) if (!${afterList(k)}.includes(p.file)) deleteFile(p, ${stillShown(k, "p.file")});\n`,
          ),
        ].join("")}    });\n`
      : "";
  const closes = closing(model, ir, auth);
  const keeps = keepsPlace(model, auth);
  const people = signedIn ? chosenPeople(model) : [];
  // A model a document reads is read at once on a connection given as well, so a sent copy is
  // read in its action's transaction with the same rules (record-documents.md §5).
  const read = documentReads(ir).has(model.name);
  const groupPaid =
    trashing && together && group.some((e) => paidFor(ir, modelNamed(ir, e.model)).listed);
  return `${HEADER}${importsFunction({ listed, moments: momentImports([defaults, ...formulaDefaults].join("\n")), closes, model, n, signedIn, ir, t, sending, paged, drizzle, lined, referenced, composedRefs, mails, filteredBy, titleColumn, searched, nameSearch, pictures, singles, pictureLists, docSingles, docLists, capacity, payEntry, sends, trashing, occ, unmerge, others, labelledKinds, formulas, formulaDefaults, counted, sided: Boolean(sided), needed, together, groupPaid, clearing: Boolean(cleared || clearedForGood), byName: hasListPage && listsByName(model, ir, ux) })}
/** A transaction, as the write checks and the group's functions are called inside one. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
${formulaDefaults.length ? formulaDefaultsFunction({ formulaDefaults }) : ""}${usedBy}${pointers.length ? missingReferenceFunction({ ir, pointers, label }) : ""}${roots.length ? rootInTrashFunction({ roots, t }) : ""}${unmerge}${occ ? occupiesHelpers(model, ir, occ, comesBack(ir, model), n.access) : ""}
${reviewFunctions({ model, n, signedIn, appName: ir.app.name, veils, owner })}${accessExports({ model, n, auth, access, sided: Boolean(sided) })}
${ownedAuto ? shownToFunction({ n }) : ""}
${paged ? pagedConstants({ model, n, ir, t, stored }) : ""}
${ownersAndReferences({ model, n, signedIn, ir, t, ownerField, ownerRequired, ownerLabel, uploadFields, refs })}
${trashing ? TRASH_CONSTANTS : ""}${refs.length || veils.length || trashing ? BY_PARTS : ""}${refs.length ? HIDE_REFS : ""}${
  mustGive(model).length
    ? `/** What a record must be given, with each field's label. */
const REQUIRED = { ${mustGive(model)
        .map((f) => `${dataKey(f)}: ${label(f)}`)
        .join(", ")} };
`
    : ""
}${
  people.length
    ? `/** The people a ${inert(n.label.toLowerCase())} names, beside whose it is, with each field's label. */
const PEOPLE = { ${people.map((f) => `${dataKey(f)}: ${label(f)}`).join(", ")} };
`
    : ""
}export const ${self} = {${veils.length ? "\n  veiled," : ""}${people.length ? peopleCheck(model, n) : ""}${ownedAuto ? "\n  shownTo," : ""}${ownerField && signedIn ? "\n  ownerFor," : ""}${addressOwned(model) && signedIn ? "\n  chooses,\n  ownerLike," : ""}${shownRefsFunction({ model, n, ir, t, refs, composedRefs, lined, signedIn })}${pictures.length ? usesFunction({ stillShown }) : ""}${writeChecksFunction({ closes, keeps, model, t, n, ir, uploadFields, refs, occ, capacity, formulaDefaults, loadComputed, locks, defaults, needs, namesComputed, ruled, signedIn, holds, closedCheck, capacityCheck, deadlineOf, sided, inList })}
${readFunctions({ model, n, signedIn, access, held })}${ownFunctions({ model, n, signedIn, ir, t, owner, ownerLabel })}
${namesPeople(model, ir) ? addressedFunctions({ model, n, ir, t }) : ""}${model.review ? reviewNotesFunction({ model, n, signedIn, owner }) : ""}${canReadFunctions({ model, n, ir })}${reads && threadTarget && threadRef ? threadFunctions({ model, t, n, reads, threadTarget, threadRef }) : ""}${favorites ? savedFunctions({ n, favorites }) : ""}${listFunction({ n, args: listArguments(model, ir), ownedAuto, listWith, asListed })}${looks(ir) ? previewFunctions({ model, n, ownedAuto, veils }) : ""}${single ? firstFunctions({ n, read, ownedAuto, listWith, asListed }) : ""}${articleDates.length ? articleFunctions({ model, n, ir, articleDates, hasOwner: signedIn, ownedAuto, listWith, asListed }) : ""}${candidatesFunction({ n, ownedAuto, listWith, asListed })}${listed ? linesInShortFunction(model, listed, n, ir, t) : ""}${hasListPage ? pageFunction({ model, n, ir, ux, ownedAuto, listWith, asListed, t }) : ""}${paged ? apiFunctions({ model, n, signedIn, ir, t, ownedAuto, listWith, asListed, titleColumn, formulas, stored, isPaged, wordCode }) : ""}
${
  referenced || filteredBy
    ? `  /** How many records the viewer may choose from, without listing them. */
  pickCount(viewer: Viewer | null): number {
    if (readScope(${n.access}.read, viewer) === "none") return 0;
    return db.select({ n: count() }).from(${n.table}).where(${self}.readable(viewer)).get()?.n ?? 0;
  },

`
    : ""
}${filteredBy ? pickFunctions({ model, n, ir, titleColumn }) : ""}
${counts ? countFunction({ n }) : ""}${tallied ? tallyFunction({ n }) : ""}${capacity && signedIn ? placesFunctions({ model, n, ir, capacity, capacityCounted, capacityMax, deadlineOf, withRefs: withReferences(model) }) : ""}${occ ? freeTimesMember(occ, n, names(occ.resource, t).data, occ.lengthTarget && names(occ.lengthTarget.model, t).data) : ""}${occ && signedIn ? cancelMembers(occ, model, n, ownerOf(model, n), closes) : ""}${getFunctions({ model, n, signedIn, ir, t, auth, getWith, ownedAuto, shownOne, liveList, compute, veils })}
${mailsOwner ? ownerOfFunction({ n }) : ""}${createFunctions({ model, n, signedIn, access, owner, capacity, occ, orderPage, orderLine: isOrderLine(ir, model), payEntry, insertAudited, pointers })}${updateFunction({ closes, keeps, inList, model, n, signedIn, ir, t, owner, ownerField, ownerRequired, locks, loadComputed, selectOwner, rowOwner, capacity, holds, occ, pointers, pictureLists, queue, tell, dropPictures })}${deleteFunctions({ closes, model, n, signedIn, ir, capacity, deadlineOf, group, together, dataOf, trashing, selectOwner, rowOwner, titleKey, tell, sends, dropPictures, needed, guarded, cleared })}${
  trashing
    ? trashFunctions({
        t,
        paid: paidFor(ir, model),
        groupPaid,
        places: placeKeys(model, ir).length > 0,
        closes,
        keeps,
        model,
        n,
        signedIn,
        ownedAuto,
        sends,
        held,
        veils,
        rowOwner,
        selectOwner,
        titleKey,
        listWith,
        getWith,
        unmerge,
        roots,
        together,
        group,
        members,
        eraseMembers,
        clearedForGood,
        needed,
        guarded,
        inList,
        pointsAt,
        pictures,
        asListed,
        shownOne,
        compute,
        dataOf,
        tell,
        dropPictures,
      })
    : ""
}
${referenced ? optionsFunctions({ model, n, ir, ux, titleColumn, lined }) : ""}${peopleFunction(model, n)}};
`;
}

/** byParts, for what a whole list is asked by id. */
const BY_PARTS = `/** What \`read\` gives for all of \`ids\`, asked five hundred at a time: a query takes only so many values. */
function byParts<T>(ids: number[], read: (ids: number[]) => T[]): T[] {
  return Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => read(ids.slice(i * 500, (i + 1) * 500))).flat() as T[];
}

`;

/** hideRefs, for a model with references: it reads nothing of the model. */
const HIDE_REFS = `/** \`rows\` with each \`field\` reference \`readable\` leaves out set to nothing (only its id stays). */
function hideRefs<R extends Record<string, unknown>>(rows: R[], field: string, readable: (ids: number[]) => number[]): R[] {
  const idOf = (row: R) => (row[field] as { id?: unknown } | null | undefined)?.id;
  const ids = [...new Set(rows.map(idOf).filter((id): id is number => typeof id === "number"))];
  if (!ids.length) return rows;
  const shown = new Set(byParts(ids, readable));
  return rows.map((row) => {
    const id = idOf(row);
    return typeof id === "number" && !shown.has(id) ? { ...row, [field]: null } : row;
  });
}

`;

/** What every block of a model's data module reads: the model, its names, and whether people sign in. */
interface DataBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  signedIn: boolean;
  /** When a record's time is closed to its owner (appointments.md §10). */
  closes?: Closing;
  /** Its capacity, when its owner keeps a counted place from the deadline on (booking.md §7). */
  keeps?: CapacityIR;
}

/** What a model's owner and reference checks read of it. */
interface OwnersBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  ownerField: FieldIR | undefined;
  ownerRequired: boolean;
  ownerLabel: string;
  uploadFields: FieldIR[];
  refs: ReturnType<typeof references>;
}

/** Whose a new record is (ownerFor, ownerLike), and the checks of its files and references. */
function ownersAndReferences(c: OwnersBlock): string {
  const { model, n, signedIn, ir, t, ownerField, ownerRequired, ownerLabel, uploadFields, refs } =
    c;
  const label = JSON.stringify(ownerLabel);
  const missingOwner = `viewer.system ? w.ownerForTimer(${label}) : w.ownerForKey(${label})`;
  const referenceChecks = refs.map(
    (ref) =>
      `  if (values.${ref.name}Id != null && values.${ref.name}Id !== before?.${ref.name}Id && !${names(modelNamed(ir, ref.type.model), t).data}.canRead(viewer, values.${ref.name}Id))
    throw new AccessDenied(viewer !== null);`,
  );
  return `${
    addressOwned(model) && signedIn
      ? `
/** Whether the viewer chooses whose record it is: a role that may change everyone's, or the app. */
const chooses = (viewer: Viewer | null) => !!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role));

/** An address as it is stored and compared: lower-case and trimmed; empty is none. */
const asAddress = (given: string | null | undefined) => given?.trim().toLowerCase() || null;

/**
 * Whose record it is (support-portal-path.md §2): the address given, for a visitor's form (what
 * someone wrote to us) and for a role that may change everyone's; anyone else's own proven
 * address, whatever the form sent, and a refusal while theirs is not proven.
 */
function ownerFor(viewer: Viewer | null, given: string | null | undefined): string${ownerRequired ? "" : " | null"} {
  // A visitor's form and a chooser give it as written (a chooser leaving it out is their own, clearing it is none); anyone else is their own.
  const owner = !viewer ? asAddress(given) : chooses(viewer) ? (given === undefined ? addressOf(viewer) : asAddress(given)) : addressOf(viewer);
  if (viewer && !chooses(viewer) && owner && !viewer.proven)
    throw new AccessDenied(true, w.confirmAddressFirst);${
      ownerRequired
        ? `
  // The record must have one: a key or a timer, who is no person, cannot be it; a chooser names it.
  if (!owner)
    throw new AccessDenied(
      viewer !== null,
      viewer ? (personOf(viewer) ? w.nameOwner(${label}) : ${missingOwner}) : undefined,
    );`
        : ""
    }
  return owner;
}

/**
 * Whose a record made beside another is (an action's add, a copy, a split, a merge into a new
 * record): a chooser's choice, else the other record's address, never the viewer's own.
 */
function ownerLike(viewer: Viewer | null, given: string | null | undefined, from: string | null | undefined): string${ownerRequired ? "" : " | null"} {
  // A chooser's explicit value wins; anyone else gets the other record's address, else their own
  // as ownerFor gives it (the proof, the key's refusal), never a value they supplied.
  if (viewer && chooses(viewer) && given !== undefined) {
    const owner = asAddress(given);${
      ownerRequired
        ? `
    if (!owner) throw new AccessDenied(true, w.nameOwner(${label}));`
        : ""
    }
    return owner;
  }
  return asAddress(from) ?? ownerFor(viewer, undefined);
}
`
      : ownerField && signedIn
        ? `
/**
 * Whose record it is: anyone's for a role that may change everyone's, otherwise the viewer's
 * own, whatever the form sent.
 */
${
  ownerRequired
    ? `function ownerFor(viewer: Viewer | null, given: string | null | undefined): string {
  const owner = (!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role))) ? (given ?? personOf(viewer)) : personOf(viewer);
  // The record must have one: a visitor, a key or a timer, who is no person, cannot be it.
  if (!owner)
    throw new AccessDenied(
      viewer !== null,
      viewer ? ${missingOwner} : undefined,
    );
  return owner;
}`
    : `function ownerFor(viewer: Viewer | null, given: string | null | undefined): string | null {
  if ((!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role)))) return given ?? personOf(viewer);
  return personOf(viewer);
}`
}
`
        : ""
  }${
    uploadFields.length
      ? `
/** Each picture or document new to the record must come with the receipt its upload gave the viewer (src/kit/receipts.server.ts); the receipts are not kept. */
function checkFiles<V extends Partial<${n.settableValues}>>(viewer: Viewer | null, values: V, before?: Record<string, unknown>): V {
  return {
    ...values,
${uploadFields.map((f) => `    ...("${dataKey(f)}" in values ? { ${dataKey(f)}: acceptFiles(viewer, ${JSON.stringify(kebab(model.name))}, ${JSON.stringify(f.name)}, values.${dataKey(f)}, before?.${dataKey(f)}${model.review?.includes(f.name) ? ", false" : ""}) } : {}),`).join("\n")}
  };
}
`
      : ""
  }${
    refs.length
      ? `
/** Checks that the viewer may read the records the values refer to; one the record refers to already is not asked again. */
function checkReferences(viewer: Viewer | null, values: Partial<${n.settableValues}>, before?: typeof ${n.table}.$inferSelect): void {
${referenceChecks.join("\n")}
}
`
      : ""
  }`;
}

/** What a model's file reviews read of it (docs/design/file-review.md). */
interface ReviewsBlock extends DataBlock {
  appName: string;
  veils: string[];
  owner: string;
}

/** The module's review helpers: queueReviews for a reviewed model, veiled for its optional reviewed fields. */
function reviewFunctions(c: ReviewsBlock): string {
  const { model, n, signedIn, appName, veils, owner } = c;
  return `${
    model.review
      ? `/**
 * Each new file in a reviewed field waits for a reviewer (docs/design/file-review.md), unless a
 * reviewer sent it; a file that is replaced or removed leaves the list, and with it a rejection
 * and its reason.
 */
function queueReviews(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  viewer: Viewer | null,
  recordId: number,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>,
) {
  const files = (value: unknown) =>
    (Array.isArray(value) ? value : value ? [value] : []).map((v) => (v as { file: string }).file);
${signedIn ? "  let queued = false;" : ""}
  for (const [field, key] of ${JSON.stringify(model.review.map((f) => [f, dataKey(model.fields.find((x) => x.name === f) as FieldIR)]))} as [string, string][]) {
    const had = files(before?.[key]);
    const has = files(after[key]);
    const gone = had.filter((f) => !has.includes(f));
    if (gone.length)
      tx.delete(schema.fileReviews)
        .where(and(eq(schema.fileReviews.model, ${JSON.stringify(model.name)}), eq(schema.fileReviews.recordId, recordId), eq(schema.fileReviews.field, field), inArray(schema.fileReviews.file, gone)))
        .run();
    if (viewer && REVIEWERS.includes(viewer.role)) continue;
    for (const file of has.filter((f) => !had.includes(f))) {
      // A new file answers what was asked: the field's rejections go (their reasons were shown
      // until now), and an earlier decision about the same file (files are named by their
      // content) is replaced.
      tx.delete(schema.fileReviews)
        .where(and(eq(schema.fileReviews.model, ${JSON.stringify(model.name)}), eq(schema.fileReviews.recordId, recordId), eq(schema.fileReviews.field, field), or(eq(schema.fileReviews.file, file), eq(schema.fileReviews.state, "rejected"))))
        .run();
      tx.insert(schema.fileReviews)
        .values({ model: ${JSON.stringify(model.name)}, recordId, field, file, uploadedBy: viewer?.id ?? null })
        .run();
${signedIn ? "      queued = true;\n" : ""}    }
  }
${
  signedIn
    ? `  // The reviewers are told once the change is saved (a rolled-back one leaves nothing waiting).
  if (queued) setTimeout(() => tellReviewers(${JSON.stringify(appName)}, ${JSON.stringify(model.name)}), 0);
`
    : ""
}}

`
      : ""
  }${
    veils.length
      ? `/**
 * The waiting or rejected files of the optional reviewed fields, left out for everyone but the
 * record's owner and the reviewers (docs/design/file-review.md): the record shows, the file not.
 */
function veiled<R extends { id: number }>(viewer: Viewer | null, rows: R[]): R[] {
  if (!rows.length || (viewer && REVIEWERS.includes(viewer.role))) return rows;
  const waiting = byParts(rows.map((r) => r.id), (ids) => db
    .select({ recordId: schema.fileReviews.recordId, field: schema.fileReviews.field, file: schema.fileReviews.file })
    .from(schema.fileReviews)
    .where(and(eq(schema.fileReviews.model, ${JSON.stringify(model.name)}), inArray(schema.fileReviews.recordId, ids), inArray(schema.fileReviews.state, ["pending", "rejected"]), inArray(schema.fileReviews.field, ${JSON.stringify(veils)})))
    .all());
  if (!waiting.length) return rows;
  const byRecord = new Map<number, typeof waiting>();
  for (const w of waiting) {
    const mine = byRecord.get(w.recordId);
    if (mine) mine.push(w);
    else byRecord.set(w.recordId, [w]);
  }${
    signedIn
      ? `
  const owners = new Map(
    byParts([...byRecord.keys()], (ids) => db.select({ id: ${n.table}.id, ${addressOwned(model) ? owner : "owner"}: ${n.table}.${owner} }).from(${n.table}).where(inArray(${n.table}.id, ids)).all()).map((o) => [o.id, ${addressOwned(model) ? ownerOf(model, n, "o") : "o.owner"}]),
  );`
      : ""
  }
  const keys: Record<string, string> = ${JSON.stringify(Object.fromEntries(veils.map((f) => [f, dataKey(model.fields.find((x) => x.name === f) as FieldIR)])))};
  return rows.map((row) => {
    const mine = byRecord.get(row.id);
    if (!mine${signedIn ? " || (viewer && owners.get(row.id) === viewer.id)" : ""}) return row;
    const shown: Record<string, unknown> = { ...row };
    for (const w of mine) {
      const key = keys[w.field] as string;
      const value = shown[key];
      shown[key] = Array.isArray(value)
        ? value.filter((v) => (v as { file: string }).file !== w.file)
        : (value as { file?: string } | null)?.file === w.file
          ? null
          : value;
    }
    return shown as R;
  });
}

`
      : ""
  }`;
}

/** What an order's lines read of the order's model (orders.md §3). */
interface OrderLinesBlock {
  model: ModelIR;
  signedIn: boolean;
  ir: SpecIR;
  t: Texts;
  auth: AuthIR;
  orderPage: PatternOf<"order"> | undefined;
}

/**
 * An order's lines, in its transaction: each chosen record read as the viewer may, refused when
 * it is not available, its price copied (orders.md §3 items 1–2).
 */
function orderLines(c: OrderLinesBlock): string {
  const { model, signedIn, ir, t, auth, orderPage } = c;
  if (!orderPage) return "";
  const from = modelNamed(ir, orderPage.from);
  const line = modelNamed(ir, orderPage.line);
  const nf = names(from, t);
  const nl = names(line, t);
  const field = (m: ModelIR, name: string) =>
    dataKey(m.fields.find((x) => x.name === name) as FieldIR);
  const back = line.fields.find(
    (x) => x.type.kind === "relation" && !x.type.many && x.type.model === model.name,
  );
  const title = titleField(from);
  return `
        for (const chosen of lines ?? []) {
          const item = tx.select().from(${nf.table}).where(and(eq(${nf.table}.id, chosen.id), ${nf.data}.readable(viewer))).get();
          if (!item) throw new BadInput("order-item");${
            orderPage.available
              ? `
          if (item.${field(from, orderPage.available)} === false) throw new Conflict(\`sold-out:\${${title && title !== "id" ? `item.${title}` : "item.id"}}\`);`
              : ""
          }
          // A line is a record of its own: its own checks, as any new one passes (its rules,
          // references and capacity), its creator (also one owned through its order), its numbers
          // counted up, and its line in the audit log.
          const checked = ${nl.data}.checkCreate(tx, viewer, { ${back ? `${dataKey(back)}: made.id, ` : ""}${field(line, orderPage.item)}: item.id, ${orderPage.quantity ? `${field(line, orderPage.quantity)}: chosen.quantity, ` : ""}${field(line, orderPage.unitPrice)}: item.${field(from, orderPage.price)} } as never, ${literal([...(back ? [dataKey(back)] : []), field(line, orderPage.item)])}${back ? opening(ir, line, dataKey(back), false) : ""});
          const added = tx.insert(${nl.table}).values({ ...checked${signedIn && creatorOwned(line) ? ", ownerId: personOf(viewer)" : ""}${sequenceEntries(
            line,
            auth,
            nl.table,
            "personOf(viewer)",
          )
            .map((e) => `, ${e}`)
            .join("")} }).returning().get();
          audit(tx, viewer, { action: "created", model: ${JSON.stringify(line.name)}, record: added.id });
        }`;
}

/** What a model's API functions read of it (assistant.md §3). */
interface ApiBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
  titleColumn: string;
  formulas: boolean;
  stored: FieldIR[];
  isPaged: (m: ModelIR) => boolean;
  wordCode: string;
}

/** The functions on the data object of a model read a page at a time: find, measure and what they need. */
function apiFunctions(c: ApiBlock): string {
  const { model, n, signedIn, ir, t, ownedAuto, listWith, asListed, titleColumn, formulas } = c;
  const { stored, isPaged, wordCode } = c;
  const self = n.data;
  // A reference given by its record's title, resolved among the records the viewer may read
  // (where that model is read a page at a time too, so it has named()).
  const namedRefs = stored.flatMap((f) => {
    if (f.type.kind !== "relation" || f.type.model === USER_MODEL) return [];
    const target = modelNamed(ir, f.type.model);
    if (!isPaged(target) || titleField(target) === "id") return [];
    const data = target.name === model.name ? self : names(target, t).data;
    return [
      `${f.name}: { find: (text: string) => ${data}.named(viewer, text), titles: () => ${data}.titles(viewer) }`,
    ];
  });
  return `
  /**
   * The ${inert(n.pluralLabel.toLowerCase())} the viewer may read that fit \`where\` and \`search\`, in \`sort\`'s order (else newest
   * first), a page of them and how many there are: for the API and the assistants' tools.
   */
  async find(
    viewer: Viewer | null,
    options: { where?: unknown; search?: string; sort?: string; limit?: number; offset?: number } = {},
  ) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const condition = ${self}.fitting(viewer, options.where, options.search);
    const order = sortOf(SORTABLE, options.sort${stored.some(isDated) ? `, ${literal(stored.filter(isDated).map((f) => f.name))}` : ""});
    const total = db.select({ n: count() }).from(${n.table}).where(condition).get()?.n ?? 0;
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: condition,${withClause(listWith, "      ")}
      orderBy: (t, { desc }) => [...(order ? [order] : []), desc(t.id)],
      limit: options.limit ?? 100,
      offset: options.offset ?? 0,
    }));${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return { items: ", ", total }")}
  },

  /**
   * A number from the ${inert(n.pluralLabel.toLowerCase())} the viewer may read that fit \`where\`: how many, or the sum,
   * average, smallest or largest of a number field.
   */
  async measure(
    viewer: Viewer | null,
    how: "count" | "sum" | "average" | "smallest" | "largest",
    options: { field?: string; where?: unknown; search?: string } = {},
  ): Promise<number | null> {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const condition = ${self}.fitting(viewer, options.where, options.search);
    if (how === "count")
      return db.select({ n: count() }).from(${n.table}).where(condition).get()?.n ?? 0;
    const field = options.field ?? "";
    const money = MONEY.includes(field);
    if (COMPUTED.includes(field)) {
      const rows = await ${self}.computedRows(condition);
      const value = aggregate(rows.map((row) => row[field]), how);
      return value === null ? null : money ? value / 100 : value;
    }
    const column = Object.hasOwn(NUMBERS, field) ? NUMBERS[field] : undefined;
    if (!column)
      throw new BadInput(
        \`\${how} needs a number field: \${[...Object.keys(NUMBERS), ...COMPUTED].join(", ") || "there are none"}.\`,
      );
    const pick = { sum, average: avg, smallest: min, largest: max }[how];
    const value = db.select({ v: pick(finite(column)) }).from(${n.table}).where(condition).get()?.v;
    if (value === null || value === undefined) return null;
    return money ? Number(value) / 100 : Number(value);
  },

  /** Which record holds the smallest or largest value of a number field (the first of a tie). */
  async holder(
    viewer: Viewer | null,
    how: "smallest" | "largest",
    options: { field?: string; where?: unknown; search?: string } = {},
  ): Promise<{ id: number; title: string } | null> {
    const condition = ${self}.fitting(viewer, options.where, options.search);
    const field = options.field ?? "";
    if (COMPUTED.includes(field)) {
      let best: Record<string, unknown> | undefined;
      for (const row of await ${self}.computedRows(condition)) {
        const v = row[field];
        if (typeof v !== "number") continue;
        if (!best || (how === "largest" ? v > (best[field] as number) : v < (best[field] as number))) best = row;
      }
      return best ? { id: best.id as number, title: ${shownTitle(model, `best.${titleColumn}`)} } : null;
    }
    const column = Object.hasOwn(NUMBERS, field) ? NUMBERS[field] : undefined;
    if (!column) return null;
    const row = db
      .select({ id: ${n.table}.id, title: ${n.table}.${titleColumn} })
      .from(${n.table})
      .where(and(condition, isNotNull(finite(column))))
      .orderBy(how === "largest" ? desc(column) : asc(column), asc(${n.table}.id))
      .limit(1)
      .get();
    return row ? { id: row.id, title: ${shownTitle(model, "row.title")} } : null;
  },

  /**
   * The same number per value of a field (a choice, yes/no, a reference) or per month of a date:
   * \`[{ value, number }]\`, the most first.
   */
  async measureBy(
    viewer: Viewer | null,
    how: "count" | "sum" | "average" | "smallest" | "largest",
    by: string,
    options: { field?: string; where?: unknown; search?: string } = {},
  ): Promise<{ value: unknown; title?: string; number: number | null }[]> {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const split = Object.hasOwn(FILTERABLE, by) ? FILTERABLE[by] : undefined;
    if (!split || split.kind === "text" || split.kind === "number" || split.kind === "money")
      throw new BadInput(\`There is no field "\${by}" to split by. Fields: \${BY.join(", ")}.\`);
    const field = options.field ?? "";
    const money = MONEY.includes(field);
    const condition = ${self}.fitting(viewer, options.where, options.search);
    const amount = (n: number | null) => (n === null ? null : money ? n / 100 : n);
    const most = (a: { number: number | null }, b: { number: number | null }) => (b.number ?? 0) - (a.number ?? 0);
    // A reference's groups carry the referenced record's title beside its id.
    const named = (rows: { value: unknown; number: number | null }[]) => {
      if (split.kind !== "reference") return rows;
      const titles = titlesOf(viewer, by, rows.map((r) => r.value).filter((v): v is number => typeof v === "number"));
      return rows.map((r) => (titles.has(r.value) ? { value: r.value, title: titles.get(r.value), number: r.number } : r));
    };
    if (COMPUTED.includes(field)) {
      // Each record's month or value, then the computed numbers added up per group.
      const groups = new Map<unknown, unknown[]>();
      for (const row of await ${self}.computedRows(condition)) {
        const raw = row[split.kind === "reference" ? \`\${by}Id\` : by];
        const value = split.kind === "date" ? String(raw ?? "").slice(0, 7) || null : split.kind === "instant" ? (raw instanceof Date ? raw.toISOString().slice(0, 7) : null) : raw;
        groups.set(value, [...(groups.get(value) ?? []), row[field]]);
      }
      return named([...groups].map(([value, numbers]) => ({ value, number: amount(aggregate(numbers, how)) })).sort(most));
    }
    const key = split.kind === "date" ? sql<string>\`substr(\${split.column}, 1, 7)\` : split.kind === "instant" ? sql<string>\`strftime('%Y-%m', \${split.column} / 1000, 'unixepoch')\` : sql\`\${split.column}\`;
    const column = Object.hasOwn(NUMBERS, field) ? NUMBERS[field] : undefined;
    if (how !== "count" && !column)
      throw new BadInput(\`\${how} needs a number field: \${[...Object.keys(NUMBERS), ...COMPUTED].join(", ") || "there are none"}.\`);
    const pick = how === "count" || !column ? count() : { sum, average: avg, smallest: min, largest: max }[how](finite(column));
    return named(
      db
        .select({ value: key, number: pick })
        .from(${n.table})
        .where(condition)
        .groupBy(key)
        .all()
        .map((r) => ({ value: r.value, number: r.number === null ? null : amount(Number(r.number)) }))
        .sort(most),
    );
  },

  /**
   * The records that fit, with their computed fields worked out: for adding those up. At most
   * ${COMPUTED_ROWS.toLocaleString("en")}, so one call never reads a whole large table; more are refused with how to narrow them.
   */
  async computedRows(condition: SQL | undefined): Promise<Record<string, unknown>[]> {
    const rows = await db.query.${n.tableKey}.findMany({ where: condition,${withClause(listWith, " ").replace(/\n/g, "")} limit: ${COMPUTED_ROWS + 1} });
    if (rows.length > ${COMPUTED_ROWS})
      throw new BadInput("More than ${COMPUTED_ROWS.toLocaleString("en")} records to add up a computed field over: narrow them with where.");
    return rows.map((row) => ${formulas ? `${withFormulasName(model)}(row as never)` : "row"} as Record<string, unknown>);
  },

${
  titleColumn !== "id"
    ? `  /** The ${inert(n.pluralLabel.toLowerCase())} the viewer may read whose ${titleColumn} has the text: a few, for naming one. */
  named(viewer: Viewer | null, text: string): { id: number; title: string }[] {
    return db
      .select({ id: ${n.table}.id, title: ${n.table}.${titleColumn} })
      .from(${n.table})
      .where(and(${self}.readable(viewer), contains([${n.table}.${titleColumn}], text)))
      .limit(6)
      .all()
      .map((row) => ({ id: row.id, title: ${shownTitle(model, "row.title")} }));
  },

  /** Every ${titleColumn} the viewer may read (at most 2,000): the nearest when a name fits none. */
  titles(viewer: Viewer | null): string[] {
    return db
      .select({ title: ${n.table}.${titleColumn} })
      .from(${n.table})
      .where(${self}.readable(viewer))
      .limit(2000)
      .all()
      .map((row) => ${shownTitle(model, "row.title")});
  },

`
    : ""
}  /** Why \`where\` found none when it names a text no record has: the field's nearest values. */
  whyNone(viewer: Viewer | null, where: unknown): string | undefined {
    if (!where || typeof where !== "object") return undefined;
    for (const [name, v] of Object.entries(where)) {
      const field = Object.hasOwn(FILTERABLE, name) ? FILTERABLE[name] : undefined;
      if (field?.kind !== "text" || (typeof v !== "string" && typeof v !== "number")) continue;
      const values = db
        .selectDistinct({ v: sql<string>\`\${field.column}\` })
        .from(${n.table})
        .where(and(${self}.readable(viewer), isNotNull(field.column)))
        .limit(2000)
        .all()
        .map((row) => String(row.v));
      const asked = String(v);
      if (values.length && !values.some((x) => x.toLowerCase().includes(asked.toLowerCase())))
        return \`No ${templateText(n.label.toLowerCase())} has "\${asked}" in \${name}; the nearest: \${nearest(asked, values).join(", ")}.\`;
    }
    return undefined;
  },

  /** The condition for records the viewer may read that fit \`where\` and \`search\`. */
  fitting(viewer: Viewer | null, where?: unknown, search?: string) {
    return and(
      ${self}.readable(viewer),
      whereOf(FILTERABLE, where, ${signedIn ? `viewer ? ${mineCondition(model, n)} : undefined, viewer?.id` : "undefined, undefined"}, {${namedRefs.join(", ")}}),
      // Every word somewhere in the texts ("ship lamp" finds "ship's lamp").
      ...wordsOf(search).map(${wordCode}),
    );
  },
`;
}

/** What a conversation's read marks read of its record's model (conversation.md §2). */
interface ThreadBlock {
  model: ModelIR;
  t: Texts;
  n: ReturnType<typeof names>;
  reads: string;
  threadTarget: ModelIR;
  threadRef: ReturnType<typeof references>[number];
}

/** The read marks of a record whose page shows a conversation: markRead, threadCounts and unread. */
function threadFunctions(c: ThreadBlock): string {
  const { n, reads, threadTarget, threadRef } = c;
  // Who wrote a message, so the viewer's own are not unread to them: its owner column when that
  // holds a user (the creator too, for a message owned through its case), else its author field
  // when that is one; an address owner says whose a message is, not who wrote it.
  const author = threadBindings(threadTarget).author;
  const writer = !addressOwned(threadTarget)
    ? ownerKey(threadTarget)
    : author?.type.kind === "relation"
      ? `${author.name}Id`
      : undefined;
  // The messages the viewer may read, as their own model reads them (its read rule, the trash, a
  // show window): a count or an unread mark tells nothing of the others.
  const readable = `${threadTarget === c.model ? n.data : names(threadTarget, c.t).data}.readable(viewer)`;
  const kept = (first: string[]) => `and(${[...first, readable].join(", ")})`;
  return `
  /** Marks the ${inert(n.label.toLowerCase())}'s conversation read for the viewer, now. */
  markRead(viewer: Viewer | null, id: number): void {
    if (!viewer) return;
    db.insert(${reads})
      .values({ userId: viewer.id, recordId: id, readAt: new Date() })
      .onConflictDoUpdate({ target: [${reads}.userId, ${reads}.recordId], set: { readAt: new Date() } })
      .run();
  },

  /** Each ${inert(n.label.toLowerCase())}'s messages, and how many the viewer has not read: a message is read once they opened the conversation after it, and their own always. */
  threadCounts(viewer: Viewer | null, ids: number[]): Record<number, { count: number; unread: number }> {
    const counts: Record<number, { count: number; unread: number }> = {};
    if (!ids.length) return counts;
    const target = ${tableRef(threadTarget)};
    const parent = target.${dataKey(threadRef)};
    const theirs = ${kept(["inArray(parent, ids)"])};
    // Counted in the query, a group per record: its messages, then those after the viewer's mark.
    for (const r of db.select({ parent, n: count() }).from(target).where(theirs).groupBy(parent).all())
      if (r.parent !== null) counts[r.parent] = { count: r.n, unread: 0 };
    if (!viewer) return counts;
    const unread = db
      .select({ parent, n: count() })
      .from(target)
      .leftJoin(${reads}, and(eq(${reads}.recordId, parent), eq(${reads}.userId, viewer.id)))
      .where(and(theirs,${writer ? ` or(isNull(target.${writer}), ne(target.${writer}, viewer.id)),` : ""} gt(target.createdAt, sql\`coalesce(\${${reads}.readAt}, 0)\`)))
      .groupBy(parent)
      .all();
    for (const r of unread) if (r.parent !== null && counts[r.parent]) counts[r.parent].unread = r.n;
    return counts;
  },

  /** The ${inert(n.pluralLabel.toLowerCase())} with a message the viewer has not read, as a list's condition. */
  unread(viewer: Viewer | null): SQL {
    if (!viewer) return sql\`false\`;
    const target = ${tableRef(threadTarget)};
    // Not correlated: a list's relational query names the outer table its own way.
    const fresh = db
      .select({ id: target.${dataKey(threadRef)} })
      .from(target)
      .leftJoin(${reads}, and(eq(${reads}.recordId, target.${dataKey(threadRef)}), eq(${reads}.userId, viewer.id)))
      .where(and(${kept([`isNotNull(target.${dataKey(threadRef)})`]).replace(/^and\((.*)\)$/, "$1")},${writer ? ` or(isNull(target.${writer}), ne(target.${writer}, viewer.id)),` : ""} gt(target.createdAt, sql\`coalesce(\${${reads}.readAt}, 0)\`)));
    return inArray(${n.table}.id, fresh) as SQL;
  },
`;
}

/** What a model's articles pages read of it. */
interface ArticlesBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  articleDates: string[];
  /** Whether people sign in, so a record has its owner. */
  hasOwner: boolean;
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
}

/** An articles page's reads: a page of articles in its order, and one with those either side. */
function articleFunctions(c: ArticlesBlock): string {
  const { model, n, ir, articleDates, hasOwner, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  const byDate = [...new Set(articleDates.filter(Boolean))].sort().map((d) => keyOf(model, d));
  const atKeys = [
    ...new Set(
      ir.pages.flatMap((p) =>
        p.pattern.kind === "articles" && p.pattern.model === model.name && p.pattern.address
          ? [keyOf(model, p.pattern.address)]
          : [],
      ),
    ),
  ].sort();
  const keysOf = (keys: string[]) => keys.map((k) => JSON.stringify(k)).join(" | ");
  const byParam = byDate.length ? `by: ${keysOf(byDate)} | undefined, ` : "";
  const byArg = byDate.length ? "by, " : "";
  const atParam = atKeys.length ? `at: ${keysOf(atKeys)} | undefined, ` : "";
  // A public article looked at another time is previewed as its visitors get it (show-window.md §6).
  const seen = looks(ir);
  const kept = (where: string) => (seen ? `and(only, ${where})` : where);
  return `
  /** The ${inert(n.pluralLabel.toLowerCase())} the viewer may read for an articles page that fit \`where\`: newest first${byDate.length ? " by `by` (none last)" : ""}, then by creation, or the other way round. */
  async articleRows(viewer: Viewer | null, where: SQL | undefined, newest: boolean, ${byParam}limit: number, offset = 0${byDate.length ? ", reverse = false" : ""}) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: and(${self}.readable(viewer), ${model.window ? `${self}.reading(viewer), ` : ""}where),${withClause(listWith, "      ")}
      orderBy: (t, { asc, desc }) => {
        const o = newest ? desc : asc;
        return [${byDate.length ? "...(by ? [dateOrder(t[by], newest, reverse)] : []), " : ""}o(t.id)];
      },
      limit,
      offset,
    }));${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return ")}
  },
  /** An article by its address (${atKeys.length ? "the page's `at` field, else " : ""}its number), with the ones just newer and older in the page's order${seen ? "; `visitors` for a public page, previewed as visitors get it while a person looks at another time (show-window.md §6)" : ""}. */
  async around(viewer: Viewer | null, ${byParam}${atParam}address: string${seen ? ", visitors = false" : ""}) {
    const t = ${n.table};
    const id = /^[1-9]\\d*$/.test(address) ? Number(address) : 0;
    const named = ${atKeys.length ? `at ? or(eq(t[at], address), and(or(isNull(t[at]), eq(t[at], "")), eq(t.id, id))) : eq(t.id, id)` : "eq(t.id, id)"};
    ${seen ? `const only = visitors ? ${self}.previewed(viewer) : undefined;\n    ` : ""}const [row] = await ${self}.articleRows(viewer, ${kept("named")}, true, ${byArg}1);
    if (!row) return null;${
      byDate.length
        ? `
    const when = (by ? row[by] : null) as string | Date | null;
    const blank = by ? dateValue(t[by]) : undefined;
    // Newer: a later date, or the same and made later. Undated articles stay together at the end.
    const newer = !by || !blank ? gt(t.id, row.id) : when == null || when === "" ? or(isNotNull(blank), gt(t.id, row.id)) : or(gt(t[by], when as never), and(eq(t[by], when as never), gt(t.id, row.id)));
    const older = !by || !blank ? lt(t.id, row.id) : when == null || when === "" ? and(isNull(blank), lt(t.id, row.id)) : or(lt(t[by], when as never), and(eq(t[by], when as never), lt(t.id, row.id)), isNull(blank));`
        : `
    const newer = gt(t.id, row.id);
    const older = lt(t.id, row.id);`
    }
    const [[next], [previous]] = await Promise.all([
      ${self}.articleRows(viewer, ${kept("newer")}, false, ${byArg}1${byDate.length ? ", 0, true" : ""}),
      ${self}.articleRows(viewer, ${kept("older")}, true, ${byArg}1),
    ]);
${
  seen
    ? `    const as = <R extends typeof row | undefined>(r: R) => (r && visitors ? ${self}.asVisitors(viewer, [r])[0] : r) as R;
    return { row: as(row), newer: as(next), older: as(previous)${hasOwner ? `, owner: ${ownerOf(model, n)}` : ""} };`
    : "    return { row, newer: next, older: previous };"
}
  },`;
}

/** What a list's filter on a model's records reads of it (A 208). */
interface PickBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  titleColumn: string;
}

/** A list's filter on these records: how many the viewer may read, and those whose title has the text. */
function pickFunctions(c: PickBlock): string {
  const { model, n, ir, titleColumn } = c;
  const self = n.data;
  return `  /**
   * For a list's filter on them: up to twenty the viewer may read whose ${titleColumn} has the text, or
   * those of the ids given (a filter's chosen ones, named), by ${titleColumn}; one the viewer may not read
   * is not there.
   */
  pick(viewer: Viewer | null, text: string, ids?: number[]): { value: string; label: string }[] {
    if (readScope(${n.access}.read, viewer) === "none" || ids?.length === 0) return [];
    if (ids && ids.length > 100) throw new BadInput(w.relatedLimit(100));
${
  composedName(model)
    ? `    // Names are computed only after hiding references the viewer cannot read.
    const choices: { value: string; label: string }[] = [];
    let before: number | undefined;
    for (;;) {
      const batch = db.query.${n.tableKey}.findMany({
        where: and(${self}.readable(viewer), ids ? inArray(${n.table}.id, ids) : undefined, before === undefined ? undefined : lt(${n.table}.id, before)),
        ...${nameColumns(ir, model)},
        orderBy: (t, { desc }) => [desc(t.id)], limit: 200,
      }).sync();
      for (const row of ${self}.shownRefs(viewer, batch)) {
        const label = ${nameFunction(model)}(row);
        if (ids || label.toLowerCase().includes(text.toLowerCase())) choices.push({ value: String(row.id), label });
        if (!ids && choices.length === 20) return choices;
      }
      if (batch.length < 200) return choices;
      before = batch[batch.length - 1].id;
    }`
    : `    return db
      .select({ id: ${n.table}.id, title: ${n.table}.${titleColumn} })
      .from(${n.table})
      .where(and(${self}.readable(viewer), ids ? inArray(${n.table}.id, ids) : contains([${n.table}.${titleColumn}], text)))
      .orderBy(asc(${n.table}.${titleColumn}))
      .limit(ids ? ids.length : 20)
      .all()
      .map((row) => ({ value: String(row.id), label: ${shownTitle(model, "row.title")} }));`
}
  },

`;
}

/** What the constants of a model read a page at a time read of it (assistant.md §3). */
interface PagedBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  t: Texts;
  stored: FieldIR[];
}

/** What `where`, `sort`, `measure` and `measureBy` may name, for a model read a page at a time. */
function pagedConstants(c: PagedBlock): string {
  const { model, n, ir, t, stored } = c;
  const self = n.data;
  const filterable = stored.map((f) => {
    const column = `${n.table}.${dataKey(f)}`;
    if (f.type.kind === "choice")
      return `${f.name}: { kind: "choice", column: ${column}, values: ${JSON.stringify(f.type.values)} }`;
    if (f.type.kind === "relation") {
      const target = f.type.model;
      // A person by their name, which a signed-in viewer sees anyway; a record of another kind by
      // its title only through that kind's named(), among the records the viewer may read.
      const title =
        target === USER_MODEL
          ? `, title: { table: schema.user, column: schema.user.${relatedTitle(ir, target)} }`
          : "";
      return `${f.name}: { kind: "reference", column: ${column}${title} }`;
    }
    const name = f.type.kind === "scalar" ? f.type.name : "string";
    const kind =
      name === "int" || name === "decimal"
        ? "number"
        : name === "money"
          ? "money"
          : name === "date"
            ? "date"
            : name === "datetime"
              ? "instant"
              : name === "bool"
                ? "bool"
                : "text";
    return `${f.name}: { kind: "${kind}", column: ${column} }`;
  });
  const numeric = stored.filter(
    (f) => f.type.kind === "scalar" && ["int", "decimal", "money"].includes(f.type.name),
  );
  // Computed number fields (an invoice's total): worked out in the app, so added up there too.
  const computedNumbers = model.fields.filter(
    (f) =>
      f.formula && f.type.kind === "scalar" && ["int", "decimal", "money"].includes(f.type.name),
  );
  // The references measureBy can name its groups by: those whose model has a title.
  const titled = references(model)
    .map((f) => ({ f, target: modelNamed(ir, f.type.model) }))
    .map(({ f, target }) => ({ f, target, title: titleField(target) }))
    .filter(({ title }) => title !== "id");
  return `
/** What \`where\` may name, and how: the stored fields, by kind. */
const FILTERABLE: Record<string, Filterable> = {
${filterable.map((f) => `  ${f},`).join("\n")}
};

/** What the records can be sorted by. */
const SORTABLE = { ${["id", ...stored.filter((f) => f.type.kind !== "relation").map((f) => f.name), "createdAt"].map((k) => `${k}: ${n.table}.${k}`).join(", ")} };

/** The number fields \`measure\` adds up; amounts are stored in cents. */
const NUMBERS: Record<string, AnyColumn> = { ${numeric.map((f) => `${f.name}: ${n.table}.${f.name}`).join(", ")} };
const MONEY: string[] = ${JSON.stringify([...numeric, ...computedNumbers].filter((f) => f.type.kind === "scalar" && f.type.name === "money").map((f) => f.name))};

/** Computed number fields \`measure\` adds up from the records themselves. */
const COMPUTED: string[] = ${JSON.stringify(computedNumbers.map((f) => f.name))};

/** The titles of the referenced records \`measureBy\` splits by, to name its groups. */
function titlesOf(${titled.length ? "viewer" : "_viewer"}: Viewer | null, ${titled.length ? "by" : "_by"}: string, ${titled.length ? "ids" : "_ids"}: number[]): Map<unknown, string> {
  switch (${titled.length ? "by" : "_by"}) {${titled
    .map(
      ({ target, f, title }) => `
    case "${f.name}":
      return new Map(byParts(ids, (part) => db.select({ id: ${tableRef(target)}.id, title: ${tableRef(target)}.${title} }).from(${tableRef(target)}).where(and(inArray(${tableRef(target)}.id, part), ${target === model ? self : names(target, t).data}.readable(viewer))).all()).map((r) => [r.id, String(r.title)]));`,
    )
    .join("")}
    default:
      return new Map();
  }
}

/** What \`measureBy\` may split by: choices, yes/no, references, and dates by month. */
const BY: string[] = ${JSON.stringify(stored.filter((f) => f.type.kind === "choice" || f.type.kind === "relation" || (f.type.kind === "scalar" && ["bool", "date", "datetime"].includes(f.type.name))).map((f) => f.name))};
`;
}

/** What the choices of fields that refer to a model read of it. */
interface OptionsBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  ux: UxIR;
  titleColumn: string;
  lined: boolean;
}

/** Its User fields that a person may set, but whose record it is, which has a rule of its own (ownerFor). */
export const chosenPeople = (model: ModelIR): FieldIR[] =>
  userFields(model).filter((f) => f.name !== model.ownedBy && !f.formula);

/** What refuses a person the viewer may not choose, wherever the record is written (record-rules.md §6). */
function peopleCheck(model: ModelIR, n: ReturnType<typeof names>): string {
  const mine = chosenPeople(model).filter((f) => f.defaultMe);
  return `
  /**
   * Refuses another person than the record has (\`before\`) from anyone who may not choose one: only a
   * role that may change everyone's, the app and your own code do (record-rules.md §6).
   */
  checkPeople(viewer: Viewer | null, values: object, before?: object): void {
    if (viewer && (viewer.system || ${n.access}.write.roles.includes(viewer.role) || ownCode(viewer))) return;
    personKept(values, PEOPLE, before${mine.length ? `, { ${mine.map((f) => `${dataKey(f)}: personOf(viewer)`).join(", ")} }` : ""});
  },`;
}

/** The people its User fields can hold (T3261): the forms ask for an assignee, a filter for the owner too. */
function peopleFunction(model: ModelIR, n: ReturnType<typeof names>): string {
  return userFields(model).length
    ? `
  /**
   * The people its User fields can hold, for a viewer who may change everyone's
   * ${inert(n.pluralLabel.toLowerCase())} and whose address is proven; null for anyone else, who gets no names (T3261).
   */
  people(viewer: Viewer | null) {
    return allows(${n.access}.write, viewer) && !!(viewer?.system || viewer?.proven) ? userChoices(viewer) : null;
  },
`
    : "";
}

/** The choices for fields that refer to these records, and those whose title has a text. */
function optionsFunctions(c: OptionsBlock): string {
  const { model, n, ir, ux, titleColumn, lined } = c;
  const self = n.data;
  return `${
    titleColumn === "id"
      ? ""
      : `
  /**
   * The ${inert(n.pluralLabel.toLowerCase())} the viewer may read whose ${titleColumn} contains the text: a search of records that
   * refer to them finds them only among these. A query for that search's own, however many they are.
   */
  titled(viewer: Viewer | null, text: string) {
    return db
      .select({ id: ${n.table}.id })
      .from(${n.table})
      .where(and(contains([${n.table}.${titleColumn}], text), ${self}.readable(viewer)));
  },
`
  }
  /** Choices for fields that refer to a ${inert(n.label.toLowerCase())}: the ones the viewer may read. */
${
  composedName(model) || lined
    ? `  async options(viewer: Viewer | null, page?: { id?: number; text: string; offset: number }) {
    if (readScope(${n.access}.read, viewer) === "none") return [];
    // Named by its parts (record-names.md), with the line under the name a picker shows: ordered
    // by the first part's value.
    // Through shownRefs: a part the viewer may not read names nothing here either.
    const rows = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: and(${self}.readable(viewer), page?.id ? eq(${n.table}.id, page.id) : undefined),
      ...${nameColumns(ir, model, "", linesParts(ir, ux, model))},
      ...(page ? { orderBy: ${n.table}.id, limit: 200, offset: page.offset } : {}),
    }));
    return sortRows(
      rows.map((row) => ({ value: row.id, label: ${composedName(model) ? `${nameFunction(model)}(row)` : titleColumn === "id" ? `\`${templateText(n.label)} #\${row.id}\`` : `String(row.${titleColumn} ?? \`${templateText(n.label)} #\${row.id}\`)`}, first: ${composedName(model) ? firstPart(model, ir) : titleColumn === "id" ? "row.id" : `row.${titleColumn} ?? null`}${lined ? `, detail: ${linesFunction(model)}(row).subtitle` : ""} })),
      "first",
    ).map(({ value, label${lined ? ", detail" : ""} }) => ({ value, label${lined ? ", detail" : ""} }));
  },
`
    : `  options(viewer: Viewer | null, page?: { id?: number; text: string; offset: number }) {
    if (readScope(${n.access}.read, viewer) === "none") return [];
    const label = ${
      titleColumn === "id"
        ? `sql<string>\`'${sqlText(n.label)} #' || \${${n.table}.id}\``
        : model.fields.find((f) => f.name === titleColumn)?.required
          ? `${n.table}.${titleColumn}`
          : // An optional title: the record's number where it is empty, so every choice has a name.
            `sql<string>\`coalesce(\${${n.table}.${titleColumn}}, '${sqlText(n.label)} #' || \${${n.table}.id})\``
    };
    const choices = db
      .select({ value: ${n.table}.id, label })
      .from(${n.table})
      .where(and(${self}.readable(viewer), page?.id ? eq(${n.table}.id, page.id) : page?.text ? has(label, page.text) : undefined))
      .orderBy(${titleColumn === "id" ? `${n.table}.id` : `asc(${n.table}.${titleColumn}), ${n.table}.id`});
    return page ? choices.limit(200).offset(page.offset).all() : choices.all();
  },
`
}`;
}

/** What a model's delete functions read of it. */
interface DeleteBlock extends DataBlock {
  ir: SpecIR;
  capacity: ModelIR["capacity"];
  deadlineOf: (key: "closes" | "cancelUntil", perId: string) => string;
  group: GroupEdge[];
  together: boolean;
  dataOf: (m: ModelIR) => string;
  trashing: boolean;
  selectOwner: string;
  rowOwner: string;
  titleKey: string;
  tell: (what: string, record: string, before?: string) => string;
  sends: boolean;
  dropPictures: (after: (key: string) => string, afterList: (key: string) => string) => string;
  needed: ModelIR[];
  /** A list closed by its record: this model's, or one it is in (data/closed.ts). */
  guarded: boolean;
  /** What a delete empties (clearedList), if anything. */
  cleared: string;
}

/** remove and removeMany: a record, or the chosen ones, to the trash or gone, with what goes with them. */
function deleteFunctions(c: DeleteBlock): string {
  const { model, n, signedIn, ir, capacity, deadlineOf, group, together, dataOf, trashing } = c;
  const { selectOwner, rowOwner, titleKey, tell, sends, dropPictures, closes, needed } = c;
  const self = n.data;
  const titleOf = (row: string, id: string) =>
    titleField(model) === "id" ? `\`#\${${id}}\`` : `String(${row}.${titleField(model)} ?? ${id})`;
  // From cancelUntil on (docs/design/booking.md §6), only a role that deletes everyone's records
  // deletes one: the same check for one record and for many (T819).
  // Closed to its owner (appointments.md §10), read in the delete's own transaction.
  const closedCheck = (indent: string, grant = "") =>
    closes
      ? `\n${indent}if (${grant}${closes.stops(`${n.access}.delete`, "current")}) throw new Conflict("change-closed");`
      : "";
  const cancelCheck = (id: string, indent: string) =>
    capacity?.cancelUntil
      ? `
${indent}if (!(!!viewer && (!!viewer.system || ${n.access}.delete.roles.includes(viewer.role)))) {
${indent}  const perId = tx.select({ p: ${n.table}.${capacity.per}Id }).from(${n.table}).where(eq(${n.table}.id, ${id})).get()?.p;
${indent}  const cancelUntilAt = perId == null ? undefined : ${deadlineOf("cancelUntil", "perId")};
${indent}  if (cancelUntilAt && now().getTime() >= cancelUntilAt.getTime()) throw new Conflict("cancel-closed");
${indent}}`
      : "";
  const groupCheck = (id: string, row: string, indent: string) =>
    group.length
      ? `${indent}const used = usedBy(tx, ${id}, ${titleOf(row, id)});\n${indent}if (used${together ? " && !together" : ""}) throw new Conflict(\`in-use:\${JSON.stringify(used)}\`);\n`
      : "";
  // The group goes with the root, level by level: each member's records that point to it, then
  // those that point to them (found by the group's mark), with the same time and mark.
  const groupTrash = (id: string, indent: string) =>
    together && group.length
      ? `\n${indent}if (used) {\n${indent}  const tag = \`${model.name}:\${${id}}\`;\n${group
          .map((e) => {
            const te = tableRef(modelNamed(ir, e.model));
            const tp = tableRef(modelNamed(ir, e.from));
            const fits =
              e.depth === 1
                ? `eq(${te}.${e.via}Id, ${id})`
                : `inArray(${te}.${e.via}Id, tx.select({ id: ${tp}.id }).from(${tp}).where(eq(${tp}.deletedWith, tag)))`;
            return `${indent}  ${dataOf(modelNamed(ir, e.model))}.trashWith(tx, viewer, ${fits}, tag, when);\n`;
          })
          .join("")}${indent}}`
      : "";
  // What requires a record as it is now (needed.server.ts). For good, it is looked at again once
  // they are gone. Into the trash, a kind that cannot go along refuses first, the others once all is there.
  const its = needsOf(ir, model.name);
  const kinds = [...new Set(its.map((x) => x.model))];
  const along = kinds.filter((m) => m === model || group.some((e) => e.model === m.name));
  // One in a closed list goes along with nothing, so it refuses first whatever its kind.
  const stay = kinds
    .filter((m) => !along.includes(m) || its.some((x) => x.closed && x.model === m))
    .map((m) => m.name);
  // A closed list's records stay, and so does the record that closes it while it has any (closed-lines.md).
  // Nor does a paid record, or one its amount adds up, go for whoever is held to it (payments.md §4.8).
  const paid = paidFor(ir, model);
  const kept = paid.self || paid.listed;
  const whole = (ids: string, indent: string) =>
    `${c.guarded ? `${indent}keepWhole(tx, ${JSON.stringify(model.name)}, ${ids});\n` : ""}${kept ? `${indent}keepPaid(tx, viewer, ${JSON.stringify(model.name)}, ${ids});\n` : ""}`;
  const keepBefore = (ids: string) =>
    !needed.length
      ? ""
      : !trashing
        ? `\n      const needs = whatNeeds(tx, [[${JSON.stringify(model.name)}, ${ids}]]);`
        : stay.length
          ? `\n      keepNeeded(tx, ${JSON.stringify(model.name)}, ${ids}${along.length ? `, ${literal(stay)}` : ""});`
          : "";
  const keepAfter = (ids: string, tagged: (column: string) => string) =>
    !needed.length
      ? ""
      : !trashing
        ? "\n      keepFilled(tx, needs);"
        : needed
            .map((m) => {
              const tm = tableRef(m);
              if (m === model)
                return along.length
                  ? `\n      keepNeeded(tx, ${JSON.stringify(m.name)}, ${ids});`
                  : "";
              return together
                ? `\n      keepNeeded(tx, ${JSON.stringify(m.name)}, tx.select({ id: ${tm}.id }).from(${tm}).where(${tagged(`${tm}.deletedWith`)}));`
                : "";
            })
            .join("");
  const goneBy = (id: string) =>
    trashing
      ? `tx.update(${n.table}).set({ deletedAt: when, deletedBy: personOf(viewer) }).where(and(eq(${n.table}.id, ${id}), isNull(${n.table}.deletedAt))).returning().get()`
      : `tx.delete(${n.table}).where(eq(${n.table}.id, ${id})).returning().get()`;
  const goneAction = trashing ? "trashed" : "deleted";
  const nameBefore = (id: string, indent: string) =>
    composedName(model)
      ? `${indent}const named = tx.query.${n.tableKey}.findFirst({ where: eq(${n.table}.id, ${id}), ...${nameColumns(ir, model)} }).sync();
${indent}const title = named ? ${nameFunction(model)}(${self}.shownRefs(viewer, [named])[0] ?? named) : String(${id});
`
      : "";
  const auditTitle = composedName(model)
    ? "title"
    : longTitle(model)
      ? `titleOf(gone.${titleKey})`
      : `gone.${titleKey}`;

  // With the title, for the facts a refused delete carries.
  const selectTitled =
    group.length && titleField(model) !== "id"
      ? selectOwner.replace("{ ", `{ ${titleField(model)}: ${n.table}.${titleField(model)}, `)
      : selectOwner;
  // The keys a closed record is known by, beside its owner and title.
  const selectMany = [
    ...(closes?.keys ?? []).filter((k) => !selectTitled.includes(` ${k}: `)),
  ].reduce(
    (s, k) => s.replace("{ ", `{ ${k}: ${n.table}.${k}, `),
    selectTitled.replace("{ ", `{ id: ${n.table}.id, `),
  );
  return `
  /** Deletes the record; \`together\` takes the records that point to it along to the trash (delete-together.md). */
  async remove(viewer: Viewer | null, id: number, together = false, seen?: number${closes ? ", byGrant = false" : ""}): Promise<void> {
    await ${self}.removeNow(viewer, id, together, seen${closes ? ", byGrant" : ""}).after();
  },

  /** remove, at once: what follows once it is committed. Inside another transaction it is a part of that one (together.server.ts). */
  removeNow(viewer: Viewer | null, id: number, ${together && group.length ? "" : "_"}together = false, seen?: number${closes ? ", byGrant = false" : ""}) {
    const row = db
      .select(${selectTitled})
      .from(${n.table})
      .where(and(eq(${n.table}.id, id), ${self}.readable(viewer)))
      .get();
    if (!row) throw new AccessDenied(viewer !== null);
    check(${n.access}.delete, viewer, ${rowOwner});
    try {
      db.transaction((tx) => {
        // Read again in the change itself: a record that left the viewer's reach meanwhile is refused.
        const current = tx.select().from(${n.table}).where(and(eq(${n.table}.id, id), ${self}.readable(viewer))).get();
        if (!current) throw new AccessDenied(viewer !== null);
        // A delete from the record's page, refused when the record changed since the page showed it.
        if (seen !== undefined && current.updatedAt.getTime() !== seen) throw new BadInput(w.changedSinceShown);${signedIn ? `\n        check(${n.access}.delete, viewer, ${ownerOf(model, n, "current")});` : ""}${closedCheck("        ", "!byGrant && ")}${cancelCheck("id", "        ")}
${whole("[id]", "        ")}${needed.length ? `${keepBefore("[id]").replace("\n      ", "        ")}${keepBefore("[id]") ? "\n" : ""}` : ""}${groupCheck("id", "row", "        ")}${trashing ? "        const when = new Date();\n" : ""}${nameBefore("id", "        ")}        const gone = ${goneBy("id")};
        if (gone) {
          audit(tx, viewer, { action: "${goneAction}", model: "${model.name}", record: id, title: ${auditTitle} });${tell('"deleted"', "gone").replace("\n        ", "\n          ")}${sends ? `\n          ${trashing ? `endLinks(tx, viewer, "${model.name}", id, "trashed");` : `removeCopies(tx, "${model.name}", id);`}` : ""}${groupTrash("id", "          ")}
        }${keepAfter("[id]", (c) => `eq(${c}, \`${model.name}:\${id}\`)`).replaceAll("\n      ", "\n        ")}
      });
    } catch (error) {
      throw refusal(error);
    }
    return {
      row: undefined,
      after: async () => {
${
  trashing
    ? ""
    : dropPictures(
        () => "undefined",
        () => "([] as string[])",
      ).replace(/^ {4}/gm, "        ")
}        await afterDelete("${model.name}", id, viewer);
      },
    };
  },

  /**
   * Deletes the chosen records the viewer may delete, all or none (one still in use stops them
   * all, and is named); the others are skipped.
   */
  async removeMany(viewer: Viewer | null, ids: number[], ${together && group.length ? "" : "_"}together = false): Promise<{ deleted: number; skipped: number }> {
    const ${closes ? "found" : "rows"} = db
      .select(${signedIn ? selectMany : selectTitled})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, ids), ${self}.readable(viewer)))
      .all()
      .filter(${signedIn ? "(row)" : "()"} => allows(${n.access}.delete, viewer, ${rowOwner}));${
        closes
          ? `
    // One closed to its owner is skipped as one they may not delete; nothing else chosen, it is said.
    const rows = found.filter((row) => !${closes.stops(`${n.access}.delete`, "row")});
    if (found.length && !rows.length) throw new Conflict("change-closed");`
          : ""
      }
    db.transaction((tx) => {${trashing ? "\n      const when = new Date();" : ""}${c.guarded || kept ? `\n${whole("rows.map((row) => row.id)", "      ").trimEnd()}` : ""}${keepBefore("rows.map((row) => row.id)")}
      for (const row of rows)
        try {
          // Read again in the change itself, as one record's delete is: one that left the
          // viewer's reach meanwhile is refused, and so is one past its deadline (T819).
          const current = tx.select().from(${n.table}).where(and(eq(${n.table}.id, row.id), ${self}.readable(viewer))).get();
          if (!current) throw new AccessDenied(viewer !== null);${signedIn ? `\n          check(${n.access}.delete, viewer, ${ownerOf(model, n, "current")});` : ""}${closedCheck("          ")}${cancelCheck("row.id", "          ")}
${groupCheck("row.id", "row", "          ")}${nameBefore("row.id", "          ")}          const gone = ${goneBy("row.id")};
          if (gone) {
            audit(tx, viewer, { action: "${goneAction}", model: "${model.name}", record: row.id, title: ${auditTitle} });${tell('"deleted"', "gone").replace("\n        ", "\n            ")}${sends ? `\n            ${trashing ? `endLinks(tx, viewer, "${model.name}", row.id, "trashed");` : `removeCopies(tx, "${model.name}", row.id);`}` : ""}${groupTrash("row.id", "            ")}
          }
        } catch (error) {
          const refused = refusal(error);
          throw refused instanceof Conflict && refused.message === "in-use" ? new Conflict(\`in-use:\${row.id}\`) : refused;
        }${keepAfter("rows.map((row) => row.id)", (c) => `inArray(${c}, rows.map((row) => \`${model.name}:\${row.id}\`))`)}
    });
    for (const row of rows) {
${
  trashing
    ? ""
    : dropPictures(
        () => "undefined",
        () => "([] as string[])",
      ).replace(/^ {4}/gm, "      ")
}      await afterDelete("${model.name}", row.id, viewer);
    }
    return { deleted: rows.length, skipped: new Set(ids).size - rows.length };
  },${
    c.cleared
      ? `

  /**
   * What would show no ${inert(n.label.toLowerCase())} once the chosen ones the viewer may delete are gone, counted by kind,
   * for the question before the delete (docs/design/delete-together.md).
   */
  cleared(viewer: Viewer | null, chosen: number[]): Cleared[] {
    const ids = db
      .select(${signedIn ? selectMany : `{ id: ${n.table}.id }`})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, chosen), ${self}.readable(viewer)))
      .all()
      .filter(${signedIn ? "(row)" : "()"} => allows(${n.access}.delete, viewer, ${rowOwner})${closes ? ` && !${closes.stops(`${n.access}.delete`, "row")}` : ""})
      .map((row) => row.id);${
        group.length
          ? `
    // One that others need is asked about, or refused, with all the facts: these among them.
    const [one] = ids;
    if (one !== undefined && ids.length === 1 && db.transaction((tx) => usedBy(tx, one, ""))) return [];`
          : ""
      }
    return clearing([
${c.cleared}
    ]);
  },`
      : ""
  }`;
}

/** What a model's read rule reads of it. */
interface ReadBlock extends DataBlock {
  access: ReturnType<typeof modelAccess>;
  held: string[];
}

/** readable, and the unheld and scoped it is made of: the condition for the records the viewer may read. */
function readFunctions(c: ReadBlock): string {
  const { model, n, signedIn, access, held } = c;
  const self = n.data;
  // Visitors (and anyone reading only because it is public) read the records the public
  // condition fits; an owner reads their own too.
  const publicWhere = access.read.where
    ? `and(${Object.entries(access.read.where)
        .map((entry) => fits(n.table, entry, model))
        .join(", ")})`
    : undefined;
  // What the viewer reads as their own: through the record one step away for a through owner
  // (support-portal-path.md §2); a capacity's own and the rest stay the creator's.
  const readOwn = model.ownerKind === "through" ? `${n.data}.own(viewer)` : ownCondition(model, n);
  const ownOrPublic = !signedIn
    ? "sql`false`"
    : publicWhere && access.read.owner
      ? `scope === "own" && viewer ? or(${readOwn}, ${publicWhere}) : sql\`false\``
      : `scope === "own" && viewer ? ${readOwn} : sql\`false\``;
  return `  /** A condition for the ${inert(n.pluralLabel.toLowerCase())} the viewer may read. */
  readable(viewer: Viewer | null) {${
    model.trash || held.length || model.heldByPayment || model.window
      ? `
${model.trash ? "    // What is in the trash is gone to every reader (docs/design/trash.md).\n" : ""}${model.window ? "    // Outside its window a record is only for those who may change it (docs/design/show-window.md §4).\n" : ""}${held.length ? "    // A record waiting for its required file to be approved is its owner's and the reviewers' only (docs/design/file-review.md).\n" : ""}${model.heldByPayment ? "    // A record held for its payment is not there yet for anyone (payments.md §3.2).\n" : ""}    return and(${model.trash ? `isNull(${n.table}.deletedAt), ` : ""}${model.heldByPayment ? `isNull(${n.table}.payHeldAt), ` : ""}${held.length ? `${self}.unheld(viewer), ` : ""}${model.window ? `${self}.shown(viewer), ` : ""}${self}.scoped(viewer));
  },${
    model.window
      ? `

  /**
   * Records on show at the request's time, and every record the viewer may change (the update
   * rule, weighed per record: their own where they change only their own). The read scope still
   * applies to both (docs/design/show-window.md §4).
   */
  shown(viewer: Viewer | null) {
    const change = readScope(${n.access}.write, viewer);
    if (change === "all") return undefined;
    const onShow = ${self}.onShow();
    // Their own only where the update rule lets them change it: its among narrows the owners to some roles, as allows() does.
    const among = ${n.access}.write.among;
    const changesOwn = change === "own" && viewer && (!among || among.includes(viewer.role));
    return changesOwn ? or(onShow, ${ownCondition(model, n)}) : onShow;
  },

  /**
   * Whether the viewer may set a new record's show window: only someone who could change it once
   * made, by the same update rule shown() weighs (show-window.md §4).
   */
  setsWindow(viewer: Viewer | null) {
    const change = readScope(${n.access}.write, viewer);
    const among = ${n.access}.write.among;
    return change === "all" || (change === "own" && !!viewer && (!among || among.includes(viewer.role)));
  },

  /** The records on show at a time, the request's one time unless said: "from" empty or passed, "until" empty or to come. */
  onShow(at = requestNow()) {
    return and(
      or(isNull(${n.table}.windowFrom), lte(${n.table}.windowFrom, at)),
      or(isNull(${n.table}.windowUntil), gt(${n.table}.windowUntil, at)),
    );
  },

  /**
   * The reading pages' read (the public pages, sections, articles, the calendar): what is on show
   * now, for the people who keep the records too, so a page looks to its owner as to a guest.
   * A person who chose in their settings to see what is not on show gets the keeping read (the
   * rule above still applies, so nothing they may not change): read from their own row, never
   * from the request (show-window.md §5).
   */
  reading(viewer: Viewer | null, visitors = false): SQL | undefined {
    // A public page looked at another time is previewed as its visitors get it: their read,
    // narrowed further by the person's own and the time per record (show-window.md §6).
    if (visitors) return and(${self}.previewed(viewer), ${self}.reading(viewer));
    // A person looking at another time (show-window.md §6) sees at it what they may change, and
    // the rest at now; a visitor, a key or the app itself who sends a time gets now.
    const looking = lookingAt();
    const change = looking && personOf(viewer) ? readScope(${n.access}.write, viewer) : "none";
    if (looking && change === "all") return ${self}.onShow(looking);
    const among = ${n.access}.write.among;
    if (looking && viewer && change === "own" && (!among || among.includes(viewer.role))) {
      const own = ${ownCondition(model, n)};
      return or(and(own, ${self}.onShow(looking)), and(sql\`not coalesce(\${own}, 0)\`, ${self}.onShow()));
    }${
      signedIn
        ? `
    if (viewer && !viewer.system && db.select({ on: schema.user.seesAll }).from(schema.user).where(eq(schema.user.id, viewer.id)).get()?.on) return undefined;`
        : ""
    }
    return ${self}.onShow();
  },

  /** A list's filter by where records stand now: on show, coming, ended (show-window.md §5). */
  standing(states: string) {
    const at = requestNow();
    const picked = states.split(",").flatMap((state) =>
      state === "shown" ? [${self}.onShow()] : state === "coming" ? [gt(${n.table}.windowFrom, at)] : state === "ended" ? [lte(${n.table}.windowUntil, at)] : [],
    );
    return picked.length ? or(...picked) : undefined;
  },`
      : ""
  }${
    held.length
      ? `

  /** Records whose required file waits for review (or was rejected) are left out, except for their owner and the reviewers. */
  unheld(viewer: Viewer | null) {
    if (viewer && REVIEWERS.includes(viewer.role)) return undefined;
    const waiting = notExists(
      db
        .select({ id: schema.fileReviews.id })
        .from(schema.fileReviews)
        .where(
          and(
            eq(schema.fileReviews.model, ${JSON.stringify(model.name)}),
            eq(schema.fileReviews.recordId, ${n.table}.id),
            inArray(schema.fileReviews.state, ["pending", "rejected"]),
            inArray(schema.fileReviews.field, ${JSON.stringify(held)}),
          ),
        ),
    );
    return viewer ? or(waiting, ${ownCondition(model, n)}) : waiting;
  },`
      : ""
  }

  /** The records the viewer may read by the read rule, the trashed ones too. */
  scoped(viewer: Viewer | null) {`
      : ""
  }
    const scope = readScope(${n.access}.read, viewer);
    if (scope === "all") return undefined;
    // Nothing to read (a key whose role does not read this kind, where nothing is public): no row.
    if (scope === "none") return sql\`0\`;
${publicWhere ? `    if (scope === "public") return ${publicWhere};\n` : ""}    return ${ownOrPublic};
  },
`;
}

/** What a model's list page reads of it (docs/design/paging.md). */
interface PageBlock {
  t: Texts;
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  ux: UxIR;
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
}

/** withLines: a list's orders with what was ordered in short (orders.md §3). */
function linesInShortFunction(
  model: ModelIR,
  order: PatternOf<"order">,
  n: ReturnType<typeof names>,
  ir: SpecIR,
  t: Texts,
): string {
  const line = modelNamed(ir, order.line);
  const from = modelNamed(ir, order.from);
  const nl = names(line, t);
  const back = dataKey(orderRef(line, order));
  const live = there(line, nl.table);
  return `
  /** The ${inert(n.pluralLabel.toLowerCase())} with what was ordered in short, as far as the viewer may read the lines and what they name. */
  withLines<R extends { id: number }>(viewer: Viewer | null, rows: R[]): (R & { ${LINES_COLUMN}: string })[] {
    const lines = ${nl.data}.shownRefs(viewer, rows.length ? db.query.${nl.tableKey}.findMany({
      where: and(inArray(${nl.table}.${back}, rows.map((row) => row.id)), ${[...live, `${nl.data}.readable(viewer)`].join(", ")}),
      with: { ${order.item}: ${nameColumns(ir, from)} },
      orderBy: (t, { asc }) => asc(t.id),
    }).sync() : []);
    const of = new Map<number, typeof lines>();
    for (const line of lines) of.set(line.${back}, [...(of.get(line.${back}) ?? []), line]);
    return rows.map((row) => ({ ...row, ${LINES_COLUMN}: inShort(of.get(row.id) ?? [], (line) => ${lineText(line, order, "line", `titleOf(line.${order.item}?.${shownTitleKey(ir, from.name)} ?? "—")`)}) }));
  },
`;
}

/** page: a list page's page of records, how many fit and the totals row. */
function pageFunction(c: PageBlock): string {
  const { model, n, ir, ux, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  const byName = listsByName(model, ir, ux);
  const lines = (rows: string) =>
    listedOrder(ir, ux, model) ? `${self}.withLines(viewer, ${rows})` : rows;
  // The numbers its list pages total (docs/design/intents.md §5), each page's own or any of them.
  const totals = [
    ...new Set(
      ir.pages
        .filter((p) => p.pattern.kind === "crud" && p.pattern.model === model.name)
        .flatMap((p) => ux.pages[p.id]?.totals ?? []),
    ),
  ].map((name) => keyOf(model, name));
  return `
  /**
   * A page of the ${inert(n.pluralLabel.toLowerCase())} the viewer may read that fit \`where\`, newest first (or in
   * \`order\`), and how many fit in all: for a list page. A page past the end is the last one.
   */
  async page(viewer: Viewer | null, where?: SQL, order?: ${orderType(byName)}, page = 1, size = 50) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const condition = and(${self}.readable(viewer), where);
    const total = db.select({ n: count() }).from(${n.table}).where(condition).get()?.n ?? 0;${
      totals.length
        ? `
    // The list's totals row, over every record that fits, not only this page (intents.md §5).
    const sums = db.select({ ${totals.map((k) => `${k}: sql<number>\`coalesce(sum(case when abs(\${${n.table}.${k}}) < 9e999 then \${${n.table}.${k}} end), 0)\``).join(", ")} }).from(${n.table}).where(condition).get() ?? { ${totals.map((k) => `${k}: 0`).join(", ")} };`
        : ""
    }
    const at = Math.min(Math.max(1, Math.trunc(page)), Math.max(1, Math.ceil(total / size)));${
      byName
        ? `
    if (order && "by" in order) return { rows: ${lines(`(await ${self}.sorted(viewer, where, order)).slice((at - 1) * size, at * size)`)}, total, page: at, size${totals.length ? ", totals: { count: total, sums }" : ""} };`
        : ""
    }
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: condition,${withClause(listWith, "      ")}
      orderBy: (t, { desc }) => [...(order ? [order] : []), desc(t.id)],
      limit: size,
      offset: (at - 1) * size,
    }));${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed(lines("rows"), "return { rows: ", `, total, page: at, size${totals.length ? ", totals: { count: total, sums }" : ""} }`)}
  },
${byName ? sortedFunction(c) : ""}${readsList(model, ir, ux) ? aroundFunction(c, byName) : ""}`;
}

/** Whether one of the model's lists needs `sorted`. */
const listsByName = (model: ModelIR, ir: SpecIR, ux: UxIR) =>
  ir.pages.some(
    (p) =>
      p.pattern.kind === "crud" &&
      p.pattern.model === model.name &&
      (sortedAfterRead(model, ux.pages[p.id]) || acceptsTextOrder(model, ux.pages[p.id])),
  );

/** Whether a page lets the model's list be read one record after another (`table.read`). */
const readsList = (model: ModelIR, ir: SpecIR, ux: UxIR) =>
  ir.pages.some(
    (p) => p.pattern.kind === "crud" && p.pattern.model === model.name && ux.pages[p.id]?.listRead,
  );

/** A list's order: the query's, or for a list read one record after another also a field's own. */
const orderType = (byName: boolean) =>
  byName ? "SQL | { by: string; descending?: boolean }" : "SQL";

/** sorted: the whole list in an order no query can give (`sortedAfterRead`). */
function sortedFunction(c: PageBlock): string {
  const { n, ownedAuto, listWith, asListed, t } = c;
  const self = n.data;
  return `
  /**
   * All the ${inert(n.pluralLabel.toLowerCase())} the viewer may read that fit \`where\`, by a field as the viewer sees it:
   * texts as people sort them, equal ones the newest first, those without a value last.
   */
  async sorted(viewer: Viewer | null, where: SQL | undefined, { by, descending }: { by: string; descending?: boolean }) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: and(${self}.readable(viewer), where),${withClause(listWith, "      ")}
      orderBy: (t, { desc }) => desc(t.id),
    }));${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return sortRows(", `, by, descending, ${JSON.stringify(t.language ?? "en")})`)}
  },
`;
}

/** around: a list's records before and after one, for its reading view (docs/design/reading-view.md §5). */
function aroundFunction(c: PageBlock, byName: boolean): string {
  const { n, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  return `
  /**
   * The ${inert(n.pluralLabel.toLowerCase())} around one of them in the list \`page\` gives for the same \`where\` and
   * \`order\`, and the place of the first, from 0; around the list's first when none is named. Nothing when
   * that list has no such record for the viewer, whatever the reason.
   */
  async around(viewer: Viewer | null, id: number | undefined, where?: SQL, order?: ${orderType(byName)}, size = 20) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);${
      byName
        ? `
    if (order && "by" in order) {
      const all = await ${self}.sorted(viewer, where, order);
      const at = id === undefined ? 0 : all.findIndex((row) => row.id === id);
      if (!all[at]) return undefined;
      const from = Math.max(0, at - Math.floor(size / 2));
      return { rows: all.slice(from, from + size + 1), total: all.length, from };
    }`
        : ""
    }
    const condition = and(${self}.readable(viewer), where);
    const by = order ? sql\`\${order}, \${desc(${n.table}.id)}\` : desc(${n.table}.id);
    const listed = db.select({ id: ${n.table}.id, place: sql<number>\`row_number() over (order by \${by})\`.as("place"), total: sql<number>\`count(*) over ()\`.as("total") }).from(${n.table}).where(condition).as("listed");
    const named = db.select().from(listed).where(id === undefined ? eq(listed.place, 1) : eq(listed.id, id)).get();
    if (!named) return undefined;
    const from = Math.max(0, named.place - 1 - Math.floor(size / 2));
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, await db.query.${n.tableKey}.findMany({
      where: condition,${withClause(listWith, "      ")}
      orderBy: (t, { desc }) => [...(order ? [order] : []), desc(t.id)],
      limit: size + 1,
      offset: from,
    }));${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return { rows: ", ", total: named.total, from }")}
  },
`;
}

/** What the viewer's saved records read of the model. */
interface SavedBlock {
  n: ReturnType<typeof names>;
  favorites: string;
}

/** saved and toggleSaved: the records the viewer saved, their own marks only. */
function savedFunctions(c: SavedBlock): string {
  const { n, favorites } = c;
  const self = n.data;
  return `
  /** The ${inert(n.pluralLabel.toLowerCase())} the viewer saved, by id: their own marks, never anyone else's. */
  saved(viewer: Viewer | null): number[] {
    if (!viewer) return [];
    return db
      .select({ id: ${favorites}.recordId })
      .from(${favorites})
      .where(eq(${favorites}.userId, viewer.id))
      .all()
      .map((r) => r.id);
  },

  /** Saves a ${inert(n.label.toLowerCase())} the viewer may read, or unsaves it; whether it is saved now. */
  toggleSaved(viewer: Viewer | null, id: number): boolean {
    if (!viewer || !${self}.canRead(viewer, id)) throw new AccessDenied(viewer !== null);
    const mark = and(eq(${favorites}.userId, viewer.id), eq(${favorites}.recordId, id));
    if (db.delete(${favorites}).where(mark).run().changes) return false;
    db.insert(${favorites}).values({ userId: viewer.id, recordId: id }).onConflictDoNothing().run();
    return true;
  },
`;
}

/** What the development candidates read of the model. */
interface CandidatesBlock {
  n: ReturnType<typeof names>;
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
}

/** candidateIds: up to fifty records the viewer may read that a development check accepts. */
function candidatesFunction(c: CandidatesBlock): string {
  const { n, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  return `
  /** Development candidates: check all eligible rows, fetching at most 200 at once. */
  async candidateIds(viewer: Viewer | null, accepts: (row: Record<string, unknown>) => boolean = () => true): Promise<number[]> {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const ids: number[] = [];
    let before: number | undefined;
    while (ids.length < 50) {
      const batch = await db.query.${n.tableKey}.findMany({
        where: and(${self}.readable(viewer), before === undefined ? undefined : lt(${n.table}.id, before)),${withClause(listWith, "        ")}
        orderBy: (t, { desc }) => [desc(t.id)],
        limit: 200,
      });
      const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, batch);${ownedAuto ? `\n      const rows = found.map((row) => shownTo(viewer, row));` : ""}
      ${asListed("rows", "const listed = ")}
      for (const row of listed) {
        if (accepts(row)) ids.push(row.id);
        if (ids.length === 50) break;
      }
      if (batch.length < 200) break;
      before = batch[batch.length - 1].id;
    }
    return ids;
  },
`;
}

/** What a record's review notes read of its model (docs/design/file-review.md). */
interface ReviewNotesBlock extends DataBlock {
  owner: string;
}

/** reviewNotes: the record's files waiting for review or rejected, for its owner and the reviewers. */
function reviewNotesFunction(c: ReviewNotesBlock): string {
  const { model, n, signedIn, owner } = c;
  return `  /** The record's files waiting for review, or rejected with a reason: for its owner and the reviewers only. */
  reviewNotes(viewer: Viewer | null, id: number): { field: string; state: string; reason: string | null }[] {
    if (!viewer) return [];
    if (!REVIEWERS.includes(viewer.role)) {${
      signedIn
        ? `
      const own = db.select({ ${addressOwned(model) ? owner : "owner"}: ${n.table}.${owner} }).from(${n.table}).where(eq(${n.table}.id, id)).get();
      if (${addressOwned(model) ? `!own || ${ownerOf(model, n, "own")} !== viewer.id` : "own?.owner !== viewer.id"}) return [];`
        : "\n      return [];"
    }
    }
    return db
      .select({ field: schema.fileReviews.field, state: schema.fileReviews.state, reason: schema.fileReviews.reason })
      .from(schema.fileReviews)
      .where(and(eq(schema.fileReviews.model, ${JSON.stringify(model.name)}), eq(schema.fileReviews.recordId, id), inArray(schema.fileReviews.state, ["pending", "rejected"])))
      .all();
  },

`;
}

/** What a record's get reads of its model. */
interface GetBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  auth: AuthIR;
  getWith: string[];
  ownedAuto: boolean;
  shownOne: (v: string) => string;
  liveList: (list: string) => string;
  compute: (expr: string) => string;
  veils: string[];
}

/** get and getIn: one record as the viewer may read it, with its related records. */
function getFunctions(c: GetBlock): string {
  const {
    model,
    n,
    signedIn,
    ir,
    t,
    auth,
    getWith,
    ownedAuto,
    shownOne,
    liveList,
    compute,
    veils,
  } = c;
  const self = n.data;
  // Related records shown on a record's page, each as its own model shows it to the viewer.
  const ownedLists = signedIn
    ? lists(model).filter((f) => !modelNamed(ir, f.type.model).ownedBy)
    : [];
  // Totals over lists the viewer may not read in full (another's bookings): a record's page
  // must count them all, as lists do.
  const everyone = (m: ModelIR) => {
    const read = modelAccess(m, auth).read;
    return (
      auth.signIn === "none" ||
      read.public ||
      (!modelAccess(model, auth).read.public &&
        !read.owner &&
        read.roles.length >= auth.roles.length)
    );
  };
  const hiddenTotals = aggregatedLists(model).filter((list) => {
    const f = model.fields.find((x) => x.name === list);
    return f?.type.kind === "relation" && !everyone(modelNamed(ir, f.type.model));
  });
  const member = `    const fetched = q.query.${n.tableKey}.findFirst({
      where: and(eq(${n.table}.id, id), ${self}.readable(viewer)),${withClause(getWith, "      ")}
    }).sync();
    const ${ownedAuto || ownedLists.length ? "found" : "row"} = fetched && ${shownOne("fetched")};${
      !ownedLists.length
        ? ownedAuto
          ? "\n    const row = found && shownTo(viewer, found);"
          : ""
        : `\n    const row = found && { ...${ownedAuto ? "shownTo(viewer, found)" : "found"}${ownedLists
            .map(
              (f) =>
                `, ${f.name}: found.${f.name}.map((r) => ${names(modelNamed(ir, f.type.model), t).data}.shownTo(viewer, r))`,
            )
            .join("")} };`
    }
${
  hiddenTotals.length
    ? `    if (!row) return null;
    // Totals count every related record, as in lists; the related records shown are the viewer's.
    const all = q.query.${n.tableKey}.findFirst({ where: eq(${n.table}.id, id), with: { ${hiddenTotals.map(liveList).join(", ")} } }).sync();
    return { ...${compute(`{ ...${veils.length ? "veiled(viewer, [row])[0]" : "row"}, ${hiddenTotals.map((l) => `${l}: all?.${l} ?? []`).join(", ")} }`)}, ${hiddenTotals.map((l) => `${l}: row.${l}`).join(", ")} };`
    : `    return row ? ${compute(veils.length ? "veiled(viewer, [row])[0]" : "row")} : null;`
}`;
  return `  async get(viewer: Viewer | null, id: number) {
    return ${self}.getIn(db, viewer, id);
  },

  /** As get, at once on the connection given: in a transaction (record-documents.md §5, together.server.ts). */
  getIn(q: Pick<typeof db, "query">, viewer: Viewer | null, id: number) {
${member}
  },
`;
}

/** Code: whether the viewer may make a pay-to-create record unheld and unpaid (payments.md §4.7). */
const makesUnpaid = (n: { access: string }) =>
  `(viewer?.system || (viewer && ${n.access}.write.roles.includes(viewer.role)))`;

/**
 * A line an order page writes (orders.md §3): its order and item are checked by the order itself
 * (the order is not yet there to read outside its transaction), the rest as any new one.
 */
export const isOrderLine = (ir: SpecIR, model: ModelIR) =>
  ir.pages.some((p) => p.pattern.kind === "order" && p.pattern.line === model.name);

/** What a model's create reads of it. */
interface CreateBlock extends DataBlock {
  orderLine: boolean;
  access: ReturnType<typeof modelAccess>;
  owner: string;
  capacity: ModelIR["capacity"];
  occ: ReturnType<typeof occupying>;
  orderPage: PatternOf<"order"> | undefined;
  payEntry: ReturnType<typeof payToCreate>;
  /** The insert, and what it fills in itself of what the rules read, as entries of an object. */
  insertAudited: { insert: string; filledIn: string[] };
  pointers: FieldIR[];
}

/**
 * The insert, then its show window checked against the record as made, whoever its owner turned
 * out to be: only someone who may change it sets one (show-window.md §4). Refused, nothing is kept.
 */
function windowChecked(insert: string, c: CreateBlock): string {
  const end = "return made;";
  if (!insert.endsWith(end)) throw new Error("An insert ends with its row.");
  const owner = c.signedIn ? `, ${ownerOf(c.model, c.n, "made")}` : "";
  return `${insert.slice(0, -end.length)}if ((made.windowFrom || made.windowUntil) && !allows(${c.n.access}.write, viewer${owner})) throw new AccessDenied(viewer !== null);
        ${end}`;
}

/** create and createGuarded: a new record, checked and written in one transaction. */
function createFunctions(c: CreateBlock): string {
  const {
    model,
    n,
    signedIn,
    access,
    owner,
    capacity,
    occ,
    orderPage,
    orderLine,
    payEntry,
    insertAudited: { insert, filledIn },
    pointers,
  } = c;
  const self = n.data;
  return `  /** guard runs first in the insert's own transaction and refuses by throwing (a reply's thread, T2244). */
  async create(viewer: Viewer | null, values: ${n.settableValues}${orderPage ? ", lines?: { id: number; quantity: number }[]" : ""}${payEntry ? ", pay = false" : ""}, guard?: (tx: Tx) => void) {
    const { row, after } = ${self}.createNow(viewer, values${orderPage ? ", lines" : ""}${payEntry ? ", pay" : ""}, guard);
    await after();
    return row;
  },

  /** create, at once: the record, and what follows once it is committed. Inside another transaction it is a part of that one (together.server.ts). */
  createNow(viewer: Viewer | null, values: ${n.settableValues}${orderPage ? ", lines?: { id: number; quantity: number }[]" : ""}${payEntry ? ", pay = false" : ""}, guard?: (tx: Tx) => void) {
    check(${n.access}.create, viewer);${signedIn && chosenPeople(model).length ? `\n    // Whom a visitor's record names is not theirs to say: left empty below, or refused.\n    if (viewer) ${self}.checkPeople(viewer, values);` : ""}${payEntry ? "\n    // A visitor makes one only by paying: no other way in skips it (payments.md §4.7).\n    if (viewer === null && !pay) throw new AccessDenied(false);\n    // Unheld and unpaid only for the app itself and the roles that change everyone's (staff\n    // entering one by hand); anyone else's, by whichever function, is held until it is paid.\n    if (!" + makesUnpaid(n) + ") pay = true;" : ""}
${
  access.create.public
    ? `    // Visitors add these without an account: at most ${VISITOR_ROWS.toLocaleString("en")} of theirs, so a flood stops here.
    const made = ${addressOwned(model) ? `db.select({ n: count() }).from(schema.auditLog).where(and(inArray(schema.auditLog.who, ["visitor", "the app"]), eq(schema.auditLog.action, "created"), eq(schema.auditLog.model, ${JSON.stringify(model.name)}), gt(schema.auditLog.at, new Date(Date.now() - 24 * 60 * 60 * 1000))))` : `db.select({ n: count() }).from(${n.table})${signedIn ? `.where(isNull(${n.table}.${owner}))` : ""}`}.get();
    // The cap is a setting of the server (VISITOR_ROWS), ${VISITOR_ROWS.toLocaleString("en")} unless said.
    if (viewer === null && (made?.n ?? 0) >= (Number(process.env.VISITOR_ROWS) || ${VISITOR_ROWS})) throw new AccessDenied(false);
`
    : ""
}    let row: typeof ${n.table}.$inferSelect;
    try {
      // The checks and the insert in one transaction${capacity ? ": two people cannot both take the last place" : occ ? ": two people cannot both take the same time" : ""}.
      row = db.transaction((tx) => {
        guard?.(tx);
        values = ${self}.checkCreate(tx, viewer, ${filledIn.length ? `{ ...values, ${filledIn.join(", ")} } as typeof values` : "values"}${payEntry ? `${orderLine ? ", undefined" : ""}, true` : ""});${
          model.window
            ? `
        // A show window ends after it starts (show-window.md §3).
        if (values.windowFrom && values.windowUntil && values.windowFrom.getTime() >= values.windowUntil.getTime()) throw new BadInput(w.windowOrder);`
            : ""
        }
        ${model.window ? windowChecked(insert, c) : insert}
      });
    } catch (error) {
      throw ${capacity || occ ? "error instanceof Conflict ? error : " : ""}refusal(error${pointers.length ? ", () => missingReference(values)" : ""});
    }
    return { row, after: async () => { ${payEntry ? "if (!row.payHeldAt) " : ""}await afterChange("afterCreate", "${model.name}", row, viewer); } };
  },

  /** create, with a check made in its own transaction: refused by what guard throws (T2244). */
  createGuarded(viewer: Viewer | null, values: ${n.settableValues}, guard: (tx: Tx) => void) {
    return ${self}.create(viewer, values${orderPage ? ", undefined" : ""}${payEntry ? ", undefined" : ""}, guard);
  },
`;
}

/** What a model's update reads of it. */
interface UpdateBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  owner: string;
  ownerField: FieldIR | undefined;
  ownerRequired: boolean;
  locks: string[];
  /** Whether a list of another record closes its records (closed-lines.md). */
  inList: boolean;
  loadComputed: string;
  selectOwner: string;
  rowOwner: string;
  capacity: ModelIR["capacity"];
  holds: ModelIR[];
  occ: ReturnType<typeof occupying>;
  pointers: FieldIR[];
  pictureLists: string[];
  queue: (record: string, before: string, after: string) => string;
  tell: (what: string, record: string, before?: string) => string;
  dropPictures: (
    after: (key: string) => string,
    afterList: (key: string) => string,
    kept?: (key: string) => string,
  ) => string;
}

/** update: a change to a record, checked and written in its own transaction, whoever owns it after. */
function updateFunction(c: UpdateBlock): string {
  const {
    model,
    n,
    signedIn,
    owner,
    ownerField,
    ownerRequired,
    locks,
    inList,
    loadComputed,
    selectOwner,
    rowOwner,
  } = c;
  const { capacity, holds, occ, pointers, pictureLists, queue, tell, dropPictures, closes, keeps } =
    c;
  const { ir, t } = c;
  const self = n.data;
  // Worked out, never entered: not a change of their own in the audit log.
  const computedKeys = model.fields.filter((f) => f.formula).map((f) => f.name);
  // Whose a record is after a change: the one rule for a form, an action and its bulk run (T819).
  const owned = ownerRuled(model, signedIn);
  // An action whose own values name the owner says so (ownerNamed), and its update passes it on.
  const byAction = owned && ownerNamedBySome(model, ir);
  const named = byAction ? ', named?: "given" | "asked"' : "";
  const mayMove = `(!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role)))`;
  const refused = `throw new AccessDenied(viewer !== null, \`${templateText(ownerField ? (t.field(model, ownerField).label ?? humanize(ownerField.name)) : "")}: \${w.notAllowed}\`)`;
  const byActionCode = byAction
    ? `
    // What the app itself writes holds for whoever may run the action. A key or a timer, who is no person, takes nothing.
    if (named === "given") {
      if (!given.${owner}) ${refused};
      return ${addressOwned(model) ? `{ ...given, ${owner}: asAddress(given.${owner}) }` : "given"};
    }
    // Asked for, or read off the record: refused where the rule below would drop it, never answered as done.
    if (named === "asked" && given.${owner} !== undefined && !${mayMove} && ${addressOwned(model) ? `asAddress(given.${owner}) !== asAddress(current.${owner})` : `given.${owner} !== current.${owner}`})
      ${refused};`
    : "";
  return `${
    owned
      ? `
  /** The values of a change with the record's owner as the viewer may leave it: never passed to someone who may not choose it. */
  ownedAfter(viewer: Viewer | null, given: Partial<${n.settableValues}>, current: typeof ${n.table}.$inferSelect${named}): Partial<${n.settableValues}> {${byActionCode}
    return ${
      addressOwned(model)
        ? // Left out it stays; given, a chooser's address as written; anyone else keeps the record's own: ownership never passes to them (support-portal-path.md §2).
          `{ ...given, ${owner}: given.${owner} === undefined || !chooses(viewer) ? current.${owner} : ownerFor(viewer, given.${owner}) }`
        : // A writer (a role that changes everyone's, or the app) names it, or leaves it as it is;
          // anyone else, by a form or an action, keeps the record's own: it never passes to them (T819).
          `(!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role))) ? { ...given, ${owner}: ${ownerRequired ? `ownerFor(viewer, given.${owner} ?? current.${owner})` : `given.${owner} === undefined ? current.${owner} : given.${owner}`} } : { ...given, ${owner}: current.${owner} }`
    };
  },`
      : ""
  }
  /** Changes the record; \`what\` names the change in the audit log (an action's name). */
  /** Changes the fields given; what names the action ("changed" for a form), frees the fields it may change although locked (its own set). */
  /** values may be a function of the record as it is in the change's own transaction (an append to a list, T2187). */
  async update(viewer: Viewer | null, id: number, values: Partial<${n.settableValues}> | ((before: typeof ${n.table}.$inferSelect) => Partial<${n.settableValues}>), what = "changed", frees: readonly string[] = [], guard?: (tx: Tx) => void, seen?: number${closes || keeps ? ", byGrant = false" : ""}${named}) {
    const { row, after } = ${self}.updateNow(viewer, id, values, what, frees, guard, seen${closes || keeps ? ", byGrant" : ""}${byAction ? ", named" : ""});
    await after();
    return row;
  },

  /** update, at once: the record as it is then, and what follows once it is committed. Inside another transaction it is a part of that one (together.server.ts). */
  updateNow(viewer: Viewer | null, id: number, values: Partial<${n.settableValues}> | ((before: typeof ${n.table}.$inferSelect) => Partial<${n.settableValues}>), what = "changed", ${locks.length || inList ? "frees" : "_frees"}: readonly string[] = [], guard?: (tx: Tx) => void, seen?: number${closes || keeps ? ", byGrant = false" : ""}${named}) {
    let given = (typeof values === "function" ? {} : values) as Partial<${n.settableValues}>;
    const row = db
      .select(${selectOwner})
      .from(${n.table})
      .where(and(eq(${n.table}.id, id), ${self}.readable(viewer)))
      .get();
    if (!row) throw new AccessDenied(viewer !== null);
    // A form's change needs write on the record; an action (what names it) checked its own access
    // first, which includes the roles its grant names (docs/design/actions.md, Access).
    if (what === "changed") check(${n.access}.write, viewer, ${rowOwner});
${loadComputed}    let changed: typeof ${n.table}.$inferSelect;
    // Whose it is after the change, from the record as it is in the change's transaction.
    const withOwner = (${owned ? "current" : "_current"}: typeof ${n.table}.$inferSelect) => ${owned ? `${self}.ownedAfter(viewer, given, current${byAction ? ", named" : ""})` : "given"};
    try {
      changed = db.transaction((tx) => {
        guard?.(tx);
        // Read again in the change itself: a record that left the viewer's reach meanwhile is refused.
        const before = tx.select().from(${n.table}).where(and(eq(${n.table}.id, id), ${self}.readable(viewer))).get();
        if (!before) throw new AccessDenied(viewer !== null);
        // A form's change, refused when the record changed since the form showed it (\`seen\`, its time of change then).
        if (seen !== undefined && before.updatedAt.getTime() !== seen) throw new BadInput(w.changedSinceShown);
        // A deep copy: the callback cannot change the row the checks below read (Astra on #1595).
        if (typeof values === "function") given = values(structuredClone(before));${
          signedIn
            ? `
        // The form's write check again, on the record as it is now: it may have changed hands.
        if (what === "changed") check(${n.access}.write, viewer, ${ownerOf(model, n, "before")});
        // An action checked its access on the record as it was read: one that changed hands since
        // is refused, unless the viewer changes everyone's.
        else if (before.${owner} !== row.${owner} && !(!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role))))
          throw new AccessDenied(true);`
            : ""
        }
${signedIn && chosenPeople(model).length ? `        if (what === "changed") ${self}.checkPeople(viewer, given, before);\n` : ""}        const updated = withOwner(before);
        const checked = ${self}.checkUpdate(tx, viewer, id, updated, before${loadComputed ? ", loaded" : ""}${locks.length || inList ? ", what, frees" : ""}${closes ? `, byGrant || ${closes.granted}(${n.access}.write, viewer)` : keeps ? `, byGrant || ${byRole(`${n.access}.write`)}` : ""});${
          model.window
            ? `
        // A show window ends after it starts, either time changed or kept (show-window.md §3).
        // An undefined time is left as stored (the update skips it); null clears it.
        const shownFrom = checked.windowFrom !== undefined ? checked.windowFrom : before.windowFrom;
        const shownUntil = checked.windowUntil !== undefined ? checked.windowUntil : before.windowUntil;
        if (shownFrom && shownUntil && shownFrom.getTime() >= shownUntil.getTime()) throw new BadInput(w.windowOrder);`
            : ""
        }
        const after = tx.update(${n.table}).set(${owned ? "checked" : "{ updatedAt: new Date(), ...checked }"}).where(eq(${n.table}.id, id)).returning().get();
        audit(tx, viewer, { action: what, model: "${model.name}", record: id, fields: before && changedFields(before, after, Object.keys(updated)${computedKeys.length ? `.filter((k) => !${literal(computedKeys)}.includes(k))` : ""}) });${queue("id", "before", "after")}${tell("what", "after", "before")}
        return after;
      });
    } catch (error) {
      throw ${capacity || holds.length || occ ? "error instanceof Conflict ? error : " : ""}refusal(error${pointers.length ? ", () => missingReference(given)" : ""});
    }
    return {
      row: changed,
      after: async () => {
${dropPictures(
  (k) => `changed.${k}?.file`,
  (k) => `(changed.${k} ?? []).map((p) => p.file)`,
  (k) => (pictureLists.includes(k) ? `(changed.${k} ?? [])` : `changed.${k}`),
).replace(
  /^ {4}/gm,
  "        ",
)}        await afterChange("afterUpdate", "${model.name}", changed, viewer);
      },
    };
  },
`;
}

/** What the checks that the viewer may read records read of the model. */
interface CanReadBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
}

/** canRead, and canReadAll for a model a custom action runs on: whether the viewer may read records. */
function canReadFunctions(c: CanReadBlock): string {
  const { model, n, ir } = c;
  const self = n.data;
  return `  canRead(viewer: Viewer | null, id: number): boolean {
    const found = db
      .select({ id: ${n.table}.id })
      .from(${n.table})
      .where(and(eq(${n.table}.id, id), ${self}.readable(viewer)))
      .get();
    return found !== undefined;
  },
${
  ir.actions.some((a) => a.custom && a.rows?.model === model.name)
    ? `
  /** Whether the viewer may read every one of these ids, in one read: the rows a custom action runs on. */
  canReadAll(viewer: Viewer | null, ids: number[]): boolean {
    const found = db
      .select({ id: ${n.table}.id })
      .from(${n.table})
      .where(and(inArray(${n.table}.id, ids), ${self}.readable(viewer)))
      .all();
    return found.length === new Set(ids).size;
  },
`
    : ""
}`;
}

/** What the viewer's own records read of the model (support-portal-path.md §2). */
interface OwnBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  owner: string;
  ownerLabel: string;
}

/** own, and whose for an address owner: the records the viewer reads as their own. */
function ownFunctions(c: OwnBlock): string {
  const { model, n, signedIn, ir, t, owner, ownerLabel } = c;
  // An owner by address, or reading through the record one step away (support-portal-path.md §2):
  // the records the viewer reads as their own, as a condition, and for an address whose a record
  // is, as allows compares it.
  const throughField =
    model.ownerKind === "through"
      ? model.fields.find((f) => f.name === model.ownedBy && f.type.kind === "relation")
      : undefined;
  const parent =
    throughField?.type.kind === "relation" ? modelNamed(ir, throughField.type.model) : undefined;
  return addressOwned(model) && signedIn
    ? `
  /** The ${inert(n.pluralLabel.toLowerCase())} that are the viewer's own: their proven address is the record's, stored as compared (support-portal-path.md §2). */
  own(viewer: Viewer): SQL {
    const address = viewer.proven ? addressOf(viewer) : null;
    return address ? eq(${n.table}.${owner}, address) : sql\`false\`;
  },

  /** Whose a ${inert(n.label.toLowerCase())} is: whoever signed in with its ${inert(ownerLabel)}, proven; the viewer, or no one they can be. */
  whose(viewer: Viewer | null, row: { ${owner}: string | null }): string | null {
    return addressOwner(row.${owner}, viewer);
  },
`
    : parent && throughField && signedIn
      ? `
  /** The ${inert(n.pluralLabel.toLowerCase())} the viewer reads as their own: those they made, and those of the ${inert(names(parent, t).pluralLabel.toLowerCase())} they may read (support-portal-path.md §2: owning through a reference is reading). */
  own(viewer: Viewer): SQL {
    return or(eq(${n.table}.ownerId, viewer.id), inArray(${n.table}.${throughField.name}Id, db.select({ id: ${tableRef(parent)}.id }).from(${tableRef(parent)}).where(${names(parent, t).data}.readable(viewer)))) as SQL;
  },

  /** The ${inert(n.pluralLabel.toLowerCase())} that belong to the viewer: those of the ${inert(names(parent, t).pluralLabel.toLowerCase())} that are their own, whoever made them. */
  belongTo(viewer: Viewer): SQL {
    return inArray(${n.table}.${throughField.name}Id, db.select({ id: ${tableRef(parent)}.id }).from(${tableRef(parent)}).where(${ownCondition(parent, names(parent, t))}));
  },
`
      : "";
}

/** A model's lists whose records name people: its record page shows those names too. */
const listsOfPeople = (model: ModelIR, ir: SpecIR) =>
  lists(model).filter((f) => userFields(modelNamed(ir, f.type.model)).length > 0);

/** Whether a record's page may show a person's name: the record's own, or in one of its lists. */
const namesPeople = (model: ModelIR, ir: SpecIR) =>
  userFields(model).length > 0 || listsOfPeople(model, ir).length > 0;

/** addressed and addressedOne: rows and a record as a page shows the people in them (user-choices.server.ts). */
function addressedFunctions(c: Pick<ShownRefsBlock, "model" | "n" | "ir" | "t">): string {
  const { model, n, ir, t } = c;
  const own = userFields(model).map((f) => f.name);
  const nested = listsOfPeople(model, ir).map((f) => {
    const target = modelNamed(ir, f.type.model);
    const data = target === model ? n.data : names(target, t).data;
    return `${f.name}: ${data}.addressed(viewer, row.${f.name})`;
  });
  const given = own.length ? `(${n.data}.addressed(viewer, [row])[0] ?? row)` : "row";
  return `${
    own.length
      ? `
  /** Rows for a page: someone in them who has given no name goes by their address, to an administrator only. */
  addressed<R extends Record<string, unknown>>(viewer: Viewer | null, rows: R[]): R[] {
    return withAddresses(viewer, rows, ${JSON.stringify(own)});
  },
`
      : ""
  }
  /** A ${inert(n.label.toLowerCase())} for its page, the same${nested.length ? ", in its lists too" : ""}. */
  addressedOne<R extends ${
    nested.length
      ? `{ ${listsOfPeople(model, ir)
          .map((f) => `${f.name}: Record<string, unknown>[]`)
          .join("; ")} }`
      : "Record<string, unknown>"
  }>(viewer: Viewer | null, row: R): R {
    return ${nested.length ? `{ ...${given}, ${nested.join(", ")} }` : given};
  },
`;
}

/** What shownRefs reads of the model: its references, and how its records are named. */
interface ShownRefsBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  t: Texts;
  refs: ReturnType<typeof references>;
  composedRefs: ReturnType<typeof references>;
  lined: boolean;
  signedIn: boolean;
}

/** shownRefs: rows with each reference the viewer may not read set to nothing, then named. */
function shownRefsFunction(c: ShownRefsBlock): string {
  const { model, n, ir, t, refs, composedRefs, lined, signedIn } = c;
  const self = n.data;
  // When a record is on show is for those who may change it (show-window.md §4): to anyone
  // else, a visitor above all, its two times are nothing, wherever its rows go.
  const windowKept = (rows: string) =>
    model.window
      ? `${rows}.map((row) => (("windowFrom" in row || "windowUntil" in row) && !allows(${n.access}.write, viewer${signedIn ? `, ${ownerOf(model, n, "(row as Record<string, string | null>)")}` : ""}) ? { ...row, windowFrom: null, windowUntil: null } : row))`
      : rows;
  const namedRows = (rows: string) =>
    composedName(model) || composedRefs.length || lined
      ? `${rows}.map((row) => {
      // A referenced record named by its parts is shown as its own model shows it: its parts
      // the viewer may not read hidden too, one reference further.
      const shown = { ...row${composedRefs
        .map((f) => {
          const target = modelNamed(ir, f.type.model);
          const data = target === model ? self : names(target, t).data;
          return `, ${f.name}: row.${f.name} ? ${data}.shownRefs(viewer, [row.${f.name} as Record<string, unknown>])[0] : row.${f.name}`;
        })
        .join("")} };
      return { ...shown${composedName(model) ? `, $name: ${nameFunction(model)}(shown)` : ""}${lined ? `, $lines: ${linesFunction(model)}(shown)` : ""} } as R;
    })`
      : rows;
  return `
  /** The rows with each reference to a record the viewer may not read set to nothing: a related record's title is shown only to who may read it (only its id stays). */
  shownRefs<R extends Record<string, unknown>>(${refs.length || model.window ? "viewer" : "_viewer"}: Viewer | null, rows: R[]): R[] {
    return ${windowKept(
      namedRows(
        refs.reduce((rows, f) => {
          const target = modelNamed(ir, f.type.model);
          const table = tableRef(target);
          const readable =
            target === model
              ? `${self}.readable(viewer)`
              : `${names(target, t).data}.readable(viewer)`;
          return `hideRefs(${rows}, "${f.name}", (ids, c = ${readable}) => (c ? db.select({ id: ${table}.id }).from(${table}).where(and(inArray(${table}.id, ids), c)).all().map((r) => r.id) : ids))`;
        }, "rows"),
      ),
    )};
  },
`;
}

/** What the places of a model with a capacity read of it (docs/design/booking.md). */
interface PlacesBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  capacity: NonNullable<ModelIR["capacity"]>;
  capacityCounted: string[];
  capacityMax: string;
  deadlineOf: (key: "closes" | "cancelUntil", perId: string) => string;
  /** The `with` that reads what its references are named by. */
  withRefs: string[];
}

/**
 * What tells a person's bookings of the same thing apart: the record's own name, else the names of
 * what it refers to beside the thing booked and its owner (a guest), else its number.
 */
function bookingName(model: ModelIR, n: ReturnType<typeof names>, ir: SpecIR, per: string): string {
  const number = `\`${templateText(n.label)} #\${row.id}\``;
  if (composedName(model)) return `${nameFunction(model)}(row)`;
  const title = titleField(model);
  if (title !== "id") return `String(row.${title} ?? ${number})`;
  const told = [...references(model), ...userFields(model)].filter(
    (f) => f.name !== per && !(f.name === model.ownedBy && model.ownerKind === "user"),
  );
  if (!told.length) return number;
  const parts = told.map((f) => {
    const key = shownTitleKey(ir, (f.type as { model: string }).model);
    return `(row.${f.name} as Record<string, unknown> | null)?.${key}`;
  });
  return `[${parts.join(", ")}].filter(Boolean).join(", ") || ${number}`;
}

/** places and ownFor: how many of a referenced record's places are taken, and the viewer's own. */
function placesFunctions(c: PlacesBlock): string {
  const { model, n, ir, capacity, capacityCounted, capacityMax, deadlineOf, withRefs } = c;
  return `  /** How many of a ${capacity.per}'s places are taken, and how many it has: numbers only, never whose. */
  places(${capacity.per}Id: number): { taken: number; max: number; closesAt?: Date; cancelUntilAt?: Date } {
    const taken = db.select({ n: count() }).from(${n.table}).where(and(${capacityCounted.map((c) => c.replace(`values.${capacity.per}Id`, `${capacity.per}Id`)).join(", ")})).get()?.n ?? 0;
    return { taken, max: ${capacityMax.replaceAll("tx.", "db.").replace(`values.${capacity.per}Id`, `${capacity.per}Id`)}, closesAt: ${deadlineOf("closes", `${capacity.per}Id`).replaceAll("tx.", "db.")}, cancelUntilAt: ${deadlineOf("cancelUntil", `${capacity.per}Id`).replaceAll("tx.", "db.")} };
  },

  /** The viewer's own ${inert(n.pluralLabel.toLowerCase())} for a ${capacity.per}, the first made first, each with what tells it from the others. */
  async ownFor(viewer: Viewer, ${capacity.per}Id: number): Promise<{ id: number; name: string }[]> {
    const rows = await db.query.${n.tableKey}.findMany({ where: and(eq(${n.table}.${capacity.per}Id, ${capacity.per}Id), ${ownCondition(model, n)}${model.trash ? `, isNull(${n.table}.deletedAt)` : ""})${withRefs.length ? `, with: { ${withRefs.join(", ")} }` : ""} });
    return ${n.data}.shownRefs(viewer, rows).sort((a, b) => a.id - b.id).map((row) => ({ id: row.id, name: ${bookingName(model, n, ir, capacity.per)} }));
  },

`;
}

/** What the checks a write must pass read of the model (A 153). */
interface WriteChecksBlock {
  model: ModelIR;
  t: Texts;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  uploadFields: FieldIR[];
  refs: ReturnType<typeof references>;
  occ: ReturnType<typeof occupying>;
  capacity: ModelIR["capacity"];
  formulaDefaults: string[];
  loadComputed: string;
  locks: string[];
  defaults: string;
  needs: (record: string) => string[];
  namesComputed: boolean;
  ruled: boolean;
  signedIn: boolean;
  holds: ModelIR[];
  closedCheck: string;
  capacityCheck: (except?: string) => string;
  deadlineOf: (key: "closes" | "cancelUntil", perId: string) => string;
  sided: ReturnType<typeof threadBindings>["side"];
  closes?: Closing;
  keeps?: CapacityIR;
  /** Whether a list of another record closes its records (closed-lines.md). */
  inList: boolean;
}

/**
 * The fields that must be given a value, for valueGiven: required, with no default, and not filled
 * by the app itself after the checks (the owner, a number counting up, a person's ME()).
 */
const mustGive = (model: ModelIR) =>
  model.fields.filter(
    (f) =>
      f.required &&
      storageOf(f) !== "none" &&
      f.default === undefined &&
      !f.defaultFormula &&
      !f.defaultMe &&
      !f.sequence &&
      model.ownedBy !== f.name,
  );

/** The required fields checkCreate fills when they are left out: their default is a formula. */
const workedOut = (model: ModelIR) =>
  model.fields.filter((f) => f.required && f.defaultFormula && !f.formula && !f.sequence);

/** Values without those given as undefined: the write skips them, so the checks must too. */
const withoutNothing = (values: string) =>
  `Object.fromEntries(Object.entries(${values}).filter(([, v]) => v !== undefined))`;

/** checkCreate and checkUpdate: what a new record and a change must pass, in their transaction. */
function writeChecksFunction(c: WriteChecksBlock): string {
  const { model, n, ir, uploadFields, refs, occ, capacity, formulaDefaults, loadComputed, locks } =
    c;
  const { defaults, needs, namesComputed, ruled, holds, closedCheck } = c;
  const { capacityCheck, deadlineOf, sided, closes, keeps, inList } = c;
  // What was paid for keeps its amount (data/paid.ts).
  const paid = paidFor(c.ir, model);
  // `was` and `next` only where a line reads them: a lock that always holds reads neither, and a
  // lock alone never reads `next` (a required field's rule does).
  const readsWas =
    needs("next").length > 0 || model.fields.some((f) => typeof lockOf(model, f) === "object");
  const updateRules = ruled
    ? `
        if (before) {
          const given: Record<string, unknown> = ${withoutNothing("updated")};${readsWas ? `\n          const was: Record<string, unknown> = ${loadComputed ? "{ ...before, ...loaded }" : "before"};` : ""}${locks.length ? `\n${locks.join("\n")}` : ""}${
            needs("next").length
              ? `\n          const next: Record<string, unknown> = { ...was, ...given };${needs(
                  "next",
                )
                  .map((l) => `\n          ${l}`)
                  .join("")}`
              : ""
          }
        }`
    : "";
  // On a create the record is not stored yet: its formulas are worked out on the values given.
  const filled = defaults ? `{ ${defaults}...${withoutNothing("values")} }` : "{ ...values }";
  const createRules = needs("next").length
    ? `    const next: Record<string, unknown> = ${namesComputed ? `${withFormulasName(model)}(${filled})` : filled};\n${needs(
        "next",
      )
        .map((l) => `    ${l}\n`)
        .join("")}`
    : "";
  const holdChecks = holds.map((m) => {
    const c = m.capacity as { per: string; max: string; where?: Condition };
    const tn = { table: tableRef(m) };
    const field = c.max.split(".")[1];
    const conditions = [
      `eq(${tn.table}.${c.per}Id, id)`,
      ...Object.entries(c.where ?? {}).map((entry) => fits(tn.table, entry, m)),
      ...(m.trash ? [`isNull(${tn.table}.deletedAt)`] : []),
    ];
    return `
      if (values.${field} != null) {
        const booked = tx.select({ n: count() }).from(${tn.table}).where(and(${conditions.join(", ")})).get()?.n ?? 0;
        if (values.${field} < booked) throw new Conflict(\`booked:\${booked}\`);
      }`;
  });
  const theirs =
    sided?.field.type.kind === "choice"
      ? sided.field.type.values.find((v) => v !== sided.ours)
      : undefined;
  const sideRule = (values: string) =>
    sided && theirs
      ? values === "updated"
        ? `    // The side of the thread (conversation.md §2): anyone else writes on the other side, and never over ours.
    if (!ours(viewer)) {
      if (before.${sided.field.name} === ${JSON.stringify(sided.ours)}) throw new AccessDenied(viewer !== null);
      updated.${sided.field.name} = ${JSON.stringify(theirs)};
    }
`
        : `    // The side of the thread (conversation.md §2): anyone else writes on the other side.
    if (!ours(viewer)) values = { ...values, ${sided.field.name}: ${JSON.stringify(theirs)} };
`
      : "";
  /** Whether a row is counted by the capacity's `where`, as code over a row object. */
  const countedJs = capacity?.where
    ? Object.entries(capacity.where)
        .map(([field, wanted]) =>
          Array.isArray(wanted)
            ? `${JSON.stringify(wanted)}.includes(String(r.${field}))`
            : wantedCode(`r.${field}`, wanted),
        )
        .join(" && ")
    : "true";
  /**
   * A change's capacity checks, once the record is read (docs/design/booking.md §6): one that
   * moves to another ${capacity?.per} takes a place there as a new record would, and one that
   * enters the count (its `where` fits now) takes one in its own; both are refused from
   * `closes` on for anyone but a role that changes everyone's. One that leaves the count without
   * moving is a cancellation: refused from `cancelUntil` on for anyone but such a role. With
   * `closesChanges` (§7) giving up a counted place at all is, by the stored record's deadline and
   * before anything is asked of where it goes; an action's own grant goes on then too. A field
   * given as undefined stays as stored, so it neither counts nor frees.
   */
  const updateChecks = capacity
    ? `
        {
          const counted = (${capacity.where ? "r" : "_r"}: Record<string, unknown>) => ${countedJs};
          const perId = values.${capacity.per}Id ?? before.${capacity.per}Id;
          const moving = values.${capacity.per}Id !== undefined && values.${capacity.per}Id !== before.${capacity.per}Id;
          const was = counted(before);
          const will = counted(${
            capacity.where
              ? "{ ...before, ...Object.fromEntries(Object.entries(updated).filter(([, v]) => v !== undefined)) }"
              : "{ ...before, ...updated }"
          });${
            keeps
              ? `
          if (was && (!will || moving) && !granted) {
            const cancelUntilAt = ${deadlineOf("cancelUntil", `before.${capacity.per}Id`)};
            if (cancelUntilAt && now().getTime() >= cancelUntilAt.getTime()) throw new Conflict(moving ? "change-closed" : "cancel-closed");
          }`
              : ""
          }
          if (will && (moving || !was)) {${capacityCheck("id")
            .replaceAll(`values.${capacity.per}Id`, "perId")
            .replace(
              /\n {6}/g,
              "\n            ",
            )}${closedCheck.replaceAll(`values.${capacity.per}Id`, "perId").replace(/\n {6}/g, "\n            ")}
          }${
            capacity.cancelUntil && !keeps
              ? `
          if (was && !will && !moving && !(!!viewer && (!!viewer.system || ${n.access}.write.roles.includes(viewer.role)))) {
            const cancelUntilAt = ${deadlineOf("cancelUntil", "perId")};
            if (cancelUntilAt && now().getTime() >= cancelUntilAt.getTime()) throw new Conflict("cancel-closed");
          }`
              : ""
          }
        }`
    : "";
  // The checks a write must pass (A 153), each written once: create() and update() call them in
  // their transaction, and so do the actions that write in one of their own.
  const indent = (code: string) =>
    code.replace(/\n {6,8}/g, (m) => `\n${" ".repeat(m.length - 3)}`);
  const orderLine = isOrderLine(ir, model);
  // An action has no pay step to send its runner to, and an unpaid record goes after a while with
  // what was moved to it: whoever has to pay makes one on its own page (payments.md §4.7).
  const paidFirst = model.heldByPayment
    ? `    if (!holds && !${makesUnpaid(n)}) throw new AccessDenied(viewer !== null, w.paidWhenMade(${JSON.stringify(n.label)}));\n`
    : "";
  // Time away ends after it starts, or it would block nothing and say so to nobody.
  const away = timeAway(model, ir);
  const endsAfter = (given: string, ...stored: string[]) => {
    if (!away) return "";
    const [from, until] = [dataKey(away.from), dataKey(away.until)];
    const of = (key: string) =>
      [...new Set([given, ...stored])].map((r) => `${r}.${key}`).join(" ?? ");
    const said = (f: FieldIR) => JSON.stringify(c.t.field(model, f).label ?? humanize(f.name));
    return `
    {
      const [from, until] = [${of(from)}, ${of(until)}];
      if ((${given}.${from} || ${given}.${until}) && from && until && until.getTime() <= from.getTime()) throw new BadInput(w.comesAfter(${said(away.until)}, ${said(away.from)}));
    }`;
  };
  // As a change does: a new record that the capacity's \`where\` does not count takes no place.
  const placeCheck = capacity?.where
    ? `
      const r: Record<string, unknown> = ${filled};
      if (${countedJs}) {${capacityCheck().replace(/\n {6}/g, "\n        ")}
      }`
    : capacityCheck();
  // What it fills in, its type says too: the insert needs it.
  const filledIn = workedOut(model).map((f) => JSON.stringify(dataKey(f)));
  const made = filledIn.length
    ? `${n.settableValues} & Required<Pick<${n.settableValues}, ${filledIn.join(" | ")}>>`
    : n.settableValues;
  // A list closed by its record takes no new record, and none in it is changed (closed-lines.md).
  const listed = JSON.stringify(model.name);
  const createBody = `${paidFirst}${inList ? `    keepOpen(tx, ${listed}, values, opens);\n` : ""}${uploadFields.length ? "    values = checkFiles(viewer, values);\n" : ""}${refs.length ? (orderLine ? "    checkReferences(viewer, Object.fromEntries(Object.entries(values).filter(([k]) => !known.includes(k))) as typeof values);\n" : "    checkReferences(viewer, values);\n") : ""}${paid.listed ? `    keepPaidNew(tx, viewer, ${listed}, values);\n` : ""}${sideRule("values")}${createRules}${indent(`${placeCheck}${closedCheck}`)}${occ ? `\n    checkPast(viewer, ${filled});\n    checkTime(tx, ${filled});` : ""}${endsAfter("values", "values")}`;
  const gives = mustGive(model).length > 0;
  // A person's default ME(): who makes the record, however it is made. The owner is the insert's.
  const mines = model.fields
    .filter((f) => f.defaultMe && !(c.signedIn && model.ownedBy === f.name))
    .map(dataKey);
  const createViewer =
    mines.length > 0 ||
    paidFirst !== "" ||
    paid.listed ||
    uploadFields.length > 0 ||
    refs.length > 0 ||
    closedCheck !== "" ||
    occ !== undefined ||
    sideRule("values") !== "";
  const updateBody = `${closes ? closedChange(closes) : ""}${inList ? `    keepUnchanged(tx, ${listed}, before, updated, what === "changed" ? [] : frees);\n` : ""}${refs.length ? "    checkReferences(viewer, updated, before);\n" : ""}${paid.self || paid.listed ? `    keepPaidAmount(tx, viewer, ${listed}, id, updated);\n` : ""}${sideRule("updated")}${holdChecks.length || capacity ? "    const values = updated;" : ""}${indent(holdChecks.join(""))}${indent(updateChecks)}${indent(updateRules)}${
    occ
      ? `
    // A change that moves the time it takes (or takes time again) is checked like a new one.
    const moving: Record<string, unknown> = ${withoutNothing("updated")};
    if (moving.${occ.startsKey} !== undefined && JSON.stringify(moving.${occ.startsKey}) !== JSON.stringify(before.${occ.startsKey}))
      checkPast(viewer, { ...before, ...moving });
    if (!holdsTime(before) || ${literal(movingKeys(occ))}.some((k) => k in moving && JSON.stringify(moving[k]) !== JSON.stringify(before[k as keyof typeof before])))
      checkTime(tx, { ...before, ...moving }, id);`
      : ""
  }${endsAfter("updated", "before")}`;
  const given = formulaDefaults.length
    ? `withFormulaDefaults(${withoutSystem(model, "given")})`
    : withoutSystem(model, "given");
  const updateUses = (name: string) => new RegExp(`\\b${name}\\b`).test(updateBody);
  return `
  /**
   * What a new ${inert(n.label.toLowerCase())} must pass, in the transaction that adds it (A 153): its files and
   * references, its rules, its capacity and time. create() and an action that adds one call it.${paidFirst ? "\n   * `holds`: the caller keeps it held until it is paid, or saw that it need not be." : ""}
   */
  checkCreate(${capacity || occ || inList || paid.listed ? "tx" : "_tx"}: Tx, ${createViewer ? "viewer" : "_viewer"}: Viewer | null, given: ${n.settableValues}${orderLine ? `, ${refs.length ? "known" : "_known"}: readonly string[] = []` : ""}${paidFirst ? ", holds = false" : ""}${inList ? ", opens: readonly string[] = []" : ""}): ${made} {
    ${uploadFields.length || sideRule("values") ? "let" : "const"} values = ${mines.length ? `{ ...${given} }` : given};
${mines.map((k) => `    if (values.${k} === undefined) values.${k} = personOf(viewer);\n`).join("")}${createBody}${gives ? "\n    valueGiven(values, REQUIRED);" : ""}
    return values${filledIn.length ? ` as ${made}` : ""};
  },

  /**
   * What a change must pass, read with the record as it was, in the change's transaction (A 153):
   * its files and references, holds, capacity, the record's rules and its time. update() and an
   * action that changes it in a transaction of its own call it; access stays with the caller.
   */
  checkUpdate(${updateUses("tx") ? "tx" : "_tx"}: Tx, ${uploadFields.length || updateUses("viewer") ? "viewer" : "_viewer"}: Viewer | null, ${updateUses("id") ? "id" : "_id"}: number, given: Partial<${n.settableValues}>, ${uploadFields.length || gives || updateUses("before") ? "before" : "_before"}: typeof ${n.table}.$inferSelect${loadComputed ? ", loaded: Record<string, unknown> = {}" : ""}${locks.length || inList ? `, what = "changed", frees: readonly string[] = []` : ""}${closes || keeps ? ", granted: boolean" : ""}): Partial<${n.settableValues}> {
    const updated = ${uploadFields.length ? `checkFiles(viewer, ${withoutSystem(model, "given")}, before)` : withoutSystem(model, "given")};
${updateBody}${gives ? "\n    valueGiven(updated, REQUIRED, before);" : ""}
    return updated;
  },
${
  comesBack(ir, model)
    ? `
  /**
   * A ${inert(n.label.toLowerCase())} that comes back from the trash, or was moved with another record, takes its
   * place${occ ? " and its time" : ""} in the same transaction, as a new one does: refused when somebody else has it.
   */
  checkPlace(tx: Tx, id: number${capacity?.closes && model.trash ? ", viewer?: Viewer | null" : ""}): void {
    const values = tx.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
    if (!values${model.trash ? " || values.deletedAt" : ""}) return;${
      capacity
        ? `
    const counted = (${capacity.where ? "r" : "_r"}: Record<string, unknown>) => ${countedJs};
    if (values.${capacity.per}Id != null && counted(values)) {${capacityCheck("id")}${
      closedCheck && model.trash
        ? `
      // A restore is a new booking for the viewer. A merge only moves an existing booking.
      if (viewer !== undefined) {${closedCheck.replace(/\n/g, "\n  ")}
      }`
        : ""
    }
    }`
        : ""
    }${occ ? "\n    checkTime(tx, values, id, true);" : ""}
  },
${occ?.resource.schedule && movedByMerge(ir, occ.resource.name, model.name) ? overlappingMember(occ, n.table, Boolean(model.trash)) : ""}`
    : ""
}${
  keeps
    ? `
  /** Since when a ${inert(n.label.toLowerCase())} is closed to its owner (booking.md §7), from its stored ${keeps.per}, and whether it holds a place; nothing before. */
  closedSince(id: number, from: Tx | typeof db = db): { at: Date; holds: boolean } | undefined {
    const r = from.select().from(${n.table}).where(eq(${n.table}.id, id)).get();
    const at = r && ${deadlineOf("cancelUntil", `r.${keeps.per}Id`).replaceAll("tx.", "from.")};
    return at && now().getTime() >= at.getTime() ? { at, holds: ${countedJs} } : undefined;
  },
`
    : ""
}${
  model.review
    ? `
  /** A change written outside update() (a merge) puts its new files in the review queue, as update() does. */
  queueReviews(tx: Tx, viewer: Viewer | null, id: number, before: Record<string, unknown>, after: Record<string, unknown>): void {
    queueReviews(tx, viewer, id, before, after);
  },
`
    : ""
}`;
}

/** What a settings page's one record reads of the model. */
interface FirstBlock {
  n: ReturnType<typeof names>;
  read: boolean;
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
}

/** first, and firstIn for a model a document reads: the viewer's one record for a settings page. */
function firstFunctions(c: FirstBlock): string {
  const { n, read, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  const member = (sync: boolean) => `
  /** The viewer's ${inert(n.label.toLowerCase())} for a settings page: the first one they may read, or null. */
  ${sync ? 'firstIn(q: Pick<typeof db, "query">, viewer: Viewer | null)' : "async first(viewer: Viewer | null)"} {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, ${sync ? "q" : "await db"}.query.${n.tableKey}.findMany({
      where: ${self}.readable(viewer),${withClause(listWith, "      ")}
      orderBy: (t, { asc }) => [asc(t.id)],
      limit: 1,
    })${sync ? ".sync()" : ""});${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return ", "[0] ?? null")}
  },`;
  return `${member(false)}${read ? member(true) : ""}`;
}

/** What a block that reads only the model's names reads (ownerOf, count, shownTo). */
interface NamesBlock {
  n: ReturnType<typeof names>;
}

/** ownerOf: who owns a record the viewer may read, for the server only (a message to its owner). */
function ownerOfFunction(c: NamesBlock): string {
  const { n } = c;
  const self = n.data;
  return `  /** Who owns a ${inert(n.label.toLowerCase())} the viewer may read, for the server only (a message to its owner). */
  ownerOf(viewer: Viewer | null, id: number): string | null {
    return (
      db
        .select({ ownerId: ${n.table}.ownerId })
        .from(${n.table})
        .where(and(eq(${n.table}.id, id), ${self}.readable(viewer)))
        .get()?.ownerId ?? null
    );
  },

`;
}

/**
 * What list takes after its condition, in the order it does for this model: a data page keeps to
 * the newest, a page that lets its viewer sort puts the order in the query (marketplace.md §2.2),
 * and an app's own code may ask for either (custom-code-surface.md §2), added last.
 */
export function listArguments(model: ModelIR, ir: SpecIR): ("limit" | "order")[] {
  const capped = ir.pages.some(
    (p) => p.pattern.kind === "data" && p.pattern.models.includes(model.name),
  );
  const sorted = ir.pages.some(
    (p) => p.pattern.kind === "crud" && p.pattern.model === model.name && p.sortable?.length,
  );
  return sorted && !capped ? ["order", "limit"] : ["limit", "order"];
}

/** What list reads of the model. */
interface ListBlock {
  n: ReturnType<typeof names>;
  args: ("limit" | "order")[];
  ownedAuto: boolean;
  listWith: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
}

/** list: the records the viewer may read, newest first, narrowed, kept to a limit or sorted as its pages ask. */
function listFunction(c: ListBlock): string {
  const { n, args, ownedAuto, listWith, asListed } = c;
  const self = n.data;
  const params = args.map((a) => (a === "limit" ? "limit?: number" : "order?: SQL")).join(", ");
  return `
  /** The ${inert(n.pluralLabel.toLowerCase())} the viewer may read; \`where\` narrows them, e.g. to a search; \`limit\` keeps the first; \`order\` sorts them before the newest-first rest. */
  async list(viewer: Viewer | null, where?: SQL, ${params}) {
    return ${self}.listIn(db, viewer, where, ${args.join(", ")});
  },

  /** As list, at once on the connection given: in a transaction (together.server.ts). */
  listIn(q: Pick<typeof db, "query">, viewer: Viewer | null, where?: SQL, ${params}) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const ${ownedAuto ? "found" : "rows"} = ${self}.shownRefs(viewer, q.query.${n.tableKey}.findMany({
      where: and(${self}.readable(viewer), where),${withClause(listWith, "      ")}
      orderBy: (t, { desc }) => [...(order ? [order] : []), desc(t.id)],
      limit,
    }).sync());${ownedAuto ? "\n    const rows = found.map((row) => shownTo(viewer, row));" : ""}
    ${asListed("rows", "return ")}
  },`;
}

/** What the module's access exports read of the model. */
interface AccessBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  auth: AuthIR;
  access: ReturnType<typeof modelAccess>;
  sided: boolean;
}

/** Who may do what with the records, and for a message model ours, for a reviewed one REVIEWERS. */
function accessExports(c: AccessBlock): string {
  const { model, n, auth, access, sided } = c;
  return `/** Who may read, create, change and delete ${inert(n.pluralLabel.toLowerCase())}. */
export const ${n.access}: ModelAccess = ${literal(access)};${
    sided
      ? `
/** Whether the viewer writes on our side of the thread (support-portal-path.md §4): a role granted read or write on everyone's ${inert(n.pluralLabel.toLowerCase())}, an administrator, or the app. */
const ours = (viewer: Viewer | null) => !!viewer && (!!viewer.system || ${n.ours}.includes(viewer.role));`
      : ""
  }${
    model.review
      ? `
/** The roles that approve or reject ${inert(n.pluralLabel.toLowerCase())}' waiting files (docs/design/file-review.md). */
export const REVIEWERS: string[] = ${JSON.stringify(reviewRoles(model.name, auth))};`
      : ""
  }`;
}

/** What a create's insert reads of the model. */
interface InsertBlock extends DataBlock {
  ir: SpecIR;
  t: Texts;
  auth: AuthIR;
  orderPage: PatternOf<"order"> | undefined;
  payEntry: ReturnType<typeof payToCreate>;
  owner: string;
  counted: string[];
  mails: boolean;
  queue: (record: string, before: string, after: string) => string;
  tell: (what: string, record: string, before?: string) => string;
  compute: (expr: string) => string;
  liveList: (list: string) => string;
  /** Whether a rule on the record, or the time it takes, reads the field. */
  ruled: (field: FieldIR) => boolean;
}

/** The insert in create's transaction: the record, its order's lines, its audit line, its payment and who is told. */
function insertFunction(c: InsertBlock): { insert: string; filledIn: string[] } {
  const { model, n, signedIn, ir, t, auth, orderPage, payEntry, owner, counted } = c;
  const { mails, queue, tell, compute, liveList } = c;
  // A person's default ME(): who makes the record; a field the form shows keeps what was chosen.
  // The owner field is set by ownerFor below (which falls back to the viewer): not twice.
  const byMe = model.fields
    .filter((f) => f.defaultMe && !(signedIn && model.ownedBy === f.name))
    .map((f) =>
      f.byApp
        ? `${dataKey(f)}: personOf(viewer)`
        : `${dataKey(f)}: values.${dataKey(f)} ?? personOf(viewer)`,
    );
  const set = [...byMe, ...counted].map((e) => `, ${e}`).join("");
  const given = !signedIn
    ? counted.length
      ? `{ ...values${set} }`
      : "values"
    : creatorOwned(model)
      ? `{ ...values, ownerId: personOf(viewer)${set} }`
      : `{ ...values, ${owner}: ownerFor(viewer, values.${owner})${set} }`;
  // A required field the app fills with no default (`app-field-unfilled`, a warning): an action, an
  // incoming entry or the person's own code gives it; a create without it is refused by the
  // database, so only those keys are taken as given, and those checkCreate filled; the rest stay checked.
  const worked = workedOut(model);
  const unfilled = storedFields(model)
    .filter(
      (f) =>
        f.byApp &&
        f.required &&
        !f.sequence &&
        !f.defaultMe &&
        !f.defaultFormula &&
        f.default === undefined,
    )
    .concat(worked)
    .map(dataKey);
  const filled = unfilled.length
    ? `{ ...${given}, ${unfilled.map((k) => `${k}: values.${k} as NonNullable<typeof values.${k}>`).join(", ")} }`
    : given;
  // What moves a record along is never a visitor's to set (T2459): on a create without a viewer,
  // a choice an action sets (the record's stage) takes its default, else its first value, and a
  // person the record names (an assignee) is left empty, whatever the request sent. The owner is
  // ownerFor's, as above.
  const visitorFixed: { field: FieldIR; entry: string }[] = [];
  // A person the record must name cannot be left empty, and a visitor may not choose one: a
  // visitor's create of such a record is refused as not allowed, never failed by the database.
  let visitorRefused = false;
  const stagedBy = (f: FieldIR) =>
    ir.actions.filter(
      (a) => !a.custom && a.on === model.name && a.set.some((v) => v.field === f.name),
    );
  const startValue = (f: FieldIR) =>
    JSON.stringify(
      typeof f.default === "string" ? f.default : (f.type as { values: string[] }).values[0],
    );
  if (auth.public.create.includes(model.name))
    for (const f of storedFields(model)) {
      if (f.byApp || f.sequence || f.formula || (signedIn && model.ownedBy === f.name)) continue;
      if (stagedBy(f).length && f.type.kind === "choice")
        visitorFixed.push({ field: f, entry: `${dataKey(f)}: ${startValue(f)}` });
      else if (f.type.kind === "relation" && f.type.model === USER_MODEL) {
        if (f.required) visitorRefused = true;
        else visitorFixed.push({ field: f, entry: `${dataKey(f)}: null` });
      }
    }
  // The same for a person signed in (T2470): a role that may add the record but runs none of the
  // actions that set its stage starts it where its workflow does too, as the form's own warning
  // (actions-none-form-writes) asked; a role that may run one of them, as the record's owner
  // included (it owns what it adds), sets the stage as it may later. A locked stage is the lock's.
  const roleFixed = signedIn
    ? storedFields(model).flatMap((f) => {
        if (f.type.kind !== "choice" || f.byApp || f.formula || f.locked) return [];
        const actions = stagedBy(f);
        if (!actions.length) return [];
        const runs = new Set<string>();
        const asOwner = new Set<string>();
        for (const a of actions) {
          const may = actionAccess(a, auth, ir.models);
          for (const r of may.roles) runs.add(r);
          if (may.owner) for (const r of may.among ?? auth.roles.map((x) => x.name)) asOwner.add(r);
        }
        // An owner-only action counts for the new record only when the creator owns it: always where
        // the creator is the owner; on a model owned by an address or a chosen person, only for a
        // role that does not choose the owner, since a chooser may make the record another's (T2470).
        const owns = creatorOwned(model);
        if (owns) for (const r of asOwner) runs.add(r);
        const ownerOnly = owns ? [] : [...asOwner].filter((r) => !runs.has(r)).sort();
        if (auth.roles.every((r) => runs.has(r.name))) return [];
        // Each part only when it names a role: `[].includes(role)` does not type-check (never[]).
        const exempt = [
          ...(runs.size ? [`${JSON.stringify([...runs].sort())}.includes(viewer.role)`] : []),
          ...(ownerOnly.length
            ? [
                `(${JSON.stringify(ownerOnly)}.includes(viewer.role) && !${n.access}.write.roles.includes(viewer.role))`,
              ]
            : []),
        ];
        const exempted =
          exempt.length === 1
            ? ` && !${exempt[0]}`
            : exempt.length
              ? ` && !(${exempt.join(" || ")})`
              : "";
        return [
          {
            field: f,
            entry: `...(viewer && !viewer.system${exempted} ? { ${dataKey(f)}: ${startValue(f)} } : {})`,
          },
        ];
      })
    : [];
  const fixedOf = (reads: (f: FieldIR) => boolean) => {
    const visitors = visitorFixed.filter((x) => reads(x.field)).map((x) => x.entry);
    return [
      ...(visitors.length ? [`...(viewer ? {} : { ${visitors.join(", ")} })`] : []),
      ...roleFixed.filter((x) => reads(x.field)).map((x) => x.entry),
    ];
  };
  const fixed = fixedOf(() => true);
  // The same for the checks before it, of what they read.
  const ownerField = creatorOwned(model)
    ? undefined
    : model.fields.find((f) => f.name === model.ownedBy);
  const filledIn = [
    ...model.fields
      .filter((f) => f.defaultMe && !f.byApp && model.ownedBy !== f.name && c.ruled(f))
      .map((f) => `${dataKey(f)}: values.${dataKey(f)} ?? personOf(viewer)`),
    ...(signedIn && ownerField && c.ruled(ownerField)
      ? [`${owner}: ownerFor(viewer, values.${owner})`]
      : []),
    ...fixedOf(c.ruled),
  ];
  const createValues = fixed.length ? `{ ...${filled}, ${fixed.join(", ")} }` : filled;
  const payAmount = payEntry && model.fields.find((f) => f.name === payEntry.amount);
  const paying =
    payEntry && payAmount
      ? `
        if (pay) {
          const priced = ${
            payAmount.formula
              ? `${compute(`(tx.query.${n.tableKey}.findFirst({ where: eq(${n.table}.id, made.id)${aggregatedLists(model).length ? `, with: { ${aggregatedLists(model).map(liveList).join(", ")} }` : ""} }).sync() ?? made)`)}`
              : "made"
          };
          const amount = ${workedAmount(payAmount) ? `amountToPay(${JSON.stringify(payEntry.name)}, priced)` : `Math.round(Number(priced.${dataKey(payAmount)} ?? 0))`};
          // Nothing to pay only at exactly zero; a negative or unreadable amount is refused there.
          if (amount !== 0) askPayment(tx, ${JSON.stringify(payEntry.name)}, made.id, amount, ${JSON.stringify(ir.app.currency ?? "EUR")}, describePayment.${payEntry.name}?.(priced, tx) ?? "");
          ${orderPage ? "// An order with no lines is no order: it stays held, never released at a total of zero.\n          else if (lines?.length) made.payHeldAt" : "else made.payHeldAt"} = tx.update(${n.table}).set({ payHeldAt: null }).where(eq(${n.table}.id, made.id)).returning().get().payHeldAt;
        }`
      : "";
  const insert = `${visitorRefused ? "if (!viewer) throw new AccessDenied(false);\n        " : ""}const made = tx.insert(${n.table}).values(${payEntry ? `{ ...${createValues}, payHeldAt: pay ? new Date() : null }` : createValues}).returning().get();${orderLines({ model, signedIn, ir, t, auth, orderPage })}
        audit(tx, viewer, { action: "created", model: "${model.name}", record: made.id });${queue("made.id", "undefined", "made")}${paying}${
          payEntry && mails
            ? `\n        if (!made.payHeldAt)${tell('"created"', "made").replace("\n        ", " ")}`
            : tell('"created"', "made")
        }
        return made;`;
  return { insert, filledIn };
}

/** What the data module's imports read of the model: what the rest of the module uses. */
interface ImportsBlock extends DataBlock {
  /** The order whose lines its list shows in short. */
  listed: PatternOf<"order"> | undefined;
  /** The imports its fields' default times need. */
  moments: string;
  groupPaid: boolean;
  /** Whether it counts what a delete empties. */
  clearing: boolean;
  ir: SpecIR;
  t: Texts;
  sending: string[];
  paged: boolean;
  drizzle: string[];
  lined: boolean;
  referenced: boolean;
  /** One of its lists is sorted whole (`sortedAfterRead`). */
  byName: boolean;
  composedRefs: ReturnType<typeof references>;
  mails: boolean;
  filteredBy: boolean;
  titleColumn: string;
  searched: FieldIR[];
  nameSearch: string[];
  pictures: string[];
  singles: string[];
  pictureLists: string[];
  docSingles: string[];
  docLists: string[];
  capacity: ModelIR["capacity"];
  payEntry: ReturnType<typeof payToCreate>;
  sends: boolean;
  trashing: boolean;
  occ: ReturnType<typeof occupying>;
  unmerge: string;
  others: Set<ModelIR>;
  labelledKinds: Set<ModelIR>;
  sided: boolean;
  formulas: boolean;
  formulaDefaults: string[];
  counted: string[];
  needed: ModelIR[];
  together: boolean;
}

/**
 * A list a formula takes in (a count, a sum), as a relational query's `with` entry: what every
 * reader of the list would take, so not what is in the trash or waits for its payment, and for a
 * windowed model only what is on show at the request's one time, for the crew too, as on a reading
 * page (show-window.md §4).
 * The module that uses a windowed one imports requestNow (windowedLists).
 */
export function liveListWith(
  model: ModelIR,
  list: string,
  ir: SpecIR,
  under: ListTree = listTree(model, ir)[list] ?? {},
): string {
  const target = listedModel(model, list, ir);
  // What the listed records' own totals are worked out from, read the same way.
  const nested = target
    ? Object.entries(under).map(([l, deeper]) => liveListWith(target, l, ir, deeper))
    : [];
  const inner = nested.length ? `with: { ${nested.join(", ")} }` : "";
  const kept = [
    ...(target ? there(target, "t") : []),
    ...(target?.window
      ? [
          "or(isNull(t.windowFrom), lte(t.windowFrom, at))",
          "or(isNull(t.windowUntil), gt(t.windowUntil, at))",
        ]
      : []),
  ];
  if (!kept.length) return `${list}: ${inner ? `{ ${inner} }` : "true"}`;
  const also = inner && `, ${inner}`;
  if (!target?.window)
    return `${list}: { where: (t, { ${kept[1] ? "and, " : ""}isNull }) => ${allOf(kept)}${also} }`;
  return `${list}: { where: (t, { and, gt, isNull, lte, or }) => { const at = requestNow(); return and(${kept.join(", ")}); }${also} }`;
}

/**
 * Related records as a page is sent them, as code: each with its totals worked out, and without the
 * records they were worked out from, since some may not be the viewer's to read. What a formula
 * reads of the record itself the page works out (ModelTable, InlineRows).
 */
function summed(target: ModelIR, rows: string): string {
  const totals = totalsOf(target).map((f) => `${f.name}: ${formulasName(target)}.${f.name}(row)`);
  if (!totals.length) return rows;
  return `${rows}.map((row) => { const { ${aggregatedLists(target).join(", ")}, ...listed } = row; return { ...listed, ${totals.join(", ")} }; })`;
}

/** The models whose records a record's page shows in a list. */
const shownModels = (model: ModelIR, ir: SpecIR) => [
  ...new Set(lists(model).map((f) => modelNamed(ir, f.type.model))),
];

/** Whether a list a formula takes in (a count, a sum), or one under it, is of a windowed model: its records are weighed by the request's time. */
export function windowedLists(model: ModelIR, ir: SpecIR, tree = listTree(model, ir)): boolean {
  return Object.entries(tree).some(([list, under]) => {
    const listed = listedModel(model, list, ir);
    return !!listed && (!!listed.window || windowedLists(listed, ir, under));
  });
}

/** The data module's imports: drizzle's functions, the kit's and the other modules' it calls. */
function importsFunction(c: ImportsBlock): string {
  const {
    closes,
    model,
    n,
    signedIn,
    ir,
    t,
    sending,
    paged,
    drizzle,
    lined,
    referenced,
    byName,
    composedRefs,
    mails,
  } = c;
  const { filteredBy, titleColumn, searched, nameSearch, pictures, singles, pictureLists } = c;
  const searchImports = [
    ...(filteredBy ||
    ((referenced || paged) && titleColumn !== "id") ||
    (paged && (searched.length || nameSearch.some((c) => c.includes("contains("))))
      ? ["contains"]
      : []),
    ...(referenced && !composedName(model) && !lined ? ["has"] : []),
  ];
  const { docSingles, docLists, capacity, payEntry, sends, trashing, occ, unmerge, others } = c;
  const { labelledKinds, sided, formulas, formulaDefaults, counted, needed, together } = c;
  const people = c.signedIn ? chosenPeople(model) : [];
  // A condition is read with fits(): a field locked whatever the record says has none.
  const fitting = model.fields.some((f) => f.requiredWhen || typeof lockOf(model, f) === "object");
  // What it asks about a list closed by its record (closed-lines.md).
  const inList = closedBy(ir, model).length > 0;
  const closing = [
    ...(inList && trashing ? ["keepListed"] : []),
    ...(unmerge.includes("keepMoves(") ? ["keepMoves"] : []),
    ...(inList ? ["keepOpen", "keepUnchanged"] : []),
    ...(closesOnDelete(ir, model) ? ["keepWhole"] : []),
  ];
  // What it asks about a paid record (data/paid.ts).
  const paid = paidFor(ir, model);
  const keeping = [
    ...(paid.self || paid.listed ? ["keepPaid", "keepPaidAmount"] : []),
    ...(paid.listed ? ["keepPaidNew"] : []),
    ...((paid.listed && trashing) || c.groupPaid || unmerge.includes("paidMoves(")
      ? ["comesBack", "keepAsked", "paidBack"]
      : []),
    ...["paidAmount", "paidMoves"].filter((name) => unmerge.includes(`${name}(`)),
    ...(unmerge.includes("PaidFor[]") ? ["type Back", "type PaidFor"] : []),
  ];
  // The related records whose totals its page is sent (summed).
  const totalled = shownModels(model, ir).filter((m) => totalsOf(m).length);
  return `import { ${paged ? "type AnyColumn, " : ""}${[...new Set(drizzle)].sort().join(", ")}, type SQL } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { AccessDenied, addressOf, addressOwner, allows, check, Conflict, type ModelAccess, personOf, readScope, type Viewer } from "#/kit/access";
import { audit, changedFields } from "#/kit/audit.server";
import { refusal } from "#/kit/log.server";
${ir.pages.some((p) => p.pattern.kind === "articles" && p.pattern.model === model.name && p.pattern.date) ? 'import { dateOrder, dateValue } from "#/kit/date-order";\n' : ""}${traceImports(model, ir)}${((composedName(model) || lined) && referenced) || byName ? 'import { sortRows } from "#/kit/model";\n' : ""}${c.listed ? 'import { inShort } from "#/kit/in-short";\n' : ""}${[
  ...new Set([
    ...(composedName(model) || lined ? [model] : []),
    // A referenced record is named by its own model's shownRefs; its name function is called
    // here only for the picker's order, when the name's first part is that reference.
    ...composedRefs
      .map((f) => modelNamed(ir, f.type.model))
      .filter(
        (m) =>
          composedName(model) && referenced && firstPart(model, ir).includes(`${nameFunction(m)}(`),
      ),
  ]),
]
  .map(
    (m) =>
      `import { ${[...(composedName(m) ? [nameFunction(m)] : []), ...(m === model && lined ? [linesFunction(m)] : [])].join(", ")} } from "./${kebab(m.name)}.name";\n`,
  )
  .join(
    "",
  )}${longTitle(model) || c.listed ? 'import { titleOf } from "#/kit/format";\n' : ""}${mails ? `${OUTGOING_IMPORT}\n` : ""}${searchImports.length ? `import { ${searchImports.join(", ")} } from "#/kit/search";\n` : ""}import { ${["BadInput", ...(c.clearing ? ["type Cleared", "clearing"] : []), ...(people.length ? ["personKept"] : []), ...(mustGive(model).length ? ["valueGiven"] : [])].join(", ")} } from "#/kit/refusal";
${people.length ? 'import { ownCode } from "#/kit/caller.server";\n' : ""}${fitting ? 'import { fits } from "#/kit/model";\n' : ""}${paged ? 'import { aggregate, type Filterable, finite, nearest, sortOf, whereOf, wordsOf } from "#/kit/where";\n' : ""}import { w } from "#/kit/words";
${pictures.length ? `import { ${[...(singles.length || pictureLists.length ? ["deletePicture", "dropCopies"] : []), ...(docSingles.length || docLists.length ? ["deleteFile"] : [])].join(", ")} } from "#/kit/uploads";\n` : ""}${model.fields.some(isUpload) ? 'import { acceptFiles, cleanUploads, keepsUpload } from "#/kit/receipts.server";\n' : ""}${model.review && signedIn ? 'import { tellReviewers } from "#/kit/review-mail.server";\n' : ""}${capacity?.closes || capacity?.cancelUntil || occ ? 'import { now } from "#/kit/now";\n' : ""}${payEntry ? `import { ${workedAmount(model.fields.find((f) => f.name === payEntry.amount) as FieldIR) ? "amountToPay, " : ""}askPayment } from "#/kit/payments.server";` + '\nimport { describePayment } from "./payments.text.server";\n' : ""}${sends ? `import { ${trashing ? "endLinks, " : ""}removeCopies } from "#/kit/view.server";\n` : ""}${userFields(model).length ? 'import { userChoices, withAddresses } from "./user-choices.server";\n' : ""}import { afterChange, afterDelete } from "./hooks";
${occ ? occupiesImports(c.moments !== "") : c.moments}${closes ? `import { ${closes.closed}, ${closes.granted} } from "./${kebab(model.name)}.closes";\n` : ""}${unmerge ? unmergeImports(ir, model, t, sending) : ""}${[
  ...others,
]
  .map((m) => `import { ${names(m, t).data} } from "./${kebab(m.name)}.server";`)
  .join("\n")}${others.size ? "\n" : ""}${[...labelledKinds]
  .filter((m) => m !== model)
  .map((m) => `import { ${names(m, t).ui} } from "./${kebab(m.name)}";\n`)
  .join(
    "",
  )}import { ${[...(labelledKinds.has(model) ? [n.ui] : []), ...(sided ? [n.ours] : [])].map((x) => `${x}, `).join("")}type ${n.settableValues} } from "./${kebab(model.name)}";
${formulas ? `import { ${[...(formulaDefaults.length ? [defaultsName(model)] : []), ...(totalled.includes(model) ? [formulasName(model)] : []), withFormulasName(model)].join(", ")} } from "./${kebab(model.name)}.formulas";\n` : ""}${totalled
  .filter((m) => m !== model)
  .map((m) => `import { ${formulasName(m)} } from "${formulasModule(m)}";\n`)
  .join(
    "",
  )}${counted.length ? 'import { nextInSequence } from "#/kit/sequence.server";\n' : ""}${needed.length ? `import { ${trashing ? `keepFilled, ${needed.includes(model) || together ? "keepNeeded, " : ""}StillNeeded, whatHolds, whatNeeds` : "keepFilled, whatNeeds"} } from "./needed.server";\n` : ""}${keeping.length ? `import { ${keeping.join(", ")} } from "./paid.guard.server";\n` : ""}${closing.length ? `import { ${closing.join(", ")} } from "./closed.server";\n` : ""}${trashing ? 'import { heldRecords, holders } from "./trash.server";\nimport { eraseFree, freeOf, type Holding, holdersOf } from "#/kit/trash.server";\n' : ""}${ir.timers.length ? 'import "./timers.server";\n' : ""}`;
}

/** tally: the records the viewer may read added up in the query, for a dashboard and a chart. */
function tallyFunction(c: NamesBlock): string {
  const { n } = c;
  const self = n.data;
  return `  /**
   * The ${inert(n.pluralLabel.toLowerCase())} the viewer may read, narrowed by \`where\`, added up in the query: for each
   * \`key\` and \`part\` some of them have (one line of all without them), how many there are, the sum of
   * \`value\` and how many have one.
   */
  async tally(viewer: Viewer | null, by: { key?: SQLWrapper; part?: SQLWrapper; value?: SQLWrapper } = {}, where?: SQL) {
    if (readScope(${n.access}.read, viewer) === "none") throw new AccessDenied(viewer !== null);
    const { key = sql\`null\`, part = sql\`null\`, value = sql\`1\` } = by;
    // A stored number that is none (Infinity, from a division by zero before it had no value) counts as empty.
    const number = sql\`case when abs(\${value}) < 9e999 then \${value} end\`;
    const groups = [by.key, by.part].flatMap((group) => (group ? [sql\`\${group}\`] : []));
    return db
      .select({ key: sql<unknown>\`\${key}\`, part: sql<unknown>\`\${part}\`, records: count(), total: sql<number>\`coalesce(sum(\${number}), 0)\`, count: sql<number>\`count(\${number})\` })
      .from(${n.table})
      .where(and(${self}.readable(viewer), where))
      .groupBy(...groups)
      .all();
  },

`;
}

/** count: how many records the viewer may read, for a data page's overview or a hero's figure. */
function countFunction(c: NamesBlock): string {
  const { n } = c;
  const self = n.data;
  return `  /** How many ${inert(n.pluralLabel.toLowerCase())} the viewer may read, narrowed by \`where\`; none to read: null. */
  count(viewer: Viewer | null, where?: SQL): number | null {
    if (readScope(${n.access}.read, viewer) === "none") return null;
    return db.select({ n: count() }).from(${n.table}).where(and(${self}.readable(viewer), where)).get()?.n ?? 0;
  },

`;
}

/** shownTo, for a record whose owner the app keeps: who owns it only for its owner and roles that read every record. */
function shownToFunction(c: NamesBlock): string {
  const { n } = c;
  return `
/** A record as the viewer gets it: who owns it only for its owner and roles that read every record. */
function shownTo<R extends { ownerId: string | null }>(viewer: Viewer | null, row: R): R {
  if ((viewer && row.ownerId === viewer.id) || (!!viewer && (!!viewer.system || ${n.access}.read.roles.includes(viewer.role)))) return row;
  return { ...row, ownerId: null };
}
`;
}

/** What a model's trash functions read of it (docs/design/trash.md). */
interface TrashBlock extends DataBlock {
  t: Texts;
  /** Whether its records are paid for, or in a list that a paid record's amount adds up (data/paid.ts). */
  paid: ReturnType<typeof paidFor>;
  /** Whether what comes back with a record may be in such a list. */
  groupPaid: boolean;
  /** Whether its records take a place or a time, which one that comes back has to find free. */
  places: boolean;
  ownedAuto: boolean;
  sends: boolean;
  held: string[];
  veils: string[];
  rowOwner: string;
  selectOwner: string;
  titleKey: string;
  listWith: string[];
  getWith: string[];
  unmerge: string;
  roots: ModelIR[];
  together: boolean;
  group: GroupEdge[];
  members: ModelIR[];
  eraseMembers: string;
  /** What emptying the trash empties (clearedForGoodList), if anything. */
  clearedForGood: string;
  needed: ModelIR[];
  guarded: boolean;
  /** Whether a list of another record closes its records. */
  inList: boolean;
  pointsAt: (m: string, path: string[]) => string;
  pictures: string[];
  asListed: (given: string, lead: string, tail?: string) => string;
  shownOne: (v: string) => string;
  compute: (expr: string) => string;
  dataOf: (m: ModelIR) => string;
  tell: (what: string, record: string, before?: string) => string;
  dropPictures: (after: (key: string) => string, afterList: (key: string) => string) => string;
}

/** The trash's functions on a model's data object: its trash, restore and erase, and its group's. */
function trashFunctions(c: TrashBlock): string {
  const { paid } = c;
  const { model, n, signedIn, ownedAuto, sends, held, veils, rowOwner, selectOwner, titleKey } = c;
  const { listWith, getWith, unmerge, roots, together, group, members, eraseMembers, pictures } = c;
  // Whether its restore may touch what a paid record adds up (data/paid.ts).
  const asks = c.paid.listed || c.groupPaid || unmerge.includes("paidMoves(");
  const { asListed, shownOne, compute, dataOf, tell, dropPictures, closes, keeps } = c;
  const { needed, pointsAt, places } = c;
  const self = n.data;
  // In the trash view: the record a member went with, by name, and how many went with a root.
  const groupShown = `${
    roots.length
      ? `
    const withTitle = new Map<string, string>();
${roots
  .map((r) => {
    const tr = tableRef(r);
    return `    for (const r of db.select({ id: ${tr}.id, title: ${rootTitle(r, c.t)} }).from(${tr}).where(inArray(${tr}.id, rows.flatMap((row) => (row.deletedWith?.startsWith("${r.name}:") ? [Number(row.deletedWith.slice(${r.name.length + 1}))] : [])))).all())
      withTitle.set(\`${r.name}:\${r.id}\`, String(r.title ?? r.id));`;
  })
  .join("\n")}`
      : ""
  }${
    together && group.length
      ? `
    const withCount = new Map<string, number>();
    const tags = rows.map((row) => \`${model.name}:\${row.id}\`);
${members
  .map((m) => {
    const tm = tableRef(m);
    return `    for (const r of db.select({ tag: ${tm}.deletedWith, n: count() }).from(${tm}).where(inArray(${tm}.deletedWith, tags)).groupBy(${tm}.deletedWith).all())
      withCount.set(r.tag as string, (withCount.get(r.tag as string) ?? 0) + r.n);`;
  })
  .join("\n")}`
      : ""
  }`;
  // A kind's records in the trash, as needed.server.ts is asked about them.
  const inTrash = (m: ModelIR) =>
    `[${JSON.stringify(m.name)}, tx.select({ id: ${tableRef(m)}.id }).from(${tableRef(m)}).where(isNotNull(${tableRef(m)}.deletedAt))]`;
  const trashedRows = `and(isNotNull(${n.table}.deletedAt), ${held.length ? `${self}.unheld(viewer), ` : ""}${self}.scoped(viewer))`;
  // Without sign-in no record has an owner, so nothing of the row is read; its id is already selected.
  const each = signedIn ? "(row)" : "()";
  const idFirst = signedIn ? `id: ${n.table}.id, ` : "";
  const allowed = `.filter(${each} => allows(${n.access}.delete, viewer, ${rowOwner}))`;
  const named = signedIn
    ? `
    const ids = [...new Set(rows.map((row) => row.deletedBy).filter((id): id is string => Boolean(id)))];
    const people = new Map(
      db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, ids)).all().map((p) => [p.id, p.name]),
    );`
    : "";
  const byName = signedIn ? "(row.deletedBy && people.get(row.deletedBy)) ?? null" : "null";
  return `

  /**
   * The viewer's trash (docs/design/trash.md): the ${inert(n.pluralLabel.toLowerCase())} in it they may delete, the
   * latest first, with when and by whom, kept for thirty days.
   */
  async trash(viewer: Viewer | null) {
    const rows = ${self}.shownRefs(
      viewer,
      await db.query.${n.tableKey}.findMany({
        where: ${trashedRows},${withClause(listWith, "        ")}
        orderBy: (t) => [desc(t.deletedAt)],
        limit: ${TRASH_SHOWN},
      }),
    )${allowed};${named}${groupShown}${unmerge ? "\n    // What each was merged into (intents.md §3).\n    const merged = mergedIntoTitles(viewer, rows as { id: number; deletedAt?: Date | null }[]);" : ""}
    const heldBy = ${self}.heldBy(rows.map((row) => row.id));
    ${asListed(`rows.map((row) => ({ ...${ownedAuto ? "shownTo(viewer, row)" : "row"}, deletedByName: ${byName}${roots.length ? ", withTitle: (row.deletedWith && withTitle.get(row.deletedWith)) ?? null" : ""}${together && group.length ? `, withCount: withCount.get(\`${model.name}:\${row.id}\`) ?? 0` : ""}${unmerge ? ", mergedInto: merged.get(row.id) ?? null" : ""}, trashHeldBy: ${roots.length ? "row.deletedWith && withTitle.has(row.deletedWith) ? null : " : ""}heldBy.get(row.id) ?? null }))`, "return ")}
  },

  /** A ${inert(n.label.toLowerCase())} in the trash, as its page shows it read-only, with when and by whom; else nothing. */
  async trashed(viewer: Viewer | null, id: number) {
    const fetched = await db.query.${n.tableKey}.findFirst({
      where: and(eq(${n.table}.id, id), ${trashedRows}),${withClause(getWith, "      ")}
    });
    const row = fetched && ${shownOne("fetched")};
    if (!row || !allows(${n.access}.delete, viewer, ${rowOwner})) return null;${signedIn ? "\n    const rows = [row];" : ""}${named.replace(/\n {4}/g, "\n    ")}
    const shown = ${ownedAuto ? "shownTo(viewer, row)" : "row"};
    return {
      row: ${compute(veils.length ? "veiled(viewer, [shown])[0]" : "shown")},
      deletedAt: row.deletedAt as Date,
      by: ${byName},
      until: new Date((row.deletedAt as Date).getTime() + TRASH_DAYS * DAY),
      heldBy: ${self}.heldBy([id]).get(id) ?? null,${roots.length ? '\n      // "Customer:Acme" is the record it went with, while that is still there.\n      withTitle: (row.deletedWith && rootInTrash(row.deletedWith, viewer)?.replace(/^[^:]*:/, "")) || null,' : ""}
    };
  },

  /** What is removed for good when this is, itself among them ("${model.name}:12"): it holds nothing. */
  goesWith(id: number): Set<string> {${members.some((m) => m.trash) ? "\n    const ids = [id];" : ""}
    return new Set([\`${model.name}:\${id}\`${members
      .filter((m) => m.trash)
      .map((m) => {
        const tm = tableRef(m);
        return `, ...db.select({ id: ${tm}.id }).from(${tm}).where(and(isNotNull(${tm}.deletedAt), ${pointsAt(m.name, [m.name])})).all().map((r) => \`${m.name}:\${r.id}\`)`;
      })
      .join("")}]);
  },

  /** What keeps a record in this trash, or what would go with it; what a rule requires only of the \`shown\`, when given. */
  holding(${needed.includes(model) ? "shown?: number[]" : ""}): Holding[] {
    return ${needed.length ? "[\n      ..." : ""}heldRecords(${JSON.stringify([model, ...members.filter((m) => m.trash)].map((m) => m.name))})${
      needed.length
        ? `,
      ...db
        .transaction((tx) => whatHolds(tx, [${needed.map((m) => (m === model ? `shown ? [${JSON.stringify(m.name)}, shown] : ${inTrash(m)}` : inTrash(m))).join(", ")}]))
        .map((x) => ({ by: x.need.by, record: x.record, model: x.need.model, id: x.id })),
    ]`
        : ""
    };
  },

  /** What keeps each of these in the trash, or what would go with it ("2 invoices"): it stays past its thirty days. */
  heldBy(shown: number[]): Map<number, string> {
    const holding = ${self}.holding(${needed.includes(model) ? "shown" : ""});
    const holds = holdersOf(holding);
    const held = new Map<number, string>();
    for (const id of holding.length ? shown : []) {
      const its = holds(${self}.goesWith(id));
      if (its.length) held.set(id, holders(its));
    }
    return held;
  },

  /** Takes the chosen ${inert(n.pluralLabel.toLowerCase())} out of the trash, those the viewer may delete. */
  restore(viewer: Viewer | null, ids: number[]): { restored: number; skipped: number${unmerge ? "; stayed: number" : ""} } {
    const rows = db
      .select(${selectOwner.replace("{ ", `{ ${idFirst}${roots.length ? `deletedWith: ${n.table}.deletedWith, ` : ""}${unmerge || sends ? `deletedAt: ${n.table}.deletedAt, ` : ""}`)})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, ids), ${trashedRows}))
      .all()${allowed};${
        roots.length
          ? `
    // One that went to the trash with another record comes back with it, not alone (delete-together.md).
    for (const row of rows) {
      const root = row.deletedWith && rootInTrash(row.deletedWith, viewer);
      if (root) throw new Conflict(\`restore-root-first:\${root}\`);
    }`
          : ""
      }
    // A unique value a live record has taken since refuses it, as it refuses a new record.${unmerge ? "\n    let stayed = 0;" : ""}
    try {
      db.transaction((tx) => {${c.inList ? `\n        // None comes back into a closed list (closed-lines.md).\n        keepListed(tx, "${model.name}", rows.map((row) => row.id));` : ""}${asks ? `\n        // Nor into one that a paid record's amount adds up: decided on last, when each is where it stays.\n        const cameBack = comesBack(tx, "${model.name}", rows.map((row) => row.id));${unmerge.includes("paidMoves(") ? "\n        const asked: PaidFor[] = [];" : ""}` : ""}
        for (const row of rows) {${unmerge ? `\n          // What a merge moved goes back first, so a value it gave the kept record is free again.\n          stayed += unmerge(tx, viewer, row.id, row.deletedAt${unmerge.includes("paidMoves(") ? ", asked, cameBack" : ""});` : ""}${
          sends
            ? `
          // A link made before it went to the trash ends now, as its trash ends one today.
          if (row.deletedAt) endLinks(tx, viewer, "${model.name}", row.id, "trashed", row.deletedAt);`
            : ""
        }
          const back = tx.update(${n.table}).set({ deletedAt: null, deletedBy: null, deletedWith: null }).where(eq(${n.table}.id, row.id)).returning().get();
          audit(tx, viewer, { action: "restored", model: "${model.name}", record: row.id, title: back.${titleKey} });${places ? `\n          ${self}.checkPlace(tx, row.id${model.capacity?.closes ? ", viewer" : ""});` : ""}${
            together && group.length
              ? `
          // What went to the trash with it comes back with it.
${members.map((m) => `          ${dataOf(m)}.restoreWith(tx, viewer, \`${model.name}:\${row.id}\`);`).join("\n")}`
              : ""
          }
        }${asks ? `\n        keepAsked(tx, viewer, ${unmerge.includes("paidMoves(") ? "[...asked, ...paidBack(tx, viewer, cameBack)]" : "paidBack(tx, viewer, cameBack)"});` : ""}
      });
    } catch (error) {
      throw refusal(error);
    }
    return { restored: rows.length, skipped: new Set(ids).size - rows.length${unmerge ? ", stayed" : ""} };
  },

${
  c.clearedForGood
    ? `  /** What would lose its reference once these are removed for good, with what goes along, counted by kind. */
  clearedForGood(viewer: Viewer | null, chosen: number[]): Cleared[] {
    const rows = db
      .select(${selectOwner.replace("{ ", `{ ${idFirst}`)})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, chosen), ${trashedRows}))
      .all()${allowed};
    // Those that something still holds stay, and empty nothing.
    const ids = freeOf(rows.map((row) => row.id), ${self}.holding(), ${self}.goesWith);
    return clearing([
${c.clearedForGood}
    ]);
  },

`
    : ""
}  /** Removes the chosen ${inert(n.pluralLabel.toLowerCase())} in the trash for good, with their pictures and documents. */
  removeForGood(viewer: Viewer | null, ids: number[]): { deleted: number; skipped: number } {
    const rows = db
      .select(${selectOwner.replace("{ ", `{ ${idFirst}`)})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, ids), ${trashedRows}))
      .all()${allowed};
    const deleted = ${self}.eraseFree(viewer, rows.map((row) => row.id));
    return { deleted, skipped: new Set(ids).size - deleted };
  },

  /** erase, without those a record still holds, which stay: how many went; refused when none can. */
  eraseFree(viewer: Viewer | null, ids: number[], app = false): number {
    const free = freeOf(ids, ${self}.holding(), ${self}.goesWith);
    // None: the first is tried for a person, for the refusal that says why.
    return eraseFree("${model.name}", free.length || app ? free : ids.slice(0, 1), (${needed.length ? "some" : "lot"}) => {
${
  needed.length
    ? `      let left = some;
      for (;;)
        try {
          ${self}.erase(viewer, left, app);
          return left.length;
        } catch (error) {
          // All that is required at once: what requires it stays, whatever else goes.
          const held = error instanceof StillNeeded ? error.records : new Set<string>();
          const free = held.size ? left.filter((id) => ![...${self}.goesWith(id)].some((record) => held.has(record))) : left;
          if (!free.length || free.length === left.length) throw error;
          left = free;
        }`
    : `      ${self}.erase(viewer, lot, app);
      return lot.length;`
}
    });
  },

  /** Deletes trashed records for good (Delete permanently, Empty trash, the daily job). */
  erase(viewer: Viewer | null, ids: number[], app = false): void {
    let after: (() => void)[] = [];
    try {
      db.transaction((tx) => {
${needed.length ? `        const needs = whatNeeds(tx, [${needed.map(inTrash).join(", ")}]);\n` : ""}        after = ${self}.eraseIn(tx, viewer, app, ids);${needed.length ? "\n        keepFilled(tx, needs);" : ""}
      });
    } catch (error) {
      throw refusal(error);
    }
    // The files only once the rows are gone for good: a refused erase keeps them.
    for (const done of after) done();
  },

  /**
   * The erase, in a transaction of the caller's: what is in the trash pointing to the records
   * first, deepest first (docs/design/delete-together.md), all of it refused unless the viewer may
   * delete every record (only the app itself, the daily job, need not); returns what to do once it
   * commits.
   */
  eraseIn(tx: Tx, viewer: Viewer | null, app: boolean, ids: number[]): (() => void)[] {
    const after: (() => void)[] = [];
    if (ids.length === 0) return after;
    if (ids.length > 500) return byParts(ids, (part) => ${self}.eraseIn(tx, viewer, app, part));${
      eraseMembers
        ? `
${eraseMembers}`
        : ""
    }
    const rows = tx
      .select(${selectOwner.replace("{ ", `{ ${idFirst}`)})
      .from(${n.table})
      .where(and(inArray(${n.table}.id, ids), isNotNull(${n.table}.deletedAt)))
      .all();
    if (!app && rows.some(${each} => !allows(${n.access}.delete, viewer, ${rowOwner}))) throw new AccessDenied(viewer !== null);${paid.self || paid.listed ? `\n    if (!app) keepPaid(tx, viewer, "${model.name}", rows.map((row) => row.id));` : ""}
    for (const row of rows) {
      const gone = tx.delete(${n.table}).where(eq(${n.table}.id, row.id)).returning().get();
      if (gone) audit(tx, viewer, { action: "removed", model: "${model.name}", record: row.id, title: ${longTitle(model) ? `titleOf(gone.${titleKey})` : `gone.${titleKey}`} });${sends ? `\n      if (gone) removeCopies(tx, "${model.name}", row.id);` : ""}
    }${
      pictures.length
        ? `
    after.push(() => {
      for (const row of rows) {
${dropPictures(
  () => "undefined",
  () => "([] as string[])",
).replace(/^ {4}/gm, "        ")}      }
    });`
        : ""
    }
    return after;
  },

  /** What has been in the trash for thirty days goes for good (once a day, see trash.server.ts). */
  purge(now = Date.now()): number {
    const old = db
      .select({ id: ${n.table}.id${roots.length ? `, deletedWith: ${n.table}.deletedWith` : ""} })
      .from(${n.table})
      .where(lt(${n.table}.deletedAt, new Date(now - TRASH_DAYS * DAY)))
      .all()${roots.length ? "\n      // What went with a record that is still there goes when it does.\n      .filter((row) => !(row.deletedWith && rootInTrash(row.deletedWith)))" : ""}
      .map((row) => row.id);
    try {
      return ${self}.eraseFree(null, old, true);
    } catch (error) {
      // All of them are held (an erase refuses with no other Conflict): they stay, and the trash names what holds them.
      if (!(error instanceof Conflict)) throw error;
      return 0;
    }
  },${
    roots.length
      ? `

  /**
   * Moves the live ${inert(n.pluralLabel.toLowerCase())} the condition fits to the trash with another record
   * (docs/design/delete-together.md), marked as its group; the viewer must be allowed to delete each.
   */
  trashWith(tx: Tx, viewer: Viewer | null, fits: SQL, tag: string, when: Date): void {
    const rows = tx.select().from(${n.table}).where(and(fits, isNull(${n.table}.deletedAt))).all();
    ${signedIn ? "for (const row of rows)" : "if (rows.length)"}
      if (!allows(${n.access}.delete, viewer, ${rowOwner})) throw new Conflict(${JSON.stringify(`no-right:${n.label}`)});${
        closes
          ? `
    // Closed to its owner (appointments.md §10): what it belongs to does not take it along either.
    if (rows.some((row) => ${closes.stops(`${n.access}.delete`, "row")})) throw new Conflict("change-closed");`
          : ""
      }${
        keeps
          ? `
    // Its owner keeps a place from the deadline on (booking.md §7): what it belongs to does not take it along either.
    if (!${byRole(`${n.access}.delete`)} && rows.some((row) => ${n.data}.closedSince(row.id, tx))) throw new Conflict("cancel-closed");`
          : ""
      }
    if (rows.length === 0) return;${c.guarded ? `\n    // Nor does it take along what a closed list holds (closed-lines.md).\n    keepWhole(tx, "${model.name}", rows.map((row) => row.id));` : ""}${paid.self || paid.listed ? `\n    keepPaid(tx, viewer, "${model.name}", rows.map((row) => row.id));` : ""}
    tx.update(${n.table}).set({ deletedAt: when, deletedBy: personOf(viewer), deletedWith: tag }).where(and(fits, isNull(${n.table}.deletedAt))).run();
    for (const row of rows) {
      audit(tx, viewer, { action: "trashed", model: "${model.name}", record: row.id, title: row.${titleKey}, details: { with: tag } });${tell('"deleted"', "row").replace("\n        ", "\n      ")}${sends ? `\n      endLinks(tx, viewer, "${model.name}", row.id, "trashed");` : ""}
    }
  },

  /** Takes the ${inert(n.pluralLabel.toLowerCase())} that went to the trash with a record out of it again. */
  restoreWith(tx: Tx, viewer: Viewer | null, tag: string): void {${
    sends
      ? `
    for (const row of tx.select({ id: ${n.table}.id, deletedAt: ${n.table}.deletedAt }).from(${n.table}).where(eq(${n.table}.deletedWith, tag)).all())
      if (row.deletedAt) endLinks(tx, viewer, "${model.name}", row.id, "trashed", row.deletedAt);`
      : ""
  }
    const back = tx.update(${n.table}).set({ deletedAt: null, deletedBy: null, deletedWith: null }).where(eq(${n.table}.deletedWith, tag)).returning().all();
    for (const row of back)${places ? " {" : ""}
      audit(tx, viewer, { action: "restored", model: "${model.name}", record: row.id, title: row.${titleKey}, details: { with: tag } });${places ? `\n      ${n.data}.checkPlace(tx, row.id${model.capacity?.closes ? ", viewer" : ""});\n    }` : ""}
  },`
      : ""
  }`;
}

/** Records a computed field is added up over in one call, at most (computedRows in a data module). */
export const COMPUTED_ROWS = 10_000;

/** Records visitors may add to a model before it takes no more (see create in a data module). */
export const VISITOR_ROWS = 10_000;
/**
 * The roles that write on our side of a conversation of the model's records (support-portal-path.md
 * §4): granted read or write on everyone's records, and administrators.
 */
export function oursRoles(model: ModelIR, auth: AuthIR): string[] {
  return auth.roles
    .filter(({ name, grants }) => {
      if (name === "admin" || grants === "all") return true;
      return (["read", "write"] as const).some((k) => {
        const g = grants[k];
        return g === "all" || (g?.includes(model.name) ?? false);
      });
    })
    .map((r) => r.name);
}

/**
 * Whether the model's records are messages of a conversation (conversation.md §2), so its side is
 * written by who the viewer is (support-portal-path.md §4): its own `thread` says so, a record page
 * shows it as a conversation, or a mail's reply becomes one of its records.
 */
export function isMessageModel(model: ModelIR, ir: SpecIR, ux: UxIR): boolean {
  if (model.thread?.side) return true;
  if (ir.incoming.some((i) => i.reply?.create === model.name)) return true;
  return ir.models.some((m) =>
    lists(m).some((f) => f.type.model === model.name && threadLists(m, ir, ux).includes(f.name)),
  );
}

/** Whether a change may move a record of the model to another owner, so its data module has ownedAfter (T819). */
export function ownerRuled(model: ModelIR, signedIn: boolean): boolean {
  return (
    signedIn && (addressOwned(model) || userFields(model).some((f) => f.name === model.ownedBy))
  );
}

/** Whether anyone may look at the app at another time: it has a model with a show window (show-window.md §6). */
export const looks = (ir: SpecIR) => ir.models.some((m) => m.window);

/** What a data module takes from the request trace: the time it reads, and the time looked at. */
function traceImports(model: ModelIR, ir: SpecIR): string {
  const wanted = [
    ...(looks(ir) ? ["lookingAt"] : []),
    ...(model.window || [model, ...shownModels(model, ir)].some((m) => windowedLists(m, ir))
      ? ["requestNow"]
      : []),
  ];
  return wanted.length ? `import { ${wanted.join(", ")} } from "#/kit/trace.server";\n` : "";
}

/** What a model's preview functions read of it. */
interface PreviewBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ownedAuto: boolean;
  veils: string[];
}

/**
 * previewed and asVisitors: a public page looked at another time is drawn as its visitors get it,
 * narrowed further by the person's own rights (show-window.md §6). Both are nothing at the real clock.
 */
function previewFunctions(c: PreviewBlock): string {
  const { model, n, ownedAuto, veils } = c;
  const self = n.data;
  const shaped = [
    `${self}.shownRefs(null, rows)`,
    ...(ownedAuto
      ? ["shown.map((row) => shownTo(null, row as R & { ownerId: string | null }))"]
      : []),
    ...(veils.length ? ["veiled(null, shown as (R & { id: number })[])"] : []),
  ];
  return `

  /** While a person looks at another time, what visitors may read; else nothing more (show-window.md §6). */
  previewed(viewer: Viewer | null) {
    return lookingAt() && personOf(viewer) ? ${model.window ? `${self}.scoped(null)` : `${self}.readable(null)`} : undefined;
  },

  /** Rows as visitors get them while a person looks at another time: a related record they may not read a dash, what they are not sent left out. */
  asVisitors<R extends Record<string, unknown>>(viewer: Viewer | null, rows: R[]): R[] {
    if (!lookingAt() || !personOf(viewer)) return rows;
    ${
      shaped.length === 1
        ? `return ${shaped[0]};`
        : `let shown = ${shaped[0]};\n${shaped
            .slice(1)
            .map((s) => `    shown = ${s} as R[];`)
            .join("\n")}\n    return shown;`
    }
  },`;
}
