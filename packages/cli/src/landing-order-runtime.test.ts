// A landing page's records section with an order of its own (`sort`) shows what its list page would
// show the same person and no more: the generated page's own calls, run by the generated
// *.server.ts files on a real SQLite table, for a visitor, a member and an admin.
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import * as drizzle from "./test-drizzle.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Kitchen }
models:
  Cook: { fields: { name: string! } }
  Dish:
    fields: { name: string!, price: int, state: open | hidden, cook: Cook }
pages:
  home:
    route: /
    landing:
      dearest: { records: Dish, limit: 3 }
      cheapest: { records: Dish, limit: 3 }
      listed: { records: Dish, limit: 3 }
  dishes: { crud: Dish }
  cooks: { crud: Cook }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
public: { pages: [home, dishes], read: [{ Dish: { where: { state: open } } }] }
`,
  },
  ir,
).auth as AuthIR;
const { ux } = validateUx(
  {
    path: "smithable.ux.yml",
    text: `smithableUx: 0.1
pages:
  home: { sections: { dearest: { sort: -price }, cheapest: { sort: price } } }
  dishes: { table: { sort: name } }
`,
  },
  ir,
  [],
);
const { content } = validateContent(
  { path: "smithable.content.yml", text: "smithableContent: 0.1\n" },
  ir,
);
if (!ux || !content) throw new Error("the kitchen does not validate");
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux, content });
const file = (path: string) => {
  const found = files.find((f) => f.path === path)?.content;
  if (found === undefined) throw new Error(`No generated file ${path}.`);
  return found;
};

/** A generated file run as it is, with these for what it imports, and what it exports of `names`. */
function load(path: string, given: Record<string, unknown>, names: string[]) {
  const code = stripTypeScriptTypes(file(path));
  const imported = [...code.matchAll(/^import \{([^}]*)\} from .*;$/gm)].flatMap(([, list = ""]) =>
    list
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  );
  const own = code.replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const all = [...new Set([...imported, ...Object.keys(given)])];
  return new Function(...all, `${own}\nreturn { ${names.join(", ")} };`)(
    ...all.map((name) => given[name]),
  ) as Record<string, never>;
}

const columns = (table: string, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, new drizzle.Column(table, name)]));
const schema = {
  cooks: columns("cooks", ["id", "name", "ownerId"]),
  dishes: columns("dishes", ["id", "name", "price", "state", "cookId", "ownerId"]),
};
type Row = Record<string, SQLInputValue>;

/** What the page gives `viewer` for each of its sections, with these dishes in the table. */
async function page(viewer: object | null, dishes: Row[]) {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    create table cooks (id integer primary key, name text, ownerId text);
    create table dishes (id integer primary key, name text, price integer, state text, cookId integer, ownerId text);
    insert into cooks values (1, 'Ann', 'someone');
  `);
  for (const { id, name, price, state } of dishes)
    database
      .prepare("insert into dishes values (?, ?, ?, ?, 1, 'someone')")
      .run(id as number, name as string, price as number | null, state as string);
  const all = (text: string, args: SQLInputValue[] = []) => database.prepare(text).all(...args);
  const db = {
    // As Drizzle runs the two queries a list makes: its own, and which references are readable.
    query: {
      dishes: {
        findMany: (q: {
          where?: drizzle.SQL;
          orderBy: (t: object, by: typeof drizzle) => drizzle.SQL[];
          limit?: number;
        }) => ({
          sync: () =>
            all(
              `select * from "dishes" ${q.where ? `where ${q.where.text}` : ""} order by ${q
                .orderBy(schema.dishes, drizzle)
                .map((by) => by.text)
                .join(", ")} limit ${q.limit ?? -1}`,
              q.where?.args,
            ).map((row) => ({
              ...row,
              cook: all("select id, name from cooks where id = ?", [row.cookId ?? null])[0],
            })),
        }),
      },
    },
    select: () => ({
      from: () => ({
        where: (is: drizzle.SQL) => ({
          all: () => all(`select id from "cooks" where ${is.text}`, is.args),
        }),
      }),
    }),
  };
  const kit = load("src/kit/access.ts", {}, ["readScope", "AccessDenied"]);
  const given = { ...drizzle, ...kit, db, schema };
  const { cookData } = load("src/generated/cook.server.ts", given, ["cookData"]);
  const { dishData } = load("src/generated/dish.server.ts", { ...given, cookData }, ["dishData"]);
  const body = /const getHomeRows = createServerFn\(\)\.handler\((async \(\) => \{[\s\S]*?\n\})\);/;
  const handler = body.exec(file("src/routes/index.tsx"))?.[1];
  if (!handler) throw new Error("the front page no longer reads its rows as this test expects");
  const rows = new Function("currentViewer", "dishData", "schema", "sql", `return (${handler})();`);
  const got = await rows(async () => viewer, dishData, schema, drizzle.sql);
  database.close();
  return got as Record<"dearest" | "cheapest" | "listed", { name: string; cook: unknown }[]>;
}

const open: Row[] = [
  { id: 1, name: "Soup", price: 14, state: "open" },
  { id: 2, name: "Cake", price: 8, state: "open" },
  { id: 3, name: "Bread", price: null, state: "open" },
  { id: 4, name: "Steak", price: 38, state: "open" },
];
// Before, between and after the open ones in every order, and enough of them to fill a section.
const hidden: Row[] = [
  { id: 5, name: "Aa", price: 1, state: "hidden" },
  { id: 6, name: "Dd", price: 10, state: "hidden" },
  { id: 7, name: "Zz", price: 99, state: "hidden" },
  { id: 8, name: "Zzz", price: 98, state: "hidden" },
];
const names = (rows: { name: string }[]) => rows.map((row) => row.name);

test("a visitor gets the open dishes in the section's order, and nothing tells of the hidden ones", async () => {
  const seen = await page(null, [...open, ...hidden]);
  expect(names(seen.dearest)).toEqual(["Steak", "Soup", "Cake"]);
  // The one without a price comes last, whichever way the order goes.
  expect(names(seen.cheapest)).toEqual(["Cake", "Soup", "Steak"]);
  expect(names(seen.listed)).toEqual(["Bread", "Cake", "Soup"]);
  // The same page as if there were no hidden dish: not a place in the order, nor one of the limit.
  expect(seen).toEqual(await page(null, open));
});

test("what a visitor may not read of a dish they do read is not given in any order", async () => {
  for (const rows of Object.values(await page(null, [...open, ...hidden]))) {
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ cook: null, ownerId: null });
    expect(JSON.stringify(rows)).not.toMatch(/Ann|someone/);
  }
});

test("a member and an admin get what their list gives them, in the section's order", async () => {
  const member = await page({ id: "me", role: "member" }, [...open, ...hidden]);
  for (const rows of Object.values(member))
    expect(names(rows).filter((name) => hidden.some((dish) => dish.name === name))).toEqual([]);
  const admin = await page({ id: "boss", role: "admin" }, [...open, ...hidden]);
  expect(names(admin.dearest)).toEqual(["Zz", "Zzz", "Steak"]);
  expect(names(admin.cheapest)).toEqual(["Aa", "Cake", "Dd"]);
});
