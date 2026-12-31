import { expect, test } from "vitest";
import { applyOperation, findOperation, parseOperationArgs } from "./apply.js";
import { type AuthIR, validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import type { SpecIR } from "./ir.js";
import { siteButton, siteMenus, siteTarget } from "./site-menu.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

// The public site's menu in groups (docs/design/page-sections.md §4).
const spec = (more = "") => `smithable: 0.1
app: { name: Shop }
models:
  Course:
    fields: { name: string!, startsAt: datetime }
  Guide:
    fields: { name: string! }
pages:
  home:
    landing: { hero: }
  courses:
    crud: Course
  plan:
    calendar: Course
  guides:
    crud: Guide
  about:
    sections: { story: { text: } }
  prices:
    sections: { list: { text: } }
  people:
    sections: { who: { text: } }
  contact:
    sections: { how: { text: } }
  ledger:
    sections: { books: { text: } }
navigation: [courses]
${more}`;
const PUBLIC = "home, courses, plan, guides, about, prices, people, contact";
const read = (more = "", ux = "", pages = PUBLIC) => {
  const result = validateSpec({ path: "smithable.yml", text: spec(more) });
  if (!result.ir) throw new Error(JSON.stringify(result.diagnostics));
  const ir = result.ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\npublic: { pages: [${pages}], read: [Course, Guide] }\n`,
    },
    ir,
  ).auth as AuthIR;
  const looked = validateUx(
    { path: "smithable.ux.yml", text: `smithableUx: 0.1\n${ux}` },
    ir,
    [],
    auth,
  );
  if (!looked.ux) throw new Error(JSON.stringify(looked.diagnostics));
  return {
    ir,
    diagnostics: [...result.diagnostics, ...looked.diagnostics],
    button: siteButton(ir, auth, looked.ux),
    menus: siteMenus(ir, auth, looked.ux).map((m) => `${m.name}: ${m.pages.join(" ")}`),
  };
};

test("unsaid, every page of the site stands alone; groups keep the rest in front of them", () => {
  expect(read().menus).toEqual(["main: courses plan guides about prices people contact"]);
  expect(read("siteNavigation:\n  learn: [plan, courses]\n  us: [about]").menus).toEqual([
    "main: guides prices people contact",
    "learn: plan courses",
    "us: about",
  ]);
});

test("with main, or as a list, the menu is exactly what is listed, in that order", () => {
  expect(read("siteNavigation:\n  learn: [courses]\n  main: [prices]").menus).toEqual([
    "learn: courses",
    "main: prices",
  ]);
  expect(read("siteNavigation: [prices, about]").menus).toEqual(["main: prices about"]);
});

test("a page that is not on the site is left out and said; an empty group is not drawn", () => {
  const { menus, diagnostics } = read("siteNavigation:\n  main: [prices]\n  books: [ledger]");
  expect(menus).toEqual(["main: prices"]);
  expect(diagnostics.filter((d) => d.code === "site-menu-off-site")).toHaveLength(1);
  // In the site's frame, it is there for those who may open it.
  const framed = read("siteNavigation:\n  books: [ledger]", "pages: { ledger: { frame: site } }");
  expect(framed.menus.at(-1)).toBe("books: ledger");
  expect(framed.diagnostics.some((d) => d.code === "site-menu-off-site")).toBe(false);
  const twice = read("siteNavigation:\n  a: [prices]\n  b: [prices]").diagnostics;
  expect(twice.map((d) => d.code)).toContain("duplicate-menu-item");
});

test("many links side by side: a group of the pages about one kind of record is suggested", () => {
  const groups = (found: ReturnType<typeof read>) =>
    found.diagnostics.filter((d) => d.code === "site-menu-groups");
  const [note] = groups(read());
  expect(note?.severity).toBe("note");
  expect(note?.message).toContain("7 entries");
  expect(note?.fix).toEqual({
    op: "setSiteNavigation",
    args: { menu: "courses", pages: ["courses", "plan"] },
  });
  // Six or fewer, or nothing more alike once the maker has grouped it: no note.
  expect(groups(read("", "", "home, courses, plan, guides, about"))).toEqual([]);
  expect(groups(read("siteNavigation:\n  learn: [courses, plan]"))).toEqual([]);
  expect(
    groups(
      read("siteNavigation:\n  main: [courses, guides, about, prices, people, contact, home]"),
    ),
  ).toEqual([]);
});

test("headings are the content file's menus, and names are checked against both", () => {
  const { ir } = read("siteNavigation:\n  learn: [plan]");
  const texts = (text: string) =>
    validateContent(
      { path: "smithable.content.yml", text: `smithableContent: 0.1\nmenus:\n  ${text}\n` },
      ir,
    );
  expect(texts("learn: { label: Courses }").content?.menus.learn?.label).toBe("Courses");
  expect(texts("other: { label: Courses }").content).toBeUndefined();
});

const run = (name: string, args: string[], more = "", content = "smithableContent: 0.1\n") => {
  const op = findOperation(name);
  if (!op) throw new Error(name);
  const result = applyOperation({ spec: spec(more), content }, name, parseOperationArgs(op, args));
  if (!result.ok) throw new Error(result.message);
  return result;
};

test("setSiteNavigation makes a group, moves a page between groups and takes a group away", () => {
  expect(run("setSiteNavigation", ["learn", "courses", "plan"]).files.spec).toContain(
    "siteNavigation:\n  learn: [courses, plan]\n",
  );
  const two = "siteNavigation:\n  learn: [courses, plan]\n  us: [about]\n";
  const moved = run("setSiteNavigation", ["us", "about", "plan"], two);
  expect(moved.files.spec).toContain("learn: [courses]\n  us: [about, plan]\n");
  expect(run("setSiteNavigation", ["learn", "courses"], two).description).toBe(
    "Set the site menu's learn to courses (on its own again: plan)",
  );
  // The heading goes with the group, or the content file would name a menu there is not.
  const gone = run(
    "setSiteNavigation",
    ["us"],
    two,
    "smithableContent: 0.1\nmenus:\n  us: { label: Us }\n",
  );
  expect(gone.files.spec).not.toContain("us: [about]");
  expect(gone.files.content).not.toContain("Us");
  expect(() => run("setSiteNavigation", ["other"], two)).toThrow('no group named "other"');
});

test("a listed menu stays listed: grouping all of it brings no other page in", () => {
  const listed = "siteNavigation: [courses, plan]\n";
  expect(run("setSiteNavigation", ["learn", "plan"], listed).files.spec).toContain(
    "siteNavigation:\n  main: [courses]\n  learn: [plan]\n",
  );
  expect(run("setSiteNavigation", ["learn", "courses", "plan"], listed).files.spec).toContain(
    "  main: []\n  learn: [courses, plan]\n",
  );
  expect(run("setSiteNavigation", ["main", "prices"], listed).files.spec).toContain(
    "siteNavigation: [prices]\n",
  );
});

test("a renamed page keeps its place in the site's menu, and a removed one leaves it", () => {
  const two = "siteNavigation:\n  learn: [courses, plan]\n";
  expect(run("renamePage", ["plan", "calendar"], two).files.spec).toContain(
    "learn: [courses, calendar]",
  );
  expect(run("removePage", ["plan"], two).files.spec).toContain("learn: [courses]");
});

test("the preview says what saying main, and taking it out, does to the other links", () => {
  const says = (more: string, args: { menu: string; pages?: string[] }) =>
    findOperation("setSiteNavigation")?.describe(args, read(more).ir);
  expect(says("", { menu: "main", pages: ["prices"] })).toBe(
    "Set the site menu's main to prices: no other page stands on its own",
  );
  const listed = "siteNavigation: { main: [prices, about], learn: [courses] }\n";
  expect(says(listed, { menu: "main" })).toContain("every page of the site that no group names");
  expect(says(listed, { menu: "main", pages: ["prices"] })).toContain(
    "(no longer on its own: about)",
  );
  expect(says(listed, { menu: "learn" })).toContain("(no longer in the menu: courses)");
  // Taking main out drops the kinds that come in only when listed.
  expect(says("siteNavigation: { main: [home, prices] }\n", { menu: "main" })).toContain(
    "(no longer in the menu: home)",
  );
  // The start page is in the menu only when it is listed.
  const home = "siteNavigation: { learn: [home, courses, plan] }\n";
  expect(says(home, { menu: "learn", pages: ["plan"] })).toContain(
    "(on its own again: courses; no longer in the menu: home)",
  );
});

test("a link may lead to a section of a page, alone or in a group, and the header has one filled button", () => {
  const said = read(
    "siteNavigation: { main: [courses, { page: about, section: story }], learn: [plan, { page: people, section: who }], button: { page: contact, section: how } }",
  );
  expect(said.diagnostics.map((d) => d.code)).toEqual(["no-timezone"]);
  expect(said.menus).toEqual(["main: courses about.story", "learn: plan people.who"]);
  expect(said.button).toBe("contact.how");
  expect(siteTarget("contact.how")).toEqual({ page: "contact", section: "how" });
  expect(siteTarget("contact")).toEqual({ page: "contact" });
});

test("a button alone leaves the menu as it is unsaid, and a list named button stays a group", () => {
  const button = read("siteNavigation: { button: contact }");
  expect(button.ir.siteNavigation).toBeUndefined();
  expect(button.menus).toEqual(read().menus);
  expect(button.button).toBe("contact");
  const group = read("siteNavigation: { button: [contact, people] }");
  expect(group.button).toBeUndefined();
  expect(group.menus.at(-1)).toBe("button: contact people");
});

test("a link to what is not there is refused, and one off the site is named and not shown", () => {
  const errors = (more: string) =>
    validateSpec({ path: "smithable.yml", text: spec(more) })
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => d.code);
  expect(errors("siteNavigation: [{ page: about, section: storry }]")).toEqual(["unknown-section"]);
  expect(errors("siteNavigation: [{ section: story }]")).toEqual(["invalid-value"]);
  expect(errors("siteNavigation: { button: { page: abuot, section: story } }")).toHaveLength(1);
  const off = read("siteNavigation: { button: { page: ledger, section: books } }");
  expect(off.button).toBeUndefined();
  expect(off.diagnostics.map((d) => d.code)).toContain("site-menu-off-site");
});

/** The spec after an operation, as it is written, or why it was refused. */
const after = (more: string, op: string, args: object) => {
  const done = applyOperation({ spec: spec(more), content: "smithableContent: 0.1\n" }, op, {
    ...args,
  });
  if (!done.ok) return done.message;
  return /siteNavigation:[\s\S]*/.exec(done.files.spec)?.[0].trim() ?? "";
};

test("operations write a link to a section, and the header's filled button beside a list or groups", () => {
  expect(after("", "setSiteNavigation", { menu: "learn", pages: ["plan", "about.story"] })).toMatch(
    /learn:[\s\S]*plan[\s\S]*page: about[\s\S]*section: story/,
  );
  expect(after("", "setSiteNavigation", { menu: "learn", pages: ["about.storry"] })).toContain(
    'no section "storry"',
  );
  const button = after("siteNavigation: [courses]", "setSiteButton", {
    page: "contact",
    section: "how",
  });
  const now = read(button);
  expect([now.menus, now.button]).toEqual([["main: courses"], "contact.how"]);
  expect(after(button, "setSiteButton", { page: "none" })).not.toContain("button");
  expect(after("", "setSiteButton", { page: "none" })).toContain("no filled button");
  // The name is the button's or a group's, never both.
  expect(after(button, "setSiteNavigation", { menu: "button", pages: ["plan"] })).toContain(
    "give the group another name",
  );
  expect(
    after("siteNavigation: { button: [plan] }", "setSiteButton", { page: "contact" }),
  ).toContain("a group named button");
});

test("a page renamed takes its links along; a page or a section removed takes them out", () => {
  const more =
    "siteNavigation: { main: [courses, { page: about, section: story }, about], button: { page: about, section: story } }";
  const renamed = read(more);
  expect(renamed.button).toBe("about.story");
  const files = (text: string) => ({ spec: text, content: "smithableContent: 0.1\n" });
  const step = (text: string, op: string, args: object) => {
    const done = applyOperation(files(text), op, { ...args });
    if (!done.ok) throw new Error(done.message);
    return validateSpec({ path: "smithable.yml", text: done.files.spec }).ir as SpecIR;
  };
  const to = step(spec(more), "renamePage", { from: "about", to: "us" });
  expect([to.siteNavigation?.[0]?.pages, to.siteButton]).toEqual([
    ["courses", "us.story", "us"],
    "us.story",
  ]);
  const gone = step(spec(more), "removePage", { page: "about" });
  expect([gone.siteNavigation?.[0]?.pages, gone.siteButton]).toEqual([["courses"], undefined]);
  const two = spec(more).replace("story: { text: }", "story: { text: }, more: { text: }");
  const less = step(two, "removeSection", { page: "about", section: "story" });
  expect([less.siteNavigation?.[0]?.pages, less.siteButton]).toEqual([
    ["courses", "about"],
    undefined,
  ]);
});
