import {
  type AuthIR,
  pageAccess,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { customPageFromEdit, customPageSource } from "./pages/custom.js";

test("a page and a section of your own: a generated route around a component created once", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Loans }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      repayment: { custom: RepaymentChart }\n  planner: { custom: Planner }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, planner] }\n",
    },
    ir,
  ).auth as AuthIR;
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  planner: { title: Plan your week }\n  home:\n    repayment: { title: Your repayments }\n",
    },
    ir,
  ).content;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  const file = (path: string) => files.find((f) => f.path === path);
  expect(file("src/routes/planner/index.tsx")?.content).toContain(
    '<Planner page="planner" title={pageUi["planner"].title} />',
  );
  expect(file("src/generated/pages.ts")?.content).toContain('planner: { title: "Plan your week" }');
  expect(file("src/routes/index.tsx")?.content).toContain(
    '<RepaymentChart\n          name="repayment"\n          texts="pages.home.repayment"\n          title="Your repayments"',
  );
  // The components are the project's: written once, never again (zone "custom").
  expect(file("src/custom/pages/Planner.tsx")?.zone).toBe("custom");
  expect(file("src/custom/sections/RepaymentChart.tsx")?.content).toContain(
    "export function RepaymentChart({ name, texts, title, text }: CustomSectionProps)",
  );
  expect(file("src/generated/custom.ts")?.zone).toBe("generated");
});

test("a section of your own with a load file gets its records from the page's server function", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Loans }
models:
  Rate: { fields: { percent: decimal! } }
  Post: { fields: { title: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      repayment: { custom: RepaymentChart }
      map: { custom: BranchMap }
      again: { custom: RepaymentChart }
      news: { records: Post }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home], read: [Post] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (sectionLoads: string[]) =>
    generateApp(ir, { smithableVersion: "0.0.0", auth, sectionLoads }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  const loaded = route(["RepaymentChart"]);
  expect(loaded).toContain(
    'import { load as loadRepaymentChart } from "#/custom/sections/RepaymentChart.load.server";',
  );
  // As the viewer, in the one server function; each section's own, and none when it is refused.
  for (const name of ["repayment", "again"]) {
    expect(loaded).toContain(
      `    "${name}": await asCaller(viewer, async (caller) => ({ data: await loadRepaymentChart(caller) })).catch(unlessRefused),`,
    );
    expect(loaded).toContain(`{data["${name}"] && (`);
    expect(loaded).toContain(`data={data["${name}"].data}`);
    expect(loaded).toContain(`const result = (await getHomeRows())["${name}"];`);
  }
  expect(loaded).toContain('check(pageAccess["home"], viewer);\n  return {');
  expect(loaded).toContain("if (!result) throw new AccessDenied(false);");
  expect(loaded.match(/createServerFn\(\)/g)).toHaveLength(1);
  expect(loaded).toContain(
    '<BranchMap\n          name="map"\n          texts="pages.home.map"\n        />',
  );
  // Without the file the route is as before, and a file no section has is not asked for.
  expect(route([])).not.toMatch(/asCaller|\.load\.server|data\["repayment"\]/);
  expect(route(["Gone"])).toBe(route([]));
});

test("refresh checks the current viewer before running a section's load", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Loans }
pages:
  home:
    route: /
    landing:
      hero:
      repayment: { custom: RepaymentChart }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: {}, staff: {} }
defaultRole: staff
`,
    },
    ir,
  ).auth as AuthIR;
  const route =
    generateApp(ir, { auth, smithableVersion: "0.0.0", sectionLoads: ["RepaymentChart"] }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  const rows = route.slice(
    route.indexOf("const getHomeRows ="),
    route.indexOf("export const Route"),
  );
  const refresh = /refresh: (async \(\) => \{[^}]+\})/.exec(route)?.[1];
  const path: string = "../templates/src/kit/access.ts";
  const { check, unlessRefused, AccessDenied } = await import(path);
  const [home] = ir.pages;
  if (!home) throw new Error("Missing test page");
  let viewer: { id: string; role: string } | null = { id: "1", role: "admin" };
  let reads = 0;
  const given = {
    check,
    unlessRefused,
    AccessDenied,
    pageAccess: { home: pageAccess(home, auth) },
    currentViewer: async () => viewer,
    createServerFn: () => ({ handler: (fn: unknown) => fn }),
    asCaller: (who: unknown, run: (caller: unknown) => unknown) => run(who),
    loadRepaymentChart: async () => ++reads,
  };
  const read = new Function(...Object.keys(given), `${rows}\nreturn ${refresh};`)(
    ...Object.values(given),
  );
  expect(await read()).toBe(1);
  viewer = { id: "2", role: "staff" };
  await expect(read()).rejects.toMatchObject({ status: 403 });
  viewer = null;
  await expect(read()).rejects.toMatchObject({ status: 401 });
  expect(reads).toBe(1);
});

test("a page of your own with a load file loads after the page's own rule, and refresh reads again", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Loans }\npages:\n  planner: { custom: Planner }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: {}, staff: {} }
defaultRole: staff
`,
    },
    ir,
  ).auth as AuthIR;
  const files = (pageLoads?: string[]) =>
    generateApp(ir, { auth, smithableVersion: "0.0.0", ...(pageLoads ? { pageLoads } : {}) });
  const at = (made: ReturnType<typeof files>, path: string) =>
    made.find((f) => f.path === path)?.content ?? "";
  const path = "src/routes/planner/index.tsx";
  const loaded = files(["Planner"]);
  const route = at(loaded, path);
  expect(route).toContain('import { load } from "#/custom/pages/Planner.load.server";');
  expect(route).toContain("loader: () => getPlannerData(),");
  expect(route).toContain("data={data}");
  expect(route.match(/createServerFn\(\)/g)).toHaveLength(1);
  // The list of what the app answers has the page's one function, for those who may open the page.
  const answers = JSON.parse(at(loaded, ".smithable/answers.json")).entries;
  const entry = answers.find((e: { handler?: string }) => e.handler === "getPlannerData");
  expect(entry).toMatchObject({ kind: "function", source: "pages.planner", methods: ["GET"] });
  expect(entry.access).toEqual(pageAccess(ir.pages[0] as SpecIR["pages"][number], auth));
  // Without the file the route is as before, and a file no page has is not asked for.
  expect(at(files(), path)).not.toMatch(/createServerFn|load|refresh/);
  expect(at(files(["Gone"]), path)).toBe(at(files(), path));
  // The stub sends its owner to the load file.
  expect(at(loaded, "src/custom/pages/Planner.tsx")).toContain("Planner.load.server.ts");

  const kit: string = "../templates/src/kit/access.ts";
  const { check } = await import(kit);
  const read = route.slice(
    route.indexOf("const getPlannerData ="),
    route.indexOf("export const Route"),
  );
  const refresh = /refresh: (async \(\) => [^}]+?) \}\}/.exec(route)?.[1];
  let viewer: { id: string; role: string } | null = { id: "1", role: "admin" };
  let reads = 0;
  const given = {
    check,
    pageAccess: { planner: pageAccess(ir.pages[0] as SpecIR["pages"][number], auth) },
    currentViewer: async () => viewer,
    createServerFn: () => ({ handler: (fn: unknown) => fn }),
    asCaller: (who: unknown, run: (caller: unknown) => unknown) => run(who),
    load: async () => ++reads,
  };
  const again = new Function(...Object.keys(given), `${read}\nreturn ${refresh};`)(
    ...Object.values(given),
  );
  expect(await again()).toBe(1);
  viewer = { id: "2", role: "staff" };
  await expect(again()).rejects.toMatchObject({ status: 403 });
  viewer = null;
  await expect(again()).rejects.toMatchObject({ status: 401 });
  // Refused before it ran, not after.
  expect(reads).toBe(1);
});

test("a dashboard page can be customized from the generated source or a hand-edited route", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Order:\n    fields: { total: money! }\npages:\n  orders: { crud: Order }\n  overview:\n    route: /\n    dashboard:\n      orders: { count: Order }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
    },
    ir,
  ).auth as AuthIR;
  const options = { smithableVersion: "0.0.0", auth };
  const source = customPageSource(ir, "overview", options);
  expect(source).toContain('const route = getRouteApi("/");');
  expect(source).toContain('import { pageUi } from "#/generated/pages";');
  expect(source).toContain("export function OverviewPage()");
  expect(source).toContain("route.useLoaderData()");

  const generated =
    generateApp(ir, options).find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  const edited = generated.replace("<PageHeader", '<div className="banner" /><PageHeader');
  const moved = customPageFromEdit(ir, "overview", options, edited);
  expect(moved.ok).toBe(true);
  if (moved.ok) {
    expect(moved.source).toContain('const route = getRouteApi("/");');
    expect(moved.source).toContain('import { pageUi } from "#/generated/pages";');
    expect(moved.source).toContain("export function OverviewPage()");
    expect(moved.source).toContain('<div className="banner" />');
    // Whom the page sends on, and to where, stays the route's.
    expect(generated).toContain('leadOn("overview", context.viewer);');
    expect(moved.source).not.toContain("leadOn");
  }
});

test("a custom action displays its declared result on the action page", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Workshop }
models:
  Job: { fields: { name: string! } }
actions:
  checkStatus:
    custom: true
    input: { job: Job! }
    output: { nextStep: string!, ready: bool }
  resetStatus:
    custom: true
    input: { job: Job! }
pages:
  jobs: { crud: Job, actions: [checkStatus, resetStatus] }
`,
  });
  expect(diagnostics).toEqual([]);
  const spec = ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [jobs], read: [Job] }\n",
    },
    spec,
  ).auth as AuthIR;
  const files = generateApp(spec, { smithableVersion: "0.0.0", auth });
  const result = files.find((f) => f.path === "src/routes/jobs/actions/check-status.tsx")?.content;
  expect(result).toContain("setResult(await checkStatus_action({ data: values }));");
  expect(result).toContain("{result ? (");
  expect(result).toContain('{"Next step"}');
  expect(result).toContain("result.nextStep");
  expect(result).toContain("result.ready");
  expect(result).toContain("onClick={back}>{w.back}");
  expect(result).not.toContain("await back();");

  const noResult = files.find(
    (f) => f.path === "src/routes/jobs/actions/reset-status.tsx",
  )?.content;
  expect(noResult).toContain("await back();");
  expect(noResult).not.toContain("useState");
});
