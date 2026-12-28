import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { afterAll, expect, test } from "vitest";
import { databasePath } from "./database.js";
import { recordKinds } from "./record-kinds.js";

const dir = mkdtempSync(join(tmpdir(), "record-kinds-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const listed = () => {
  let out = "";
  const code = recordKinds(dir, {
    out: (text) => (out += text),
    err: (text) => (out += text),
  });
  return { code, out };
};

test("the kinds with records are named, without the empty ones and the trash", () => {
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: "0.1"
app: { name: Painter }
models:
  Service: { fields: { name: text! } }
  Project: { fields: { name: text! }, trash: true }
  Enquiry: { fields: { name: text! } }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  expect(listed()).toEqual({ code: 0, out: "[]\n" });
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  const table = (model: string) => columnOf(model, "id").table;
  db.exec(`create table "${table("Service")}" (id integer primary key);
    create table "${table("Project")}" (id integer primary key, deleted_at integer);
    create table "${table("Enquiry")}" (id integer primary key);
    insert into "${table("Service")}" default values;
    insert into "${table("Project")}" (deleted_at) values (1);`);
  expect(listed()).toEqual({ code: 0, out: '["Services"]\n' });
  db.exec(`insert into "${table("Project")}" default values`);
  db.close();
  expect(listed()).toEqual({ code: 0, out: '["Services","Projects"]\n' });
});
