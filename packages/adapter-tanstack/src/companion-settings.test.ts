import {
  CONTENT_SCHEMA,
  DOCUMENT_TEXTS,
  type JsonSchema,
  patternInfo,
  SECTION_KINDS,
  SECTION_LOOKS,
  sectionImages,
  UX_SCHEMA,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import { type GenerateOptions, generateApp, privacyReviews } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

// Each setting of smithable.ux.yml and each text of smithable.content.yml alone, on one small app:
// what it changes in the generated code. One the schema has and no case tries fails a test.

const SPEC = `smithable: 0.1
app: { name: Mini, description: One of each. }
models:
  Maker:
    window: true
    fields:
      name: string!
      town: string
      trade: wood | iron
      portrait: picture
      items: Item[]
  Item:
    fields:
      title: string!
      intro: text
      photos: pictures
      cover: picture
      maker: Maker
      kind: small | large
      price: money
      total: { type: money, formula: price * 2 }
      seats: { type: int, min: 0, max: 20 }
      left: int
      startsAt: { type: datetime, locked: { status: [done] } }
      endsAt: datetime
      status: { type: open | done, default: open }
      parts: Part[]
      notes: Note[]
      steps: Step[]
      places: Place[]
  Part:
    fields: { item: Item!, name: string!, cost: money }
  Note:
    fields: { item: Item!, body: text!, from: string }
  Step:
    fields: { item: Item!, body: text!, hint: text, place: int, photo: picture, drawing: picture }
  Place:
    fields: { item: Item! unique }
    capacity: { per: item, max: item.seats }
  Company:
    fields: { firm: string! }
  Person:
    fields: { nick: string!, town: string }
  Message:
    fields: { name: string!, email: email!, message: text! }
actions:
  finish: { on: Item, when: { status: open }, set: { status: done } }
  reopen: { on: Item, when: { status: done }, set: { status: open }, confirm: true }
  join: { merge: Maker }
  divide: { split: Item, move: parts }
  tidy: { custom: true, input: { note: string }, intent: Tidy up. }
  tidyItems: { custom: true, input: { items: 'Item[]' }, intent: Tidy these. }
outgoing:
  tidied: { when: tidy, to: mail, recipient: admin }
  made: { when: Item created, to: mail, recipient: admin }
  told: { when: finish, to: push, recipient: admin }
pages:
  home:
    route: /
    landing:
      hero: { button: items, secondButton: makers, shortcuts: [items, makers, about] }
      records: { records: Item, search: true, filters: [kind], where: { status: open }, limit: 4 }
      mediaText:
        mediaText:
        button: items
      features:
      testimonials:
      pricing:
      faq:
      gallery:
      callToAction: { button: items }
      text: { text: }
      calculator:
        calculator:
          fields:
            count: { type: int, min: 0, default: 2 }
            total: { type: int, formula: count * 3 }
          examples: [{ input: { count: 2 }, expected: { total: 6 } }]
      chart: { chart: { count: Item, by: kind, view: donut } }
      own: { custom: Planner }
      contact: { form: Message }
      footer:
  about: { landing: { hero: { secondButton: makers }, makers: { records: Maker }, parts: { records: Part } } }
  items:
    crud: Item
    search: [title]
    filters: [kind, status, maker, maker.trade]
    sortable: [price, startsAt]
    actions: [finish, reopen, divide, tidyItems]
    document:
      from: [firm]
      to: { ref: maker, show: [name, town] }
      show: [title, kind, total]
      lines: { list: parts, show: [name, cost] }
      totals: [price]
      note: intro
  makers: { crud: Maker, actions: [join], contact: { keep: Message } }
  parts: { crud: Part, actions: [tidy] }
  messages: { crud: Message }
  places: { crud: Place, contact: owner }
  welcome: { onboarding: { model: Person, steps: { start: [nick] } } }
  company: { settings: Company }
  team: { users: manage }
  privacy: { route: /privacy, legal: privacy }
  overview: { dashboard: { recent: { list: Item, limit: 5 }, news: { activity: changes } } }
  plan: { calendar: { model: Item, starts: startsAt }, filters: [kind, maker] }
  sum:
    calculator:
      fields:
        count: { type: int, min: 0, default: 2 }
        total: { type: int, formula: count * 3 }
      examples: [{ input: { count: 2 }, expected: { total: 6 } }]
navigation:
  things: [items, makers, about, parts, places, plan, sum]
  office: [overview, messages, company, team, home]
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: shared
roles:
  admin: all
  visitor: { pages: [home, items, makers], read: [Item, Maker, Part, Note, Step] }
assistant: { for: signed-in }
public:
  pages: [home, items, makers, privacy]
  read: [Item, Maker, Part, Note, Step]
  create: [Message]
`;
type Look = Record<string, unknown>;
const image = { src: "images/a.webp", alt: "A bench", kind: "photograph" };
const CONTENT: Look = {
  smithableContent: 0.1,
  language: "en",
  logo: { src: "images/logo.webp", alt: "M" },
  pages: {
    home: {
      hero: {
        title: "Hello",
        subtitle: "A line.",
        button: "See",
        image,
        tiles: { items: { label: "Things" } },
      },
      records: { title: "Newest" },
      mediaText: { title: "Ours", text: "Some words.", image, items: [{ image }, { image }] },
      features: {
        title: "Why",
        items: [
          { title: "One", text: "First." },
          { title: "Two", text: "Second." },
        ],
      },
      testimonials: {
        title: "Said",
        items: [
          { quote: "Good.", name: "Ann" },
          { quote: "Fine.", name: "Bo" },
        ],
      },
      pricing: {
        title: "Prices",
        items: [
          { name: "Free", price: "€0" },
          { name: "Pro", price: "€9" },
        ],
      },
      faq: {
        title: "Asked",
        items: [
          { question: "Why?", answer: "So." },
          { question: "How?", answer: "Thus." },
        ],
      },
      gallery: { title: "Seen", items: [{ caption: "A bench", image }] },
      callToAction: { title: "Come", button: "See" },
      text: { title: "Note", text: "More words." },
      calculator: { title: "Count" },
      contact: { title: "Write", address: "Torggatan 1, 22100 Mariehamn", hours: "Mon 9-17" },
      footer: { text: "Mini", items: [{ label: "Things", link: "/items" }] },
    },
    privacy: { operator: { name: "Mini Ab" } },
  },
};

/** The values tried of a setting, or every one the schema lists. */
type Values = unknown[] | typeof EACH;
const EACH = "each";
const HOME = "pages/home/sections";
const RECORD = "pages/items/record";
const STAGE = { [`${HOME}/hero/layout`]: "stage", [`${HOME}/hero/stage`]: "items" };
const GROUPED = {
  "pages/items/form/sections": [{ name: "what", fields: ["title", "kind"] }],
};
const CAPACITY = {
  "pages/plan/calendar/capacity/left": "left",
  "pages/plan/calendar/capacity/of": "seats",
};
/** A setting's path, the values tried, and the settings it needs beside it. */
const CASES: [path: string, values: Values, beside?: Look][] = [
  ["theme/preset", ["monochrome"]],
  ["theme/brand/primary", ["#2b563e"]],
  ["theme/brand/background", ["#f6f1e7"]],
  ["theme/brand/font", ["Outfit"]],
  ["theme/density", EACH],
  ["theme/motion", EACH],
  ["theme/area", ["shop"]],
  ["field", ["aurora"], { [`${HOME}/hero/layout`]: "plain" }],
  ["cards", EACH],
  ["header/look", EACH],
  ["header/bar", [false]],
  ["header/menu", [false]],
  ["header/signIn", [false]],
  ["navigation", EACH],
  ["menuActive", EACH],
  ["menu/placement", EACH],
  ["menu/tone", EACH],
  ["chrome", EACH],
  ["pictures/style", ["pastel"]],
  ["aiBadge", EACH],
  ["tones/Item.status/open", EACH],
  ["assistant/voice", EACH],
  ["assistant/dictation", [true]],

  ["pages/items/icon", ["truck"]],
  ["pages/items/table/columns", [["title", "price"]]],
  ["pages/items/table/totals", [["price"]]],
  ["pages/items/table/below/title", ["kind"]],
  ["pages/items/table/sort", ["-price"]],
  ["pages/items/table/view", EACH],
  ["pages/items/table/cover", ["cover"], { "pages/items/table/view": "cards" }],
  ["pages/items/table/open", EACH, { "pages/items/table/view": "cards" }],
  ["pages/items/table/mark", EACH],
  ["pages/items/table/actions", EACH],
  ["pages/items/filters/shown", [["kind"]]],
  ["pages/items/filters/look", EACH],
  ["pages/items/filters/pick/maker", EACH],
  [`${RECORD}/summary/status`, [[]], { [`${RECORD}/header`]: "summary" }],
  [`${RECORD}/summary/amount`, [[]], { [`${RECORD}/header`]: "summary" }],
  [`${RECORD}/summary/dates`, [["endsAt"]], { [`${RECORD}/header`]: "summary" }],
  [`${RECORD}/lists/notes`, EACH],
  [`${RECORD}/pictures`, EACH],
  [`${RECORD}/header`, EACH],
  [`${RECORD}/first`, EACH, { [`${RECORD}/lists/notes`]: "thread" }],
  [`${RECORD}/read`, ["photos"]],
  [`${RECORD}/read/parts`, ["photos"]],
  ...(
    [
      ["order", ["-place"]],
      ["text", ["hint"]],
      ["picture", ["drawing"]],
      ["turn", EACH],
      ["seconds", [45]],
      ["opens", EACH],
      ["fade", [true]],
      ["awake", [false]],
    ] as [string, Values][]
  ).map(([key, values]): [string, Values, Look] => [
    `${RECORD}/read/${key}`,
    values,
    {
      [`${RECORD}/read/parts`]: "steps",
      [`${RECORD}/read/text`]: "body",
      [`${RECORD}/read/picture`]: "photo",
      ...(key === "seconds" ? { [`${RECORD}/read/turn`]: "timed" } : {}),
    },
  ]),
  [`${RECORD}/subtitle`, ["maker.town"], { "pages/items/table/view": "cards" }],
  [`${RECORD}/detail`, [["kind", "seats"]], { "pages/items/table/view": "cards" }],
  ["pages/items/form/fieldOrder", [["price", "title"]]],
  ["pages/items/form/sections", [[{ name: "what", fields: ["title", "kind"] }]]],
  ["pages/items/form/sections/0/name", ["which"], GROUPED],
  ["pages/items/form/sections/0/fields", [["price"]], GROUPED],
  ["pages/items/form/columns", EACH],
  ["pages/items/form/aside", EACH],
  ["pages/items/form/control/maker", ["select", "combobox"]],
  ["pages/items/form/control/kind", ["radio", "select"]],
  ["pages/items/form/control/seats", ["slider", "stepper"]],
  ["pages/sum/form/results", EACH],
  ["pages/plan/calendar/view", EACH],
  ["pages/plan/calendar/filters", [["timeOfDay"]]],
  ["pages/plan/calendar/colorBy", ["kind", "maker"]],
  ["pages/plan/calendar/capacity", [{ left: "left", of: "seats" }]],
  ["pages/plan/calendar/capacity/left", ["seats"], CAPACITY],
  ["pages/plan/calendar/capacity/of", ["left"], CAPACITY],
  ["pages/plan/calendar/capacity/look", EACH, CAPACITY],
  ["pages/items/menu/placement", EACH],
  ["pages/items/menu/tone", EACH],
  ["pages/items/frame", EACH],

  ["pages/home/width", EACH],
  ["pages/home/field", ["aurora"], { [`${HOME}/hero/layout`]: "plain" }],
  ["pages/home/cards", EACH],
  ["pages/home/header/position", EACH],
  ["pages/home/header/over", EACH, { [`${HOME}/hero/layout`]: "cover" }],
  ["pages/home/header/compact", EACH],
  ["pages/home/header/look", EACH],
  ["pages/home/theme/preset", ["monochrome"]],
  ["pages/home/theme/brand", [{ primary: "#2b563e" }], { "pages/home/theme/preset": "monochrome" }],
  ["pages/home/theme/density", EACH, { "pages/home/theme/preset": "monochrome" }],
  ["pages/home/theme/motion", EACH, { "pages/home/theme/preset": "monochrome" }],
];
/** The same settings where another part of the app reads them, or beside one that changes them. */
CASES.push(
  ["pages/plan/filters/shown", [["kind"]]],
  ["pages/plan/filters/look", EACH],
  ["pages/items/table/columns", [["title", "price"]], STAGE],
  ["pages/items/table/view", EACH, STAGE],
  [`${RECORD}/lists/parts`, ["table", "inline"]],
  [
    `${RECORD}/summary`,
    [
      { status: [], amount: [], dates: [] },
      { amount: [], dates: [] },
    ],
    { [`${RECORD}/header`]: "summary", "pages/items/form/aside": "summary" },
  ],
  ["pages/home/header/over", EACH, { [`${HOME}/hero/layout`]: "photo" }],
  [
    "pages/home/header/over",
    EACH,
    { [`${HOME}/hero/layout`]: "cover", [`${HOME}/hero/overlay`]: "dark" },
  ],
  [
    "pages/home/header/over",
    EACH,
    { [`${HOME}/hero/layout`]: "plain", [`${HOME}/hero/field`]: "aurora" },
  ],
);
/** What Studio and the picture library read; the generator does not. */
const NO_CODE = ["theme/area", "pictures/style"];
/** The section looks that need a value, or another setting, of their own. The rest try each value. */
const SECTION_CASES: Record<string, [values: Values, beside?: Look]> = {
  "hero/fit": [EACH, { [`${HOME}/hero/layout`]: "split" }],
  "hero/phoneFocal": [EACH, { [`${HOME}/hero/layout`]: "cover" }],
  "hero/overlay": [EACH, { [`${HOME}/hero/layout`]: "cover" }],
  "hero/facts": [[["Item", "Maker"]]],
  "hero/stage": [["makers"], { [`${HOME}/hero/layout`]: "stage" }],
  "hero/field": [EACH, { [`${HOME}/hero/layout`]: "plain" }],
  "hero/cards": [EACH, { [`${HOME}/hero/layout`]: "stage" }],
  "mediaText/field": [["none", "aurora"], { [`${HOME}/mediaText/band`]: "inverse" }],
  "records/by": [["endsAt"], { [`${HOME}/records/layout`]: "week" }],
  "records/line": [["kind", ["startsAt", "endsAt"]]],
  "pricing/highlight": [["Pro"]],
  "faq/columns": [EACH, { [`${HOME}/faq/layout`]: "list" }],
  "callToAction/field": [["none", "aurora"]],
};
for (const [kind, options] of Object.entries(SECTION_LOOKS))
  for (const option of Object.keys(options ?? {})) {
    const [values, beside] = SECTION_CASES[`${kind}/${option}`] ?? [EACH];
    CASES.push([`${HOME}/${kind}/${option}`, values, beside]);
  }

/** The schema's settings: a path with * for a name the project chooses, and the values it lists. */
function settings(schema: JsonSchema, path: string[] = []): [string, unknown[] | undefined][] {
  if (path.join("/") === "pages/*/sections")
    return Object.entries(SECTION_LOOKS).flatMap(([kind, options]) =>
      Object.entries(options ?? {}).map(([option, values]): [string, unknown[] | undefined] => [
        [...path, kind, option].join("/"),
        Array.isArray(values) ? values : undefined,
      ]),
    );
  const kinds = (schema.anyOf ?? schema.oneOf ?? []) as JsonSchema[];
  const within = (s: JsonSchema): [string, JsonSchema][] => [
    ...Object.entries((s.properties as Record<string, JsonSchema>) ?? {}),
    ...(typeof s.additionalProperties === "object"
      ? [["*", s.additionalProperties] as [string, JsonSchema]]
      : []),
    ...((s.items as JsonSchema)?.properties ? [["*", s.items] as [string, JsonSchema]] : []),
  ];
  const inner = [schema, ...kinds].flatMap(within);
  const values = schema.type === "boolean" ? [true, false] : (schema.enum as unknown[] | undefined);
  const whole = !inner.length || kinds.some((s) => !within(s).length);
  return [
    ...(whole ? ([[path.join("/"), values]] as [string, unknown[] | undefined][]) : []),
    ...inner.flatMap(([key, s]) => settings(s, [...path, key])),
  ];
}
const SETTINGS = settings(UX_SCHEMA).filter(([path]) => path !== "smithableUx");
const matches = (setting: string, path: string) => {
  const [a, b] = [setting.split("/"), path.split("/")];
  return a.length === b.length && a.every((part, i) => part === "*" || part === b[i]);
};

function must<T>(value: T | undefined, says: { severity: string; message: string }[]): T {
  const errors = says.filter((d) => d.severity === "error").map((d) => d.message);
  if (!value || errors.length) throw new Error(errors.join("\n") || "not read");
  return value;
}
const specRead = validateSpec(
  { path: "smithable.yml", text: SPEC },
  { roles: ["admin", "visitor"] },
);
const ir = must(specRead.ir, specRead.diagnostics);
const authRead = validateAuth({ path: "smithable.auth.yml", text: AUTH }, ir);
const auth = must(authRead.auth, authRead.diagnostics);
/** A companion file with each setting given at its path. */
function put(file: Look, settings: Look): string {
  // Not structuredClone: a picture given twice would stay one object.
  const whole = JSON.parse(JSON.stringify(file)) as Look;
  for (const [path, value] of Object.entries(settings)) {
    const parts = path.split("/");
    let at = whole;
    for (const part of parts.slice(0, -1)) {
      at[part] ??= {};
      at = at[part] as Look;
    }
    at[parts.at(-1) as string] = structuredClone(value);
  }
  return JSON.stringify(whole);
}
const readWords = (words: Look) =>
  validateContent(
    { path: "smithable.content.yml", text: put(CONTENT, words) },
    ir,
    undefined,
    auth,
  );

function options(look: Look, words: Look): GenerateOptions {
  const read = readWords(words);
  const content = must(read.content, read.diagnostics);
  for (const language of content.languages ?? []) {
    const text = 'smithableContent: 0.1\npages: { home: { hero: { title: "Hej" } } }\n';
    const said = validateContent({ path: "a.yml", text }, ir, { of: content, language }, auth);
    content.translations = { [language]: must(said.content, said.diagnostics) };
  }
  const { ux, diagnostics } = validateUx(
    { path: "smithable.ux.yml", text: put({ smithableUx: 0.1 }, look) },
    ir,
    [],
    auth,
    sectionImages(content),
  );
  return {
    smithableVersion: "0.0.0",
    auth,
    content,
    ux: must(ux, diagnostics),
    analytics: { provider: "google", id: "G-ABC123XYZ" },
  };
}
const generate = (look: Look, words: Look = {}) =>
  new Map(generateApp(ir, options(look, words)).map((f) => [f.path, f]));

/** What makes one text the other, line by line in their order (the longest common run kept). */
function lines(before: string, after: string): string[] {
  const [a, b] = [before.split("\n"), after.split("\n")];
  let last = "(the start)";
  while (a.length && b.length && a[0] === b[0]) {
    last = a.shift() ?? last;
    b.shift();
  }
  while (a.length && b.length && a.at(-1) === b.at(-1)) {
    a.pop();
    b.pop();
  }
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  const at = (i: number, j: number) => common[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      (common[i] as Uint16Array)[j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: string[] = [];
  let open = false;
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length)
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      last = b[j - 1] ?? last;
      open = false;
    } else {
      // Where it stands: the line both have just before.
      if (!open) out.push(`  after ${last.trim()}`);
      open = true;
      if (j === b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1)))
        out.push(`  - ${a[i++]?.trim()}`);
      else out.push(`  + ${b[j++]?.trim()}`);
    }
  return out;
}

/** An app icon, written as text, by its end: the last bytes hold its checksum. */
const short = (line: string) =>
  line.replace(/"[\w+/=]{200,}"/g, (picture) => `"…${picture.slice(-41)}`);

type Files = ReturnType<typeof generate>;
function difference(before: Files, after: Files): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].toSorted().flatMap((path) => {
    const [a, b] = [before.get(path), after.get(path)];
    if (a?.content === b?.content) return [];
    const said = a && b ? path : `${b ? "added" : "gone"}: ${path}`;
    if (!b) return [said];
    // A kit file by what it has beside its template, whose hash is in generate.test.ts.
    const from = path.startsWith("src/kit/") ? TEMPLATES[path] : a?.content;
    return [said, ...lines(from ?? "", b.content).map(short)];
  });
}

const PLAIN = generate({});
/** What each value changes; one that changes nothing may only be the default, once. */
function changes(values: unknown[], before: Files, make: (value: unknown) => Files, idle: boolean) {
  const found = values.map(
    (value) => [JSON.stringify(value), difference(before, make(value))] as const,
  );
  // Another idle value would never fail: the generator does not know it, or the small app lacks
  // what it needs.
  const none = found.filter(([, said]) => !said.length).length;
  if (idle) expect(none).toBe(found.length);
  else expect(none).toBeLessThan(Math.min(found.length, 2));
  return Object.fromEntries(found);
}
const named = (path: string, ...besides: (Look | undefined)[]) =>
  [
    path,
    ...besides.flatMap((b) =>
      Object.entries(b ?? {}).map(
        ([at, value]) => `${at.split("/").slice(-2).join(" ")}: ${JSON.stringify(value)}`,
      ),
    ),
  ].join(" | ");
const missing = (all: [string, unknown][], cases: readonly (readonly [string, ...unknown[]])[]) =>
  all.map(([setting]) => setting).filter((s) => !cases.some(([path]) => matches(s, path)));

describe("smithable.ux.yml", () => {
  const all = (path: string) => SETTINGS.find(([setting]) => matches(setting, path))?.[1] ?? [];
  test.each(
    CASES.map(([path, values, beside]) => [named(path, beside), path, values, beside] as const),
  )("%s", (_name, path, values, beside) => {
    expect(
      changes(
        values === EACH ? all(path) : values,
        beside ? generate(beside) : PLAIN,
        (value) => generate({ ...beside, [path]: value }),
        NO_CODE.includes(path),
      ),
    ).toMatchSnapshot();
  });

  test("every setting of the schema has a case", () => {
    expect(missing(SETTINGS, CASES)).toEqual([]);
  });
});

// Characters that end a string, a tag or a template where they are not escaped.
const WORDS = `Other "words" \\ \` \${} </p>`;
const LINES = `${WORDS}\nand more`;
const ID = `m_${"0".repeat(26)}`;
const PICTURE = { src: "images/b.webp", alt: "A saw", kind: "photograph", width: 2400 };
const DRAWN = { src: "images/b.webp", alt: "A saw", generated: true, kind: "ai-drawn" };
const STORED = {
  asset: ID,
  width: 2400,
  alt: "A saw",
  kind: "photograph",
  library: { provider: "one", style: "plain", subject: "A saw" },
};
const SERVICE = { "pages/privacy/services": [{ name: "Post", for: "Mail", where: "Here" }] };
// The page tells of a review only while its facts are the reviewed ones.
const REVIEWED = {
  "pages/privacy/reviewed": {
    facts: privacyReviews(ir, options({}, {}))[0]?.facts,
    on: "2026-01-02",
  },
};
const EYEBROW = (of: string): Look => ({ [`${HOME}/hero/eyebrow`]: of });
/** A text's path, the values tried, and the texts and looks it needs beside it. */
const TEXTS: [path: string, values: unknown[], beside?: Look, look?: Look][] = [
  ["language", ["en", "sv"]],
  ["languages", [["sv"]]],
  ["logo/src", ["images/b.webp"]],
  ["logo/src", ["images/b.webp"], undefined, { [`${HOME}/hero/mark`]: "logo" }],
  ["logo/alt", [WORDS]],
  ["logo/generated", [true]],
  ["initials", ["XY"], { logo: undefined }],
  ["models/Item/label", [WORDS]],
  ["models/Item/pluralLabel", [WORDS]],
  // Every field's label: filters, forms, documents, mails and legal pages each read their own.
  ...ir.models.flatMap((m) =>
    m.fields.map((f): [string, unknown[]] => [`models/${m.name}/fields/${f.name}/label`, [WORDS]]),
  ),
  ["models/Item/fields/title/help", [WORDS]],
  ["models/Item/fields/kind/values/small", [WORDS]],
  ...["book", "cancel", "full", "booked"].map((key): [string, unknown[]] => [
    `models/Place/reserve/${key}`,
    [WORDS],
  ]),
  ...["title", "from", "until"].map((key): [string, unknown[]] => [
    `models/Maker/window/${key}`,
    [WORDS],
  ]),
  ["pages/items/title", [WORDS]],
  ["pages/items/subtitle", [WORDS]],
  ["pages/home/description", [WORDS]],
  ["pages/items/form/sections/what/title", [WORDS], undefined, GROUPED],
  ...DOCUMENT_TEXTS.map((key): [string, unknown[]] => [`pages/items/document/${key}`, [WORDS]]),
  ["pages/sum/fields/count/label", [WORDS]],
  ["pages/sum/fields/count/help", [WORDS]],
  ["pages/privacy/reviewed/facts", ["fedcba9876543210"], REVIEWED],
  ["pages/privacy/reviewed/on", ["2026-03-04"], REVIEWED],
  ["pages/privacy/keeps/Message", [WORDS]],
  ["pages/privacy/services/0/name", [WORDS], SERVICE],
  ["pages/privacy/services/0/for", [WORDS], SERVICE],
  ["pages/privacy/services/0/where", [WORDS], SERVICE],
  ["pages/privacy/custom", [WORDS]],
  ...["text", "accept", "decline"].map((key): [string, unknown[]] => [`consent/${key}`, [WORDS]]),
  ...["name", "greeting", "placeholder", "about"].map((key): [string, unknown[]] => [
    `assistant/${key}`,
    [WORDS],
  ]),
  // The firm's details show where a section or the privacy page says none of its own.
  ["business/name", [WORDS], { "pages/privacy/operator/name": undefined }],
  ["business/address", [WORDS], { "pages/home/contact/address": undefined }],
  ["business/phone", [WORDS]],
  ["business/email", ["b@mini.example"]],
  ["business/hours", [WORDS], { "pages/home/contact/hours": undefined }],
  ["menus/things/label", [WORDS]],
  ["actions/finish/label", [WORDS]],
  ["actions/finish/help", [WORDS]],
  ["actions/reopen/confirm", [WORDS]],
  ...["join", "divide", "tidy", "tidyItems"].flatMap((name): [string, unknown[]][] => [
    [`actions/${name}/label`, [WORDS]],
    [`actions/${name}/help`, [WORDS]],
  ]),
  ["outgoing/tidied/subject", [WORDS]],
  ["outgoing/tidied/text", [WORDS]],
  ["outgoing/made/subject", [WORDS, "{total} for {maker.name}"]],
  ["outgoing/made/text", [WORDS, "{total} for {maker.name}: {view}"]],
  ["pages/home/contact/address", ["Nygatan 2, 00100 Helsinki"], undefined, EYEBROW("address")],
  ["pages/home/contact/hours", ["Tue 10-12"], undefined, EYEBROW("hours")],
  ["pages/home/hero/tiles/items/label", [WORDS], undefined, { [`${HOME}/hero/layout`]: "tiles" }],
];
for (const [at, look] of [
  ["pages/home/hero/image"],
  ["pages/home/gallery/items/0/image"],
  ["pages/home/hero/tiles/items/image", { [`${HOME}/hero/layout`]: "tiles" }],
] as [string, Look?][])
  TEXTS.push(
    [`${at}/src`, ["images/c.webp"], { [at]: PICTURE }, look],
    [`${at}/alt`, [WORDS], { [at]: PICTURE }, look],
    [`${at}/asset`, [ID.replace("0", "1")], { [at]: STORED }, look],
    [`${at}/generated`, [true], { [at]: { src: "images/b.webp", alt: "A saw" } }, look],
    [`${at}/kind`, ["ai-drawn", "ai-realistic"], { [at]: DRAWN }, look],
    [`${at}/kept`, [true], { [at]: DRAWN }, look],
    [`${at}/widths`, [[800]], { [at]: PICTURE }, look],
    [`${at}/width`, [2000], { [at]: { ...PICTURE, widths: [800] } }, look],
    [`${at}/library/provider`, ["two"], { [at]: STORED }, look],
    [`${at}/library/style`, ["bold"], { [at]: STORED }, look],
    [`${at}/library/subject`, [WORDS], { [at]: STORED }, look],
  );
const FILM = "pages/home/hero/image/film";
TEXTS.push(
  [
    "pages/home/hero/image/library/cutout",
    [true],
    { "pages/home/hero/image": STORED },
    { [`${HOME}/hero/layout`]: "split" },
  ],
  // A tile borrows the picture of the page it opens, but never a cut-out.
  [
    "pages/about/hero/image",
    [STORED, { ...STORED, library: { ...STORED.library, cutout: true } }],
    undefined,
    { [`${HOME}/hero/layout`]: "tiles" },
  ],
  [FILM, [{ src: "images/a.mp4" }]],
  [`${FILM}/src`, ["images/b.mp4"], { [FILM]: { src: "images/a.mp4" } }],
  [`${FILM}/generated`, [true], { [FILM]: { src: "images/a.mp4" } }],
  [`${FILM}/kind`, ["photograph"], { [FILM]: { src: "images/a.mp4" } }],
  [`${FILM}/asset`, [ID.replace("0", "1")], { [FILM]: { asset: ID, heights: [720] } }],
  [`${FILM}/heights`, [[720, 1080]], { [FILM]: { asset: ID, heights: [720] } }],
);

const TEXT_SETTINGS = settings(CONTENT_SCHEMA)
  // Only a hero's own picture can be a cut-out; the schema has the key at every picture.
  .filter(
    ([path]) =>
      path !== "smithableContent" && !/(items|tiles)\/\*\/image\/library\/cutout$/.test(path),
  )
  // A privacy page's and a list page's own keys also stand for sections of those names.
  .filter(
    ([path], _i, every) =>
      !/^pages\/\*\/(services|custom|document)\//.test(path) ||
      !every.some(([p]) => p === path.replace(/^pages\/\*\/\w+/, "pages/*/*")),
  );
// A part of the privacy page without a text is not shown.
const NEEDS: Record<string, Look> = {
  "pages/privacy/more/title": { "pages/privacy/more/text": WORDS },
};
// Only a collage shows more than one picture.
const COLLAGE: Record<string, Look> = {
  "pages/home/mediaText/items/0/image": { [`${HOME}/mediaText/layout`]: "collage" },
};
// Every text of a section offered to every part of the app's pages: a case of each it takes.
const PARTS = ir.pages.flatMap((p) =>
  Object.entries(patternInfo(p).parts()).map(([name, kind]) => ({ part: `${p.id}/${name}`, kind })),
);
for (const { part } of PARTS) {
  const keys = TEXT_SETTINGS.flatMap(([path]) => {
    const key = /^pages\/\*\/\*\/(.*)$/.exec(path)?.[1];
    return key && !/(^|\/)(image|tiles)\//.test(key)
      ? [key.replace("items/*", "items/0").replace("fields/*", "fields/count")]
      : [];
  });
  for (const key of [...keys, "image", "items/0/image"]) {
    const value = key.endsWith("image")
      ? PICTURE
      : key.endsWith("features")
        ? [WORDS]
        : key.endsWith("link")
          ? "/makers"
          : key.endsWith("email")
            ? "b@mini.example"
            : /address|hours/.test(key)
              ? LINES
              : WORDS;
    const path = `pages/${part}/${key}`;
    const refused = readWords({ [path]: value }).diagnostics.filter((d) => d.severity === "error");
    if (!refused.length || refused.some((d) => d.code !== "unknown-key"))
      TEXTS.push([path, [value], NEEDS[path], COLLAGE[path]]);
  }
}

/** What the release review, the picture library and the tools read; the generator does not. */
const NO_CODE_TEXTS = /^logo\/(alt|generated)$|\/image\/(kept|library\/(provider|style|subject))$/;

describe("smithable.content.yml", () => {
  test.each(
    TEXTS.map(
      ([path, values, beside, look]) => [named(path, look), path, values, beside, look] as const,
    ),
  )("%s", (_name, path, values, beside, look) => {
    expect(
      changes(
        values,
        beside || look ? generate(look ?? {}, beside) : PLAIN,
        (value) => generate(look ?? {}, { ...beside, [path]: value }),
        NO_CODE_TEXTS.test(path),
      ),
    ).toMatchSnapshot();
  });

  test("every text of the schema has a case", () => {
    expect(missing(TEXT_SETTINGS, TEXTS)).toEqual([]);
  });

  test("the small app has every kind of section", () => {
    const kinds = PARTS.map(({ kind }) => kind);
    const others = ["tile", "step", "operator", "contactBlock", "results"];
    expect([...SECTION_KINDS, ...others].filter((kind) => !kinds.includes(kind))).toEqual([]);
  });
});
