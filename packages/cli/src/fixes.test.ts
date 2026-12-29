import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import {
  affects,
  allFixes,
  type Fix,
  migrationConsequences,
  migrationKind,
  readFix,
} from "./fixes.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const examples = new URL("../../../examples/", import.meta.url).pathname;
const project = (name: string) => {
  const dir = tempDir(`smithable-fix-${name}-`);
  cpSync(join(examples, name), dir, { recursive: true });
  return dir;
};
const fix = (affects: Fix["affects"]): Fix => ({
  id: "x",
  title: "X.",
  severity: "fix",
  exposure: "none",
  introduced: "unknown",
  affects,
  migration: "none",
});

test("every fix file this engine carries is valid, and a broken one says what is wrong", () => {
  expect(allFixes().length).toBeGreaterThan(0);
  const read = readFix(
    "bad.yml",
    "id: other\nseverity: high\nmigration: some\nintroduced: yesterday\naffects:\n  features: [field:colour]\n  kit: [../server.mjs]\nextra: 1\n",
  );
  expect("errors" in read && read.errors).toEqual(
    expect.arrayContaining([
      'bad.yml: unknown key "extra"',
      'bad.yml: "title" is missing',
      'bad.yml: its id is "other"; the file must be fixes/other.yml',
      'bad.yml: "severity" is urgent, security, fix',
      'bad.yml: "migration" is none, additive, destructive',
      'bad.yml: "introduced" is an engine commit or "unknown"',
      'bad.yml: unknown feature "field:colour"',
      'bad.yml: a kit path is the app\'s, like src/kit/Upload.tsx: "../server.mjs"',
    ]),
  );
  expect(
    readFix(
      "none.yml",
      "id: none\ntitle: T.\nseverity: fix\nexposure: none\nintroduced: unknown\nmigration: none\n",
    ),
  ).toEqual({
    errors: ["none.yml: affects names no kit file, feature or package"],
  });
});

test("a fix may say what the owner must do themselves, in one sentence", () => {
  const base =
    "title: T.\nseverity: urgent\nexposure: Keys could have been read.\nintroduced: unknown\naffects:\n  features: [any]\nmigration: none\n";
  expect(
    readFix("keys.yml", `id: keys\n${base}owner_action: Rotate the app's API keys.\n`),
  ).toMatchObject({
    fix: { id: "keys", ownerAction: "Rotate the app's API keys." },
  });
  // Left out: nothing for the owner to do.
  expect(readFix("keys.yml", `id: keys\n${base}`)).not.toHaveProperty("fix.ownerAction");
  expect(readFix("keys.yml", `id: keys\n${base}owner_action: ""\n`)).toEqual({
    errors: ['keys.yml: "owner_action" is one plain sentence, or left out when there is none'],
  });
});

test("a fix affects an app by its kit files, packages or features, read from the spec alone", () => {
  const barbers = project("barbers");
  const crm = project("crm");
  expect(affects(barbers, fix({ features: ["section:outgoing"] }))).toMatchObject({
    answer: "yes",
  });
  expect(affects(project("records"), fix({ features: ["section:outgoing"] }))).toMatchObject({
    answer: "no",
  });
  expect(affects(crm, fix({ features: ["any"] }))).toMatchObject({ answer: "yes" });
  expect(affects(crm, fix({ features: ["field:reference"] }))).toMatchObject({ answer: "yes" });
  expect(affects(crm, fix({ features: ["page:crud"] }))).toMatchObject({ answer: "yes" });
  expect(affects(crm, fix({ features: ["auth:none"] }))).toMatchObject({ answer: "no" });
  expect(affects(project("product"), fix({ features: ["auth:none"] }))).toEqual({
    answer: "yes",
    reason: "The app has no sign-in.",
  });
  // A custom action only when its contract names what it touches.
  const touching = fix({ features: ["action:touches"] });
  expect(affects(crm, touching)).toMatchObject({ answer: "no" });
  const spec = join(crm, "smithable.yml");
  const before = readFileSync(spec, "utf8");
  expect(before).toContain("    custom: true\n");
  writeFileSync(
    spec,
    before.replace("    custom: true\n", "    custom: true\n    touches: { reads: [Customer] }\n"),
  );
  expect(affects(crm, touching)).toEqual({
    answer: "yes",
    reason: "The app has a custom action with touches.",
  });
  // A list only when a condition closes it.
  const closing = fix({ features: ["list:locked"] });
  writeFileSync(spec, before);
  expect(affects(crm, closing)).toMatchObject({ answer: "no" });
  const list = /^( +)orders: (Order\[\])(?= )/m;
  expect(before).toMatch(list);
  writeFileSync(
    spec,
    before.replace(list, '$1orders: { type: "$2", locked: { segment: enterprise } }'),
  );
  expect(affects(crm, closing)).toEqual({
    answer: "yes",
    reason: "The app has a list that is locked by a condition.",
  });
  writeFileSync(spec, before);
  mkdirSync(join(crm, "src", "kit"), { recursive: true });
  writeFileSync(join(crm, "src", "kit", "Upload.tsx"), "");
  expect(affects(crm, fix({ kit: ["src/kit/Upload.tsx"] }))).toEqual({
    answer: "yes",
    reason: "The app has src/kit/Upload.tsx.",
  });
  // No package.json to read: may be affected.
  expect(affects(crm, fix({ stack: ["better-auth"] }))).toMatchObject({ answer: "unknown" });
  writeFileSync(join(crm, "package.json"), `{ "packageManager": "pnpm@12.6.0" }`);
  expect(affects(crm, fix({ stack: ["pnpm"] }))).toEqual({
    answer: "yes",
    reason: "The app uses pnpm.",
  });
  expect(affects(crm, fix({ stack: ["pn"] }))).toMatchObject({ answer: "no" });
  writeFileSync(join(crm, "smithable.yml"), "app: [\n");
  expect(affects(crm, fix({ features: ["page:crud"] }))).toMatchObject({ answer: "unknown" });
});

/** The barbers example with this ux file, and one theme of its own when `theme` names it. */
const themed = (ux: string, theme?: string) => {
  const dir = project("barbers");
  writeFileSync(join(dir, "smithable.ux.yml"), `smithableUx: 0.1\n${ux}`);
  if (theme) {
    mkdirSync(join(dir, "themes"), { recursive: true });
    const mode = (background: string, foreground: string, primary: string) =>
      `{ background: "${background}", foreground: "${foreground}", primary: "${primary}" }`;
    writeFileSync(
      join(dir, "themes", `${theme}.yml`),
      `smithableTheme: 0.1\nlight: ${mode("#ffffff", "#111111", "#1d4ed8")}\ndark: ${mode("#111111", "#ffffff", "#93c5fd")}\n`,
    );
  }
  return dir;
};

test("a theme counts as the app's own or as one page's own, by the name the ux file gives", () => {
  const arcade = fix({ features: ["theme:arcade"] });
  const yes = { answer: "yes", reason: "The app has the arcade theme." };
  const answer = (ux: string, theme?: string) => affects(themed(ux, theme), arcade);
  expect(answer("theme: { preset: arcade }\n")).toEqual(yes);
  // The app's own still counts when its landing page has another.
  expect(
    answer("theme: { preset: arcade }\npages:\n  home: { theme: { preset: brass } }\n"),
  ).toEqual(yes);
  // One page only.
  expect(
    answer("theme: { preset: brass }\npages:\n  home: { theme: { preset: arcade } }\n"),
  ).toEqual(yes);
  // Neither.
  expect(
    answer("theme: { preset: brass }\npages:\n  home: { theme: { preset: modern } }\n"),
  ).toMatchObject({ answer: "no" });
  // A page theme that names no preset keeps the app's.
  const noPreset = "pages:\n  home: { theme: { density: compact } }\n";
  expect(answer(`theme: { preset: arcade }\n${noPreset}`)).toEqual(yes);
  expect(answer(`theme: { preset: brass }\n${noPreset}`)).toMatchObject({ answer: "no" });
  // A project's own theme, the app's or a page's: what its name looks like says nothing.
  expect(answer("theme: { preset: arcade-night }\n", "arcade-night")).toMatchObject({
    answer: "no",
  });
  expect(
    answer("pages:\n  home: { theme: { preset: arcade-night } }\n", "arcade-night"),
  ).toMatchObject({ answer: "no" });
  // A ux file that cannot be read may hold any theme.
  expect(answer("pages: [\n")).toMatchObject({ answer: "unknown" });
});

/** A story page and a list of sessions, with the pages each case puts in the site's frame and
 * opens to the public. */
const quay = ({ framed = ["about"], open = ["about", "sessions"], signIn = true } = {}) => {
  const dir = tempDir("smithable-fix-quay-");
  const file = (name: string, text: string) => writeFileSync(join(dir, name), text);
  file(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Quay }\nmodels:\n  Session: { fields: { startsAt: datetime } }\npages:\n  about: { sections: { story: { text: } } }\n  sessions: { crud: Session }\nnavigation:\n  main: [sessions]\n",
  );
  file(
    "smithable.auth.yml",
    signIn
      ? `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all }\npublic: { pages: [${open}], read: [Session] }\n`
      : "smithableAuth: 0.1\nsignIn: none\n",
  );
  const pages = framed.map((page) => `  ${page}: { frame: site }\n`).join("");
  file("smithable.ux.yml", `smithableUx: 0.1\n${pages && `pages:\n${pages}`}`);
  return dir;
};

test("frame:site is a page in the site's frame beside a workspace page a guest may open", () => {
  const sited = fix({ features: ["frame:site"] });
  expect(affects(quay(), sited)).toEqual({
    answer: "yes",
    reason:
      "The app has sign-in, a page in the site's frame and a workspace page a guest may open.",
  });
  // No page is in the site's frame.
  expect(affects(quay({ framed: [] }), sited)).toMatchObject({ answer: "no" });
  // Without sign-in there is no one to tell apart.
  expect(affects(quay({ signIn: false }), sited)).toMatchObject({ answer: "no" });
});

test("frame:site is not an app with only pages in the site's frame", () => {
  const dir = quay({ framed: ["about", "sessions"] });
  expect(affects(dir, fix({ features: ["frame:site"] }))).toMatchObject({ answer: "no" });
});

test("frame:site is not an app whose workspace pages are all private", () => {
  const dir = quay({ open: ["about"] });
  expect(affects(dir, fix({ features: ["frame:site"] }))).toMatchObject({ answer: "no" });
});

test("the fix ai-badge-one-mark reaches a project where one page only has arcade", async () => {
  const dir = themed("theme: { preset: brass }\npages:\n  home: { theme: { preset: arcade } }\n");
  const io = captureIo();
  expect(await run(["affected", "ai-badge-one-mark", "--json", "--dir", dir], io)).toBe(0);
  expect(JSON.parse(io.stdout)).toEqual({
    fix: "ai-badge-one-mark",
    answer: "yes",
    reason: "The app has the arcade theme.",
  });
});

test("smithable affected and fixes answer as JSON", async () => {
  const io = captureIo();
  expect(await run(["affected", "upload-receipts", "--json", "--dir", project("crm")], io)).toBe(0);
  expect(JSON.parse(io.stdout)).toMatchObject({ fix: "upload-receipts", answer: "no" });
  const list = captureIo();
  expect(await run(["fixes", "--json"], list)).toBe(0);
  expect(JSON.parse(list.stdout).fixes.map((f: Fix) => f.id)).toContain("upload-receipts");
  expect(await run(["affected", "nope"], captureIo())).toBe(2);
});

test("a migration only adds, or the build before it may not run on it", () => {
  expect(migrationKind([])).toBe("none");
  expect(
    migrationKind([
      "CREATE TABLE `note` (\n\t`id` integer PRIMARY KEY NOT NULL\n);\n--> statement-breakpoint\nALTER TABLE `customer` ADD `mobile` text;--> statement-breakpoint\nALTER TABLE `customer` ADD `level` integer DEFAULT 0 NOT NULL;--> statement-breakpoint\nCREATE INDEX `note_by` ON `note` (`id`);",
    ]),
  ).toBe("additive");
  expect(migrationKind(["ALTER TABLE `customer` ADD `code` text NOT NULL;"])).toBe("destructive");
  expect(migrationKind(["CREATE UNIQUE INDEX `u` ON `customer` (`email`);"])).toBe("destructive");
  expect(migrationKind(["ALTER TABLE `customer` ADD `age` integer CHECK (`age` > 0);"])).toBe(
    "destructive",
  );
  expect(migrationKind(["ALTER TABLE `customer` DROP COLUMN `notes`;"])).toBe("destructive");
  expect(migrationKind(["CREATE TABLE `copied` AS SELECT * FROM `customer`;"])).toBe("destructive");
  // A table with all the migrator writes in one: texts with any sign, checks, references, keys.
  const table =
    "CREATE TABLE `a` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`kind` text DEFAULT 'it''s; -- /* $x ?' NOT NULL,\n\t`by` text,\n\tPRIMARY KEY(`id`, `by`),\n\tFOREIGN KEY (`by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,\n\tCONSTRAINT \"kinds\" CHECK(\"a\".\"kind\" in ('x', 'y'))\n);";
  expect(migrationKind([table])).toBe("additive");
  // SQLite reads $p(/*) as one parameter, and in a table that is there already takes it.
  for (const hides of [
    "CREATE TABLE IF NOT EXISTS `t` (`v` CHECK($p(/*))); UPDATE `t` SET `v`=2; -- */",
    "CREATE TABLE IF NOT EXISTS `t` (`v` CHECK(@p(--))); UPDATE `t` SET `v`=2;\n);",
    "CREATE TABLE `t` (`v` text); UPDATE `u` SET `v` = (2);",
    "CREATE TABLE `t` (`v` text) /* `); UPDATE `u` SET `v` = (2);",
    "CREATE TABLE `t` ([a'] text); UPDATE `u` SET `v` = ('');",
  ])
    expect(migrationKind([hides]), hides).toBe("destructive");
  expect(migrationKind(['ALTER TABLE `t` ADD "default" text NOT NULL;'])).toBe("destructive");
  expect(migrationKind(['ALTER TABLE `t` ADD COLUMN "default" text NOT NULL;'])).toBe(
    "destructive",
  );
  expect(migrationKind(["ALTER TABLE `t` ADD `default` text DEFAULT '' NOT NULL;"])).toBe(
    "additive",
  );
  expect(migrationKind(["ALTER TABLE t ADD a text DEFAULT (1/0) NOT NULL;"])).toBe("destructive");
  for (const value of ["0", "-1", "''", "'a (b)'", "true"])
    expect(migrationKind([`ALTER TABLE t ADD a text DEFAULT ${value} NOT NULL;`])).toBe("additive");
  // A quoted word is part of the column's type, not the word itself.
  for (const column of ['a "default" TEXT NOT NULL', 'a text "default" x NOT NULL'])
    expect(migrationKind([`ALTER TABLE t ADD ${column};`]), column).toBe("destructive");
  // What is worked out when a record is written can refuse one that the build before writes.
  for (const statement of [
    "CREATE INDEX magnitude ON t (abs(id))",
    "CREATE INDEX `some` ON `t` (`id`) WHERE abs(id) > 1",
    "CREATE INDEX `some` ON `t` (1)",
    'CREATE INDEX `some` ON `t` ("no column")',
    "ALTER TABLE t ADD a integer DEFAULT (abs(1))",
    "ALTER TABLE t ADD a integer AS (abs(id))",
  ])
    expect(migrationKind([statement]), statement).toBe("destructive");
  for (const where of ["", " WHERE `t`.`gone` is null", ' WHERE "t"."gone" is not null'])
    expect(migrationKind([`CREATE INDEX \`some\` ON \`t\` (\`id\`,\`a\`)${where};`])).toBe(
      "additive",
    );
  // One that only looks the same beside it says nothing of another.
  const alike = ["CREATE INDEX `main.i` ON `t` (`1`);", "CREATE INDEX main.`i` ON `t` (1);"];
  expect(migrationKind([alike[0] ?? ""])).toBe("additive");
  expect(migrationKind([alike.join("--> statement-breakpoint\n")])).toBe("destructive");
  // SQLite's own names for a row's number, and its words for 1 and 0.
  for (const name of ["`true`", "`False`", "rowid", '"RowID"', "`_rowid_`", "COLUMN oid"])
    expect(migrationKind([`ALTER TABLE t ADD ${name} text;`]), name).toBe("destructive");
  expect(migrationKind(["ALTER TABLE t ADD rowid_note text;"])).toBe("additive");
  expect(migrationKind(["ALTER TABLE `t` ADD `a` text DEFAULT (NULL) NOT NULL;"])).toBe(
    "destructive",
  );
  // A text is no comment, and what follows it is a statement of its own.
  expect(migrationKind(["ALTER TABLE `t` ADD `a` text DEFAULT '--';"])).toBe("additive");
  expect(migrationKind(["ALTER TABLE `t` ADD `a` text DEFAULT '--'; DELETE FROM `t`;"])).toBe(
    "destructive",
  );
  expect(migrationKind(["CREATE TABLE `a` (`id` text DEFAULT '/*'); DROP TABLE `b`; -- */"])).toBe(
    "destructive",
  );
  expect(migrationKind(["CREATE TABLE `a` (`id` integer); -- new\nDROP TABLE `b`;"])).toBe(
    "destructive",
  );
  expect(migrationKind(["ALTER TABLE `t` ADD COLUMN `a` text, DROP COLUMN `b`;"])).toBe(
    "destructive",
  );
  expect(
    migrationKind([
      "PRAGMA foreign_keys=OFF;--> statement-breakpoint\nCREATE TABLE `__new_customer` (`id` integer);",
    ]),
  ).toBe("destructive");
});

test("a destructive migration says what it loses, in words, never a value", () => {
  const table = (name: string, columns: Record<string, { type: string; notNull?: boolean }>) => ({
    name,
    columns: Object.fromEntries(Object.entries(columns).map(([c, v]) => [c, { name: c, ...v }])),
  });
  const before = {
    tables: {
      orders: table("orders", {
        id: { type: "integer" },
        note: { type: "text" },
        total: { type: "integer" },
        code: { type: "text" },
      }),
      tips: table("tips", { id: { type: "integer" } }),
    },
  };
  const after = {
    tables: {
      orders: table("orders", {
        id: { type: "integer" },
        total: { type: "text" },
        code: { type: "text", notNull: true },
      }),
    },
  };
  expect(migrationConsequences(before, after)?.map((c) => c.says)).toEqual([
    "The table tips is removed, with all its records.",
    "The column note of orders is removed, with its values.",
    "The column total of orders changes from integer to text: values that do not convert are lost.",
    "The column code of orders becomes required: records without a value stop the update.",
  ]);
  // Nothing found is not "loses nothing": none, so the service keeps it held.
  expect(migrationConsequences(after, after)).toBeUndefined();
  const unique = {
    tables: {
      orders: {
        ...after.tables.orders,
        indexes: { orders_code: { name: "orders_code", columns: ["code"], isUnique: true } },
      },
    },
  };
  expect(migrationConsequences(after, unique)?.map((c) => c.says)).toEqual([
    "orders's code must now be unique: records that share a value stop the update.",
  ]);
});
