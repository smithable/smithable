import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

test("a landing section's look from smithable.ux.yml is its component's props", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      features:\n      testimonials:\n      footer:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: split, image: left }\n      features: { columns: 4 }\n      testimonials: { layout: carousel }\n",
    },
    ir,
  ).ux;
  // Sections of items show only with items.
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  home:\n    features: { items: [{ title: Fast }] }\n    testimonials: { items: [{ quote: Great, name: Ann }] }\n",
    },
    ir,
  ).content;
  if (!content || !ux) throw new Error("the files do not validate");
  const route =
    generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  // The hero's side is imageSide: its image is the picture.
  expect(route).toContain('layout="split"\n          imageSide="left"');
  expect(route).toContain("columns={4}");
  expect(route).toContain('layout="carousel"');
});

test("a landing page's own theme is a second scope in theme.css, and its font is installed", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      footer:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: corporate }\npages:\n  home: { theme: { preset: playful } }\n",
    },
    ir,
  ).ux;
  if (!ux) throw new Error("no ux");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent(), ux });
  const css = files.find((f) => f.path === "src/theme.css")?.content ?? "";
  expect(css).toContain(
    '@import "@fontsource-variable/source-sans-3";\n@import "@fontsource-variable/source-sans-3/wght-italic.css";\n@import "@fontsource-variable/nunito-sans";\n@import "@fontsource-variable/nunito-sans/wght-italic.css";',
  );
  expect(css).toContain("/* The home page's own theme: playful");
  expect(css).toContain('[data-page="home"] {');
  // Dark as the visitor's appearance resolves on <html> (src/kit/appearance.ts): the app's, then
  // the page's own.
  expect(css).toMatch(
    /:root\[data-appearance="dark"\] \{[^}]*\}\n\[data-appearance="dark"\] \[data-page="home"\] \{/,
  );
  expect(css).not.toContain("prefers-color-scheme");
  const pkg = JSON.parse(files.find((f) => f.path === "package.json")?.content ?? "{}");
  expect(Object.keys(pkg.dependencies)).toEqual(
    expect.arrayContaining([
      "@fontsource-variable/source-sans-3",
      "@fontsource-variable/nunito-sans",
    ]),
  );
});

test("a hero's shortcut to a page behind sign-in shows only to those who may open it", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Status }\nmodels:\n  Incident: { fields: { title: string! } }\npages:\n  home:\n    route: /\n    landing:\n      hero: { shortcuts: [open, history] }\n  open: { crud: Incident }\n  history: { crud: Incident, route: /history }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { pages: [home, open], read: [Incident] }\n",
    },
    ir,
  ).auth as AuthIR;
  const home =
    generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  expect(home).toContain('{ to: "/open", label: pageUi["open"].title');
  expect(home).toContain('...(allows(pageAccess["history"], viewer) ? [{ to: "/history"');
  expect(home).toMatch(/import \{ [^}]*\ballows\b[^}]*\} from "#\/kit\/access";/);
});

test("robots.txt lets search engines read the public pages and nothing else", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n  items: { crud: Item }\n  orders: { crud: Item, route: /orders }\n",
  }).ir as SpecIR;
  const robots = (publicPart: string) => {
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n${publicPart}`,
      },
      ir,
    ).auth as AuthIR;
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
        (f) => f.path === "src/routes/robots[.]txt.ts",
      )?.content ?? ""
    );
  };
  expect(robots("public: { pages: [home, items], read: [Item] }\n")).toContain(
    'const ROBOTS = "User-agent: *\\nAllow: /$\\nAllow: /?\\nAllow: /items\\nAllow: /assets/\\nAllow: /images/\\nAllow: /media/\\nAllow: /files/\\nAllow: /.well-known/assetlinks.json\\nDisallow: /\\n";',
  );
  expect(robots("")).toContain(
    'const ROBOTS = "User-agent: *\\nAllow: /.well-known/assetlinks.json\\nDisallow: /\\n";',
  );
});

test("a landing page's header look is the layout's header prop; without one the layout has none (sticky, the kit's default)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      footer:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (text: string) => {
    const ux = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir).ux;
    if (!ux) throw new Error("the ux file does not validate");
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent(), ux }).find(
        (f) => f.path === "src/routes/index.tsx",
      )?.content ?? ""
    );
  };
  expect(route("pages:\n  home: { header: { position: scrolling } }\n")).toContain(
    'header={{ position: "scrolling" }}',
  );
  expect(route("")).not.toContain("header={{");
});

test("a picture in several widths gives the browser its files by width; one without, none", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      gallery:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  home:\n    hero:\n      image: { src: images/hero.webp, alt: A harbour, width: 1536, widths: [800, 2400] }\n    gallery: { items: [{ image: { src: images/a.webp, alt: A table } }] }\n",
    },
    ir,
  ).content;
  if (!content) throw new Error("the files do not validate");
  const route =
    generateApp(ir, { smithableVersion: "0.0.0", auth, content }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  expect(route).toContain(
    'srcSet: "/images/hero-800.webp 800w, /images/hero.webp 1536w, /images/hero-2400.webp 2400w"',
  );
  // The gallery's picture has one width: no srcSet.
  expect(route.match(/srcSet/g)).toHaveLength(1);
});

test("a stored picture's files are its copies under /media/ by width, and a hero takes fit and focal", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const id = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1\npages:\n  home:\n    hero:\n      image: { asset: ${id}, alt: A harbour, width: 1600, widths: [480, 960] }\n`,
    },
    ir,
  ).content;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: split, fit: contain, focal: top }\n",
    },
    ir,
  ).ux;
  if (!content || !ux) throw new Error("the files do not validate");
  const route =
    generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  expect(route).toContain(`src: "/media/${id}/w1600.webp"`);
  expect(route).toContain(
    `srcSet: "/media/${id}/w480.webp 480w, /media/${id}/w960.webp 960w, /media/${id}/w1600.webp 1600w"`,
  );
  expect(route).toContain('fit="contain"');
  expect(route).toContain('focal="top"');
});

test("a hero's point for a phone reaches its page, and only where it is given (T3532)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (look: string) =>
    generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      ux: validateUx(
        {
          path: "smithable.ux.yml",
          text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: ${look}\n`,
        },
        ir,
      ).ux,
    }).find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  expect(route("{ layout: photo, phoneFocal: right }")).toContain('phoneFocal="right"');
  expect(route("{ layout: photo }")).not.toContain("phoneFocal");
});

test("a section's heading beside its content is one column on a phone, in the same order", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Site }\nmodels:\n  Service: { fields: { name: string! } }\npages:\n  home:\n    route: /\n    landing:\n      services: { records: Service }\n      faq:\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (look: string) => {
    const ux = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      services: ${look}\n      faq: ${look}\n`,
      },
      ir,
    ).ux;
    const content = validateContent(
      {
        path: "smithable.content.yml",
        text: "smithableContent: 0.1\npages:\n  home:\n    faq: { title: Questions, items: [{ question: Why?, answer: So. }] }\n",
      },
      ir,
    ).content;
    if (!ux || !content) throw new Error("the files do not validate");
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, ux, content }).find((f) =>
        /src\/routes\/(_app\/)?index\.tsx$/.test(f.path),
      )?.content ?? ""
    );
  };
  expect(route("{ heading: aside }").match(/heading="aside"/g)).toHaveLength(2);
  expect(route("{ band: none }")).not.toContain("heading=");
  // The kit draws one heading for both, before the content, and splits the columns from lg only.
  const kit = TEMPLATES["src/kit/LandingSection.tsx"] ?? "";
  const view = kit.slice(
    kit.indexOf("function SectionView("),
    kit.indexOf("export function Section("),
  );
  expect(view.match(/<h2/g)).toHaveLength(1);
  expect(view).toContain("<HeadingAside head={head}");
  const above = view.slice(view.indexOf(") : ("));
  // The column a text section's heading takes too.
  const aside = kit.slice(
    kit.indexOf("export function HeadingAside("),
    kit.indexOf("function SectionView("),
  );
  for (const drawn of [aside.slice(aside.indexOf('data-heading="aside"')), above]) {
    expect(drawn).toContain("{head}");
    expect(drawn.indexOf("{head}")).toBeLessThan(drawn.indexOf("{children}"));
  }
  for (const [, columns] of aside.matchAll(/(\S*)grid-cols/g)) expect(columns).toMatch(/^lg:/);
});
