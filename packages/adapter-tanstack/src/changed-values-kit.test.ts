// What a published app says a migration takes from the values saved in it (db/changed-values.ts),
// with the lines and statements the migrations are written with, on a real SQLite database.
import { DatabaseSync } from "node:sqlite";
import type { FieldIR, ScalarType } from "@smithable/core";
import { expect, test } from "vitest";
import { convertedValue, valueCheck } from "./convert-values.js";
import {
  type ColumnConversion,
  type ColumnFill,
  changeLines,
  choiceValueSql,
  convertColumns,
  fillColumns,
} from "./migrations.js";

interface Column {
  now: string;
  before: string;
  saved: string;
}
interface Step {
  statements: string[];
  columns: Column[];
}
interface Loss {
  name: string;
  n: number;
  mark: string;
}
interface Followed {
  watch(step: Step): () => void;
  losses(
    was: DatabaseSync,
    names: Map<string, string>,
    goes: string[],
    known: string[],
  ): { deletes: Loss[]; changes: Loss[] };
}
// Kit code is no project of its own here: it is loaded by path, as the other kit tests do.
const path: string = "../templates/src/db/changed-values.ts";
const { changedValues, plain } = (await import(path)) as {
  plain(name: string): string;
  changedValues(db: DatabaseSync, steps: Step[]): Followed;
};

type Value = string | number | null;
const TIMES = "created_at integer DEFAULT 0, updated_at integer DEFAULT 0";
const field = (type: string, required = false) =>
  ({ name: "due", required, type: { kind: "scalar", name: type as ScalarType } }) as FieldIR;

function app(type: string, values: Value[]) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE cases (id integer PRIMARY KEY, due ${type}, ${TIMES})`);
  for (const value of values) db.prepare("INSERT INTO cases (due) VALUES (?)").run(value);
  return db;
}
/** The field's change of type as a migration has it, the table rebuilt with the column's new type. */
function migration(from: FieldIR, to: FieldIR, type: string, fill?: string): string[] {
  const change: ColumnConversion = {
    table: "cases",
    column: "due",
    value: convertedValue(from, to, '"due"') ?? '"due"',
  };
  const check = valueCheck(from, to);
  if (check) change.check = check;
  const fills: ColumnFill[] = to.required
    ? [{ table: "cases", column: "due", ...(fill === undefined ? {} : { value: fill }) }]
    : [];
  const [sql = ""] = convertColumns(
    [
      fillColumns(
        `CREATE TABLE \`__new_cases\` (\n\t\`id\` integer PRIMARY KEY,\n\t\`due\` ${type}${to.required ? " NOT NULL" : ""},\n\t${TIMES}\n);\nINSERT INTO \`__new_cases\`("id", "due") SELECT "id", "due" FROM \`cases\`;DROP TABLE \`cases\`;ALTER TABLE \`__new_cases\` RENAME TO \`cases\`;`,
        fills,
      ),
    ],
    [change],
    fills,
  );
  return [changeLines([change], fills) + sql];
}
const columns = (...names: string[]) =>
  [...names, "cases.id", "cases.updated_at"].map((now) => ({ now, before: now, saved: now }));
const same = (columns: Column[]) =>
  new Map(
    columns.flatMap(({ now, saved }) => [
      [now.split(".")[0] ?? "", saved.split(".")[0] ?? ""],
      [now, saved],
    ]),
  );
/** What the migrations take: `deletes` for what is gone, `changes` (with ~) for what was made into something else. */
const run = (
  db: DatabaseSync,
  migrations: string[][],
  ran = columns("cases.due"),
  goes: string[] = [],
): Loss[] =>
  follow(
    db,
    migrations.map((statements) => ({ statements, columns: ran })),
    goes,
  );
function follow(db: DatabaseSync, steps: Step[], goes: string[] = []): Loss[] {
  // As another connection reads it while the migrations' transaction is open.
  const was = new DatabaseSync(":memory:");
  was.deserialize(db.serialize());
  db.exec("BEGIN IMMEDIATE");
  try {
    // As the app's own start writes a name.
    const key = (name: string) => name.split(".").map(plain).join(".");
    const keyed = steps.map(({ statements, columns }) => ({
      statements,
      columns: columns.map((c) => ({
        now: key(c.now),
        before: key(c.before),
        saved: key(c.saved),
      })),
    }));
    const values = changedValues(db, keyed);
    for (const step of keyed) {
      const check = values.watch(step);
      for (const statement of step.statements) db.exec(statement);
      check();
    }
    const { deletes, changes } = values.losses(
      was,
      same((keyed.at(-1)?.columns ?? []).filter((c) => !goes.map(key).includes(c.saved))),
      goes.map(key),
      goes.map(key),
    );
    db.exec("COMMIT");
    return [...deletes, ...changes.map((c) => ({ ...c, name: `~${c.name}` }))].map((c) => ({
      ...c,
      name: decodeURIComponent(c.name),
    }));
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    was.close();
  }
}
const without = (lost: ReturnType<typeof run>) => lost.map(({ name, n }) => [name, n]);
const due = (db: DatabaseSync) =>
  db
    .prepare("SELECT due FROM cases ORDER BY id")
    .all()
    .map((row) => row.due);

test("integer to decimal counts only integers SQLite cannot represent exactly", () => {
  const db = app("integer", []);
  try {
    db.exec(
      "INSERT INTO cases (due) VALUES (9007199254740993), (9007199254740992), (9007199254740994)",
    );
    expect(without(run(db, [migration(field("int"), field("decimal"), "real")]))).toEqual([
      ["~cases.due", 1],
    ]);
    expect(due(db)).toEqual([9007199254740992, 9007199254740992, 9007199254740994]);
  } finally {
    db.close();
  }
});

test("a value that fits is kept without a word, 0 and nothing with it", () => {
  const db = app("text", ["8", "0", "", null]);
  expect(run(db, [migration(field("string"), field("int"), "integer")])).toEqual([]);
  expect(due(db)).toEqual([8, 0, null, null]);
});

test("a loss is found behind a value that is filled in", () => {
  // One value is there before and one after, so the totals say that nothing went.
  const db = app("text", ["many", null, "8"]);
  const change = migration(field("string"), field("int", true), "integer", "8");
  expect(without(run(db, [change]))).toEqual([["~cases.due", 1]]);
  expect(due(db)).toEqual([8, 8, 8]);
});

test("a yes is for these records and what they had: another value or another record is another", () => {
  const change = migration(field("string"), field("int"), "integer");
  const mark = (values: Value[]) => run(app("text", values), [change])[0]?.mark;
  const asked = mark(["8", "many"]);
  expect(asked).toMatch(/^[0-9a-f]{8}$/);
  expect(mark(["9", "many"])).toBe(asked);
  expect(mark(["8", "some"])).not.toBe(asked);
  expect(mark(["many", "8"])).not.toBe(asked);
  expect(mark(["8", "many", "few"])).not.toBe(asked);
});

test("a required field with nothing to put in it stops the start, before the losses are asked about", () => {
  const db = app("text", ["8", "many"]);
  expect(() => run(db, [migration(field("string"), field("int", true), "integer")])).toThrow(
    "This version needs a value in cases.due that 1 record does not have",
  );
});

test("a change and its undo with another between them: what the first took is still counted", () => {
  const db = app("text", ["8", "many", "0401"]);
  const lost = run(db, [
    migration(field("string"), field("int"), "integer"),
    ["ALTER TABLE `cases` ADD `note` text;"],
    migration(field("int"), field("string"), "text"),
  ]);
  expect(without(lost)).toEqual([["~cases.due", 2]]);
  expect(due(db)).toEqual(["8", null, "401"]);
});

const choices = (moves: [string, string][]) => {
  const values = moves.map(([from, to]) => ({ model: "Case", field: "due", from, to }));
  const [first = "", ...rest] = values.map((v) => choiceValueSql(v.model, v.field, v.from, v.to));
  return [changeLines([], [], values) + first, ...rest];
};
test.each([
  ["a new name for a value", [["high", "urgent"]], ["high", "low"], 0],
  ["a value that joins one others have", [["high", "low"]], ["high", "high", "low"], 2],
  ["a value that joins one nobody has", [["high", "mid"]], ["high", "low"], 0],
  [
    "two that become one",
    [
      ["high", "urgent"],
      ["mid", "urgent"],
    ],
    ["high", "mid", "low"],
    2,
  ],
  [
    "two of which only one is used",
    [
      ["high", "urgent"],
      ["mid", "urgent"],
    ],
    ["high", "low"],
    0,
  ],
  ["a value that is cleared", [["high", ""]], ["high", "low", null], 1],
  [
    "two that change places",
    [
      ["high", "low"],
      ["low", "high"],
    ],
    ["high", "low"],
    1,
  ],
] as [string, [string, string][], Value[], number][])("a choice: %s", (_, moves, values, n) => {
  expect(without(run(app("text", values), [choices(moves)]))).toEqual(n ? [["~cases.due", n]] : []);
});

test("a migration from before the lines: every value that is not as it was counts", () => {
  const [change = ""] = migration(field("string"), field("int"), "integer");
  const unsaid = change.replace(/^-- Changes .*\n/, "");
  expect(unsaid).not.toBe(change);
  expect(without(run(app("text", ["8", "0", "many", "0401", "", null]), [[unsaid]]))).toEqual([
    ["cases.due", 1],
    ["~cases.due", 1],
  ]);
  // An amount is an integer too: 8 becomes 800 where it stands, and nothing is rebuilt.
  const amount = [
    "UPDATE `cases` SET `due` = CASE WHEN typeof(`due`) IN ('integer', 'real') THEN `due` * 100 END WHERE `due` IS NOT NULL;",
  ];
  expect(without(run(app("integer", [8, 0]), [amount]))).toEqual([["~cases.due", 1]]);
});

test("a rebuild that changes no value, asks nothing", () => {
  const [change = ""] = migration(field("string"), field("email", true), "text", "'none'");
  expect(run(app("text", ["a@b.example", null]), [[change]])).toEqual([]);
});

test("a column renamed on the way is said by the name the saved records have it under", () => {
  const db = app("text", ["8", "many"]);
  const change = migration(field("string"), field("int"), "integer").map((s) =>
    s.replaceAll("cases", "jobs"),
  );
  const statements = [
    "ALTER TABLE `cases` RENAME TO `jobs`;",
    "ALTER TABLE `jobs` RENAME COLUMN `due` TO `until`;",
  ];
  const back = ["ALTER TABLE `jobs` RENAME COLUMN `until` TO `due`;", ...change];
  const ran = (now: string, before: string) => [
    { now, before, saved: "cases.due" },
    ...["id", "updated_at"].map((c) => ({
      now: `jobs.${c}`,
      before: before.replace(/\.\w+/, `.${c}`),
      saved: `cases.${c}`,
    })),
  ];
  const steps = [
    { statements, columns: ran("jobs.until", "cases.due") },
    { statements: back, columns: ran("jobs.due", "jobs.until") },
  ];
  expect(without(follow(db, steps))).toEqual([["~cases.due", 1]]);
});

test("what cannot be checked is refused", () => {
  const broken = migration(field("string"), field("int"), "integer").map((s) =>
    s.replace(/"lost":"/, '"lost":"nowhere = 1 AND '),
  );
  expect(() => run(app("text", ["8"]), [broken])).toThrow(
    "What this version does to the values in cases.due could not be checked. Nothing has changed yet.",
  );
});

test("the accounts' own table, whose ids are texts, can be rebuilt", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE user (id text PRIMARY KEY, name text, updated_at integer)");
  db.exec("INSERT INTO user VALUES ('a1', 'Liv', 0), ('b2', 'Oskar', 0)");
  const rebuilt = [
    "CREATE TABLE `__new_user` (id text PRIMARY KEY, name text, updated_at integer);",
    "INSERT INTO `__new_user` SELECT id, CASE WHEN id = 'a1' THEN name END, updated_at FROM `user`;",
    "DROP TABLE `user`;",
    "ALTER TABLE `__new_user` RENAME TO `user`;",
  ];
  const ran = ["user.id", "user.name", "user.updated_at"].map((now) => ({
    now,
    before: now,
    saved: now,
  }));
  expect(without(run(db, [rebuilt], ran))).toEqual([["user.name", 1]]);
});

const ROWS = ["8", "9"] as Value[];
test.each([
  ["written another way", "UPDATE OR REPLACE cases SET due = 'new' WHERE id = 1", "~cases.due"],
  [
    "by a trigger",
    "CREATE TRIGGER t AFTER INSERT ON cases BEGIN UPDATE cases SET due = 'x' WHERE id = 1; END; INSERT INTO cases (due) VALUES ('10')",
    "~cases.due",
  ],
  [
    "for another record",
    "DELETE FROM cases WHERE id = 1; INSERT INTO cases (id, due) VALUES (3, '8')",
    "cases",
  ],
  ["with REPLACE", "REPLACE INTO cases (id, due) VALUES (1, NULL)", "cases.due"],
])("a change of the owner's own, %s, is found though the totals are the same", (_, sql, name) => {
  expect(without(run(app("text", ROWS), [[sql]]))).toEqual([[name, 1]]);
});

test("a list of nothing written as a text is a text where the field is one", () => {
  const cleared = "UPDATE cases SET due = NULL WHERE id = 1";
  expect(without(run(app("text", ["[]", ""]), [[cleared]]))).toEqual([["cases.due", 1]]);
});

test("what one migration says of a column does not cover what another does to it", () => {
  const change = migration(field("string"), field("int"), "integer");
  const own = ["UPDATE cases SET due = 9 WHERE id = 1"];
  expect(without(run(app("text", ["8", "7"]), [change, own]))).toEqual([["~cases.due", 1]]);
  expect(without(run(app("text", ["8", "7"]), [own, change]))).toEqual([["~cases.due", 1]]);
});

test("a yes is for the value that was saved, not for what a change on the way made of it", () => {
  const steps = [
    migration(field("string"), field("int"), "integer"),
    migration(field("int"), field("date"), "text"),
  ];
  const mark = (value: string) => run(app("text", [value]), steps)[0]?.mark;
  expect(mark("8")).toMatch(/^[0-9a-f]{8}$/);
  expect(mark(" 8 ")).not.toBe(mark("8"));
});

test("whole numbers no text of the app can tell apart have marks of their own", () => {
  const mark = (value: string) => {
    const db = app("integer", []);
    db.exec(`INSERT INTO cases (due) VALUES (${value})`);
    return run(db, [["UPDATE cases SET due = NULL"]])[0]?.mark;
  };
  expect(mark("9007199254740993")).not.toBe(mark("9007199254740992"));
});

test("a table called both, or as a word of SQL, is looked at as any other", () => {
  for (const table of ["both", "order"]) {
    const db = app("text", ["8", "many"]);
    db.exec(`ALTER TABLE cases RENAME TO "${table}"`);
    const change = migration(field("string"), field("int"), "integer").map((s) =>
      s.replaceAll("cases", table),
    );
    const ran = ["due", "id", "updated_at"].map((column) => {
      const name = `${table}.${column}`;
      return { now: name, before: name, saved: name };
    });
    expect(without(run(db, [change], ran))).toEqual([[`~${table}.due`, 1]]);
  }
});

test("a table without an id is told by its totals, and its mark is of all that is there", () => {
  const mark = (value: string) => {
    const db = app("text", []);
    db.exec(
      `CREATE TABLE tags (name text, colour text); INSERT INTO tags VALUES ('${value}', 'red'), ('b', NULL)`,
    );
    const ran = ["tags.name", "tags.colour"].map((now) => ({ now, before: now, saved: now }));
    return run(db, [["DELETE FROM tags WHERE colour = 'red'"]], ran);
  };
  expect(without(mark("a"))).toEqual([
    ["tags", 1],
    ["tags.name", 1],
    ["tags.colour", 1],
  ]);
  expect(mark("a")[0]?.mark).not.toBe(mark("c")[0]?.mark);
});

test("an amount finer than a cent is cut, and noon before 1970 is no time that is lost", () => {
  const cents = migration(field("decimal"), field("money"), "integer");
  expect(without(run(app("real", [1.000000001, 72.55, 0.1]), [cents]))).toEqual([
    ["~cases.due", 1],
  ]);
  const days = migration(field("datetime"), field("date"), "text");
  expect(without(run(app("integer", [-43200000, 43200000, -1]), [days]))).toEqual([
    ["~cases.due", 1],
  ]);
});

test("records that no id tells apart are told by the totals", () => {
  const db = app("text", []);
  db.exec(
    "CREATE TABLE tags (id integer, name text); INSERT INTO tags VALUES (1, 'a'), (1, 'b'), (NULL, 'c')",
  );
  const ran = ["tags.id", "tags.name"].map((now) => ({ now, before: now, saved: now }));
  expect(without(run(db, [["DELETE FROM tags WHERE name = 'b'"]], ran))).toEqual([
    ["tags", 1],
    ["tags.id", 1],
    ["tags.name", 1],
  ]);
});

test("one statement that hides another in a comment or a name is not taken for a harmless one", () => {
  for (const sql of [
    "ALTER TABLE cases/**/ADD/**/note;DELETE/**/FROM/**/cases;-- ADD",
    "ALTER TABLE cases ADD note text; DELETE FROM cases",
    "/* ALTER TABLE cases ADD note */ DELETE FROM cases",
  ])
    expect(without(run(app("text", ["8"]), [[sql]]))).toEqual([["cases", 1]]);
});

test("a column that is gone counts, however the statement that took it wrote its name", () => {
  const db = app("text", ["8", null]);
  db.exec(`ALTER TABLE cases ADD "old price" integer`);
  db.exec(`UPDATE cases SET "old price" = 42`);
  const ran = columns("cases.due", "cases.old price");
  expect(without(run(db, [[`ALTER TABLE cases DROP COLUMN "old price"`]], ran))).toEqual([
    ["cases.old price", 2],
  ]);
});

test("a record taken out and put in again between two migrations has lost what it had", () => {
  const change = migration(field("string"), field("int"), "integer");
  const steps = (due: string) => [
    change,
    ["DELETE FROM cases WHERE id = 1"],
    [`INSERT INTO cases (id, due) VALUES (1, ${due})`],
  ];
  expect(without(run(app("text", ["8", "9"]), steps("NULL")))).toEqual([["~cases.due", 1]]);
  expect(without(run(app("text", ["8", "9"]), steps("7")))).toEqual([["~cases.due", 1]]);
  // One that stays away is said as a record, not once more as a value.
  expect(without(run(app("text", ["8", "9"]), steps("7").slice(0, 2)))).toEqual([["cases", 1]]);
});

test("a trash that goes is marked by the records in it, and an empty time is no trash", () => {
  const mark = (name: string) => {
    const db = app("text", [name, "in use", "in use"]);
    db.exec("ALTER TABLE cases ADD deleted_at integer");
    db.exec("UPDATE cases SET deleted_at = CASE id WHEN 1 THEN 5 WHEN 2 THEN '' END");
    const sql = ["DELETE FROM cases WHERE id < 3", "ALTER TABLE cases DROP COLUMN deleted_at"];
    return run(db, [sql], columns("cases.due", "cases.deleted_at"), ["cases.deleted_at"]);
  };
  expect(without(mark("a"))).toEqual([
    ["cases.deleted_at", 1],
    ["cases", 1],
  ]);
  expect(mark("a")[0]?.mark).toBe(mark("a")[0]?.mark);
  expect(mark("a")[0]?.mark).not.toBe(mark("b")[0]?.mark);
});

test("a mark is of the whole text, past a character 0 in it", () => {
  const mark = (end: string) => {
    const db = app("text", []);
    db.exec(`INSERT INTO cases (due) VALUES ('abc' || char(0) || '${end}')`);
    return run(db, [["UPDATE cases SET due = NULL"]])[0]?.mark;
  };
  expect(mark("first")).not.toBe(mark("second"));
});

test("records whose numbers are too large to be read as they are, are told by the totals", () => {
  const big = () => {
    const db = app("text", []);
    db.exec("INSERT INTO cases (id, due) VALUES (9007199254740992, 'a'), (9007199254740993, 'b')");
    return db;
  };
  const [rebuilt = ""] = migration(field("string"), field("email"), "text");
  expect(run(big(), [[rebuilt]])).toEqual([]);
  expect(without(run(big(), [["UPDATE cases SET due = NULL WHERE due = 'a'"]]))).toEqual([
    ["cases.due", 1],
  ]);
});

test("values changed in a table that loses its times are asked about too", () => {
  const sql = ["UPDATE cases SET due = 'x'", "ALTER TABLE cases DROP COLUMN updated_at"];
  const db = app("text", ["8"]);
  db.exec("UPDATE cases SET updated_at = NULL");
  expect(without(run(db, [sql], columns("cases.due")))).toEqual([["~cases.due", 1]]);
});

test("nothing written in a field that becomes required, does not stop the start", () => {
  const db = app("text", ["8", "", null]);
  expect(run(db, [migration(field("string"), field("int", true), "integer")])).toEqual([]);
  expect(due(db)).toEqual([8, null, null]);
});

test("a record whose id changes is gone with all it held, though the totals say one record", () => {
  const db = app("text", ["8", "9"]);
  const own = [
    "DELETE FROM cases WHERE id = 1",
    "UPDATE cases SET id = 3, due = NULL WHERE id = 2",
  ];
  expect(without(run(db, [own]))).toEqual([["cases", 2]]);
});

test("a name is the same in capitals, as it is to SQLite", () => {
  const db = app("text", ["8", "many"]);
  db.exec("ALTER TABLE cases RENAME TO other; ALTER TABLE other RENAME TO Cases");
  const change = migration(field("string"), field("int"), "integer").map((s) =>
    s.replaceAll("`cases`", "`Cases`"),
  );
  expect(without(run(db, [change]))).toEqual([["~cases.due", 1]]);
});

test("records are told apart by an id that is unique, key or not", () => {
  const db = app("text", ["8", null]);
  const own = [
    `CREATE TABLE other (id integer UNIQUE NOT NULL, due text, ${TIMES})`,
    "INSERT INTO other SELECT * FROM cases",
    "DROP TABLE cases",
    "ALTER TABLE other RENAME TO cases",
    "UPDATE cases SET due = CASE id WHEN 2 THEN '9' END",
  ];
  expect(without(run(db, [own]))).toEqual([["cases.due", 1]]);
});

test("a yes to a column of records without an id is for all of what they hold", () => {
  const mark = (first: string | null, second: string | null) => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE tags (name text, colour text)");
    const add = db.prepare("INSERT INTO tags VALUES (?, ?)");
    add.run("a", first);
    add.run("b", second);
    const drop = [["ALTER TABLE tags DROP COLUMN colour"]];
    return run(db, drop, columns("tags.name", "tags.colour"), ["tags.colour"]);
  };
  const [asked, moved] = [mark("red", null), mark(null, "red")];
  expect(without(asked)).toEqual([["tags.colour", 1]]);
  expect(without(moved)).toEqual([["tags.colour", 1]]);
  expect(moved[0]?.mark).not.toBe(asked[0]?.mark);
});

test("a value an earlier migration of the same start cleared is missing for a field then required", () => {
  const both = (values: Value[]) =>
    run(app("text", values), [
      migration(field("string"), field("int"), "integer"),
      migration(field("int"), field("money", true), "integer"),
    ]);
  expect(() => both(["8", "many"])).toThrow(
    "This version needs a value in cases.due that 1 record does not have",
  );
  // One that never had a value is asked for in its form, as ever.
  expect(both(["8", null])).toEqual([]);
});

test("a decimal beyond what an amount can hold is no value, never the largest number there is", () => {
  const db = app("real", [1e20, 8.5]);
  const change = migration(field("decimal"), field("money"), "integer");
  expect(without(run(db, [change]))).toEqual([["~cases.due", 1]]);
  expect(due(db)).toEqual([null, 850]);
});

test("what a migration put in itself, and the next one converts, was nobody's", () => {
  const own = [
    "INSERT INTO cases (id, due) VALUES (10, 'many')",
    "UPDATE cases SET due = 'some' WHERE id = 2",
  ];
  const change = migration(field("string"), field("int"), "integer");
  expect(run(app("text", ["8", null]), [own, change])).toEqual([]);
});

test("a whole number is the same in a column of either kind of number", () => {
  const change = migration(field("int"), field("int"), "integer").filter(
    (line) => !line.startsWith("-- Changes"),
  );
  expect(run(app("real", [8, 0]), [change])).toEqual([]);
});

test("a name with a letter that only we hold for the same in capitals is still asked about", () => {
  const db = app("text", ["8"]);
  db.exec('ALTER TABLE cases ADD "Årspris" integer; UPDATE cases SET "Årspris" = 5');
  const drop = [['ALTER TABLE cases DROP COLUMN "Årspris"']];
  const names = columns("cases.due", "cases.Årspris");
  expect(without(run(db, drop, names, ["cases.Årspris"]))).toEqual([["cases.Årspris", 1]]);
});

test("ids tell records apart where the table does not say they do, and never where two are the same", () => {
  const loose = (rows: [number, string | null][]) => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE cases (id integer, due text, updated_at integer DEFAULT 0)");
    // An index over more than the id says nothing of the id.
    db.exec("CREATE UNIQUE INDEX both ON cases (id, lower(due))");
    for (const row of rows) db.prepare("INSERT INTO cases (id, due) VALUES (?, ?)").run(...row);
    return db;
  };
  const fill = ["UPDATE cases SET due = CASE id WHEN 2 THEN 'new' END"];
  expect(
    without(
      run(
        loose([
          [1, "paid"],
          [2, null],
        ]),
        [fill],
      ),
    ),
  ).toEqual([["cases.due", 1]]);
  const clear = ["UPDATE cases SET due = NULL WHERE rowid = 2"];
  expect(
    without(
      run(
        loose([
          [1, "a"],
          [1, "b"],
        ]),
        [clear],
      ),
    ),
  ).toEqual([["cases.due", 1]]);
});

test("a trigger that runs along with a migration hides nothing", () => {
  const db = app("text", ["8"]);
  db.exec("CREATE TABLE ran (n integer)");
  db.exec("CREATE TRIGGER t AFTER INSERT ON ran BEGIN UPDATE cases SET due = NULL; END");
  const was = new DatabaseSync(":memory:");
  was.deserialize(db.serialize());
  const step = { statements: ["ALTER TABLE cases ADD note text"], columns: columns("cases.due") };
  const values = changedValues(db, [step]);
  const check = values.watch(step);
  db.exec(step.statements[0] ?? "");
  check();
  // As the app's start lists a migration it has run.
  db.exec("INSERT INTO ran VALUES (1)");
  expect(without(values.losses(was, same(step.columns), [], []).deletes)).toEqual([
    ["cases.due", 1],
  ]);
});

test("an amount written with more digits than the app holds in cents is no value", () => {
  const db = app("text", ["999999999999997", "10.50"]);
  const change = migration(field("string"), field("money"), "integer");
  expect(without(run(db, [change]))).toEqual([["~cases.due", 1]]);
  expect(due(db)).toEqual([null, 1050]);
});

test("a required field asks nothing of the records a migration made itself", () => {
  const own = ["INSERT INTO cases (id, due) VALUES (10, 'many')"];
  const change = migration(field("string"), field("int", true), "integer");
  expect(run(app("text", ["8"]), [own, change])).toEqual([]);
  expect(() => run(app("text", ["few"]), [own, change])).toThrow(
    "This version needs a value in cases.due that 1 record does not have",
  );
});

test("an id written in capitals finds its record, and the yes is for what it had", () => {
  const mark = (first: string, second: string) => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE cases (ID integer PRIMARY KEY, due text, updated_at integer DEFAULT 0)");
    db.prepare("INSERT INTO cases (due) VALUES (?), (?)").run(first, second);
    const lost = run(db, [["UPDATE cases SET due = NULL WHERE id = 2"]]);
    expect(without(lost)).toEqual([["cases.due", 1]]);
    return lost[0]?.mark;
  };
  expect(mark("a", "b")).toBe(mark("c", "b"));
  expect(mark("a", "b")).not.toBe(mark("a", "c"));
});

test("a text with a character 0 in it is no number, day or time", () => {
  const end = "\0kg";
  for (const [to, type, value] of [
    ["int", "integer", "8"],
    ["decimal", "real", "8.5"],
    ["money", "integer", "8.50"],
    ["date", "text", "2026-12-25"],
    ["datetime", "integer", "2026-12-25T10:00"],
  ] as const) {
    const db = app("text", [value, value + end]);
    const change = migration(field("string"), field(to), type);
    expect(without(run(db, [change])), to).toEqual([["~cases.due", 1]]);
    expect(due(db)[1], to).toBeNull();
  }
});

test("an amount of more than fifteen digits is asked about: its last cents are not kept", () => {
  for (const [to, type] of [
    ["decimal", "real"],
    ["string", "text"],
  ] as const) {
    const db = app("integer", [7036874417766401, 999999999999999]);
    const change = migration(field("money"), field(to), type);
    expect(without(run(db, [change])), to).toEqual([["~cases.due", 1]]);
  }
});

test("a table of the owner's with a name like the comparison's own is changed as it says", () => {
  const db = app("text", ["8", "many"]);
  db.exec("CREATE TABLE __lost (name, id); INSERT INTO __lost VALUES ('a', 1)");
  const change = migration(field("string"), field("int"), "integer");
  expect(without(run(db, [change, ["UPDATE __lost SET name = 'b'"]]))).toEqual([["~cases.due", 1]]);
  expect(
    db
      .prepare("SELECT name FROM __lost")
      .all()
      .map((row) => row.name),
  ).toEqual(["b"]);
});
