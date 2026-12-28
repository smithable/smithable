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

const spec = `smithable: 0.1
app: { name: Studio }
models:
  Post:
    fields: { title: string!, address: string unique, cover: picture, body: markdown!, publishedOn: date, status: draft | published }
pages:
  posts: { crud: Post }
  blog: { articles: Post }
  news: { articles: Post }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const app = (publicText: string) => {
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n${publicText}`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};

test("a list and a page per article, read through the data function in the handlers", () => {
  const file = app(
    "public:\n  pages: [blog]\n  read:\n    - Post: { where: { status: published } }\n",
  );
  const list = file("src/routes/blog/index.tsx");
  const article = file("src/routes/blog/$address.tsx");
  // The server's data function only inside handlers; the row type from the model's module.
  expect(list).toContain('import { type PostRow } from "#/generated/post";');
  expect(list).toMatch(
    /\.handler\(async \(\{ data: page \}\) => \{\n[^}]*postData\.articleRows\(viewer, undefined, true, [^,]+, 13, \(page - 1\) \* 12\)/,
  );
  expect(article).toMatch(/const found = await postData\.around\(viewer, [^)]*address\);/);
  // What a shared link shows, and the Edit link for those who may change it.
  expect(article).toContain(
    '{ property: "og:image", content: loaderData.origin + loaderData.article.picture.src }',
  );
  expect(article).toContain('allows(pageAccess["posts"], viewer) ? `/posts/${row.id}` : undefined');
  // A public page has the site's frame; a signed-in one the app's shell.
  expect(list).toContain("<LandingLayout appName={app.name} site={site}>");
  expect(file("src/routes/news/index.tsx")).toContain("<PageHeader");
  expect(file("src/routes/__root.tsx")).toContain('const siteRoutes = ["/blog"];');
  // A new post's address comes from its title when left empty.
  expect(file("src/routes/posts/new.tsx")).toContain(
    "address: values.address || addressFrom(values.title)",
  );
  expect(file("src/kit/Articles.tsx")).toContain("export function ArticleView(");
});

test("the Edit link weighs the record's own owner: a User field or an address in place of its creator", () => {
  const owned = (field: string, window = "") => {
    const text = spec.replace(
      "  Post:\n    fields: {",
      `  Post:\n    ownedBy: writer\n${window}    fields: { writer: ${field},`,
    );
    const own = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { pages: [blog], read: [Post] }\n",
      },
      own,
    ).auth as AuthIR;
    const files = generateApp(own, { smithableVersion: "0.0.0", auth, content: emptyContent() });
    return (path: string) => files.find((f) => f.path === path)?.content ?? "";
  };
  const page = "src/routes/blog/$address.tsx";
  expect(owned("User")(page)).toContain("allows(postAccess.write, viewer, row.writerId)");
  const mailed = owned("email")(page);
  expect(mailed).toContain("allows(postAccess.write, viewer, addressOwner(row.writer, viewer))");
  expect(mailed).toMatch(/import \{[^}]*addressOwner[^}]*\} from "#\/kit\/access";/);
  // With a show window the data function gives the owner as kept, before the row is a visitor's.
  const windowed = owned("User", "    window: true\n");
  expect(windowed(page)).toContain("allows(postAccess.write, viewer, found.owner)");
  expect(windowed("src/generated/post.server.ts")).toContain("owner: row.writerId }");
});

// The menu's placement reaches each page by its own frame (T4299): a public blog is in the site's
// frame, a protected one in the workspace shell, and a page that says frame: site is in the site's.
test("the menu's placement follows each page's actual frame, both override directions, articles and record routes", () => {
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic:\n  pages: [blog]\n  read:\n    - Post: { where: { status: published } }\n",
    },
    ir,
  ).auth as AuthIR;
  const made = (uxText: string) => {
    const read = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${uxText}` }, ir);
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const files = generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
      ux: read.ux,
    });
    return (path: string) => files.find((f) => f.path === path)?.content ?? "";
  };
  const hidden = '{ ...site, hidden: [...(site.hidden ?? []), "menu"] }';
  // The app's none: the public blog's list and article draw no menu links; the protected one is in
  // the shell, whose rule carries the app's none (its records and new form belong to it by route).
  const none = made("menu: { placement: none }\n");
  expect(none("src/routes/blog/index.tsx")).toContain(`site={${hidden}}`);
  expect(none("src/routes/blog/$address.tsx")).toContain(`site={${hidden}}`);
  expect(none("src/routes/news/index.tsx")).not.toContain("LandingLayout");
  expect(none("src/routes/__root.tsx")).toContain('menuRules={{"app":{"placement":"none"}}}');
  // Automatic on the blog cancels the app's none for it: its links come back.
  const own = made("menu: { placement: none }\npages:\n  blog:\n    menu: { placement: auto }\n");
  expect(own("src/routes/blog/index.tsx")).toContain("site={site}>");
  expect(own("src/routes/blog/index.tsx")).not.toContain(hidden);
  // And a page's own none, with the app unsaid, hides only that page's.
  const page = made("pages:\n  blog:\n    menu: { placement: none }\n");
  expect(page("src/routes/blog/index.tsx")).toContain(`site={${hidden}}`);
  // The protected blog is in the shell: its rule is written, the public one's is not (own frame).
  const mixed = made(
    "pages:\n  news:\n    menu: { placement: top }\n  blog:\n    menu: { placement: none }\n",
  );
  expect(mixed("src/routes/__root.tsx")).toContain(
    'menuRules={{"pages":{"/news":{"placement":"top"}}}}',
  );
});

test("a page in the site's frame, and a public schedule for visitors, are found by route for the app's none and a page's override", () => {
  const withPages = validateSpec({
    path: "smithable.yml",
    text: `${spec}  notes: { crud: Post }\n  people: { crud: Post }\n  visits: { crud: Post }\n`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic:\n  pages: [blog, visits]\n  read:\n    - Post: { where: { status: published } }\n",
    },
    withPages,
  ).auth as AuthIR;
  const root = (uxText: string) => {
    const read = validateUx(
      { path: "smithable.ux.yml", text: `smithableUx: 0.1\n${uxText}` },
      withPages,
    );
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return (
      generateApp(withPages, {
        smithableVersion: "0.0.0",
        auth,
        content: emptyContent(),
        ux: read.ux,
      }).find((f) => f.path === "src/routes/__root.tsx")?.content ?? ""
    );
  };
  // notes and people say frame: site; the app's none reaches both, people's own auto keeps its links,
  // and the visitors' page (visits) follows the app's none too. Record routes are under the route.
  const text = root(
    "menu: { placement: none }\npages:\n  notes:\n    frame: site\n  people:\n    frame: site\n    menu: { placement: auto }\n",
  );
  expect(text).toContain('const menuNoneRoutes = ["/notes", "/visits"];');
  expect(text).toContain(
    "menuNoneRoutes.some((r) => pathname === r || pathname.startsWith(`${r}/`))",
  );
  // A page's own none with the app unsaid; the others keep their links.
  expect(
    root(
      "pages:\n  notes:\n    frame: site\n    menu: { placement: none }\n  people:\n    frame: site\n",
    ),
  ).toContain('const menuNoneRoutes = ["/notes"];');
  // Nothing is written when no page in a site frame hides its links.
  expect(root("pages:\n  notes:\n    frame: site\n")).not.toContain("menuNoneRoutes");
});
