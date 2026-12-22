// Smithable app kit: what becomes of a message sent from "Contact the seller" on a record's page
// (marketplace.md §2.4). The kept record is made first, by the page's server function; the mail
// comes after it, so a mail server that refuses or does not answer never loses the message. What
// the mail server said is for the app's log and Activity, never for the sender.
import { createHash } from "node:crypto";
import { db } from "#/db";
import type { Viewer } from "./access";
import { audit } from "./audit.server";
import { log } from "./log.server";
import { type Mail, refusedBy, sendMail } from "./mail";
import { w } from "./words";

/** The record a message was kept as. */
export interface Kept {
  model: string;
  record: number;
}

/** How long a submission is known by its id: for a second press, or one more try after a lost answer. */
const SAME = 10 * 60_000;
// In memory: the app runs as one process (as limit.ts), and a restart forgets them. By digest, so
// no message stays here.
const sent = new Map<string, { until: number; done: Promise<void> }>();

/**
 * Runs `send` once for a submission: the same one again waits for the first and gets its answer, so
 * there is one record and one mail. One that failed is forgotten, and may be sent again. `once` is
 * the id the form made for it (ContactOwner.tsx): two people who write the same words are two
 * submissions. `message` is the form, the record, the viewer and what is saved, so an id sent with
 * anything else is another. Without an id (a page from before it was made) each one is sent.
 */
export function sendOnce(
  once: string | undefined,
  message: unknown[],
  send: () => Promise<void>,
): Promise<void> {
  if (!once) return send();
  const now = Date.now();
  for (const [key, { until }] of sent) if (until <= now) sent.delete(key);
  const key = createHash("sha256")
    .update(JSON.stringify([once, ...message]))
    .digest("hex");
  const before = sent.get(key);
  if (before) return before.done;
  const done = send();
  sent.set(key, { until: now + SAME, done });
  done.catch(() => sent.delete(key));
  return done;
}

/**
 * Mails a message to the record's owner, by `send` (an app's outbox, where it has one, tries again
 * by itself). When it cannot go, a kept message is safe: Activity says on its record that the mail
 * was not sent, and the sender is thanked. One that is kept nowhere is refused, in plain words.
 */
export async function mailOwner(
  viewer: Viewer | null,
  mail: Mail,
  kept?: Kept,
  send: (mail: Mail, kept: Kept | undefined) => unknown = sendMail,
): Promise<void> {
  try {
    await send(mail, kept);
  } catch (error) {
    const why = refusedBy(error);
    log.error("A contact form's mail was not sent", { ...kept, error: why });
    if (!kept) throw new Error(w.messageNotSent);
    try {
      audit(db, viewer, {
        action: "mail not sent",
        ...kept,
        details: { outgoing: "contact", error: why },
      });
    } catch (unwritten) {
      log.error("Activity could not say so", { ...kept, error: unwritten });
    }
  }
}
