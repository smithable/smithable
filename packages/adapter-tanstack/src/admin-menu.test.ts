import { emptyContent, emptyUx, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

/** The generated menus of an app whose navigation is this: each one's name, label and addresses. */
function menus(navigation: string, label?: string) {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Note: { fields: { title: string! } }
pages:
  notes: { crud: Note }
  team: { users: manage }
  records: { data: all }
navigation: ${navigation}
`,
  }).ir;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
    },
    ir,
  ).auth;
  if (!ir || !auth) throw new Error("the fixture does not read");
  const content = { ...emptyContent(), ...(label ? { menus: { admin: { label } } } : {}) };
  const root = generateApp(ir, { auth, ux: emptyUx(), content, smithableVersion: "0.0.0" }).find(
    (f) => f.path === "src/routes/__root.tsx",
  )?.content;
  return [
    ...(root ?? "").matchAll(
      /^ {2}\{\n {4}name: "(\w+)",(?:\s*label: ([^\n]+),)?\n([\s\S]*?)^ {2}\},$/gm,
    ),
  ].map(([, name, said, items]) => [
    name,
    said,
    [...(items ?? "").matchAll(/ to: "([^"]+)"/g)].map((m) => m[1]),
  ]);
}

test("a menu named admin is the Admin group: one group, with its other pages", () => {
  const group = ["/team", "/records", "/team/activity"];
  // Without a label of its own it keeps the kit's word, which is in the app's language.
  expect(menus("{ work: [notes], admin: [team, records] }")).toEqual([
    ["work", '"Work"', ["/notes"]],
    ["admin", "w.admin", group],
  ]);
  // Last wherever the author put it, and under the label given to it.
  expect(menus("{ admin: [records, team], work: [notes] }", "Office")).toEqual([
    ["work", '"Work"', ["/notes"]],
    ["admin", '"Office"', group],
  ]);
  // Another name keeps its own menu.
  expect(menus("{ office: [notes, records, team] }")).toEqual([
    ["office", '"Office"', ["/notes", "/records"]],
    ["admin", "w.admin", ["/team", "/team/activity"]],
  ]);
});
