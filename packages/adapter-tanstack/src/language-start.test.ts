import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The kit's file, as the generated apps get it (a path the build does not follow).
type Offered = { main: string; others: string[]; public: string[]; own?: string[] };
const path: string = "../templates/src/kit/language.ts";
const { isPublic, languageOf } = (await import(path)) as {
  isPublic(path: string, offered: Offered): boolean;
  languageOf(pathname: string, cookies: string, offered: Offered): string;
};

/** What an app with these pages offers, and its route files. */
function app(pages: string, open: string) {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Paper }
models:
  Story: { fields: { title: string!, address: string unique, body: markdown! } }
  Order: { fields: { name: string! } }
pages:
${pages}  staff: { crud: Order, route: /staff }
  desk: { crud: Order, route: /office/desk }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
admins: [owner@acme.dev]
defaultAccess: private
public: { pages: [${open}], read: [Story], create: [Order] }
`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: { ...emptyContent(), languages: ["sv"], translations: {} },
  });
  const module = files.find((f) => f.path === "src/generated/languages.ts")?.content ?? "";
  const offered = JSON.parse(/OFFERED: Offered = (.*);/.exec(module)?.[1] ?? "") as Offered;
  return { offered, routes: files.map((f) => f.path).filter((p) => p.startsWith("src/routes/")) };
}

const BLOG = "  blog: { route: /, articles: Story }\n";
const LIST = "  stories: { crud: Story, route: / }\n";
const FORM = "  ask: { crud: Order, route: / }\n";
const LANDING =
  "  home: { route: /, landing: { hero: {} } }\n  menu: { crud: Story, route: /menu }\n";

test.each([
  ["a blog", BLOG, "blog", ["/spring", "/office"]],
  ["a list", LIST, "stories", ["/3", "/new"]],
])(
  "the addresses under %s at the start of the site are public, the app's others are not",
  (_, pages, open, under) => {
    const { offered, routes } = app(pages, open);
    for (const address of ["/", ...under]) {
      expect(isPublic(address, offered), address).toBe(true);
      // In the address's language, whatever was chosen before on a signed-in page.
      expect(languageOf(address, "lang=sv", offered), address).toBe("en");
      expect(languageOf(`/sv${address === "/" ? "" : address}`, "", offered), address).toBe("sv");
    }
    const own = [
      "/sign-in",
      "/Staff",
      "/staff/3",
      "/staff/new",
      "/office/desk",
      "/health",
      "/_serverFn/x",
    ];
    for (const address of own) {
      expect(isPublic(address, offered), address).toBe(false);
      expect(languageOf(address, "lang=sv", offered), address).toBe("sv");
    }
    // Every other route the app has: none is taken for an article's or a record's.
    for (const file of routes) {
      const address = file
        .slice("src/routes".length)
        .replace(/(\/index)?\.tsx?$/, "")
        .replaceAll("[.]", "~")
        .replace(/\[(.+?)\]/g, "$1");
      if (/^(\/(__root|\$.*|new))?$/.test(address)) continue;
      const asked = address.replaceAll(".", "/").replaceAll("~", ".").replace(/\$\w*/g, "x");
      expect(isPublic(asked, offered), file).toBe(false);
    }
  },
);

test("a public form at the start has its New page and its records in the address's language, as under any public page", () => {
  const { offered } = app(FORM, "ask");
  expect(isPublic("/new", offered)).toBe(true);
  expect(isPublic("/3", offered)).toBe(true);
  expect(isPublic("/staff", offered)).toBe(false);
});

test("an app with no address open at the start says nothing of it", () => {
  const { offered } = app(LANDING, "home, menu");
  expect(offered).toEqual({ main: "en", others: ["sv"], public: ["/", "/menu"] });
  expect(isPublic("/menu/3", offered)).toBe(true);
  expect(isPublic("/menus", offered)).toBe(false);
  expect(isPublic("/3", offered)).toBe(false);
});
