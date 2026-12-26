// A section taken out of smithable.yml by hand, where the app keeps something for it: generate and
// every operation stop before anything is written and name its operation, which goes through.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { type OperationArgs, snake } from "@smithable/core";
import { expect, test } from "vitest";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { handEdits } from "./hand-edits.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";

const SPEC = `smithable: 0.1
app: { name: Repairs, currency: EUR }
models:
  Claim:
    trash: true
    window: true
    review: [photo]
    fields:
      number: { type: int!, sequence: true }
      title: string!
      email: email!
      price: money
      holder: User
      photo: picture
      status: new | open
      messages: Message[]
  Message:
    fields:
      claim: Claim!
      from: email
      body: text!
      direction: in | out
  Ticket:
    fields:
      title: string!
      price: money!
pages:
  claims: { crud: Claim, favorites: true, document: { show: [title] } }
  tickets: { crud: Ticket }
  team: { users: manage }
  photos: { review: all }
incoming:
  support:
    mail: true
    create: Claim
    fields: { from: email, subject: title }
    reply:
      create: Message
      fields: { from: from, body: body }
      set: { direction: in }
payments:
  claimPayment: { on: Claim, amount: price, when: { status: open } }
  ticketPayment: { on: Ticket, amount: price, when: created }
outgoing:
  claimReceived: { when: Claim created, to: mail, recipient: email }
  claimTold: { when: Claim created, to: push, recipient: staff }
  claimTexted: { when: Claim created, to: sms, recipient: staff }
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles:
  admin: all
  staff: { pages: all, create: all, write: all }
defaultRole: staff
admins: [owner@fairweather.example]
`;
const CONTENT = `smithableContent: 0.1
outgoing:
  claimReceived: { subject: "Your claim {number}", text: "Follow it here: {view}" }
`;

/** The newest migration's snapshot of an app's schema, as far as the check reads one. */
function snapshot(module: string): string {
  const tables = module.split(/^export const \w+ = sqliteTable\(/m).slice(1);
  return JSON.stringify({
    tables: Object.fromEntries(
      tables.map((text) => [
        /^\s*"([^"]+)"/.exec(text)?.[1],
        {
          columns: Object.fromEntries(
            [
              ...text
                .slice(0, text.search(/^(?: {2}\},?|\}\);)$/m))
                .matchAll(/^ {2,4}(\w+): (?:integer|text|real)\(.*$/gm),
            ].map(([line, key]) => [
              snake(key as string),
              { autoincrement: line.includes("autoIncrement: true") },
            ]),
          ),
        },
      ]),
    ),
  });
}

const write = (dir: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};

/** The mail's words, which go with it: left behind, the spec would be refused for them. */
const words = (spec: string) =>
  spec.includes("claimReceived") ? CONTENT : "smithableContent: 0.1\n";

/** A project whose newest migration is `was`'s, with this smithable.yml committed. */
function project(text: string, was = SPEC): string {
  const dir = tempDir("smithable-hand-sections-");
  write(dir, {
    "smithable.yml": was,
    "smithable.auth.yml": AUTH,
    "smithable.content.yml": words(was),
    ".gitignore": "data/\n",
  });
  const io = captureIo();
  const { ir, auth, content } = loadSpec(dir, io);
  if (!ir || !auth) throw new Error(io.stderr);
  const made = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    ...(content ? { content } : {}),
  });
  write(dir, {
    "smithable.yml": text,
    "smithable.content.yml": words(text),
    "drizzle/0000_start.sql": "",
    "drizzle/meta/_journal.json": JSON.stringify({ entries: [{ idx: 0, tag: "0000_start" }] }),
    "drizzle/meta/0000_snapshot.json": snapshot(
      made.find((f) => f.path === "src/db/schema.ts")?.content as string,
    ),
  });
  ensureRepository(dir);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "By hand"]);
  return dir;
}
const without = (...parts: (string | RegExp)[]) =>
  parts.reduce<string>((text, part) => {
    const next = text.replace(part, "");
    if (next === text) throw new Error(`${part} is not in the spec`);
    return next;
  }, SPEC);

const PAYMENTS = /payments:\n(?: {2}.*\n)+/;
/** What is taken out, the file then, the operation named, and that operation's own arguments. */
const CASES: [string, string, string, string, OperationArgs][] = [
  [
    "a trash",
    without("    trash: true\n"),
    "setTrash Claim false",
    "setTrash",
    { model: "Claim", trash: false },
  ],
  [
    "the times on show",
    without("    window: true\n"),
    "setWindow Claim false",
    "setWindow",
    { model: "Claim", window: false },
  ],
  [
    "the review of files",
    without("    review: [photo]\n"),
    "setReview <model> none",
    "setReview",
    { model: "Claim", fields: [] },
  ],
  [
    "what people save",
    without(", favorites: true"),
    "setFavorites <page> off",
    "setFavorites",
    { page: "claims", mode: "off" },
  ],
  [
    "the creator as owner",
    SPEC.replace("    trash: true\n", "    trash: true\n    ownedBy: holder\n"),
    "setOwner Claim holder",
    "setOwner",
    { model: "Claim", field: "holder" },
  ],
  [
    "a number counting up",
    SPEC.replace("{ type: int!, sequence: true }", "int!"),
    "setFieldRules <model> <field> --sequence false",
    "setFieldRules",
    { model: "Claim", field: "number", sequence: false },
  ],
  [
    "a reply by mail",
    without(/ {4}reply:\n(?: {6}.*\n)+/),
    "setIncomingReply <name> --none",
    "setIncomingReply",
    { name: "support", none: true },
  ],
  [
    "the mails with links",
    without(/ {2}claimReceived:.*\n/),
    "removeOutgoing <name>",
    "removeOutgoing",
    { outgoing: "claimReceived" },
  ],
  [
    "push",
    without(/ {2}claimTold:.*\n/),
    "removeOutgoing <name>",
    "removeOutgoing",
    { outgoing: "claimTold" },
  ],
  [
    "text messages",
    without(/ {2}claimTexted:.*\n/),
    "removeOutgoing <name>",
    "removeOutgoing",
    { outgoing: "claimTexted" },
  ],
  [
    "one payment, paid as it is made",
    without(/ {2}ticketPayment:.*\n/),
    "removePayment <name>",
    "removePayment",
    { name: "ticketPayment" },
  ],
];

const BY_HAND: [string, string, string][] = [
  ...CASES.map(([what, text, op]): [string, string, string] => [what, text, op]),
  ["every payment", without(PAYMENTS), "removePayment <name>"],
];
test.each(BY_HAND)(
  "%s taken out by hand: generate and the next operation name the operation and write nothing",
  async (_, text, op) => {
    const dir = project(text);
    const said = captureIo();
    expect(await generate(dir, said, { tools: true, force: true })).toBe(1);
    expect(said.stderr).toContain(`Use "smithable op ${op}"`);
    expect(said.stderr.match(/no longer in the file/g)).toHaveLength(1);
    const next = captureIo();
    const args = { model: "Ticket", field: "note", type: "string" };
    expect(await runOperation(dir, next, "addField", args, { yes: true })).toBe(1);
    expect(next.stderr).toContain(`Use "smithable op ${op}"`);
    expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  },
);

test.each(CASES)("%s taken out by its operation goes through", async (...[, , , name, args]) => {
  const dir = project(SPEC);
  const io = captureIo();
  // On to the writing, where this test stops it.
  let asked = 0;
  const flags = { yes: true, projectCheck: () => ++asked < 2 };
  expect(await runOperation(dir, io, name, args, flags)).toBe(1);
  expect(io.stderr).toContain("before this request could write");
});

test("what is all there, and the app's own names, are no section's", () => {
  const same = (text: string) => {
    const dir = project(text, text);
    const { ir } = loadSpec(dir, captureIo());
    return ir ? handEdits(dir, ir) : "not read";
  };
  expect(same(SPEC)).toBeUndefined();
  // A payment asked for later holds no record back, and the payments made stay without it.
  const later = project(without(/ {2}claimPayment:.*\n/));
  const { ir } = loadSpec(later, captureIo());
  expect(ir && handEdits(later, ir)).toBeUndefined();
  const named = `smithable: 0.1
app: { name: Books }
models:
  Payment:
    fields: { title: string!, deletedAt: datetime, windowFrom: datetime }
  Sequence:
    fields: { title: string! }
pages:
  payments: { crud: Payment }
  sequences: { crud: Sequence }
`;
  expect(same(named)).toBeUndefined();
});
