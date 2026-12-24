import { validateAuth, validateContent, validateSpec, YamlEditor } from "@smithable/core";
import { expect, test } from "vitest";
import { STARTERS } from "./starters.gen.js";
import { placeWebsitePages, websitePages } from "./website-sections.js";

const draft = {
  "smithable.yml":
    "smithable: 0.1\napp: { name: Workshop }\npages:\n  home:\n    route: /\n    landing: { hero: { button: info, secondButton: info }, footer: {} }\n  info:\n    route: /info\n    landing: { hero: {}, footer: {} }\n",
  "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, info] }\n",
  "smithable.content.yml":
    "smithableContent: 0.1\npages:\n  home:\n    hero: { title: Sample, secondButton: Another }\n",
};
const page = (path: string, html: string) => ({
  id: "p",
  url: `https://studio.example${path}`,
  html,
  depth: 0,
  fetchedAt: "2026-01-01T00:00:00.000Z",
  bytes: html.length,
});
const source = [
  page(
    "/",
    '<header><a href="/visit">Arrange a visit</a></header><main><h1>Small batch furniture</h1><p>We work in oak.</p><h2>Our process</h2><p>Made by hand.</p></main>',
  ),
  page(
    "/visit",
    '<main><h1>At the workshop</h1><h2>Choose a time</h2><form><input name="name"></form><h2>What to bring</h2><ul><li>Sketches</li><li>Plans</li></ul><h2 hidden>Private</h2></main>',
  ),
] as const;
function place(full: boolean) {
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const pages = websitePages([...source], full);
  const files = placeWebsitePages(draft, ir, pages, full);
  const result = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const made = result.ir;
  if (!made) throw new Error("Missing draft");
  const content = validateContent(
    { path: "smithable.content.yml", text: files["smithable.content.yml"] ?? "" },
    made,
  );
  expect(content.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const access = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
    made,
  );
  expect(access.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(access.auth?.public.create).toEqual(["WebsiteEnquiry"]);
  expect(access.auth?.public.read).toEqual([]);
  const visit = made.pages.find((p) => p.route === (full ? "/visit" : "/contact"));
  expect(visit?.sections.map((s) => s.kind)).toEqual(
    full ? ["hero", "contact", "features", "footer"] : ["hero", "contact", "footer"],
  );
  const hero = made.pages[0]?.sections[0];
  expect(hero?.button).toBe(visit?.id);
  expect(hero?.secondButton).toBeUndefined();
  expect(
    new YamlEditor(files["smithable.content.yml"] ?? "").has([
      "pages",
      "home",
      "hero",
      "secondButton",
    ]),
  ).toBe(false);
  return JSON.stringify(files);
}
test("a sample keeps the landing structure but no source words", () => {
  expect(place(false)).not.toMatch(/hand|oak|furniture|Arrange a visit|Sketches|Private/);
});
test("a full import keeps headings, paragraphs and ordered list items", () => {
  const value = place(true);
  expect(value).toContain("Small batch furniture");
  expect(value).toContain("Made by hand.");
  expect(value).toContain("Sketches");
  expect(value).not.toContain("Private");
});

test("the most repeated leading action wins, with ties in home order and unrelated links ignored", () => {
  const html =
    '<header><a href="/booking">Booking</a><a href="/visit">Visit</a></header><main><h1>Home</h1></main>';
  const pages = websitePages(
    [
      page("/", html),
      source[1],
      page("/booking", '<header><a href="/visit">Visit</a></header><h1>Book</h1>'),
    ],
    true,
  );
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const button = () =>
    new YamlEditor(placeWebsitePages(draft, ir, pages, true)["smithable.yml"] ?? "").get([
      "pages",
      "home",
      "landing",
      "hero",
      "button",
    ]);
  expect(button()).toBe("website2");
  if (!pages[2]) throw new Error("Missing booking page");
  pages[2].actions = [];
  expect(button()).toBe("website3");
});

test("a button that already led to a part of its page keeps leading there", () => {
  const files = {
    ...draft,
    "smithable.yml": draft["smithable.yml"].replace(
      "button: info, secondButton: info }, footer: {} }",
      "button: { section: faq } }, faq: , footer: {} }",
    ),
  };
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const placed = placeWebsitePages(
    files,
    ir,
    websitePages([page("/", "<h1>Home</h1>")], true),
    true,
  );
  const hero = validateSpec({ path: "smithable.yml", text: placed["smithable.yml"] ?? "" })
    .ir?.pages.find((p) => p.id === "home")
    ?.sections.find((s) => s.kind === "hero");
  expect(hero).toMatchObject({ button: "home", buttonSection: "faq" });
});

test("sample cards and illustrated prose retain their kind without names or copy", () => {
  const html =
    "<main><header><h1>Oak</h1></header><h2>Work</h2><article><h3>Table</h3><p>Wide</p></article><article><h3>Chair</h3></article><h2>Workshop</h2><p>Story</p><img><img><img></main>";
  const [a, b] = websitePages([page("/?p=1", html), page("/?p=2", html)], false);
  expect(a?.path).not.toBe(b?.path);
  expect(a?.blocks.map((x) => [x.lead, x.items.length, x.prose])).toEqual([
    [true, 0, false],
    [false, 2, false],
    [false, 0, true],
  ]);
  expect(JSON.stringify(a)).not.toMatch(/Oak|Work|Table|Chair|Story/);
});

const intro = "<h1>Workshop</h1><p>Oak tables</p>";
{
  const full = true;
  test.each(Object.entries(STARTERS))(
    "places a phone action, a simple home and a heading block on %s",
    (_, files) => {
      const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
      if (!ir) throw new Error("Missing starter");
      const placeHome = (html: string) => {
        const placed = placeWebsitePages(files, ir, websitePages([page("/", html)], full), full);
        const made = validateSpec({
          path: "smithable.yml",
          text: placed["smithable.yml"] ?? "",
        }).ir;
        if (!made) throw new Error("Invalid imported pages");
        return made.pages;
      };
      const phone = placeHome(`${intro}<a href="tel:+15550123">Call</a>`);
      const contact = phone.find((p) => p.route === "/contact");
      expect(contact?.sections.some((s) => s.kind === "contact")).toBe(true);
      expect(
        phone.some((p) => p.sections[0]?.kind === "hero" && p.sections[0].button === contact?.id),
      ).toBe(true);
      expect(placeHome(intro).some((p) => p.sections[0]?.kind === "hero")).toBe(true);
      const blocks = placeHome(`${intro}<h2>Services</h2><p>Repairs</p>`);
      expect(
        blocks.some((p) => p.sections[0]?.kind === "hero" && p.sections[1]?.kind === "text"),
      ).toBe(true);
    },
  );
}

test("a failed placement names the refused operation and reason", () => {
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const pages = websitePages([page("/", intro)], true);
  expect(() => placeWebsitePages({ ...draft, "smithable.yml": "" }, ir, pages, true)).toThrow(
    /setHeroButtons.*: .+/,
  );
});

/** A sample placed on these files, checked whole, with what a visitor can open and send. */
function sample(files: Record<string, string>, pages: Parameters<typeof websitePages>[0]) {
  const before = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!before) throw new Error("Missing draft");
  let left: number[] = [];
  const run = () =>
    placeWebsitePages(files, before, websitePages(pages, false), false, (out) => {
      left = out;
    });
  const placed = run();
  expect(run()).toEqual(placed);
  const spec = validateSpec({ path: "smithable.yml", text: placed["smithable.yml"] ?? "" });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!spec.ir) throw new Error("Invalid sample");
  const { ir } = spec;
  const access = (from: Record<string, string>, of: typeof ir) =>
    validateAuth({ path: "smithable.auth.yml", text: from["smithable.auth.yml"] ?? "" }, of).auth;
  const ids = new Set(ir.pages.map((p) => p.id));
  for (const page of ir.pages)
    for (const s of page.sections)
      for (const to of [s.button, s.secondButton]) if (to) expect(ids).toContain(to);
  const content = placed["smithable.content.yml"] ?? "";
  expect(content).not.toMatch(
    /Overview \d|Ask us for more information|Contact us for details|Service \d|More information/,
  );
  return {
    placed,
    left,
    before,
    ir,
    content: new YamlEditor(content),
    menu: ir.navigation.find((n) => n.name === "main")?.pages ?? [],
    was: access(files, before)?.public,
    now: access(placed, ir)?.public,
  };
}
const filler = (path: string) =>
  page(path, "<main><h1>Oak</h1><p>Wide</p><h2>Ash</h2><ul><li>Elm</li></ul><img></main>");
const write = (path: string) =>
  page(path, "<main><h1>Oak</h1><p>Wide</p><h2>Ash</h2><form><input></form></main>");
const withForm = {
  ...draft,
  "smithable.yml":
    "smithable: 0.1\napp: { name: Workshop }\nmodels:\n  Message: { fields: { name: string!, text: text! } }\npages:\n  home:\n    route: /\n    landing: { hero: {}, footer: {} }\n  ask:\n    route: /ask\n    landing: { hero: {}, contact: { form: Message }, footer: {} }\nnavigation: { main: [home, ask] }\n",
  "smithable.auth.yml":
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [a@example.com]\npublic: { pages: [home, ask], create: [Message] }\n",
};

test("a sample makes no page or section of filler, and grants nothing for it (T3720)", () => {
  const made = sample(withForm, [filler("/"), filler("/a"), page("/b", "<p>Bare</p>")]);
  expect(made.left).toEqual([1, 2]);
  expect(made.ir.pages.map((p) => p.id)).toEqual(["home", "ask"]);
  expect(made.ir.pages[0]?.sections.map((s) => s.kind)).toEqual(["hero", "footer"]);
  expect(made.menu).toEqual(["home", "ask"]);
  expect(made.now).toEqual(made.was);
});

test("a sample's form gets its page only where a visitor cannot write yet", () => {
  const [first, second] = [write("/a"), write("/b")];
  const made = sample(draft, [filler("/"), first, second]);
  // The second form, like the filler, has nothing new; the first is the contact page, whatever the
  // site called it.
  expect(made.left).toEqual([2]);
  const form = made.ir.pages.find((p) => p.route === "/contact");
  expect(form?.sections.map((s) => s.kind)).toEqual(["hero", "contact", "footer"]);
  expect(made.menu).toContain(form?.id);
  expect(made.now?.create).toEqual(["WebsiteEnquiry"]);
  expect(made.content.get(["pages", form?.id ?? "", "title"])).toBe("Get in touch");

  // The draft's own page at /contact, no landing page, keeps it: the form's page stands beside it.
  const taken = sample(
    {
      ...draft,
      "smithable.yml": draft["smithable.yml"].replace(
        /^pages:\n/m,
        "pages:\n  contact: { sections: { about: { text } } }\n",
      ),
    },
    [filler("/"), first],
  );
  expect(taken.ir.pages.find((p) => p.sections.some((s) => s.form))?.route).toBe("/contact-us");

  const has = sample(withForm, [filler("/"), first]);
  expect(has.left).toEqual([1]);
  expect(has.ir.models.map((m) => m.name)).toEqual(["Message"]);
  expect(has.now).toEqual(has.was);
});

test("what visitors send by an added form is read on a page of the administrators (T5349)", () => {
  const signedIn = {
    ...draft,
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [a@example.com]\npublic: { pages: [home, info] }\n",
  };
  const unseen = (files: Record<string, string>, ir: Parameters<typeof validateAuth>[1]) =>
    validateAuth(
      { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
      ir,
    ).diagnostics.filter((d) => d.code === "public-create-unseen");
  const made = sample(signedIn, [filler("/"), write("/a")]);
  const page = made.ir.pages.find((p) => p.id === "enquiries");
  expect(page?.pattern).toEqual({ kind: "data", models: ["WebsiteEnquiry"], all: false });
  expect(made.menu).toContain("enquiries");
  expect(made.now?.pages).not.toContain("enquiries");
  expect(made.now?.create).toEqual(["WebsiteEnquiry"]);
  expect(unseen(made.placed, made.ir)).toEqual([]);
  // A page of all the data shows it already, and an app without sign-in has nobody to show it to.
  const admin = {
    ...signedIn,
    "smithable.yml": `${draft["smithable.yml"]}  admin: { data: all }\n`,
  };
  const has = sample(admin, [filler("/"), write("/a")]);
  expect(has.now?.create).toEqual(["WebsiteEnquiry"]);
  expect(has.ir.pages.map((p) => p.id)).not.toContain("enquiries");
  const open = sample(draft, [filler("/"), write("/a")]);
  expect(open.ir.pages.map((p) => p.id)).not.toContain("enquiries");
  // There the check says so, with what can be done.
  expect(unseen(open.placed, open.ir)).toHaveLength(1);
});

test("a sample's main action leads to the form that is there, or where the draft said", () => {
  const visit = '<header><a href="/book">Go</a></header><main><h1>Oak</h1></main>';
  const button = (files: Record<string, string>, html: string) =>
    sample(files, [page("/", html), write("/book")]).ir.pages[0]?.sections[0]?.button;
  expect(button(withForm, visit)).toBe("ask");
  expect(button(withForm, '<main><h1>Oak</h1><a href="tel:+15550123">Call</a></main>')).toBe("ask");
  expect(
    sample(draft, [
      page("/", '<header><a href="/book">Go</a></header><h1>Oak</h1>'),
      filler("/book"),
    ]).ir.pages[0]?.sections[0]?.button,
  ).toBe("info");
  // A phone link alone: a sample has no number, so the draft's button and pages stay.
  const phone = sample(draft, [
    page("/", "<main><h1>Oak</h1><a href='tel:+15550123'>Call</a></main>"),
  ]);
  expect(phone.ir.pages.map((p) => p.id)).toEqual(["home", "info"]);
  expect(phone.ir.pages[0]?.sections[0]?.button).toBe("info");
  expect(phone.menu).toEqual(["home"]);
  expect(phone.now).toEqual(phone.was);
});

test("a section the draft wrote keeps its words, in the source's order", () => {
  const files = {
    ...draft,
    "smithable.yml": draft["smithable.yml"].replace(
      "secondButton: info }, footer",
      "secondButton: info }, about: { text }, list: { features }, footer",
    ),
    "smithable.content.yml":
      "smithableContent: 0.1\npages:\n  home:\n    hero: { title: Sample, secondButton: Another }\n    about: { title: Ours, text: Drafted. }\n    list: { title: Drafted list, items: [{ title: One }] }\n",
  };
  const made = sample(files, [
    page("/", "<main><h1>Oak</h1><h2>Ash</h2><ul><li>Elm</li></ul><h2>Fir</h2><p>Wide</p></main>"),
  ]);
  expect(made.ir.pages[0]?.sections.map((s) => s.name)).toEqual([
    "hero",
    "list",
    "about",
    "footer",
  ]);
  expect(made.content.get(["pages", "home", "about"])).toEqual({ title: "Ours", text: "Drafted." });
  expect(made.content.get(["pages", "home", "list", "title"])).toBe("Drafted list");
});

test.each(Object.entries(STARTERS))(
  "a sample of filler leaves %s its own pages, menu and public list",
  (_, files) => {
    const made = sample(files, [filler("/"), filler("/a")]);
    const rooted = made.before.pages.some((p) => p.route === "/");
    // No heading is written from the draft's name, which its owner may have typed another for.
    const start = made.ir.pages.find((p) => p.route === "/");
    if (start?.pattern.kind === "landing") {
      const at = ["pages", start.id, "hero", "title"];
      const was = new YamlEditor(files["smithable.content.yml"] ?? "");
      expect(made.content.has(at) ? made.content.get(at) : undefined).toBe(
        was.has(at) ? was.get(at) : undefined,
      );
    }
    expect(made.ir.pages.length).toBe(made.before.pages.length + (rooted ? 0 : 1));
    expect(made.ir.models.length).toBe(made.before.models.length);
    expect(made.now?.create).toEqual(made.was?.create);
    expect(made.now?.read).toEqual(made.was?.read);
    if (rooted) expect(made.now?.pages).toEqual(made.was?.pages);
  },
);
