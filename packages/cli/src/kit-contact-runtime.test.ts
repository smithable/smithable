// The kit's own contact.test.ts, which a generated app runs, run here as it is: its database and its
// mail library are the app's, so small stand-ins take their place.
import { createConnection } from "node:net";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { vi } from "vitest";
import { Column, type SQL } from "./test-drizzle.js";

const m = vi.hoisted(() => ({ auditLog: {} as Record<string, Column>, db: {} }));
vi.mock("drizzle-orm", () => import("./test-drizzle.js"));
vi.mock("#/db/schema", () => ({ auditLog: m.auditLog }));
vi.mock("#/db", () => ({ db: m.db }));
vi.mock("nodemailer", () => ({
  createTransport: (url: string) => ({
    sendMail: (mail: { from: string; to: string }) => send(url, mail),
  }),
}));

const COLUMNS = ["id", "action", "model", "recordId", "details"];
for (const name of COLUMNS) m.auditLog[name] = new Column("auditLog", name);
const database = new DatabaseSync(":memory:");
database.exec(`create table auditLog (id integer primary key, ${COLUMNS.slice(1).join(", ")})`);
Object.assign(m.db, {
  insert: () => ({
    values: (row: Record<string, SQLInputValue> & { details?: unknown }) => ({
      run: () =>
        database
          .prepare("insert into auditLog (action, model, recordId, details) values (?, ?, ?, ?)")
          .run(
            row.action ?? null,
            row.model ?? null,
            row.recordId ?? null,
            JSON.stringify(row.details ?? null),
          ),
    }),
  }),
  select: () => ({
    from: () => ({
      where: (condition: SQL) => ({
        orderBy: (order: SQL) => ({
          all: () =>
            database
              .prepare(`select * from auditLog where ${condition.text} order by ${order.text}`)
              .all(...condition.args)
              .map((row) => ({ ...row, details: JSON.parse(String(row.details)) })),
        }),
      }),
    }),
  }),
});

/** Asks the mail server the test started, and fails as nodemailer does when it refuses an address. */
function send(url: string, { from, to }: { from: string; to: string }) {
  const { hostname, port } = new URL(url);
  const lines = ["EHLO test", `MAIL FROM:<${from}>`, `RCPT TO:<${to}>`, "QUIT"];
  return new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host: hostname, port: Number(port) });
    socket.on("error", reject);
    socket.on("data", (data) => {
      const said = String(data).trim();
      const responseCode = Number(said.slice(0, 3));
      const next = lines.shift();
      if (responseCode < 400 && next) return void socket.write(`${next}\r\n`);
      socket.end();
      if (responseCode < 400) return resolve();
      const error = new Error(`Can't send mail - all recipients were rejected: ${said}`);
      reject(Object.assign(error, { code: "EENVELOPE", responseCode, response: said }));
    });
  });
}

// A path the build does not follow.
const path: string = "../../adapter-tanstack/templates/src/kit/contact.test.ts";
await import(path);
