import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Note: { fields: { title: string! } }\npages:\n  notes: { crud: Note }\n",
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;

test("the ux file's navigation puts the menu in a bar across the top, and chrome sets its surface (look-gap §4)", () => {
  const files = (ux: string) => {
    const read = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${ux}` }, ir);
    expect(read.diagnostics).toEqual([]);
    const out = generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
      ux: read.ux,
    });
    const at = (path: string) => out.find((f) => f.path === path)?.content ?? "";
    return { root: at("src/routes/__root.tsx"), theme: at("src/theme.css") };
  };
  const top = files("navigation: topbar-centered\nchrome: dark\n");
  expect(top.root).toContain(' navigation="topbar-centered" menus={menus}');
  expect(top.theme).toContain(
    "/* The menu's surface: dark (chrome in the ux file), its hover read on it. */\n:root {\n  --sidebar: var(--foreground);",
  );
  // Unsaid: the sidebar, and the theme's own menu colours.
  const plain = files("");
  expect(plain.root).not.toContain("navigation=");
  expect(plain.theme).not.toContain("The menu's surface");
  // The sidebar said in so many words is the default too.
  expect(files("navigation: sidebar\n").root).not.toContain("navigation=");
});

const withSite = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Note: { fields: { title: string! } }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n  notes: { crud: Note }\n  people: { crud: Note }\n",
}).ir as SpecIR;
const siteAuth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\npublic: { pages: [home] }\ndefaultAccess: shared\n",
  },
  withSite,
).auth as AuthIR;
const generated = (ux: string, spec = withSite) => {
  const read = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${ux}` }, spec);
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const out = generateApp(spec, {
    smithableVersion: "0.0.0",
    auth: siteAuth,
    content: emptyContent(),
    ux: read.ux,
  });
  const at = (path: string) => out.find((f) => f.path === path)?.content ?? "";
  return {
    root: at("src/routes/__root.tsx"),
    theme: at("src/theme.css"),
    home: at("src/routes/index.tsx"),
    all: out,
  };
};

test("the menu's placement and background reach the shell by route, and nothing is written when unsaid (T4299)", () => {
  const unsaid = generated("navigation: topbar\n");
  expect(unsaid.root).not.toContain("menuRules");
  expect(unsaid.theme).not.toContain("data-menu-tone");
  expect(unsaid.home).not.toContain('"menu"');
  const said = generated(
    "menu: { placement: top, tone: soft }\npages:\n  people:\n    menu: { placement: none, tone: contrast }\n  notes:\n    menu: { placement: auto }\n",
  );
  // The app's and each workspace page's choice by route, auto kept; the landing page has none.
  expect(said.root).toContain(
    'menuRules={{"app":{"placement":"top","tone":"soft"},"pages":{"/notes":{"placement":"auto"},"/people":{"placement":"none","tone":"contrast"}}}}',
  );
  // The tones' surfaces are written once, with the hover read on them.
  expect(said.theme).toContain('[data-menu-tone="plain"]');
  expect(said.theme).toContain('[data-menu-tone="soft"]');
  expect(said.theme).toContain('[data-menu-tone="contrast"]');
  expect(said.theme).toContain(
    "--hover: color-mix(in oklab, var(--sidebar-foreground) 12%, transparent)",
  );
  // Deterministic.
  expect(generated("menu: { placement: top, tone: soft }\n").root).toBe(
    generated("menu: { placement: top, tone: soft }\n").root,
  );
});

test("a placement of none draws no public menu links on the pages it reaches, and auto or top give them back (T4299)", () => {
  const hidden = 'site={{ ...site, hidden: [...(site.hidden ?? []), "menu"] }}';
  // The app's none: the landing page and the site frame's other pages.
  const app = generated("menu: { placement: none }\n");
  expect(app.home).toContain(hidden);
  // A page that says auto or top keeps its links over the app's none.
  const own = generated(
    "menu: { placement: none }\npages:\n  home:\n    menu: { placement: auto }\n",
  );
  expect(own.home).not.toContain(hidden);
  expect(own.home).toContain("site={site}");
  // The header's own menu part and this stay separate keys: either hides, neither deletes the other.
  const both = generated("menu: { placement: none }\nheader: { menu: false }\n");
  expect(both.home).toContain(hidden);
  expect(generated("header: { menu: false }\n").home).not.toContain(hidden);
  // Side on a landing page is refused, so the site frame never gets it.
  const refused = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  home:\n    menu: { placement: side }\n",
    },
    withSite,
  );
  expect(refused.diagnostics.some((d) => d.code === "invalid-value")).toBe(true);
});

test("a page with a frame of its own, or none, takes no workspace menu rule (T4299)", () => {
  const out = generated("pages:\n  people:\n    frame: none\n    menu: { placement: none }\n");
  expect(out.root).not.toContain("menuRules");
  const kit = out.all.find((f) => f.path === "src/kit/AppShell.tsx")?.content ?? "";
  expect(kit).toContain("data-menu-tone");
  expect(kit).toContain("menuOf(");
});
