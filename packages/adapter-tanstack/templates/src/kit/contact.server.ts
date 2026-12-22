// Smithable app kit: what becomes of a message sent from "Contact the seller" on a record's page
// (marketplace.md §2.4). The kept record is made first, by the page's server function; the mail
// comes after it, so a mail server that refuses or does not answer never loses the message. What
// the mail server said is for the app's log and Activity, never for the sender.
import { createHash } from "node:crypto";
import { db } from "#/db";
import type { Viewer } from "./access";
import { audit } from "./audit.server";
import { log } from "./log.server";
import { type Mail, sendMail } from "./mail";
import { w } from "./words";

/** The record a message was kept as. */
export interface Kept {
  model: string;
  record: number;
}

/** Sent again within this long, the same message is the same one: a second press, a lost answer. */
const SAME = 10 * 60_000;
// In memory: the app runs as one process (as limit.ts). By digest, so no message stays here.
const sent = new Map<string, { until: number; done: Promise<void> }>();

/**
 * Runs `send` for a message, once: the same one again waits for the first and gets its answer, so
 * there is one record and one mail. One that failed is forgotten, and may be sent again.
 */
export function sendOnce(message: unknown[], send: () => Promise<void>): Promise<void> {
  const now = Date.now();
  for (const [key, { until }] of sent) if (until <= now) sent.delete(key);
  const key = createHash("sha256").update(JSON.stringify(message)).digest("hex");
  const before = sent.get(key);
  if (before) return before.done;
  const done = send();
  sent.set(key, { until: now + SAME, done });
  done.catch(() => sent.delete(key));
  return done;
}

/** A mail server's refusal by its codes ("EENVELOPE 550"): its words can hold an address. */
function refusedBy(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const codes = [code, responseCode].filter((c) => /^\w+$/.test(String(c ?? "")));
  return codes.join(" ") || "unknown";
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
