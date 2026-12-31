import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type Language,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { allowedByRobots } from "./site-fetch-policy.js";

/** What a robots.txt says to a reader of the site, and the addresses its sitemap lists. */
function site(languages: Language[], pages: string, open: string) {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Cafe }
models:
  Dish: { fields: { name: string! } }
  Order: { fields: { name: string! } }
pages:
${pages}  staff: { crud: Order, route: /staff }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
admins: [owner@acme.dev]
defaultAccess: private
public: { pages: [${open}], read: [Dish], create: [Order] }
`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: { ...emptyContent(), languages, translations: {} },
  });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  const constant = (path: string, name: string) =>
    JSON.parse(new RegExp(`const ${name} = (.*);`).exec(file(path))?.[1] ?? "null");
  const robots: string = constant("src/routes/robots[.]txt.ts", "ROBOTS");
  const own: string[] = constant("src/routes/sitemap[.]xml.ts", "PAGES");
  const listed = ["", ...languages.map((code) => `/${code}`)].flatMap((under) =>
    own.map((page) => (page === "/" ? under || "/" : under + page)),
  );
  return { may: (path: string) => allowedByRobots(robots, path), listed };
}

test.each<{ languages: Language[] }>([{ languages: [] }, { languages: ["sv"] }])(
  "robots.txt opens every address of the sitemap, and no private page: $languages",
  ({ languages }) => {
    const { may, listed } = site(
      languages,
      "  home: { route: /, landing: { hero: {} } }\n  menu: { crud: Dish }\n  book: { crud: Order }\n",
      "home, menu, book",
    );
    expect(listed).toHaveLength(3 * (languages.length + 1));
    expect(listed.filter((path) => !may(path))).toEqual([]);
    for (const under of ["", ...languages.map((code) => `/${code}`)]) {
      // A link with a campaign's mark is the same page.
      expect(may(`${under || "/"}?utm_source=mail`)).toBe(true);
      expect(may(`${under}/menu?page=2`)).toBe(true);
      for (const shut of ["/staff", "/staff/1", "/sign-in", "/api/live"])
        expect([under + shut, may(under + shut)]).toEqual([under + shut, false]);
    }
    // A language the app is not offered in has no pages.
    expect(may("/de/menu")).toBe(false);
  },
);

test("a form at the start of the site is open to search engines, as the sitemap says", () => {
  const { may, listed } = site(["sv"], "  book: { route: /, crud: Order }\n", "book");
  expect(listed).toEqual(["/new", "/sv/new"]);
  expect(listed.filter((path) => !may(path))).toEqual([]);
  expect([may("/12"), may("/sv/12"), may("/staff")]).toEqual([false, false, false]);
});
