// The names core writes for a file's references (recordNames) are those the app writes with its
// kit: every kind a part can be, in each language, by each format.
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import {
  type AuthIR,
  type ContentIR,
  LANGUAGES,
  recordNames,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// The kit's words in the language a case is in: an app has its own beside English.
const words = vi.hoisted(() => ({ language: "en", all: {} as Record<string, object> }));
vi.mock("../templates/src/kit/words.ts", () => ({
  language: () => words.language,
  w: new Proxy({}, { get: (_, key) => Reflect.get(words.all[words.language] ?? {}, key) }),
}));

// The kit as the generated apps get it: template files, outside this package's build.
const kitPath = (file: string): string => `../templates/src/kit/${file}.ts`;
const { FORMATS } = (await import(kitPath("formats"))) as { FORMATS: object };
const format = (await import(kitPath("format"))) as Record<string, unknown>;
const time = (await import(kitPath("time-text"))) as {
  clockFrom(source: () => "12h" | "24h"): void;
};
for (const language of LANGUAGES)
  words.all[language] = ((await import(kitPath(`words/${language}`))) as { w: object }).w;

afterEach(() => {
  Object.assign(FORMATS, { date: "day-month", week: "monday", numbers: "point" });
  time.clockFrom(() => "24h");
  words.language = "en";
});

const auth = validateAuth({
  path: "smithable.auth.yml",
  text: "smithableAuth: 0.1\nsignIn: none\n",
}).auth as AuthIR;

const cases = LANGUAGES.flatMap((language) => [
  { language, app: "" },
  { language, app: ", clock: 12h, date: month-day, numbers: comma, currency: USD" },
  { language, app: ", numbers: point, currency: SEK" },
]);

test.each(cases)(
  "a name's parts are written as the app writes them ($language $app)",
  ({ language, app }) => {
    const ir = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Hall, timezone: Europe/Helsinki${app} }
models:
  Venue: { trash: true, fields: { name: string!, seats: int } }
  Visit:
    namedBy: [venue, venue.seats, startsAt, day, size, share, price, kind, note]
    fields: { venue: Venue, startsAt: datetime, day: date, size: int, share: decimal, price: money, kind: walkIn | booked, note: text }
`,
    }).ir as SpecIR;
    const content = validateContent(
      {
        path: "smithable.content.yml",
        text: `smithableContent: 0.1\nlanguage: ${language}\nmodels:\n  Visit:\n    label: Session\n    fields:\n      kind: { values: { booked: By phone } }\n`,
      },
      ir,
    ).content as ContentIR;
    const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
    const code = (path: string) => files.find((f) => f.path === path)?.content ?? "";
    // The app's own function, with the kit it imports set as this app sets it.
    const chosen = /FORMATS[^=]*= (\{ date: [^}]*\});/.exec(code("src/kit/formats.ts"))?.[1];
    Object.assign(FORMATS, new Function(`return ${chosen}`)());
    time.clockFrom(() => ir.app.clock ?? "24h");
    words.language = language;
    const source = /export (function visitName[\s\S]*?^\})/m.exec(
      code("src/generated/visit.name.ts"),
    )?.[1];
    const choices = [
      { value: "walkIn", label: "Walk in" },
      { value: "booked", label: "By phone" },
    ];
    const using = {
      ...format,
      app: { timeZone: ir.app.timezone, currency: ir.app.currency },
      visitUi: { fields: [{ name: "kind", choices }] },
    };
    const appName = new Function(
      ...Object.keys(using),
      `${stripTypeScriptTypes(source ?? "")}\nreturn visitName;`,
    )(...Object.values(using)) as (row: object) => string;

    const venues = new Map([
      [1, { name: "# Main hall\nupstairs", seats: 1200 }],
      [2, { name: "Annex ".repeat(20), seats: null }],
    ]);
    const at = (iso: string) => Date.parse(iso);
    const visits = new Map<number, Record<string, unknown>>([
      [
        1,
        {
          venue: 1,
          startsAt: at("2026-10-19T05:00:00Z"),
          day: "2026-01-04",
          size: 1234567,
          share: 2.55,
          price: -123456,
          kind: "walkIn",
          note: "- first\nsecond",
        },
      ],
      [
        2,
        {
          venue: 2,
          startsAt: at("2026-03-01T22:30:00Z"),
          day: "2026-05-31",
          size: -3,
          share: 0.12345,
          price: 990,
          kind: "booked",
          note: null,
        },
      ],
      // A venue that is not there, and nothing else either.
      [3, { venue: 9 }],
      [4, { startsAt: at("2026-12-24T10:05:00Z"), size: 0, price: 0 }],
    ]);
    const names = recordNames(ir, content, (model) => (model === "Venue" ? venues : visits));
    const visit = ir.models.find((m) => m.name === "Visit");
    if (!visit) throw new Error("no model");
    const written = names.named(visit).map((n) => n.name);
    expect(written).toEqual(
      [...visits].map(([id, row]) =>
        appName({
          ...row,
          id,
          startsAt: row.startsAt === undefined ? null : new Date(row.startsAt as number),
          venue: venues.get(row.venue as number) ?? null,
        }),
      ),
    );
    expect(written[2]).toBe("Session #3");
  },
);
