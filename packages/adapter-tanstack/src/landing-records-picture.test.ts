import {
  type AuthIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop }
models:
  Maker: { fields: { name: string! } }
  Service:
    fields: { name: string!, price: money, on: date, state: open | hidden, maker: Maker }
pages:
  home:
    route: /
    landing:
      hero:
      services: { records: Service, where: { state: open }, limit: 4 }
      features:
  services: { crud: Service }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
public: { pages: [home, services], read: [{ Service: { where: { state: open } } }] }
`,
  },
  ir,
).auth as AuthIR;
const image = "{ src: images/shop.webp, alt: The shop }";
/** The app with this look of its services, and a picture for them (`own`) or for its features. */
const app = (look: string, own?: string, features = "") => {
  const { ux } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages: { home: { sections: { services: ${look} } }, services: { table: { sort: name } } }\n`,
    },
    ir,
    [],
  );
  const { content } = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1\npages: { home: { services: { title: Prices${own ? `, image: ${own}` : ""} }, features: { ${features}items: [{ title: Fast }] } } }\n`,
    },
    ir,
  );
  if (!ux || !content) throw new Error("the files do not validate");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux, content });
  return (path: string) => files.find((f) => f.path === path)?.content;
};
const ROUTE = "src/routes/index.tsx";
const KIT = [
  "src/kit/LandingRecordCards.tsx",
  "src/kit/LandingSection.tsx",
  "src/kit/LandingPicture.tsx",
  "src/styles.css",
];

test("loaves is the visible heading and loafs is still the table name", () => {
  const { ir: bakery } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Rye House }
models: { Loaf: { fields: { name: string! } } }
pages:
  home: { route: /, landing: { hero: {}, bread: { records: Loaf } } }
  loaves: { crud: Loaf }
`,
  });
  if (!bakery) throw new Error("the bakery does not validate");
  const { auth: bakeryAuth } = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    bakery,
  );
  if (!bakeryAuth) throw new Error("the bakery's auth does not validate");
  const files = generateApp(bakery, { smithableVersion: "0.0.0", auth: bakeryAuth });
  const read = (path: string) => files.find((file) => file.path === path)?.content;
  expect(read(ROUTE)).toContain("title={loafUi.pluralLabel}");
  expect(read("src/generated/loaf.ts")).toContain('pluralLabel: "Loaves"');
  expect(read("src/db/schema.ts")).toContain('sqliteTable("loafs"');
});

test("a records section's picture is given with its place; its rows, links and filter are as without it", () => {
  const plain = app("{ layout: list }")(ROUTE) ?? "";
  for (const [look, at] of [
    ["{ layout: list }", "right"],
    ["{ layout: list, image: left }", "left"],
    ["{ layout: list, image: behind }", "behind"],
  ] as const) {
    const route = app(look, image)(ROUTE) ?? "";
    const picture = /\n {10}picture=\{\{[^}]*\}\}/.exec(route)?.[0] ?? "";
    expect(picture).toContain(`at: "${at}"`);
    expect(picture).toContain('src: "/images/shop.webp"');
    // Nothing else of the page differs: the same query as the same viewer, the same cards and links.
    expect(route.replace(picture, "")).toBe(plain);
  }
});

test("beside a picture the heading stands over the list; behind it the heading may stand aside", () => {
  expect(app("{ heading: aside }", image)(ROUTE)).not.toContain('heading="aside"');
  expect(app("{ heading: aside, image: behind }", image)(ROUTE)).toContain('heading="aside"');
  expect(app("{ heading: aside }")(ROUTE)).toContain('heading="aside"');
});

test("an app without such a picture has none of its code, whatever its look says or other sections show", () => {
  const without = app("{ layout: list }");
  expect(without("src/kit/LandingPicture.tsx")).toBeUndefined();
  for (const path of KIT)
    expect(without(path) ?? "", path).not.toMatch(/section-picture|data-on-photo/);
  // A look with no picture to place, and a picture behind another kind of section.
  const others = [
    app("{ layout: list, image: behind }"),
    app("{ layout: list }", undefined, `image: ${image}, `),
  ];
  for (const other of others) for (const path of KIT) expect(other(path), path).toBe(without(path));
  expect(others[0]?.(ROUTE)).toBe(without(ROUTE));
  const withOne = app("{ layout: list }", image);
  for (const path of KIT) expect(withOne(path), path).toBeDefined();
  expect(withOne("src/styles.css")).toContain("[data-on-photo] > *,");
});

test("the section's own order is the query's, before the limit, and only the visitor's records are in it", () => {
  const listed = app("{ layout: list }");
  const sorted = app("{ layout: list, sort: -price }");
  const row = (route = "") => /"services": (await .*),/.exec(route)?.[1];
  const order = (column: string, down = "") =>
    `sql\`\${schema.services.${column}} is null, \${schema.services.${column}}${down}\``;
  const query = (by: string) =>
    `await serviceData.list(viewer, eq(schema.services.state, "open"), 4, ${by})`;
  expect(row(listed(ROUTE))).toBe(query(order("name")));
  expect(row(sorted(ROUTE))).toBe(query(order("price", " desc")));
  expect(row(app("{ sort: on }")(ROUTE))).toBe(query("dateOrder(schema.services.on, false)"));
  // The page has the rows of that one call, and nothing is a prop of the kit's.
  expect(sorted(ROUTE)?.match(/serviceData\./g)).toHaveLength(1);
  expect(sorted(ROUTE)).not.toMatch(/\ssort=/);
  // Who may read what is the same file's as without it; it is run on a table in the CLI's
  // landing-order-runtime.test.ts.
  const data = "src/generated/service.server.ts";
  expect(sorted(data)).toBeDefined();
  expect(sorted(data)).toBe(listed(data));
});
