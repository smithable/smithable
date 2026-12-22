import { emptyContent, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import type { Spec } from "../engine";
import { openMenuPage } from "./menu-page";

const text = `smithable: 0.1
app: { name: Studio }
models:
  Post:
    fields: { title: string!, address: string unique, body: markdown!, status: draft | published }
pages:
  home:
    route: /
    landing:
      hero:
  posts: { crud: Post }
  blog: { articles: Post }
  news: { articles: Post }
  schedule: { crud: Post }
  kiosk: { crud: Post }
`;
const ir = validateSpec({ path: "smithable.yml", text }).ir;
if (!ir) throw new Error("no spec");
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic:\n  pages: [home, blog]\n  read:\n    - Post: { where: { status: published } }\n",
  },
  ir,
).auth;
const spec = (ux: string) =>
  ({
    ir,
    auth,
    content: emptyContent(),
    ux: validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${ux}` }, ir).ux,
  }) as unknown as Spec;

test("Look offers the open page the controls that take effect on it, by its actual frame (T4299)", () => {
  const plain = spec("");
  // A workspace page: placement, Side and background.
  expect(openMenuPage(plain, "/posts")).toEqual({ id: "posts", siteFrame: false });
  // A protected blog is in the workspace shell, so it takes the workspace controls; its record pages too.
  expect(openMenuPage(plain, "/news")).toEqual({ id: "news", siteFrame: false });
  expect(openMenuPage(plain, "/news/first-post")).toEqual({ id: "news", siteFrame: false });
  // A public blog is in the site's frame: placement only.
  expect(openMenuPage(plain, "/blog")).toEqual({ id: "blog", siteFrame: true });
  // A page that says frame: site is in the site's frame; frame: app in the shell.
  const framed = spec("pages:\n  schedule:\n    frame: site\n  posts:\n    frame: app\n");
  expect(openMenuPage(framed, "/schedule")).toEqual({ id: "schedule", siteFrame: true });
  expect(openMenuPage(framed, "/posts")).toEqual({ id: "posts", siteFrame: false });
  // No frame at all draws no menu, so no control that would do nothing; a landing page has its own target.
  expect(openMenuPage(spec("pages:\n  kiosk:\n    frame: none\n"), "/kiosk")).toBeUndefined();
  expect(openMenuPage(plain, "/")).toBeUndefined();
  expect(openMenuPage(plain, "/nowhere")).toBeUndefined();
  expect(openMenuPage({} as Spec, "/posts")).toBeUndefined();
});
