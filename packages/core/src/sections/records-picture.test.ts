import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateContent } from "../content.js";
import { recordsPicture } from "../section-looks.js";
import { validateSpec } from "../spec.js";
import { validateUx } from "../ux.js";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Maker: { fields: { name: string! } }
  Service:
    fields:
      name: string!
      about: text
      price: money
      level: easy | hard
      on: date
      photo: picture
      maker: Maker
      twice: { type: money, formula: price * 2 }
pages:
  home:
    route: /
    landing:
      hero: {}
      services: { records: Service }
      prices: { records: Service, view: table }
      days: { records: Service, view: calendar, starts: on }
  services: { crud: Service }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
if (!ir) throw new Error("the shop does not read");
const looks = (sections: string) => {
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages: { home: { sections: ${sections} } }\n`,
    },
    ir,
    [],
  );
  return { looks: ux?.pages.home?.looks, said: diagnostics.map((d) => d.message) };
};
const shop = (sections: string) => ({
  spec,
  ux: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      services: ${sections}\n`,
});
const apply = (files: Parameters<typeof applyOperation>[0], op: string, args: object) => {
  const result = applyOperation(files, op, args as Record<string, unknown>);
  return result.ok ? result.files : result.message;
};

test("a records section's order is a stored field with an order, either way", () => {
  for (const sort of ["name", "-price", "level", "-on"])
    expect(looks(`{ services: { sort: ${sort} } }`)).toEqual({
      looks: { services: { sort } },
      said: [],
    });
  expect(looks("{ prices: { sort: price } }").said).toEqual([]);
});

test("an order by what may be kept from a visitor, or by nothing stored, is refused", () => {
  // A reference a visitor may not read is a dash on its record, a held picture is left out.
  for (const sort of ["maker", "-maker", "photo", "twice", "about"]) {
    const read = looks(`{ services: { sort: ${sort} } }`);
    expect(read.said, sort).toEqual([
      `"sort" needs a stored field of Service with an order (a name, a number, a date, a choice): ${sort.replace("-", "")} is not one.`,
    ]);
    expect(read.looks?.services?.sort, sort).toBeUndefined();
  }
  expect(looks("{ services: { sort: prise } }").said).toEqual([
    'Service has no field named "prise" to sort by.',
  ]);
});

test("a week, dates and a calendar keep the order of their date", () => {
  for (const sections of [
    "{ services: { layout: week, sort: price } }",
    "{ services: { layout: dates, sort: price } }",
    "{ days: { sort: price } }",
  ])
    expect(looks(sections).said, sections).toEqual([
      '"sort" goes with cards, a list, a grid, a ledger or a table; a week, dates and a calendar go by their date.',
    ]);
  const dated = apply(shop("{ sort: -price }"), "setSectionLook", {
    page: "home",
    section: "services",
    key: "layout",
    value: "dates",
  });
  expect(dated).toMatchObject({ ux: expect.stringContaining("layout: dates") });
  expect(dated).not.toMatchObject({ ux: expect.stringContaining("sort") });
});

test("the order is set by the operation, follows a renamed field and goes with a removed one", () => {
  const set = apply(shop("{ layout: list }"), "setSectionLook", {
    page: "home",
    section: "services",
    key: "sort",
    value: "-price",
  });
  expect(set).toMatchObject({ ux: expect.stringContaining("sort: -price") });
  const files = shop("{ layout: list, sort: -level }");
  expect(
    apply(files, "renameField", { model: "Service", from: "level", to: "effort" }),
  ).toMatchObject({
    ux: expect.stringContaining("sort: -effort"),
  });
  const gone = apply(files, "removeField", { model: "Service", field: "level" });
  expect(gone).toMatchObject({ ux: expect.stringContaining("layout: list") });
  expect(gone).not.toMatchObject({ ux: expect.stringContaining("sort") });
});

test("a records section's picture stands beside its list or behind it, never with a table or a calendar", () => {
  const section = (name: string) => {
    const found = ir.pages[0]?.sections.find((s) => s.name === name);
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  expect(recordsPicture(section("services"), undefined)).toBe("right");
  expect(recordsPicture(section("services"), { image: "behind" })).toBe("behind");
  expect(recordsPicture(section("prices"), { image: "left" })).toBeUndefined();
  expect(recordsPicture(section("days"), undefined)).toBeUndefined();
  expect(recordsPicture(section("hero"), { image: "left" })).toBeUndefined();
  expect(looks("{ services: { image: behind } }").said).toEqual([]);
  expect(looks("{ services: { image: under } }").said).toEqual([
    '"image" of the look of services on page "home" is one of right, left, behind.',
  ]);
  const said = (name: string) =>
    validateContent(
      {
        path: "smithable.content.yml",
        text: `smithableContent: 0.1\npages: { home: { ${name}: { image: { src: images/shop.webp, alt: The shop } } } }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.message);
  expect(said("services")).toEqual([]);
  expect(said("prices")).toEqual([
    'The image of "prices" of page "home" is not shown: a table takes the section\'s width.',
  ]);
  expect(
    apply(shop("{ image: left }"), "setSectionPicture", {
      page: "home",
      section: "services",
      src: "images/shop.webp",
      alt: "The shop",
    }),
  ).toMatchObject({ content: expect.stringContaining("images/shop.webp") });
});
