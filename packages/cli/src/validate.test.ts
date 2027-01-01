import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { themeNamed, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { newlyClosed } from "./upgrade.js";
import { explainSpec } from "./validate.js";

const examples = new URL("../../../examples/", import.meta.url).pathname;

test("validate explains inferred calendar, list, landing-card and sign-up choices", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "booking"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "schedule calendar: starts startsAt (by rule), block title classType · startsAt (by rule)",
  );
  expect(io.stdout).toContain(
    "home news cards of Post: badge status (hidden for published, the only value allowed by the public filter), amount none, text summary, picture cover",
  );
  expect(io.stdout).toContain(
    "home classes cards of ClassType: badge level, amount none, text summary, picture none",
  );
  expect(io.stdout).toContain("class-types list columns: name, level, durationMinutes (by rule)");
  expect(io.stdout).toContain("class-types list order: name (sort in smithable.ux.yml)");
  expect(io.stdout).toContain(
    "instructors list columns: name, portrait (columns in smithable.ux.yml)",
  );
  expect(io.stdout).toContain("instructors list order: newest first (by rule)");
  expect(io.stdout).toContain(
    "sign-up: open to anyone who can sign in (by rule: selfSignUp is true when omitted)",
  );
});

test.each([
  [
    "[published]",
    "badge status (hidden for published, the only value allowed by the public filter)",
  ],
  ["[published, draft]", "badge status"],
])("validate describes the landing badge when the public filter is %s", async (filter, badge) => {
  const booking = join(examples, "booking");
  const dir = tempDir("smithable-");
  cpSync(join(booking, "smithable.yml"), join(dir, "smithable.yml"));
  const auth = readFileSync(join(booking, "smithable.auth.yml"), "utf8");
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    auth.replace("status: published }", `status: ${filter} }`),
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(`home news cards of Post: ${badge}, amount none`);
});

test("validate explains order choices, closed sign-up and both scopes of theme settings", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "ultra"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "supplies order: price price (order), quantity quantity (order), available available (order), wanted none (by rule), group none (by rule)",
  );
  expect(io.stdout).toContain(
    "  once paid (repairCollection), estimate is changed and the record deleted only by admin, staff, the app (the roles that change everyone's)",
  );
  expect(io.stdout).toContain(
    "supplies order cards of RepairKit: text description, picture photo (by rule)",
  );
  expect(io.stdout).toContain(
    "sign-up: invited people and configured administrators only (selfSignUp in smithable.auth.yml)",
  );
  expect(io.stdout).toContain(
    "app theme: preset loom (theme.preset in smithable.ux.yml), body font Hanken Grotesk (app theme loom), heading font Newsreader (theme loom), density standard (theme.density in smithable.ux.yml), motion subtle (theme.motion in smithable.ux.yml), modes both (theme loom)",
  );
  expect(io.stdout).toContain(
    "home theme: preset studio (pages.home.theme.preset in smithable.ux.yml), body font Inter (page theme studio), heading font Instrument Serif (theme studio), density comfortable (pages.home.theme.density in smithable.ux.yml), motion subtle (page theme studio), modes both (theme studio)",
  );
  expect(io.stdout.match(/^\S+ theme:/gm)).toHaveLength(2);
});

test("validate distinguishes order fields selected by shape from those written into the spec", async () => {
  const ultra = join(examples, "ultra");
  const dir = tempDir("smithable-");
  const spec = readFileSync(join(ultra, "smithable.yml"), "utf8").replace(
    /^ {6}(price: price|available: available|quantity: quantity)\n/gm,
    "",
  );
  writeFileSync(join(dir, "smithable.yml"), spec);
  cpSync(join(ultra, "smithable.auth.yml"), join(dir, "smithable.auth.yml"));
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "supplies order: price price (by rule), quantity quantity (by rule), available available (by rule), wanted none (by rule), group none (by rule)",
  );
  expect(io.stdout).toContain("app theme: preset modern (platform default)");
});

test("validate --write lists only the remaining theme and landing-card choices", async () => {
  const dir = tempDir("smithable-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Shelf }
models:
  Item: { fields: { name: string!, price: money } }
pages:
  home:
    landing:
      hero:
      featured: { records: Item }
      quiet: { records: Item }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    `smithableUx: 0.1
theme: { preset: studio, brand: { font: Inter }, density: comfortable, motion: none }
pages:
  home:
    theme: { preset: loom, density: comfortable }
    sections:
      quiet: { layout: ledger, figure: false }
`,
  );
  const explained = captureIo();
  expect(await run(["validate", dir, "--explain"], explained)).toBe(0);
  expect(explained.stdout).toContain("app theme: preset studio");
  expect(explained.stdout).toContain("home theme: preset loom");
  expect(explained.stdout).toContain("home quiet cards of Item: badge none, amount hidden");

  const written = captureIo();
  expect(await run(["validate", dir, "--write"], written)).toBe(0);
  const remaining = written.stdout.split("Still left to the rules:\n")[1];
  expect(remaining).toContain("home theme: motion subtle (page theme loom)");
  expect(remaining).toContain("home featured cards of Item: amount price");
  expect(remaining).not.toContain("app theme:");
  expect(remaining).not.toContain("home theme: preset");
  expect(remaining).not.toContain("home quiet cards of Item:");
});

test("validate accepts a directory and summarizes a valid spec", async () => {
  const io = captureIo();
  const path = join(examples, "crm");
  expect(await run(["validate", path], io)).toBe(0);
  // The verdict first; then the notes (advice, with the operation that does it), the starter's one.
  expect(
    io.stdout.startsWith(`${join(path, "smithable.yml")} is valid: 3 models, 6 pages.\n`),
  ).toBe(true);
  expect(io.stdout).toContain("1 note, advice the app is fine without:");
  expect(io.stdout).toContain("do: smithable op setFilters --page customers --fields segment");
});

test("validate reports errors with file, line and column, and exits with 1", async () => {
  const file = join(tempDir("smithable-"), "smithable.yml");
  writeFileSync(
    file,
    "smithable: 0.1\napp:\n  name: X\nmodels:\n  Customer:\n    fields:\n      name: strng\n",
  );
  writeFileSync(
    file.replace("smithable.yml", "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\n",
  );
  const io = captureIo();
  expect(await run(["validate", file], io)).toBe(1);
  expect(io.stderr).toBe(
    `${file}:7:13  error  Field "Customer.name": Unknown field type "strng".\n` +
      `    hint: Did you mean "string"?\n\n1 error in ${file}.\n`,
  );
});

test("validate explains a missing spec", async () => {
  const dir = tempDir("smithable-");
  const io = captureIo();
  expect(await run(["validate", dir], io)).toBe(1);
  expect(io.stderr).toBe(
    `No spec found at ${join(dir, "smithable.yml")}.\nRun this in a project's folder, or make a project with smithable new my-app.\n`,
  );
});

test("validate requires smithable.auth.yml and checks it against the spec", async () => {
  const dir = tempDir("smithable-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: X }\nmodels:\n  Note: { fields: { text: string } }\n",
  );
  const missing = captureIo();
  expect(await run(["validate", dir], missing)).toBe(1);
  expect(missing.stderr).toContain("smithable.auth.yml is missing");

  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { read: [Nte] }\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir], io)).toBe(1);
  expect(io.stderr).toContain('There is no model named "Nte" in smithable.yml.');
});

test("validate --explain says what a hero's buttons open, by rule or as written", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "kiosk"), "--explain"], io)).toBe(0);
  expect(io.stdout).toMatch(
    /where hero: button opens \w+ \(by rule: .*; say it with button\); no second button \(secondButton\)/,
  );
  const invoicing = captureIo();
  expect(await run(["validate", join(examples, "invoicing"), "--explain"], invoicing)).toBe(0);
  expect(invoicing.stdout).toContain("home hero: button opens overview; no second button");
});

test("validate --explain names the part a button leads to, and takes no start from it", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Studio }\npages:\n  home:\n    route: /\n    landing:\n      hero: { secondButton: { page: about, section: intro } }\n      story:\n        mediaText:\n        button: { section: faq }\n      faq:\n  about:\n    sections:\n      intro:\n        text:\n",
  }).ir;
  if (!ir) throw new Error("Invalid fixture");
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth;
  if (!auth) throw new Error("Invalid fixture");
  expect(explainSpec(ir, auth)).toContain(
    "home hero: button opens about (by rule: the app's first page; say it with button); second button leads to intro on about",
  );
});

test("validate --explain says where a form's message goes, and that a hero leads to its page's form", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "painter"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "home hero: button leads to the form in contact (by rule: visitors may not open start, and the page has a form they can send; say another page with button); second button leads to gallery on home",
  );
  expect(io.stdout).toContain(
    "jobs contact: mails nobody itself (outgoing enquiryReceived tells of it), keeps a copy in Enquiry, its job filled with the record by the server",
  );
});

test("validate --explain says the English plural an app in another language is given (T5703)", async () => {
  const dir = tempDir("smithable-plural-");
  const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
  write(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Butik }\nmodels:\n  Customer: { fields: { name: string! } }\n  ClassType: { fields: { name: string! } }\n  Order: { fields: { title: string! } }\n",
  );
  write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  const content =
    "smithableContent: 0.1\nlanguage: sv\nmodels:\n  Customer: { label: Kund }\n  Order: { label: Order, pluralLabel: Ordrar }\n";
  write("smithable.content.yml", content);
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stderr).toContain('Customer: the plural would be made by an English rule ("Kunds")');
  const rule = "(by rule: an English plural; pluralLabel in smithable.content.yml says otherwise)";
  expect(io.stdout).toContain(`Customer: several are called "Kunds" ${rule}\n`);
  expect(io.stdout).toContain(`ClassType: several are called "Class types" ${rule}\n`);
  expect(io.stdout).not.toContain("Order: several are called");

  const written = captureIo();
  expect(await run(["validate", dir, "--write"], written)).toBe(0);
  const remaining = written.stdout.split("Still left to the rules:\n")[1];
  expect(remaining).toContain(`Customer: several are called "Kunds" ${rule}`);
  expect(remaining).toContain(`ClassType: several are called "Class types" ${rule}`);
  expect(remaining).not.toContain("Order: several are called");

  write("smithable.content.yml", content.replace("language: sv", "language: en"));
  const english = captureIo();
  expect(await run(["validate", dir, "--explain"], english)).toBe(0);
  expect(english.stdout).not.toContain("several are called");
});

test("validate --explain names what each mail carries, and what settled it", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "invoicing"), "--explain"], io)).toBe(0);
  expect(io.stdout).toMatch(
    /^outgoing \w+: mails .*, with .+ \((show|by rule: every field .*)\)$/m,
  );
});

test("validate --explain says which of the firm's details each part takes from business", async () => {
  const io = captureIo();
  const dir = tempDir("smithable-business-");
  cpSync(join(examples, "painter"), dir, { recursive: true });
  const file = join(dir, "smithable.content.yml");
  const own = readFileSync(file, "utf8").replace(
    "    contact:\n      title: Ask for a quote\n",
    "    contact:\n      title: Ask for a quote\n      phone: '999'\n",
  );
  writeFileSync(file, own);
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  const said = io.stdout;
  expect(said).toContain(
    "home contact: address, email from business in smithable.content.yml; phone its own\n",
  );
  expect(said).toContain(
    "home footer: text (name and address) from business in smithable.content.yml\n",
  );
  expect(said).toContain("privacy operator: name, address, email from business in");
});

test("validate --explain says what each articles page reads, none for a part left out (T2721)", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "status"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "history articles of Incident: title title, body summary, picture none, date detectedAt, address none, summary none, author none",
  );
});

test("validate --explain says what each list's cards say under the title (T5736)", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "painter"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain("jobs cards: text summary (text)");
  expect(io.stdout).toContain(
    "enquiries cards: text message (by rule: the model's first required long text; say it with text)",
  );
});

test("validate --explain says each page's frame, by rule or as the ux file says (T1695)", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "invoicing"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "home frame: site, a public page with the top menu and footer (by rule: landing pages and articles visitors open have it)",
  );
  expect(io.stdout).toMatch(
    /overview frame: app, a workspace page with the app's menu \(by rule: .*; say it with frame\)/,
  );
  const booking = captureIo();
  expect(await run(["validate", join(examples, "booking"), "--explain"], booking)).toBe(0);
  expect(booking.stdout).toContain("my-bookings frame: site (frame in smithable.ux.yml)");
});

test("validate --explain says the tile's initials and where they come from (app-logo.md §0)", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "kiosk"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "initials: K (by rule: the first letters of the name's first two words; initials in smithable.content.yml says otherwise)",
  );
});

test("validate --explain says which sections' pictures are the owner's work (T1175)", async () => {
  const restaurant = captureIo();
  expect(await run(["validate", join(examples, "restaurant"), "--explain"], restaurant)).toBe(0);
  expect(restaurant.stdout).toContain(
    "home gallery: its pictures are the owner's work (pictures: work)",
  );
  const booking = captureIo();
  expect(await run(["validate", join(examples, "booking"), "--explain"], booking)).toBe(0);
  expect(booking.stdout).toMatch(
    /gallery: its pictures are decoration, never asked about at release \(say pictures: work/,
  );
});

test("validate --explain says which reference the contact block fills from the record", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "builder"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "projects contact: mails the record's owner, keeps a copy in Enquiry, its project filled with the record by the server (never from the message)",
  );
});

test("Explain says which theme defaults apply, which explicit UX masks, and why others skip", async () => {
  const dir = tempDir("smithable-look-defaults-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: {name: Notes}\nmodels: {Note: {fields: {name: string!}}}\npages:\n  home: {route: /, landing: {hero: {}}}\n  notes: {crud: Note}\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: {pages: [home, notes], read: [Note]}\n",
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\ntheme: {preset: direction}\nnavigation: sidebar\n",
  );
  mkdirSync(join(dir, "themes"));
  writeFileSync(
    join(dir, "themes/direction.yml"),
    'smithableTheme: 0.1\nmodes: light\nlight: {background: "#ffffff", foreground: "#111111", primary: "#2255aa"}\ndefaults: {app: {navigation: topbar}, kinds: {crud: {record: {header: summary}}}, sections: {hero: {layout: cover}}}\n',
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain("pages.home.sections.hero.layout: cover (theme direction default)");
  expect(io.stdout).toContain("navigation: explicit UX masks theme direction default topbar");
  expect(io.stdout).toContain(
    "pages.notes.record.header: theme direction default summary skipped:",
  );
  expect(io.stdout).toContain("no status, amount or date fields");
});

test("Explain names explicit record emphasis instead of reporting automatic fields", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "invoicing"), "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "invoices summary (header and aside): status status, amount total, dates dueOn (named slots; omitted slots use automatic selection)",
  );
});

test("validate --explain names a field's settings, envelope and source", async () => {
  const dir = tempDir("smithable-field-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Notes }\nmodels: { Note: { fields: { name: string! } } }\npages: { home: { route: /, landing: { hero: {} } } }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\nfield: { look: aurora }\npages: { home: { sections: { hero: { layout: plain } } } }\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "home.hero field: aurora, strength 0.6, variant 0; tint envelope light 0.15, dark 0.5 (field in smithable.ux.yml)",
  );
});

test("Explain uses the Ink wash cutoff with the effective light primary", async () => {
  const dir = tempDir("smithable-ink-wash-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Notes }\nmodels: { Note: { fields: { text: string } } }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const ux = join(dir, "smithable.ux.yml");
  const look = "smithableUx: 0.1\npictures: { style: ink-wash }\n";
  writeFileSync(ux, `${look}theme: { preset: minimal }\n`);
  const grey = captureIo();
  expect(await run(["validate", dir, "--explain"], grey)).toBe(0);
  expect(grey.stdout).toContain(
    "Ink wash theme rule: as drawn (none). Light primary #292524, OKLCH chroma 0.006287 (greyscale cutoff: 0.02, inclusive).",
  );

  writeFileSync(ux, `${look}theme: { preset: minimal, brand: { primary: "#663399" } }\n`);
  const colour = captureIo();
  expect(await run(["validate", dir, "--explain"], colour)).toBe(0);
  expect(colour.stdout).toContain("Ink wash theme rule: light tint (ink-wash-b90).");
  expect(colour.stdout).toContain("Light primary #5c4777, OKLCH chroma 0.080393");
  expect(colour.stdout).toContain("greyscale cutoff: 0.02, inclusive");
});

test("validate --explain says which picture field cards show on top, by rule or as written", async () => {
  const dir = tempDir("smithable-cover-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields: { name: string!, before: picture, photos: pictures, place: int }
pages:
  projects: { crud: Project }
  shots: { crud: Project }
`,
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  projects:\n    table: { view: cards, sort: place }\n  shots:\n    table: { view: cards, cover: photos, open: picture }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain(
    "projects cards: cover before (by rule: the model's first picture field; say it with cover)",
  );
  expect(io.stdout).toContain(
    "shots cards: cover photos (cover); a card's picture opens whole (open: picture)",
  );
  // The number that only sets the order (T3604).
  expect(io.stdout).toContain("projects cards: place left out (by rule");
  expect(io.stdout).not.toContain("shots cards: place");
});

test("validate --explain says a landing's records order and the cards' second line (T1945)", async () => {
  const dir = tempDir("smithable-landing-team-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Office }
models:
  Employee:
    fields: { name: string!, role: string, order: int }
pages:
  home:
    route: /
    landing:
      team: { records: Employee, limit: 6 }
  people:
    crud: Employee
    sortable: [order, name]
`,
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      team: { line: role }\n  people:\n    table: { view: cards, sort: order }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, people] }\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain("home team: in people's order (sort order); second line role (line)");
  // The start and the end of a record that has both (T3591).
  const status = captureIo();
  const example = join(examples, "status");
  expect(await run(["validate", example, "--explain"], status)).toBe(0);
  expect(status.stdout).toContain("second line startsAt to endsAt (line)");
  // Several values that are no start and end (T7020).
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      team: { line: [role, order] }\n",
  );
  const several = captureIo();
  expect(await run(["validate", dir, "--explain"], several)).toBe(0);
  expect(several.stdout).toContain("second line role, order (line)");
});

test.each([
  [
    "smithable.ux.yml",
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      contact: { map: true }\n",
    ["map"],
  ],
  [
    "smithable.content.yml",
    'smithableContent: 0.1\npages:\n  home:\n    contact: { address: "Storgatan 1", at: { lat: 60.1, lon: 19.9 }, mapShow: Show }\n',
    ["at", "mapShow"],
  ],
  [
    "smithable.context.yml",
    'smithableContext: 0.1\nmap: { kind: frame, frame: "https://maps.example.com/?q={address}" }\n',
    ["map"],
  ],
])(
  "an old project whose %s names the contact map is warned what to take out and still validates",
  async (file, text, keys) => {
    const dir = tempDir("smithable-contact-map-");
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Shop }\npages:\n  home:\n    route: /\n    landing:\n      contact: {}\n",
    );
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    );
    writeFileSync(join(dir, file), text);
    const io = captureIo();
    const code = await run(["validate", dir], io);
    expect(code).toBe(0);
    for (const key of keys) expect(io.stderr + io.stdout).toContain(`Take "${key}" out.`);
  },
);

test("validate --explain names the owner of a record only for the roles that run actions", async () => {
  const shop = captureIo();
  expect(await run(["validate", join(examples, "barbers"), "--explain"], shop)).toBe(0);
  // The barbers' customers book and cancel online (cancelUntil); Confirm and Cancel are the shop's.
  expect(shop.stdout).toContain("confirm (on Appointment): run by admin, staff\n");
  expect(shop.stdout).toContain("cancel (on Appointment): run by admin, staff\n");
  expect(shop.stdout).toContain(
    "  closed to its owner from 12h before its start: cancel, move and delete (closesChanges)\n",
  );
  // Ultra's bookings do not close: said, with the key that would.
  const ultra = captureIo();
  expect(await run(["validate", join(examples, "ultra"), "--explain"], ultra)).toBe(0);
  expect(ultra.stdout).toContain(
    "its owner cancels until 12h before its start, and can still move or delete it after that (by rule: closesChanges: true in occupies closes that too)",
  );

  // Places: the booking starter's are kept; without the key the way round is said, but not for
  // Ultra, whose reference is locked: nothing moves there.
  const booking = captureIo();
  expect(await run(["validate", join(examples, "booking"), "--explain"], booking)).toBe(0);
  expect(booking.stdout).toContain(
    "  closed to its owner from session.startsAt: delete, and a move to another session (closesChanges)\n",
  );
  const copy = tempDir();
  cpSync(join(examples, "booking"), copy, { recursive: true });
  const text = readFileSync(join(copy, "smithable.yml"), "utf8");
  writeFileSync(join(copy, "smithable.yml"), text.replace(/ +closesChanges: true.*\n/, ""));
  const open = captureIo();
  expect(await run(["validate", copy, "--explain"], open)).toBe(0);
  expect(open.stdout).toContain(
    "  its owner deletes it until session.startsAt, and can still move it to another session after that (by rule: closesChanges: true in capacity closes that too)\n",
  );
  expect(ultra.stdout).not.toContain("to another session");

  const dir = tempDir();
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: desk }\nmodels:\n  Ticket: { fields: { title: string!, status: open | closed } }\nactions:\n  close: { on: Ticket, set: { status: closed } }\npages:\n  tickets: { crud: Ticket, actions: [close] }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles:\n  admin: all\n  customer: { pages: all, create: [Ticket] }\n  guest: { pages: all, create: [Ticket], actions: none }\ndefaultRole: customer\n",
  );
  const desk = captureIo();
  expect(await run(["validate", dir, "--explain"], desk)).toBe(0);
  expect(desk.stdout).toContain("close (on Ticket): run by admin, the record's owner (customer)\n");
});

test("validate --explain says what a record's state locks and closes, and upgrade names a list it starts to close", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: 'smithable: 0.1\napp: { name: Hours }\nmodels:\n  Week:\n    fields:\n      title: { type: string!, locked: { status: approved } }\n      code: { type: string, locked: true }\n      status: open | approved | paid\n      days: { type: "Day[]", locked: { status: [approved, paid] } }\n  Day:\n    fields: { note: string!, week: Week! }\npages:\n  weeks: { crud: Week }\n',
  }).ir;
  const auth =
    ir &&
    validateAuth({ path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" }, ir)
      .auth;
  if (!ir || !auth) throw new Error("Invalid fixture");
  const said = explainSpec(ir, auth).split("\n");
  expect(said).toContain("  locked while status is approved: title (an action that sets one may)");
  expect(said).toContain("  locked once made: code (an action that sets one may)");
  expect(said).toContain(
    "  its days are closed while status is approved or paid: none is added, changed, moved or deleted, by anyone; an action that says so may",
  );
  const dir = tempDir("smithable-closed-");
  expect(newlyClosed(dir, ir)).toEqual([
    "New from this upgrade: while status is approved or paid, the days of Week are closed (locked in smithable.yml). No Day is added to them, changed, moved or deleted then, by anyone. Tell those who do so today to open the Week again first, or take the condition off the list.",
  ]);
  // Said once: an app made with the rule has met it.
  mkdirSync(join(dir, "src/generated"), { recursive: true });
  writeFileSync(join(dir, "src/generated/closed.server.ts"), "");
  expect(newlyClosed(dir, ir)).toEqual([]);
});

test("validate --explain says a reading view's sound, and that its turning may stop when the screen sleeps", async () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, "smithable.yml"),
    'smithable: 0.1\napp: { name: Tours }\nmodels:\n  Tour: { fields: { title: string!, stops: "Stop[]" } }\n  Stop: { fields: { tour: Tour!, text: text, voice: sound } }\npages:\n  tours: { crud: Tour }\n  stops: { crud: Stop }\n',
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const explained = async (read: string) => {
    writeFileSync(
      join(dir, "smithable.ux.yml"),
      `smithableUx: 0.1\npages:\n  tours: { record: { read: ${read} } }\n  stops: { table: { read: { sound: false } } }\n`,
    );
    const io = captureIo();
    expect(await run(["validate", dir, "--explain"], io)).toBe(0);
    return io.stdout;
  };
  const sleeps =
    "; the screen is not kept on, so a phone may go to sleep and the turning stop there\n";
  const kept = await explained("{ parts: stops, turn: sound }");
  expect(kept).toContain("sound voice (unsaid, by type), turn sound (said)");
  expect(kept).toContain("sound none (said), turn hand (unsaid)");
  expect(kept).not.toContain("go to sleep");
  for (const turn of ["sound", "timed"])
    expect(await explained(`{ parts: stops, turn: ${turn}, awake: false }`)).toContain(
      `awake false (said)${sleeps}`,
    );
  expect(await explained("{ parts: stops, awake: false }")).not.toContain("go to sleep");
});

test("validate explains a blocked action without rejecting the app", async () => {
  const dir = tempDir("required-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      stage: { type: draft | done, by: app, default: draft }
      reason: { type: string, locked: true, required: { stage: done } }
actions:
  finish: { on: Ticket, when: { stage: draft }, set: { stage: done } }
pages:
  desk: { crud: Ticket, actions: [finish] }
`,
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stdout).toContain("Ticket.reason — blocked");
  expect(io.stdout).toContain("explicit set");
  expect(io.stderr).toContain("finish → done");
});

test.each([
  ["light", "both", 1],
  ["both", "dark", 1],
  ["dark", "dark", 0],
] as const)(
  "validate warns where a page's theme (%s) and the app's (%s) differ in modes",
  async (page, app, warnings) => {
    const dir = join(tempDir(), "app");
    cpSync(join(examples, "painter"), dir, { recursive: true });
    mkdirSync(join(dir, "themes"));
    const palettes = themeNamed("modern");
    for (const [name, modes] of [
      ["ours", app],
      ["front", page],
    ] as const)
      writeFileSync(
        join(dir, "themes", `${name}.yml`),
        JSON.stringify({
          smithableTheme: "0.1",
          name,
          font: "Inter",
          radius: "4px",
          modes,
          ...(modes !== "dark" ? { light: palettes?.light } : {}),
          ...(modes !== "light" ? { dark: palettes?.dark } : {}),
        }),
      );
    writeFileSync(
      join(dir, "smithable.ux.yml"),
      "smithableUx: 0.1\ntheme:\n  preset: ours\npages:\n  home:\n    theme: { preset: front }\n",
    );
    const io = captureIo();
    expect(await run(["validate", dir], io)).toBe(0);
    expect(io.stderr.match(/The page home has the theme front/g) ?? []).toHaveLength(warnings);
  },
);

test("validate --explain lists the app's pages and calls for visitors and each role", async () => {
  const io = captureIo();
  expect(await run(["validate", join(examples, "api"), "--explain"], io)).toBe(0);
  const [visitors, admin, member, assistant] = io.stdout.split(/Role (?:admin|member|assistant)\n/);
  expect(visitors).toContain("Visitors\n");
  expect(visitors).not.toContain("page:team ");
  expect(admin).toContain("page:team ");
  expect(member).toContain("page:admin ");
  expect(member).not.toContain("page:admin/ask ");
  expect(member).toContain("DELETE /api/v1/tasks/$id");
  expect(assistant).not.toContain("DELETE /api/v1/tasks/$id");
  expect(assistant).toContain("GET /api/v1/tasks");
  expect(io.stdout).toContain("api:actions.complete");
  expect(io.stdout).not.toContain("function:actions.complete ");
});
