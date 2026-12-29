// Stand-ins for an app's database packages in tests, by their path in node_modules: node:sqlite for
// better-sqlite3, the migrator's own reading of the files, and a drizzle-kit that adds and drops
// columns of a schema given as `tables` (undo-forward.test.ts, upgrade-records.test.ts).
export const STUBS: Record<string, string> = {
  "better-sqlite3/package.json": '{"name":"better-sqlite3","main":"index.js"}',
  "better-sqlite3/index.js": `const { DatabaseSync } = require("node:sqlite");
module.exports = class {
  constructor(file, o = {}) { this.db = new DatabaseSync(file, { readOnly: !!o.readonly, timeout: 5000 }); }
  pragma(s) { return this.db.prepare("PRAGMA " + s).all(); }
  exec(s) { globalThis.running?.(s); this.db.exec(s); return this; }
  prepare(s) {
    // As the package itself, which takes a numbered parameter for a named one.
    if (/\\?\\d/.test(s)) throw new RangeError("Too many parameter values were provided");
    const q = this.db.prepare(s);
    return { all: (...a) => q.all(...a), get: (...a) => q.get(...a), run: (...a) => q.run(...a),
      iterate: (...a) => q.iterate(...a),
      pluck: () => ({ all: (...a) => q.all(...a).map((r) => Object.values(r)[0]), iterate: (...a) => q.all(...a).map((r) => Object.values(r)[0]) }) };
  }
  function(...a) { this.db.function(...a); }
  transaction(run) {
    const within = (begin) => () => { this.db.exec(begin); try { run(); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; } };
    return Object.assign(within("BEGIN"), { immediate: within("BEGIN IMMEDIATE") });
  }
  close() { this.db.close(); }
};`,
  "drizzle-orm/package.json": JSON.stringify({
    name: "drizzle-orm",
    exports: {
      "./better-sqlite3": "./index.js",
      "./migrator": "./migrator.js",
    },
  }),
  "drizzle-orm/index.js": "exports.drizzle = (db) => db;",
  "drizzle-orm/migrator.js": `const fs = require("node:fs"), { createHash } = require("node:crypto");
exports.readMigrationFiles = ({ migrationsFolder: f }) =>
  JSON.parse(fs.readFileSync(f + "/meta/_journal.json", "utf8")).entries.map((e) => {
    const text = fs.readFileSync(f + "/" + e.tag + ".sql", "utf8");
    return { sql: text.split("--> statement-breakpoint"), folderMillis: e.when, hash: createHash("sha256").update(text).digest("hex") };
  });`,
  "drizzle-kit/package.json": '{"name":"drizzle-kit","exports":{"./api":"./api.js"}}',
  "drizzle-kit/api.js": `let n = 0;
exports.generateSQLiteDrizzleJson = async (s, prevId) => ({ version: "6", dialect: "sqlite", id: "id" + ++n, prevId, tables: s.tables, views: {}, enums: {}, _meta: { tables: {}, columns: {} }, internal: {} });
exports.generateSQLiteMigration = async (from, to) => Object.entries(to.tables).flatMap(([t, { columns }]) => {
  const had = from.tables[t].columns;
  const list = Object.keys(columns);
  if (list.some((c) => had[c] && (had[c].notNull !== columns[c].notNull || had[c].type !== columns[c].type))) {
    const cols = list.map((c) => '"' + c + '"').join(", ");
    return ["CREATE TABLE \`__new_" + t + "\` (\\n" + list.map((c) => "\\t\`" + c + "\` " + (c === "id" ? "integer PRIMARY KEY NOT NULL" : columns[c].type + (columns[c].notNull ? " NOT NULL" : ""))).join(",\\n") + "\\n);\\n",
      "INSERT INTO \`__new_" + t + "\`(" + cols + ") SELECT " + cols + " FROM \`" + t + "\`;", "DROP TABLE \`" + t + "\`;", "ALTER TABLE \`__new_" + t + "\` RENAME TO \`" + t + "\`;"];
  }
  return [
    ...Object.keys(had).filter((c) => !columns[c]).map((c) => "ALTER TABLE \`" + t + "\` DROP COLUMN \`" + c + "\`;"),
    ...Object.values(columns).filter((c) => !had[c.name]).map((c) => "ALTER TABLE \`" + t + "\` ADD \`" + c.name + "\` text" + (c.notNull ? " NOT NULL" : "") + ";"),
  ];
});`,
  "@tanstack/router-cli/package.json": '{"name":"@tanstack/router-cli"}',
  "@tanstack/router-generator/package.json":
    '{"name":"@tanstack/router-generator","type":"module","exports":{".":{"import":"./index.js"},"./package.json":"./package.json"}}',
  "@tanstack/router-generator/index.js":
    "export const getConfig = (c) => c;\nexport class Generator { async run() {} }\n",
};
