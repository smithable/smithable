import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  type ThemeIR,
  themeNamed,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    fields:
      name: string!
      email: email
      phone: phone
      segment: smb | enterprise
      creditLimit: { type: money, min: 0, max: 100000 }
      notes: text
pages:
  customers: { crud: Customer }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [customers], read: [Customer], create: [Customer] }\n",
  },
  ir,
).auth as AuthIR;
const ux = validateUx(
  {
    path: "smithable.ux.yml",
    text: `smithableUx: 0.1
pages:
  customers:
    table: { sort: -creditLimit, view: cards }
    form:
      columns: 2
      sections:
        - { name: contact, fields: [name, email, phone] }
        - { name: terms, fields: [creditLimit, segment] }
      control: { creditLimit: slider, segment: radio, notes: textarea }
`,
  },
  ir,
).ux;
const content =
  validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  customers:\n    form: { sections: { contact: { title: How to reach them } } }\n",
    },
    ir,
  ).content ?? emptyContent();
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

test("the form's sections, columns and controls reach the routes as props; the list its sort and view", () => {
  const form = file("src/routes/customers/new.tsx");
  const oneLine = form.replace(/\s+/g, " ").replace(/,( ?[}\]])/g, "$1");
  expect(oneLine).toContain(
    '{ name: "contact", title: "How to reach them", fields: ["name", "email", "phone"] }',
  );
  expect(oneLine).toContain(
    '{ name: "terms", title: "Terms", fields: ["creditLimit", "segment"] }',
  );
  expect(form).toContain("formColumns={2}");
  expect(form).toContain(
    'control={{ creditLimit: "slider", segment: "radio", notes: "textarea" }}',
  );
  const list = file("src/routes/customers/index.tsx");
  expect(list).toContain('orderOf({ field: schema.customers.creditLimit }, "-field", "en")');
  expect(list).toContain("rows={rows}");
  expect(list).toContain('view="cards"');
  expect(file("src/generated/customer.ts").replace(/\s+/g, " ")).toMatch(/min: 0, max: 100000/);
});

test("without any of it the routes are as before", () => {
  const plain = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const form = plain.find((f) => f.path === "src/routes/customers/new.tsx")?.content ?? "";
  expect(form).not.toContain("sections=");
  expect(form).not.toContain("control=");
  expect(plain.find((f) => f.path === "src/routes/customers/index.tsx")?.content).not.toContain(
    "sortRows",
  );
});

test("linked card images share a clipped, input-aware motion default", () => {
  const styles = file("src/styles.css");
  expect(styles).toMatch(
    /@media \(prefers-reduced-motion: no-preference\) and \(any-hover: hover\) and \(any-pointer: fine\)\s*\{\s*\[data-link-card\] \[data-link-card-image\] \{\s*transition: scale var\(--motion-slow\) var\(--motion-ease\);/,
  );
  expect(styles).toContain(
    "[data-link-card]:is(:hover, :focus-visible, :has(a:focus-visible)) [data-link-card-image]",
  );
  expect(styles).toContain("scale: var(--picture-grow, 1);");

  expect(TEMPLATES["src/kit/LandingHero.tsx"]).toContain(
    'data-link-card={s.image ? "" : undefined}',
  );
  const cards = TEMPLATES["src/kit/LandingRecordCards.tsx"];
  expect(cards).toContain('data-link-card={card.href && card.picture ? "" : undefined}');
  expect(cards).toContain('<div className="shrink-0 overflow-hidden">{image}</div>');
  const articles = TEMPLATES["src/kit/Articles.tsx"];
  expect(articles).toContain('data-link-card={item.picture ? "" : undefined}');
  expect(articles).toMatch(
    /<div className="overflow-hidden">\s*<AiMarked[\s\S]*data-link-card-image=""/,
  );
});

test("a landing section's eyebrow and its columns reach the page as props; unsaid, none", () => {
  const site = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Bistro }
models:
  Dish: { fields: { name: string! } }
pages:
  home:
    route: /
    landing: { hero: {}, dishes: { records: Dish }, faq: {}, gallery: {} }
  dishes: { crud: Dish }
`,
  }).ir as SpecIR;
  const page = (uxText: string) => {
    const texts =
      validateContent(
        {
          path: "smithable.content.yml",
          text: `smithableContent: 0.1
pages:
  home:
    hero: { eyebrow: Open daily }
    dishes: { eyebrow: Popular dishes, title: Favorite meals }
    faq: { items: [{ question: Open on Sundays?, answer: Yes. }] }
    gallery: { items: [{ image: { src: images/a.webp, alt: A table } }] }
`,
        },
        site,
      ).content ?? emptyContent();
    return (
      generateApp(site, {
        smithableVersion: "0.0.0",
        auth: validateAuth(
          {
            path: "smithable.auth.yml",
            text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, dishes], read: [Dish] }\n",
          },
          site,
        ).auth as AuthIR,
        content: texts,
        ux: validateUx({ path: "smithable.ux.yml", text: uxText }, site).ux,
      }).find((f) => f.path === "src/routes/index.tsx")?.content ?? ""
    );
  };
  const looked = page(
    "smithableUx: 0.1\npages:\n  home:\n    sections: { dishes: { layout: grid, columns: 6 }, faq: { layout: list, columns: 2 }, gallery: { columns: 5 } }\n",
  );
  expect(looked).toContain('eyebrow="Open daily"');
  expect(looked).toContain('eyebrow="Popular dishes"');
  // The FAQ has no eyebrow in the content file, so it gets none.
  expect(looked.match(/eyebrow=/g)).toHaveLength(2);
  expect(looked).toContain("columns={6}");
  expect(looked).toContain("columns={2}");
  expect(looked).toContain("columns={5}");
  // Nothing said: no columns, and the kit keeps its own (cards 3, grid 4, gallery 3, FAQ 1).
  expect(page("smithableUx: 0.1\n")).not.toContain("columns=");
});

test("a section's band, a banded theme's every second section, a hero's second button and the photo layout reach the page", () => {
  const baseSite = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Bistro }
models:
  Dish: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero: { secondButton: dishes }
      dishes: { records: Dish }
      story: { text: }
      faq: {}
      gallery: {}
      callToAction: {}
      footer: {}
  dishes: { crud: Dish }
`,
  }).ir as SpecIR;
  const modern = themeNamed("modern") as ThemeIR;
  const stripes: ThemeIR = {
    ...modern,
    name: "stripes",
    style: { ...modern.style, surfaces: { ...modern.style.surfaces, sections: "banded" } },
  };
  const page = (uxText: string, contentText = "", site = baseSite) => {
    const texts =
      validateContent(
        {
          path: "smithable.content.yml",
          text: `smithableContent: 0.1
pages:
  home:
${contentText}    faq: { items: [{ question: Open on Sundays?, answer: Yes. }] }
    gallery: { items: [{ image: { src: images/a.webp, alt: A table } }] }
`,
        },
        site,
      ).content ?? emptyContent();
    return (
      generateApp(site, {
        smithableVersion: "0.0.0",
        auth: validateAuth(
          {
            path: "smithable.auth.yml",
            text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, dishes], read: [Dish] }\n",
          },
          site,
        ).auth as AuthIR,
        content: texts,
        themes: [stripes],
        ux: validateUx({ path: "smithable.ux.yml", text: uxText }, site, [stripes]).ux,
      }).find((f) => f.path === "src/routes/index.tsx")?.content ?? ""
    );
  };
  const bandOf = (code: string, component: string) =>
    /band="(\w+)"/.exec(code.split(`<${component}\n`)[1]?.split("/>")[0] ?? "")?.[1];
  // Nothing said: no band anywhere, and the second button's words are its page's title.
  const plain = page("smithableUx: 0.1\n");
  expect(plain).not.toContain("band=");
  expect(plain).toContain('secondLink={{ to: "/dishes", label: pageUi["dishes"].title }}');
  const hidden = structuredClone(baseSite);
  const landing = hidden.pages.find((entry) => entry.pattern.kind === "landing")?.pattern;
  const hero =
    landing?.kind === "landing" && landing.sections.find((section) => section.kind === "hero");
  if (!hero) throw new Error("Missing the test hero");
  hero.hideButton = true;
  const markup = page("smithableUx: 0.1\n", "", hidden).split("<Hero\n")[1]?.split("/>")[0];
  expect(markup).toContain("secondLink=");
  expect(markup).not.toContain("\n          link=");
  // Bands as the ux file gives them, and the photo hero.
  const banded = page(
    "smithableUx: 0.1\npages:\n  home:\n    sections: { hero: { layout: photo }, faq: { band: inverse }, callToAction: { band: primary } }\n",
    "    hero: { secondButton: Our menu }\n",
  );
  expect(banded).toContain('layout="photo"');
  expect(banded).toContain('secondLink={{ to: "/dishes", label: "Our menu" }}');
  expect(bandOf(banded, "Faq")).toBe("inverse");
  expect(bandOf(banded, "CallToAction")).toBe("primary");
  expect(bandOf(banded, "RecordCards")).toBeUndefined();
  // A banded theme: counting from the first section after the hero, the second, fourth… are
  // muted (the text section with no words shows nothing and is not counted; the footer neither),
  // unless a section says its own band.
  const alternating = page("smithableUx: 0.1\ntheme: { preset: stripes }\n");
  expect(bandOf(alternating, "RecordCards")).toBeUndefined();
  expect(bandOf(alternating, "Faq")).toBe("muted");
  expect(bandOf(alternating, "Gallery")).toBeUndefined();
  expect(bandOf(alternating, "CallToAction")).toBe("muted");
  const own = page(
    "smithableUx: 0.1\ntheme: { preset: stripes }\npages:\n  home:\n    sections: { faq: { band: none }, gallery: { band: primary } }\n",
  );
  expect(bandOf(own, "Faq")).toBe("none");
  expect(bandOf(own, "Gallery")).toBe("primary");
  expect(bandOf(own, "CallToAction")).toBe("muted");
});

test("ledgers use currency for money or a configured unit for numbers, and can hide either", () => {
  const home = (uxText: string, withPrice: boolean) => {
    const site = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Rooms }
models:
  Room: { fields: { name: string!, note: string, seats: int${withPrice ? ", price: money" : ""} } }
pages:
  home:
    route: /
    landing:
      rooms: { records: Room }
  rooms: { crud: Room }
`,
    }).ir as SpecIR;
    return (
      generateApp(site, {
        smithableVersion: "0.0.0",
        auth: validateAuth(
          {
            path: "smithable.auth.yml",
            text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, rooms], read: [Room] }\n",
          },
          site,
        ).auth as AuthIR,
        ux: validateUx({ path: "smithable.ux.yml", text: uxText }, site, []).ux,
      }).find((f) => f.path === "src/routes/index.tsx")?.content ?? ""
    );
  };
  const rows = (option = "", withPrice = false) =>
    home(
      `smithableUx: 0.1\npages: { home: { sections: { rooms: { layout: ledger${option} } } } }\n`,
      withPrice,
    );
  const ledger = rows();
  expect(ledger).toContain('layout="ledger"');
  expect(ledger).toContain("amount: row.seats == null ? undefined : numberText(row.seats),");
  const withUnit = rows(", figure: places");
  expect(withUnit).toContain(
    'amount: row.seats == null ? undefined : numberText(row.seats) + " places",',
  );
  expect(withUnit).not.toContain("figure=");
  const hidden = rows(", figure: false");
  expect(hidden).toContain('layout="ledger"');
  expect(hidden).not.toContain("amount:");
  expect(hidden).not.toContain("numberText");
  expect(home("smithableUx: 0.1\n", false)).not.toContain("amount:");
  const money = rows(", figure: places", true);
  expect(money).toContain(
    "amount: row.price == null ? undefined : moneyText(row.price, app.currency),",
  );
  expect(money).not.toContain(' + " places"');
  expect(rows(", figure: false", true)).not.toContain("amount:");
});

test("an inline list's rows pick their references, with the choices loaded with the record (A 215)", () => {
  const shop = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Product: { fields: { name: string! } }
  Order:
    fields:
      number: string!
      lines: OrderLine[]
  OrderLine: { fields: { order: Order!, product: Product!, quantity: int! = 1 } }
pages:
  orders: { crud: Order }
  products: { crud: Product }
navigation:
  main: [orders, products]
`,
  }).ir as SpecIR;
  const route =
    generateApp(shop, {
      smithableVersion: "0.0.0",
      auth: validateAuth(
        {
          path: "smithable.auth.yml",
          text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [orders, products], read: [Order, Product, OrderLine] }\n",
        },
        shop,
      ).auth as AuthIR,
      ux: validateUx(
        {
          path: "smithable.ux.yml",
          text: "smithableUx: 0.1\npages: { orders: { record: { lists: { lines: inline }, header: summary } } }\n",
        },
        shop,
        [],
      ).ux,
    }).find((f) => f.path === "src/routes/orders/$id.tsx")?.content ?? "";
  // For whoever may add a line; the others read them.
  expect(route).toContain(
    "rowOptions: { lines: found.canAdd?.lines ? { productId: await productFormOptions() } : undefined }",
  );
  expect(route).toContain('fields={["productId","quantity"]}');
  expect(route).toContain(
    "options={rowOptions.lines && { ...rowOptions.lines, productId: { ...rowOptions.lines.productId, find: (query) => productFormOptions({ data: { ...query } }) } }}",
  );
  expect(route).toContain(
    "createOrderLine({ data: { ...values, orderId: row.id } as never, headers: once })",
  );
  expect(route).toContain("<RecordSummary");
});

test("finite theme defaults change actual generated navigation and hero markup deterministically", () => {
  const site = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: {name: Things}\nmodels: {Item: {fields: {name: string!}}}\npages:\n  home: {route: /, landing: {hero: {}, catalog: {records: Item}}}\n  items: {crud: Item}\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: {pages: [home, items], read: [Item]}\n",
    },
    site,
  ).auth as AuthIR;
  const theme: ThemeIR = {
    ...(themeNamed("modern") as ThemeIR),
    name: "direction",
    source: "project",
    defaults: {
      app: { navigation: "topbar" },
      sections: { hero: { layout: "cover", overlay: "dark" } },
    },
  };
  const text = "smithableUx: 0.1\ntheme: {preset: direction}\n";
  const ux = validateUx({ path: "smithable.ux.yml", text }, site, [theme], auth).ux;
  expect(ux).toBeDefined();
  const options = { smithableVersion: "0.0.0", auth, ux, themes: [theme] };
  const files = generateApp(site, options);
  expect(generateApp(site, options)).toEqual(files);
  expect(files.find((f) => f.path === "src/routes/__root.tsx")?.content).toContain(
    'navigation="topbar"',
  );
  expect(files.find((f) => f.path === "src/routes/index.tsx")?.content).toContain('layout="cover"');
  expect(text).not.toContain("pages:");
});

test("cards name a cover the ux file gives to the kit, and pictures that open", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields: { name: string!, before: picture, photos: pictures }
pages:
  projects: { crud: Project }
`,
  }).ir as SpecIR;
  const listOf = (table: string) => {
    const look = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  projects:\n    table: ${table}\n`,
      },
      spec,
    ).ux;
    return (
      generateApp(spec, {
        smithableVersion: "0.0.0",
        auth: validateAuth(
          { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
          spec,
        ).auth as AuthIR,
        ux: look,
      }).find((f) => f.path === "src/routes/projects/index.tsx")?.content ?? ""
    );
  };
  const byRule = listOf("{ view: cards }");
  expect(byRule).toContain('view="cards"\n        cover="before"');
  expect(byRule).not.toContain("opens=");
  expect(listOf("{ view: cards, cover: photos, open: picture }")).toContain(
    'view="cards"\n        cover="photos"\n        opens="picture"',
  );
});
