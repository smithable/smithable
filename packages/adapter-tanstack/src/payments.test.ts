// The Payments page's rule, and who a payment's own changes are said to be by.
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Club, currency: SEK }
models:
  Fee:
    fields: { title: string!, amount: money!, status: due | paid }
pages:
  fees: { crud: Fee }
  people: { users: manage }
payments:
  fee: { on: Fee, amount: amount, when: { status: due }, paid: { set: { status: paid } }, refund: { by: [treasurer] }, description: "{title}" }
`;
const authText = `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: member
roles:
  admin: all
  treasurer: { pages: all, read: all, write: all }
  member: { pages: [fees], read: [Fee] }
`;

const checked = validateSpec({ path: "smithable.yml", text: spec });
const ir = checked.ir;
if (!ir) throw new Error(JSON.stringify(checked.diagnostics));
const auth = validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
if (!auth) throw new Error("the auth file is invalid");
const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

test("the Payments page opens for administrators and the roles that refund, before it loads", () => {
  const route = file("src/routes/payments/index.tsx");
  const rule =
    /guardPage\(\{ public: false, roles: \["admin", "treasurer"\], owner: false \}, context\.viewer, location\.href\)/;
  expect(route).toMatch(rule);
  expect(route.search(rule)).toBeLessThan(route.indexOf("loader:"));
  // The server function asks again, and says "sign in first" only to who has not.
  expect(file("src/generated/payments.ts")).toContain(
    "if (!rows) throw new AccessDenied(viewer !== null);",
  );
});

test("Activity and a record's history name a payment's own changes as the app's", async () => {
  const named = [...files].filter((f) => f.content.includes("who: whoText(r.who, "));
  expect(named.map((f) => f.path).sort()).toEqual([
    "src/generated/activity.server.ts",
    "src/routes/fees/$id.tsx",
  ]);
  const path = "../templates/src/kit/format.ts";
  const { whoText } = (await import(path)) as {
    whoText: (who: string, named: ReadonlyMap<string, string>) => string;
  };
  const people = new Map([
    ["u1", "Kim"],
    ["key:3", "the key Monitor"],
  ]);
  expect(whoText("payments", people)).toBe(whoText("the app", people));
  expect(whoText("u1", people)).toBe("Kim");
  expect(whoText("key:3", people)).toBe("the key Monitor");
  expect(whoText("u2", people)).toContain("u2");
  expect(whoText("timer:remind", people)).toContain("remind");
  expect(new Set(["visitor", "payments", "key:4", "u2"].map((w) => whoText(w, people))).size).toBe(
    4,
  );
});
