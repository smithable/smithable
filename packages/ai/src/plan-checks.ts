// What a plan does that the person would not expect, said with it before Apply (T4661), by rule
// and with no model. In the contractor walkthrough Smith said Done to three plans that did
// something else: a mail notice to the record's owner on a model visitors create (a visitor's
// record has no owner, so nothing is ever sent), a price only the app may fill in that nothing in
// the app fills (the owner could not either), and "the home page's heading" changed as the page's
// title, which is its name in menus and the browser tab. A mail asked for beside other things and left
// out is said too (T4773). Each is said only when the plan brings it:
// what was already so before the plan is not this plan's doing.
import {
  type AuthIR,
  article,
  humanize,
  type ModelIR,
  modelAccess,
  type ProjectFiles,
  type SpecIR,
  untoldVisitors,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { noticeMissing } from "./notice-asked.js";

const parsed = (files: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth =
    ir && files.auth !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  return { ir, auth };
};

/** The plain sentences for what the plan brings that the person should know before Apply. */
export function planWarnings(
  before: ProjectFiles,
  after: ProjectFiles,
  request: string,
  operations: readonly { op: string; args: Record<string, unknown> }[],
): string[] {
  const was = parsed(before);
  const now = parsed(after);
  if (!now.ir) return [];
  const brought = (lines: string[], old: string[]) => lines.filter((l) => !old.includes(l));
  return [
    ...brought(
      ownerlessNotices(now.ir, now.auth),
      was.ir ? ownerlessNotices(was.ir, was.auth) : [],
    ),
    ...brought(untoldNotices(now, after), untoldNotices(was, before)),
    ...brought(unfillable(now.ir), was.ir ? unfillable(was.ir) : []),
    ...titleForHeading(request, operations),
    ...noticeLeftOut(was.ir, now.ir, request),
  ];
}

/** A mail notice the request asks for and the app does not get; a plan that changes one tells its own. */
function noticeLeftOut(was: SpecIR | undefined, now: SpecIR, request: string): string[] {
  if (JSON.stringify(was?.outgoing) !== JSON.stringify(now.outgoing)) return [];
  const missing = noticeMissing(request, now);
  if (!missing) return [];
  return [
    `You asked for a ${missing.mail ? "mail" : "notice"}, but this change does not set one up. Ask for it on its own, saying who gets it and when.`,
  ];
}

/** Mail to the owner of records visitors make: those records have no owner. */
function ownerlessNotices(ir: SpecIR, auth: AuthIR | undefined): string[] {
  if (!auth) return [];
  return ir.outgoing.flatMap((entry) => {
    if (entry.recipient?.kind !== "owner" || !("model" in entry.when)) return [];
    const model = ir.models.find((m) => m.name === (entry.when as { model: string }).model);
    // An owner by address or through a reference can be set on a visitor's record too.
    if (!model || model.ownerKind !== undefined || !modelAccess(model, auth).create.public)
      return [];
    const what = humanize(model.name).toLowerCase();
    return [
      `The mail ${entry.name} goes to the ${what}'s owner, but a ${what} a visitor sends has no owner, so no mail goes out for those. Send it to a role, like the administrators, or to an address instead.`,
    ];
  });
}

/** A message to an address or number on a record visitors make: the app sends none to what they type (T7337). */
function untoldNotices({ ir, auth }: ReturnType<typeof parsed>, files: ProjectFiles): string[] {
  // Without an auth file everyone is a visitor; one that does not hold says nothing of who is.
  if (!ir || (files.auth !== undefined && !auth)) return [];
  const signedIn = auth !== undefined && auth.signIn !== "none";
  return untoldVisitors(ir, auth).map(({ entry, model }) => {
    const what = humanize(model.name).toLowerCase();
    const staff = auth && modelAccess(model, auth).create.roles.length > 0;
    return `A visitor who sends ${article(what)} gets nothing from ${entry.name}. When a visitor sends one, the app does not write to the address or number typed on it, so that nobody can make it write to a stranger.${staff ? ` It goes only for ${article(what)} that somebody signed in adds.` : ""}${signedIn ? ` To reach the customer, let it go when the staff run an action on the ${what} instead.` : ""}`;
  });
}

/** Fields only the app may fill in, which nothing in the app fills: nobody can, the owner included. */
function unfillable(ir: SpecIR): string[] {
  return ir.models.flatMap((model) =>
    model.fields
      .filter(
        (f) =>
          f.byApp &&
          !f.formula &&
          !f.sequence &&
          f.default === undefined &&
          !f.defaultFormula &&
          !f.defaultMe &&
          !filledBy(ir, model, f.name),
      )
      .map(
        (f) =>
          `Nobody can fill in ${humanize(model.name).toLowerCase()}'s ${humanize(f.name).toLowerCase()}, the owner included: only the app may set it, and nothing in the app does (no default, action or incoming call).`,
      ),
  );
}

/** Whether an action, an incoming call or custom code may set the field: unsure is yes. */
function filledBy(ir: SpecIR, model: ModelIR, field: string): boolean {
  const sets = (values: readonly { field: string }[]) => values.some((v) => v.field === field);
  return (
    ir.actions.some((a) =>
      a.custom
        ? (a.touches?.writes ?? []).some(
            (w) => w.model === model.name && (!w.fields || w.fields.includes(field)),
          )
        : (a.on === model.name && (sets(a.set) || sets(a.copy ?? []))) ||
          (a.add ?? []).some((add) => add.model === model.name && sets(add.values)),
    ) ||
    ir.incoming.some((i) => {
      // An incoming call's record and its mail's parts; a reply's, and what it sets on the
      // record it joins (one this entry made); custom code may set anything.
      const into = (create: string | undefined, values: readonly { field: string }[], mail = {}) =>
        create === model.name && (sets(values) || Object.values(mail).includes(field));
      return (
        i.custom ||
        into(i.create, i.set, i.mail) ||
        (i.reply !== undefined &&
          (into(i.reply.create, i.reply.set, i.reply.mail) || into(i.create, i.reply.update)))
      );
    })
  );
}

/** A request for a heading answered with the page's own title, its name in menus and the tab. */
function titleForHeading(
  request: string,
  operations: readonly { op: string; args: Record<string, unknown> }[],
): string[] {
  // A request to change the title too knows which it asks for; "leave the title" does not.
  const title =
    /\btitle\b/i.test(request) && !/\b(keep|leave|not|don['’]t)\b[^.,;]*\btitle\b/i.test(request);
  if (!/\b(heading|headline)\b/i.test(request) || title) return [];
  const pageTitle = (args: Record<string, unknown>) =>
    Array.isArray(args.path) &&
    args.path.length === 3 &&
    args.path[0] === "pages" &&
    args.path[2] === "title";
  // Some page's title changes and no other text of a page does, a heading included.
  const texts = operations.filter(
    (o) => o.op === "setText" && Array.isArray(o.args.path) && o.args.path[0] === "pages",
  );
  if (!texts.length || !texts.every((o) => pageTitle(o.args))) return [];
  return [
    "You asked for a heading, and this changes the page's own title: its name in the menu and the browser tab, not the heading on the page. The big text at the top is the first section's title.",
  ];
}
