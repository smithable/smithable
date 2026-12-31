// Whose a record is and who may open a page, as the generators write it into the app's access
// checks. On the sensitive list (scripts/sensitive-paths.txt): anything else goes to shared.ts.
import {
  type ActionValueIR,
  type AuthIR,
  camel,
  type FieldIR,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  readingRoles,
  roleMay,
  type SpecIR,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { recordPages } from "./ir-queries.js";
import type { names } from "./shared.js";

type Names = ReturnType<typeof names>;

/**
 * The column holding the owner whose record it is to change and delete: the creator (the app's
 * own column, also for a record owned through a reference, which is reading only), or the
 * model's ownedBy field: a user's id, or the address itself (docs/design/support-portal-path.md §2).
 */
export function ownerKey(model: ModelIR): string {
  if (creatorOwned(model)) return "ownerId";
  return model.ownerKind === "address" ? (model.ownedBy as string) : `${model.ownedBy}Id`;
}

/** Whether the record's owner column holds its creator: no ownedBy, or one through a reference. */
export const creatorOwned = (model: ModelIR): boolean =>
  !model.ownedBy || model.ownerKind === "through";

/** Whether the owner is the record's address, compared with the viewer's proven one at read time. */
export const addressOwned = (model: ModelIR): boolean => model.ownerKind === "address";

/**
 * The record's owner as `allows` compares it, a user id or null: the owner column, or for an
 * address the viewer when it is their proven address (kit/access's addressOwner), which the client
 * works out from the row too.
 */
export function ownerOf(model: ModelIR, n: Names, row = "row", viewer = "viewer"): string {
  if (addressOwned(model)) return `addressOwner(${row}.${model.ownedBy}, ${viewer})`;
  return `${row}.${ownerKey(model)}`;
}

/** `, ` and whose the record is, for `allows` and `check`; nothing without sign-in, where no record has an owner. */
export function ownerArg(signedIn: boolean, model: ModelIR, n: Names, row = "row"): string {
  return signedIn ? `, ${ownerOf(model, n, row)}` : "";
}

/**
 * The condition for the records that are the viewer's own, in a query (`viewer` is signed in):
 * the owner column (the creator's, for a record owned through a reference: only reading reaches
 * through, data.ts), or the model's own rule for an address.
 */
export function ownCondition(model: ModelIR, n: Names): string {
  return addressOwned(model)
    ? `${n.data}.own(viewer)`
    : `eq(${n.table}.${ownerKey(model)}, viewer.id)`;
}

/**
 * The condition for the records that belong to the viewer, as "mine" means them: ownCondition, and
 * for a record owned through a reference those of the records that are the viewer's own. Who made
 * it says who may change it, not whose it is.
 */
export function mineCondition(model: ModelIR, n: Names): string {
  return model.ownerKind === "through" ? `${n.data}.belongTo(viewer)` : ownCondition(model, n);
}

/**
 * The owner a record written beside a form's create gets (an action's add or copy, a split, a
 * merge into a new record), as create() gives it: the creator, or the model's ownerFor (a chooser's
 * choice kept, anyone else their own, a refusal where create() refuses). `named`: the values the
 * action's spec gives, where an address among them holds for whoever may run it (ownerNamed).
 */
export function ownerExpr(
  model: ModelIR,
  n: Names,
  values: string,
  from?: string,
  named: readonly ActionValueIR[] = [],
): string {
  if (creatorOwned(model)) return "personOf(viewer)";
  const given = named.find((v) => v.field === model.ownedBy);
  if (given && "value" in given && addressOwned(model))
    return JSON.stringify(String(given.value).trim().toLowerCase());
  // An address owner made beside another record takes that record's address, never the viewer's
  // own; a chooser's explicit value still wins (the data function's ownerLike).
  if (addressOwned(model) && from)
    return `${n.data}.ownerLike(viewer, ${values}.${ownerKey(model)}, ${from})`;
  return `${n.data}.ownerFor(viewer, ${values}.${ownerKey(model)})`;
}

/**
 * The address field that owns the model's records, when a member's form leaves it out for whoever
 * cannot choose (support-portal-path.md §2): not where visitors add these records, since their
 * form takes the address written and one form serves them and the members.
 */
export function addressOwnedForm(model: ModelIR, auth: AuthIR): FieldIR | undefined {
  if (!addressOwned(model) || modelAccess(model, auth).create.public) return undefined;
  return model.fields.find((f) => f.name === model.ownedBy);
}

/**
 * How a standard action's own values name whose record of the model it is (docs/design/actions.md,
 * Whose record it is after): "given", what the spec itself writes (`ME()`, an address), which holds
 * for whoever may run the action; "asked", what a person fills in or a formula reads off the record,
 * which only a role that changes everyone's may change. Nothing where they leave the owner alone.
 */
export function ownerNamed(
  model: ModelIR,
  values: readonly ActionValueIR[],
  asksRequired: readonly string[] = [],
): "given" | "asked" | undefined {
  if (creatorOwned(model)) return undefined;
  const v = values.find((x) => x.field === model.ownedBy);
  if (v) return "me" in v || "value" in v ? "given" : "asked";
  return asksRequired.includes(model.ownedBy as string) ? "asked" : undefined;
}

/** Whether a standard action names whose record of the model it changes, so its update is told how. */
export const ownerNamedBySome = (model: ModelIR, ir: SpecIR): boolean =>
  ir.actions.some(
    (a) =>
      !a.custom && a.on === model.name && ownerNamed(model, a.set, a.asksRequired) !== undefined,
  );

/** What an insert gives the owner column beside the values checked (ownerExpr). */
export function ownerInsert(
  signedIn: boolean,
  model: ModelIR,
  n: Names,
  values: string,
  from?: string,
  named?: readonly ActionValueIR[],
): string {
  if (!signedIn) return "";
  return `, ${ownerKey(model)}: ${ownerExpr(model, n, values, from, named)}`;
}

/** The values a new record is checked with: its owner too, which the insert gives it, where a rule asks for one. */
export function withOwner(
  signedIn: boolean,
  model: ModelIR,
  n: Names,
  values: string,
  from?: string,
  named?: readonly ActionValueIR[],
): string {
  const owner = model.fields.find((f) => f.name === model.ownedBy);
  if (!signedIn || creatorOwned(model) || !owner?.requiredWhen) return values;
  return `{ ...${values}, ${ownerKey(model)}: ${ownerExpr(model, n, values, from, named)} }`;
}

/** The address a record made beside `row` of `model` takes as its owner: the row's own, when the model's owner is an address. */
export const addressFrom = (model: ModelIR, row: string): string | undefined =>
  addressOwned(model) ? `${row}.${model.ownedBy}` : undefined;

/** A route's beforeLoad that checks the page's access; `closed`: its records are not visitors' to read. */
export function guard(rule: string, closed = false): string {
  return `  beforeLoad: ({ context, location }) => guardPage(${rule}, context.viewer, location.href${closed ? ', "closed"' : ""}),\n`;
}

/**
 * Whether visitors may open the page but not read the model. Reading its list refuses them, so
 * the page leaves out what it would show of it; whoever signs in reads at least their own.
 */
export function closedToVisitors(page: PageIR, model: ModelIR, auth: AuthIR | undefined): boolean {
  return (
    auth !== undefined && pageAccess(page, auth).public && !modelAccess(model, auth).read.public
  );
}

/**
 * The rule of Activity, beside the users page and the data page: who opens that page, and of them
 * administrators only, since its lines name every model's records. The menu, the links and the
 * page itself all ask this one.
 */
export const activityRule = (page: PageIR): string =>
  `{ ...pageAccess[${JSON.stringify(page.id)}], among: ["admin"] }`;

/**
 * The roles that open the page, read only what they made themselves of the model, and may make
 * none: they can have records only from before (an earlier role) or by an action that adds one.
 * Where the owner is a field, someone else can make a record theirs, so no role is among them.
 */
export function makesNone(
  page: PageIR,
  model: ModelIR,
  models: ModelIR[],
  auth: AuthIR | undefined,
): string[] {
  if (!auth || auth.signIn === "none" || model.ownedBy) return [];
  const { read, create } = modelAccess(model, auth);
  if (read.public || create.public) return [];
  const opens = pageAccess(page, auth);
  const reads = readingRoles(model, models, auth);
  return auth.roles
    .map((r) => r.name)
    .filter(
      (r) =>
        (opens.public || opens.roles.includes(r)) &&
        !reads.includes(r) &&
        !create.roles.includes(r),
    );
}

/** The first of the pages that a role, or a visitor (null), may open. */
export function firstOpen(pages: PageIR[], auth: AuthIR, who: string | null): PageIR | undefined {
  return pages.find((p) => {
    const rule = pageAccess(p, auth);
    return who === null ? rule.public : roleMay(rule, who);
  });
}

/** Whether a model's records open on several pages of an app with sign-in, so who asks decides. */
export const severalPages = (model: string, ir: SpecIR, auth: AuthIR | undefined): boolean =>
  auth !== undefined && hasSignIn(auth) && recordPages(model, ir).length > 1;

/**
 * Where a link on `from` to a model's records leads: the page itself when everyone who opens
 * `from` gets the same one (none: no link), or "asked" when it depends on who they are, which the
 * generated pageFor answers when the page is shown.
 */
export function doorTo(
  model: string,
  ir: SpecIR,
  auth: AuthIR | undefined,
  from: PageIR,
): PageIR | "asked" | undefined {
  return leadsTo(recordPages(model, ir), auth, from);
}

/** doorTo's answer for any pages, in the order they are tried. */
export function leadsTo(
  pages: PageIR[],
  auth: AuthIR | undefined,
  from: PageIR,
): PageIR | "asked" | undefined {
  if (!auth || !hasSignIn(auth)) return pages[0];
  const rule = pageAccess(from, auth);
  const found = new Set(
    [...rule.roles, ...(rule.public ? [null] : [])].map((who) => firstOpen(pages, auth, who)),
  );
  return found.size > 1 ? "asked" : [...found][0];
}

/** The name generated code keeps pageFor's answer for a model under, where a page asks it. */
export const askedPage = (model: ModelIR): string => `${camel(model.name)}Page`;

/** The line that asks where a model's records open for this viewer (src/generated/pages.ts). */
export const askPage = (model: ModelIR): string =>
  `const ${askedPage(model)} = pageFor(${JSON.stringify(model.name)}, viewer);`;

/** opensAt, where the page depends on who is looking (doorTo): no page of theirs, no link. */
export function opensAsked(row: string, model: ModelIR, link: boolean): string[] {
  const at = askedPage(model);
  const href = `\`\${${at}}\${${row}.id}\``;
  return [
    `onOpen={${at} ? (${row}) => navigate({ href: ${href} }) : undefined}`,
    ...(link ? [`href={${at} ? (${row}) => ${href} : undefined}`] : []),
  ];
}
