// Outgoing mail (docs/design/integrations.md §4.1b): the generated module that, inside a change's
// transaction, works out which entries count, whom they mail and what the mail shows, and queues
// it through src/kit/outgoing.server.ts. The data functions and actions call it.
import {
  type ActionValueIR,
  type AuthIR,
  type ContentIR,
  camel,
  channelsOf,
  type FieldIR,
  humanize,
  type IncomingValueIR,
  kebab,
  linesMailed,
  type ModelIR,
  type OutgoingIR,
  orderOf,
  type PatternOf,
  placeholdersOf,
  type RecipientIR,
  type SpecIR,
  sendable,
  sha256Hex,
  titleField,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { readCode } from "./api.js";
import { devDomain, hasSignIn } from "./auth.js";
import { wantedCode } from "./data/helpers.js";
import { fieldUi, liveListWith, windowedLists } from "./data.js";
import {
  aggregatedLists,
  defaultsName,
  formulasModule,
  formulasName,
  lacksValue,
  mayLack,
} from "./formulas.js";
import { nameColumns, nameFunction } from "./names.js";
import { lineText, orderRef } from "./order-lines.js";
import { documentReaderName } from "./pages/document.js";
import {
  allOf,
  code,
  composedName,
  dataKey,
  firstOpen,
  groupsLateNotices,
  HEADER,
  inert,
  join,
  keyOf,
  literal,
  modelNamed,
  names,
  ownerKey,
  recordPages,
  relatedTitle,
  SCHEMA_IMPORT,
  shownTitle,
  sorted,
  type Texts,
  there,
} from "./shared.js";

/**
 * Browser push (notifications.md §4): the entries that push, in an app with sign-in (a push goes
 * to a person who turned it on in their settings).
 */
export function pushEntries(ir: SpecIR, auth: AuthIR | undefined): OutgoingIR[] {
  if (!auth || !hasSignIn(auth)) return [];
  return ir.outgoing.filter((o) => channelsOf(o)?.includes("push"));
}

/**
 * Whether the app has an outbox, its tables and sender: it tells someone of a change, or has a
 * mail of its own that goes by it.
 */
export function hasOutbox(ir: SpecIR): boolean {
  return ir.outgoing.length > 0 || mailsItself(ir);
}

/**
 * Whether a mail that no entry asks for goes by the outbox: a contact form's whose message is kept
 * (marketplace.md §2.4), or the one that tells reviewers of files that wait (file-review.md §4).
 */
export function mailsItself(ir: SpecIR): boolean {
  return keepsContact(ir) || ir.models.some((m) => m.review);
}

/** Whether mail goes by the outbox: an entry's, or the app's own. */
export function mailsByOutbox(ir: SpecIR): boolean {
  return mailsItself(ir) || ir.outgoing.some((o) => channelsOf(o)?.includes("mail"));
}

/** Whether a record page's contact form keeps what it mails (with `keep` alone it mails nobody). */
export function keepsContact(ir: SpecIR): boolean {
  return ir.pages.some((p) => {
    const contact = p.contact as { to?: string; keep?: string } | undefined;
    return contact?.to !== undefined && contact.keep !== undefined;
  });
}

/** An entry on a record's happening, not a custom one. */
type RecordOutgoing = OutgoingIR & { when: Exclude<OutgoingIR["when"], { custom: string }> };
const onRecords = (o: OutgoingIR): o is RecordOutgoing => !("custom" in o.when);

/**
 * The mails that send a link to a copy of their record's document ({view}, record-documents.md
 * §5); core allows it only in a record's mail on a model with a document.
 */
export function viewEntries(ir: SpecIR, content: ContentIR | undefined): RecordOutgoing[] {
  return ir.outgoing.filter(onRecords).filter((o) => {
    const words = content?.outgoing?.[o.name];
    return (
      o.to === "mail" &&
      placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`).includes("view")
    );
  });
}

/**
 * The mails that send a link to pay for their record ({pay}, payments.md §4.1); core allows it
 * only in a record's mail on a model a payments entry pays when it fits a condition.
 */
export function payEntries(ir: SpecIR, content: ContentIR | undefined): RecordOutgoing[] {
  return ir.outgoing
    .filter(onRecords)
    .filter(
      (o) =>
        o.to === "mail" &&
        placeholdersOf(content?.outgoing?.[o.name]?.text ?? "").includes("pay") &&
        ir.payments.some((p) => p.on === o.when.model && p.when !== "created"),
    );
}

/**
 * Which payments entry each {pay} mail pays through, for `validate --explain`: found by the spec's
 * shape alone, the entry that pays an existing record of the mail's model.
 */
export function payLinksExplained(ir: SpecIR, content: ContentIR | undefined): string[] {
  return payEntries(ir, content).map((o) => {
    const paying = ir.payments.find((p) => p.on === o.when.model && p.when !== "created");
    return `outgoing ${o.name}: {pay} links to paying the ${o.when.model} through payments entry ${paying?.name} (the one that pays an existing ${o.when.model})`;
  });
}

/** The mails that send links of either kind: their records' links end with them (record_links). */
export function linkEntries(ir: SpecIR, content: ContentIR | undefined): RecordOutgoing[] {
  const pays = payEntries(ir, content);
  return [...viewEntries(ir, content).filter((o) => !pays.includes(o)), ...pays];
}

/**
 * The models whose trash, removal, merge and split end their records' links: every model once the
 * app keeps record_links, not only those that send a link today. A model that stopped sending keeps
 * the links it sent, and sending again would bring an unexpired one back to life (T1333).
 */
export function linkedModels(ir: SpecIR, content: ContentIR | undefined): string[] {
  return linkEntries(ir, content).length ? ir.models.map((m) => m.name) : [];
}

/**
 * Texts (notifications.md §5): the entries that text, in an app with sign-in (a person turns a
 * text on in their settings; a number on a record is texted only from a signed-in person's change).
 */
export function smsEntries(ir: SpecIR, auth: AuthIR | undefined): OutgoingIR[] {
  if (!auth || !hasSignIn(auth)) return [];
  return ir.outgoing.filter((o) => channelsOf(o)?.includes("sms"));
}

/**
 * Live in the app (notifications.md §3): the models whose records' mail is also an event for the
 * recipients who have the app open. Only with sign-in (the stream is a signed-in person's), and
 * only mail about one record (a list mail on a clock, and a call to a target, name no person).
 */
export function liveModels(ir: SpecIR, auth: AuthIR | undefined): string[] {
  if (!auth || !hasSignIn(auth)) return [];
  return [
    ...new Set(
      ir.outgoing.flatMap((o) =>
        (o.to === "mail" || channelsOf(o)?.includes("push")) && !o.list && "model" in o.when
          ? [o.when.model]
          : [],
      ),
    ),
  ].sort();
}

/**
 * The person's stream of events, `/api/live`: the session's, checked as it goes. Under /api, which
 * no page may take (T5355).
 */
export function liveRoute(ir: SpecIR, t: Texts, models: string[]): string {
  const used = models.map((m) => names(modelNamed(ir, m), t));
  return `${HEADER}// Live in the app (notifications.md §3): the signed-in person's events, while the session is on.
import { createFileRoute } from "@tanstack/react-router";
${used.map((n, i) => `import { ${n.data} } from "#/generated/${kebab(models[i] as string)}.server";`).join("\n")}
import { liveReaders, openStream } from "#/kit/live.server";
import { auth } from "#/lib/auth";

// Whether a person may read a record, by model: the read rule its page applies.
liveReaders({
${used.map((n, i) => `  ${JSON.stringify(models[i])}: (viewer, id) => ${n.data}.canRead(viewer, id),`).join("\n")}
});

export const Route = createFileRoute("/api/live")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = request.headers;
        const session = await auth.api.getSession({ headers });
        if (!session) return new Response("Sign in first.", { status: 401 });
        const id = session.session.id;
        // Read from the database each time, without lengthening the session: an open tab is not use.
        const alive = async () =>
          (await auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } }))?.session.id === id;
        return openStream(session.user.id, alive, request.signal);
      },
    },
  },
});
`;
}

/**
 * The entries of the outgoing section a record's change fires: mail, and calls to named targets.
 * Entries on a timer fire from the timers' tick (timed-actions.md §5), not from a write: they are
 * in the module's table as "timer:<name>", which no write says.
 */
export function outgoingOf(ir: SpecIR): RecordOutgoing[] {
  return ir.outgoing.filter(onRecords).filter((o) => !("timer" in o.when));
}

/** An entry about a record (a write, a standard action, a timer): it has a model. */

/** The entries a custom action fires once it has returned (integrations.md §4.3). */
export function afterCustom(ir: SpecIR, action: string): OutgoingIR[] {
  return ir.outgoing.filter((o) => "custom" in o.when && o.when.custom === action);
}

/** Whether a change to the model's records may tell someone: its writes call `outgoing`. */
export function toldAbout(ir: SpecIR, model: string): boolean {
  return outgoingOf(ir).some((o) => o.when.model === model);
}

/**
 * An entry to a target as it stands, in 32 hex digits: its name and target, what fires it (a timer
 * with its own rule), its condition, the fields its record really carries with their types, and
 * whether what they were goes along. A target's `OUTGOING_<TARGET>_ONLY` names the marks it may be
 * sent, so an entry that comes to send anything else, or at another time, is not sent until someone
 * says yes to its new mark. A custom action's entry has none: its input and output are its code's.
 */
export function entryMark(ir: SpecIR, o: RecordOutgoing): string {
  const { when } = o;
  const sent = sendable(modelNamed(ir, when.model));
  const shown = o.show === "none" ? [] : (o.show ?? sent.map((f) => f.name));
  const facts = {
    version: 1,
    name: o.name,
    to: o.to,
    when,
    timer: "timer" in when ? ir.timers.find((x) => x.name === when.timer) : undefined,
    where: o.where,
    fields: o.fields && [...o.fields].sort(),
    // Without `show` the record's own times go along too.
    whole: !o.show,
    sent: sent
      .filter((f) => shown.includes(f.name))
      // The whole type: a number that became an address, or one more choice, is something else sent.
      .map((f): [string, FieldIR["type"]] => [
        f.name,
        f.type.kind === "choice" ? { ...f.type, values: [...f.type.values].sort() } : f.type,
      ])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
    previous: Boolean(o.previous),
  };
  return sha256Hex(JSON.stringify(sorted(facts))).slice(0, 32);
}

/** The entries to targets with their marks, for `validate --explain`. */
export function marksExplained(ir: SpecIR): string[] {
  return ir.outgoing
    .filter(onRecords)
    .filter((o) => !channelsOf(o))
    .map(
      (o) =>
        `outgoing ${o.name}: its mark is ${entryMark(ir, o)}, for OUTGOING_${o.to.toUpperCase()}_ONLY`,
    );
}

/** The import line for the data functions and actions of a model that mails. */
export const OUTGOING_IMPORT = 'import { outgoing } from "#/generated/outgoing.server";';

/** The worked-out fields a message's own words name and that may have no value, by its model: without one its change is refused. */
export function saidWorked(ir: SpecIR, content?: ContentIR): Map<ModelIR, FieldIR[]> {
  const said = new Map<ModelIR, FieldIR[]>();
  for (const o of outgoingOf(ir)) {
    const words = content?.outgoing?.[o.name];
    const named = placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`);
    const model = modelNamed(ir, o.when.model);
    const fields = model.fields.filter((f) => named.includes(f.name) && lacksValue(f, model, ir));
    if (fields.length) said.set(model, [...(said.get(model) ?? []), ...fields]);
  }
  return said;
}

export function outgoingModule(
  ir: SpecIR,
  t: Texts,
  ux: UxIR,
  content: ContentIR | undefined,
  auth?: AuthIR,
): string {
  // A message's placeholders were checked for this recipient and channel. Use the
  // translation of this entry only, even when a label elsewhere has the same text.
  const message = (name: string, key: "subject" | "text", original: string) => {
    const own = JSON.stringify(original);
    if (!t.translated) return `${key}: ${own},`;
    const paths = new Set(placeholdersOf(original));
    const choices = (content?.languages ?? []).flatMap((language) => {
      const text = content?.translations?.[language]?.outgoing[name]?.[key]?.trim();
      // The record is read for the original's placeholders alone (including links and hops).
      if (!text || placeholdersOf(text).some((path) => !paths.has(path))) return [];
      return [`language() === ${JSON.stringify(language)} ? ${JSON.stringify(text)} : `];
    });
    return choices.length
      ? `get ${key}() { return ${choices.join("")}${own}; },`
      : `${key}: ${own},`;
  };
  const entries = ir.outgoing.filter(onRecords);
  // A custom action's entries: no record, its input and output instead.
  const after = ir.outgoing.filter((o) => "custom" in o.when);
  const tables = new Set<string>();
  let users = false;
  // A user's name shown in the mail (the schema's user table, not the people() helper).
  let named = false;
  const value = (target: ModelIR, column: string, id: string) => {
    const n = names(target, t);
    tables.add(n.table);
    // A record in the trash is gone to the mail too: no address, no title (docs/design/trash.md).
    return `one(tx, ${n.table}, ${n.table}.id, ${n.table}.${column}, ${id}${target.trash ? `, ${n.table}.deletedAt` : ""})`;
  };
  // Records named by their parts (record-names.md), read with what their name needs.
  const composedUsed = new Set<ModelIR>();
  const namedOne = (target: ModelIR, id: string) => {
    composedUsed.add(target);
    return `${camel(target.name)}Named(tx, ${id})`;
  };
  const people = (where: string) => {
    users = true;
    return `people(tx, ${where})`;
  };
  // The record's owner (support-portal-path.md §2): the user in its owner column (its creator for a
  // record owned through a reference), or the address itself when the owner is an address.
  const ownerOf = (model: ModelIR): string => {
    if (model.ownerKind === "address") return `[{ email: r.${model.ownedBy} as string | null }]`;
    return `r.${ownerKey(model)} == null ? [] : ${people(`eq(schema.user.id, String(r.${ownerKey(model)}))`)}`;
  };
  // Whom an entry mails, read from the record `r` inside the transaction.
  const recipients = (model: ModelIR, recipient: RecipientIR | undefined): string => {
    if (!recipient || recipient.kind === "owner") return ownerOf(model);
    if (recipient.kind === "role")
      return people(`eq(schema.user.role, ${JSON.stringify(recipient.role)})`);
    if (recipient.kind === "list") {
      // Every record of the list (the records referring back to this one, none in the trash or
      // waiting for its payment): each one's owner, or an address on it; a person is told once.
      const target = modelNamed(ir, recipient.model);
      const back = target.fields.find(
        (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name,
      ) as FieldIR;
      const n = names(target, t);
      tables.add(n.table);
      const each = recipient.each;
      const column =
        each.kind === "owner"
          ? ownerKey(target)
          : each.via === "user"
            ? `${each.field}Id`
            : each.field;
      const where = allOf([
        `eq(${n.table}.${back.name}Id, r.id as number)`,
        ...there(target, n.table),
      ]);
      const rows = `tx.select({ v: ${n.table}.${column} }).from(${n.table}).where(${where}).all()`;
      if (each.kind === "field" && each.via === "email")
        return `${rows}.map((x) => ({ email: x.v as string | null }))`;
      // A phone field on each (an sms, notifications.md §5).
      if (each.kind === "field" && each.via === "phone")
        return `${rows}.map((x) => ({ phone: x.v as string | null }))`;
      return `((ids) => (ids.length ? ${people("inArray(schema.user.id, ids)")} : []))(${rows}.map((x) => x.v).filter((v) => v != null).map(String))`;
    }
    const [first, second] = recipient.path;
    if (!second)
      return recipient.via === "email"
        ? `[{ email: r.${first} as string | null }]`
        : recipient.via === "phone"
          ? `[{ phone: r.${first} as string | null }]`
          : `r.${first}Id == null ? [] : ${people(`eq(schema.user.id, String(r.${first}Id))`)}`;
    const ref = model.fields.find((f) => f.name === first);
    const target = modelNamed(ir, ref?.type.kind === "relation" ? ref.type.model : "");
    if (recipient.via === "phone")
      return `[{ phone: ${value(target, second, `r.${first}Id`)} as string | null }]`;
    return recipient.via === "email"
      ? `[{ email: ${value(target, second, `r.${first}Id`)} as string | null }]`
      : `((id) => (id == null ? [] : ${people("eq(schema.user.id, String(id))")}))(${value(target, `${second}Id`, `r.${first}Id`)})`;
  };
  // A role nobody has gives no recipients: the entry says which it was, for Activity.
  const forRole = (o: OutgoingIR) =>
    channelsOf(o)?.includes("mail") && o.recipient?.kind === "role" ? o.recipient.role : undefined;
  // The record's fields as its page shows them: labels, formatted values, references by title.
  // Each field's formatted value by its name, and the labels beside, in the page's order.
  const shown = (model: ModelIR) =>
    sendable(model).map(
      (f) =>
        `        ${JSON.stringify(f.name)}: ${formatted(f, fieldUi(model, f, t, ir, ux), "r")},`,
    );
  // The transaction already has the name tx in these functions.
  const word = (label: string) =>
    t.translated ? code(`translate(${JSON.stringify(label)})`) : label;
  const labels = (model: ModelIR) =>
    literal(sendable(model).map((f) => [f.name, word(fieldUi(model, f, t, ir, ux).label)]));
  const uiLiteral = (ui: ReturnType<typeof fieldUi>) =>
    literal({
      name: ui.name,
      label: word(ui.label),
      kind: ui.kind,
      required: false,
      ...(ui.numberFormat !== undefined ? { numberFormat: ui.numberFormat } : {}),
      ...(ui.choices
        ? { choices: ui.choices.map(({ value, label }) => ({ value, label: word(label) })) }
        : {}),
    });
  // A field's value as the record page shows it: `row` is the record's row, or for a hop the
  // code that reads the referenced record's column.
  const formatted = (f: FieldIR, ui: ReturnType<typeof fieldUi>, row: string): string => {
    const id = row === "r" ? `r.${f.name}Id` : row;
    if (f.type.kind !== "relation")
      return `formatValue(${uiLiteral(ui)}, ${row === "r" ? `r.${f.name}` : row}, app)`;
    if (f.type.model === USER_MODEL) {
      named = true;
      return `String(one(tx, schema.user, schema.user.id, schema.user.name, ${id}) ?? "—")`;
    }
    const target = modelNamed(ir, f.type.model);
    if (composedName(target)) return namedOne(target, `${id} as number | null`);
    const title = relatedTitle(ir, target.name);
    return title === "id"
      ? `((v) => (v == null ? "—" : \`#\${v}\`))(${id})`
      : `String(${value(target, title, id)} ?? "—")`;
  };
  // A placeholder one reference away, `{customer.email}` (outgoing-templates.md §3): the referenced
  // record's field as its page shows it; nothing for a path the model does not have.
  const hop = (model: ModelIR, path: string): string | undefined => {
    const [first, second, third] = path.split(".");
    const ref = model.fields.find((f) => f.name === first);
    if (!ref || !second || third !== undefined || ref.type.kind !== "relation" || ref.type.many)
      return undefined;
    if (ref.type.model === USER_MODEL) {
      if (second !== "name" && second !== "email") return undefined;
      named = true;
      return `String(one(tx, schema.user, schema.user.id, schema.user.${second}, r.${first}Id) ?? "")`;
    }
    const target = modelNamed(ir, ref.type.model);
    const f = target.fields.find((x) => x.name === second);
    if (!f || !sendable(target).includes(f)) return undefined;
    const read = value(target, f.type.kind === "relation" ? `${second}Id` : second, `r.${first}Id`);
    return formatted(f, fieldUi(target, f, t, ir, ux), read);
  };
  // Entries that tell people (mail, push) and calls to a named target.
  const told = (o: OutgoingIR) =>
    o.to === "mail" || Boolean(channelsOf(o)?.some((c) => c === "push" || c === "sms"));
  const mails = entries.filter(told);
  const lateNotices = ir.timers.some((timer) => groupsLateNotices(ir, timer));
  // The mails that send a link to a copy of their record's document (record-documents.md §5).
  const views = entries.filter((o) => viewEntries(ir, content).includes(o));
  const viewModels = [...new Set(views.map((o) => o.when.model))].map((m) => modelNamed(ir, m));
  // The mails that send a link to pay for their record (payments.md §4.1), and the entry that pays.
  const pays = entries.filter((o) => payEntries(ir, content).includes(o));
  const payOf = (o: RecordOutgoing) =>
    ir.payments.find((p) => p.on === o.when.model && p.when !== "created")?.name;
  const linking = views.length || pays.length;
  const calls = entries.filter((o) => !told(o));
  const pushes = entries.filter((o) => channelsOf(o)?.includes("push"));
  const texts = entries.filter((o) => channelsOf(o)?.includes("sms"));
  const mailsAfter = after.some((o) => o.to === "mail");
  const callsAfter = after.some((o) => o.to !== "mail");
  const modelsOf = (list: RecordOutgoing[]) =>
    [...new Set(list.map((o) => o.when.model))].map((m) => modelNamed(ir, m));
  // Mail threads (mail-threads.md §4): the record an incoming mail entry makes, and its replies.
  const threadOf = (model: ModelIR) => {
    for (const i of ir.incoming) {
      if (!i.reply || !i.create) continue;
      const address = `process.env.INCOMING_${i.name.toUpperCase()}_ADDRESS`;
      if (i.create === model.name) return { owner: model, record: "r.id as number", address };
      if (i.reply.create === model.name)
        return {
          owner: modelNamed(ir, i.create),
          record: `r.${i.reply.ref}Id as number`,
          address,
          letter: i.reply.mail.body,
        };
    }
    return undefined;
  };
  // Where the record opens for whom an entry tells, by role, when that is not the page SHOWN links
  // to for all of them: an owner's or an address's own page (`mine`) first; none, no link.
  const pagesOf = (o: RecordOutgoing): Record<string, string> | undefined => {
    const model = modelNamed(ir, o.list?.model ?? o.when.model);
    if (!told(o) || !auth || !hasSignIn(auth) || threadOf(model)?.letter) return undefined;
    const role = o.recipient?.kind === "role" ? o.recipient.role : undefined;
    const pages = recordPages(model.name, ir, !role);
    const [usual] = recordPages(model.name, ir);
    const theirs = (role ? [role] : auth.roles.map((r) => r.name)).map(
      (name) => [name, firstOpen(pages, auth, name)] as const,
    );
    if (theirs.every(([, page]) => page === usual)) return undefined;
    return Object.fromEntries(
      theirs.flatMap(([name, page]) => (page ? [[name, join(page.route, "")]] : [])),
    );
  };
  const paged = entries.some((o) => !o.list && pagesOf(o));
  let threaded = false;
  // A change made from an incoming mail: its id joins the thread; an automatic one tells nobody.
  const threading = ir.incoming.some((i) => i.reply);
  const showers = modelsOf(mails).map((model) => {
    const n = names(model, t);
    const lines = shown(model);
    const title = titleField(model);
    const [page] = recordPages(model.name, ir);
    const thread = threadOf(model);
    // The record's own title, as its page's heading.
    const own = composedName(model)
      ? namedOne(model, "r.id as number")
      : title === "id"
        ? "`#${r.id}`"
        : shownTitle(model, `r.${title} ?? r.id`);
    let subject = t.translated
      ? `${literal(word(n.label))} + ": " + title`
      : `\`${n.label.replace(/[`$\\]/g, "\\$&")}: \${title}\``;
    let rest = page ? `\n      link: \`${page.route === "/" ? "" : page.route}/\${r.id}\`,` : "";
    if (thread) {
      threaded = true;
      const ownerTitle = titleField(thread.owner);
      // The subject is the thread's record's title (its first mail's subject), the tag after it.
      subject =
        thread.owner === model
          ? ownerTitle === "id"
            ? "`#${r.id}`"
            : `String(${shownTitle(model, `r.${ownerTitle} ?? r.id`)})`
          : ownerTitle === "id"
            ? `\`#\${${thread.record}}\``
            : `String(${value(thread.owner, ownerTitle, thread.record)} ?? "")`;
      rest = `${thread.letter ? `\n      letter: String(r.${thread.letter} ?? ""),` : rest}\n      thread: thread(tx, ${JSON.stringify(thread.owner.name)}, ${thread.record}, ${thread.address}),`;
    }
    const usesTx = thread || composedName(model) || lines.some((l) => /\btx\b/.test(l));
    return `  ${JSON.stringify(model.name)}: (${usesTx ? "tx" : "_tx"}, r) => {
    const title = String(${own});
    return {
      subject: ${subject},
      title,
      labels: ${labels(model)},
      values: {
${lines.join("\n")}
      },${rest}
    };
  },`;
  });
  // A record as a call sends it: as the API gives it (integrations.md §4.1), without what is
  // worked out on reading or what looks sensitive.
  const senders = modelsOf(calls).map(
    (model) => `  ${JSON.stringify(model.name)}: (row) => ({
    id: row.id,
${sendable(model)
  .map((f) => `    ${f.name}: ${readCode(f)},`)
  .join("\n")}
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt,
  }),`,
  );
  const conditions = (o: OutgoingIR) =>
    o.where
      ? `(r) => ${Object.entries(o.where)
          .map(([k, v]) =>
            Array.isArray(v) ? `${literal(v)}.includes(r.${k} as string)` : wantedCode(`r.${k}`, v),
          )
          .join(" && ")}`
      : undefined;
  // A yes/no the condition wants as no, left empty in this very save because its formula has no
  // value: that is no answer, so nothing is sent then (an empty one later is no, as everywhere).
  const defaultsRead = new Set<ModelIR>();
  const unsure = (o: RecordOutgoing): string | undefined => {
    const model = modelNamed(ir, o.when.model);
    const cases = model.fields.flatMap((f) => {
      if (o.where?.[f.name] !== false) return [];
      const empty = `r.${f.name} === null`;
      const lacks = (values: (ActionValueIR | IncomingValueIR)[] = [], on: ModelIR) =>
        values.some((v) => v.field === f.name && "formula" in v && mayLack(v.formula, on, ir));
      const actions = ir.actions.flatMap((a) =>
        !a.custom && a.on === model.name && lacks(a.set, model) ? [a.name] : [],
      );
      const paid = ir.payments.filter((p) => p.on === model.name && lacks(p.paid?.set, model));
      const sets = [
        ...actions,
        ...ir.timers.flatMap((x) => (x.run && actions.includes(x.run) ? [`timer:${x.name}`] : [])),
        ...paid.map((p) => `payment:${p.name}`),
      ];
      // Made by an incoming call or by an action, whose formula may have no value: the record's
      // history says who made it, as one made by hand without an answer is no.
      const makers = [
        ...ir.incoming.flatMap((i) =>
          (i.create === model.name && lacks(i.set, model)) ||
          (i.reply?.create === model.name && lacks(i.reply.set, model))
            ? [`key:incoming-${i.name}`]
            : [],
        ),
        ...ir.actions.flatMap((a) => {
          if (a.custom) return [];
          const on = modelNamed(ir, a.on);
          return (a.on === model.name && lacks(a.copy, on)) ||
            (a.add ?? []).some((x) => x.model === model.name && lacks(x.values, on))
            ? [a.name]
            : [];
        }),
      ];
      const created = `what === "created" && ${empty}`;
      // One held for its payment is told of when that came (`before` is given then): its default can
      // no longer be worked out as it was, so an empty one is no answer.
      const held = model.heldByPayment;
      const byDefault = f.defaultFormula && mayLack(f.defaultFormula, model, ir);
      if (byDefault) defaultsRead.add(model);
      const again = `${defaultsName(model)}.${f.name}(r as never) === null`;
      const missing = [
        ...(makers.length
          ? [
              `(${created} && madeBy(tx, ${JSON.stringify(model.name)}, r.id as number, ${JSON.stringify(makers)}))`,
            ]
          : []),
        ...(byDefault ? [`(${created} && ${held ? `(before || ${again})` : again})`] : []),
        ...(held && !byDefault && paid.length ? [`(${created} && before)`] : []),
        ...(sets.length ? [`(${JSON.stringify(sets)}.includes(what) && ${empty})`] : []),
      ];
      const label = t.field(model, f).label ?? humanize(f.name);
      return missing.length ? [`${missing.join(" || ")} ? ${JSON.stringify(label)} : `] : [];
    });
    if (!cases.length) return undefined;
    const code = cases.join("");
    const [tx, before] = [code.includes("madeBy(tx"), /\bbefore( \|\||\))/.test(code)];
    return `(what, r${tx || before ? `, ${before ? "before" : "_before"}` : ""}${tx ? ", tx" : ""}) => ${code}undefined`;
  };
  // Whom to mail, naming only what it reads (a role's people need no record).
  const toCode = (code: string) =>
    `to: (${/\btx\b/.test(code) ? "tx" : "_tx"}, ${/\br\./.test(code) ? "r" : "_r"}) => ${code},`;
  // The worked-out fields of its record a mail names in its show and texts (record-documents.md
  // §3): worked out when it is written, in the change's transaction.
  const workedOf = (o: RecordOutgoing): FieldIR[] => {
    if (!told(o)) return [];
    const words = content?.outgoing?.[o.name];
    const named = [
      ...(Array.isArray(o.show) ? o.show : []),
      ...placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`),
    ];
    return modelNamed(ir, o.when.model).fields.filter((f) => f.formula && named.includes(f.name));
  };
  // An order's lines in short, by rule or named: worked out with them (core's order-lines.ts).
  const linesOf = (o: RecordOutgoing): PatternOf<"order"> | undefined => {
    const order = orderOf(ir, o.when.model);
    const words = content?.outgoing?.[o.name];
    const named = placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`);
    return (
      linesMailed(o, ir, auth) ??
      (order && told(o) && named.includes(order.lines) ? order : undefined)
    );
  };
  const workedBy = new Map<ModelIR, Set<FieldIR>>();
  const ordered = new Map<ModelIR, PatternOf<"order">>();
  for (const o of entries) {
    const model = modelNamed(ir, o.when.model);
    for (const f of workedOf(o)) workedBy.set(model, (workedBy.get(model) ?? new Set()).add(f));
    const order = linesOf(o);
    if (!order) continue;
    ordered.set(model, order);
    if (!workedBy.has(model)) workedBy.set(model, new Set());
  }
  // Each model's worked-out values a mail may name: the record read again in the transaction,
  // after the change's writes, with the lists its formulas read (a trashed line not counted).
  const workers = [...workedBy].map(([model, fields]) => {
    // As the data module reads them: no trashed line, and for a windowed model only what is on show.
    const lists = aggregatedLists(model).map((list) => liveListWith(model, list, ir));
    const each = [...fields].map((f) => {
      const ui = fieldUi(model, f, t, ir, ux);
      return `      ${JSON.stringify(f.name)}: [${JSON.stringify(f.name)}, ${literal(word(ui.label))}, () => row && ${formulasName(model)}.${f.name}(row), (v) => formatValue(${uiLiteral(ui)}, v, app)],`;
    });
    const order = ordered.get(model);
    if (order) {
      const line = modelNamed(ir, order.line);
      const nl = names(line, t);
      const list = model.fields.find((f) => f.name === order.lines) as FieldIR;
      const item = line.fields.find((f) => f.name === order.item) as FieldIR;
      const on = [`eq(t.${dataKey(orderRef(line, order))}, id)`, ...there(line, "t")];
      each.push(
        `      ${JSON.stringify(list.name)}: [${JSON.stringify(list.name)}, ${literal(word(fieldUi(model, list, t, ir, ux).label))}, () => inShort(tx.query.${nl.tableKey}.findMany({ where: (t, { ${[...(on.length > 1 ? ["and"] : []), "eq", ...(on.length > 1 ? ["isNull"] : [])].join(", ")} }) => ${allOf(on)}, orderBy: (t, { asc }) => asc(t.id) }).sync(), (r) => ${lineText(line, order, "r", formatted(item, fieldUi(line, item, t, ir, ux), "r"))}), String],`,
      );
    }
    return `  ${JSON.stringify(model.name)}: (tx, id, named, said) => {${
      fields.size
        ? `
    const row = tx.query.${names(model, t).tableKey}.findFirst({ where: (t, { eq }) => eq(t.id, id)${lists.length ? `, with: { ${lists.join(", ")} }` : ""} }).sync();`
        : ""
    }
    const all: Record<string, Worked> = {
${each.join("\n")}
    };
    return workedOut(named.flatMap((name) => (all[name] ? [all[name]] : [])), said);
  },`;
  });
  const list = entries.map((o) => {
    const model = modelNamed(ir, o.when.model);
    const lines = linesOf(o)?.lines;
    const worked = [...workedOf(o).map((f) => f.name), ...(lines ? [lines] : [])];
    // Listed by rule: as if `show` named every field the mail has, and the lines after them.
    const show = lines && !o.show ? [...sendable(model).map((f) => f.name), lines] : o.show;
    const words = content?.outgoing?.[o.name];
    const inWords = placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`);
    // An order with no lines yet has none to name, which refuses nothing.
    const said = worked.filter((name) => name !== lines && inWords.includes(name));
    const when =
      "event" in o.when
        ? o.when.event
        : "action" in o.when
          ? o.when.action
          : "timer" in o.when
            ? `timer:${o.when.timer}`
            : // Fired by the kit's payments flow (payments.md §4.3), step 2.
              `payment:${o.when.payment}`;
    const fits = conditions(o);
    const lacks = unsure(o);
    // The texts' placeholders (outgoing-templates.md §3): a hop is read with the record, and
    // {before.<field>} wants the record before the change shown too.
    const paths = told(o) ? placeholdersOf(`${words?.subject ?? ""} ${words?.text ?? ""}`) : [];
    const hops = [...new Set(paths.filter((p) => p.includes(".") && !p.startsWith("before.")))]
      .map((p) => [p, hop(model, p)] as const)
      .filter((x): x is readonly [string, string] => x[1] !== undefined);
    return `  {
    name: ${JSON.stringify(o.name)},
    model: ${JSON.stringify(o.when.model)},
    when: ${JSON.stringify(when)},${fits ? `\n    fits: ${fits},` : ""}${lacks ? `\n    unsure: ${lacks},` : ""}${o.fields?.length ? `\n    fields: ${JSON.stringify(o.fields.map((f) => keyOf(model, f)))},` : ""}${words?.subject ? `\n    ${message(o.name, "subject", words.subject)}` : ""}${words?.text ? `\n    ${message(o.name, "text", words.text)}` : ""}${show ? `\n    show: ${JSON.stringify(show)},` : ""}${o.previous ? "\n    previous: true," : ""}${o.replyTo ? `\n    replyTo: (r) => oneAddress(r.${keyOf(model, o.replyTo)}),` : ""}${paths.some((p) => p.startsWith("before.")) ? "\n    before: true," : ""}${worked.length ? `\n    worked: ${JSON.stringify(worked)},` : ""}${said.length ? `\n    said: ${JSON.stringify(said)},` : ""}${views.includes(o) ? `\n    view: ${o.viewDays ?? 60},` : ""}${pays.includes(o) ? `\n    pay: ${JSON.stringify(payOf(o))},` : ""}${hops.length ? `\n    more: (tx, r) => ({ ${hops.map(([path, code]) => `${JSON.stringify(path)}: ${code}`).join(", ")} }),` : ""}
    ${told(o) ? toCode(recipients(model, o.recipient)) : `target: ${JSON.stringify(o.to)},\n    mark: ${JSON.stringify(entryMark(ir, o))},`}${!o.list && pagesOf(o) ? `\n    pages: ${JSON.stringify(pagesOf(o))},` : ""}${channelsOf(o)?.includes("push") ? "\n    push: true," : ""}${channelsOf(o)?.includes("sms") ? "\n    sms: true," : ""}${told(o) && !channelsOf(o)?.includes("mail") ? "\n    mail: false," : ""}${forRole(o) ? `\n    role: ${JSON.stringify(forRole(o))},` : ""}
  },`;
  });
  // A custom action's entries: the mail shows its input and output by their labels.
  const afterList = after.map((o) => {
    const action = ir.actions.find((a) => "custom" in o.when && a.name === o.when.custom);
    const words = content?.outgoing?.[o.name];
    const shownFields = [
      ...(action?.input ?? []).map((f) => [f.name, "input"] as const),
      ...(action?.output ?? []).map((f) => [f.name, "output"] as const),
    ];
    const subject = words?.subject ?? (action ? t.action(action) : o.name);
    const role = JSON.stringify(o.recipient?.kind === "role" ? o.recipient.role : "admin");
    return `  {
    name: ${JSON.stringify(o.name)},
    action: ${JSON.stringify(action?.name ?? "")},${words?.text ? `\n    ${message(o.name, "text", words.text)}` : ""}
    ${
      o.to === "mail"
        ? `${message(o.name, "subject", subject)}
    fields: (${shownFields.some(([, from]) => from === "input") ? "input" : "_input"}, ${shownFields.some(([, from]) => from === "output") ? "output" : "_output"}) => [${shownFields.map(([name, from]) => `[${JSON.stringify(humanize(name))}, shownValue(${from}?.${name})]`).join(", ")}],
    role: ${role},
    ${toCode(people(`eq(schema.user.role, ${role})`))}`
        : `target: ${JSON.stringify(o.to)},`
    }
  },`;
  });
  // A list mail's own part: its columns and how it goes (docs/design/reports.md §2.2).
  const listed = mails.flatMap((o) => {
    if (!o.list) return [];
    const words = names(modelNamed(ir, o.list.model), t);
    const fits = o.list.where ? conditions({ ...o, where: o.list.where }) : undefined;
    // A list mail goes to one role: its records' page is that role's, or there is no link.
    const pages = pagesOf(o);
    const at = pages && `, at: ${JSON.stringify(Object.values(pages)[0] ?? null)}`;
    return [
      `  ${JSON.stringify(o.name)}: { model: ${JSON.stringify(o.list.model)}, columns: ${literal(o.list.columns)}, send: ${o.empty === "send"}${o.list.limit ? `, limit: ${o.list.limit}` : ""}, subject: ${JSON.stringify(`${words.pluralLabel}: {date}`)}${fits ? `, fits: ${fits}` : ""}${at ?? ""} },`,
    ];
  });
  const body = [...showers, ...senders, ...workers, ...list, ...afterList].join("\n");
  const replies = entries.some((o) => o.replyTo);
  const roles = mails.some(forRole);
  // In development a role nobody has yet stands for its own development account (roleMail).
  const standing = roles || mailsAfter;
  const forThem = (people: string) =>
    standing
      ? `roleMail(${people}, entry.role, ${JSON.stringify(auth ? devDomain(auth) : "example.com")})`
      : people;
  const listsAt = listed.some((line) => line.includes(", at: "));
  const unsured = body.includes("\n    unsure: ");
  const ones = body.includes("one(tx,");
  const trashOne = body.includes(".deletedAt)");
  const live = trashOne || /isNull\(schema\.\w+\.payHeldAt\)/.test(body);
  const imports = threading ? 'import { AsyncLocalStorage } from "node:async_hooks";\n' : "";
  const drizzle = [
    ...(live || threaded ? ["and"] : []),
    ...(threaded ? ["asc"] : []),
    ...(ones || users || threaded || paged || body.includes("eq(") ? ["eq"] : []),
    ...(body.includes("inArray(") ? ["inArray"] : []),
    ...(live ? ["isNull"] : []),
    ...(users ? ["type SQL"] : []),
  ];
  // Told of a payment that came in, each entry stands alone: the money is taken, so a message that
  // cannot be written is left out and said in Activity, and never undoes the payment.
  const paid = ir.payments.some((p) => toldAbout(ir, p.on));
  const seen = mails.length || unsured ? "viewer" : "_viewer";
  const rest = `model: string, what: string, record: Row, before?: Row${lateNotices ? ', claimRecipient?: Happening["claimRecipient"]' : ""}`;
  const given = `tx, viewer, model, what, record, before${lateNotices ? ", claimRecipient" : ""}`;
  const multilingual = t.translated && (mails.length > 0 || mailsAfter);
  // A push or a text goes to somebody who is there: no stand-in, which is for the mail alone.
  const present = `${paged ? "told" : "to"}${standing ? ".filter((p) => !p.standIn)" : ""}`;
  const telling = `    if (entry.model !== model || !counts(entry.when, what, entry.fits, record, before, entry.fields)) continue;${
    unsured
      ? `
    const missing = entry.unsure?.(what, record, before, tx);
    if (missing) {
      audit(tx, viewer, { action: "message without a value", model, record: record.id as number, details: { outgoing: entry.name, field: missing } });
      continue;
    }`
      : ""
  }${
    calls.length
      ? `
    if (entry.target) {
      const sent = SENT[model]?.(record);
      if (sent)
        queueCall(tx, {
          entry: entry.name,
          model,
          record: record.id as number,
          target: entry.target,
          body: JSON.stringify({ event: entry.name, model, happened: what, at: new Date().toISOString(), record: picked(sent, entry.show), ...(entry.previous && before ? { before: changedBefore(SENT[model]?.(before) ?? {}, sent, entry.show) } : {}), mark: entry.mark }),
        });
      continue;
    }`
      : ""
  }${
    mails.length
      ? `
    ${
      t.translated
        ? `if (!entry.to) continue;
    const groups = byLanguage(${forThem("entry.to(tx, record)")});
${roles ? "    if (!groups.size && entry.role) mailedNobody(tx, viewer, { entry: entry.name, model, record: record.id as number }, entry.role);\n" : ""}    for (const [spoken, to] of groups)
      speaking(spoken, () => {
    const shown = SHOWN[model]?.(tx, record);
    if (!shown) return;`
        : `const shown = SHOWN[model]?.(tx, record);
    if (!shown || !entry.to) continue;
    // Whom it goes to, first: with nobody to send to, a value that cannot be worked out refuses nothing.
    const to = ${forThem("entry.to(tx, record)")};
${roles ? "    if (!to.length && entry.role) mailedNobody(tx, viewer, { entry: entry.name, model, record: record.id as number }, entry.role);\n" : ""}    if (!to.length) continue;`
    }
    ${
      workers.length
        ? `const { title, labels: pageLabels, values: pageValues, ...rest } = shown;
    // The worked-out values it names, worked out now: one its texts name and that has no value refuses the change.
    const worked = entry.worked ? WORKED[model]?.(tx, record.id as number, entry.worked, entry.said) : undefined;
    // A worked-out field joins the listed fields only where show names it; a placeholder fills its value.
    const labels = worked && Array.isArray(entry.show) ? [...pageLabels, ...worked.labels] : pageLabels;
    const values = worked ? { ...pageValues, ...worked.values } : pageValues;`
        : "const { title, labels, values, ...rest } = shown;"
    }
    const prior = before && (entry.previous || entry.before) ? SHOWN[model]?.(tx, before) : undefined;
    const more = entry.more?.(tx, record);
    ${paged ? `// Each told of it on a page of theirs: the same mail but for its link.\n    for (const [link, told] of entry.pages ? byPage(tx, entry.pages, record.id as number, to) : [[rest.link, to] as const]) {\n    ` : ""}// The texts' placeholders (outgoing-templates.md §3): the record's values as its page shows them, its title and address, who made the change, and what a field was.
    const fill = (text: string, oneLine = false) =>
      fillText(text, (path) => ${views.length ? 'path === "view" ? VIEW_MARK : ' : ""}${pays.length ? 'path === "pay" ? PAY_MARK : ' : ""}path === "title" ? title : path === "link" ? linkTo(${paged ? "link" : "rest.link"}) : path === "by" ? (viewer && !viewer.system ? viewer.name : "") : path.startsWith("before.") ? blank(prior?.values[path.slice(7)]) : blank(more?.[path] ?? values[path]), oneLine);
    const happening: Happening = { ...rest,${paged ? " link," : ""} subject: entry.subject ? fill(entry.subject, true) : rest.subject, ...(entry.text ? { text: fill(entry.text) } : {}), fields: shownFields(labels, values, prior?.values, entry.show, entry.previous), entry: entry.name, model, record: record.id as number${lateNotices ? ", claimRecipient" : ""}${replies ? ", ...(entry.replyTo ? { replyTo: entry.replyTo(record) } : {})" : ""}${views.length ? ", ...(entry.view ? { view: viewLinks(tx, viewer, { entry: entry.name, model, record: record.id as number, days: entry.view, read: () => DOCUMENTS[model]?.(tx, viewer, record.id as number) ?? null }) } : {})" : ""}${pays.length ? ", ...(entry.pay ? { pay: payLinks(tx, viewer, { entry: entry.name, payment: entry.pay, model, record: record.id as number, amount: PAYMENT_ENTRIES[entry.pay]?.due?.(tx as never, record.id as number), worked: PAYMENT_ENTRIES[entry.pay]?.worked }) } : {})" : ""} };${pushes.length ? `\n    if (entry.push) queuePush(tx, viewer, ${linking ? `${[...(views.length ? ["entry.view"] : []), ...(pays.length ? ["entry.pay"] : [])].join(" || ")} ? unviewed(happening) : happening` : "happening"}, ${present});` : ""}${texts.length ? `\n    if (entry.sms) queueSms(tx, viewer, ${linking ? `${[...(views.length ? ["entry.view"] : []), ...(pays.length ? ["entry.pay"] : [])].join(" || ")} ? unviewed(happening) : happening` : "happening"}, ${present});` : ""}
    ${pushes.length || texts.length ? "if (entry.mail !== false) " : ""}queueMail(tx, viewer, happening, ${paged ? "told" : "to"}, entry.when === "created");${paged ? "\n    }" : ""}${t.translated ? "\n      });" : ""}`
      : ""
  }
`;
  const tellOne = paid
    ? `/** Queues what one entry asks for of a change, when it counts. */
function tellOne(entry: (typeof ENTRIES)[number], tx: Tx, ${seen}: Viewer | null, ${rest}): void {
${telling.replaceAll("continue;", "return;")}}

`
    : "";
  const tellsPaid = `

/**
 * \`outgoing\` for a payment that came in: the money is taken, so nothing here refuses it. A message
 * that cannot be written, as a value it names has none, is left out whole and said in Activity.
 */
export function outgoingPaid(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], viewer: Viewer, model: string, what: string, record: Row, before?: Row): void {
  for (const entry of ENTRIES)
    try {
      tx.transaction((one) => tellOne(entry, one, viewer, model, what, record, before));
    } catch (error) {
      if (!(error instanceof Conflict)) throw error;
      const field = /^no-value:(.+)$/.exec(error.message)?.[1];
      audit(tx, viewer, { action: "message without a value", model, record: record.id as number, details: { outgoing: entry.name, ...(field ? { field } : { reason: error.message }) } });
    }
}`;
  return `${HEADER}${imports}${
    multilingual
      ? `import { speaking } from "#/kit/language.server";
import { language${body.includes("translate(") ? ", tx as translate" : ""} } from "#/kit/words";
`
      : ""
  }${drizzle.length ? `import { ${drizzle.join(", ")} } from "drizzle-orm";\n` : ""}${ones ? 'import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";\n' : ""}import type { db } from "#/db";
${tables.size || users || named || threaded ? `${SCHEMA_IMPORT}\n` : ""}${body.includes("formatValue(") || threaded ? 'import { app } from "#/generated/app";\n' : ""}${paid ? 'import { Conflict, type Viewer } from "#/kit/access";' : 'import type { Viewer } from "#/kit/access";'}
${unsured || paid ? 'import { audit } from "#/kit/audit.server";\n' : ""}${body.includes("formatValue(") || body.includes("titleOf(") ? `import { ${[...(body.includes("formatValue(") ? ["formatValue"] : []), ...(body.includes("titleOf(") ? ["titleOf"] : [])].join(", ")} } from "#/kit/format";\n` : ""}${entries.length ? `import { ${[...(mails.length ? ["blank"] : []), ...(calls.length ? ["changedBefore"] : []), "counts", ...(mails.length ? ["fillText"] : []), ...(calls.length ? ["picked"] : [])].join(", ")} } from "#/kit/outgoing";\n` : ""}${[...composedUsed].map((m) => `import { ${nameFunction(m)} } from "./${kebab(m.name)}.name";\n`).join("")}${[...new Set([...workedBy.keys(), ...defaultsRead])].map((m) => `import { ${[...(defaultsRead.has(m) ? [defaultsName(m)] : []), ...(workedBy.has(m) ? [formulasName(m)] : [])].join(", ")} } from "${formulasModule(m)}";\n`).join("")}${ordered.size ? 'import { inShort } from "#/kit/in-short";\n' : ""}import { ${[...(mails.length ? ["type Happening", "linkTo"] : []), ...(roles || mailsAfter ? ["mailedNobody", "roleMail"] : []), ...(calls.length || callsAfter ? ["queueCall"] : []), ...(mails.length || mailsAfter ? ["queueMail", "type Recipient"] : []), ...(mails.length ? ["shownFields"] : []), ...(threaded ? ["type Thread"] : []), ...(workers.length ? ["type Worked", "workedOut"] : [])].join(", ")} } from "#/kit/outgoing.server";${replies ? '\nimport { oneAddress } from "#/kit/reply-to";' : ""}${listed.length ? '\nimport { dayWords, listText } from "#/kit/outgoing.server";' : ""}${pushes.length ? '\nimport { pushReaders, queuePush } from "#/kit/push.server";' : ""}${linking && (pushes.length || texts.length) ? '\nimport { unviewed } from "#/kit/outgoing.server";' : ""}${pays.length ? '\nimport { PAY_MARK } from "#/kit/outgoing.server";\nimport { payLinks } from "#/kit/view.server";\nimport { PAYMENT_ENTRIES } from "./payments.server";' : ""}${views.length ? `\nimport { VIEW_MARK } from "#/kit/outgoing.server";\nimport { type DocumentRead, viewLinks } from "#/kit/view.server";${viewModels.map((m) => `\nimport { ${documentReaderName(m)} } from "./${kebab(m.name)}.document.server";`).join("")}` : ""}${texts.length ? '\nimport { queueSms } from "#/kit/sms.server";' : ""}${[...workedBy.keys()].some((m) => windowedLists(m, ir)) ? '\nimport { requestNow } from "#/kit/trace.server";' : ""}

type Tx = Pick<typeof db, "select" | "insert"${composedUsed.size || workers.length || linking || body.includes("madeBy(tx") ? ' | "query"' : ""}>;
type Row = Record<string, unknown>;

/** The targets the outgoing section calls: the only ones src/kit/tell.server.ts may call too. */
export const TARGETS = ${literal([...new Set(ir.outgoing.filter((o) => o.to !== "mail").map((o) => o.to))])} as const;
export type Target = (typeof TARGETS)[number];
${[...composedUsed]
  .map(
    (m) => `
/** A ${inert(t.modelLabel(m).toLowerCase())}'s name, read with what it needs (record-names.md); one in the trash is gone. */
function ${camel(m.name)}Named(tx: Tx, id: number | null): string {
  if (id == null) return "—";
  const row = tx.query.${names(m, t).tableKey}.findFirst({ where: (t, { eq }) => eq(t.id, id), ...${nameColumns(ir, m, m.trash ? ", deletedAt: true" : "")} }).sync();
  return row${m.trash ? " && !row.deletedAt" : ""} ? ${nameFunction(m)}(row) : "—";
}
`,
  )
  .join("")}${
  ones
    ? `
/** One column of the record with the id, inside the transaction${trashOne ? "; nothing of one in the trash" : ""}. */
function one(tx: Tx, table: SQLiteTable, id: SQLiteColumn, column: SQLiteColumn, value: unknown${trashOne ? ", trashed?: SQLiteColumn" : ""}): unknown {
  if (value == null) return undefined;
  return tx.select({ v: column }).from(table).where(${trashOne ? "trashed ? and(eq(id, value), isNull(trashed)) : eq(id, value)" : "eq(id, value)"}).get()?.v;
}
`
    : ""
}${
  users
    ? `
/** The users that fit, with their addresses. */
function people(tx: Tx, where: SQL): Recipient[] {
  return tx.select({ ${paged ? "role: schema.user.role, " : ""}id: schema.user.id, email: schema.user.email${t.translated ? ", language: schema.user.language" : ""} }).from(schema.user).where(where).all();
}
`
    : ""
}${
  multilingual
    ? `
/** A user with no stored choice uses the app's language. A bare address uses the page's. */
function byLanguage(people: Recipient[]): Map<string, Recipient[]> {
  const groups = new Map<string, Recipient[]>();
  for (const person of people) {
    const spoken = person.id != null ? person.language || ${JSON.stringify(t.language)} : language();
    const group = groups.get(spoken);
    if (group) group.push(person);
    else groups.set(spoken, [person]);
  }
  return groups;
}
`
    : ""
}${
  paged
    ? `
/**
 * The people told, by where the record opens for each: on a page their role may open, else no link.
 * An address that is no user's gets the page of whoever signs in with it for the first time.
 */
function byPage(tx: Tx, pages: Record<string, string>, record: number, to: (Recipient & { role?: string | null })[]): [string | undefined, Recipient[]][] {
  const groups = new Map<string | undefined, Recipient[]>();
  for (const person of to) {
    const email = person.email?.trim().toLowerCase();
    const role =
      person.role ??
      (email && tx.select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.email, email)).get()?.role) ??
      ${JSON.stringify(auth?.defaultRole)};
    const link = Object.hasOwn(pages, role) ? \`\${pages[role]}\${record}\` : undefined;
    groups.set(link, [...(groups.get(link) ?? []), person]);
  }
  return [...groups];
}
`
    : ""
}${
  threading
    ? `
const arriving = new AsyncLocalStorage<{ messageId?: string; quiet: boolean }>();

/**
 * Runs a change made from an incoming mail (mail-threads.md §3): the mail's id joins the thread its
 * first answer starts, and an automatic mail (an auto-reply, a bounce) tells nobody.
 */
export function fromMail<T>(mail: { messageId?: string; quiet: boolean }, run: () => Promise<T>): Promise<T> {
  return arriving.run(mail, run);
}
`
    : ""
}${
  threaded
    ? `
/**
 * A record's mail thread (mail-threads.md §4): the tag at the end of the subject, the latest mail
 * received as the one answered, the thread's last twenty ids, where a reply goes, and each id sent kept.
 */
function thread(tx: Tx, model: string, record: number, replyTo: string | undefined): Thread {
  const ids = tx
    .select({ id: schema.mailThreads.messageId, received: schema.mailThreads.received })
    .from(schema.mailThreads)
    .where(and(eq(schema.mailThreads.model, model), eq(schema.mailThreads.recordId, record)))
    .orderBy(asc(schema.mailThreads.at), asc(schema.mailThreads.id))
    .all();
  // The mail this change came from is the one its first answer answers.
  const got = arriving.getStore()?.messageId;
  // An incoming message belongs to its first record, as in the receiving route.
  const known = got && tx.select({ id: schema.mailThreads.id }).from(schema.mailThreads)
    .where(and(eq(schema.mailThreads.model, model), eq(schema.mailThreads.messageId, got))).get();
  if (got && !known) {
    tx.insert(schema.mailThreads).values({ model, recordId: record, messageId: got, received: true }).run();
    ids.push({ id: got, received: true });
  }
  return {
    tag: \`[\${app.name} #\${record}]\`,
    inReplyTo: (ids.filter((i) => i.received).at(-1) ?? ids.at(-1))?.id,
    references: ids.slice(-20).map((i) => i.id),
    replyTo: replyTo || undefined,
    keep: (messageId) => {
      tx.insert(schema.mailThreads).values({ model, recordId: record, messageId }).run();
    },
  };
}
`
    : ""
}${
  mails.length
    ? `
/** A record as a mail shows it: its subject and title, each field's label and value by its name, its page. */
type Shown = Omit<Happening, "entry" | "model" | "record" | "fields"> & {
  title: string;
  labels: [string, string][];
  values: Record<string, string>;
};

/** Each model's record as a mail shows it. */
const SHOWN: Record<string, (tx: Tx, r: Row) => Shown> = {
${showers.join("\n")}
};
${
  workers.length
    ? `
/** The worked-out values a mail names, worked out when it is written (record-documents.md §3). */
const WORKED: Record<string, (tx: Tx, id: number, named: string[], said?: string[]) => ReturnType<typeof workedOut>> = {
${workers.join("\n")}
};
`
    : ""
}`
    : ""
}${
  calls.length
    ? `
/** Each model's record as a call sends it: as the API gives it. */
const SENT: Record<string, (row: Row) => Row> = {
${senders.join("\n")}
};
`
    : ""
}
${
  entries.length
    ? `${
        views.length
          ? `
/** A record as its document, as the person sending may read it (record-documents.md §5). */
const DOCUMENTS: Record<string, (tx: Tx, viewer: Viewer | null, id: number) => DocumentRead> = {
${viewModels.map((m) => `  ${JSON.stringify(m.name)}: ${documentReaderName(m)},`).join("\n")}
};
`
          : ""
      }
/** The entries of the spec's outgoing section, with their texts. */
const ENTRIES: {
  name: string;
  model: string;
  when: string;
  fits?: (r: Row) => boolean;${unsured ? "\n  /** The field its condition wants as no and whose formula has no value in this very save: nothing is sent. */\n  unsure?: (what: string, r: Row, before: Row | undefined, tx: Tx) => string | undefined;" : ""}
  /** For a change: only one of these fields changing counts. */
  fields?: string[];
  subject?: string;
  text?: string;
  /** The fields the mail lists and a call's record carries (outgoing-templates.md §2); none for the text alone. */
  show?: string[] | "none";
  /** For a change: what the listed fields were before, too. */
  previous?: true;${replies ? "\n  /** Where a reply to the mail goes: the record's own address. */\n  replyTo?: (r: Row) => string | undefined;" : ""}${
    mails.length
      ? `
  /** The texts use {before.<field>}: the record before the change is read too. */
  before?: true;
  /** The texts' placeholders one reference away, read with the record. */
  more?: (tx: Tx, r: Row) => Record<string, string>;${workers.length ? "\n  /** The worked-out fields its show and texts name. */\n  worked?: string[];\n  /** Those its texts name: one without a value refuses the change. */\n  said?: string[];" : ""}${views.length ? "\n  /** Mails each recipient a link to a copy of the record's document, open this many days. */\n  view?: number;" : ""}${pays.length ? "\n  /** Mails each recipient a link to pay for the record, through this payments entry. */\n  pay?: string;" : ""}
  to?: (tx: Tx, r: Row) => Recipient[];${paged ? "\n  /** Where the record opens for each role told, where that is not the same page for all. */\n  pages?: Record<string, string>;" : ""}${roles ? "\n  /** The role it is mailed to: said in Activity when nobody has it. */\n  role?: string;" : ""}${
    pushes.length || texts.length
      ? `
  /** Pushed to the browsers of those who turned it on (notifications.md §4), texted (§5); not mailed when its mail is false. */
  push?: true;
  sms?: true;
  mail?: false;`
      : ""
  }`
      : ""
  }${calls.length ? "\n  /** A target whose address and secret are settings (OUTGOING_<TARGET>_URL, _SECRET). */\n  target?: string;\n  /** The entry as it stands: what OUTGOING_<TARGET>_ONLY names (src/kit/outgoing.ts, notAllowed). */\n  mark?: string;" : ""}
}[] = [
${list.join("\n")}
];

${
  listed.length
    ? `/** The list mails (docs/design/reports.md §2.2): what each shows, by entry. */
const LISTS: Record<string, { model: string; columns: string[]; send: boolean; limit?: number; subject: string; fits?: (r: Row) => boolean${listsAt ? "; at?: string | null" : ""} }> = {
${listed.join("\n")}
};

/**
 * Queues a list mail, in its timer's transaction: the rows are the records the app read for the
 * day the timer fired; with none, nothing unless the entry says to send.
 */
export function listMail(tx: Tx, name: string, rows: Row[], day: string): void {
  const list = LISTS[name];
  const entry = ENTRIES.find((e) => e.name === name);
  if (!list || !entry?.to) return;
  const fitting = list.fits ? rows.filter(list.fits) : rows;
  if (!fitting.length && !list.send) return;
  ${
    t.translated
      ? `const groups = byLanguage(${forThem("entry.to(tx, {})")});
  if (!groups.size && entry.role) mailedNobody(tx, null, { entry: name, model: list.model, record: null }, entry.role);
  for (const [spoken, to] of groups) speaking(spoken, () => {
  `
      : ""
  }const shown = fitting
    .slice(0, list.limit)
    .flatMap((r) => ${
      listsAt
        ? `{
      const row = SHOWN[list.model]?.(tx, r);
      // On the page the role it goes to opens them on; none, no link.
      return row ? [list.at === undefined ? row : { ...row, link: list.at ? \`\${list.at}\${r.id}\` : undefined }] : [];
    }`
        : "SHOWN[list.model]?.(tx, r) ?? []"
    });
  const fill = (text: string, oneLine = false) =>
    fillText(text, { count: String(fitting.length), date: dayWords(day) }, oneLine);
  const table = listText(shown, list.columns, fitting.length);
  ${
    t.translated
      ? ""
      : `const to = ${forThem("entry.to(tx, {})")};
  if (!to.length && entry.role) mailedNobody(tx, null, { entry: name, model: list.model, record: null }, entry.role);
  `
  }queueMail(
    tx,
    null,
    {
      entry: name,
      model: list.model,
      record: null,
      subject: fill(entry.subject ?? list.subject, true),
      text: entry.text ? \`\${fill(entry.text)}\n\n\${table}\` : table,
      fields: [],
    },
    to,
  );${t.translated ? "\n  });" : ""}
}

`
    : ""
}${
  body.includes("madeBy(tx")
    ? `/** Whether one of these made the record, an incoming call or an action: its history says so. */
function madeBy(tx: Tx, model: string, id: number, makers: string[]): boolean {
  const line = tx.query.auditLog.findFirst({
    where: (t, { and, eq, inArray }) => and(eq(t.model, model), eq(t.recordId, id), inArray(t.action, ["created", "copied"])),
    orderBy: (t, { desc }) => desc(t.id),
  }).sync();
  return !!line && (makers.includes(line.who) || makers.includes(String((line.details as Record<string, unknown> | null)?.by)));
}

`
    : ""
}${tellOne}/**
 * Queues what a change asks for, in its transaction: \`what\` is created, changed, deleted or the
 * action's name; \`record\` the record after (a deleted one as it was), \`before\` before a change.
 */
export function outgoing(tx: Tx, ${paid ? "viewer" : seen}: Viewer | null, ${rest}): void {${threading ? "\n  if (arriving.getStore()?.quiet) return;" : ""}
${
  paid
    ? `  for (const entry of ENTRIES) tellOne(entry, ${given});`
    : `  for (const entry of ENTRIES) {
${telling}  }`
}
}${paid ? tellsPaid : ""}
${
  pushes.length
    ? `
// A push is sent only to someone who may still read the record (push.server.ts checks at each send).
pushReaders({
${modelsOf(pushes)
  .map(
    (m) =>
      `  ${JSON.stringify(m.name)}: async (viewer, id) => (await import("./${kebab(m.name)}.server")).${names(m, t).data}.canRead(viewer, id),`,
  )
  .join("\n")}
});
`
    : ""
}`
    : ""
}${
  after.length
    ? `
/** A value of a custom action's input or output as its mail shows it. */
function shownValue(value: unknown): string {
  return value == null || value === "" ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** The entries of the spec's outgoing section that wait for a custom action. */
const AFTER: {
  name: string;
  action: string;
  text?: string;${mailsAfter ? "\n  subject?: string;\n  fields?: (input: Row, output: Row | undefined) => [string, string][];\n  role?: string;\n  to?: (tx: Tx, r: Row) => Recipient[];" : ""}${callsAfter ? "\n  target?: string;" : ""}
}[] = [
${afterList.join("\n")}
];

/**
 * Queues what a custom action asks for once it has returned without an error (integrations.md
 * §4.3): a call carries its input and output, a mail shows them; there is no record.
 */
export function outgoingAfter(tx: Tx, ${mailsAfter ? "viewer" : "_viewer"}: Viewer | null, action: string, input: Row, output: unknown): void {
  for (const entry of AFTER) {
    if (entry.action !== action) continue;${
      callsAfter
        ? `
    if (entry.target) {
      queueCall(tx, {
        entry: entry.name,
        model: null,
        record: null,
        target: entry.target,
        body: JSON.stringify({ event: entry.name, action, at: new Date().toISOString(), input, output: output ?? null }),
      });
      continue;
    }`
        : ""
    }${
      mailsAfter
        ? `
    if (!entry.to || !entry.fields || !entry.role) continue;
    const about = { entry: entry.name, model: null, record: null };
    const to = ${forThem("entry.to(tx, {})")};
    if (!to.length) {
      mailedNobody(tx, viewer, about, entry.role);
      continue;
    }
    const out = output && typeof output === "object" ? (output as Row) : undefined;
    ${
      t.translated
        ? `const fields = entry.fields;
    for (const [spoken, recipients] of byLanguage(to)) speaking(spoken, () => {
    `
        : ""
    }queueMail(
      tx,
      viewer,
      { ...about, subject: entry.subject ?? entry.name, ...(entry.text ? { text: entry.text } : {}), fields: ${t.translated ? "fields" : "entry.fields"}(input, out) },
      ${t.translated ? "recipients" : "to"},
    );${t.translated ? "\n    });" : ""}`
        : ""
    }
  }
}
`
    : ""
}`;
}
