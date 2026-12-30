import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";
import { emptyValue } from "./migrations.js";
import { momentCode, momentImports, momentText } from "./moments.js";

// The kit is type-checked in the generated app, not here.
const kit: string = "../templates/src/kit/format.ts";
const zoned: string = "../templates/src/kit/zoned.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each([
  ["2026-09-01T09:30", "Europe/Mariehamn", "2026-09-01T09:30:00+03:00"],
  ["2026-01-15T09:30", "Europe/Mariehamn", "2026-01-15T09:30:00+02:00"],
  ["2026-09-01T09:30", "America/St_Johns", "2026-09-01T09:30:00-02:30"],
  ["2026-09-01T09:30:15", "Asia/Kolkata", "2026-09-01T09:30:15+05:30"],
  // The hour the autumn night has twice is its first; one the spring skips keeps the offset before.
  ["2026-10-25T03:30", "Europe/Mariehamn", "2026-10-25T03:30:00+03:00"],
  ["2026-03-29T03:30", "Europe/Mariehamn", "2026-03-29T03:30:00+02:00"],
  ["2026-09-01", "America/Los_Angeles", "2026-09-01T00:00:00-07:00"],
  ["2026-09-01T09:30", undefined, "2026-09-01T09:30:00Z"],
  ["2026-09-01T09:30Z", "Europe/Mariehamn", "2026-09-01T09:30Z"],
  ["2026-09-01T09:30+05:00", "Europe/Mariehamn", "2026-09-01T09:30+05:00"],
  // What is no date and time is the reader's to refuse, not this one's.
  ["soon", "Europe/Mariehamn", "soon"],
  ["2026-13-01T09:30", "Europe/Mariehamn", "2026-13-01T09:30"],
])("%s in %s is %s", (value, zone, moment) => {
  expect(momentText(value, zone)).toBe(moment);
});

test("in the app's files it is the wall time as written, which the app reads as the same moment", async () => {
  const { instantOf } = await import(zoned);
  const read = (code: string, timeZone?: string): Date =>
    new Function("instantOf", "app", `return ${code};`)(instantOf, { timeZone });
  const zone = "Europe/Mariehamn";
  expect(momentCode("2026-09-01T09:30", zone)).toBe('instantOf("2026-09-01T09:30", app.timeZone)');
  for (const [value, moment] of [
    // Each side of the change to summer time and back, and the hours it skips and has twice.
    ["2026-03-28T09:30", "2026-03-28T07:30:00.000Z"],
    ["2026-03-29T03:30", "2026-03-29T01:30:00.000Z"],
    ["2026-03-29T09:30", "2026-03-29T06:30:00.000Z"],
    ["2026-10-24T09:30", "2026-10-24T06:30:00.000Z"],
    ["2026-10-25T03:30", "2026-10-25T00:30:00.000Z"],
    ["2026-10-25T09:30", "2026-10-25T07:30:00.000Z"],
    ["2026-09-01", "2026-08-31T21:00:00.000Z"],
    ["2026-09-01 09:30:15", "2026-09-01T06:30:15.000Z"],
    ["2026-09-01T09:30Z", "2026-09-01T09:30:00.000Z"],
    ["2026-09-01T09:30+05:00", "2026-09-01T04:30:00.000Z"],
  ] as const) {
    expect(read(momentCode(value, zone), zone).toISOString(), value).toBe(moment);
    // As a migration writes it.
    expect(Date.parse(momentText(value, zone)), value).toBe(Date.parse(moment));
  }
  expect(read(momentCode("2026-09-01T09:30")).toISOString()).toBe("2026-09-01T09:30:00.000Z");
});

test("a file imports what its times need, and nothing for a text that looks like one", () => {
  expect(momentImports(`x: ${momentCode("2026-09-01T09:30", "Europe/Mariehamn")}`)).toContain(
    'import { instantOf } from "#/kit/zoned";',
  );
  expect(momentImports(`x: ${momentCode("2026-09-01T09:30")}`)).toBe("");
  expect(momentImports(`x: ${JSON.stringify('instantOf("2026-09-01T09:30")')}`)).toBe("");
});

/** An app with a date and time in each place the spec takes one, and all its files as one text. */
function app(zone: string | undefined, at = "2027-05-04T09:30") {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop, currency: EUR${zone ? `, timezone: ${zone}` : ""} }
models:
  Order:
    fields: { name: string!, total: money!, startsAt: "datetime! = ${at}", dueAt: datetime }
pages:
  orders: { crud: Order }
actions:
  plan: { on: Order, set: { dueAt: "${at}" } }
  tidy:
    custom: true
    intent: Tidy the orders.
    input: { from: datetime! }
    examples:
      - now: ${at}
        given: { Order: [{ id: 1, name: One, total: 5, startsAt: "${at}" }] }
        input: { from: "${at}" }
        after: { Order: [{ id: 1, startsAt: "${at}" }] }
incoming:
  orderSent: { create: Order, set: { name: "{name}", total: 5, dueAt: "${at}" }, id: "{id}" }
payments:
  orderPayment: { on: Order, amount: total, when: created, paid: { set: { dueAt: "${at}" } } }
`,
  });
  const { auth } = ir
    ? validateAuth(
        {
          path: "smithable.auth.yml",
          text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
        },
        ir,
      )
    : {};
  if (!ir || !auth) throw new Error(JSON.stringify(diagnostics));
  const files = generateApp(ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: auth as AuthIR,
    content: emptyContent(),
  });
  return { ir: ir as SpecIR, files };
}

const written = (files: ReturnType<typeof app>["files"], day: string) =>
  files.flatMap((f) =>
    typeof f.content === "string"
      ? [...f.content.matchAll(new RegExp(`"(${day}[^"]*)"`, "g"))].map((m) => `${f.path} ${m[1]}`)
      : [],
  );

test("every date and time of the spec is written as its wall time and the app's zone, in every file", () => {
  const { files } = app("Europe/Mariehamn");
  const found = written(files, "2027-05-04");
  // None says how far it is from UTC.
  expect(found.filter((f) => !f.endsWith(" 2027-05-04T09:30"))).toEqual([]);
  for (const { path, content } of files) {
    if (typeof content !== "string") continue;
    const times = content.split('"2027-05-04T09:30"').length;
    const read = content.split('instantOf("2027-05-04T09:30", app.timeZone)').length;
    expect(read, path).toBe(times);
    // What reads it is imported, once.
    if (times === 1) continue;
    for (const name of ["app", "instantOf"])
      expect(
        content.match(new RegExp(`^import \\{[^}]*\\b${name}\\b[^}]*\\} from`, "gm")),
        `${name} in ${path}`,
      ).toHaveLength(1);
  }
  // The default, the action, the call, the payment, the example and the form.
  for (const place of [
    "db/schema",
    "actions/tidy.test",
    "incoming",
    "payments",
    "generated/order.ts",
  ])
    expect(
      found.some((f) => f.includes(place)),
      `${place} in ${found.join("\n")}`,
    ).toBe(true);
});

test("a value that names its zone stays that moment, and an app without a zone reads UTC", () => {
  const own = written(app("Europe/Mariehamn", "2027-05-04T09:30Z").files, "2027-05-04");
  expect(own.length).toBeGreaterThan(0);
  expect(own.filter((f) => !f.endsWith(" 2027-05-04T09:30Z"))).toEqual([]);
  const none = written(app(undefined).files, "2027-05-04");
  expect(none.length).toBeGreaterThan(0);
  expect(none.filter((f) => !f.endsWith(" 2027-05-04T09:30:00Z"))).toEqual([]);
});

test("the same files and the same time in the form, whatever zone the machine is in", async () => {
  const { toInput } = (await import(kit)) as {
    toInput(field: { name: string; kind: string }, value: unknown, timeZone?: string): string;
  };
  const seen = ["UTC", "Europe/Mariehamn", "America/Los_Angeles"].map((machine) => {
    vi.stubEnv("TZ", machine);
    const { ir, files } = app("Europe/Mariehamn");
    const field = ir.models[0]?.fields.find((f) => f.name === "startsAt");
    if (!field) throw new Error("no startsAt");
    const value = momentText(String(field.default), ir.app.timezone);
    return {
      files: JSON.stringify(files),
      form: toInput({ name: "startsAt", kind: "datetime" }, value, ir.app.timezone),
      // What the records without one get when the column comes back.
      filled: emptyValue(field, ir.app.timezone),
    };
  });
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[2]).toEqual(seen[0]);
  expect(seen[0]?.form).toBe("2027-05-04T09:30");
  expect(seen[0]?.filled).toBe(String(Date.parse("2027-05-04T06:30:00Z")));
});

test("the same files whatever the machine's zone tables say", () => {
  const here = JSON.stringify(app("Europe/Mariehamn").files);
  // Another Node's tables: every zone an hour further ahead.
  const parts = Intl.DateTimeFormat.prototype.formatToParts;
  const other = vi
    .spyOn(Intl.DateTimeFormat.prototype, "formatToParts")
    .mockImplementation(function (this: Intl.DateTimeFormat, at) {
      return parts.call(this, Number(at) + 3_600_000);
    });
  expect(momentText("2027-05-04T09:30", "Europe/Mariehamn")).toBe("2027-05-04T09:30:00+04:00");
  expect(other).toHaveBeenCalled();
  expect(JSON.stringify(app("Europe/Mariehamn").files)).toBe(here);
});
