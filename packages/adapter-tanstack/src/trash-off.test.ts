import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { emptyTrashSql, trashQuery } from "./trash-off.js";

const column = (name: string, notNull = true) => ({ [name]: { name, notNull } });
const trashed = {
  ...column("deleted_at", false),
  ...column("deleted_by", false),
  ...column("deleted_with", false),
};
const live = (name: string) => ({
  [`${name}_live`]: { columns: ["id"], isUnique: false, where: '"customers"."deleted_at" is null' },
});
const key = (from: string, to: string, onDelete: string) => ({
  [from]: { tableTo: to, columnsFrom: [from], columnsTo: ["id"], onDelete },
});

/** Customers (a trash) ← orders (a trash) ← lines (none); notes may name a customer; stars go with one. */
const schema = (customers: boolean) => ({
  tables: {
    customers: {
      columns: {
        ...column("id"),
        ...column("name"),
        ...column("email", false),
        ...(customers ? trashed : {}),
      },
      indexes: customers
        ? {
            ...live("customers"),
            customers_name_unique: { columns: ["name"], isUnique: true, where: "live" },
            customers_email_unique: { columns: ["email"], isUnique: true, where: "live" },
          }
        : {},
      uniqueConstraints: customers ? {} : { a: { columns: ["name"] }, b: { columns: ["email"] } },
      foreignKeys: {},
    },
    orders: {
      columns: { ...column("id"), ...column("customer_id"), ...trashed },
      indexes: live("orders"),
      foreignKeys: key("customer_id", "customers", "restrict"),
    },
    lines: {
      columns: { ...column("id"), ...column("order_id") },
      foreignKeys: key("order_id", "orders", "restrict"),
    },
    notes: {
      columns: { ...column("id"), ...column("customer_id", false) },
      foreignKeys: key("customer_id", "customers", "set null"),
    },
    stars: {
      columns: { ...column("id"), ...column("customer_id") },
      foreignKeys: key("customer_id", "customers", "cascade"),
    },
    audit_log: { columns: { ...column("id"), ...column("record_id", false) } },
    sent_documents: { columns: { ...column("id"), ...column("record_id") } },
    record_links: { columns: { ...column("id"), ...column("record_id", false) } },
  },
});
const before = JSON.stringify(schema(true));
const kinds = { Customer: ["name"], Order: ["customer_id"] };

function database(rows: string) {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE customers (id integer primary key, name text not null, email text, deleted_at integer, deleted_by text, deleted_with text);
    CREATE TABLE orders (id integer primary key, customer_id integer not null references customers(id), deleted_at integer, deleted_by text, deleted_with text);
    CREATE TABLE lines (id integer primary key, order_id integer not null references orders(id));
    CREATE TABLE notes (id integer primary key, customer_id integer references customers(id));
    CREATE TABLE stars (id integer primary key, customer_id integer not null references customers(id));
    CREATE TABLE audit_log (id integer primary key autoincrement, at integer not null, who text not null, action text not null, model text, record_id integer, title text, details text);
    CREATE TABLE sent_documents (id integer primary key, model text, record_id integer);
    CREATE TABLE record_links (id integer primary key, kind text, model text, record_id integer, document_id integer);
    ${rows}`);
  return db;
}
const empty = (db: DatabaseSync) => {
  for (const s of emptyTrashSql(before, schema(false), kinds)) db.exec(s);
};
const all = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((row) => Object.values(row as object).join("|"));

test("a trash that goes takes what is in it, and what points to it is settled as the app does", () => {
  const db = database(`
    INSERT INTO customers VALUES (1,'Live',null,null,null,null), (2,'Gone',null,5,'u',null);
    INSERT INTO orders VALUES (1,1,null,null,null), (2,2,5,'u','Customer:2'), (3,1,5,'u',null);
    INSERT INTO notes VALUES (1,2), (2,1);
    INSERT INTO stars VALUES (1,2), (2,1);
    INSERT INTO audit_log (at,who,action,model,record_id,title) VALUES (1,'u','trashed','Customer',2,'Gone');
    INSERT INTO sent_documents VALUES (1,'Customer',2), (2,'Customer',1);
    INSERT INTO record_links VALUES (1,'view','Customer',2,1), (2,'pay','Customer',2,null), (3,'pay','Customer',1,null);`);
  empty(db);
  expect(all(db, "select id from customers")).toEqual(["1"]);
  // The order that went with it, and not the one in its own trash, which has its customer.
  expect(all(db, "select id from orders")).toEqual(["1", "3"]);
  expect(all(db, "select id, customer_id from notes")).toEqual(["1|", "2|1"]);
  expect(all(db, "select id from stars")).toEqual(["2"]);
  expect(all(db, "select id from sent_documents")).toEqual(["2"]);
  expect(all(db, "select id from record_links")).toEqual(["3"]);
  expect(
    all(
      db,
      "select who, action, model, record_id, title from audit_log where action <> 'trashed' order by model",
    ),
  ).toEqual(["the app|removed|Customer|2|Gone", "the app|removed|Order|2|"]);
  expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  expect(all(db, "select name from sqlite_master where name = '__trash'")).toEqual([]);
});

test("a record a live one requires stays, itself or through one in the trash, and the log counts it", () => {
  const db = database(`
    INSERT INTO customers VALUES (1,'Direct',null,5,'u',null), (2,'Through',null,5,'u',null), (3,'Free',null,5,'u',null);
    INSERT INTO orders VALUES (1,1,null,null,null), (2,2,5,'u',null);
    INSERT INTO lines VALUES (1,2);`);
  empty(db);
  expect(all(db, "select id from customers")).toEqual(["1", "2"]);
  expect(all(db, "select id from orders")).toEqual(["1", "2"]);
  expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  expect(
    all(db, "select model, details from audit_log where action = 'kept from the trash'"),
  ).toEqual(['Customer|{"records":2,"why":"other records require them"}']);
});

test("a kept record's optional unique value is emptied where another has it", () => {
  const db = database(`
    INSERT INTO customers VALUES (1,'Ann','a@x.se',5,'u',null), (2,'Bea','a@x.se',null,null,null), (3,'Cia','c@x.se',5,'u',null), (4,'Dan','c@x.se',5,'u',null);
    INSERT INTO orders VALUES (1,1,null,null,null), (2,3,null,null,null), (3,4,null,null,null);`);
  empty(db);
  expect(all(db, "select id, name, email from customers order by id")).toEqual([
    "1|Ann|",
    "2|Bea|a@x.se",
    "3|Cia|c@x.se",
    "4|Dan|",
  ]);
  db.exec("create unique index a on customers (name); create unique index b on customers (email)");
});

test("a required one stops the migration, and says which records and which field", () => {
  const db = database(`
    INSERT INTO customers VALUES (1,'Ann',null,5,'u',null), (2,'Ann',null,null,null,null);
    INSERT INTO orders VALUES (1,1,null,null,null);`);
  expect(() => empty(db)).toThrow(
    "Customer #1 in the trash is required by another record and has the same name as Customer #2.",
  );
});

test("a schema whose trash stays, or that never had one, gets no statement", () => {
  expect(emptyTrashSql(before, schema(true), kinds)).toEqual([]);
  expect(emptyTrashSql(JSON.stringify(schema(false)), schema(true), kinds)).toEqual([]);
});

test("the question counts with the same query", () => {
  const db = database(`
    INSERT INTO customers VALUES (1,'A',null,5,'u',null), (2,'B',null,5,'u',null);
    INSERT INTO orders VALUES (1,1,null,null,null), (2,2,5,'u',null);`);
  const query = trashQuery(before, ["customers"]);
  expect(all(db, `${query} select t, id from gone order by t`)).toEqual([
    "customers|2",
    "orders|2",
  ]);
  expect(all(db, `${query} select t, id from held`)).toEqual(["customers|1"]);
});

test("a snapshot from before that names no tables has no trash to empty", () => {
  expect(emptyTrashSql('{"id":"a"}', { tables: {} }, {})).toEqual([]);
});
