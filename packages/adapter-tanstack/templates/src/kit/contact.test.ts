// Smithable app kit: generated-app tests for a contact form's message when its mail cannot go:
// against the test database, and a mail server on this machine that refuses every recipient.
import { createServer } from "node:net";
import { desc, eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog } from "#/db/schema";
import { mailOwner, sendOnce } from "./contact.server";
import { w } from "./words";

const mail = {
  to: "owner@example.com",
  replyTo: '"Karin" <karin@example.com>',
  subject: "About “Porch”",
  text: "Could you paint our porch?",
};
const notSent = () =>
  db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "mail not sent"))
    .orderBy(desc(auditLog.id))
    .all();

/** Runs `check` while the app's mail server answers every recipient with a refusal of its own. */
async function refusing(check: () => Promise<void>) {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.write("220 mail.internal ESMTP\r\n");
    socket.on("data", (line) => {
      const said = String(line).toUpperCase();
      if (said.startsWith("RCPT"))
        socket.write("550 owner@example.com is not here, says mail.internal\r\n");
      else if (said.startsWith("QUIT")) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  vi.stubEnv("MAIL_MODE", undefined);
  vi.stubEnv("SMTP_URL", `smtp://127.0.0.1:${port}?ignoreTLS=true`);
  try {
    await check();
  } finally {
    server.close();
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("a kept message whose mail is refused is thanked for, and Activity says so on its record", async () => {
  const logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const before = notSent().length;
  await refusing(() => mailOwner(null, mail, { model: "Enquiry", record: 7 }));
  expect(notSent()).toHaveLength(before + 1);
  expect(notSent()[0]).toMatchObject({
    model: "Enquiry",
    recordId: 7,
    details: { outgoing: ":contact", error: "EENVELOPE 550" },
  });
  // Neither the sender, their words nor the server's are in the log.
  const lines = logged.mock.calls.map(([line]) => String(line)).join("");
  expect(lines).toContain("A contact form's mail was not sent");
  expect(lines).not.toMatch(/example\.com|porch|mail\.internal/i);
});

test("a message kept nowhere is refused in plain words, never the mail server's", async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const before = notSent().length;
  await refusing(() => expect(mailOwner(null, mail)).rejects.toThrow(new Error(w.messageNotSent)));
  expect(notSent()).toHaveLength(before);
});

test("the same submission again is sent once; another, or one that failed, is sent", async () => {
  const send = vi.fn(async () => {});
  await Promise.all([sendOnce("a", [1], send), sendOnce("a", [1], send)]);
  await sendOnce("a", [1], send);
  expect(send).toHaveBeenCalledTimes(1);
  await sendOnce("a", [2], send);
  await sendOnce("b", [1], send);
  await sendOnce(undefined, [1], send);
  await sendOnce(undefined, [1], send);
  expect(send).toHaveBeenCalledTimes(5);
  const failing = vi.fn(async () => {
    throw new Error("no");
  });
  await expect(sendOnce("c", [1], failing)).rejects.toThrow("no");
  await sendOnce("c", [1], send);
  expect(send).toHaveBeenCalledTimes(6);
});
