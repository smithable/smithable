import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import { validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

const all = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const byName = (file: string) =>
  Object.fromEntries(Object.entries(all).filter(([p]) => p.endsWith(`/${file}`)));
const specs = byName("smithable.yml");
const auths = byName("smithable.auth.yml");
const uxs = byName("smithable.ux.yml");
const contents = byName("smithable.content.yml");
const translations = Object.fromEntries(
  Object.entries(all).filter(([p]) => /\/smithable\.content\.[a-z-]+\.yml$/.test(p)),
);

const examples = Object.keys(specs).map((path) => {
  const dir = path.slice(0, -"/smithable.yml".length);
  const name = dir.split("/").at(-1) ?? dir;
  const own = Object.fromEntries(
    Object.entries(translations)
      .filter(([p]) => p.startsWith(`${dir}/`))
      .map(([p, text]) => [
        p.slice(dir.length + "/smithable.content.".length, -".yml".length),
        text,
      ]),
  );
  const files: ProjectFiles = {
    spec: specs[path] as string,
    ...(auths[`${dir}/smithable.auth.yml`] ? { auth: auths[`${dir}/smithable.auth.yml`] } : {}),
    ...(uxs[`${dir}/smithable.ux.yml`] ? { ux: uxs[`${dir}/smithable.ux.yml`] } : {}),
    ...(contents[`${dir}/smithable.content.yml`]
      ? { content: contents[`${dir}/smithable.content.yml`] }
      : {}),
    ...(Object.keys(own).length ? { translations: own } : {}),
  };
  return { name, files };
});

/** The files as a project is: no error in any of them. */
function problems(files: ProjectFiles): string[] {
  const roles = files.auth
    ? validateAuth({ path: "smithable.auth.yml", text: files.auth }).auth?.roles.map((r) => r.name)
    : undefined;
  const spec = validateSpec({ path: "smithable.yml", text: files.spec }, roles ? { roles } : {});
  const all = [...spec.diagnostics];
  if (spec.ir) {
    if (files.auth)
      all.push(
        ...validateAuth({ path: "smithable.auth.yml", text: files.auth }, spec.ir).diagnostics,
      );
    if (files.ux)
      all.push(...validateUx({ path: "smithable.ux.yml", text: files.ux }, spec.ir).diagnostics);
    if (files.content)
      all.push(
        ...validateContent({ path: "smithable.content.yml", text: files.content }, spec.ir)
          .diagnostics,
      );
  }
  return all.filter((d) => d.severity === "error").map((d) => `${d.file}:${d.line} ${d.message}`);
}

const applied = (files: ProjectFiles, op: string, args: Record<string, string>) => {
  const result = applyOperation(files, op, args);
  if (!result.ok)
    throw new Error(
      `${op} ${JSON.stringify(args)}: ${result.message}\n${result.diagnostics.map((d) => `${d.file}:${d.line} ${d.message}`).join("\n")}`,
    );
  return {
    ...files,
    spec: result.files.spec,
    ...(result.files.auth !== undefined ? { auth: result.files.auth } : {}),
    ...(result.files.ux !== undefined ? { ux: result.files.ux } : {}),
    ...(result.files.content !== undefined ? { content: result.files.content } : {}),
    ...(result.files.translations ? { translations: result.files.translations } : {}),
  };
};

test("every model of every example renames and back, every file valid in between and identical after", () => {
  // Thirty seconds: every example, every model, two renames each; under a gate's load the five-second
  // default timed out twice on 2026-10-17 with the test itself fine.
  for (const { name, files } of examples) {
    const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
    if (!ir) throw new Error(`${name}: the example does not validate`);
    for (const model of ir.models) {
      const to = `${model.name}Renamed`;
      const renamed = applied(files, "renameModel", { from: model.name, to });
      expect(problems(renamed), `${name}: ${model.name} → ${to}`).toEqual([]);
      const back = applied(renamed, "renameModel", { from: to, to: model.name });
      expect(back, `${name}: ${model.name} round trip`).toEqual(files);
    }
  }
}, 60_000);

test("every page of every example renames and back, every file valid in between and identical after", () => {
  for (const { name, files } of examples) {
    const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
    if (!ir) throw new Error(`${name}: the example does not validate`);
    for (const page of ir.pages) {
      const to = `${page.id}-renamed`;
      const renamed = applied(files, "renamePage", { from: page.id, to });
      expect(problems(renamed), `${name}: ${page.id} → ${to}`).toEqual([]);
      const back = applied(renamed, "renamePage", { from: to, to: page.id });
      expect(back, `${name}: ${page.id} round trip`).toEqual(files);
    }
  }
}, 120_000);

test("a renamed model is followed into relations, pages, grants, texts and tones; the effect names it", () => {
  const crm = examples.find((e) => e.name === "crm");
  if (!crm) throw new Error("no crm example");
  const result = applyOperation(crm.files, "renameModel", { from: "Customer", to: "Client" });
  if (!result.ok) throw new Error(result.message);
  expect(result.effects).toEqual([{ kind: "rename-model", from: "Customer", to: "Client" }]);
  expect(result.description).toBe("Rename Customer to Client");
  expect(result.files.spec).toMatch(/^ {2}Client:$/m);
  expect(result.files.spec).toMatch(/: Client!?$/m);
  expect(result.files.spec).toMatch(/crud: Client$/m);
  expect(result.files.spec).not.toMatch(/\bCustomer\b/);
  expect(result.files.content).toMatch(/^ {2}Client:$/m);
  expect(result.files.content).not.toMatch(/^ {2}Customer:$/m);
  // The auth file names models in its grants and its public block.
  const market = examples.find((e) => e.name === "marketplace");
  if (!market) throw new Error("no marketplace example");
  const items = applyOperation(market.files, "renameModel", { from: "Item", to: "Thing" });
  if (!items.ok) throw new Error(items.message);
  expect(items.files.auth).toMatch(/read: \[Thing\]/);
  expect(items.files.auth).not.toMatch(/\bItem\b/);
});

test("the privacy page's line of how long a model is kept follows its name, in each language", () => {
  const files: ProjectFiles = {
    spec: `smithable: 0.1
app: { name: Charity }
models:
  Donor: { fields: { name: string! } }
  Gift: { fields: { name: string! } }
pages:
  donors: { crud: Donor }
  privacy: { legal: privacy }
`,
    content: `smithableContent: 0.1
languages: [sv]
pages:
  privacy: { keeps: { Donor: Seven years., Gift: One year. } }
`,
    translations: {
      sv: "smithableContent: 0.1\npages:\n  privacy: { keeps: { Donor: Sju år. } }\n",
    },
  };
  const result = applyOperation(files, "renameModel", { from: "Donor", to: "Giver" });
  if (!result.ok) throw new Error(result.message);
  expect(result.files.content).toContain("keeps: { Giver: Seven years., Gift: One year. }");
  expect(result.files.translations?.sv).toContain("keeps: { Giver: Sju år. }");
});

test("a renamed page keeps its own route and says when its address changes", () => {
  const crm = examples.find((e) => e.name === "crm");
  if (!crm) throw new Error("no crm example");
  const ir = validateSpec({ path: "smithable.yml", text: crm.files.spec }).ir;
  const page = ir?.pages.find((p) => !crm.files.spec.includes(`route: /${p.id}`)) ?? ir?.pages[0];
  if (!page) throw new Error("no page");
  const result = applyOperation(crm.files, "renamePage", { from: page.id, to: "renamed-page" });
  if (!result.ok) throw new Error(result.message);
  expect(result.effects).toEqual([
    { kind: "rename-page", from: page.id, to: "renamed-page" },
    { kind: "move-page", was: page.route, now: "/renamed-page" },
  ]);
  expect(result.description).toContain("its address is now /renamed-page");
});

const site = {
  spec: `smithable: 0.1
app: { name: Site }
models:
  Job: { fields: { name: string! } }
pages:
  home: { route: /, landing: { hero: {}, footer: {} } }
  ask: { route: /website10, landing: { hero: {}, footer: {} } }
  ourJobs: { crud: Job }
`,
  content: `smithableContent: 0.1
pages:
  home:
    footer:
      items:
        - { label: Ask, link: /website10 }
        - { label: Form, link: "/website10#form" }
        - { label: Other, link: /website101 }
        - { label: Outside, link: "https://example.com/website10" }
        - { label: Jobs, link: "/our-jobs?q=roof" }
`,
};
const linksOf = (files: ProjectFiles) =>
  [...(files.content ?? "").matchAll(/link: "?([^" }]+)/g)].map((m) => m[1]);
const run = (op: string, args: Record<string, string>, files: ProjectFiles = site) => {
  const result = applyOperation(files, op, args);
  if (!result.ok) throw new Error(result.message);
  return result;
};

test("a page moves to another address, and the footer's links to it follow", () => {
  const moved = run("setRoute", { page: "ask", route: "/contact" });
  expect(moved.files.spec).toContain("ask: { route: /contact,");
  expect(linksOf(moved.files)).toEqual([
    "/contact",
    "/contact#form",
    "/website101",
    "https://example.com/website10",
    "/our-jobs?q=roof",
  ]);
  expect(moved.description).toContain("Set page ask's address to /contact");
  expect(moved.description).toContain("links from elsewhere to /website10 no longer find it");
  const back = run("setRoute", { page: "ask", route: "/website10" }, moved.files);
  expect(back.files.spec).toBe(site.spec);
  expect(linksOf(back.files)).toEqual(linksOf(site));
  // Without an address it follows its name, as a rename then does.
  const named = run("setRoute", { page: "ask" });
  expect(named.files.spec).toContain("ask: { landing:");
  expect(linksOf(named.files)[0]).toBe("/ask");
  expect(linksOf(run("renamePage", { from: "ask", to: "writeUs" }, named.files).files)[0]).toBe(
    "/write-us",
  );
  // The start page's links are its own: every other address starts with / too.
  const start = run("setRoute", { page: "home", route: "/welcome" });
  expect(linksOf(start.files)).toEqual(linksOf(site));
  expect(linksOf(run("renamePage", { from: "ourJobs", to: "work" }).files)[4]).toBe("/work?q=roof");
  // A page with its address under the one that moves stays where it is.
  const nested = {
    spec: `${site.spec}  team: { route: /website10/team, landing: { hero: {}, footer: {} } }\n`,
    content: site.content.replace("/website101", "/website10/team?a=b"),
  };
  expect(
    linksOf(run("setRoute", { page: "ask", route: "/contact" }, nested).files).slice(0, 3),
  ).toEqual(["/contact", "/contact#form", "/website10/team?a=b"]);
  // A page with an address of its own keeps it, and its links, when renamed.
  expect(linksOf(run("renamePage", { from: "ask", to: "contact" }).files)).toEqual(linksOf(site));
});

test("links to a page's records follow it to the start address and back, and never leave the app", () => {
  const files = {
    spec: "smithable: 0.1\napp: { name: Jobs }\nmodels:\n  Job: { fields: { name: string! } }\npages:\n  jobs: { crud: Job }\n  about: { route: /about, landing: { hero: {}, footer: {} } }\n  team: { route: /work/team, landing: { hero: {}, footer: {} } }\n",
    content: `smithableContent: 0.1
pages:
  about:
    footer:
      items:
        - { label: List, link: "/jobs?q=roof" }
        - { label: One, link: /jobs/42 }
        - { label: Odd, link: /jobs//example.com }
        - { label: About, link: /about }
        - { label: Paper, link: /2026.pdf }
        - { label: Team, link: /jobs/team }
`,
  };
  const start = run("setRoute", { page: "jobs", route: "/" }, files);
  const kept = ["/about", "/2026.pdf"];
  expect(linksOf(start.files)).toEqual(["/?q=roof", "/42", "/example.com", ...kept, "/team"]);
  const back = run("setRoute", { page: "jobs" }, start.files);
  expect(linksOf(back.files).slice(0, 2)).toEqual(["/jobs?q=roof", "/jobs/42"]);
  expect(linksOf(back.files).slice(3, 5)).toEqual(kept);
  const slashed = { ...files, content: files.content.replace("/jobs//example", "/jobs/\\example") };
  expect(linksOf(run("setRoute", { page: "jobs", route: "/" }, slashed).files)[2]).toBe(
    "/example.com",
  );
  // A data page's lists are its own at "/" too.
  const data = {
    spec: files.spec.replace("jobs: { crud: Job }", "jobs: { data: all }"),
    content: files.content.replace("/jobs/42", "/jobs/jobs/42"),
  };
  const root = run("setRoute", { page: "jobs", route: "/" }, data);
  expect(linksOf(root.files)[1]).toBe("/jobs/42");
  expect(linksOf(run("setRoute", { page: "jobs", route: "/admin" }, root.files).files)[1]).toBe(
    "/admin/jobs/42",
  );
  // Under another page's address its links are still its own.
  const below = { ...root.files, spec: root.files.spec.replace("/work/team", "/work") };
  expect(linksOf(run("setRoute", { page: "jobs", route: "/work/admin" }, below).files)[1]).toBe(
    "/work/admin/jobs/42",
  );
  // At an address another page is under, a link does not become that page's.
  expect(linksOf(run("setRoute", { page: "jobs", route: "/work" }, files).files)).toEqual([
    "/work?q=roof",
    "/work/42",
    "/work/example.com",
    ...kept,
    "/jobs/team",
  ]);
});

test("an address another page or the app has is refused, and one that is no address", () => {
  const refused = (page: string, route?: string) => {
    const result = applyOperation(site, "setRoute", { page, ...(route ? { route } : {}) });
    return result.ok ? "" : [result.message, ...result.diagnostics.map((d) => d.message)].join(" ");
  };
  expect(refused("ask", "/our-jobs")).toBe('The address /our-jobs is the page "ourJobs"\'s.');
  expect(refused("ask", "/")).toMatch(/is the page "home"'s/);
  for (const own of ["/sign-in", "/health", "/api/jobs"])
    expect(refused("ask", own)).toMatch(/reserved for the application itself/);
  expect(refused("ask", "Contact us")).toMatch(/must start with/);
  expect(refused("ask", "/website10")).toMatch(/already at/);
  expect(refused("ourJobs")).toMatch(/already at \/our-jobs/);
  // Said, the address its name gives stays through a rename.
  const said = run("setRoute", { page: "ourJobs", route: "/our-jobs" });
  expect(said.effects).toEqual([]);
  expect(run("renamePage", { from: "ourJobs", to: "work" }, said.files).files.spec).toContain(
    "work: { crud: Job, route: /our-jobs }",
  );
  expect(refused("nothing", "/x")).toMatch(/no page/);
  // The lists of a data page are addresses too.
  const admin = { ...site, spec: `${site.spec}  admin: { data: all }\n` };
  const list = applyOperation(admin, "setRoute", { page: "ask", route: "/admin/jobs" });
  expect(list.ok ? "" : list.diagnostics.map((d) => d.message).join(" ")).toMatch(
    /both use the route/,
  );
});

test("a rename is refused for a name taken, a name malformed or a page or model that is not there", () => {
  const crm = examples.find((e) => e.name === "crm");
  if (!crm) throw new Error("no crm example");
  const refused = (op: string, args: Record<string, string>) => {
    const result = applyOperation(crm.files, op, args);
    return result.ok ? "" : result.message;
  };
  expect(refused("renameModel", { from: "Customer", to: "Order" })).toMatch(/already/);
  expect(refused("renameModel", { from: "Customer", to: "client" })).toMatch(/like/);
  expect(refused("renameModel", { from: "Nothing", to: "Client" })).toMatch(/no model|There is no/);
  expect(refused("renamePage", { from: "customers", to: "orders" })).toMatch(/already/);
  expect(refused("renamePage", { from: "nothing", to: "x" })).toMatch(/no page/);
});
