// Smithable app kit: sending mail from hooks and custom code (see src/custom/hooks.ts).
// The settings come from the environment, never from the code: SMTP_URL, like
// smtp://user:password@smtp.example.eu:587 (smtps:// for TLS from the first byte), or SMTP_HOST,
// SMTP_PORT, SMTP_USER and SMTP_PASSWORD; and MAIL_FROM, the sender, like
// "Stillwater Yoga <hello@stillwater.ax>". Without SMTP settings nothing leaves the machine: each
// mail is written to DATA_DIR/mail/outbox as a .eml file, which is how development and the tests
// see what would have been sent. In production that also happens, with a warning, so a hook
// never fails a request over a missing mail setting. MAIL_MODE=outbox keeps every mail there with
// SMTP settings too (any MAIL_MODE but testers or all), and Import says so (mailMode).
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTransport } from "nodemailer";
import { log, markLogged } from "./log.server";
import { ownDataDir } from "./visitor";

export interface Mail {
  to: string | string[];
  subject: string;
  /** The plain-text body; `html` is optional and shown by clients that render it. */
  text: string;
  html?: string;
  replyTo?: string;
  /** A thread mail's own id, the mail it answers and the thread's ids (mail-threads.md §4). */
  messageId?: string;
  inReplyTo?: string;
  references?: string;
}

/** Where mails go without SMTP settings: in a demo, the visitor's own (src/kit/visitor.ts). */
const outboxDir = () => join(ownDataDir(), "mail", "outbox");

/**
 * How long the mail server may take before the outbox goes on and tries the mail again later (the
 * review, 2026-10-30): to connect, to greet, and between replies; the transport's own timeouts, so
 * a mail given up on is not still delivered in the background. An address's own wins.
 */
const WAITS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 };

/**
 * MAIL_MODE unset sends as before. testers or all send too; any other value, a blank or mistyped
 * one included (outbox, " all"), keeps every mail in the outbox: an unclear setting fails closed.
 */
const sends = (mode = process.env.MAIL_MODE) =>
  mode === undefined || mode === "testers" || mode === "all";

function smtp() {
  const env = process.env;
  if (!sends()) return undefined;
  if (env.SMTP_URL) {
    // An SMTP_URL that is no address sends nothing: the mail is held, as Import says, and logged.
    const url = URL.parse(env.SMTP_URL);
    if (!url) {
      log.error(
        "SMTP_URL is not an address: mail is held in the outbox",
        undefined,
        "mail.settings",
      );
      return undefined;
    }
    for (const [key, ms] of Object.entries(WAITS))
      if (!url.searchParams.has(key)) url.searchParams.set(key, String(ms));
    return url.toString();
  }
  if (env.SMTP_HOST)
    return {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT ?? 587),
      secure: env.SMTP_PORT === "465",
      // On any other port the connection must turn to TLS (STARTTLS) before the password is sent:
      // a server, or someone between, that leaves it out gets no password in clear. (SMTP_URL is
      // taken as written: the hosted service's relay is on its own network, and an address may
      // ask for it with ?requireTLS=true.)
      requireTLS: env.SMTP_PORT !== "465",
      ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } } : {}),
      ...WAITS,
    };
  return undefined;
}

/** Whether mail leaves the machine: the app has SMTP settings, and no MAIL_MODE that holds it. */
export function mailConfigured(): boolean {
  return smtp() !== undefined;
}

/** Mail services anyone may send through, by the server they publish for it. */
const MAIL_SERVICES = new Set([
  "smtp.gmail.com",
  "smtp-relay.gmail.com",
  "smtp.office365.com",
  "smtp-mail.outlook.com",
  "smtp.azurecomm.net",
  "smtp.sendgrid.net",
  "smtp.mailgun.org",
  "smtp.eu.mailgun.org",
  "smtp.postmarkapp.com",
  "smtp-relay.brevo.com",
  "in-v3.mailjet.com",
  "smtp.mandrillapp.com",
  "smtp.resend.com",
  "smtp.sparkpostmail.com",
  "smtp.eu.sparkpostmail.com",
  "smtp.tem.scaleway.com",
  "smtp.fastmail.com",
  "smtp.zoho.com",
  "smtp.zoho.eu",
]);
const AMAZON_SES = /^email-smtp\.[a-z]{2}(-[a-z]+)+-\d\.amazonaws\.com$/;

/**
 * The mail service's server mail leaves through, for the privacy page to name; never the rest of
 * the setting. Only a known service's: any other name may be one its own network keeps to itself,
 * so nothing is said of it, nor when mail is held.
 */
export function mailServer(): string | null {
  const set = smtp();
  const host = (typeof set === "string" ? URL.parse(set)?.hostname : set?.host)?.toLowerCase();
  return host && (MAIL_SERVICES.has(host) || AMAZON_SES.test(host)) ? host : null;
}

/**
 * The mail mode the app was started with (MAIL_MODE), for whoever imports addresses to see before
 * they go in: "held" (kept in the outbox, nobody mailed), "testers" (only the testers its mail
 * server lets through) or "all". Nothing when MAIL_MODE is not set; outbox, an unknown value, or an
 * app without SMTP settings is held, and smtp() keeps those mails in the outbox.
 */
export function mailMode(): "held" | "testers" | "all" | undefined {
  const mode = process.env.MAIL_MODE;
  if (mode === undefined) return undefined;
  if (mode !== "testers" && mode !== "all") return "held";
  return mailConfigured() ? mode : "held";
}

/** MAIL_FROM without quotes round the whole of it: a shell takes them off, an env file may not. */
export const mailFrom = () => process.env.MAIL_FROM?.replace(/^\s*(["'])(.*)\1\s*$/, "$2");

/** The address in MAIL_FROM alone: the name beside it may have an @ of its own. */
export const mailAddress = () => {
  const from = mailFrom();
  return (from && /^.*<([^<>]*)>/.exec(from)?.[1])?.trim() ?? from?.replace(/\(.*\)/, "").trim();
};

/** The mail library refuses a sender that is not an address: the log says which setting it is. */
function sayRefused(error: unknown): never {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (code === "EENVELOPE" && String(message).startsWith("Invalid sender")) {
    log.error(
      'No mail can go out: MAIL_FROM is not a sender. Write a name and an address, Acme <hello@acme.example>, with a name that has @ in it in double quotes: "Acme @ Work" <hello@acme.example>',
      undefined,
      "mail.settings",
    );
    markLogged(error);
  }
  throw error;
}

/** Sends a mail, or writes it to the outbox when the app has no SMTP settings. */
export async function sendMail(mail: Mail): Promise<void> {
  // Sent by the app, not typed in a mail client (RFC 3834): auto-responders do not answer it, and
  // a mailbox watcher does not take it back in as a new mail.
  const message = {
    from: mailFrom() ?? "app@localhost",
    ...mail,
    headers: { "Auto-Submitted": "auto-generated" },
  };
  const settings = smtp();
  if (settings) {
    await createTransport(settings).sendMail(message).catch(sayRefused);
    return;
  }
  const transport = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await transport.sendMail(message).catch(sayRefused);
  mkdirSync(outboxDir(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const id = String(info.messageId)
    .replace(/[^\w.-]/g, "")
    .slice(0, 40);
  // Written under a hidden name and renamed into place, so a reader of the folder never takes a
  // half-written mail (readers take *.eml only).
  const name = `${stamp}-${id}.eml`;
  writeFileSync(join(outboxDir(), `.${name}.tmp`), info.message as Buffer);
  renameSync(join(outboxDir(), `.${name}.tmp`), join(outboxDir(), name));
  if (process.env.NODE_ENV === "production")
    log.warn(
      sends()
        ? "A mail was not sent: no SMTP settings (SMTP_URL, or SMTP_HOST and the others)"
        : "A mail was held in the outbox: MAIL_MODE is neither testers nor all",
      { kept: outboxDir() },
    );
}

/**
 * A mail server's refusal by its codes ("EENVELOPE 550"): its own words can repeat an address, or
 * what was written.
 */
export function refusedBy(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const codes = [code, responseCode].filter((c) => /^\w+$/.test(String(c ?? "")));
  return codes.join(" ") || "unknown";
}

/**
 * Whether the mail server said that there is no such mailbox, which it will say tomorrow too. A
 * refusal with another reason in its code (5.7.1: sending is paused, or not allowed) can be lifted.
 */
export function noMailbox(error: unknown): boolean {
  const { command, response } = (error ?? {}) as { command?: unknown; response?: unknown };
  return command === "RCPT TO" && /^55[013][ -](?!5\.(?!1\.[^78]))/.test(String(response));
}

/** What a mail holds as quoted-printable or base64, as it does with an å in it, in plain text. */
function decoded(text: string, encoding: string): string {
  if (/^b/i.test(encoding)) return Buffer.from(text, "base64").toString();
  if (!/^q/i.test(encoding)) return text;
  const bytes = text
    .replace(/=\n/g, "")
    .replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  return Buffer.from(bytes, "latin1").toString();
}

/** The mails in the outbox, oldest first, as tests read them: the headers and the text body. */
export function outbox(): {
  file: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  inReplyTo: string;
  references: string;
  replyTo: string;
}[] {
  let files: string[];
  try {
    files = readdirSync(outboxDir())
      .filter((f) => f.endsWith(".eml"))
      .sort();
  } catch {
    return [];
  }
  return files.map((file) => {
    const raw = readFileSync(join(outboxDir(), file), "utf8");
    const at = raw.indexOf("\n\n");
    const headers = raw.slice(0, at);
    // A long header goes on in lines that begin with a space; encoded words side by side are one.
    const header = (name: string) =>
      (new RegExp(`^${name}: (.*(?:\\n[ \\t].*)*)`, "im").exec(headers)?.[1] ?? "")
        .replace(/\n[ \t]+/g, " ")
        .replace(/(=\?utf-8\?[bq]\?\S*?\?=) +(?==\?utf-8\?[bq]\?)/gi, "$1")
        .replace(/=\?utf-8\?([bq])\?(.*?)\?=/gi, (_, how: string, word: string) =>
          decoded(word.replace(/_/g, " "), how),
        )
        .trim();
    return {
      file,
      to: header("To"),
      subject: header("Subject"),
      text: decoded(raw.slice(at + 2), header("Content-Transfer-Encoding")).trim(),
      messageId: header("Message-ID"),
      inReplyTo: header("In-Reply-To"),
      references: header("References"),
      replyTo: header("Reply-To"),
    };
  });
}
