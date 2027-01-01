import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

// How the kit writes dates, times, numbers and money (docs/design/formats.md, A 230), as the
// generated apps get it (paths the build does not follow).
type When = {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
};
type Formats = {
  date: "day-month" | "month-day";
  week: "monday" | "sunday";
  numbers: "point" | "comma";
};
const formatsPath: string = "../templates/src/kit/formats.ts";
const formatPath: string = "../templates/src/kit/format.ts";
const timePath: string = "../templates/src/kit/time-text.ts";
const wordsPath: string = "../templates/src/kit/words.ts";
const numberDisplayPath: string = "../templates/src/kit/number-display.ts";
const { FORMATS } = (await import(formatsPath)) as { FORMATS: Formats };
const kit = (await import(formatPath)) as {
  numberText(n: number, digits?: { min?: number; max?: number }): string;
  percentText(n: number): string;
  moneyText(cents: number, currency?: string, compact?: boolean): string;
  readNumber(text: string): number;
  inputNumber(n: number, digits?: number): string;
  compactText(n: number): string;
  formatValue(
    field: { kind: "int" | "decimal"; numberFormat?: "plain" | "percent" | number },
    value: unknown,
    app: object,
  ): string;
};
const { numberLocaleOf, numberLocaleFrom } = (await import(numberDisplayPath)) as {
  numberLocaleOf(header: string): string;
  numberLocaleFrom(source: () => string | undefined): void;
};
const time = (await import(timePath)) as {
  whenOf(text: string): When;
  orderTime(instant: string, asOf: string, zone: string): string;
  dateText(
    when: When,
    shown?: {
      weekday?: "short" | "long";
      month?: "short" | "long";
      year?: boolean;
      time?: boolean;
    },
  ): string;
  clockFrom(source: () => "12h" | "24h"): void;
};
const { languageFrom } = (await import(wordsPath)) as { languageFrom(s: () => string): void };

const NBSP = " ";
const MINUS = "−";

afterEach(() => {
  Object.assign(FORMATS, { date: "day-month", week: "monday", numbers: "point" });
  time.clockFrom(() => "24h");
  languageFrom(() => "en");
  numberLocaleFrom(() => undefined);
});

test("opt-in field formats use the reader's region with an English fallback", () => {
  const show = (value: number | null, numberFormat?: "plain" | "percent" | number) =>
    kit.formatValue(
      { kind: "decimal", ...(numberFormat !== undefined ? { numberFormat } : {}) },
      value,
      {},
    );
  const locale = numberLocaleOf("en;q=1, sv-SE;q=0.6, de-DE;q=0.9, en-US;q=0");
  expect(locale).toBe("de-DE");
  numberLocaleFrom(() => locale);
  expect(show(2026, "plain")).toBe("2026");
  expect(show(25, "percent")).toBe(`25${NBSP}%`);
  expect(show(-1234.5, "percent")).toBe(`-1.234,5${NBSP}%`);
  expect(show(1234.5, 2)).toBe("1.234,50");
  expect(show(0, 0)).toBe("0");
  expect(show(null, 2)).toBe("—");
  expect(show(1234.5)).toBe("1,234.5");
  const unknown = numberLocaleOf("sv, zz-ZZ;q=0.8, *;q=0.5");
  expect(unknown).toBe("en-US");
  numberLocaleFrom(() => unknown);
  expect(show(1234.5, 2)).toBe("1,234.50");
});

test("generated views carry numeric display metadata and hydrate with the server's locale", () => {
  const generate = (fields: string) => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Books }\nmodels:\n  Book: { fields: { ${fields} } }\npages:\n  books: { crud: Book }\n`,
    });
    expect(diagnostics).toEqual([]);
    if (!ir) throw new Error("Expected a valid spec");
    const { auth } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
      },
      ir,
    );
    if (!auth) throw new Error("Expected valid access rules");
    const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
    return (path: string) => files.find((f) => f.path === path)?.content;
  };
  const old = generate("title: string!, year: int, rate: decimal");
  const formatted = generate(
    "title: string!, year: { type: int, numberFormat: plain }, rate: { type: decimal, numberFormat: 0 }",
  );
  expect(formatted("src/generated/book.ts")).toMatch(/numberFormat:\s*"plain"/);
  expect(formatted("src/generated/book.ts")).toMatch(/numberFormat:\s*0/);
  expect(formatted("src/routes/__root.tsx")).toContain("requestNumberLocale(getRequestHeaders())");
  expect(formatted("src/routes/__root.tsx")).toContain("data-number-locale={numberLocale()}");
  expect(formatted("src/routes/__root.tsx")).toContain(
    "document.documentElement.dataset.numberLocale",
  );
  expect(old("src/routes/__root.tsx")).not.toContain("numberLocale");
  expect(formatted("src/db/schema.ts")).toBe(old("src/db/schema.ts"));
});

test("numbers by the app's convention, the same on the server and in every browser", () => {
  expect(kit.numberText(1234.56)).toBe("1,234.56");
  expect(kit.numberText(-9.9)).toBe(`${MINUS}9.9`);
  expect(kit.numberText(-0.0001)).toBe("0");
  expect(kit.percentText(12.5)).toBe("12.5%");
  FORMATS.numbers = "comma";
  expect(kit.numberText(1234567.5)).toBe(`1${NBSP}234${NBSP}567,5`);
  expect(kit.percentText(12.5)).toBe(`12,5${NBSP}%`);
});

test("money: the symbol before with a point, after with a comma, in the page's words", () => {
  expect(kit.moneyText(990, "EUR")).toBe("€9.90");
  expect(kit.moneyText(-990, "EUR")).toBe(`${MINUS}€9.90`);
  expect(kit.moneyText(990, "SEK")).toBe(`SEK${NBSP}9.90`);
  expect(kit.moneyText(120_000, "JPY")).toBe("¥1,200");
  FORMATS.numbers = "comma";
  expect(kit.moneyText(990, "EUR")).toBe(`9,90${NBSP}€`);
  languageFrom(() => "sv");
  expect(kit.moneyText(10_000, "SEK")).toBe(`100,00${NBSP}kr`);
});

test("a typed number: the app's grouping ignored, the other mark only where it is no grouping", () => {
  expect(kit.readNumber("1,5")).toBe(1.5);
  expect(kit.readNumber("1,234")).toBe(1234);
  expect(kit.readNumber("1,234.56")).toBe(1234.56);
  expect(kit.readNumber("abc")).toBeNaN();
  FORMATS.numbers = "comma";
  expect(kit.readNumber(`1${NBSP}234,56`)).toBe(1234.56);
  expect(kit.readNumber("1 234,56")).toBe(1234.56);
  expect(kit.readNumber("1.5")).toBe(1.5);
  expect(kit.readNumber("1.234")).toBe(1234);
  expect(kit.readNumber("-2,5")).toBe(-2.5);
  expect(kit.inputNumber(9.9, 2)).toBe("9,90");
});

test("dates with the month's name in the app's order; times by the app's clock", () => {
  const when = time.whenOf("2026-11-05T14:30");
  expect(when.weekday).toBe(3);
  expect(time.dateText(when, { weekday: "short", year: true })).toBe("Thu 5 Nov 2026");
  expect(time.dateText(when, { time: true })).toBe("5 Nov, 14:30");
  FORMATS.date = "month-day";
  expect(time.dateText(when, { weekday: "short", year: true })).toBe("Thu, Nov 5, 2026");
  time.clockFrom(() => "12h");
  expect(time.dateText(when, { month: "long", time: true })).toBe(`November 5, 2:30${NBSP}PM`);
});

test("no template formats by an implicit locale (formats.md §4)", () => {
  const implicit =
    /Intl\.DateTimeFormat\(\s*(undefined|\))|Intl\.NumberFormat\(\s*(undefined|\)|\{)|Intl\.RelativeTimeFormat|\.toLocale(Date|Time)?String\(/;
  const found = Object.entries(TEMPLATES)
    .filter(([path, text]) => /\.tsx?$/.test(path) && implicit.test(text))
    .map(([path]) => path);
  expect(found).toEqual([]);
});

test("rounding is decimal, a chart's short number steps up a scale, typed text no number is refused", () => {
  expect(kit.numberText(2.55, { max: 1 })).toBe("2.6");
  expect(kit.numberText(1.005, { max: 2 })).toBe("1.01");
  expect(kit.compactText(999_950)).toBe("1M");
  expect(kit.compactText(12_345)).toBe("12.3K");
  expect(kit.readNumber("1,2,3")).toBeNaN();
  expect(kit.readNumber("1.2.3")).toBeNaN();
  expect(kit.readNumber("1.")).toBe(1);
  expect(kit.inputNumber(0.0000001)).toBe("0.0000001");
  FORMATS.numbers = "comma";
  expect(kit.readNumber("1.2.3")).toBeNaN();
});

test("the generator writes the app's own formats into the kit, the numbers from its language", () => {
  const formats = (app: string, language = "en") => {
    const ir = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Notes${app} }\nmodels:\n  Note: { fields: { text: string! } }\npages:\n  notes: { crud: Note }\n`,
    }).ir as SpecIR;
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
      },
      ir,
    ).auth as AuthIR;
    const content = { ...emptyContent(), language } as ReturnType<typeof emptyContent>;
    return generateApp(ir, { smithableVersion: "0.0.0", auth, content }).find(
      (f) => f.path === "src/kit/formats.ts",
    )?.content;
  };
  expect(formats("")).toContain('= { date: "day-month", week: "monday", numbers: "point" };');
  expect(formats(", date: month-day, week: sunday")).toContain(
    '= { date: "month-day", week: "sunday", numbers: "point" };',
  );
  expect(formats("", "sv")).toContain('numbers: "comma" };');
});

test("reopening times use local calendar days across midnight and a clock change", async () => {
  const opening = (at: string) => time.orderTime(at, "2027-03-27T22:30Z", "Europe/Mariehamn");
  expect(opening("2027-03-28T08:52Z")).toBe("today at 11:52");
  expect(opening("2027-03-28T21:15Z")).toBe("tomorrow at 00:15");
  expect(opening("2027-03-30T08:00Z")).toBe("Tuesday 30 Mar, 11:00");
  time.clockFrom(() => "12h");
  expect(opening("2027-03-29T08:00Z")).toBe(`tomorrow at 11:00${NBSP}AM`);
  const swedishPath: string = "../templates/src/kit/words/sv.ts";
  const { w } = await import(swedishPath);
  expect(w.orderReopens(w.orderTomorrow("11:00"))).toBe("Vi öppnar igen i morgon kl. 11:00.");
});
