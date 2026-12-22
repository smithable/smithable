// A New page opened by its address asks the right to add before it shows its form (T3768).
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./index.js";

const spec = `smithable: 0.1
app: { name: Small }
models:
  Post: { fields: { title: string! } }
  Idea: { fields: { title: string! } }
pages:
  posts: { crud: Post }
  ideas: { crud: Idea }
  records: { data: [Post, Idea] }
`;

/** The generated route at path, for the sign-in file's text. */
const route = (path: string, auth: string) => file(`src/routes/${path}`, auth);

function file(path: string, auth: string): string {
  // A page of the app's own data is for administrators: an app without sign-in cannot have one.
  const text = auth.startsWith("signIn: none") ? spec.replace(/^ {2}records:.*\n/m, "") : spec;
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const checked = validateAuth(
    { path: "smithable.auth.yml", text: `smithableAuth: 0.1\n${auth}\n` },
    ir as SpecIR,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: checked.auth as AuthIR,
    content: emptyContent(),
  });
  const found = files.find((f) => f.path === path);
  expect(found, path).toBeDefined();
  return found?.content as string;
}

const page = (id: string) => `guardPage(pageAccess["${id}"], context.viewer, location.href)`;
const adds = (roles: string) =>
  `guardPage({ public: false, roles: [${roles}], owner: false }, context.viewer, location.href)`;

const roles = `signIn: { providers: [email] }
defaultAccess: private
defaultRole: member
roles:
  editor: { pages: [posts, ideas, records], read: all, create: [Post, Idea] }
  member: { pages: [posts, ideas, records], read: all, create: [Idea] }`;

test("a role that may open the page but not add is refused at the New address", () => {
  const post = route("posts/new.tsx", roles);
  expect(post).toContain(page("posts"));
  expect(post).toContain(adds('"admin", "editor"'));
  expect(post.indexOf(page("posts"))).toBeLessThan(post.indexOf(adds('"admin", "editor"')));
  // The same rule as the list's New button, which the data module answers by.
  expect(route("posts/index.tsx", roles)).toContain("canCreate: allows(postAccess.create, viewer)");
});

test("where everyone who may open the page may add, the page's rule is enough", () => {
  const idea = route("ideas/new.tsx", roles);
  expect(idea).toContain(`beforeLoad: ({ context, location }) => ${page("ideas")},`);
  expect(idea).not.toContain("guardPage({");
});

test("the New pages within a data page ask it too", () => {
  expect(route("records/posts/new.tsx", roles)).toContain(adds('"admin", "editor"'));
  expect(route("records/ideas/new.tsx", roles)).not.toContain("guardPage({");
});

test("a public page: a visitor who may not add is asked to sign in, one who may gets the form", () => {
  const open = `${roles}\npublic: { pages: [posts, ideas], read: [Post, Idea], create: [Post] }`;
  expect(route("ideas/new.tsx", open)).toContain(adds('"admin", "editor", "member"'));
  expect(route("posts/new.tsx", open)).not.toContain("guardPage({");
});

test("without sign-in the guard refuses, and names no sign-in page; with it a visitor is sent there", () => {
  const none = "signIn: none\npublic: { pages: [posts], read: [Post, Idea], create: [Idea] }";
  // The public page whose records nobody may add, and a page that is not public: both ask the guard.
  expect(route("posts/new.tsx", none)).toContain(adds(""));
  expect(route("ideas/new.tsx", none)).toContain(page("ideas"));
  const refuses = file("src/kit/page-guard.ts", none);
  expect(refuses).not.toMatch(/redirect|\/sign-in/);
  expect(refuses).toContain(`  if (!closed && allows(rule, viewer)) return;
  // Rendered on the server, the page answers 403 as it shows the refusal (A 214).
  refusedStatus(403);
  throw new AccessDenied(true);`);
  expect(file("src/kit/page-guard.ts", roles)).toContain(
    "if (!viewer) throw redirect({ href: `/sign-in?redirect=${encodeURIComponent(href)}` });",
  );
});
