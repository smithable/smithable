// Smithable app kit: telling from your own code (docs/design/integrations.md §4.3). `tell` puts a
// call to a named target into the same outbox the spec's outgoing entries use, and `tellMail` a
// mail, so code in src/custom gets the signing, the retries for a day, Activity's line and "Send
// again" without writing them. A target is one the spec's outgoing section names (`to:`): where
// the app may call stays the administrator's, and its address and secret are settings. For a call
// that needs its answer at once, use fetch.
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { user } from "#/db/schema";
import { TARGETS, type Target } from "#/generated/outgoing.server";
import { currentViewer } from "#/lib/viewer.server";
import type { Viewer } from "./access";
import { audit } from "./audit.server";
import { ownWork } from "./caller.server";
import { mailedNobody, queueCall, queueMail, type Recipient } from "./outgoing.server";
import { currentRequest } from "./trace.server";

/** The app itself, for work of its own that is neither a timer's nor a daily job's. */
const APP: Viewer = { id: "app", name: "", email: "", role: "", system: true };

/**
 * Who it is done for: the app itself in a timer or a daily job (also when a request started the
 * clock they run by), else the signed-in person; null for a visitor, and for other work outside
 * a request.
 */
async function viewerNow(): Promise<Viewer | null> {
  // Outside a request there is no session to read, and reading one throws.
  return ownWork() ?? (await currentViewer().catch(() => null));
}

/** Calls `target` with `body` (sent as JSON, signed with the target's secret), after now. */
export async function tell(target: Target, body: unknown): Promise<void> {
  if (!(TARGETS as readonly string[]).includes(target))
    throw new Error(`"${target}" is not a target of the spec's outgoing section.`);
  const viewer = await viewerNow();
  db.transaction((tx) => {
    if (
      queueCall(tx, {
        entry: "tell",
        model: null,
        record: null,
        target,
        body: JSON.stringify(body),
      })
    )
      audit(tx, viewer, { action: "told", details: { target } });
  });
}

/**
 * Mails `to`: an address, or a role's name (every user who has it). A visitor's request (no one
 * signed in) mails roles only, never an address: the code might pass on what a stranger typed.
 * The app's own work (a timer, a daily job) may mail an address.
 */
export async function tellMail(to: string, subject: string, body: string): Promise<void> {
  const viewer = await viewerNow();
  const address = to.includes("@");
  const visitor = !viewer && currentRequest() !== undefined;
  if (address && visitor)
    throw new Error("A visitor's request mails a role, not an address: sign in, or mail a role.");
  const recipients: Recipient[] = address
    ? [{ email: to }]
    : db.select({ id: user.id, email: user.email }).from(user).where(eq(user.role, to)).all();
  const about = { entry: "tellMail", model: null, record: null };
  db.transaction((tx) => {
    const mail = { ...about, subject, text: body, fields: [] };
    const told = address ? "an address" : to;
    // Said as mailed only when a mail waits to be sent.
    let fresh = false;
    const count = queueMail(tx, visitor ? null : (viewer ?? APP), mail, recipients, true, () => {
      fresh = true;
    });
    if (!count) return mailedNobody(tx, viewer, about, told);
    if (fresh) audit(tx, viewer, { action: "mailed", details: { to: told } });
  });
}
