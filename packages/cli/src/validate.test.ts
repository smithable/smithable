import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const examples = new URL("../../../examples/", import.meta.url).pathname;

test("validate accepts a directory and summarizes a valid spec", async () => {
  const io = captureIo();
  const path = join(examples, "crm");
  expect(await run(["validate", path], io)).toBe(0);
  // The verdict first; then the notes (advice, with the operation that does it), the starter's one.
  expect(
    io.stdout.startsWith(`${join(path, "smithable.yml")} is valid: 3 models, 5 pages.\n`),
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
  expect(io.stderr).toBe(`No spec found at ${join(dir, "smithable.yml")}.\n`);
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
    fields: { name: string!, before: picture, photos: pictures }
pages:
  projects: { crud: Project }
  shots: { crud: Project }
`,
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  projects:\n    table: { view: cards }\n  shots:\n    table: { view: cards, cover: photos, open: picture }\n",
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
});

test("validate says why a map shows the link alone, and --explain names each map's source (T2008)", async () => {
  const dir = tempDir("smithable-contact-map-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Shop }
models:
  Message:
    fields: { name: string!, text: text! }
pages:
  home:
    route: /
    landing:
      contact: { form: Message }
`,
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  home:\n    sections:\n      contact: { map: true }\n",
  );
  writeFileSync(
    join(dir, "smithable.content.yml"),
    'smithableContent: 0.1\npages:\n  home:\n    contact: { address: "Storgatan 1", at: { lat: 60.1, lon: 19.9 } }\n',
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(io.stderr).toContain(
    "warning  The map of contact on home shows the address and its link alone: its point is not confirmed.",
  );
  expect(io.stdout).toContain(
    "Map of contact on home: the address and its link alone, because its point is not confirmed; to show the map, confirm the point (setContactPlace <page> <section> <lat> <lon>).",
  );
});

test("a map file is read only inside the project's map folder, and not past the ceiling (T2008)", async () => {
  const { projectFile } = await import("./validate.js");
  const dir = tempDir("smithable-map-files-");
  const outside = tempDir("smithable-map-outside-");
  writeFileSync(join(outside, "secret.json"), "{}");
  mkdirSync(join(dir, "assets/maps/contact"), { recursive: true });
  writeFileSync(join(dir, "assets/maps/contact/a.json"), "{}");
  symlinkSync(join(outside, "secret.json"), join(dir, "assets/maps/contact/b.json"));
  writeFileSync(join(dir, "assets/maps/contact/big.json"), Buffer.alloc(4 * 1024 * 1024 + 1));
  const read = projectFile(dir);
  expect(read("assets/maps/contact/a.json")).toMatchObject({ text: "{}", bytes: 2 });
  expect(read("assets/maps/contact/b.json")).toBeUndefined();
  expect(read("assets/maps/contact/../../../smithable.yml")).toBeUndefined();
  expect(read("assets/maps/contact/big.json")).toEqual({
    text: "",
    bytes: 4 * 1024 * 1024 + 1,
    sha256: "",
  });
  expect(read("assets/maps/contact/none.json")).toBeUndefined();
});
