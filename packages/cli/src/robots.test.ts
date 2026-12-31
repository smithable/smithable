import { stripTypeScriptTypes } from "node:module";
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
import { allowedByRobots, SITE_LIMITS } from "./site-fetch-policy.js";

/** What a robots.txt says to a reader of the site, and the addresses its sitemap lists. */
function site(languages: Language[], pages: string, open: string) {
  const file = generated(languages, pages, open);
  const constant = (path: string, name: string) =>
    JSON.parse(new RegExp(`const ${name} = (.*);`).exec(file(path))?.[1] ?? "null");
  const robots: string = constant("src/routes/robots[.]txt.ts", "ROBOTS");
  const own: string[] = constant("src/routes/sitemap[.]xml.ts", "PAGES");
  const listed = ["", ...languages.map((code) => `/${code}`)].flatMap((under) =>
    own.map((page) => (page === "/" ? under || "/" : under + page)),
  );
  return { may: (path: string) => allowedByRobots(robots, path), listed };
}

/** The files of an app with these pages, open to visitors as said. */
function generated(languages: Language[], pages: string, open: string, read = "Dish, Post") {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Cafe }
models:
  Dish: { fields: { name: string! } }
  Order: { fields: { name: string! } }
  Post: { fields: { title: string!, address: string unique, body: markdown! } }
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
public: { pages: [${open}], read: [${read}], create: [Order] }
`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: { ...emptyContent(), languages, translations: {} },
  });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

/** What the app's robots.txt and sitemap answer, run with these articles in the blog. */
async function answers(
  languages: Language[],
  pages: string,
  open: string,
  articles: { id: number; address: string | null }[],
) {
  const file = generated(languages, pages, open);
  const answer = async (path: string): Promise<string> => {
    const code = stripTypeScriptTypes(file(path).replace(/^import .*$/gm, "")).replace(
      "export const Route =",
      "return",
    );
    const route = new Function("createFileRoute", "originOf", "OFFERED", "postData", code)(
      () => (options: unknown) => options,
      () => "https://cafe.example",
      { others: languages },
      // The visitors' read: anyone else's would be given to a stranger.
      { list: async (viewer: unknown) => (viewer === null ? articles : []) },
    );
    return (await route.server.handlers.GET({ request: {} })).text();
  };
  const robots = await answer("src/routes/robots[.]txt.ts");
  const listed = [
    ...(await answer("src/routes/sitemap[.]xml.ts")).matchAll(/<loc>([^<]*)<\/loc>/g),
  ].map(([, address]) => (address ?? "").replace("https://cafe.example", ""));
  return { robots, listed, may: (path: string) => allowedByRobots(robots, path) };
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

const BLOG =
  "  blog: { route: /, articles: Post }\n  desk: { route: /desk, landing: { hero: {} } }\n";

test.each<{ languages: Language[] }>([{ languages: [] }, { languages: ["sv"] }])(
  "each article of a public blog at the start of the site is open, and no private page: $languages",
  async ({ languages }) => {
    const { robots, listed, may } = await answers(languages, BLOG, "blog", [
      { id: 7, address: null },
      { id: 6, address: "a day/at the café & more?" },
      { id: 5, address: "spring" },
      // Addresses the app has itself, whichever case they are written in.
      { id: 4, address: "staff" },
      { id: 3, address: "Desk" },
      { id: 2, address: "sign-in" },
      { id: 8, address: "robots.txt" },
      { id: 9, address: "sv" },
      // A sign that robots.txt reads as "anything".
      { id: 1, address: "*" },
    ]);
    const unders = ["", ...languages.map((code) => `/${code}`)];
    expect(listed.filter((path) => !may(path))).toEqual([]);
    expect([...listed].sort()).toEqual(
      unders
        .flatMap((under) => [
          under || "/",
          `${under}/7`,
          `${under}/${encodeURIComponent("a day/at the café & more?")}`,
          `${under}/spring`,
          `${under}/%2A`,
          // "sv" is an article's address until the app is offered in Swedish.
          ...(languages.length ? [] : ["/sv"]),
        ])
        .sort(),
    );
    for (const under of unders) {
      expect(may(`${under}/spring?utm_source=mail`)).toBe(true);
      for (const shut of [
        "/staff",
        "/staff/1",
        "/desk",
        "/Desk",
        "/sign-in",
        "/api/live",
        "/5",
        "/spring-draft",
        "/spring/more",
      ])
        expect([under + shut, may(under + shut)]).toEqual([under + shut, false]);
    }
    expect(robots).toMatch(/^User-agent: \*\n(Allow: \S+\n)+Disallow: \/\nSitemap: \S+\n$/);
  },
);

test("a robots.txt of very many articles ends with what closes the rest, within what is read of it", async () => {
  const many = Array.from({ length: 20_000 }, (_, i) => ({
    id: 20_000 - i,
    address: `an-article-with-a-rather-long-address-${20_000 - i}`,
  }));
  const { robots, may } = await answers(["sv"], BLOG, "blog", many);
  expect(robots.length).toBeLessThan(SITE_LIMITS.robotsBytes - 100_000);
  expect(robots).toMatch(/\nDisallow: \/\nSitemap: \S+\n$/);
  // The newest are open, in every language; the oldest stay closed, as all that is private.
  expect(may("/an-article-with-a-rather-long-address-20000")).toBe(true);
  expect(may("/sv/an-article-with-a-rather-long-address-20000")).toBe(true);
  expect(may("/an-article-with-a-rather-long-address-1")).toBe(false);
  expect(may("/staff")).toBe(false);
});

test("a blog whose articles visitors may not read asks for none of them", () => {
  const file = generated([], BLOG, "blog", "Dish");
  for (const path of ["src/routes/robots[.]txt.ts", "src/routes/sitemap[.]xml.ts"])
    expect(file(path)).not.toContain("postData");
  expect(file("src/routes/robots[.]txt.ts")).toContain("Disallow: /");
});
