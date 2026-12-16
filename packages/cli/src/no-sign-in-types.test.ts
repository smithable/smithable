// An app without sign-in type-checks (T3691): no record has an owner there, so the generated code
// may not name a row it does not read, write an owner column, or import a file only sign-in brings.
// The real compiler reads the app's own files; its packages are not installed, so what is theirs is left out.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

const TSC = resolve(import.meta.dirname, "../../../node_modules/.bin/tsc");

/** A name declared and not read, a key written twice, or one of the app's own modules missing. */
const OWN = /error TS(6133|6192|6196|6198|1117):|Cannot find module '(#|\.)/;

const minimal = `smithable: 0.1
app: { name: Timing Shop }
models:
  Item: { fields: { name: string! } }
pages:
  items: { crud: Item }
`;

const full = `smithable: 0.1
app: { name: Counter }
models:
  Customer: { trash: true, fields: { name: string!, note: text, orders: "Order[]" } }
  Order:
    trash: true
    fields:
      title: string!
      state: open | closed
      day: date
      number: { type: int!, sequence: true }
      customer: Customer!
      lines: Line[]
  Line: { trash: true, fields: { what: string!, order: Order } }
  Plain: { fields: { name: string!, photo: picture } }
actions:
  mergeCustomers: { merge: Customer, fields: { note: append } }
  combineCustomers: { merge: Customer, into: new, fields: { note: append } }
  splitOrder: { split: Order, move: lines, copy: [title, customer] }
  sendOrder: { on: Order, confirm: true, set: { state: closed } }
  duplicate: { on: Order, copy: {}, with: [lines] }
  closeOrder:
    on: Order
    when: { state: open }
    set: { state: closed }
    add:
      Line: { what: closed }
pages:
  customers: { crud: Customer }
  orders: { crud: Order, filters: [day, state, customer] }
  lines: { crud: Line }
  plains: { crud: Plain }
`;

function generated(text: string, pages: string, models: string) {
  const spec = validateSpec({ path: "smithable.yml", text });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = spec.ir as SpecIR;
  const open = `public: { pages: [${pages}], read: [${models}], create: [${models}] }`;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: `smithableAuth: 0.1\nsignIn: none\n${open}\n` },
    ir,
  ).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
}

test.each([
  ["one model", minimal, "items", "Item"],
  [
    "trash, references and every kind of action",
    full,
    "customers, orders, lines, plains",
    "Customer, Order, Line, Plain",
  ],
])("%s", { timeout: 120_000 }, (_, text, pages, models) => {
  const files = generated(text, pages, models);
  // The compiler cannot see an unknown column without the database's types.
  for (const f of files.filter((f) => f.path.startsWith("src/generated/")))
    expect(f.content, f.path).not.toContain("ownerId");
  const dir = mkdtempSync(join(tmpdir(), "smithable-no-sign-in-"));
  try {
    for (const f of files) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true });
      writeFileSync(join(dir, f.path), f.content);
    }
    const { stdout, error } = spawnSync(TSC, ["--noEmit", "--pretty", "false", "-p", dir], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(error).toBeUndefined();
    // It did read the app: without its packages there is always something of theirs to report.
    expect(stdout).toContain("error TS");
    expect(stdout.split("\n").filter((line) => OWN.test(line))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
