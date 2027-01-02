import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type ContentIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { beforeEach, expect, test } from "vitest";

const { timerMessage } = (await import(
  "../../adapter-tanstack/templates/src/kit/timer-work.server.ts" as string
)) as { timerMessage: unknown };

// A mail for a role no user has yet (T5333): the generated outgoing module, the kit's outbox,
// audit and tellMail as an app has them, on a database of their own.
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Enquiries }
models:
  Enquiry:
    fields: { title: string!, email: email }
pages:
  enquiries: { crud: Enquiry }
actions:
  remind: { custom: true }
timers:
  mondays: { every: monday, at: "08:00" }
outgoing:
  asked: { when: Enquiry created, to: mail, recipient: admin }
  copied: { when: Enquiry created, to: mail, recipient: email }
  reminded: { when: remind, to: mail, recipient: admin }
  weekly: { when: mondays, to: mail, recipient: admin, list: { model: Enquiry, columns: [title] } }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
  },
  ir,
).auth as AuthIR;
const generated = (content: ContentIR, spec = ir) =>
  generateApp(spec, { smithableVersion: "0.0.0", auth, content }).find(
    (file) => file.path === "src/generated/outgoing.server.ts",
  )?.content as string;
const none = emptyContent();
const languages = { language: "en", languages: ["sv"], translations: { sv: none } };
const kitFile = (name: string) =>
  readFileSync(
    new URL(`../../adapter-tanstack/templates/src/kit/${name}`, import.meta.url),
    "utf8",
  );
const helpers = (await import(
  "../../adapter-tanstack/templates/src/kit/outgoing.ts" as string
)) as object;

/** A module's own code with what it imports given by name; a name not given does nothing. */
function load(
  source: string,
  given: object,
  dev = false,
): Record<string, (...args: never[]) => unknown> {
  const names = [...source.matchAll(/^import (?!type )[\s\S]*?\{([\s\S]*?)\} from/gm)].flatMap(
    ([, list = ""]) =>
      list
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name && !name.startsWith("type "))
        .map((name) => name.replace(/^\w+\s+as\s+/, "")),
  );
  const wanted = [...new Set([...names, "schema"])];
  const exported = [...source.matchAll(/^export (?:async )?function (\w+)/gm)].map(([, n]) => n);
  const code = stripTypeScriptTypes(
    source
      .replace(/^import[\s\S]*?;\n/gm, "")
      .replace(/^export /gm, "")
      .replace(/import\.meta\.env\.DEV/g, String(dev))
      .replace(/import\.meta\.(env\.\w+|hot)/g, "false"),
  );
  const values = given as Record<string, unknown>;
  return new Function(...wanted, `${code}; return { ${exported.join(", ")} };`)(
    ...wanted.map((name) => values[name] ?? (() => undefined)),
  );
}

type Test = { column: string; value: unknown };
const table = (name: string) =>
  new Proxy({} as Record<string, string>, { get: (_, key) => (key === "$" ? name : String(key)) });
const [user, auditLog, outgoingMail] = ["user", "auditLog", "outgoingMail"].map(table) as [
  Record<string, string>,
  Record<string, string>,
  Record<string, string>,
];
let raw: DatabaseSync;
const db = {
  select: (columns: Record<string, string>) => ({
    from: (t: Record<string, string>) => ({
      where: ({ column, value }: Test) => ({
        all: () =>
          raw
            .prepare(`select ${Object.keys(columns).join(", ")} from "${t.$}" where ${column} = ?`)
            .all(value as string),
        get: () =>
          raw
            .prepare(`select ${Object.keys(columns).join(", ")} from "${t.$}" where ${column} = ?`)
            .get(value as string),
      }),
    }),
  }),
  insert: (t: Record<string, string>) => ({
    values: (row: Record<string, unknown>) => ({
      run: () => {
        const kept = Object.entries(row).filter(([, v]) => v !== undefined);
        const keys = kept.map(([k]) => `"${k}"`).join(", ");
        return raw
          .prepare(`insert into "${t.$}" (${keys}) values (${kept.map(() => "?").join(", ")})`)
          .run(
            ...kept.map(([, v]) => (v && typeof v === "object" ? JSON.stringify(v) : v) as string),
          );
      },
    }),
  }),
  transaction: (change: (tx: unknown) => unknown) => {
    raw.exec("begin");
    try {
      change(db);
      raw.exec("commit");
    } catch (error) {
      raw.exec("rollback");
      throw error;
    }
  },
};
const eq = (column: string, value: unknown): Test => ({ column, value });
const shared = { db, eq, user, auditLog, outgoingMail, schema: { user }, w: {}, ...helpers };
const { audit } = load(kitFile("audit.server.ts"), {
  ...shared,
  traceDetails: () => ({ traceId: "t" }),
});
const outbox = load(kitFile("outgoing.server.ts"), { ...shared, audit, timerMessage });
const appOf = (content: ContentIR, kit = outbox, spec = ir, more: object = {}) =>
  load(generated(content, spec), {
    ...shared,
    ...kit,
    formatValue: (_field: unknown, value: unknown) => String(value ?? ""),
    language: () => "en",
    translate: (label: string) => label,
    speaking: (_language: string, send: () => void) => send(),
    ...more,
  });
const app = appOf(none);
// Recipients are mailed a language at a time where the app has several.
const apps = [
  ["one language", app],
  ["two languages", appOf({ ...none, ...languages } as ContentIR)],
] as const;
const mailing = (viewer: object | null) =>
  load(kitFile("tell.server.ts"), {
    ...shared,
    ...outbox,
    audit,
    currentViewer: async () => viewer,
    currentRequest: () => ({}),
  });

const mails = () =>
  raw
    .prepare('select entry, "to" from outgoingMail')
    .all()
    .map((r) => ({ ...r }));
const lines = () =>
  raw
    .prepare("select who, action, model, recordId, details from auditLog")
    .all()
    .map((r) => ({ ...r, action: r.action, details: JSON.parse(String(r.details)) }));
const nobody = (outgoing: string, more: object = {}) => ({
  who: "visitor",
  action: "mail to nobody",
  model: null,
  recordId: null,
  details: { outgoing, role: "admin" },
  ...more,
});
const enquiry = { id: 7, title: "A gate", email: "guest@example.test" };
const created = (told: typeof app) =>
  db.transaction((tx) =>
    told.outgoing?.(...([tx, null, "Enquiry", "created", enquiry] as unknown as never[])),
  );
const maja = { id: "u1", email: "maja@example.test", role: "admin", name: "Maja" };
const join = () =>
  raw
    .prepare("insert into user (id, email, role) values (?, ?, ?)")
    .run(maja.id, maja.email, maja.role);

beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  raw.exec(`create table user (id text, email text, role text, language text);
    create table auditLog (trace text, who text, role text, address text, browser text, action text,
      model text, recordId integer, title text, fields text, details text);
    create table outgoingMail (id integer primary key, messageId text, entry text, model text, recordId integer,
      "to" text, subject text, text text, replyTo text, sentAt text);`);
});

test.each(apps)(
  "%s: a visitor's record whose role mail has nobody to go to says so in Activity, and queues no mail",
  (_name, told) => {
    created(told);
    expect(mails()).toEqual([]);
    // The entry for an address, which a visitor's change never mails, is no role: no line.
    expect(lines()).toEqual([nobody("asked", { model: "Enquiry", recordId: 7 })]);
  },
);

test.each(apps)(
  "%s: with one user in the role the mail is queued, and there is no such line",
  (_name, told) => {
    join();
    created(told);
    expect(mails()).toEqual([{ entry: "asked", to: maja.email }]);
    expect(lines()).toEqual([]);
  },
);

test("the line goes with the change: one that does not happen leaves none", () => {
  expect(() =>
    db.transaction((tx) => {
      app.outgoing?.(...([tx, null, "Enquiry", "created", enquiry] as unknown as never[]));
      throw new Error("refused");
    }),
  ).toThrow("refused");
  expect(lines()).toEqual([]);
});

test("a list mail and a custom action's mail say it too, and are queued once somebody has the role", () => {
  const both = () => {
    db.transaction((tx) =>
      app.listMail?.(...([tx, "weekly", [enquiry], "2026-12-28"] as unknown as never[])),
    );
    db.transaction((tx) =>
      app.outgoingAfter?.(...([tx, null, "remind", {}, undefined] as unknown as never[])),
    );
  };
  both();
  expect(mails()).toEqual([]);
  expect(lines()).toEqual([nobody("weekly", { model: "Enquiry" }), nobody("reminded")]);
  join();
  both();
  expect(mails().map(({ entry }) => entry)).toEqual(["weekly", "reminded"]);
  expect(lines()).toHaveLength(2);
});

test("someone alone in the role who makes the change is not mailed, and that is no line", () => {
  join();
  db.transaction((tx) =>
    app.outgoingAfter?.(...([tx, maja, "remind", {}, undefined] as unknown as never[])),
  );
  expect(mails()).toEqual([]);
  expect(lines()).toEqual([]);
});

test("tellMail to a role nobody has says that, not that it mailed", async () => {
  const tellMail = (viewer: object | null, to: string) =>
    mailing(viewer).tellMail?.(...([to, "Hello", "Words"] as unknown as never[]));
  await tellMail(null, "admin");
  expect(mails()).toEqual([]);
  expect(lines()).toEqual([nobody("tellMail")]);
  join();
  await tellMail(null, "admin");
  expect(mails()).toEqual([{ entry: "tellMail", to: maja.email }]);
  expect(lines().at(-1)).toMatchObject({ action: "mailed", details: { to: "admin" } });
});

/** The app in development, as the preview runs it, with or without a mail server. */
const preview = (
  mailConfigured: boolean,
  content: ContentIR = none,
  spec = ir,
  more: object = {},
) =>
  appOf(
    content,
    load(
      kitFile("outgoing.server.ts"),
      { ...shared, audit, timerMessage, mailConfigured: () => mailConfigured },
      true,
    ),
    spec,
    more,
  );

test.each([
  ["one language", none],
  ["two languages", { ...none, ...languages } as ContentIR],
])(
  "%s: in the preview, before anyone has signed in, a role's mail is kept as its development account's (T7337)",
  (_name, content) => {
    const told = preview(false, content);
    created(told);
    db.transaction((tx) => {
      told.listMail?.(...([tx, "weekly", [enquiry], "2026-12-28"] as unknown as never[]));
      told.outgoingAfter?.(...([tx, null, "remind", {}, undefined] as unknown as never[]));
    });
    // The visitor's own address is still mailed nothing.
    expect(mails()).toEqual(
      ["asked", "weekly", "reminded"].map((entry) => ({ entry, to: "dev-admin@example.com" })),
    );
    // Done as it is written, so no later start of the app finds it due and sends it.
    expect(raw.prepare("select id from outgoingMail where sentAt is null").all()).toEqual([]);
    expect(lines().map(({ action, details }) => [action, details.outgoing])).toEqual(
      ["asked", "weekly", "reminded"].map((entry) => ["kept in the preview", entry]),
    );
  },
);

test("in the preview the mail goes to whoever has the role, once somebody has", () => {
  join();
  created(preview(false));
  expect(mails()).toEqual([{ entry: "asked", to: maja.email }]);
  expect(raw.prepare("select id from outgoingMail where sentAt is null").all()).toHaveLength(1);
});

test("in development with a mail server no made-up address is mailed", () => {
  created(preview(true));
  expect(mails()).toEqual([]);
  expect(lines()).toEqual([nobody("asked", { model: "Enquiry", recordId: 7 })]);
});

test.each([
  ["one language", none],
  ["two languages", { ...none, ...languages } as ContentIR],
])(
  "%s: what stands for a role in the preview gets its mail alone: no push, no text, no live notice (T7337)",
  (_name, content) => {
    const spec = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Enquiries }
models: { Enquiry: { fields: { title: string! } } }
pages: { enquiries: { crud: Enquiry } }
outgoing:
  asked: { when: Enquiry created, to: [mail, push, sms], recipient: admin }
  buzzed: { when: Enquiry created, to: [push, sms], recipient: admin }
`,
    }).ir as SpecIR;
    const given: [string, string, unknown[]][] = [];
    const noticed: unknown[] = [];
    const keep =
      (channel: string) =>
      (_tx: unknown, _viewer: unknown, { entry }: { entry: string }, to: { id?: string }[]) =>
        given.push([channel, entry, to.map(({ id }) => id)]);
    const hooks = globalThis as { appOnQueued?: unknown };
    const before = hooks.appOnQueued;
    hooks.appOnQueued = (queued: unknown) => noticed.push(queued);
    try {
      const told = preview(false, content, spec, {
        queuePush: keep("push"),
        queueSms: keep("sms"),
      });
      created(told);
      expect(mails()).toEqual([{ entry: "asked", to: "dev-admin@example.com" }]);
      expect(given.flatMap(([, , ids]) => ids)).toEqual([]);
      expect(noticed).toEqual([]);
      // An entry that is no mail has no role's line in Activity either, as in a published app.
      expect(lines().map(({ action, details }) => [action, details.outgoing])).toEqual([
        ["kept in the preview", "asked"],
      ]);
      join();
      given.length = 0;
      created(told);
      expect(given).toEqual([
        ["push", "asked", [maja.id]],
        ["sms", "asked", [maja.id]],
        ["push", "buzzed", [maja.id]],
        ["sms", "buzzed", [maja.id]],
      ]);
      expect(noticed).toHaveLength(1);
    } finally {
      hooks.appOnQueued = before;
    }
  },
);

test("a value the mail cannot be worked out with refuses the record in the preview as it does once somebody has the role (T7337)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Enquiries }
models:
  Enquiry: { fields: { title: string!, lines: "Line[]", total: { type: money, formula: SUM(lines.amount) } } }
  Line: { fields: { enquiry: Enquiry!, amount: money! } }
pages: { enquiries: { crud: Enquiry } }
outgoing:
  asked: { when: Enquiry created, to: mail, recipient: admin }
`,
  }).ir as SpecIR;
  const lacking = {
    workedOut: () => {
      throw new Error("no-value:Total");
    },
  };
  const words: ContentIR = { ...none, outgoing: { asked: { text: "{title} costs {total}" } } };
  const sent = (told: typeof app) =>
    db.transaction(() =>
      told.outgoing?.(
        ...([
          { ...db, query: { enquiries: { findFirst: () => ({ sync: () => enquiry }) } } },
          null,
          "Enquiry",
          "created",
          enquiry,
        ] as unknown as never[]),
      ),
    );
  const live = appOf(words, outbox, spec, lacking);
  const tried = preview(false, words, spec, lacking);
  // Published, with nobody to mail, nothing is worked out: the record stands.
  sent(live);
  expect(() => sent(tried)).toThrow("no-value:Total");
  join();
  for (const one of [live, tried]) expect(() => sent(one)).toThrow("no-value:Total");
  expect(mails()).toEqual([]);
});
