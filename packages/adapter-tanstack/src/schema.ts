// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).

import {
  type AuthIR,
  type ContentIR,
  datesBy,
  emptyUx,
  type FieldIR,
  humanize,
  isPicture,
  isPictures,
  isUpload,
  kebab,
  type ModelIR,
  SAMPLE_OWNER,
  type SpecIR,
  snake,
  storesFiles,
  storesPictures,
  USER_MODEL,
  type UxIR,
  uniqueScope,
} from "@smithable/core";
import { authTables, hasInvitations, hasSignIn } from "./auth.js";
import { samplePeople } from "./dev-door.js";
import { INCOMING_SEEN_TABLE, MAIL_THREADS_TABLE } from "./incoming.js";
import { hasKeys, KEY_TABLE } from "./keys.js";
import { momentImports } from "./moments.js";
import { hasOutbox, linkEntries, pushEntries, smsEntries } from "./outgoing.js";
import { calendarStarts } from "./pages/calendar.js";
import { sampleRows } from "./sample-data.js";
import {
  addressOwned,
  creatorOwned,
  dataKey,
  type GenerateOptions,
  HEADER,
  hasFavorites,
  indent,
  literal,
  modelNamed,
  ownerKey,
  references,
  storedFields,
  storedLiteral,
  tableNames,
  threadLists,
} from "./shared.js";
import { hasTimerSteps, TIMER_STEPS_TABLE } from "./timer-steps.js";
import { TIMER_RUNS_TABLE } from "./timers.js";

// ── Database ─────────────────────────────────────────────────────────────────

export function schemaModule(
  ir: SpecIR,
  auth: AuthIR,
  ux: UxIR = emptyUx(),
  content?: ContentIR,
  keepsPayments = false,
): string {
  // Payments once made stay when the last entry goes (payments.md §3.3): so do their tables.
  const payments = ir.payments.length > 0 || keepsPayments;
  const imports = new Set(["integer", "sqliteTable"]);
  if (hasSignIn(auth)) for (const i of ["index", "text"]) imports.add(i);
  if (pushEntries(ir, auth).length || smsEntries(ir, auth).length) imports.add("uniqueIndex");
  const tables = ir.models.map((model) => {
    const n = tableNames(model);
    // Where each unique field is unique (docs/design/uniqueness.md): among one owner's records
    // or in the whole app; a number counting up is unique by its nature (orders.md §4).
    const scopeOf = (f: FieldIR) => uniqueScope(f.unique || Boolean(f.sequence), model, auth);
    // A value unique per owner is an index over the owner and the field; with a trash, a unique
    // value is unique among the live records (docs/design/trash.md §2): an index over them, not
    // the column's own constraint.
    const indexed = (f: FieldIR) => scopeOf(f) === "owner" || Boolean(model.trash);
    const reference = (field: FieldIR, target: string, type: string) => {
      const onDelete = field.required ? "restrict" : "set null";
      let expr = `${type}()`;
      if (field.required) expr += ".notNull()";
      if (scopeOf(field) && !indexed(field)) expr += ".unique()";
      // Tables that refer to each other (or to themselves) need the column's type said, as
      // Drizzle's docs show, or TypeScript cannot infer either table.
      const cycle =
        field.type.kind === "relation" &&
        field.type.model !== USER_MODEL &&
        reaches(ir, field.type.model, model.name);
      if (cycle) imports.add("type AnySQLiteColumn");
      return `${expr}.references(${cycle ? "(): AnySQLiteColumn" : "()"} => ${target}.id, { onDelete: ${JSON.stringify(onDelete)} })`;
    };
    const columns = model.fields.flatMap((field) => {
      if (field.type.kind === "relation") {
        if (field.type.many) return [];
        const isUser = field.type.model === USER_MODEL;
        if (isUser) imports.add("text");
        const target = isUser ? "user" : tableNames(modelNamed(ir, field.type.model)).table;
        return [`  ${field.name}Id: ${reference(field, target, isUser ? "text" : "integer")},`];
      }
      const { expr, uses } = column(
        { ...field, unique: Boolean(scopeOf(field)) && !indexed(field) },
        ir.app.timezone,
      );
      imports.add(uses);
      return [`  ${field.name}: ${expr},`];
    });
    if (hasSignIn(auth) && creatorOwned(model))
      columns.push(`  ownerId: text().references(() => user.id, { onDelete: "set null" }),`);
    // The owner's column first for a per-owner value, once when the rule names it itself (ownedBy).
    const on = (fields: FieldIR[], owner: boolean) =>
      [
        ...new Set([
          ...(owner ? [`t.${ownerKey(model)}`] : []),
          ...fields.map((f) => `t.${dataKey(f)}`),
        ]),
      ].join(", ");
    const constraint = (fields: FieldIR[], owner: boolean) =>
      model.trash
        ? `uniqueIndex(${JSON.stringify(`${n.sqlTable}_${fields.map((f) => snake(dataKey(f))).join("_")}_unique`)}).on(${on(fields, owner)}).where(sql\`\${t.deletedAt} is null\`)`
        : `unique().on(${on(fields, owner)})`;
    const alone = model.fields
      .filter((f) => scopeOf(f) && indexed(f) && !(f.type.kind === "relation" && f.type.many))
      .map((f) => constraint([f], scopeOf(f) === "owner"));
    // Fields unique together (docs/design/uniqueness.md), per owner when their scope says so.
    const together = (model.unique ?? []).map((u) =>
      constraint(
        u.fields.map((name) => model.fields.find((f) => f.name === name) as FieldIR),
        uniqueScope(u.scope, model, auth) === "owner",
      ),
    );
    const uniques = [...alone, ...together];
    const perOwner =
      model.fields.some((f) => scopeOf(f) === "owner") ||
      (model.unique ?? []).some((u) => uniqueScope(u.scope, model, auth) === "owner");
    if (uniques.length) imports.add(model.trash ? "uniqueIndex" : "unique");
    // The trash (docs/design/trash.md): when and by whom a record was deleted, and with which
    // record when it went as part of a group (docs/design/delete-together.md); an index over the
    // live records only keeps every reader as fast as without it.
    const trash = model.trash
      ? `
  /** In the trash since, and by whom (docs/design/trash.md); live records have neither. */
  deletedAt: integer({ mode: "timestamp_ms" }),
  deletedBy: text(),
  /** The record it went to the trash with ("Customer:12"), restored with it (docs/design/delete-together.md). */
  deletedWith: text(),`
      : "";
    const live = model.trash
      ? [
          `index(${JSON.stringify(`${n.sqlTable}_live`)}).on(t.${hasSignIn(auth) || model.ownedBy ? ownerKey(model) : "id"}).where(sql\`\${t.deletedAt} is null\`)`,
          `index(${JSON.stringify(`${n.sqlTable}_deleted_with`)}).on(t.deletedWith).where(sql\`\${t.deletedWith} is not null\`)`,
        ]
      : [];
    const coveredOwner = Boolean(model.trash || (perOwner && uniques.length));
    const foreignKeys = [
      ...new Set([
        ...((hasSignIn(auth) || model.ownedBy) && !coveredOwner ? [ownerKey(model)] : []),
        ...model.fields
          .filter((f) => f.type.kind === "relation" && !f.type.many && !f.unique)
          .map((f) => `${f.name}Id`)
          .filter((col) => !(coveredOwner && col === ownerKey(model))),
      ]),
    ];
    if (foreignKeys.length) imports.add("index");
    const foreignIndexes = foreignKeys.map(
      (col) => `index(${JSON.stringify(`${n.sqlTable}_${snake(col)}_idx`)}).on(t.${col})`,
    );
    if (model.trash) imports.add("text");
    const extras = [...uniques, ...foreignIndexes, ...live];
    const body = `{
  id: integer().primaryKey({ autoIncrement: true }),
${columns.join("\n")}
  createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer({ mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),${trash}${
      model.window
        ? `
  /** On show from, and until (docs/design/show-window.md §3): empty is no limit; outside them only those who may change it read it. */
  windowFrom: integer({ mode: "timestamp_ms" }),
  windowUntil: integer({ mode: "timestamp_ms" }),`
        : ""
    }${
      model.heldByPayment
        ? `
  /** Held for its payment since (payments.md §3.2): shown nowhere, counted where counting protects. */
  payHeldAt: integer({ mode: "timestamp_ms" }),`
        : ""
    }
}`;
    return extras.length
      ? `${perOwner ? "// Values unique per owner are unique among one owner's records (docs/design/uniqueness.md).\n" : ""}export const ${n.table} = sqliteTable(
  ${JSON.stringify(n.sqlTable)},
  ${indent(body, 2)},
  (t) => [${extras.join(", ")}],
);`
      : `export const ${n.table} = sqliteTable(${JSON.stringify(n.sqlTable)}, ${body});`;
  });
  // Each viewer's own marks (marketplace.md §2.3): one per person and record, gone with either.
  for (const model of ir.models.filter((m) => hasFavorites(m, ir, auth))) {
    const n = tableNames(model);
    imports.add("unique");
    tables.push(`// The records people marked as favorites: each person's own, never shown to others.
export const ${n.table}Favorites = sqliteTable(
  ${JSON.stringify(`${n.sqlTable}_favorites`)},
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    recordId: integer()
      .notNull()
      .references(() => ${n.table}.id, { onDelete: "cascade" }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [unique().on(t.userId, t.recordId)],
);`);
  }
  // Each viewer's read marks on a record whose page shows a conversation (conversation.md §2):
  // when they last read it, for its unread badge; one per person and record, gone with either.
  for (const model of ir.models.filter(
    (m) => hasSignIn(auth) && threadLists(m, ir, ux).length > 0,
  )) {
    const n = tableNames(model);
    imports.add("unique");
    tables.push(`// When each person last read a record's conversation: their own, never shown to others.
export const ${n.table}Reads = sqliteTable(
  ${JSON.stringify(`${n.sqlTable}_reads`)},
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    recordId: integer()
      .notNull()
      .references(() => ${n.table}.id, { onDelete: "cascade" }),
    readAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [unique().on(t.userId, t.recordId)],
);`);
  }
  const relationBlocks = ir.models.flatMap((model) => {
    const n = tableNames(model);
    const entries = model.fields.flatMap((field) => {
      if (field.type.kind !== "relation") return [];
      const target =
        field.type.model === USER_MODEL
          ? "user"
          : tableNames(modelNamed(ir, field.type.model)).table;
      const name = relationName(ir, model, field);
      return field.type.many
        ? [`  ${field.name}: many(${target}${name ? `, { relationName: ${name} }` : ""}),`]
        : [
            `  ${field.name}: one(${target}, { fields: [${n.table}.${field.name}Id], references: [${target}.id]${name ? `, relationName: ${name}` : ""} }),`,
          ];
    });
    if (entries.length === 0) return [];
    const helpers = ["one", "many"].filter((h) => entries.some((e) => e.includes(`${h}(`)));
    return [
      `export const ${n.table}Relations = relations(${n.table}, ({ ${helpers.join(", ")} }) => ({\n${entries.join("\n")}\n}));`,
    ];
  });
  const authBlock = hasSignIn(auth)
    ? [
        authTables(
          auth,
          hasInvitations(ir, auth),
          ir.models.some((m) => m.window),
        ),
      ]
    : [];
  for (const used of ["index", "integer", "text"]) imports.add(used);
  if (ir.timers.length || ir.incoming.length || payments || linkEntries(ir, content).length)
    imports.add("uniqueIndex");
  const pictures = ir.models.some((m) => m.fields.some(storesPictures));
  const documents = ir.models.some((m) => m.fields.some(storesFiles));
  const stored = [...(pictures ? ["Picture"] : []), ...(documents ? ["StoredFile"] : [])];
  const trashed = ir.models.some((m) => m.trash);
  const orm = [
    ...(relationBlocks.length ? ["relations"] : []),
    ...(trashed || payments ? ["sql"] : []),
  ];
  return `${HEADER}${orm.length ? `import { ${orm.join(", ")} } from "drizzle-orm";\n` : ""}import { ${[...imports].sort().join(", ")} } from "drizzle-orm/sqlite-core";
${momentImports(tables.join("\n"))}${stored.length ? `import type { ${stored.join(", ")} } from "#/kit/uploads";\n` : ""}
${[...authBlock, AUDIT_TABLE, ...(ir.models.some((m) => m.review) ? [FILE_REVIEW_TABLE] : []), ...(ir.models.some((m) => m.fields.some(isUpload)) ? [UPLOADS_TABLE] : []), ...(hasKeys(ir, auth) ? [KEY_TABLE] : []), ...(hasOutbox(ir) ? [OUTGOING_TABLE, OUTGOING_CALL_TABLE] : []), ...(pushEntries(ir, auth).length || smsEntries(ir, auth).length ? [CHOICES_TABLE] : []), ...(pushEntries(ir, auth).length ? PUSH_TABLES : []), ...(pushEntries(ir, auth).length || ir.payments.length ? [APP_KEYS_TABLE] : []), ...(payments ? PAYMENT_TABLES : []), ...(linkEntries(ir, content).length ? SENT_TABLES : []), ...(smsEntries(ir, auth).length ? SMS_TABLES : []), ...(ir.timers.length ? [TIMER_RUNS_TABLE] : []), ...(hasTimerSteps(ir) ? [TIMER_STEPS_TABLE] : []), ...(ir.incoming.length || ir.payments.length ? [INCOMING_SEEN_TABLE] : []), ...(ir.incoming.some((i) => i.reply) ? [MAIL_THREADS_TABLE] : []), ...(ir.models.some((m) => m.fields.some((f) => f.sequence)) ? [SEQUENCES_TABLE] : []), ...tables, ...relationBlocks].join("\n\n")}
`;
}

/**
 * The name a list and its reference share, where Drizzle cannot pair them by their tables alone: the
 * two models have more between them (a copy's current loan beside its loans), or are the same one.
 */
function relationName(ir: SpecIR, model: ModelIR, field: FieldIR): string | undefined {
  if (field.type.kind !== "relation" || field.type.model === USER_MODEL) return undefined;
  const other = modelNamed(ir, field.type.model);
  // The model that lists, and the one listed, which holds the reference.
  const [lister, listed] = field.type.many ? [model, other] : [other, model];
  const between = (from: ModelIR, to: ModelIR) =>
    from.fields.filter((f) => f.type.kind === "relation" && f.type.model === to.name);
  if (!between(lister, listed).some((f) => f.type.kind === "relation" && f.type.many))
    return undefined;
  const back = between(listed, lister);
  if (lister !== listed && back.length < 2) return undefined;
  // A list has exactly one reference back (checkRelations in core).
  const reference = back.find((f) => f.type.kind === "relation" && !f.type.many);
  return reference && JSON.stringify(`${listed.name}.${reference.name}`);
}

/**
 * Why the schema module cannot hold these models' tables: two of its tables with one name, in the
 * code or in the database, or one named like something the module imports. Read from the module, so
 * a table of any feature counts, and only where the app has it.
 */
export function tableClash(module: string, models: ModelIR[]): string | undefined {
  const all = (pattern: RegExp) => [...module.matchAll(pattern)].map((m) => m[1] as string);
  const imported = all(/^import (?:type )?\{ (.*) \} from /gm).flatMap((names) =>
    names.split(", ").map((name) => name.replace("type ", "")),
  );
  const twice = [
    [...imported, ...all(/^export const (\w+) = /gm)],
    all(/^export const \w+ = sqliteTable\(\s*"([^"]+)"/gm),
  ].flatMap((names) => names.filter((name, i) => names.indexOf(name) !== i));
  if (!twice.length) return undefined;
  const named = models.filter((m) => {
    const { table, sqlTable } = tableNames(m);
    return twice.includes(table) || twice.includes(sqlTable);
  });
  const [first, second] = named;
  if (!first) return `Two parts of the app would make the table ${twice[0]}.`;
  const { table } = tableNames(first);
  return second && tableNames(second).table === table
    ? `The models ${first.name} and ${second.name} would both make the table ${table}: give one another name.`
    : `The model ${first.name} would make the table ${table}, which the app itself uses: give the model another name.`;
}

/**
 * Who changed what (docs/design/logging.md §3.3), in every app: written by src/kit/audit.server.ts
 * in the change's own transaction, never edited by the app.
 */
/**
 * The counters of the numbers counting up (`sequence: true`, docs/design/orders.md §4): one row per
 * field, or per field and owner where it is unique per owner, advanced by src/kit/sequence.server.ts
 * in the record's own transaction; a number is never given twice.
 */
const SEQUENCES_TABLE = `export const sequences = sqliteTable("sequences", {
  /** "Order.number", or "Order.number:<owner id>" where the number is unique per owner. */
  key: text().primaryKey(),
  /** The last number given. */
  last: integer().notNull(),
});`;

const AUDIT_TABLE = `export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    at: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    trace: text(),
    /** A user's id, a key's name, "visitor", or "the app" for its own work. */
    who: text().notNull(),
    role: text(),
    address: text(),
    browser: text(),
    /** created, changed, deleted, copied, or an action's name. */
    action: text().notNull(),
    model: text(),
    recordId: integer(),
    title: text(),
    fields: text({ mode: "json" }).$type<string[]>(),
    details: text({ mode: "json" }).$type<Record<string, unknown>>(),
  },
  (t) => [index("audit_log_at").on(t.at), index("audit_log_record").on(t.model, t.recordId)],
);`;

/**
 * Uploads that wait for review (docs/design/file-review.md): one row per file a person sent to a
 * reviewed field. Pending until a reviewer decides; a file with no row (sample data, files from
 * before review was turned on, a reviewer's own) is not held. Kept thirty days after the decision.
 */
/**
 * Files stored for a record that is not saved yet (docs/design/attachments.md §6): who uploaded
 * each one, for which field, and the receipt its upload gave. A record takes a new file only with
 * its receipt (src/kit/receipts.server.ts).
 */
const UPLOADS_TABLE = `export const uploads = sqliteTable(
  "uploads",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** The stored file's name under uploads/ (src/kit/uploads.ts). */
    file: text().notNull(),
    model: text().notNull(),
    field: text().notNull(),
    /** Who uploaded it; nothing for a visitor. */
    uploader: text(),
    receipt: text().notNull(),
    /** A successful attachment keeps permission reusable; only pending claims hold orphan bytes. */
    attached: integer({ mode: "boolean" }).notNull().default(false),
    at: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("uploads_receipt").on(t.receipt), index("uploads_at").on(t.at)],
);`;

const FILE_REVIEW_TABLE = `export const fileReviews = sqliteTable(
  "file_reviews",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    model: text().notNull(),
    recordId: integer().notNull(),
    field: text().notNull(),
    /** The stored file's name under uploads/ (src/kit/uploads.ts). */
    file: text().notNull(),
    /** pending, approved or rejected. */
    state: text().notNull().default("pending"),
    /** Why it was rejected, shown to the uploader on the record. */
    reason: text(),
    uploadedBy: text(),
    uploadedAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    decidedBy: text(),
    decidedAt: integer({ mode: "timestamp_ms" }),
  },
  (t) => [
    index("file_reviews_record").on(t.model, t.recordId, t.state),
    index("file_reviews_state").on(t.state, t.uploadedAt),
  ],
);`;

/**
 * Outgoing mail (docs/design/integrations.md §4.1b): written by the change's own transaction,
 * sent after it by src/kit/outgoing.server.ts.
 */
const OUTGOING_TABLE = `export const outgoingMail = sqliteTable(
  "outgoing_mail",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    /** The outgoing entry's name in the spec. */
    entry: text().notNull(),
    /** The record told about; none for a custom action's or custom code's (integrations.md §4.3). */
    model: text(),
    recordId: integer(),
    to: text().notNull(),
    subject: text().notNull(),
    text: text().notNull(),
    /** A thread mail's headers (docs/design/mail-threads.md §4): its own id, what it answers, the thread. */
    messageId: text(),
    inReplyTo: text(),
    references: text(),
    replyTo: text(),
    tries: integer().notNull().default(0),
    nextAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    sentAt: integer({ mode: "timestamp_ms" }),
    /** Given up after a day of tries; "Send again" in Activity clears it. */
    failedAt: integer({ mode: "timestamp_ms" }),
    error: text(),
  },
  (t) => [index("outgoing_mail_due").on(t.sentAt, t.failedAt, t.nextAt)],
);`;

/**
 * A sent document (docs/design/record-documents.md §5): the copy of a record's document a mail
 * linked to, as the sender could read it when it was written, and the links to it, one per
 * recipient, each kept as its token's hash. `kind` is "view", or "pay" for a link to pay for a
 * record (payments.md §4.1): no copy, bound to the payments entry, the record and the amount
 * instead. A link's end is stored and never undone.
 */
const SENT_TABLES = [
  `export const sentDocuments = sqliteTable(
  "sent_documents",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    /** The outgoing entry that sent it, and its record. */
    entry: text().notNull(),
    model: text().notNull(),
    recordId: integer().notNull(),
    /** Who sent it (the person whose change it was); none for the app's own. */
    sentBy: text(),
    /** The document's named values as the reader gave them, as JSON. */
    content: text().notNull(),
  },
  (t) => [index("sent_documents_record").on(t.model, t.recordId)],
);`,
  `export const recordLinks = sqliteTable(
  "record_links",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    kind: text({ enum: ["view", "pay"] }).notNull(),
    /** The token's SHA-256, hex: the token itself is only in the mail. */
    tokenHash: text().notNull(),
    /** A view link's copy. */
    documentId: integer().references(() => sentDocuments.id, { onDelete: "cascade" }),
    /** A pay link's payments entry, record, amount (in the currency's smallest unit) and currency. */
    entry: text(),
    model: text(),
    recordId: integer(),
    amount: integer(),
    currency: text(),
    to: text().notNull(),
    until: integer({ mode: "timestamp_ms" }).notNull(),
    /** When and why it ended early: withdrawn, trashed or removed. */
    endedAt: integer({ mode: "timestamp_ms" }),
    ended: text(),
  },
  (t) => [
    uniqueIndex("record_links_token").on(t.tokenHash),
    index("record_links_document").on(t.documentId),
    index("record_links_record").on(t.model, t.recordId),
  ],
);`,
];

/**
 * Calls to named targets (docs/design/integrations.md §4.1), signed with the target's secret:
 * written by the change's own transaction, sent after it by src/kit/outgoing.server.ts.
 */
/**
 * Browser push (docs/design/notifications.md §4): each browser a person turned push on in, which
 * entries they turned on, the pushes to send (one row per person and entry, which devices have
 * it), and the app's own key pair when the settings give none (kept with the data, so a backup
 * keeps the subscriptions valid).
 */
const CHOICES_TABLE = `export const notificationChoices = sqliteTable(
  "notification_choices",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The outgoing entry's name, and the channel the person turned it on for. */
    entry: text().notNull(),
    channel: text({ enum: ["push", "sms"] }).notNull(),
  },
  (t) => [uniqueIndex("notification_choices_one").on(t.userId, t.entry, t.channel)],
);`;

/**
 * Texts (docs/design/notifications.md §5): a person's own number, confirmed by a code texted to
 * it before any other text goes there; and the texts to send, one row per number.
 */
const SMS_TABLES = [
  `export const userPhones = sqliteTable("user_phones", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  phone: text().notNull(),
  /** When the code texted to it was typed back; until then nothing else is texted there. */
  confirmedAt: integer({ mode: "timestamp_ms" }),
  /** The code's hash while one waits, when it stops being good, and the tries left. */
  codeHash: text(),
  codeUntil: integer({ mode: "timestamp_ms" }),
  codeTries: integer().notNull().default(0),
});`,
  `export const outgoingSms = sqliteTable(
  "outgoing_sms",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    entry: text().notNull(),
    model: text(),
    recordId: integer(),
    /** The person's, when it goes to a user; none for a number on a record. */
    userId: text(),
    to: text().notNull(),
    text: text().notNull(),
    tries: integer().notNull().default(0),
    nextAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    sentAt: integer({ mode: "timestamp_ms" }),
    failedAt: integer({ mode: "timestamp_ms" }),
    /** Unknown: the provider may have taken it (no answer); not sent again by itself. */
    unknown: integer({ mode: "boolean" }).notNull().default(false),
    error: text(),
  },
  (t) => [index("outgoing_sms_due").on(t.sentAt, t.failedAt, t.nextAt), index("outgoing_sms_to").on(t.to, t.createdAt)],
);`,
];

const PUSH_TABLES = [
  `export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    usedAt: integer({ mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint").on(t.endpoint), index("push_subscriptions_user").on(t.userId)],
);`,
  `export const outgoingPush = sqliteTable(
  "outgoing_push",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    entry: text().notNull(),
    model: text(),
    recordId: integer(),
    userId: text().notNull(),
    /** The title line and the link: nothing else of the record. */
    title: text().notNull(),
    link: text(),
    /** The subscriptions that have it, so a retry does not push twice to a device. */
    delivered: text({ mode: "json" }).$type<number[]>().notNull().default([]),
    tries: integer().notNull().default(0),
    nextAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    sentAt: integer({ mode: "timestamp_ms" }),
    failedAt: integer({ mode: "timestamp_ms" }),
    error: text(),
  },
  (t) => [index("outgoing_push_due").on(t.sentAt, t.failedAt, t.nextAt)],
);`,
];

/** The app's own keys when the settings give none (push's key pair, the fake provider's secret), kept with the data. */
const APP_KEYS_TABLE = `export const appKeys = sqliteTable("app_keys", {
  name: text().primaryKey(),
  value: text().notNull(),
});`;

/**
 * Payments (docs/design/payments.md §3.3, §4.4): each payment asked of the provider for a record,
 * and its refund lines. Written only by the kit; the paid record is kept as its id, a plain value,
 * so the line stays when a held record is released.
 */
const PAYMENT_TABLES = [
  `export const payments = sqliteTable(
  "payments",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** The payments entry's name and the paid record's id. */
    entry: text().notNull(),
    record: integer().notNull(),
    /** In hundredths of the currency, as asked of the provider. */
    amount: integer().notNull(),
    currency: text().notNull(),
    /** What the payer sees on the provider's page. */
    description: text(),
    status: text({ enum: ["pending", "paid", "failed", "refunding", "refunded"] }).notNull().default("pending"),
    provider: text().notNull(),
    providerMode: text({ enum: ["test", "live"] }).notNull(),
    providerAccount: text(),
    /** The provider's own id for the payment, and its checkout page while it waits. */
    reference: text(),
    checkoutUrl: text(),
    /** What went wrong, in the app's words. */
    note: text(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    paidAt: integer({ mode: "timestamp_ms" }),
    refundedAt: integer({ mode: "timestamp_ms" }),
  },
  (t) => [
    index("payments_record").on(t.entry, t.record),
    index("payments_status").on(t.status, t.createdAt),
    // One pending Payment per entry and record: two Pay presses at once ask for one.
    uniqueIndex("payments_pending").on(t.entry, t.record).where(sql\`\${t.status} = 'pending'\`),
  ],
);`,
  `export const paymentRefunds = sqliteTable("payment_refunds", {
  id: integer().primaryKey({ autoIncrement: true }),
  paymentId: integer()
    .notNull()
    .references(() => payments.id),
  amount: integer().notNull(),
  reference: text(),
  status: text({ enum: ["asked", "done", "refused"] }).notNull().default("asked"),
  /** Why the provider refused it, in its words. */
  note: text(),
  /** Who asked; none for the app itself or the provider's dashboard. */
  by: text(),
  createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});`,
];

const OUTGOING_CALL_TABLE = `export const outgoingCall = sqliteTable(
  "outgoing_call",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    entry: text().notNull(),
    /** The record told about; none for a custom action's or custom code's (integrations.md §4.3). */
    model: text(),
    recordId: integer(),
    /** The target's name; its address and secret are OUTGOING_<TARGET>_URL and _SECRET. */
    target: text().notNull(),
    body: text().notNull(),
    tries: integer().notNull().default(0),
    nextAt: integer({ mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    sentAt: integer({ mode: "timestamp_ms" }),
    failedAt: integer({ mode: "timestamp_ms" }),
    /** The answer's status, or why there was none. */
    status: integer(),
    error: text(),
  },
  (t) => [index("outgoing_call_due").on(t.sentAt, t.failedAt, t.nextAt)],
);`;

export function column(field: FieldIR, timeZone?: string): { expr: string; uses: string } {
  let expr: string;
  let uses = "text";
  if (field.type.kind === "relation") throw new Error("References are columns of their own.");
  if (field.type.kind === "choice") {
    expr = `text({ enum: ${literal(field.type.values)} })`;
  } else {
    switch (field.type.name) {
      case "int":
      case "money":
        uses = "integer";
        expr = "integer()";
        break;
      case "decimal":
        uses = "real";
        expr = "real()";
        break;
      case "bool":
        uses = "integer";
        expr = `integer({ mode: "boolean" })`;
        break;
      case "datetime":
        uses = "integer";
        expr = `integer({ mode: "timestamp_ms" })`;
        break;
      case "picture":
        // The stored file, its description and size (src/kit/uploads.ts), as JSON.
        expr = `text({ mode: "json" }).$type<Picture>()`;
        break;
      case "pictures":
        // Several of them, the first the cover.
        expr = `text({ mode: "json" }).$type<Picture[]>()`;
        break;
      case "file":
      case "sound":
        // The stored document or sound, the name it was sent with, its kind and size, as JSON.
        expr = `text({ mode: "json" }).$type<StoredFile>()`;
        break;
      case "files":
        expr = `text({ mode: "json" }).$type<StoredFile[]>()`;
        break;
      default:
        expr = "text()";
    }
  }
  if (field.required) expr += ".notNull()";
  if (field.unique) expr += ".unique()";
  if (field.default !== undefined) {
    if (field.type.kind === "scalar" && field.type.name === "datetime") {
      expr += `.$defaultFn(() => ${storedLiteral(field, field.default, timeZone)})`;
    } else if (field.type.kind === "scalar" && field.type.name === "money") {
      expr += `.default(${Math.round(Number(field.default) * 100)})`;
    } else {
      expr += `.default(${JSON.stringify(field.default)})`;
    }
  }
  return { expr, uses };
}

/**
 * A model's rows for the seed: its sample file's (samples/<Model>.yml) when it has one, with a
 * date and time read as written, or generated ones.
 */
function seedRows(
  model: ModelIR,
  options: Pick<GenerateOptions, "samples" | "content">,
  /** The models the seed makes no records of: a reference to one is left empty. */
  skipped: ReadonlySet<string>,
) {
  const own = options.samples?.[model.name];
  // A number counting up is given when the seed runs, from the app's own counter (seedModule).
  const counting = model.fields.filter((f) => f.sequence).map((f) => f.name);
  // A generated reference points at one of the related model's rows: a sample file may have
  // fewer than the generated ones (a starter's four clients).
  if (!own)
    return sampleRows(model, options.content).map((row) => {
      for (const field of model.fields) {
        if (field.type.kind !== "relation") continue;
        if (skipped.has(field.type.model)) row[field.name] = null;
        const rows = options.samples?.[field.type.model];
        const id = row[field.name];
        if (rows && typeof id === "number")
          row[field.name] = rows.length ? ((id - 1) % rows.length) + 1 : null;
      }
      for (const name of counting) row[name] = null;
      return row;
    });
  return own.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        const field = model.fields.find((f) => f.name === name);
        return [
          name,
          field?.type.kind === "scalar" &&
          field.type.name === "datetime" &&
          typeof value === "string"
            ? `${value}:00Z`
            : value,
        ];
      }),
    ),
  );
}

/**
 * A model's numbers counting up, for the seed: each one's key, and the code naming a record's
 * counter as the app's own create does (sequenceEntries in shared.ts), per owner where it is.
 */
function numbersOf(model: ModelIR, auth?: AuthIR) {
  return model.fields
    .filter((f) => f.sequence)
    .map((f) => {
      const name = `${model.name}.${f.name}`;
      const perOwner = auth && uniqueScope(f.unique || true, model, auth) === "owner";
      return {
        key: dataKey(f),
        counter: perOwner
          ? `(r) => \`${name}:\${r.${ownerKey(model)} ?? null}\``
          : `() => ${JSON.stringify(name)}`,
      };
    });
}

export function seedModule(
  ir: SpecIR,
  options: Pick<GenerateOptions, "samples" | "people"> &
    Partial<Pick<GenerateOptions, "auth" | "content" | "ux">> = {},
): string {
  // A record that must refer to a user cannot be invented, nor can records that need it; nor
  // a person's place (a model with a capacity): every place stays free. Nor bookings of someone's
  // time or their time away (appointments.md): every free time stays free. Unless the app's
  // samples file holds them: validate keeps those within the places there are. Nor has a model
  // whose samples file is an empty list any.
  const skipped = new Set<string>(
    ir.models
      .filter((m) => {
        const own = options.samples?.[m.name];
        return own ? own.length === 0 : m.capacity || m.occupies;
      })
      .map((m) => m.name)
      .concat(ir.models.flatMap((m) => (m.schedule?.away ? [m.schedule.away.model] : []))),
  );
  // Until none is added: in a ring, no order has every model after those it needs.
  for (let before = -1; before !== skipped.size; ) {
    before = skipped.size;
    for (const model of ir.models)
      if (
        model.fields.some(
          (f) =>
            f.required &&
            f.type.kind === "relation" &&
            (f.type.model === USER_MODEL || skipped.has(f.type.model)),
        )
      )
        skipped.add(model.name);
  }
  const ordered = dependencyOrder(ir.models).filter((m) => !skipped.has(m.name));
  // A sample record's owner (`owner:` in its file): the sample user's id, in a build that has
  // the sample users (below), or their address where the record is owned by one.
  const sampleUsers = options.auth && hasSignIn(options.auth) ? samplePeople(options.people) : [];
  const ownerOf = (model: ModelIR, row: Record<string, unknown>) => {
    const person = sampleUsers.find((u) => u.name === row[SAMPLE_OWNER]);
    if (!person) return undefined;
    return addressOwned(model)
      ? JSON.stringify(person.email)
      : `SAMPLE_USERS ? ${JSON.stringify(person.id)} : null`;
  };
  // What the rows use of the kit's zoned.ts, told as they are written: a text may look like a call.
  const helpers = new Set<string>();
  // Models that refer to each other in a ring: whichever comes first names records not there yet.
  const rings = ordered.some((model, i) =>
    references(model).some((f) => ordered.findIndex((m) => m.name === f.type.model) > i),
  );
  // The tables the samples refer to: records of the developer's own there may leave out those named.
  const referred = new Set<string>();
  const refers = (samples: string, tables: Iterable<string>, code: string) =>
    `addSamples(${JSON.stringify(samples)}, [${[...tables].map((t) => JSON.stringify(t)).join(", ")}], () => {\n  ${indent(code, 2).replace(/^ +$/gm, "")}\n});`;
  const blocks = ordered.flatMap((model) => {
    const n = tableNames(model);
    // A calendar's records are placed around the day the samples are loaded, never an empty week.
    const [inCalendar] = calendarStarts(model, ir);
    // So are those a section shows as dates, all in the weeks to come where no calendar has them.
    const dates = ir.pages
      .flatMap((p) =>
        p.sections.map((s) => ({ s, look: options.ux?.pages[p.id]?.looks?.[s.name] })),
      )
      .flatMap(({ s, look }) =>
        s.kind === "records" && s.model === model.name && look?.layout === "dates"
          ? (datesBy(model, look) ?? [])
          : [],
      );
    const starts = new Set([...(inCalendar ? [inCalendar] : []), ...dates.map((d) => d.starts)]);
    // An end and the start it moves with, also where another section is led by that end.
    const startOf = new Map<FieldIR, FieldIR>();
    // Ends chain (depart, arrive, return); two sections naming the same two dates pair them once.
    const leadsTo = (from: FieldIR | undefined, to: FieldIR): boolean =>
      from !== undefined && (from === to || leadsTo(startOf.get(from), to));
    for (const d of dates) if (d.ends && !leadsTo(d.starts, d.ends)) startOf.set(d.ends, d.starts);
    const firstOf = (field: FieldIR): FieldIR => {
      const start = startOf.get(field);
      return start ? firstOf(start) : field;
    };
    // What a calendar shows is in its weeks, this one first: its own date, or the start that moves it.
    const thisWeek = inCalendar && firstOf(inCalendar);
    const seeded = seedRows(model, options, skipped);
    // Where such a date may not be the same twice, the samples keep their distance: all of them
    // move by the same number of weeks, counted here from the first one's.
    const moved = [...starts, ...startOf.keys()];
    const apart = moved.some(
      (f) => f.unique || model.unique?.some((u) => u.fields.includes(f.name)),
    );
    const week = (value: unknown) =>
      Math.floor((Date.parse(String(value).slice(0, 10)) / 86_400_000 + 3) / 7);
    const first = Math.min(
      ...seeded.flatMap((r) => moved.map((f) => week(r[f.name]))).filter(Number.isFinite),
    );
    const rows = seeded.map((row, i) => {
      const weekOf = (field: FieldIR) =>
        (apart ? week(row[field.name]) - first : i % 2) + (field === thisWeek ? 0 : 1);
      // A place or a time that is a sample user's is taken only where that user is: elsewhere
      // it would be nobody's place in a real session, which only staff could free.
      const held = Boolean(
        (model.capacity || model.occupies) && ownerOf(model, row)?.startsWith("SAMPLE_USERS ?"),
      );
      const owner = held
        ? JSON.stringify(sampleUsers.find((u) => u.name === row[SAMPLE_OWNER])?.id)
        : ownerOf(model, row);
      const entries = storedFields(model).map((field) => {
        if (owner && field.name === model.ownedBy && !creatorOwned(model))
          return `${addressOwned(model) ? field.name : dataKey(field)}: ${owner}`;
        // A sample file's picture: its file under public/images/samples/, and its description.
        const own = row[field.name];
        // A sample file's picture an AI made says so (generated: true), and may say its kind
        // (picture-kinds.md §2); the numbered ones are, by pictures.json.
        const sample = (picture: string | number, alt: string, generated?: true, kind?: string) =>
          `samplePicture(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(picture)}, ${JSON.stringify(alt)}${generated ? ", true" : kind ? ", undefined" : ""}${kind ? `, ${JSON.stringify(kind)}` : ""})`;
        if (isPicture(field) && own && typeof own === "object" && "picture" in own)
          return `${dataKey(field)}: ${sample(own.picture, own.alt, own.generated, own.kind)}`;
        if (isPictures(field) && Array.isArray(own))
          return `${dataKey(field)}: [${own.map((p) => sample(p.picture, p.alt, p.generated, p.kind)).join(", ")}].filter((p) => p !== null)`;
        // A sample file's row without a field that has a default (one added since) gets the
        // default, as the form would: a required choice cannot be empty.
        const filled =
          own === undefined && options.samples?.[model.name] && field.default !== undefined
            ? field.default
            : own;
        // An address that owns is stored as it is compared, lower-case and trimmed.
        const given =
          addressOwned(model) && field.name === model.ownedBy && typeof filled === "string"
            ? filled.trim().toLowerCase()
            : filled;
        // A default may name its zone itself (2026-09-01T08:00Z): then it is that moment. One that
        // does not is the clock's time, as a sample's is: never the zone of the machine that seeds.
        const byDefault = own === undefined && typeof given === "string";
        const named = byDefault && /(Z|[+-]\d{2}:\d{2})$/.test(given);
        const clock =
          byDefault && !named && field.type.kind === "scalar" && field.type.name === "datetime";
        const value = sampleLiteral(
          field,
          clock ? `${given}Z` : given,
          starts.has(field) || named ? undefined : ir.app.timezone,
        );
        if (value.startsWith("instantOf(")) helpers.add("instantOf");
        // A sample picture from public/images/samples/, when the app ships any.
        if (storesPictures(field) && options.samples?.[model.name])
          return `${dataKey(field)}: null`;
        const title = Object.values(row).find((v) => typeof v === "string" && /\s/.test(v));
        const alt = `A picture of ${title ?? `${humanize(model.name).toLowerCase()} ${i + 1}`}`;
        if (isPicture(field)) return `${dataKey(field)}: ${sample(i % 3, alt)}`;
        // Several pictures: one to three of the starter's, in turn.
        if (isPictures(field))
          return `${dataKey(field)}: [${Array.from({ length: 1 + (i % 3) }, (_, k) => sample((i + k) % 3, alt)).join(", ")}].filter((p) => p !== null)`;
        // An end moves with its chain's first date that the row has, as long after it as the
        // sample says: one shift for the whole row.
        let start: FieldIR | undefined;
        for (let from = startOf.get(field); from; from = startOf.get(from))
          if (Number.isFinite(Date.parse(String(row[from.name])))) start = from;
        const length = start
          ? Date.parse(String(row[field.name])) - Date.parse(String(row[start.name]))
          : Number.NaN;
        if (start && length >= 0) {
          helpers.add("wallTime");
          const dated = field.type.kind === "scalar" && field.type.name === "date";
          const began = `new Date(${JSON.stringify(dated ? `${row[start.name]}T00:00:00Z` : row[start.name])})`;
          if (dated) {
            helpers.add("dayAfter");
            return `${dataKey(field)}: dayAfter(aroundToday(${began}, ${weekOf(start)}).slice(0, 10), ${length / 86_400_000})`;
          }
          helpers.add("instantOf");
          return `${dataKey(field)}: new Date(instantOf(aroundToday(${began}, ${weekOf(start)}), app.timeZone).getTime() + ${length / 60_000} * 60_000)`;
        }
        if (!starts.has(field) || value === "null") return `${dataKey(field)}: ${value}`;
        helpers.add("wallTime");
        if (field.type.kind === "scalar" && field.type.name === "datetime")
          helpers.add("instantOf");
        return field.type.kind === "scalar" && field.type.name === "date"
          ? `${dataKey(field)}: aroundToday(new Date(${JSON.stringify(`${row[field.name]}T00:00:00Z`)}), ${weekOf(field)}).slice(0, 10)`
          : `${dataKey(field)}: instantOf(aroundToday(${value}, ${weekOf(field)}), app.timeZone)`;
      });
      if (owner && creatorOwned(model)) entries.push(`ownerId: ${owner}`);
      return held
        ? `    ...(SAMPLE_USERS ? [{ ${entries.join(", ")} }] : []),`
        : `    { ${entries.join(", ")} },`;
    });
    // Rows only some builds insert: the list may be empty, and an insert of no rows is refused.
    const some = rows.some((r) => r.startsWith("    ...(SAMPLE_USERS"));
    // A sample file that is an empty list: the model starts empty, and the seed inserts nothing
    // (an insert of no rows is refused).
    if (!rows.length) return [];
    const targets = new Set(
      references(model)
        .filter((f) => f.type.model !== model.name && seeded.some((r) => r[f.name] != null))
        .map((f) => tableNames(modelNamed(ir, f.type.model)).table),
    );
    for (const table of targets) referred.add(table);
    const added = (block: string) =>
      targets.size && !rings ? refers(n.table, targets, block) : block;
    // A required picture may have no sample to come from: such a row is left out, not inserted
    // without its picture (the column refuses it, and the types would too).
    const needed = model.fields.filter((f) => isPicture(f) && f.required).map(dataKey);
    // A number counting up that a record does not bring is taken as the app's own create takes it.
    const counted = numbersOf(model, options.auth);
    const without = (open: string[]) =>
      `Omit<Row, ${open.map((k) => JSON.stringify(k.split(":")[0])).join(" | ")}> & { ${open.join("; ")} }`;
    const numbers = counted.map((c) => `${c.key}: number | null`);
    if (needed.length || counted.length) {
      const pictured = needed.length > 0;
      const list = pictured ? "pictured" : "rows";
      return [
        added(`if (db.select().from(schema.${n.table}).limit(1).all().length === 0) {
  type Row = typeof schema.${n.table}.$inferInsert;
  const rows: (${without([...needed.map((k) => `${k}: Picture | null`), ...numbers])})[] = [
${rows.map((r) => `  ${r}`).join("\n")}
  ];
${pictured ? `  const pictured = rows.filter((r) => ${needed.map((k) => `r.${k} !== null`).join(" && ")}) as ${counted.length ? `(${without(numbers)})` : "Row"}[];\n` : ""}${
  counted.length
    ? `  db.transaction((tx) => {
    const records = ${counted.reduce((of, c) => `numbered(tx, ${of}, ${JSON.stringify(c.key)}, ${c.counter})`, list)};
    if (records.length) tx.insert(schema.${n.table}).values(records).run();
  });`
    : `  if (pictured.length) db.insert(schema.${n.table}).values(pictured).run();`
}
}`),
      ];
    }
    if (some)
      return [
        added(`if (db.select().from(schema.${n.table}).limit(1).all().length === 0) {
  const rows: (typeof schema.${n.table}.$inferInsert)[] = [
${rows.map((r) => `  ${r}`).join("\n")}
  ];
  if (rows.length) db.insert(schema.${n.table}).values(rows).run();
}`),
      ];
    return [
      added(`if (db.select().from(schema.${n.table}).limit(1).all().length === 0) {
  db.insert(schema.${n.table})
    .values([
${rows.join("\n")}
    ])
    .run();
}`),
    ];
  });
  // The sample users (samples/people.yml), in an app where people sign in: users of the
  // development database who sign in nowhere; the development door acts as them.
  const people = sampleUsers;
  if (blocks.some((b) => b.includes("SAMPLE_USERS ?") || b.includes("...(SAMPLE_USERS")))
    blocks.unshift(`// The sample users are in the database where the door that acts as them is.
const SAMPLE_USERS = process.env.NODE_ENV !== "production" || process.env.DEMO_SIGN_IN === "1";`);
  if (people.length)
    blocks.unshift(`// Only where the door that acts as them is (src/generated/people.ts): a seeded production
// database holds no user nobody controls.
if (process.env.NODE_ENV !== "production" || process.env.DEMO_SIGN_IN === "1") {
  db.insert(schema.user)
    .values([
${people.map((u) => `      { id: ${JSON.stringify(u.id)}, name: ${JSON.stringify(u.name)}, email: ${JSON.stringify(u.email)}, emailVerified: true, role: ${JSON.stringify(u.role)} },`).join("\n")}
    ])
    .onConflictDoNothing()
    .run();
}`);
  const ring = rings && blocks.length > 0;
  const together = `db.transaction((tx) => {
  tx.run(sql\`pragma defer_foreign_keys = on\`);

  ${blocks.map((b) => indent(b, 2)).join("\n\n  ")}
});`;
  const body = ring
    ? `// Some of these records refer to each other: the references are checked once all are in.
${referred.size ? refers("all", referred, together) : together}`
    : blocks.join("\n\n");
  const counts = blocks.some((b) => b.includes("numbered(tx, "));
  // Only when a sample row has a picture: samples may leave every picture out.
  const pictures = blocks.some((b) => b.includes("samplePicture("));
  // A model that needs a person who signs in gets no sample rows; with no rows at all, the seed
  // has nothing to import.
  return `${HEADER}// Sample data for development. Run with \`pnpm db:seed\`; tables that already have rows are left alone.
${ring ? 'import { sql } from "drizzle-orm";\n' : ""}${blocks.length ? 'import { db } from "./index";\n' : ""}${blocks.length ? 'import * as schema from "./schema";\n' : ""}${pictures ? `import { ${blocks.some((b) => b.includes(": Picture")) ? "type Picture, " : ""}samplePicture } from "#/kit/uploads";\n` : ""}${counts ? 'import { numbered } from "#/kit/sequence.server";\n' : ""}${
  helpers.size
    ? `import { app } from "#/generated/app";
import { ${[...helpers].sort().join(", ")} } from "#/kit/zoned";
`
    : ""
}${
  // The calendar's helper, only when a sample is moved with it (a skipped model moves none).
  helpers.has("wallTime")
    ? `
/**
 * A sample moved to this week (0), the next (1) or the one after, in the app's time zone, as a wall time
 * ("2026-09-30T09:00"): the same weekday, and the clock time the sample is written with.
 */
function aroundToday(sample: Date, week: number): string {
  const today = Date.parse(\`\${wallTime(new Date(), app.timeZone).slice(0, 10)}T00:00:00Z\`);
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * 86_400_000;
  const day = (sample.getUTCDay() + 6) % 7;
  const moved = new Date(monday + (week * 7 + day) * 86_400_000).toISOString().slice(0, 10);
  return \`\${moved}T\${sample.toISOString().slice(11, 16)}\`;
}
`
    : ""
}${
  referred.size
    ? `
/** The tables that lack samples others refer to: they had records before, or their samples were left out. */
const lacking = new Set<string>();
${[...referred].map((t) => `if (db.select().from(schema.${t}).limit(1).all().length > 0) lacking.add(${JSON.stringify(t)});`).join("\n")}

/** Adds samples, or says why it leaves them out: a table they refer to lacks its own. Any other error stops the seed. */
function addSamples(samples: string, refersTo: string[], add: () => void) {
  try {
    add();
  } catch (error) {
    const lacks = refersTo.filter((table) => lacking.has(table));
    if (!lacks.length || (error as { code?: string }).code !== "SQLITE_CONSTRAINT_FOREIGNKEY") throw error;
    lacking.add(samples);
    console.log(
      \`Left out samples (\${samples}): they refer to samples that are not in \${lacks.join(", ")}. A table that already has records gets none.\`,
    );
  }
}
`
    : ""
}
${body}
`;
}

/** Models ordered so that referenced models come first (for inserting sample data). */
export function dependencyOrder(models: ModelIR[]): ModelIR[] {
  const done: ModelIR[] = [];
  const visit = (model: ModelIR, path: Set<string>) => {
    if (done.includes(model) || path.has(model.name)) return;
    path.add(model.name);
    for (const ref of references(model)) {
      const target = models.find((m) => m.name === ref.type.model);
      if (target && target !== model) visit(target, path);
    }
    done.push(model);
  };
  for (const model of models) visit(model, new Set());
  return done;
}

/** A sample's value in the seed; its date and time is the clock's in the app's zone, if it has one. */
export function sampleLiteral(field: FieldIR, value: unknown, timeZone?: string): string {
  if (value === null || value === undefined) return "null";
  if (field.type.kind === "scalar" && field.type.name === "datetime")
    return timeZone
      ? `instantOf(${JSON.stringify(String(value).slice(0, 16))}, app.timeZone)`
      : `new Date(${JSON.stringify(value)})`;
  return JSON.stringify(value);
}

/** Whether records of `from` refer, through references, to records of `to` (or are them). */
function reaches(ir: SpecIR, from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const model = ir.models.find((m) => m.name === from);
  return Boolean(
    model?.fields.some(
      (f) =>
        f.type.kind === "relation" &&
        !f.type.many &&
        f.type.model !== USER_MODEL &&
        reaches(ir, f.type.model, to, seen),
    ),
  );
}
