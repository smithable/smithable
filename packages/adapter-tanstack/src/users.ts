// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import {
  type AuthIR,
  type FieldIR,
  GRANT_KEYS,
  humanize,
  type ModelIR,
  type RoleGrants,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { hasSignIn, roleLabels } from "./auth.js";
import { liveListWith, windowedLists } from "./data.js";
import { aggregatedLists, formulasModule, formulasName } from "./formulas.js";
import { hasKeys } from "./keys.js";
import { changesOwnName } from "./people-names.js";
import { creatorOwned, HEADER, literal, names, type Texts, tableRef } from "./shared.js";

/**
 * Whether records that name a person must name someone as they are now: a field required by a
 * condition (a closed case's assignee), read as the record's own checks read it, in the trash too.
 */
function heldBy(model: ModelIR, field: FieldIR, ir: SpecIR, t: Texts) {
  const condition = field.requiredWhen ?? {};
  const computed = model.fields.filter((f) => f.formula && f.name in condition);
  const lists = computed.length
    ? aggregatedLists(model).map((list) => liveListWith(model, list, ir))
    : [];
  const row = computed.length
    ? `{ ...r, ${computed.map((f) => `${f.name}: ${formulasName(model)}.${f.name}(r)`).join(", ")} }`
    : "r";
  return {
    code: (q: string) =>
      `${q}.query.${names(model, t).tableKey}.findMany({ where: (t, { eq }) => eq(t.${field.name}Id, userId)${lists.length ? `, with: { ${lists.join(", ")} }` : ""} }).sync().some((r) => fits(${literal(condition)}, ${row}))`,
    formulas: computed.length ? model : undefined,
    windowed: computed.length > 0 && windowedLists(model, ir),
  };
}

/**
 * Every column that names a person: each reference to a user, and a record's owner. Removing a
 * person gives these to another member, or clears the ones that may be empty (docs/design/
 * admin.md).
 */
function userUses(ir: SpecIR, auth: AuthIR, t: Texts) {
  return ir.models.flatMap((model) => {
    const noun = [t.modelLabel(model).toLowerCase(), t.modelPluralLabel(model).toLowerCase()];
    const refs = model.fields.flatMap((f) =>
      f.type.kind === "relation" && !f.type.many && f.type.model === USER_MODEL
        ? [
            {
              column: `${f.name}Id`,
              field: (t.field(model, f).label ?? humanize(f.name)).toLowerCase() as string | null,
              required: f.required,
              ...(f.requiredWhen ? { held: heldBy(model, f, ir, t) } : {}),
            },
          ]
        : [],
    );
    const owner =
      hasSignIn(auth) && creatorOwned(model)
        ? [{ column: "ownerId", field: null, required: false, held: undefined }]
        : [];
    return [...refs, ...owner].map((use) => ({
      ...use,
      model: model.name,
      table: tableRef(model),
      noun,
    }));
  });
}

/** Whether giving a person's records to someone can meet a unique value they already have. */
function heldOnce(ir: SpecIR, auth: AuthIR, t: Texts): boolean {
  const held = new Set(userUses(ir, auth, t).map((u) => u.model));
  return ir.models.some(
    (m) => held.has(m.name) && (m.unique?.length || m.fields.some((f) => f.unique || f.sequence)),
  );
}

/** The users page's id (there is one). */
function usersPage(ir: SpecIR): string {
  const page = ir.pages.find((p) => p.pattern.kind === "users");
  if (!page) throw new Error("No users page");
  return page.id;
}

/** src/generated/roles.ts: the roles' labels, for the pages and the server alike. */
export function rolesModule(auth: AuthIR): string {
  return `${HEADER}/** Each role as the app names it. */
export const ROLE_LABELS: Record<string, string> = ${literal(roleLabels(auth))};
`;
}

/**
 * src/generated/users.server.ts: the users, the open invitations and what an administrator (or
 * the users page's roles) does with them. Acceptance is by verified email address at sign-in
 * (src/lib/auth.ts); the token in the link only tells the sign-in page whom it is for.
 */
/**
 * The roles each role may grant on the users page (Johan, 2026-11-11): an administrator any; any
 * other role only those whose rights are all its own (each grant's names among its own, and no
 * actions when it may run none), never the administrator's.
 */
export function grantable(auth: AuthIR): Record<string, string[]> {
  const within = (s: AuthIR["roles"][number], r: AuthIR["roles"][number]) => {
    if (r.actionsNone && !s.actionsNone) return false;
    if (r.grants === "all") return true;
    if (s.grants === "all") return false;
    const mine = r.grants;
    return GRANT_KEYS.every((key) => {
      const theirs = (s.grants as RoleGrants)[key];
      if (!theirs || (Array.isArray(theirs) && !theirs.length)) return true;
      const own = mine[key];
      if (own === "all") return true;
      if (!own || theirs === "all") return false;
      return theirs.every((name) => own.includes(name));
    });
  };
  return Object.fromEntries(
    auth.roles.map((r) => [
      r.name,
      r.name === "admin"
        ? auth.roles.map((s) => s.name)
        : auth.roles.filter((s) => s.name !== "admin" && within(s, r)).map((s) => s.name),
    ]),
  );
}

export function usersServerModule(ir: SpecIR, auth: AuthIR, t: Texts, sampled = false): string {
  const roles = auth.roles.map((r) => r.name);
  const uses = userUses(ir, auth, t);
  const held = uses.flatMap((u) => u.held ?? []);
  const worked = [...new Set(held.flatMap((h) => h.formulas ?? []))];
  return `${HEADER}// Who has access: the users and the open invitations, and what an administrator does with them.
// Server-only. The users page's server functions pass the viewer; nothing here trusts the client.
import { randomBytes, randomUUID } from "node:crypto";
import { getRequestUrl } from "@tanstack/react-start/server";
import { ${hasKeys(ir, auth) ? "and, asc, count, eq, isNull" : "asc, count, eq"} } from "drizzle-orm";
import { db } from "#/db";
import { ${hasKeys(ir, auth) ? "apiKey, invitation, user" : "invitation, user"} } from "#/db/schema";${uses.length ? '\nimport * as schema from "#/db/schema";' : ""}
import { app } from "#/generated/app";${worked.map((m) => `\nimport { ${formulasName(m)} } from "${formulasModule(m)}";`).join("")}
import { forgetNames } from "#/generated/names.server";
import { pageAccess } from "#/generated/pages";${sampled ? '\nimport { SAMPLE_PEOPLE } from "#/generated/people";' : ""}
import { ROLE_LABELS } from "#/generated/roles";
import { AccessDenied, check, personOf, type Viewer } from "#/kit/access";
import { audit } from "#/kit/audit.server";
import { sendMail } from "#/kit/mail";${held.length ? '\nimport { fits } from "#/kit/model";' : ""}${held.some((h) => h.windowed) ? '\nimport { requestNow } from "#/kit/trace.server";' : ""}
import { w } from "#/kit/words";

export const ROLES = ${literal(roles)} as const;
export type Role = (typeof ROLES)[number];
/** How long an invitation can be accepted. */
export const INVITATION_DAYS = 14;

/** Who may manage users: the ${usersPage(ir)} page's rule (administrators always). */
const RULE = pageAccess[${JSON.stringify(usersPage(ir))}];

export interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Their sign-in provider has not confirmed the address: they keep the first role until it does. */
  unproven?: boolean;${sampled ? "\n  /** One of the sample users (samples/people.yml), in a development or demo build. */\n  sample?: boolean;" : ""}
}

export interface InvitationRow {
  id: string;
  email: string;
  role: string;
  expiresAt: Date;
  link: string;
}

/** Where invitation links point: the app's public address, or the address this request used. */
export const origin = () => process.env.BETTER_AUTH_URL ?? getRequestUrl().origin;

/** Who may manage users: a person with the page's role; an API key never, whatever its role. */
function manager(viewer: Viewer | null): Viewer {
  check(RULE, viewer);
  if (!personOf(viewer)) throw new AccessDenied(true);
  return viewer as Viewer;
}

/**
 * The roles each role may give, take or remove: an administrator any; another role only those
 * whose rights are all its own, never an administrator's (so a manager cannot make one).
 */
const GRANTABLE: Record<string, readonly string[]> = ${literal(grantable(auth))};

/** Refuses a manager a role it may not give or take away. */
function mayGrant(by: Viewer, role: string): void {
  if (!(GRANTABLE[by.role] ?? []).includes(role)) throw new AccessDenied(true);
}

/**
 * Refuses a manager a role it may not take away: one it may not give. Only an administrator takes
 * away a role the app no longer has, which nobody can be given.
 */
function mayTake(by: Viewer, role: string): void {
  if (by.role === "admin" && !(ROLES as readonly string[]).includes(role)) return;
  mayGrant(by, role);
}

/** What a person is called: their name, or their address while they have given none. */
const called = (person: { name: string; email: string }) => person.name || person.email;

const link = (origin: string, token: string) => \`\${origin}/sign-in?invite=\${token}\`;

const row = (i: typeof invitation.$inferSelect, origin: string): InvitationRow => ({
  id: i.id,
  email: i.email,
  role: i.role,
  expiresAt: i.expiresAt,
  link: link(origin, i.token),
});

/** Everyone with access, the invitations not yet accepted, and the roles the viewer may give. */
export async function listUsers(
  viewer: Viewer | null,
  origin: string,
): Promise<{ users: UserRow[]; invitations: InvitationRow[]; grantable: string[] }> {
  const by = manager(viewer);
  return {
    /** The roles this viewer may give: the page offers only these. */
    grantable: [...(GRANTABLE[by.role] ?? [])],
    users: db
      .select({ id: user.id, name: user.name, email: user.email, role: user.role, verified: user.emailVerified })
      .from(user)
      .orderBy(asc(user.name))
      .all()
      // An address its sign-in provider never confirmed is shown as such: anyone may have typed it.
      .map(({ verified, ...u }) => (verified ? u : { ...u, unproven: true }))${sampled ? ".map((u) => (SAMPLE_PEOPLE.some((p) => p.id === u.id) ? { ...u, sample: true } : u))" : ""},
    invitations: db
      .select()
      .from(invitation)
      .orderBy(asc(invitation.email))
      .all()
      .map((i) => row(i, origin))
      // The link of an invitation the viewer may not touch is not theirs to pass on.
      .map((i) => ((GRANTABLE[by.role] ?? []).includes(i.role) ? i : { ...i, link: "" })),
  };
}

/** Invites an address with a role, replacing an open invitation to it, and sends the mail. */
export async function invite(
  viewer: Viewer | null,
  email: string,
  role: Role,
  origin: string,
): Promise<InvitationRow> {
  const by = manager(viewer);
  mayGrant(by, role);
  const address = email.trim().toLowerCase();
  if (db.select({ id: user.id }).from(user).where(eq(user.email, address)).get())
    throw new Error(w.teamRefused.hasAccess(address));
  // A new invitation replaces an open one to the address: that one must be the manager's to take.
  const replaced = db.select({ role: invitation.role }).from(invitation).where(eq(invitation.email, address)).get();
  if (replaced) mayTake(by, replaced.role);
  const created = db.transaction((tx) => {
    tx.delete(invitation).where(eq(invitation.email, address)).run();
    audit(tx, by, { action: "invited", model: "User", details: { email: address, role } });
    return tx
      .insert(invitation)
      .values({
        id: randomUUID(),
        email: address,
        role,
        token: randomBytes(24).toString("base64url"),
        invitedById: by.id,
        expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
      })
      .returning()
      .get();
  });
  const result = row(created, origin);
  await sendInvitation(by, result);
  return result;
}

/** Sends an open invitation again, and gives it the full time to be accepted once more. */
export async function resendInvitation(
  viewer: Viewer | null,
  invitationId: string,
  origin: string,
): Promise<void> {
  const by = manager(viewer);
  const open = db.select({ role: invitation.role }).from(invitation).where(eq(invitation.id, invitationId)).get();
  if (open) mayGrant(by, open.role);
  const renewed = db.transaction((tx) => {
    const sent = tx
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000) })
      .where(eq(invitation.id, invitationId))
      .returning()
      .get();
    if (sent)
      audit(tx, by, { action: "invitation sent again", model: "User", details: { email: sent.email, role: sent.role } });
    return sent;
  });
  if (!renewed) throw new Error(w.teamRefused.invitationGone);
  await sendInvitation(by, row(renewed, origin));
}

export async function withdrawInvitation(viewer: Viewer | null, invitationId: string): Promise<void> {
  const by = manager(viewer);
  const open = db.select({ role: invitation.role }).from(invitation).where(eq(invitation.id, invitationId)).get();
  if (open) mayTake(by, open.role);
  db.transaction((tx) => {
    const gone = tx.delete(invitation).where(eq(invitation.id, invitationId)).returning().get();
    if (gone)
      audit(tx, by, { action: "invitation withdrawn", model: "User", details: { email: gone.email, role: gone.role } });
  });
}

/** Gives a user another role; never your own, and the last administrator stays one. */
export async function setRole(viewer: Viewer | null, userId: string, role: Role): Promise<void> {
  const by = manager(viewer);
  if (userId === by.id) throw new Error(w.teamRefused.ownRole);
  const target = db.select({ role: user.role, name: user.name, email: user.email, verified: user.emailVerified }).from(user).where(eq(user.id, userId)).get();
  if (!target) throw new Error(w.teamRefused.userGone);
  // Both ends: the role they have, and the one they get.
  mayTake(by, target.role);
  mayGrant(by, role);
  // An address not yet confirmed keeps the role everyone starts with: its owner may be someone else.
  if (!target.verified && role !== ${JSON.stringify(auth.defaultRole)})
    throw new Error(w.teamRefused.unconfirmed(called(target)));
  db.transaction((tx) => {
    // The role as it is in this transaction: a change made meanwhile is what this one replaces.
    const was = tx.select({ role: user.role }).from(user).where(eq(user.id, userId)).get();
    if (!was) throw new Error(w.teamRefused.userGone);
    if (was.role !== target.role) throw new Error(w.teamRefused.roleChanged);
    // Counted in the same transaction, so two demotions at once cannot leave none.
    if (was.role === "admin" && role !== "admin" && admins(tx) === 1)
      throw new Error(w.teamRefused.lastAdminStays);
    tx.update(user).set({ role }).where(eq(user.id, userId)).run();
    // What touches security keeps its values: who, what they were and what they became.
    audit(tx, by, { action: "role changed", model: "User", details: { user: userId, from: target.role, to: role } });
    // The invitations they sent were sent at the role they had: a new role withdraws them.
    if (role !== target.role)
      for (const gone of tx.delete(invitation).where(eq(invitation.invitedById, userId)).returning().all())
        audit(tx, by, { action: "invitation withdrawn", model: "User", details: { email: gone.email, role: gone.role, why: "its sender's role changed" } });${
          hasKeys(ir, auth)
            ? `
    // The keys they made were made at the role they had: a new role ends them.
    if (role !== target.role)
      for (const key of tx
        .update(apiKey)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKey.createdById, userId), isNull(apiKey.revokedAt)))
        .returning()
        .all())
        audit(tx, by, { action: "key revoked", details: { name: key.name, role: key.role, why: "its maker's role changed" } });`
            : ""
        }
  });
}

/** What names a person: how many records of each kind, live or in the trash, by the column. */
export interface UserUse {
  model: string;
  /** The reference's label ("assignee"); null for the records that are the person's own. */
  field: string | null;
  noun: [string, string];
  /** A required reference: removing the person needs someone to give these to. */
  required: boolean;
  count: number;
}

/** The records that name a person, for the remove dialog. */
export function usesOf(viewer: Viewer | null, userId: string): UserUse[] {
  manager(viewer);
  const uses: UserUse[] = [
${uses
  .map(
    (u) =>
      `    { model: ${JSON.stringify(u.model)}, field: ${JSON.stringify(u.field)}, noun: ${literal(u.noun)}, required: ${u.held?.code("db") ?? u.required}, count: db.select({ n: count() }).from(${u.table}).where(eq(${u.table}.${u.column}, userId)).get()?.n ?? 0 },`,
  )
  .join("\n")}
  ];
  return uses.filter((use) => use.count > 0);
}

/**
 * Removes a user: their sessions end, and they come back only as anyone new does (invited, or by
 * themselves where sign-up is open). What names them (a reference, the records that are theirs, in
 * the trash too) goes to the heir, another member, in the same transaction; without one, what may
 * be empty is cleared and a required reference
 * (a record they are the account manager of, say) refuses the removal${held.length ? ", also one required as the\n * record is now" : ""}. Never yourself or the
 * last administrator.
 */
export async function removeUser(viewer: Viewer | null, userId: string, heirId?: string): Promise<void> {
  const by = manager(viewer);
  if (userId === by.id) throw new Error(w.teamRefused.yourself);
  // Only an administrator gives what names them to someone: another manager could name themselves
  // and so take records their role does not reach.
  if (heirId && by.role !== "admin") throw new AccessDenied(true);
  const heir = heirId ? db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.id, heirId)).get() : undefined;
  if (heirId && (!heir || heirId === userId)) throw new Error(w.teamRefused.chooseHeir);
  const target = db
    .select({ role: user.role, name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .get();
  if (!target) return;
  mayTake(by, target.role);
  if (target.role === "admin" && admins() === 1)
    throw new Error(w.teamRefused.lastAdmin);
  ${heldOnce(ir, auth, t) ? 'let giving = "";\n  ' : ""}try {
    db.transaction((tx) => {${
      hasKeys(ir, auth)
        ? `
      // Their keys go with them: a key outlives nobody who made it.
      for (const key of tx
        .update(apiKey)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKey.createdById, userId), isNull(apiKey.revokedAt)))
        .returning()
        .all())
        audit(tx, by, { action: "key revoked", details: { name: key.name, role: key.role, why: "its maker was removed" } });`
        : ""
    }${
      held.length
        ? `
      if (!heir && ${held.length > 1 ? `(${held.map((h) => h.code("tx")).join(" ||\n        ")})` : held[0]?.code("tx")})
        throw new Error(w.teamRefused.stillNamed(called(target)));`
        : ""
    }
${uses
  .map(
    (u) => `
      {${heldOnce(ir, auth, t) ? `\n        giving = ${JSON.stringify(u.noun[1])};` : ""}
        const moved = ${u.required ? "heir ? " : ""}tx.update(${u.table}).set({ ${u.column}: ${u.required ? "heir.id" : "heir?.id ?? null"} }).where(eq(${u.table}.${u.column}, userId)).returning({ id: ${u.table}.id }).all()${u.required ? " : []" : ""};
        if (moved.length) audit(tx, by, { action: heir ? "records reassigned" : "records cleared", model: ${JSON.stringify(u.model)}, details: { column: ${JSON.stringify(u.column)}, user: userId, to: heir?.id ?? null, records: moved.map((r) => r.id) } });
      }`,
  )
  .join("")}
      // The invitations they sent go with them: none is accepted after its sender has left.
      for (const gone of tx.delete(invitation).where(eq(invitation.invitedById, userId)).returning().all())
        audit(tx, by, { action: "invitation withdrawn", model: "User", details: { email: gone.email, role: gone.role, why: "its sender was removed" } });
      forgetNames(tx, userId);
      tx.delete(user).where(eq(user.id, userId)).run();
      audit(tx, by, { action: "user removed", model: "User", title: target.name, details: { user: userId, email: target.email, role: target.role } });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("FOREIGN KEY constraint failed"))
      throw new Error(w.teamRefused.stillNamed(called(target)));${
        heldOnce(ir, auth, t)
          ? `
    if (heir && error instanceof Error && error.message.includes("UNIQUE constraint failed"))
      throw new Error(w.teamRefused.twice(called(heir), giving));`
          : ""
      }
    throw error;
  }
}

function admins(q: Pick<typeof db, "select"> = db): number {
  return q.select({ n: count() }).from(user).where(eq(user.role, "admin")).get()?.n ?? 0;
}

async function sendInvitation(by: Viewer, invited: InvitationRow): Promise<void> {
  const until = invited.expiresAt.toISOString().slice(0, 10);
  await sendMail({
    to: invited.email,
    subject: w.invitationSubject(app.name),
    text: w.invitationText(by.name, app.name, ROLE_LABELS[invited.role] ?? invited.role, invited.email, invited.link, until),
  });
}
`;
}

/**
 * src/generated/users.test.ts: an invited address gets in with its role, closed sign-up keeps
 * everyone else out, and an administrator cannot lock the app by changing their own account.
 */
export function usersTestSource(ir: SpecIR, auth: AuthIR, choices = false): string {
  if (auth.signIn === "none") throw new Error("No sign-in");
  const domain = auth.signIn.allowedDomains?.[0] ?? "example.com";
  const other = auth.roles.map((r) => r.name).find((r) => r !== "admin");
  const closed = !auth.signIn.selfSignUp;
  const codes = auth.signIn.providers.includes("email");
  // Open sign-up with a role to invite to beside the default: an unproven sign-in can then hold
  // an invitation back, and the library's clean-up at the proof is pinned (T809).
  const withheld = !closed && Boolean(other) && other !== auth.defaultRole;
  return `${HEADER}// Invitations and user management: who gets in, with which role, and what an administrator may
// not do to their own account. Against the test database, like access.test.ts.
${codes ? 'import { EMAIL_OTP_ERROR_CODES } from "better-auth/client/plugins";\n' : ""}import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { ${withheld ? "account, " : ""}auditLog, invitation, ${withheld ? "session, " : ""}user } from "#/db/schema";
import { AccessDenied } from "#/kit/access";
${other ? 'import { forgetInLog } from "#/kit/audit.server";\n' : ""}import { outbox } from "#/kit/mail";
${codes ? 'import { signInRefusal } from "#/kit/refusal";\n' : ""}import { w } from "#/kit/words";
import { auth } from "#/lib/auth";
import { nameUser } from "#/generated/names.server";
import { pageAccess } from "#/generated/pages";
${choices ? 'import { userChoices, withAddresses } from "#/generated/user-choices.server";\n' : ""}import { invite, listUsers, removeUser, resendInvitation, ROLES, setRole, withdrawInvitation } from "./users.server";

const ORIGIN = "https://team.example";
/** The audit log's lines of one kind, oldest first. */
const audited = (action: string) =>
  db.select().from(auditLog).where(eq(auditLog.action, action)).all();
const admin = { id: "users-test-admin", name: "Users test admin", email: "users-test-admin@${domain}", role: "admin" };
db.insert(user).values(admin).run();

/** A person's first sign-in: their user made the way any sign-in makes one, through the auth hooks. */
async function signUp(email: string) {
  const context = await auth.$context;
  const made = await context.internalAdapter.createUser({ email, name: email.split("@")[0] ?? email, emailVerified: true }, { method: "admin" });
  return db.select().from(user).where(eq(user.id, made.id)).get();
}

test("an invited address signs up with the invited role, and the invitation is used up", async () => {
  const before = outbox().length;
  const invited = await invite(admin, "Users-Test-Invited@${domain}", ${JSON.stringify(other ?? "admin")}, ORIGIN);
  expect(invited.email).toBe("users-test-invited@${domain}");
  expect(invited.link).toMatch(new RegExp(\`^\${ORIGIN}/sign-in\\\\?invite=[A-Za-z0-9_-]+$\`));
  const mail = outbox().at(-1);
  expect(outbox().length).toBe(before + 1);
  expect(mail).toMatchObject({ to: "users-test-invited@${domain}", subject: w.invitationSubject(${JSON.stringify(ir.app.name)}) });
  expect(mail?.text).toContain(invited.link);
  const listed = await listUsers(admin, ORIGIN);
  expect(listed.invitations.map((i) => i.email)).toContain("users-test-invited@${domain}");

  const created = await signUp("users-test-invited@${domain}");
  expect(created?.role).toBe(${JSON.stringify(other ?? "admin")});
  expect(db.select().from(invitation).where(eq(invitation.email, "users-test-invited@${domain}")).get()).toBeUndefined();
  // The audit log has both ends, with their values: who was invited as what, and who accepted.
  expect(audited("invited").at(-1)).toMatchObject({ who: admin.id, details: { email: "users-test-invited@${domain}", role: ${JSON.stringify(other ?? "admin")} } });
  expect(audited("invitation accepted").at(-1)).toMatchObject({ who: created?.id, details: { role: ${JSON.stringify(other ?? "admin")} } });
});
${
  closed
    ? `
test("with sign-up closed, an address nobody invited is refused", async () => {
  await expect(signUp("users-test-stranger@${domain}")).rejects.toThrow(w.notLetIn.notInvited(${JSON.stringify(ir.app.name)}));
  expect(db.select().from(user).where(eq(user.email, "users-test-stranger@${domain}")).get()).toBeUndefined();
});
`
    : `
test("with sign-up open, an address nobody invited gets the default role", async () => {
  const created = await signUp("users-test-stranger@${domain}");
  expect(created?.role).toBe(${JSON.stringify(auth.defaultRole)});
});
${
  other && other !== auth.defaultRole
    ? `
test("an invitation withheld from a sign-in that had not proven the address is the address's once proven", async () => {
  const address = "users-test-unproven@${domain}";
  await invite(admin, address, ${JSON.stringify(other)}, ORIGIN);
  // A provider's sign-in with an address it has not confirmed (its callback, emailVerified false),
  // through the user hooks as Better Auth runs them: the account, but not the invited role.
  const hooks = auth.options.databaseHooks?.user?.create;
  const provider = { path: "/callback/google" } as never;
  const asked = { id: "users-test-unproven", email: address, name: "unproven", emailVerified: false };
  const before = (await hooks?.before?.(asked as never, provider)) as { data: { role: string } };
  expect(before.data.role).toBe(${JSON.stringify(auth.defaultRole)});
  db.insert(user).values({ ...asked, role: before.data.role }).run();
  await hooks?.after?.({ ...asked, role: before.data.role } as never, provider);
  const made = { id: asked.id };
  expect(db.select().from(user).where(eq(user.id, made.id)).get()?.role).toBe(${JSON.stringify(auth.defaultRole)});
  expect(db.select().from(invitation).where(eq(invitation.email, address)).get()).toBeDefined();
  // The address proven (a code by mail), then a sign-in: the invitation's role, and it is used up.
  db.update(user).set({ emailVerified: true }).where(eq(user.id, made.id)).run();
  await auth.options.databaseHooks?.session?.create?.after?.({ userId: made.id } as never);
  expect(db.select().from(user).where(eq(user.id, made.id)).get()?.role).toBe(${JSON.stringify(other)});
  expect(db.select().from(invitation).where(eq(invitation.email, address)).get()).toBeUndefined();
  expect(audited("invitation accepted").at(-1)).toMatchObject({ who: made.id, details: { role: ${JSON.stringify(other)} } });
});

test("a mailed-code sign-in that proves an address first ends the unproven account's sessions and provider links", async () => {
  // The app's safety here rests on Better Auth (revokeUnprovenAccountAccess): an upgrade must not
  // change it silently. Someone signed in through a provider that did not confirm the address...
  const address = "users-test-taken@${domain}";
  await invite(admin, address, ${JSON.stringify(other)}, ORIGIN);
  const hooks = auth.options.databaseHooks?.user?.create;
  const provider = { path: "/callback/google" } as never;
  const asked = { id: "users-test-taken", email: address, name: "taken", emailVerified: false };
  const before = (await hooks?.before?.(asked as never, provider)) as { data: { role: string } };
  db.insert(user).values({ ...asked, role: before.data.role }).run();
  await hooks?.after?.({ ...asked, role: before.data.role } as never, provider);
  const context = await auth.$context;
  const held = await context.internalAdapter.createSession(asked.id);
  await context.internalAdapter.linkAccount({ providerId: "google", accountId: "users-test-google", userId: asked.id });
  // Both there before the proof, so their absence after it says something.
  expect(db.select().from(session).where(eq(session.token, held.token)).get()).toBeDefined();
  expect(db.select().from(account).where(eq(account.userId, asked.id)).all().map((a) => a.providerId)).toContain("google");
  // ...then the address's owner signs in with a code by mail.
  const otp = await auth.api.createVerificationOTP({ body: { email: address, type: "sign-in" } });
  await auth.api.signInEmailOTP({ body: { email: address, otp } });
  expect(db.select().from(session).where(eq(session.token, held.token)).get()).toBeUndefined();
  expect(db.select().from(account).where(eq(account.userId, asked.id)).all().filter((a) => a.providerId === "google")).toEqual([]);
  // Proven now, and the invitation's role given to the owner's new session only.
  const now = db.select().from(user).where(eq(user.id, asked.id)).get();
  expect(now).toMatchObject({ emailVerified: true, role: ${JSON.stringify(other)} });
});
${
  auth.admins.length
    ? `
test("an address in admins that is also invited is an administrator once proven, not the invitation's role", async () => {
  const address = ${JSON.stringify(auth.admins[0]?.toLowerCase())};
  await invite(admin, address, ${JSON.stringify(other)}, ORIGIN);
  const hooks = auth.options.databaseHooks?.user?.create;
  const provider = { path: "/callback/google" } as never;
  const asked = { id: "users-test-listed", email: address, name: "listed", emailVerified: false };
  const before = (await hooks?.before?.(asked as never, provider)) as { data: { role: string } };
  db.insert(user).values({ ...asked, role: before.data.role }).run();
  await hooks?.after?.({ ...asked, role: before.data.role } as never, provider);
  db.update(user).set({ emailVerified: true }).where(eq(user.id, asked.id)).run();
  await auth.options.databaseHooks?.session?.create?.after?.({ userId: asked.id } as never);
  expect(db.select().from(user).where(eq(user.id, asked.id)).get()?.role).toBe("admin");
});
`
    : ""
}`
    : ""
}`
}${
  auth.defaultRole !== "admin"
    ? `
test("an address its provider has not confirmed is shown so, and keeps the role everyone starts with until it is", async () => {
  const id = "users-test-unconfirmed";
  db.insert(user).values({ id, email: "users-test-unconfirmed@${domain}", name: "unconfirmed", emailVerified: false, role: ${JSON.stringify(auth.defaultRole)} }).run();
  expect((await listUsers(admin, ORIGIN)).users.find((u) => u.id === id)?.unproven).toBe(true);
  await expect(setRole(admin, id, "admin")).rejects.toThrow(w.teamRefused.unconfirmed("unconfirmed"));
  db.update(user).set({ emailVerified: true }).where(eq(user.id, id)).run();
  expect((await listUsers(admin, ORIGIN)).users.find((u) => u.id === id)?.unproven).toBeUndefined();
  await setRole(admin, id, "admin");
  expect(db.select().from(user).where(eq(user.id, id)).get()?.role).toBe("admin");
  db.delete(user).where(eq(user.id, id)).run();
});
`
    : ""
}
${
  codes
    ? `test("a code that is refused is refused in the app's words, whatever the sign-in library calls it", async () => {
  // Every reason the library has for a code: an upgrade that adds one fails here, not on the page.
  expect(Object.keys(w.signInRefused)).toEqual(expect.arrayContaining(Object.keys(EMAIL_OTP_ERROR_CODES)));
  const said = (email: string, otp: string) =>
    auth.api.signInEmailOTP({ body: { email, otp } }).then(
      () => "let in",
      (error) => signInRefusal({ status: error.statusCode, ...error.body }, "no words"),
    );
  const code = (email: string) => auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  const { INVALID_OTP, TOO_MANY_ATTEMPTS } = w.signInRefused;
  const email = "users-test-code@${domain}";
  const otp = await code(email);
  for (let i = 0; i < 5; i++) expect(await said(email, "wrong")).toBe(INVALID_OTP);
  expect(await said(email, otp)).toBe(TOO_MANY_ATTEMPTS);${
    closed
      ? `
  // Why someone is not let in is the app's own to say.
  expect(await said(email, await code(email))).toBe(w.notLetIn.notInvited(${JSON.stringify(ir.app.name)}));`
      : ""
  }
});

`
    : ""
}test("a role the ${usersPage(ir)} page does not give, and a key whatever its role, is refused every change to who has access", async () => {
  const rule = pageAccess[${JSON.stringify(usersPage(ir))}];
  const pending = await invite(admin, "users-test-target@${domain}", ${JSON.stringify(other ?? "admin")}, ORIGIN);
  const outsiders = [
    ...ROLES.filter((role) => role !== "admin" && !rule.roles.includes(role)).map((role) => ({
      id: \`users-test-\${role}\`,
      name: role,
      email: \`users-test-\${role}@${domain}\`,
      role,
    })),
    // An API key with the administrator's role is still no person.
    { id: "key:users-test", name: "A key", email: "", role: "admin" },
  ];
  for (const outsider of outsiders) {
    await expect(listUsers(outsider, ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(invite(outsider, "users-test-sneak@${domain}", "admin", ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(setRole(outsider, admin.id, ${JSON.stringify(other ?? "admin")})).rejects.toThrow(AccessDenied);
    await expect(removeUser(outsider, admin.id)).rejects.toThrow(AccessDenied);
    await expect(resendInvitation(outsider, pending.id, ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(withdrawInvitation(outsider, pending.id)).rejects.toThrow(AccessDenied);
  }
  // Nothing changed: the administrator, the invitation, and no new one.
  expect(db.select({ role: user.role }).from(user).where(eq(user.id, admin.id)).get()?.role).toBe("admin");
  const open = (await listUsers(admin, ORIGIN)).invitations.map((i) => i.email);
  expect(open).toContain("users-test-target@${domain}");
  expect(open).not.toContain("users-test-sneak@${domain}");
  await withdrawInvitation(admin, pending.id);
});

test("a role that manages users but is no administrator makes no administrator, and changes none", async () => {
  const rule = pageAccess[${JSON.stringify(usersPage(ir))}];
  for (const role of ROLES.filter((r) => r !== "admin" && rule.roles.includes(r))) {
    const manager = { id: \`users-test-manager-\${role}\`, name: role, email: \`users-test-manager-\${role}@${domain}\`, role };
    // The page offers it no administrator's role.
    expect((await listUsers(manager, ORIGIN)).grantable).not.toContain("admin");
    await expect(invite(manager, "users-test-new-admin@${domain}", "admin", ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(setRole(manager, admin.id, role)).rejects.toThrow(AccessDenied);
    await expect(removeUser(manager, admin.id)).rejects.toThrow(AccessDenied);
    // Nor gives a removed person's records to anyone, itself least: only an administrator names an heir.
    await expect(removeUser(manager, "users-test-anyone", manager.id)).rejects.toThrow(AccessDenied);
    // An open invitation to be an administrator: neither replaced, resent nor withdrawn by them.
    const toAdmin = await invite(admin, "users-test-future-admin@${domain}", "admin", ORIGIN);
    await expect(invite(manager, "users-test-future-admin@${domain}", role, ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(resendInvitation(manager, toAdmin.id, ORIGIN)).rejects.toThrow(AccessDenied);
    await expect(withdrawInvitation(manager, toAdmin.id)).rejects.toThrow(AccessDenied);
    expect((await listUsers(manager, ORIGIN)).invitations.find((i) => i.id === toAdmin.id)?.link).toBe("");
    await withdrawInvitation(admin, toAdmin.id);
  }
  expect(db.select({ role: user.role }).from(user).where(eq(user.id, admin.id)).get()?.role).toBe("admin");
  expect((await listUsers(admin, ORIGIN)).invitations.map((i) => i.email)).not.toContain("users-test-new-admin@${domain}");
});

test("a role the app no longer has is an administrator's to take away, and no other manager's", async () => {
  const rule = pageAccess[${JSON.stringify(usersPage(ir))}];
  const gone = "users-test-no-such-role";
  const left = { id: "users-test-left", name: "", email: "users-test-left@${domain}", emailVerified: true, role: gone };
  db.insert(user).values(left).run();
  const has = () => db.select({ role: user.role }).from(user).where(eq(user.id, left.id)).get()?.role;
  const invited = await invite(admin, "users-test-late@${domain}", ${JSON.stringify(auth.defaultRole)}, ORIGIN);
  db.update(invitation).set({ role: gone }).where(eq(invitation.id, invited.id)).run();
  for (const role of ROLES.filter((r) => r !== "admin" && rule.roles.includes(r))) {
    const manager = { id: \`users-test-manager-\${role}\`, name: role, email: \`users-test-manager-\${role}@${domain}\`, role };
    await expect(setRole(manager, left.id, role)).rejects.toThrow(AccessDenied);
    await expect(removeUser(manager, left.id)).rejects.toThrow(AccessDenied);
    await expect(withdrawInvitation(manager, invited.id)).rejects.toThrow(AccessDenied);
  }
  expect(has()).toBe(gone);
  // Nobody is given it, nor invited to it again.
  await expect(setRole(admin, left.id, gone as (typeof ROLES)[number])).rejects.toThrow(AccessDenied);
  await expect(resendInvitation(admin, invited.id, ORIGIN)).rejects.toThrow(AccessDenied);
  await withdrawInvitation(admin, invited.id);
  expect((await listUsers(admin, ORIGIN)).invitations.map((i) => i.id)).not.toContain(invited.id);
  // One accepted after its role went gives the default role, in the log too.
  const late = await invite(admin, "users-test-later@${domain}", ${JSON.stringify(auth.defaultRole)}, ORIGIN);
  db.update(invitation).set({ role: gone }).where(eq(invitation.id, late.id)).run();
  const joined = await signUp("users-test-later@${domain}");
  expect(joined?.role).toBe(${JSON.stringify(auth.defaultRole)});
  expect(audited("invitation accepted").at(-1)).toMatchObject({ who: joined?.id, details: { role: ${JSON.stringify(auth.defaultRole)} } });
  expect(db.select().from(invitation).where(eq(invitation.id, late.id)).get()).toBeUndefined();
  await setRole(admin, left.id, ${JSON.stringify(auth.defaultRole)});
  expect(has()).toBe(${JSON.stringify(auth.defaultRole)});
  db.update(user).set({ role: gone }).where(eq(user.id, left.id)).run();
  await removeUser(admin, left.id);
  expect(has()).toBeUndefined();
});
${
  choices
    ? `
test("someone who has given no name is offered by address to an administrator, and as having no name yet to others", () => {
  const address = "users-test-nameless@${domain}";
  db.insert(user).values({ id: "users-test-nameless", name: "", email: address, emailVerified: true, role: ${JSON.stringify(auth.defaultRole)} }).run();
  const shown = (viewer: Parameters<typeof userChoices>[0]) =>
    userChoices(viewer).find((p) => p.value === "users-test-nameless")?.label;
  expect(shown(admin)).toBe(address);
  expect(shown({ ...admin, id: "users-test-other", role: "users-test-other" })).toBe(w.noNameYet);
  // A key has no person behind it: no address, whatever its role.
  expect(shown({ ...admin, id: "key:users-test" })).toBe(w.noNameYet);
  // A page's rows say the same of a record they are on; whoever else asks gets the rows as they are.
  const rows = [{ id: 1, person: { id: "users-test-nameless", name: "" } }, { id: 2, person: { id: admin.id, name: admin.name } }, { id: 3, person: null }];
  expect(withAddresses(admin, rows, ["person"]).map((row) => row.person?.name)).toEqual([address, admin.name, undefined]);
  for (const other of [null, { ...admin, id: "users-test-other", role: "users-test-other" }, { ...admin, id: "key:users-test" }])
    expect(withAddresses(other, rows, ["person"])).toBe(rows);
  // The names come first, and someone with a name goes by it.
  expect(userChoices(admin)[0]?.label).not.toBe(address);
  expect(userChoices(admin).find((p) => p.value === admin.id)?.label).toBe(admin.name);
  db.delete(user).where(eq(user.id, "users-test-nameless")).run();
});
`
    : ""
}
test("only the page's roles manage users; an administrator cannot change or remove themselves", async () => {
  const outsider = await signUp("users-test-outsider@${domain}").catch(() => undefined);
  if (outsider && outsider.role !== "admin")
    await expect(listUsers(outsider, ORIGIN)).rejects.toThrow(AccessDenied);
  await expect(setRole(admin, admin.id, ${JSON.stringify(other ?? "admin")})).rejects.toThrow(w.teamRefused.ownRole);
  await expect(removeUser(admin, admin.id)).rejects.toThrow(w.teamRefused.yourself);
${
  other
    ? `
  const colleague = db
    .insert(user)
    .values({ id: "users-test-colleague", name: "Colleague", email: "users-test-colleague@${domain}", emailVerified: true, role: ${JSON.stringify(other)} })
    .returning()
    .get();
  await setRole(admin, colleague.id, "admin");
  nameUser(admin, colleague.id, "Colleague Married");
  expect(db.select({ role: user.role }).from(user).where(eq(user.id, colleague.id)).get()?.role).toBe("admin");
  await removeUser(admin, colleague.id);
  expect(db.select().from(user).where(eq(user.id, colleague.id)).get()).toBeUndefined();
  // What touches security keeps its values in the audit log: from what to what, and who.
  expect(audited("role changed").at(-1)).toMatchObject({ who: admin.id, role: "admin", details: { user: colleague.id, from: ${JSON.stringify(other)}, to: "admin" } });
  expect(audited("user removed").at(-1)).toMatchObject({ who: admin.id, details: { user: colleague.id, email: "users-test-colleague@${domain}" } });
  // Their earlier names went with them: only the line that removed them says who they were.
  expect(audited("name changed").at(-1)).toMatchObject({ who: admin.id, details: { user: colleague.id } });
  expect(JSON.stringify(audited("name changed"))).not.toContain("Colleague");
  // Forget in the log: every line naming them goes blank, by id or by address (an invitation).
  db.insert(auditLog).values({ who: admin.id, action: "invited", details: { email: "users-test-colleague@${domain}", role: "admin" } }).run();
  forgetInLog(admin, { user: colleague.id });
  expect(JSON.stringify(db.select().from(auditLog).all())).not.toContain("users-test-colleague@");
`
    : ""
}
  const pending = await invite(admin, "users-test-pending@${domain}", "admin", ORIGIN);
  await withdrawInvitation(admin, pending.id);
  expect((await listUsers(admin, ORIGIN)).invitations.map((i) => i.id)).not.toContain(pending.id);${
    closed
      ? `
  // A withdrawn invitation lets nobody in.
  await expect(signUp("users-test-pending@${domain}")).rejects.toThrow(w.notLetIn.notInvited(${JSON.stringify(ir.app.name)}));`
      : ""
  }
});
`;
}

/** The README section on the users page and invitations; detached, it names no Smithable file. */
export function usersReadme(ir: SpecIR, auth: AuthIR, detached = false): string {
  const page = usersPage(ir);
  const closed = auth.signIn !== "none" && !auth.signIn.selfSignUp;
  const setting = detached
    ? "the sign-up hook in `src/lib/auth.ts`"
    : "`selfSignUp` under `signIn` in `smithable.auth.yml`";
  const admins = detached
    ? "`ADMINS` in `src/lib/auth.ts`"
    : "the `admins` of `smithable.auth.yml`";
  return `
## Users and invitations

The ${page} page lists who has access and lets administrators invite people by email address with a role, change roles, correct a person's name, and remove users. An invitation mail carries a link to the sign-in page; the invited address then signs in with a configured provider and has the invited role. The link is also shown on the page, for sending by hand when the app has no mail settings (see Mail). Invitations are valid for 14 days and can be resent or withdrawn.

Each person has one name, the one others see. ${
    changesOwnName(auth)
      ? "People change their own from the menu, and an administrator corrects anyone's on the page."
      : "Only administrators change names, on the page or their own from the menu."
  } Every change is in the audit log with the name before and after, which are blanked after 90 days and when the person is removed.
${
  closed
    ? `
Sign-up is closed (see ${setting}): only invited addresses and ${admins} can sign in. Everyone else is refused at sign-in and told to ask an administrator. A demo (\`DEMO_SIGN_IN=1\`) is the exception: its "Try it as" buttons sign in demo users, who join whatever the setting says; set it only on a showcase app whose data is reset.
`
    : `
Anyone with an account at the sign-in provider may sign up and gets the default role; an invitation gives its role instead. Close sign-up in ${setting} to let only invited people in.
`
}`;
}
