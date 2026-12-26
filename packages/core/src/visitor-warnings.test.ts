import { expect, test } from "vitest";
import { formForVisitors } from "./access.js";
import { applyOperation } from "./apply.js";
import { validateAuth } from "./auth.js";
import type { PageIR, SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";
import { newVisitorWarnings, verificationBefore } from "./verification.js";
import { closedRecords, missedRecords, visitorWarnings } from "./visitor-warnings.js";

const spec = `smithable: 0.1
app: { name: Joinery }
models:
  Project:
    fields: { title: string!, status: draft | shown }
  Message:
    fields: { name: string!, email: email!, text: text! }
pages:
  home:
    route: /
    landing:
      hero: { shortcuts: [projects] }
      newest: { records: Project }
      contact: { form: Message }
  projects: { crud: Project }
  mine: { crud: Project, mine: true }
`;
const auth = (more: string) =>
  `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\n${more}`;
const read = (text: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const result = validateAuth({ path: "smithable.auth.yml", text }, ir);
  if (!result.auth) throw new Error(JSON.stringify(result.diagnostics));
  return { ir, auth: result.auth, diagnostics: result.diagnostics };
};

test("the validator's visitor warnings in plain words, without the remedy's file keys", () => {
  const { ir, auth: access, diagnostics } = read(auth("public: { pages: [home, mine] }\n"));
  const said = visitorWarnings(ir, access, diagnostics);
  expect(said.map((w) => w.code).sort()).toEqual([
    "contact-form-closed",
    "mine-public",
    "public-page-closed-records",
    "shortcut-closed",
  ]);
  const text = said.map((w) => w.says).join("\n");
  expect(text).toContain(
    "Visitors can open the home page, but may not read Project records, so they find none there.",
  );
  expect(text).toContain("Visitors can't open projects from the home hero's shortcuts.");
  expect(text).not.toMatch(/public\.|"where"|"create"/);
});

test("the pages that show visitors nothing are the validator's own", () => {
  for (const more of [
    "",
    "public: { pages: [home] }\n",
    "public: { pages: [home, projects, mine] }\n",
    "public: { pages: [home, projects], read: [Project], create: [Message] }\n",
  ]) {
    const { ir, auth: access, diagnostics } = read(auth(more));
    const warned = diagnostics.filter((d) => d.code === "public-page-closed-records");
    const closed = closedRecords(ir, access);
    expect(closed).toHaveLength(warned.length);
    for (const [i, { page, models }] of closed.entries())
      expect(warned[i]?.message).toContain(
        `Visitors can open ${page}, but may not read ${models.join(" or ")},`,
      );
  }
});

test("a change says before Apply what it leaves wrong for visitors, and not what was so before", () => {
  const files = { spec, auth: auth("public: { pages: [home], create: [Message] }\n") };
  const result = applyOperation(files, "setPublic", { pages: ["home", "projects"] });
  if (!result.ok) throw new Error(result.message);
  const says =
    "Visitors can open the projects page, but may not read Project records, so they find none there.";
  expect(newVisitorWarnings(files, result.files)).toEqual([says]);
  const v = verificationBefore(files, result, {
    base: "",
    environment: { where: "studio", engine: "0" },
    depth: "change",
  });
  expect(v.consequences.map((c) => c.says)).toEqual([
    says,
    "Visitors can now open the projects page.",
    "member can now open the projects page.",
  ]);
  expect(v.consequences[0]).toMatchObject({ about: "access", undo: "full" });
});

test("a page visitors only add to is their form, not an empty list; other records it shows are still named", () => {
  const {
    ir,
    auth: access,
    diagnostics,
  } = read(auth("public: { pages: [projects, mine], create: [Project] }\n"));
  expect(formForVisitors(ir.pages.find((p) => p.id === "projects") as PageIR, access)).toBe(true);
  expect(visitorWarnings(ir, access, diagnostics)).toEqual([]);
  // What Smith asks about a page he opens is as before: the records themselves are closed.
  expect(closedRecords(ir, access)).toEqual([{ page: "projects", models: ["Project"] }]);
  // Read, or not added to, it is no form.
  for (const open of ["read: [Project], create: [Project]", "read: []"]) {
    const other = read(auth(`public: { pages: [projects], ${open} }\n`));
    const page = other.ir.pages.find((p) => p.id === "projects") as PageIR;
    expect(formForVisitors(page, other.auth)).toBe(false);
  }
  // A landing page showing the same records still misses them.
  const home = read(auth("public: { pages: [home], create: [Project, Message] }\n"));
  expect(missedRecords(home.ir, home.auth)).toEqual([{ page: "home", models: ["Project"] }]);
});
